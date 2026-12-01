-- =============================================================================
-- Rijāl al-Fajr Kashmir — Cloudinary Media Architecture, Quotas & Telemetry
-- Migration: 0013_cloudinary_media.sql (Additive & Idempotent)
-- =============================================================================
-- Architectural Notes:
--   1. Member community photos remain in private Supabase bucket
--      'community-media-pending' while unapproved and promote to permanent
--      Cloudinary delivery_type = 'authenticated' assets upon approval.
--   2. Legacy public images in 'community-media-public' remain supported with
--      zero bulk migration required.
--   3. Member 50 MB quota (52,428,800 bytes) applies equally to all roles via
--      post_images.file_size_bytes, which MUST remain permanently equal to the
--      original uploaded file size. Cloudinary master and eager derivative sizes
--      are tracked separately in cloudinary_master_bytes & cloudinary_derived_bytes.
--   4. Curated event covers live in public.media_assets and do NOT deduct from
--      any admin's personal 50 MB community-media quota.
--   5. Existing public.get_total_media_storage_bytes() is preserved intact for
--      public.get_admin_overview_stats(); the 850 MB application upload cap will
--      be retired cleanly in application upload routes alongside usage gating.
--   6. Master format strategy (Phase 0 verified): incoming transformation arrays
--      alone preserve original PNG format on upload; therefore promotion sets
--      explicit format policy (top-level format='webp' or stored concrete format)
--      and generates signed URLs with the official Cloudinary Node SDK using
--      concrete output format + analytics=false.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extend public.post_images for Cloudinary Authenticated Media & Telemetry
-- -----------------------------------------------------------------------------
alter table public.post_images
  add column if not exists storage_provider text not null default 'supabase',
  add column if not exists cloudinary_public_id text,
  add column if not exists cloudinary_delivery_type text,
  add column if not exists cloudinary_version bigint,
  add column if not exists cloudinary_format text,
  add column if not exists cloudinary_master_bytes integer,
  add column if not exists cloudinary_derived_bytes integer,
  add column if not exists cloudinary_eager_transform text;

alter table public.post_images
  alter column storage_path drop not null,
  alter column thumbnail_path drop not null;

-- Inspect and safely replace ONLY the legacy storage_bucket CHECK constraint
-- from 0001_initial_schema.sql, leaving mime_type, file_size_bytes (0..5MB),
-- and display_order constraints completely intact.
alter table public.post_images
  drop constraint if exists post_images_storage_bucket_check,
  drop constraint if exists chk_post_images_storage_bucket,
  drop constraint if exists chk_post_images_storage_provider,
  drop constraint if exists chk_post_images_cloudinary_delivery_type,
  drop constraint if exists chk_post_images_cloudinary_master_bytes,
  drop constraint if exists chk_post_images_cloudinary_derived_bytes,
  drop constraint if exists chk_post_images_file_size_positive,
  drop constraint if exists chk_post_images_provider_fields;

do $$
declare
  v_conname text;
