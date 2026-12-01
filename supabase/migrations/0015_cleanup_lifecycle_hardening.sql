-- =============================================================================
-- Rijāl al-Fajr Kashmir — Cleanup Lifecycle, Promotion Reservations & Concurrency
-- Migration: 0015_cleanup_lifecycle_hardening.sql (Additive & Idempotent)
-- =============================================================================
-- Architectural Additions (strictly additive; leaves 0013 and 0014 intact):
--   1. `public.media_promotion_reservations`: durable, lease-bounded promotion
--      lock keyed by `cloudinary_public_id` with unique `reservation_token` and
--      monotonic `generation` counter so:
--        - Concurrent overlapping approval attempts for the same asset serialize
--          cleanly instead of racing at Cloudinary.
--        - Cleanup workers defer whenever an active unexpired reservation exists,
--          preventing deletion of an asset between retry upload and 0014 RPC commit.
--        - Crashed processes auto-release on `expires_at` timeout.
--   2. `public.acquire_media_promotion_reservation(...)` &
--      `public.release_media_promotion_reservation(...)`: `service_role`-only,
--      `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`.
--   3. `public.enqueue_or_rearm_media_cleanup_job(...)`: atomically inserts a new
--      cleanup job OR re-arms a terminal job (`skipped_active_reference`,
--      `completed`, `dead_letter`) to `'pending'` instead of silently ignoring
--      duplicates and leaving uncleaned assets behind.
-- =============================================================================

