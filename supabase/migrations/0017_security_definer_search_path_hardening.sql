-- =============================================================================
-- Rijāl al-Fajr Kashmir — SECURITY DEFINER Search Path Hardening
-- Migration: 0017_security_definer_search_path_hardening.sql
--
-- Phase 3G.3 hardening for two SECURITY DEFINER functions identified during
-- live catalog audit:
--   1. public.consume_media_rate_limit(uuid, text, integer, integer)
--   2. public.sync_profile_storage_bytes()
--
-- Additive & idempotent: sets search_path = pg_catalog, pg_temp and qualifies
-- all application tables with public. (and built-ins with pg_catalog.) while
-- preserving signatures, return types, trigger attachment, behavior, and ACLs.
-- =============================================================================

-- 1. Harden public.consume_media_rate_limit(uuid, text, integer, integer)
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
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_window interval := pg_catalog.make_interval(secs => greatest(1, coalesce(p_window_seconds, 60)));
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

revoke all on function public.consume_media_rate_limit(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_media_rate_limit(uuid, text, integer, integer) to service_role;

-- 2. Harden public.sync_profile_storage_bytes()
create or replace function public.sync_profile_storage_bytes()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_delta bigint;
begin
  perform pg_catalog.set_config('app.internal_storage_sync', 'on', true);

  if tg_op = 'INSERT' then
    update public.profiles
    set storage_bytes_used = coalesce(storage_bytes_used, 0) + new.file_size_bytes
    where id = new.uploader_id;

    perform pg_catalog.set_config('app.internal_storage_sync', 'off', true);
    return new;
  elsif tg_op = 'UPDATE' then
    if new.file_size_bytes is distinct from old.file_size_bytes then
      v_delta := new.file_size_bytes::bigint - old.file_size_bytes::bigint;
      update public.profiles
      set storage_bytes_used = greatest(0, coalesce(storage_bytes_used, 0) + v_delta)
      where id = new.uploader_id;
    end if;

    perform pg_catalog.set_config('app.internal_storage_sync', 'off', true);
    return new;
  elsif tg_op = 'DELETE' then
    perform 1
    from public.profiles
    where id = old.uploader_id
    for update;

    update public.profiles
    set storage_bytes_used = greatest(0, coalesce(storage_bytes_used, 0) - old.file_size_bytes)
    where id = old.uploader_id;

    perform pg_catalog.set_config('app.internal_storage_sync', 'off', true);
    return old;
  end if;

  perform pg_catalog.set_config('app.internal_storage_sync', 'off', true);
  return null;
exception
  when others then
    perform pg_catalog.set_config('app.internal_storage_sync', 'off', true);
    raise;
end;
$$;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- To revert only search_path on both functions to migration 0013 behavior:
--   alter function public.consume_media_rate_limit(uuid, text, integer, integer) set search_path = public;
--   alter function public.sync_profile_storage_bytes() set search_path = public;
