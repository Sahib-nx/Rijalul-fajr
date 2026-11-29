-- =============================================================================
-- Rijāl al-Fajr Kashmir — Initial Relational Schema (Idempotent)
-- Migration: 0001_initial_schema.sql
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Enums (Safe to re-run)
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.user_role as enum (
    'visitor',
    'member',
    'chapter_coordinator',
    'moderator',
    'super_admin'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.account_status as enum (
    'pending',
    'active',
    'suspended'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.moderation_status as enum (
    'pending',
    'approved',
    'rejected',
    'removed'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.chapter_status as enum (
    'pending',
    'active',
    'inactive'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.event_status as enum (
    'draft',
    'published',
    'cancelled'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.resource_type as enum (
    'article',
    'guide',
    'islamic_resource',
    'external_link'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.join_request_type as enum (
    'general_member',
    'volunteer',
    'parent_guardian',
    'new_chapter'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.join_request_status as enum (
    'pending',
    'approved',
    'rejected'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.report_target_type as enum (
    'post',
    'comment'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.report_status as enum (
    'open',
    'under_review',
    'resolved',
    'dismissed'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.notification_type as enum (
    'post_approved',
    'post_rejected',
    'new_comment',
    'chapter_announcement',
    'event_update',
    'system'
  );
exception when duplicate_object then null;
end $$;

-- -----------------------------------------------------------------------------
-- Timestamp helper trigger
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. Profiles (Safeguarding-first: no private phone/email stored publicly)
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 2 and 60),
  avatar_url text,
  bio text check (bio is null or char_length(bio) <= 400),
  district text,
  area text,
  role public.user_role not null default 'member',
  status public.account_status not null default 'active',
  is_minor_managed boolean not null default false,
  guardian_name text,
  guardian_consent_confirmed boolean not null default false,
  storage_bytes_used bigint not null default 0 check (storage_bytes_used >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint minor_managed_requires_guardian_consent check (
    is_minor_managed = false or (guardian_consent_confirmed = true and guardian_name is not null and char_length(trim(guardian_name)) >= 2)
  )
);

create index if not exists idx_profiles_role on public.profiles(role);
create index if not exists idx_profiles_status on public.profiles(status);
create index if not exists idx_profiles_district on public.profiles(district);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Chapters
-- -----------------------------------------------------------------------------
create table if not exists public.chapters (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name text not null check (char_length(trim(name)) between 3 and 100),
  district text not null,
  area text not null,
  description text not null,
  approved_contact text,
  coordinator_id uuid references public.profiles(id) on delete set null,
  status public.chapter_status not null default 'pending',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_chapters_status_district on public.chapters(status, district);
create index if not exists idx_chapters_coordinator on public.chapters(coordinator_id);

drop trigger if exists trg_chapters_updated_at on public.chapters;
create trigger trg_chapters_updated_at
  before update on public.chapters
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Chapter Members
-- -----------------------------------------------------------------------------
create table if not exists public.chapter_members (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid not null references public.chapters(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  is_primary boolean not null default true,
  joined_at timestamptz not null default timezone('utc', now()),
  unique (chapter_id, profile_id)
);

create index if not exists idx_chapter_members_profile on public.chapter_members(profile_id);
create index if not exists idx_chapter_members_chapter on public.chapter_members(chapter_id);

-- -----------------------------------------------------------------------------
-- 4. Posts (Always start as 'pending' moderation)
-- -----------------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  chapter_id uuid not null references public.chapters(id) on delete restrict,
  content text not null check (char_length(trim(content)) between 5 and 2500),
  status public.moderation_status not null default 'pending',
  contains_minor_imagery boolean not null default false,
  parental_consent_attested boolean not null default false,
  moderation_reason text,
  moderated_by uuid references public.profiles(id) on delete set null,
  moderated_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint minor_imagery_requires_consent check (
    contains_minor_imagery = false or parental_consent_attested = true
  )
);

create index if not exists idx_posts_feed_approved on public.posts(status, published_at desc) where status = 'approved';
create index if not exists idx_posts_chapter_status on public.posts(chapter_id, status, published_at desc);
create index if not exists idx_posts_author on public.posts(author_id, created_at desc);

drop trigger if exists trg_posts_updated_at on public.posts;
create trigger trg_posts_updated_at
  before update on public.posts
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Post Images (Max 4 images per post enforced in app + trigger, <= 5 MB)
-- -----------------------------------------------------------------------------
create table if not exists public.post_images (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  uploader_id uuid not null references public.profiles(id) on delete cascade,
  storage_bucket text not null check (storage_bucket in ('community-media-pending', 'community-media-public')),
  storage_path text not null,
  thumbnail_path text not null,
  mime_type text not null check (mime_type in ('image/webp', 'image/jpeg', 'image/png')),
  file_size_bytes integer not null check (file_size_bytes > 0 and file_size_bytes <= 5242880),
  width integer,
  height integer,
  sha256_hash text not null,
  display_order smallint not null default 0 check (display_order between 0 and 3),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_post_images_post on public.post_images(post_id, display_order);
create index if not exists idx_post_images_hash_uploader on public.post_images(uploader_id, sha256_hash);

create or replace function public.enforce_max_post_images()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  img_count integer;
begin
  select count(*) into img_count from public.post_images where post_id = new.post_id;
  if img_count >= 4 then
    raise exception 'A post may contain at most 4 photographs.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_max_post_images on public.post_images;
create trigger trg_enforce_max_post_images
  before insert on public.post_images
  for each row execute function public.enforce_max_post_images();

-- -----------------------------------------------------------------------------
-- 6. Comments
-- -----------------------------------------------------------------------------
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 1000),
  status public.moderation_status not null default 'approved',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_comments_post_status on public.comments(post_id, status, created_at asc);

drop trigger if exists trg_comments_updated_at on public.comments;
create trigger trg_comments_updated_at
  before update on public.comments
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. Appreciation Reactions
-- -----------------------------------------------------------------------------
create table if not exists public.reactions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  unique (post_id, profile_id)
);

create index if not exists idx_reactions_post on public.reactions(post_id);

-- -----------------------------------------------------------------------------
-- 8. Events
-- -----------------------------------------------------------------------------
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  chapter_id uuid references public.chapters(id) on delete set null,
  title text not null check (char_length(trim(title)) between 3 and 140),
  summary text not null,
  description text not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  location_summary text not null,
  registration_required boolean not null default false,
  max_capacity integer check (max_capacity is null or max_capacity > 0),
  status public.event_status not null default 'draft',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_events_status_starts on public.events(status, starts_at asc);
create index if not exists idx_events_chapter on public.events(chapter_id);

drop trigger if exists trg_events_updated_at on public.events;
create trigger trg_events_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 9. Event Registrations (Private — never exposed publicly)
-- -----------------------------------------------------------------------------
create table if not exists public.event_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  registrant_name text not null check (char_length(trim(registrant_name)) between 2 and 100),
  registrant_email text not null,
  participant_type text not null default 'adult' check (participant_type in ('adult', 'parent_for_minor')),
  guardian_confirmed boolean not null default false,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  constraint parent_registration_requires_confirmation check (
    participant_type <> 'parent_for_minor' or guardian_confirmed = true
  )
);

create index if not exists idx_event_registrations_event on public.event_registrations(event_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 10. Beneficial Resources
-- -----------------------------------------------------------------------------
create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  title text not null check (char_length(trim(title)) between 3 and 160),
  summary text not null,
  content text,
  resource_type public.resource_type not null,
  external_url text,
  source_attribution text,
  is_published boolean not null default false,
  published_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_resources_published on public.resources(is_published, published_at desc);

drop trigger if exists trg_resources_updated_at on public.resources;
create trigger trg_resources_updated_at
  before update on public.resources
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 11. Notifications
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  type public.notification_type not null,
  title text not null,
  body text not null,
  link_url text,
  is_read boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_notifications_recipient on public.notifications(recipient_id, is_read, created_at desc);

-- -----------------------------------------------------------------------------
-- 12. Reports
-- -----------------------------------------------------------------------------
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type public.report_target_type not null,
  post_id uuid references public.posts(id) on delete cascade,
  comment_id uuid references public.comments(id) on delete cascade,
  reason_category text not null,
  details text,
  status public.report_status not null default 'open',
  resolved_by uuid references public.profiles(id) on delete set null,
  resolution_note text,
  resolved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint report_target_check check (
    (target_type = 'post' and post_id is not null and comment_id is null) or
    (target_type = 'comment' and comment_id is not null and post_id is null)
  )
);

create index if not exists idx_reports_status on public.reports(status, created_at desc);

drop trigger if exists trg_reports_updated_at on public.reports;
create trigger trg_reports_updated_at
  before update on public.reports
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 13. Moderation Logs (Immutable Audit Trail)
-- -----------------------------------------------------------------------------
create table if not exists public.moderation_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null,
  target_table text not null,
  target_id uuid not null,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_moderation_logs_created on public.moderation_logs(created_at desc);
create index if not exists idx_moderation_logs_target on public.moderation_logs(target_table, target_id);

-- -----------------------------------------------------------------------------
-- 14. Join & New Chapter Requests
-- -----------------------------------------------------------------------------
create table if not exists public.join_requests (
  id uuid primary key default gen_random_uuid(),
  request_type public.join_request_type not null,
  applicant_name text not null check (char_length(trim(applicant_name)) between 2 and 100),
  email text not null,
  phone text,
  district text not null,
  area text not null,
  chapter_id uuid references public.chapters(id) on delete set null,
  proposed_chapter_name text,
  guardian_relationship text,
  guardian_consent boolean not null default false,
  notes text,
  status public.join_request_status not null default 'pending',
  reviewed_by uuid references public.profiles(id) on delete set null,
  review_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_join_requests_status on public.join_requests(status, created_at desc);

drop trigger if exists trg_join_requests_updated_at on public.join_requests;
create trigger trg_join_requests_updated_at
  before update on public.join_requests
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 15. Contact Messages
-- -----------------------------------------------------------------------------
create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  sender_name text not null check (char_length(trim(sender_name)) between 2 and 100),
  email text not null,
  district text,
  subject text not null check (char_length(trim(subject)) between 2 and 140),
  message text not null check (char_length(trim(message)) between 5 and 3000),
  is_resolved boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

-- -----------------------------------------------------------------------------
-- Auth User Signup Trigger: ALWAYS defaults role to 'member'
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  safe_name text;
  minor_flag boolean;
  g_name text;
  g_consent boolean;
begin
  safe_name := coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 'Community Member');
  minor_flag := coalesce((new.raw_user_meta_data ->> 'is_minor_managed')::boolean, false);
  g_name := nullif(trim(new.raw_user_meta_data ->> 'guardian_name'), '');
  g_consent := coalesce((new.raw_user_meta_data ->> 'guardian_consent_confirmed')::boolean, false);

  if minor_flag and (not g_consent or g_name is null) then
    minor_flag := false;
    g_name := null;
    g_consent := false;
  end if;

  insert into public.profiles (
    id,
    display_name,
    district,
    role,
    status,
    is_minor_managed,
    guardian_name,
    guardian_consent_confirmed
  ) values (
    new.id,
    left(safe_name, 60),
    nullif(trim(new.raw_user_meta_data ->> 'district'), ''),
    'member',
    'active',
    minor_flag,
    g_name,
    g_consent
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- Prevent non-super_admin users from modifying role, status, or storage_bytes_used
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_privileged_columns()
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

  if caller_role is distinct from 'super_admin' then
    if new.role is distinct from old.role then
      raise exception 'Only a Super Admin may modify account roles.';
    end if;
    if new.status is distinct from old.status then
      raise exception 'Only a Super Admin may modify account status.';
    end if;
    if new.storage_bytes_used is distinct from old.storage_bytes_used then
      raise exception 'Storage usage is managed by the system.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_privileged_columns on public.profiles;
create trigger trg_guard_profile_privileged_columns
  before update on public.profiles
  for each row execute function public.guard_profile_privileged_columns();
