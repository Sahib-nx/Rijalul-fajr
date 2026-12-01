-- =============================================================================
-- Rijāl al-Fajr Kashmir — Private Personal Salah Tracker
-- Migration: 0011_salah_tracker.sql (Idempotent)
-- Strictly private per-user worship tracking with owner-only RLS.
-- Admins, moderators, coordinators, and public users CANNOT read other
-- members' entries.
-- =============================================================================

create table if not exists public.salah_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  prayer_date date not null,
  prayer_name text not null check (
    prayer_name in ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha')
  ),
  status text not null check (
    status in ('on_time', 'late', 'missed', 'not_applicable')
  ),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, prayer_date, prayer_name)
);

create index if not exists idx_salah_entries_user_date
  on public.salah_entries(user_id, prayer_date desc);

drop trigger if exists trg_salah_entries_updated_at on public.salah_entries;
create trigger trg_salah_entries_updated_at
  before update on public.salah_entries
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Strict Owner-Only Row Level Security
-- -----------------------------------------------------------------------------
alter table public.salah_entries enable row level security;

revoke all on public.salah_entries from anon;
revoke all on public.salah_entries from public;
grant select, insert, update, delete on public.salah_entries to authenticated;
grant all privileges on public.salah_entries to service_role;

drop policy if exists "Users can view only their own salah entries" on public.salah_entries;
create policy "Users can view only their own salah entries"
  on public.salah_entries for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert only their own salah entries" on public.salah_entries;
create policy "Users can insert only their own salah entries"
  on public.salah_entries for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update only their own salah entries" on public.salah_entries;
create policy "Users can update only their own salah entries"
  on public.salah_entries for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete only their own salah entries" on public.salah_entries;
create policy "Users can delete only their own salah entries"
  on public.salah_entries for delete
  to authenticated
  using ((select auth.uid()) = user_id);