begin
  -- Catch any differently auto-named single-column storage_bucket enum check
  -- matching ONLY the 0001 storage_bucket check definition (never compound rules).
  for v_conname in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.post_images'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~* '^CHECK \(\(storage_bucket = ANY'
      and pg_get_constraintdef(c.oid) ilike '%community-media-pending%'
      and pg_get_constraintdef(c.oid) ilike '%community-media-public%'
      and pg_get_constraintdef(c.oid) not ilike '%cloudinary%'
  loop
    execute format('alter table public.post_images drop constraint %I', v_conname);
  end loop;
end
$$;

alter table public.post_images
  add constraint chk_post_images_storage_bucket
    check (storage_bucket in ('community-media-pending', 'community-media-public', 'cloudinary')),
  add constraint chk_post_images_storage_provider
    check (storage_provider in ('supabase', 'cloudinary')),
  add constraint chk_post_images_cloudinary_delivery_type
    check (
      cloudinary_delivery_type is null
      or cloudinary_delivery_type in ('authenticated', 'upload')
    ),
  add constraint chk_post_images_cloudinary_master_bytes
    check (cloudinary_master_bytes is null or cloudinary_master_bytes > 0),
  add constraint chk_post_images_cloudinary_derived_bytes
    check (cloudinary_derived_bytes is null or cloudinary_derived_bytes >= 0),
  add constraint chk_post_images_file_size_positive
    check (file_size_bytes is not null and file_size_bytes > 0),
  add constraint chk_post_images_provider_fields
    check (
      (
        storage_provider = 'supabase'
        and storage_bucket in ('community-media-pending', 'community-media-public')
        and storage_path is not null
        and thumbnail_path is not null
      )
      or (
        storage_provider = 'cloudinary'
        and storage_bucket = 'cloudinary'
        and cloudinary_public_id is not null
        and cloudinary_delivery_type = 'authenticated'
        and cloudinary_version is not null
      )
    );

create unique index if not exists uq_post_images_cloudinary_public_id
  on public.post_images(cloudinary_public_id)
  where cloudinary_public_id is not null;

create index if not exists idx_post_images_storage_provider
  on public.post_images(storage_provider);

-- -----------------------------------------------------------------------------
-- 2. Strengthen 50 MB Member Quota & Accounting Triggers on public.post_images
-- -----------------------------------------------------------------------------
create or replace function public.enforce_post_images_quota_and_immutability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_quota_bytes constant bigint := 52428800; -- 50 MB per user (all roles)
  v_used bigint;
  v_delta bigint;
begin
  if new.file_size_bytes is null or new.file_size_bytes <= 0 then
    raise exception 'file_size_bytes must be a positive non-null integer.';
  end if;

  if tg_op = 'INSERT' then
    select storage_bytes_used
    into v_used
    from public.profiles
    where id = new.uploader_id
    for update;

    if not found then
      raise exception 'Uploader profile not found for storage quota check.';
    end if;

    if coalesce(v_used, 0) + new.file_size_bytes::bigint > v_quota_bytes then
      raise exception 'Personal 50 MB community image quota exceeded.';
    end if;

    return new;
  elsif tg_op = 'UPDATE' then
    if new.uploader_id is distinct from old.uploader_id then
      raise exception 'uploader_id cannot be modified on post_images.';
    end if;

    if old.file_size_bytes is null or old.file_size_bytes <= 0 then
      raise exception 'Existing file_size_bytes must be a positive non-null integer.';
    end if;

    -- Member 50 MB quota stays locked to original uploaded file_size_bytes during promotion.
    if new.storage_provider = 'cloudinary'
       and new.file_size_bytes is distinct from old.file_size_bytes then
      raise exception 'Original file_size_bytes cannot be overwritten during Cloudinary promotion.';
    end if;

    if new.file_size_bytes is distinct from old.file_size_bytes then
      select storage_bytes_used
      into v_used
      from public.profiles
      where id = new.uploader_id
      for update;

      if not found then
        raise exception 'Uploader profile not found for storage quota update.';
      end if;

      v_delta := new.file_size_bytes::bigint - old.file_size_bytes::bigint;
      if v_delta > 0 and coalesce(v_used, 0) + v_delta > v_quota_bytes then
        raise exception 'Personal 50 MB community image quota exceeded.';
      end if;
    end if;

    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_10_enforce_post_images_quota on public.post_images;
create trigger trg_10_enforce_post_images_quota
  before insert or update on public.post_images
  for each row execute function public.enforce_post_images_quota_and_immutability();

create or replace function public.sync_profile_storage_bytes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_delta bigint;
begin
  perform set_config('app.internal_storage_sync', 'on', true);

  if tg_op = 'INSERT' then
    update public.profiles
    set storage_bytes_used = coalesce(storage_bytes_used, 0) + new.file_size_bytes
    where id = new.uploader_id;

    perform set_config('app.internal_storage_sync', 'off', true);
    return new;
  elsif tg_op = 'UPDATE' then
    if new.file_size_bytes is distinct from old.file_size_bytes then
      v_delta := new.file_size_bytes::bigint - old.file_size_bytes::bigint;
      update public.profiles
      set storage_bytes_used = greatest(0, coalesce(storage_bytes_used, 0) + v_delta)
      where id = new.uploader_id;
    end if;

    perform set_config('app.internal_storage_sync', 'off', true);
    return new;
  elsif tg_op = 'DELETE' then
    perform 1
    from public.profiles
    where id = old.uploader_id
    for update;

    update public.profiles
    set storage_bytes_used = greatest(0, coalesce(storage_bytes_used, 0) - old.file_size_bytes)
    where id = old.uploader_id;

    perform set_config('app.internal_storage_sync', 'off', true);
    return old;
  end if;

  perform set_config('app.internal_storage_sync', 'off', true);
  return null;
exception
  when others then
    perform set_config('app.internal_storage_sync', 'off', true);
    raise;
end;
$$;

drop trigger if exists trg_sync_profile_storage_bytes on public.post_images;
create trigger trg_sync_profile_storage_bytes
  after insert or update of file_size_bytes or delete on public.post_images
  for each row execute function public.sync_profile_storage_bytes();

-- -----------------------------------------------------------------------------
-- 3. Curated Media Assets (Separate from Personal Member Quotas) & Event Link
-- -----------------------------------------------------------------------------
create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  uploader_id uuid not null references public.profiles(id) on delete restrict,
  purpose text not null check (purpose in ('event_cover', 'curated_image')),
  storage_provider text not null default 'cloudinary'
    check (storage_provider in ('cloudinary', 'supabase')),
  cloudinary_public_id text unique,
  cloudinary_delivery_type text not null default 'upload'
    check (cloudinary_delivery_type in ('upload', 'authenticated')),
  cloudinary_version bigint,
  format text,
  secure_url text not null,
  bytes integer not null check (bytes > 0),
  derived_bytes integer not null default 0 check (derived_bytes >= 0),
  width integer,
  height integer,
  sha256_hash text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_media_assets_uploader
  on public.media_assets(uploader_id, created_at desc);

create index if not exists idx_media_assets_purpose_created
  on public.media_assets(purpose, created_at);

alter table public.media_assets enable row level security;

drop policy if exists "Active staff can view curated media_assets" on public.media_assets;
create policy "Active staff can view curated media_assets"
  on public.media_assets for select
  to authenticated
  using (public.is_active_staff() or public.is_moderator_or_admin());

-- Attach nullable foreign key on public.events so unattached confirmed covers
-- can be accurately detected and reconciled without string-only ambiguity.
alter table public.events
  add column if not exists cover_media_asset_id uuid
    references public.media_assets(id) on delete set null;

create index if not exists idx_events_cover_media_asset
  on public.events(cover_media_asset_id)
  where cover_media_asset_id is not null;

-- -----------------------------------------------------------------------------
-- 4. Durable Event-Cover Upload Intent Tracking
-- -----------------------------------------------------------------------------
create table if not exists public.media_upload_intents (
  id uuid primary key default gen_random_uuid(),
  uploader_id uuid not null references public.profiles(id) on delete cascade,
  purpose text not null check (purpose in ('event_cover')),
  expected_public_id text not null unique,
  expected_folder text not null,
  status text not null default 'pending' check (
    status in ('pending', 'confirmed', 'expired', 'cleaned', 'skipped_active_reference')
  ),
  expires_at timestamptz not null,
  confirmed_asset_id uuid references public.media_assets(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_media_upload_intents_status_expires
  on public.media_upload_intents(status, expires_at);

create index if not exists idx_media_upload_intents_uploader
  on public.media_upload_intents(uploader_id, created_at desc);

drop trigger if exists trg_media_upload_intents_updated_at on public.media_upload_intents;
create trigger trg_media_upload_intents_updated_at
  before update on public.media_upload_intents
  for each row execute function public.set_updated_at();

alter table public.media_upload_intents enable row level security;

drop policy if exists "Staff can view own upload intents and admins can view all"
  on public.media_upload_intents;
create policy "Staff can view own upload intents and admins can view all"
  on public.media_upload_intents for select
  to authenticated
  using (
    (uploader_id = (select auth.uid()) and public.is_active_staff())
    or public.is_moderator_or_admin()
  );

-- -----------------------------------------------------------------------------
-- 5. Idempotent Cleanup & Two-Phase Database Reconciliation Queue
-- -----------------------------------------------------------------------------
create table if not exists public.media_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  operation_type text not null check (operation_type in (
    'delete_pending_supabase',
    'delete_public_supabase',
    'delete_curated_supabase',
    'delete_cloudinary_asset',
    'reconcile_post_image_cleanup',
    'reconcile_curated_asset_delete',
    'cleanup_abandoned_upload_intent',
    'reconcile_unattached_curated_asset'
  )),
  target_table text check (
    target_table is null
    or target_table in (
      'post_images', 'posts', 'media_assets', 'media_upload_intents', 'events'
    )
  ),
  target_record_id uuid,
  storage_provider text not null check (storage_provider in ('cloudinary', 'supabase')),
  asset_identifier text not null,
  delivery_type text not null default 'authenticated' check (
    delivery_type in ('authenticated', 'upload', 'supabase_bucket')
  ),
  resource_type text not null default 'image',
  asset_version bigint,
  expected_sha256 text,
  payload jsonb not null default '{}'::jsonb,
  remote_deleted boolean not null default false,
  remote_deleted_at timestamptz,
  db_reconciled boolean not null default false,
  db_reconciled_at timestamptz,
  status text not null default 'pending' check (
    status in (
      'pending',
      'processing',
      'completed',
      'skipped_active_reference',
      'dead_letter'
    )
  ),
  cancelled_reason text,
  locked_by text,
  locked_at timestamptz,
  lease_expires_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts >= 1),
  last_error text,
  next_attempt_at timestamptz not null default timezone('utc', now()),
  dead_lettered_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_media_cleanup_queue_due
  on public.media_cleanup_queue(next_attempt_at)
  where status = 'pending';

create index if not exists idx_media_cleanup_queue_expired_leases
  on public.media_cleanup_queue(lease_expires_at)
  where status = 'processing';

create index if not exists idx_media_cleanup_queue_status_created
  on public.media_cleanup_queue(status, created_at desc);

drop trigger if exists trg_media_cleanup_queue_updated_at on public.media_cleanup_queue;
create trigger trg_media_cleanup_queue_updated_at
  before update on public.media_cleanup_queue
  for each row execute function public.set_updated_at();

alter table public.media_cleanup_queue enable row level security;

drop policy if exists "Moderators and admins can view media cleanup queue"
  on public.media_cleanup_queue;
create policy "Moderators and admins can view media cleanup queue"
  on public.media_cleanup_queue for select
  to authenticated
  using (public.is_moderator_or_admin());

create or replace function public.claim_media_cleanup_batch(
  p_worker_id text,
  p_limit integer default 20,
  p_lease_seconds integer default 120
)
returns setof public.media_cleanup_queue
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_lease_until timestamptz :=
    v_now + make_interval(secs => greatest(30, coalesce(p_lease_seconds, 120)));
begin
  if coalesce(nullif(trim(p_worker_id), ''), '') = '' then
    raise exception 'p_worker_id must be non-empty.';
  end if;

  return query
  with candidates as (
    select q.id
    from public.media_cleanup_queue q
    where (
      q.status = 'pending'
      and q.next_attempt_at <= v_now
    ) or (
      q.status = 'processing'
      and q.lease_expires_at is not null
      and q.lease_expires_at < v_now
    )
    order by q.next_attempt_at asc, q.created_at asc
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  )
  update public.media_cleanup_queue q
  set
    status = 'processing',
    locked_by = p_worker_id,
    locked_at = v_now,
    lease_expires_at = v_lease_until,
    updated_at = v_now
  from candidates c
  where q.id = c.id
  returning q.*;
end;
$$;

revoke all on function public.claim_media_cleanup_batch(text, integer, integer) from public;
grant execute on function public.claim_media_cleanup_batch(text, integer, integer) to service_role;

-- -----------------------------------------------------------------------------
-- 6. Cloudinary Usage Snapshots & Transaction-Safe Refresh Leases
-- -----------------------------------------------------------------------------
create table if not exists public.cloudinary_usage_snapshots (
  id uuid primary key default gen_random_uuid(),
  cloud_name text not null,
  plan text,
  -- fetched_at tracks when our server received the response; provider_last_updated
  -- tracks Cloudinary's daily rollup date ('last_updated') and is evaluated separately.
  fetched_at timestamptz not null default timezone('utc', now()),
  provider_last_updated date,
  provider_date_requested timestamptz,
  credits_usage numeric,
  credits_limit numeric,
  credits_used_percent numeric,
  storage_usage_bytes bigint,
  storage_credits_usage numeric,
  bandwidth_usage_bytes bigint,
  bandwidth_credits_usage numeric,
  transformations_usage bigint,
  transformations_credits_usage numeric,
  objects_usage bigint,
  impressions_usage bigint,
  resources_count bigint,
  derived_resources_count bigint,
  requests_count bigint,
  media_limits jsonb,
  rate_limit_allowed integer,
  rate_limit_remaining integer,
  rate_limit_reset_at timestamptz,
  raw_payload jsonb not null
);

create index if not exists idx_cloudinary_usage_snapshots_cloud_fetched
  on public.cloudinary_usage_snapshots(cloud_name, fetched_at desc);

alter table public.cloudinary_usage_snapshots enable row level security;

drop policy if exists "Moderators and admins can view cloudinary usage snapshots"
  on public.cloudinary_usage_snapshots;
create policy "Moderators and admins can view cloudinary usage snapshots"
  on public.cloudinary_usage_snapshots for select
  to authenticated
  using (public.is_moderator_or_admin());

create table if not exists public.cloudinary_usage_refresh_leases (
  cloud_name text primary key,
  refresh_in_progress_until timestamptz,
  rate_limit_remaining integer,
  rate_limit_reset_at timestamptz,
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.cloudinary_usage_refresh_leases enable row level security;

create or replace function public.claim_cloudinary_usage_refresh(
  p_cloud_name text,
  p_soft_ttl_seconds integer default 3600,
  p_lease_seconds integer default 15
)
returns table (
  decision text,
  snapshot_id uuid,
  fetched_at timestamptz,
  provider_last_updated date,
  credits_used_percent numeric,
  credits_usage numeric,
  credits_limit numeric,
  rate_limit_remaining integer,
  rate_limit_reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_snap public.cloudinary_usage_snapshots%rowtype;
  v_lease public.cloudinary_usage_refresh_leases%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('cloudinary_usage:' || p_cloud_name));

  insert into public.cloudinary_usage_refresh_leases (cloud_name, updated_at)
  values (p_cloud_name, v_now)
  on conflict (cloud_name) do nothing;

  select *
  into v_lease
  from public.cloudinary_usage_refresh_leases
  where cloud_name = p_cloud_name
  for update;

  select *
  into v_snap
  from public.cloudinary_usage_snapshots
  where cloud_name = p_cloud_name
  order by cloudinary_usage_snapshots.fetched_at desc
  limit 1;

  if v_snap.id is not null
     and v_snap.fetched_at >= v_now - make_interval(secs => greatest(60, coalesce(p_soft_ttl_seconds, 3600))) then
    return query
    select
      'use_cached'::text,
      v_snap.id,
      v_snap.fetched_at,
      v_snap.provider_last_updated,
      v_snap.credits_used_percent,
      v_snap.credits_usage,
      v_snap.credits_limit,
      v_lease.rate_limit_remaining,
      v_lease.rate_limit_reset_at;
    return;
  end if;

  if v_lease.rate_limit_remaining is not null
     and v_lease.rate_limit_remaining < 50
     and v_lease.rate_limit_reset_at is not null
     and v_lease.rate_limit_reset_at > v_now then
    return query
    select
      'rate_limit_deferred'::text,
      v_snap.id,
      v_snap.fetched_at,
      v_snap.provider_last_updated,
      v_snap.credits_used_percent,
      v_snap.credits_usage,
      v_snap.credits_limit,
      v_lease.rate_limit_remaining,
      v_lease.rate_limit_reset_at;
    return;
  end if;

  if v_lease.refresh_in_progress_until is not null
     and v_lease.refresh_in_progress_until > v_now then
    return query
    select
      'wait_for_peer'::text,
      v_snap.id,
      v_snap.fetched_at,
      v_snap.provider_last_updated,
      v_snap.credits_used_percent,
      v_snap.credits_usage,
      v_snap.credits_limit,
      v_lease.rate_limit_remaining,
      v_lease.rate_limit_reset_at;
    return;
  end if;

  update public.cloudinary_usage_refresh_leases
  set
    refresh_in_progress_until = v_now + make_interval(secs => greatest(5, coalesce(p_lease_seconds, 15))),
    updated_at = v_now
  where cloud_name = p_cloud_name;

  return query
  select
    'perform_refresh'::text,
    v_snap.id,
    v_snap.fetched_at,
    v_snap.provider_last_updated,
    v_snap.credits_used_percent,
    v_snap.credits_usage,
    v_snap.credits_limit,
    v_lease.rate_limit_remaining,
    v_lease.rate_limit_reset_at;
end;
$$;

revoke all on function public.claim_cloudinary_usage_refresh(text, integer, integer) from public;
grant execute on function public.claim_cloudinary_usage_refresh(text, integer, integer) to service_role;

create or replace function public.complete_cloudinary_usage_refresh(
  p_cloud_name text,
  p_rate_limit_remaining integer default null,
  p_rate_limit_reset_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('cloudinary_usage:' || p_cloud_name));

  update public.cloudinary_usage_refresh_leases
  set
    refresh_in_progress_until = null,
    rate_limit_remaining = coalesce(p_rate_limit_remaining, rate_limit_remaining),
    rate_limit_reset_at = coalesce(p_rate_limit_reset_at, rate_limit_reset_at),
    updated_at = timezone('utc', now())
  where cloud_name = p_cloud_name;
end;
$$;

revoke all on function public.complete_cloudinary_usage_refresh(text, integer, timestamptz) from public;
grant execute on function public.complete_cloudinary_usage_refresh(text, integer, timestamptz) to service_role;

-- -----------------------------------------------------------------------------
-- 7. Database-Backed Media Rate Limiting
-- -----------------------------------------------------------------------------
create table if not exists public.media_upload_rate_limits (
  user_id uuid not null references public.profiles(id) on delete cascade,
  action text not null check (
    action in ('member_upload', 'admin_sign_upload', 'admin_confirm_upload')
  ),
  window_started_at timestamptz not null default timezone('utc', now()),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  primary key (user_id, action)
);

alter table public.media_upload_rate_limits enable row level security;

create or replace function public.consume_media_rate_limit(
  p_user_id uuid,
  p_action text,
  p_max_attempts integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  remaining integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_window interval := make_interval(secs => greatest(1, coalesce(p_window_seconds, 60)));
  v_row public.media_upload_rate_limits%rowtype;
begin
  insert into public.media_upload_rate_limits (user_id, action, window_started_at, attempt_count)
  values (p_user_id, p_action, v_now, 0)
  on conflict (user_id, action) do nothing;

  select *
  into v_row
  from public.media_upload_rate_limits
  where user_id = p_user_id and action = p_action
  for update;

  if v_row.window_started_at + v_window <= v_now then
    update public.media_upload_rate_limits
    set window_started_at = v_now,
        attempt_count = 1
    where user_id = p_user_id and action = p_action
    returning * into v_row;

    return query
    select true, greatest(0, p_max_attempts - 1), v_row.window_started_at + v_window;
    return;
  end if;

  if v_row.attempt_count >= p_max_attempts then
    return query
    select false, 0, v_row.window_started_at + v_window;
    return;
  end if;

  update public.media_upload_rate_limits
  set attempt_count = v_row.attempt_count + 1
  where user_id = p_user_id and action = p_action
  returning * into v_row;

  return query
  select true, greatest(0, p_max_attempts - v_row.attempt_count), v_row.window_started_at + v_window;
end;
$$;

revoke all on function public.consume_media_rate_limit(uuid, text, integer, integer) from public;
grant execute on function public.consume_media_rate_limit(uuid, text, integer, integer) to service_role;

-- -----------------------------------------------------------------------------
-- 8. Gallery RPC & Media Storage Breakdown Helpers
-- -----------------------------------------------------------------------------
drop function if exists public.get_public_gallery_page(text, text, timestamptz, integer, integer);

create or replace function public.get_public_gallery_page(
  p_chapter_slug text default null,
  p_category text default null,
  p_since timestamptz default null,
  p_limit integer default 12,
  p_offset integer default 0
)
returns table (
  image_id uuid,
  post_id uuid,
  storage_path text,
  thumbnail_path text,
  width integer,
  height integer,
  published_at timestamptz,
  caption text,
  activity_category public.post_category,
  chapter_id uuid,
  chapter_slug text,
  chapter_name text,
  chapter_district text,
  author_name text,
  total_count bigint,
  storage_provider text,
  storage_bucket text,
  cloudinary_public_id text,
  cloudinary_version bigint,
  cloudinary_format text,
  cloudinary_eager_transform text
)
language sql
stable
security definer
set search_path = public
as $$
  with filtered as (
    select
      pi.id as image_id,
      p.id as post_id,
      pi.storage_path,
      pi.thumbnail_path,
      pi.width,
      pi.height,
      coalesce(p.published_at, p.created_at) as published_at,
      p.content as caption,
      p.activity_category,
      c.id as chapter_id,
      c.slug as chapter_slug,
      c.name as chapter_name,
      c.district as chapter_district,
      coalesce(pp.safe_display_name, 'Community Member') as author_name,
      pi.display_order,
      pi.storage_provider,
      pi.storage_bucket,
      pi.cloudinary_public_id,
      pi.cloudinary_version,
      pi.cloudinary_format,
      pi.cloudinary_eager_transform
    from public.post_images pi
    join public.posts p on p.id = pi.post_id
    join public.chapters c on c.id = p.chapter_id
    left join public.public_profiles pp on pp.id = p.author_id
    where p.status = 'approved'
      and c.status = 'active'
      and (
        (pi.storage_provider = 'supabase' and pi.storage_bucket = 'community-media-public')
        or (
          pi.storage_provider = 'cloudinary'
          and pi.storage_bucket = 'cloudinary'
          and pi.cloudinary_delivery_type = 'authenticated'
          and pi.cloudinary_public_id is not null
        )
      )
      and (nullif(p_chapter_slug, '') is null or c.slug = p_chapter_slug)
      and (nullif(p_category, '') is null or p.activity_category::text = p_category)
      and (p_since is null or p.published_at >= p_since)
  )
  select
    f.image_id,
    f.post_id,
    f.storage_path,
    f.thumbnail_path,
    f.width,
    f.height,
    f.published_at,
    f.caption,
    f.activity_category,
    f.chapter_id,
    f.chapter_slug,
    f.chapter_name,
    f.chapter_district,
    f.author_name,
    count(*) over()::bigint as total_count,
    f.storage_provider,
    f.storage_bucket,
    f.cloudinary_public_id,
    f.cloudinary_version,
    f.cloudinary_format,
    f.cloudinary_eager_transform
  from filtered f
  order by f.published_at desc, f.display_order asc
  limit greatest(1, least(coalesce(p_limit, 12), 48))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) from public;
grant execute on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) to anon, authenticated, service_role;

-- Harden total media helper against SECURITY DEFINER current_user bypass while
-- keeping signature/return type intact for get_admin_overview_stats().
create or replace function public.get_total_media_storage_bytes()
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '')
  );
  v_caller_uid uuid := auth.uid();
begin
  if v_jwt_role = 'service_role' then
    null;
  elsif v_jwt_role = 'authenticated'
        and v_caller_uid is not null
        and public.is_active_staff() then
    null;
  else
    raise exception 'Unauthorized: staff or service_role access required.' using errcode = '42501';
  end if;

  return (select coalesce(sum(file_size_bytes), 0)::bigint from public.post_images);
end;
$$;

revoke all on function public.get_total_media_storage_bytes() from public;
grant execute on function public.get_total_media_storage_bytes() to authenticated, service_role;

create or replace function public.get_media_storage_breakdown()
returns table (
  member_quota_original_bytes bigint,
  supabase_pending_original_bytes bigint,
  supabase_legacy_public_original_bytes bigint,
  cloudinary_post_master_bytes bigint,
  cloudinary_post_derived_bytes bigint,
  curated_media_master_bytes bigint,
  curated_media_derived_bytes bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '')
  );
  v_caller_uid uuid := auth.uid();
