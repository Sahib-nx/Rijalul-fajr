-- =============================================================================
-- Rijāl al-Fajr Kashmir — Masjid Community System Upgrade
-- Migration: 0012_masjid_system.sql (Idempotent & Backwards-Compatible)
-- Keeps internal table names (chapters, chapter_members, join_requests) intact
-- so existing records, foreign keys, posts, events, and notifications remain
-- 100% intact, while adding Masjid registration, private representative
-- details, normalised locality search, strict lifecycle states, and safe
-- aggregate member counts.
-- =============================================================================

-- 1. Extend chapter_status enum with explicit rejected & suspended states
do $$ begin
  alter type public.chapter_status add value if not exists 'rejected';
exception when duplicate_object then null;
end $$;

do $$ begin
  alter type public.chapter_status add value if not exists 'suspended';
exception when duplicate_object then null;
end $$;

-- 2. Extend public.chapters with Masjid address, landmark, workflow & search columns
alter table public.chapters
  alter column description set default '';

alter table public.chapters
  add column if not exists address text,
  add column if not exists landmark text,
  add column if not exists submitted_by uuid references public.profiles(id) on delete set null,
  add column if not exists reviewed_by uuid references public.profiles(id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists rejection_reason text,
  add column if not exists normalized_name text,
  add column if not exists normalized_district text,
  add column if not exists normalized_area text,
  add column if not exists legacy_needs_review boolean not null default false;

create index if not exists idx_chapters_normalized_lookup
  on public.chapters(normalized_district, normalized_area, normalized_name);

create index if not exists idx_chapters_submitted_by
  on public.chapters(submitted_by, created_at desc);

-- 3. Normalisation + Duplicate Prevention Trigger for Masjids
create or replace function public.sync_chapter_normalized_fields()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_dup_exists boolean;
begin
  new.name := trim(coalesce(new.name, ''));
  new.district := trim(coalesce(new.district, ''));
  new.area := trim(coalesce(new.area, ''));
  new.description := coalesce(trim(new.description), '');
  new.address := nullif(trim(coalesce(new.address, '')), '');
  new.landmark := nullif(trim(coalesce(new.landmark, '')), '');

  new.normalized_name := lower(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.normalized_district := lower(regexp_replace(new.district, '\s+', ' ', 'g'));
  new.normalized_area := lower(regexp_replace(new.area, '\s+', ' ', 'g'));

  if new.status::text <> 'rejected' then
    select exists (
      select 1
      from public.chapters c
      where c.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
        and c.status::text <> 'rejected'
        and c.normalized_district = new.normalized_district
        and c.normalized_area = new.normalized_area
        and c.normalized_name = new.normalized_name
    ) into v_dup_exists;

    if v_dup_exists then
      raise exception 'A Masjid with this name already exists or is pending review in % (%).', new.area, new.district
        using errcode = '23505';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_chapters_normalize_fields on public.chapters;
create trigger trg_chapters_normalize_fields
  before insert or update on public.chapters
  for each row execute function public.sync_chapter_normalized_fields();

-- Backfill existing chapters safely without altering valid records or inventing data
update public.chapters
set
  normalized_name = lower(regexp_replace(trim(coalesce(name, '')), '\s+', ' ', 'g')),
  normalized_district = lower(regexp_replace(trim(coalesce(district, '')), '\s+', ' ', 'g')),
  normalized_area = lower(regexp_replace(trim(coalesce(area, '')), '\s+', ' ', 'g')),
  legacy_needs_review = (
    char_length(trim(coalesce(name, ''))) < 3
    or char_length(trim(coalesce(district, ''))) < 2
    or char_length(trim(coalesce(area, ''))) < 2
  )
where normalized_name is null
   or normalized_district is null
   or normalized_area is null;

-- 4. Guard privileged Masjid/chapter columns when coordinators edit assigned listings
create or replace function public.guard_chapter_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role public.user_role;
begin
  if auth.uid() is null then
    return new;
  end if;

  select role into caller_role from public.profiles where id = auth.uid();

  if caller_role not in ('moderator', 'super_admin') then
    if new.status is distinct from old.status
       or new.coordinator_id is distinct from old.coordinator_id
       or new.submitted_by is distinct from old.submitted_by
       or new.reviewed_by is distinct from old.reviewed_by
       or new.reviewed_at is distinct from old.reviewed_at
       or new.rejection_reason is distinct from old.rejection_reason
       or new.name is distinct from old.name
       or new.slug is distinct from old.slug
       or new.district is distinct from old.district
       or new.area is distinct from old.area then
      raise exception 'Only authorised administrators may change Masjid registration status or identity fields.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_chapter_privileged_columns on public.chapters;
create trigger trg_guard_chapter_privileged_columns
  before update on public.chapters
  for each row execute function public.guard_chapter_privileged_columns();

-- 5. Dedicated private table for Masjid registration representative details
-- Never publicly readable; only applicant (own row) and moderator/super_admin can read.
create table if not exists public.masjid_registration_details (
  chapter_id uuid primary key references public.chapters(id) on delete cascade,
  submitted_by uuid not null references auth.users(id) on delete cascade,
  representative_name text not null check (char_length(trim(representative_name)) between 2 and 100),
  representative_phone text not null check (char_length(trim(representative_phone)) between 7 and 25),
  representative_email text not null check (char_length(trim(representative_email)) between 3 and 254),
  authorization_confirmed boolean not null check (authorization_confirmed = true),
  authorization_confirmed_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_masjid_reg_details_updated_at on public.masjid_registration_details;
create trigger trg_masjid_reg_details_updated_at
  before update on public.masjid_registration_details
  for each row execute function public.set_updated_at();

alter table public.masjid_registration_details enable row level security;

revoke all on public.masjid_registration_details from anon;
revoke all on public.masjid_registration_details from public;
grant select, insert, update, delete on public.masjid_registration_details to authenticated;
grant all privileges on public.masjid_registration_details to service_role;

drop policy if exists "Applicants and admins can view masjid registration details" on public.masjid_registration_details;
create policy "Applicants and admins can view masjid registration details"
  on public.masjid_registration_details for select
  to authenticated
  using (
    submitted_by = (select auth.uid())
    or public.is_moderator_or_admin()
  );

drop policy if exists "Active members can submit own masjid registration details" on public.masjid_registration_details;
create policy "Active members can submit own masjid registration details"
  on public.masjid_registration_details for insert
  to authenticated
  with check (
    submitted_by = (select auth.uid())
    and public.is_active_member()
    and authorization_confirmed = true
  );

drop policy if exists "Moderators and admins can manage masjid registration details" on public.masjid_registration_details;
create policy "Moderators and admins can manage masjid registration details"
  on public.masjid_registration_details for update
  to authenticated
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());

drop policy if exists "Moderators and admins can delete masjid registration details" on public.masjid_registration_details;
create policy "Moderators and admins can delete masjid registration details"
  on public.masjid_registration_details for delete
  to authenticated
  using (public.is_moderator_or_admin());

-- 6. Harden public.chapters & public.join_requests RLS policies
drop policy if exists "Anyone can view active chapters" on public.chapters;
create policy "Anyone can view active chapters"
  on public.chapters for select
  using (
    status::text = 'active'
    or coordinator_id = (select auth.uid())
    or submitted_by = (select auth.uid())
    or public.is_moderator_or_admin()
  );

drop policy if exists "Super admins can create chapters" on public.chapters;
drop policy if exists "Authenticated members can submit pending masjids; super admins can create any" on public.chapters;
create policy "Authenticated members can submit pending masjids; super admins can create any"
  on public.chapters for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (
      public.is_active_member()
      and submitted_by = (select auth.uid())
      and status::text = 'pending'
      and reviewed_by is null
      and reviewed_at is null
      and coordinator_id is null
    )
  );

drop policy if exists "Super admins or assigned coordinators can update chapters" on public.chapters;
drop policy if exists "Admins, moderators, or assigned coordinators can update chapters" on public.chapters;
create policy "Admins, moderators, or assigned coordinators can update chapters"
  on public.chapters for update
  to authenticated
  using (
    public.is_moderator_or_admin()
    or (
      coordinator_id = (select auth.uid())
      and status::text = 'active'
      and public.is_active_member()
    )
  )
  with check (
    public.is_moderator_or_admin()
    or (
      coordinator_id = (select auth.uid())
      and status::text = 'active'
      and public.is_active_member()
    )
  );

-- Prevent join requests targeting non-approved Masjids & allow applicants to cancel pending requests
drop policy if exists "Signed-in active members can submit join or chapter requests" on public.join_requests;
create policy "Signed-in active members can submit join or chapter requests"
  on public.join_requests for insert
  to authenticated
  with check (
    (select auth.uid()) is not null
    and applicant_id = (select auth.uid())
    and public.is_active_member()
    and status = 'pending'
    and reviewed_by is null
    and (
      chapter_id is null
      or exists (
        select 1 from public.chapters c
        where c.id = chapter_id
          and c.status::text = 'active'
      )
    )
  );

drop policy if exists "Applicants can cancel their own pending join requests" on public.join_requests;
create policy "Applicants can cancel their own pending join requests"
  on public.join_requests for delete
  to authenticated
  using (
    applicant_id = (select auth.uid())
    and status = 'pending'
  );

-- Prevent enrolling members into suspended/pending/rejected Masjids even via coordinator/admin client
drop policy if exists "Admins, moderators, and coordinators can enroll members into chapters" on public.chapter_members;
create policy "Admins, moderators, and coordinators can enroll members into chapters"
  on public.chapter_members for insert
  to authenticated
  with check (
    (
      public.is_moderator_or_admin()
      or public.is_chapter_coordinator(chapter_id)
    )
    and exists (
      select 1 from public.chapters c
      where c.id = chapter_id
        and c.status::text = 'active'
    )
  );

-- 7. Safe aggregate member count RPC for approved Masjids (never exposes member PII)
create or replace function public.get_masjid_member_counts(p_chapter_ids uuid[] default null)
returns table (
  chapter_id uuid,
  member_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id as chapter_id,
    count(cm.id)::bigint as member_count
  from public.chapters c
  left join public.chapter_members cm on cm.chapter_id = c.id
  where c.status::text = 'active'
    and (p_chapter_ids is null or c.id = any(p_chapter_ids))
  group by c.id;
$$;

revoke all on function public.get_masjid_member_counts(uuid[]) from public;
grant execute on function public.get_masjid_member_counts(uuid[]) to anon, authenticated, service_role;

-- 8. Extend Admin Overview Metrics RPC with Masjid registration & membership counts
drop function if exists public.get_admin_overview_stats();
create or replace function public.get_admin_overview_stats()
returns table (
  total_members bigint,
  active_chapters bigint,
  total_chapters bigint,
  pending_posts bigint,
  upcoming_events bigint,
  pending_join_requests bigint,
  open_reports bigint,
  storage_bytes_used bigint,
  pending_masjids bigint,
  rejected_masjids bigint,
  suspended_masjids bigint,
  total_masjid_memberships bigint
)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if not public.is_active_staff() then
    raise exception 'Unauthorized: staff access required.' using errcode = '42501';
  end if;

  return query
  select
    (select count(*)::bigint from public.profiles),
    (select count(*)::bigint from public.chapters where status::text = 'active'),
    (select count(*)::bigint from public.chapters),
    (select count(*)::bigint from public.posts where status = 'pending'),
    (
      select count(*)::bigint
      from public.events
      where status = 'published'
        and starts_at >= timezone('utc', now())
    ),
    (select count(*)::bigint from public.join_requests where status = 'pending'),
    (select count(*)::bigint from public.reports where status in ('open', 'under_review')),
    public.get_total_media_storage_bytes(),
    (select count(*)::bigint from public.chapters where status::text = 'pending'),
    (select count(*)::bigint from public.chapters where status::text = 'rejected'),
    (select count(*)::bigint from public.chapters where status::text in ('suspended', 'inactive')),
    (select count(*)::bigint from public.chapter_members);
end;
$$;

revoke all on function public.get_admin_overview_stats() from public;
grant execute on function public.get_admin_overview_stats() to authenticated;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- To roll back schema additions safely while preserving chapters & members:
--   drop function if exists public.get_masjid_member_counts(uuid[]);
--   drop trigger if exists trg_masjid_reg_details_updated_at on public.masjid_registration_details;
--   drop table if exists public.masjid_registration_details;
--   drop trigger if exists trg_guard_chapter_privileged_columns on public.chapters;
--   drop function if exists public.guard_chapter_privileged_columns();
--   drop trigger if exists trg_chapters_normalize_fields on public.chapters;
--   drop function if exists public.sync_chapter_normalized_fields();
--   alter table public.chapters
--     drop column if exists legacy_needs_review,
--     drop column if exists normalized_area,
--     drop column if exists normalized_district,
--     drop column if exists normalized_name,
--     drop column if exists rejection_reason,
--     drop column if exists reviewed_at,
--     drop column if exists reviewed_by,
--     drop column if exists submitted_by,
--     drop column if exists landmark,
--     drop column if exists address;