create table if not exists public.media_promotion_reservations (
  cloudinary_public_id text primary key,
  post_id uuid not null references public.posts(id) on delete cascade,
  image_id uuid not null references public.post_images(id) on delete cascade,
  moderator_id uuid not null references public.profiles(id) on delete restrict,
  reservation_token uuid not null,
  generation bigint not null default 1 check (generation >= 1),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_media_promotion_reservations_expires
  on public.media_promotion_reservations(expires_at);

create index if not exists idx_media_promotion_reservations_post
  on public.media_promotion_reservations(post_id);

drop trigger if exists trg_media_promotion_reservations_updated_at
  on public.media_promotion_reservations;
create trigger trg_media_promotion_reservations_updated_at
  before update on public.media_promotion_reservations
  for each row execute function public.set_updated_at();

alter table public.media_promotion_reservations enable row level security;

drop policy if exists "Moderators and admins can view media promotion reservations"
  on public.media_promotion_reservations;
create policy "Moderators and admins can view media promotion reservations"
  on public.media_promotion_reservations for select
  to authenticated
  using (public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 1. Acquire / Renew Lease-Bounded Promotion Reservation
-- -----------------------------------------------------------------------------
create or replace function public.acquire_media_promotion_reservation(
  p_cloudinary_public_id text,
  p_post_id uuid,
  p_image_id uuid,
  p_moderator_id uuid,
  p_ttl_seconds integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_jwt_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif((nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), ''),
    nullif(auth.role(), '')
  );
  v_now timestamptz := pg_catalog.now();
  v_ttl integer := greatest(30, least(coalesce(p_ttl_seconds, 300), 1800));
  v_expires timestamptz := v_now + pg_catalog.make_interval(secs => v_ttl);
  v_token uuid := pg_catalog.gen_random_uuid();
  v_public_id text := pg_catalog.btrim(coalesce(p_cloudinary_public_id, ''));
  v_existing public.media_promotion_reservations%rowtype;
  v_generation bigint := 1;
begin
  if v_jwt_role is distinct from 'service_role' then
    raise exception 'Unauthorized: service_role execution context required.'
      using errcode = '42501';
  end if;

  if v_public_id = '' or p_post_id is null or p_image_id is null or p_moderator_id is null then
    raise exception 'Invalid arguments for media promotion reservation.'
      using errcode = '22023';
  end if;

  select *
  into v_existing
  from public.media_promotion_reservations r
  where r.cloudinary_public_id = v_public_id
  for update;

  if found and v_existing.expires_at > v_now then
    return jsonb_build_object(
      'acquired', false,
      'cloudinary_public_id', v_public_id,
      'generation', v_existing.generation,
      'expires_at', v_existing.expires_at,
      'held_by_moderator_id', v_existing.moderator_id
    );
  end if;

  if found then
    v_generation := v_existing.generation + 1;
    update public.media_promotion_reservations
    set
      post_id = p_post_id,
      image_id = p_image_id,
      moderator_id = p_moderator_id,
      reservation_token = v_token,
      generation = v_generation,
      expires_at = v_expires,
      updated_at = v_now
    where cloudinary_public_id = v_public_id;
  else
    insert into public.media_promotion_reservations (
      cloudinary_public_id,
      post_id,
      image_id,
      moderator_id,
      reservation_token,
      generation,
      expires_at,
      created_at,
      updated_at
    ) values (
      v_public_id,
      p_post_id,
      p_image_id,
      p_moderator_id,
      v_token,
      v_generation,
      v_expires,
      v_now,
      v_now
    );
  end if;

  return jsonb_build_object(
    'acquired', true,
    'cloudinary_public_id', v_public_id,
    'reservation_token', v_token,
    'generation', v_generation,
    'expires_at', v_expires
  );
end;
$$;

revoke all on function public.acquire_media_promotion_reservation(text, uuid, uuid, uuid, integer) from public;
revoke all on function public.acquire_media_promotion_reservation(text, uuid, uuid, uuid, integer) from anon, authenticated;
grant execute on function public.acquire_media_promotion_reservation(text, uuid, uuid, uuid, integer) to service_role;

-- -----------------------------------------------------------------------------
-- 2. Token-Checked Promotion Reservation Release
-- -----------------------------------------------------------------------------
create or replace function public.release_media_promotion_reservation(
  p_cloudinary_public_id text,
  p_reservation_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_jwt_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif((nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), ''),
    nullif(auth.role(), '')
  );
  v_public_id text := pg_catalog.btrim(coalesce(p_cloudinary_public_id, ''));
begin
  if v_jwt_role is distinct from 'service_role' then
    raise exception 'Unauthorized: service_role execution context required.'
      using errcode = '42501';
  end if;

  if v_public_id = '' or p_reservation_token is null then
    return false;
  end if;

  delete from public.media_promotion_reservations
  where cloudinary_public_id = v_public_id
    and reservation_token = p_reservation_token;

  return found;
end;
$$;

revoke all on function public.release_media_promotion_reservation(text, uuid) from public;
revoke all on function public.release_media_promotion_reservation(text, uuid) from anon, authenticated;
grant execute on function public.release_media_promotion_reservation(text, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 3. Atomic Enqueue or Safe Re-Arm of Cleanup Jobs (Never Silently Ignore Terminal)
-- -----------------------------------------------------------------------------
create or replace function public.enqueue_or_rearm_media_cleanup_job(
  p_idempotency_key text,
  p_operation_type text,
  p_target_table text,
  p_target_record_id uuid,
  p_storage_provider text,
  p_asset_identifier text,
  p_delivery_type text,
  p_resource_type text default 'image',
  p_asset_version bigint default null,
  p_expected_sha256 text default null,
  p_payload jsonb default '{}'::jsonb,
  p_remote_deleted boolean default false,
  p_db_reconciled boolean default false,
  p_last_error text default null
)
returns public.media_cleanup_queue
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_jwt_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif((nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), ''),
    nullif(auth.role(), '')
  );
  v_now timestamptz := pg_catalog.now();
  v_row public.media_cleanup_queue%rowtype;
begin
  if v_jwt_role is distinct from 'service_role' then
    raise exception 'Unauthorized: service_role execution context required.'
      using errcode = '42501';
  end if;

  insert into public.media_cleanup_queue (
    idempotency_key,
    operation_type,
    target_table,
    target_record_id,
    storage_provider,
    asset_identifier,
    delivery_type,
    resource_type,
    asset_version,
    expected_sha256,
    payload,
    remote_deleted,
    remote_deleted_at,
    db_reconciled,
    db_reconciled_at,
    last_error
  ) values (
    p_idempotency_key,
    p_operation_type,
    p_target_table,
    p_target_record_id,
    p_storage_provider,
    p_asset_identifier,
    p_delivery_type,
    coalesce(p_resource_type, 'image'),
    p_asset_version,
    p_expected_sha256,
    coalesce(p_payload, '{}'::jsonb),
    coalesce(p_remote_deleted, false),
    case when coalesce(p_remote_deleted, false) then v_now else null end,
    coalesce(p_db_reconciled, false),
    case when coalesce(p_db_reconciled, false) then v_now else null end,
    p_last_error
  )
  on conflict (idempotency_key) do update
    set
      operation_type = excluded.operation_type,
      target_table = excluded.target_table,
      target_record_id = excluded.target_record_id,
      asset_version = coalesce(excluded.asset_version, public.media_cleanup_queue.asset_version),
      expected_sha256 = coalesce(excluded.expected_sha256, public.media_cleanup_queue.expected_sha256),
      payload = coalesce(excluded.payload, '{}'::jsonb),
      remote_deleted = excluded.remote_deleted,
      remote_deleted_at = case
        when excluded.remote_deleted then coalesce(public.media_cleanup_queue.remote_deleted_at, v_now)
        else null
      end,
      db_reconciled = excluded.db_reconciled,
      db_reconciled_at = case
        when excluded.db_reconciled then coalesce(public.media_cleanup_queue.db_reconciled_at, v_now)
        else null
      end,
      status = 'pending',
      cancelled_reason = null,
      locked_by = null,
      locked_at = null,
      lease_expires_at = null,
      attempts = 0,
      last_error = excluded.last_error,
      next_attempt_at = v_now,
      dead_lettered_at = null,
      updated_at = v_now
  where public.media_cleanup_queue.status in ('skipped_active_reference', 'completed', 'dead_letter')
     or (
       coalesce(excluded.remote_deleted, false) = true
       and public.media_cleanup_queue.remote_deleted = false
     )
  returning * into v_row;

  if not found then
    select *
    into v_row
    from public.media_cleanup_queue q
    where q.idempotency_key = p_idempotency_key;
  end if;

  return v_row;
end;
$$;

revoke all on function public.enqueue_or_rearm_media_cleanup_job(text, text, text, uuid, text, text, text, text, bigint, text, jsonb, boolean, boolean, text) from public;
revoke all on function public.enqueue_or_rearm_media_cleanup_job(text, text, text, uuid, text, text, text, text, bigint, text, jsonb, boolean, boolean, text) from anon, authenticated;
grant execute on function public.enqueue_or_rearm_media_cleanup_job(text, text, text, uuid, text, text, text, text, bigint, text, jsonb, boolean, boolean, text) to service_role;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- revoke all on function public.enqueue_or_rearm_media_cleanup_job(text, text, text, uuid, text, text, text, text, bigint, text, jsonb, boolean, boolean, text) from service_role;
-- drop function if exists public.enqueue_or_rearm_media_cleanup_job(text, text, text, uuid, text, text, text, text, bigint, text, jsonb, boolean, boolean, text);
-- revoke all on function public.release_media_promotion_reservation(text, uuid) from service_role;
-- drop function if exists public.release_media_promotion_reservation(text, uuid);
-- revoke all on function public.acquire_media_promotion_reservation(text, uuid, uuid, uuid, integer) from service_role;
-- drop function if exists public.acquire_media_promotion_reservation(text, uuid, uuid, uuid, integer);
-- drop trigger if exists trg_media_promotion_reservations_updated_at on public.media_promotion_reservations;
-- drop index if exists public.idx_media_promotion_reservations_post;
-- drop index if exists public.idx_media_promotion_reservations_expires;
-- drop table if exists public.media_promotion_reservations;
-- =============================================================================