begin
  -- Never use current_user inside SECURITY DEFINER (it resolves to function owner).
  -- Strictly allow only service_role JWTs or active moderator / super_admin callers.
  if v_jwt_role = 'service_role' then
    null;
  elsif v_jwt_role = 'authenticated'
        and v_caller_uid is not null
        and public.is_moderator_or_admin() then
    null;
  else
    raise exception 'Unauthorized: moderator, super_admin, or service_role access required.'
      using errcode = '42501';
  end if;

  return query
  select
    (select coalesce(sum(file_size_bytes), 0)::bigint from public.post_images),
    (
      select coalesce(sum(file_size_bytes), 0)::bigint
      from public.post_images
      where storage_provider = 'supabase' and storage_bucket = 'community-media-pending'
    ),
    (
      select coalesce(sum(file_size_bytes), 0)::bigint
      from public.post_images
      where storage_provider = 'supabase' and storage_bucket = 'community-media-public'
    ),
    (
      select coalesce(sum(cloudinary_master_bytes), 0)::bigint
      from public.post_images
      where storage_provider = 'cloudinary'
    ),
    (
      select coalesce(sum(cloudinary_derived_bytes), 0)::bigint
      from public.post_images
      where storage_provider = 'cloudinary'
    ),
    (select coalesce(sum(bytes), 0)::bigint from public.media_assets),
    (select coalesce(sum(derived_bytes), 0)::bigint from public.media_assets);
end;
$$;

revoke all on function public.get_media_storage_breakdown() from public;
grant execute on function public.get_media_storage_breakdown() to authenticated, service_role;

-- =============================================================================
-- Safe Rollback & Recovery Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- Prerequisites before rolling back: verify no post_images rows rely on
-- storage_provider = 'cloudinary' (or reconcile them before re-applying NOT NULL).
--
--   drop function if exists public.get_media_storage_breakdown();
--   drop function if exists public.get_public_gallery_page(text, text, timestamptz, integer, integer);
--   -- Restore prior get_total_media_storage_bytes() from 0010_scalability_optimizations.sql:
--   drop function if exists public.get_total_media_storage_bytes();
--   create or replace function public.get_total_media_storage_bytes()
--   returns bigint
--   language plpgsql
--   stable
--   security definer
--   set search_path = public
--   as $$
--   begin
--     if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
--        and current_user not in ('postgres', 'supabase_admin')
--        and not public.is_active_staff() then
--       raise exception 'Unauthorized: staff or service_role access required.' using errcode = '42501';
--     end if;
--   
--     return (select coalesce(sum(file_size_bytes), 0)::bigint from public.post_images);
--   end;
--   $$;
--   revoke all on function public.get_total_media_storage_bytes() from public;
--   grant execute on function public.get_total_media_storage_bytes() to authenticated, service_role;
--
--   -- Restore prior get_public_gallery_page(...) from 0010_scalability_optimizations.sql:
--   create or replace function public.get_public_gallery_page(
--     p_chapter_slug text default null,
--     p_category text default null,
--     p_since timestamptz default null,
--     p_limit integer default 12,
--     p_offset integer default 0
--   )
--   returns table (
--     image_id uuid,
--     post_id uuid,
--     storage_path text,
--     thumbnail_path text,
--     width integer,
--     height integer,
--     published_at timestamptz,
--     caption text,
--     activity_category public.post_category,
--     chapter_id uuid,
--     chapter_slug text,
--     chapter_name text,
--     chapter_district text,
--     author_name text,
--     total_count bigint
--   )
--   language sql
--   stable
--   security definer
--   set search_path = public
--   as $$
--     with filtered as (
--       select
--         pi.id as image_id,
--         p.id as post_id,
--         pi.storage_path,
--         pi.thumbnail_path,
--         pi.width,
--         pi.height,
--         coalesce(p.published_at, p.created_at) as published_at,
--         p.content as caption,
--         p.activity_category,
--         c.id as chapter_id,
--         c.slug as chapter_slug,
--         c.name as chapter_name,
--         c.district as chapter_district,
--         coalesce(pp.safe_display_name, 'Community Member') as author_name,
--         pi.display_order
--       from public.post_images pi
--       join public.posts p on p.id = pi.post_id
--       join public.chapters c on c.id = p.chapter_id
--       left join public.public_profiles pp on pp.id = p.author_id
--       where p.status = 'approved'
--         and c.status = 'active'
--         and pi.storage_bucket = 'community-media-public'
--         and (nullif(p_chapter_slug, '') is null or c.slug = p_chapter_slug)
--         and (nullif(p_category, '') is null or p.activity_category::text = p_category)
--         and (p_since is null or p.published_at >= p_since)
--     )
--     select
--       f.image_id,
--       f.post_id,
--       f.storage_path,
--       f.thumbnail_path,
--       f.width,
--       f.height,
--       f.published_at,
--       f.caption,
--       f.activity_category,
--       f.chapter_id,
--       f.chapter_slug,
--       f.chapter_name,
--       f.chapter_district,
--       f.author_name,
--       count(*) over()::bigint as total_count
--     from filtered f
--     order by f.published_at desc, f.display_order asc
--     limit greatest(1, least(coalesce(p_limit, 12), 48))
--     offset greatest(0, coalesce(p_offset, 0));
--   $$;
--   revoke all on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) from public;
--   grant execute on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) to anon, authenticated, service_role;
--
--   drop function if exists public.consume_media_rate_limit(uuid, text, integer, integer);
--   drop table if exists public.media_upload_rate_limits;
--   drop function if exists public.complete_cloudinary_usage_refresh(text, integer, timestamptz);
--   drop function if exists public.claim_cloudinary_usage_refresh(text, integer, integer);
--   drop table if exists public.cloudinary_usage_refresh_leases;
--   drop table if exists public.cloudinary_usage_snapshots;
--   drop function if exists public.claim_media_cleanup_batch(text, integer, integer);
--   drop trigger if exists trg_media_cleanup_queue_updated_at on public.media_cleanup_queue;
--   drop table if exists public.media_cleanup_queue;
--   drop trigger if exists trg_media_upload_intents_updated_at on public.media_upload_intents;
--   drop table if exists public.media_upload_intents;
--   alter table public.events drop column if exists cover_media_asset_id;
--   drop table if exists public.media_assets;
--
--   drop trigger if exists trg_sync_profile_storage_bytes on public.post_images;
--   drop trigger if exists trg_10_enforce_post_images_quota on public.post_images;
--   drop function if exists public.enforce_post_images_quota_and_immutability();
--   -- Restore prior sync_profile_storage_bytes() from 0010 & trigger from 0004:
--   create or replace function public.sync_profile_storage_bytes()
--   returns trigger
--   language plpgsql
--   security definer
--   set search_path = public
--   as $$
--   begin
--     perform set_config('app.internal_storage_sync', 'on', true);
--   
--     if tg_op = 'INSERT' then
--       update public.profiles
--       set storage_bytes_used = storage_bytes_used + new.file_size_bytes
--       where id = new.uploader_id;
--       perform set_config('app.internal_storage_sync', 'off', true);
--       return new;
--     elsif tg_op = 'DELETE' then
--       update public.profiles
--       set storage_bytes_used = greatest(0, storage_bytes_used - old.file_size_bytes)
--       where id = old.uploader_id;
--       perform set_config('app.internal_storage_sync', 'off', true);
--       return old;
--     end if;
--   
--     perform set_config('app.internal_storage_sync', 'off', true);
--     return null;
--   end;
--   $$;
--   drop trigger if exists trg_sync_profile_storage_bytes on public.post_images;
--   create trigger trg_sync_profile_storage_bytes
--     after insert or delete on public.post_images
--     for each row execute function public.sync_profile_storage_bytes();
--
--   drop index if exists public.idx_post_images_storage_provider;
--   drop index if exists public.uq_post_images_cloudinary_public_id;
--   alter table public.post_images
--     drop constraint if exists chk_post_images_provider_fields,
--     drop constraint if exists chk_post_images_file_size_positive,
--     drop constraint if exists chk_post_images_cloudinary_derived_bytes,
--     drop constraint if exists chk_post_images_cloudinary_master_bytes,
--     drop constraint if exists chk_post_images_cloudinary_delivery_type,
--     drop constraint if exists chk_post_images_storage_provider,
--     drop constraint if exists chk_post_images_storage_bucket,
--     drop column if exists cloudinary_eager_transform,
--     drop column if exists cloudinary_derived_bytes,
--     drop column if exists cloudinary_master_bytes,
--     drop column if exists cloudinary_format,
--     drop column if exists cloudinary_version,
--     drop column if exists cloudinary_delivery_type,
--     drop column if exists cloudinary_public_id,
--     drop column if exists storage_provider;
--   -- Only after all rows have non-null storage_path/thumbnail_path & supabase buckets:
--   alter table public.post_images
--     alter column storage_path set not null,
--     alter column thumbnail_path set not null,
--     add constraint post_images_storage_bucket_check
--       check (storage_bucket in ('community-media-pending', 'community-media-public'));
