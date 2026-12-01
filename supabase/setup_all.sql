-- =============================================================================
-- RijÄl al-Fajr Kashmir â€” Initial Relational Schema (Idempotent)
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
-- 9. Event Registrations (Private â€” never exposed publicly)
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
-- =============================================================================
-- RijÄl al-Fajr Kashmir â€” Row Level Security Policies & Safeguarding Views
-- Migration: 0002_rls_policies.sql (Idempotent)
-- =============================================================================

create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and status = 'active'
      and role in ('member', 'chapter_coordinator', 'moderator', 'super_admin')
  );
$$;

create or replace function public.is_moderator_or_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and status = 'active'
      and role in ('moderator', 'super_admin')
  );
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and status = 'active'
      and role = 'super_admin'
  );
$$;

create or replace function public.is_chapter_coordinator(target_chapter_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.chapters c
    join public.profiles p on p.id = auth.uid()
    where c.id = target_chapter_id
      and c.coordinator_id = auth.uid()
      and p.status = 'active'
      and p.role in ('chapter_coordinator', 'moderator', 'super_admin')
  );
$$;

-- Safe public view exposing only non-identifying display attributes
create or replace view public.public_profiles
with (security_invoker = false)
as
select
  id,
  case
    when is_minor_managed then left(display_name, 1) || '. (Youth Member)'
    else display_name
  end as safe_display_name,
  avatar_url,
  district,
  role,
  is_minor_managed
from public.profiles
where status = 'active';

-- Schema & table-level privileges (row access remains strictly governed by RLS)
grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on public.public_profiles, public.chapters, public.posts, public.post_images, public.comments, public.reactions, public.events, public.resources to anon;
grant insert on public.join_requests, public.contact_messages, public.event_registrations to anon;

-- -----------------------------------------------------------------------------
-- Enable RLS on all tables
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.chapters enable row level security;
alter table public.chapter_members enable row level security;
alter table public.posts enable row level security;
alter table public.post_images enable row level security;
alter table public.comments enable row level security;
alter table public.reactions enable row level security;
alter table public.events enable row level security;
alter table public.event_registrations enable row level security;
alter table public.resources enable row level security;
alter table public.notifications enable row level security;
alter table public.reports enable row level security;
alter table public.moderation_logs enable row level security;
alter table public.join_requests enable row level security;
alter table public.contact_messages enable row level security;

-- -----------------------------------------------------------------------------
-- 1. Profiles
-- -----------------------------------------------------------------------------
drop policy if exists "Users can view their own full profile" on public.profiles;
create policy "Users can view their own full profile"
  on public.profiles for select
  using (auth.uid() = id or public.is_moderator_or_admin());

drop policy if exists "Users can update their own non-privileged profile fields" on public.profiles;
create policy "Users can update their own non-privileged profile fields"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Super admins can update any profile" on public.profiles;
create policy "Super admins can update any profile"
  on public.profiles for update
  using (public.is_super_admin())
  with check (public.is_super_admin());

-- -----------------------------------------------------------------------------
-- 2. Chapters
-- -----------------------------------------------------------------------------
drop policy if exists "Anyone can view active chapters" on public.chapters;
create policy "Anyone can view active chapters"
  on public.chapters for select
  using (
    status = 'active'
    or coordinator_id = auth.uid()
    or public.is_moderator_or_admin()
  );

drop policy if exists "Super admins can create chapters" on public.chapters;
create policy "Super admins can create chapters"
  on public.chapters for insert
  with check (public.is_super_admin());

drop policy if exists "Super admins or assigned coordinators can update chapters" on public.chapters;
create policy "Super admins or assigned coordinators can update chapters"
  on public.chapters for update
  using (
    public.is_super_admin()
    or (coordinator_id = auth.uid() and public.is_active_member())
  )
  with check (
    public.is_super_admin()
    or (coordinator_id = auth.uid() and public.is_active_member())
  );

-- -----------------------------------------------------------------------------
-- 3. Chapter Members
-- -----------------------------------------------------------------------------
drop policy if exists "Members can view their own chapter memberships" on public.chapter_members;
create policy "Members can view their own chapter memberships"
  on public.chapter_members for select
  using (
    profile_id = auth.uid()
    or public.is_chapter_coordinator(chapter_id)
    or public.is_moderator_or_admin()
  );

drop policy if exists "Active members can join active chapters" on public.chapter_members;
create policy "Active members can join active chapters"
  on public.chapter_members for insert
  with check (
    (
      profile_id = auth.uid()
      and public.is_active_member()
      and exists (
        select 1 from public.chapters c where c.id = chapter_id and c.status = 'active'
      )
    )
    or public.is_chapter_coordinator(chapter_id)
    or public.is_super_admin()
  );

drop policy if exists "Members can leave their chapters" on public.chapter_members;
create policy "Members can leave their chapters"
  on public.chapter_members for delete
  using (
    profile_id = auth.uid()
    or public.is_chapter_coordinator(chapter_id)
    or public.is_super_admin()
  );

-- -----------------------------------------------------------------------------
-- 4. Posts
-- -----------------------------------------------------------------------------
drop policy if exists "Visitors and members see approved posts; authors and moderators see theirs" on public.posts;
create policy "Visitors and members see approved posts; authors and moderators see theirs"
  on public.posts for select
  using (
    status = 'approved'
    or author_id = auth.uid()
    or public.is_moderator_or_admin()
  );

drop policy if exists "Active members can create pending posts only" on public.posts;
create policy "Active members can create pending posts only"
  on public.posts for insert
  with check (
    author_id = auth.uid()
    and public.is_active_member()
    and status = 'pending'
    and moderated_by is null
    and moderated_at is null
    and published_at is null
    and exists (
      select 1 from public.chapters c where c.id = chapter_id and c.status = 'active'
    )
  );

drop policy if exists "Authors can delete their own posts" on public.posts;
create policy "Authors can delete their own posts"
  on public.posts for delete
  using (author_id = auth.uid() or public.is_moderator_or_admin());

drop policy if exists "Moderators and admins can moderate posts" on public.posts;
create policy "Moderators and admins can moderate posts"
  on public.posts for update
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 5. Post Images
-- -----------------------------------------------------------------------------
drop policy if exists "Images visible only when parent post is visible" on public.post_images;
create policy "Images visible only when parent post is visible"
  on public.post_images for select
  using (
    exists (
      select 1 from public.posts p
      where p.id = post_id
        and (p.status = 'approved' or p.author_id = auth.uid() or public.is_moderator_or_admin())
    )
  );

drop policy if exists "Active members can attach pending images to their own pending posts" on public.post_images;
create policy "Active members can attach pending images to their own pending posts"
  on public.post_images for insert
  with check (
    uploader_id = auth.uid()
    and public.is_active_member()
    and storage_bucket = 'community-media-pending'
    and exists (
      select 1 from public.posts p
      where p.id = post_id and p.author_id = auth.uid() and p.status = 'pending'
    )
  );

drop policy if exists "Moderators can update post_images on promotion" on public.post_images;
create policy "Moderators can update post_images on promotion"
  on public.post_images for update
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());

drop policy if exists "Uploaders or moderators can delete post_images" on public.post_images;
create policy "Uploaders or moderators can delete post_images"
  on public.post_images for delete
  using (uploader_id = auth.uid() or public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 6. Comments
-- -----------------------------------------------------------------------------
drop policy if exists "Approved comments on approved posts are readable" on public.comments;
create policy "Approved comments on approved posts are readable"
  on public.comments for select
  using (
    (
      status = 'approved'
      and exists (select 1 from public.posts p where p.id = post_id and p.status = 'approved')
    )
    or author_id = auth.uid()
    or public.is_moderator_or_admin()
  );

drop policy if exists "Active members can comment on approved posts" on public.comments;
create policy "Active members can comment on approved posts"
  on public.comments for insert
  with check (
    author_id = auth.uid()
    and public.is_active_member()
    and status = 'approved'
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'approved')
  );

drop policy if exists "Authors can update or delete own comments; moderators can moderate" on public.comments;
create policy "Authors can update or delete own comments; moderators can moderate"
  on public.comments for update
  using (author_id = auth.uid() or public.is_moderator_or_admin())
  with check (author_id = auth.uid() or public.is_moderator_or_admin());

drop policy if exists "Authors or moderators can delete comments" on public.comments;
create policy "Authors or moderators can delete comments"
  on public.comments for delete
  using (author_id = auth.uid() or public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 7. Reactions
-- -----------------------------------------------------------------------------
drop policy if exists "Reactions on approved posts are visible" on public.reactions;
create policy "Reactions on approved posts are visible"
  on public.reactions for select
  using (
    exists (select 1 from public.posts p where p.id = post_id and p.status = 'approved')
  );

drop policy if exists "Active members can react to approved posts" on public.reactions;
create policy "Active members can react to approved posts"
  on public.reactions for insert
  with check (
    profile_id = auth.uid()
    and public.is_active_member()
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'approved')
  );

drop policy if exists "Members can remove their own reactions" on public.reactions;
create policy "Members can remove their own reactions"
  on public.reactions for delete
  using (profile_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 8. Events
-- -----------------------------------------------------------------------------
drop policy if exists "Published events are public; coordinators and admins see drafts" on public.events;
create policy "Published events are public; coordinators and admins see drafts"
  on public.events for select
  using (
    status = 'published'
    or (chapter_id is not null and public.is_chapter_coordinator(chapter_id))
    or public.is_moderator_or_admin()
  );

drop policy if exists "Coordinators for their chapter or admins can create events" on public.events;
create policy "Coordinators for their chapter or admins can create events"
  on public.events for insert
  with check (
    public.is_super_admin()
    or public.is_moderator_or_admin()
    or (chapter_id is not null and public.is_chapter_coordinator(chapter_id))
  );

drop policy if exists "Coordinators for their chapter or admins can update events" on public.events;
create policy "Coordinators for their chapter or admins can update events"
  on public.events for update
  using (
    public.is_super_admin()
    or public.is_moderator_or_admin()
    or (chapter_id is not null and public.is_chapter_coordinator(chapter_id))
  )
  with check (
    public.is_super_admin()
    or public.is_moderator_or_admin()
    or (chapter_id is not null and public.is_chapter_coordinator(chapter_id))
  );

drop policy if exists "Coordinators for their chapter or admins can delete events" on public.events;
create policy "Coordinators for their chapter or admins can delete events"
  on public.events for delete
  using (
    public.is_super_admin()
    or public.is_moderator_or_admin()
    or (chapter_id is not null and public.is_chapter_coordinator(chapter_id))
  );

-- -----------------------------------------------------------------------------
-- 9. Event Registrations
-- -----------------------------------------------------------------------------
drop policy if exists "Users see own registrations; chapter coordinators & admins see event registrations" on public.event_registrations;
create policy "Users see own registrations; chapter coordinators & admins see event registrations"
  on public.event_registrations for select
  using (
    profile_id = auth.uid()
    or public.is_moderator_or_admin()
    or exists (
      select 1 from public.events e
      where e.id = event_id and e.chapter_id is not null and public.is_chapter_coordinator(e.chapter_id)
    )
  );

drop policy if exists "Public or authenticated users can register for published events requiring registration" on public.event_registrations;
create policy "Public or authenticated users can register for published events requiring registration"
  on public.event_registrations for insert
  with check (
    (profile_id is null or profile_id = auth.uid())
    and exists (
      select 1 from public.events e
      where e.id = event_id and e.status = 'published' and e.registration_required = true
    )
  );

drop policy if exists "Coordinators and admins can remove event registrations" on public.event_registrations;
create policy "Coordinators and admins can remove event registrations"
  on public.event_registrations for delete
  using (
    profile_id = auth.uid()
    or public.is_moderator_or_admin()
    or exists (
      select 1 from public.events e
      where e.id = event_id and e.chapter_id is not null and public.is_chapter_coordinator(e.chapter_id)
    )
  );

-- -----------------------------------------------------------------------------
-- 10. Resources
-- -----------------------------------------------------------------------------
drop policy if exists "Published resources are public; admins/moderators see all" on public.resources;
create policy "Published resources are public; admins/moderators see all"
  on public.resources for select
  using (is_published = true or public.is_moderator_or_admin());

drop policy if exists "Admins and moderators can manage resources" on public.resources;
create policy "Admins and moderators can manage resources"
  on public.resources for all
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 11. Notifications
-- -----------------------------------------------------------------------------
drop policy if exists "Users can view their own notifications" on public.notifications;
create policy "Users can view their own notifications"
  on public.notifications for select
  using (recipient_id = auth.uid());

drop policy if exists "Users can mark their own notifications as read" on public.notifications;
create policy "Users can mark their own notifications as read"
  on public.notifications for update
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 12. Reports
-- -----------------------------------------------------------------------------
drop policy if exists "Active members can submit reports" on public.reports;
create policy "Active members can submit reports"
  on public.reports for insert
  with check (reporter_id = auth.uid() and public.is_active_member());

drop policy if exists "Moderators and admins view and resolve reports; reporters see own" on public.reports;
create policy "Moderators and admins view and resolve reports; reporters see own"
  on public.reports for select
  using (reporter_id = auth.uid() or public.is_moderator_or_admin());

drop policy if exists "Moderators and admins can update reports" on public.reports;
create policy "Moderators and admins can update reports"
  on public.reports for update
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 13. Moderation Logs
-- -----------------------------------------------------------------------------
drop policy if exists "Moderators and admins can read moderation logs" on public.moderation_logs;
create policy "Moderators and admins can read moderation logs"
  on public.moderation_logs for select
  using (public.is_moderator_or_admin());

drop policy if exists "Moderators and admins can insert moderation logs" on public.moderation_logs;
create policy "Moderators and admins can insert moderation logs"
  on public.moderation_logs for insert
  with check (actor_id = auth.uid() and public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 14. Join Requests
-- -----------------------------------------------------------------------------
drop policy if exists "Anyone can submit a join or chapter request" on public.join_requests;
create policy "Anyone can submit a join or chapter request"
  on public.join_requests for insert
  with check (status = 'pending' and reviewed_by is null);

drop policy if exists "Admins and moderators can view and review join requests" on public.join_requests;
create policy "Admins and moderators can view and review join requests"
  on public.join_requests for select
  using (public.is_moderator_or_admin());

drop policy if exists "Admins and moderators can update join requests" on public.join_requests;
create policy "Admins and moderators can update join requests"
  on public.join_requests for update
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());

-- -----------------------------------------------------------------------------
-- 15. Contact Messages
-- -----------------------------------------------------------------------------
drop policy if exists "Anyone can send a contact message" on public.contact_messages;
create policy "Anyone can send a contact message"
  on public.contact_messages for insert
  with check (is_resolved = false);

drop policy if exists "Admins and moderators can view and resolve contact messages" on public.contact_messages;
create policy "Admins and moderators can view and resolve contact messages"
  on public.contact_messages for select
  using (public.is_moderator_or_admin());

drop policy if exists "Admins and moderators can update contact messages" on public.contact_messages;
create policy "Admins and moderators can update contact messages"
  on public.contact_messages for update
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());
-- =============================================================================
-- RijÄl al-Fajr Kashmir â€” Supabase Storage Buckets & Access Policies (Idempotent)
-- Migration: 0003_storage_buckets.sql
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'community-media-pending',
  'community-media-pending',
  false,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'community-media-public',
  'community-media-public',
  true,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

-- -----------------------------------------------------------------------------
-- Storage RLS Policies: community-media-pending
-- -----------------------------------------------------------------------------
drop policy if exists "Active members can upload to their own pending folder" on storage.objects;
create policy "Active members can upload to their own pending folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'community-media-pending'
    and public.is_active_member()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Uploaders and moderators can view pending media" on storage.objects;
create policy "Uploaders and moderators can view pending media"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'community-media-pending'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_moderator_or_admin()
    )
  );

drop policy if exists "Uploaders and moderators can delete pending media" on storage.objects;
create policy "Uploaders and moderators can delete pending media"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'community-media-pending'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_moderator_or_admin()
    )
  );

-- -----------------------------------------------------------------------------
-- Storage RLS Policies: community-media-public
-- -----------------------------------------------------------------------------
drop policy if exists "Approved community media is publicly readable" on storage.objects;
create policy "Approved community media is publicly readable"
  on storage.objects for select
  to public
  using (bucket_id = 'community-media-public');

drop policy if exists "Only moderators and admins can write or delete public media" on storage.objects;
create policy "Only moderators and admins can write or delete public media"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'community-media-public'
    and public.is_moderator_or_admin()
  );

drop policy if exists "Only moderators and admins can delete public media" on storage.objects;
create policy "Only moderators and admins can delete public media"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'community-media-public'
    and public.is_moderator_or_admin()
  );
-- =============================================================================
-- RijÄl al-Fajr Kashmir â€” Author Post/Comment Guards & Atomic Storage Sync
-- Migration: 0004_author_guards_and_storage_sync.sql
-- =============================================================================

-- 1. Allow authors to edit ONLY their own pending posts
drop policy if exists "Authors can edit their own pending posts" on public.posts;
create policy "Authors can edit their own pending posts"
  on public.posts for update
  using (author_id = auth.uid() and status = 'pending' and public.is_active_member())
  with check (author_id = auth.uid() and status = 'pending');

-- 2. Prevent non-moderators from altering post moderation/status fields
create or replace function public.guard_post_moderation_columns()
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
    if new.author_id is distinct from old.author_id then
      raise exception 'Post author cannot be changed.';
    end if;
    if new.status is distinct from old.status then
      raise exception 'Only moderators or administrators may change post status.';
    end if;
    if new.moderated_by is distinct from old.moderated_by
       or new.moderated_at is distinct from old.moderated_at
       or new.published_at is distinct from old.published_at
       or new.moderation_reason is distinct from old.moderation_reason then
      raise exception 'Moderation metadata is restricted to moderators.';
    end if;
    if old.status <> 'pending' then
      raise exception 'Only pending posts may be edited by their author.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_post_moderation_columns on public.posts;
create trigger trg_guard_post_moderation_columns
  before update on public.posts
  for each row execute function public.guard_post_moderation_columns();

-- 3. Prevent non-moderators from changing comment status or ownership
create or replace function public.guard_comment_privileged_columns()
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
    if new.author_id is distinct from old.author_id
       or new.post_id is distinct from old.post_id
       or new.status is distinct from old.status then
      raise exception 'You may only edit your own comment text.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_comment_privileged_columns on public.comments;
create trigger trg_guard_comment_privileged_columns
  before update on public.comments
  for each row execute function public.guard_comment_privileged_columns();

-- 4. Atomic storage_bytes_used sync on post_images insert/delete
create or replace function public.sync_profile_storage_bytes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.profiles
    set storage_bytes_used = storage_bytes_used + new.file_size_bytes
    where id = new.uploader_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.profiles
    set storage_bytes_used = greatest(0, storage_bytes_used - old.file_size_bytes)
    where id = old.uploader_id;
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_profile_storage_bytes on public.post_images;
create trigger trg_sync_profile_storage_bytes
  after insert or delete on public.post_images
  for each row execute function public.sync_profile_storage_bytes();
-- =============================================================================
-- RijÄl al-Fajr Kashmir â€” Post Activity Categories & Coordinator Announcements
-- Migration: 0005_post_categories_and_announcements.sql (Idempotent)
-- =============================================================================

do $$ begin
  create type public.post_category as enum (
    'fajr_gathering',
    'community_activity',
    'educational_session',
    'community_announcement',
    'general_update'
  );
exception when duplicate_object then null;
end $$;

alter table public.posts
  add column if not exists activity_category public.post_category;

create index if not exists idx_posts_category_approved
  on public.posts(activity_category, published_at desc)
  where status = 'approved';

-- Allow Chapter Coordinators to manage (publish/remove) announcements for their assigned chapter
drop policy if exists "Chapter coordinators can create announcements for assigned chapters" on public.posts;
create policy "Chapter coordinators can create announcements for assigned chapters"
  on public.posts for insert
  with check (
    author_id = auth.uid()
    and activity_category = 'community_announcement'
    and public.is_chapter_coordinator(chapter_id)
  );

drop policy if exists "Chapter coordinators can manage announcements for assigned chapters" on public.posts;
create policy "Chapter coordinators can manage announcements for assigned chapters"
  on public.posts for update
  using (
    author_id = auth.uid()
    and activity_category = 'community_announcement'
    and public.is_chapter_coordinator(chapter_id)
  )
  with check (
    author_id = auth.uid()
    and activity_category = 'community_announcement'
    and public.is_chapter_coordinator(chapter_id)
  );

-- Update moderation guard trigger so Chapter Coordinators may manage announcements for their own chapter
create or replace function public.guard_post_moderation_columns()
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

  if caller_role in ('moderator', 'super_admin') then
    return new;
  end if;

  if caller_role = 'chapter_coordinator'
     and old.author_id = auth.uid()
     and old.activity_category = 'community_announcement'
     and new.activity_category = 'community_announcement'
     and public.is_chapter_coordinator(old.chapter_id) then
    if new.author_id is distinct from old.author_id or new.chapter_id is distinct from old.chapter_id then
      raise exception 'Announcement author and chapter cannot be changed.';
    end if;
    return new;
  end if;

  if new.author_id is distinct from old.author_id then
    raise exception 'Post author cannot be changed.';
  end if;
  if new.status is distinct from old.status then
    raise exception 'Only moderators or administrators may change post status.';
  end if;
  if new.moderated_by is distinct from old.moderated_by
     or new.moderated_at is distinct from old.moderated_at
     or new.published_at is distinct from old.published_at
     or new.moderation_reason is distinct from old.moderation_reason then
    raise exception 'Moderation metadata is restricted to moderators.';
  end if;
  if old.status <> 'pending' then
    raise exception 'Only pending posts may be edited by their author.';
  end if;

  return new;
end;
$$;
-- =============================================================================
-- RijÄl al-Fajr Kashmir â€” Milestone 4: Event Covers, Resource Types & Docs
-- Migration: 0006_milestone4_events_gallery_resources.sql (Idempotent)
-- =============================================================================

-- 1. Event cover image URL
alter table public.events
  add column if not exists cover_image_url text;

-- 2. Expand resource_type enum safely (cannot run inside transaction block on older PG if in DO, so alter type if not exists)
alter type public.resource_type add value if not exists 'beneficial_reminder';
alter type public.resource_type add value if not exists 'preparation_guide';
alter type public.resource_type add value if not exists 'parent_guidance';
alter type public.resource_type add value if not exists 'document';

-- 3. Optional downloadable document URL on resources
alter table public.resources
  add column if not exists document_url text;

-- 4. Public-read / admin-write bucket for curated event covers & resource documents
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'curated-assets',
  'curated-assets',
  true,
  10485760,
  array['image/webp', 'image/jpeg', 'image/png', 'application/pdf']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 10485760,
      allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png', 'application/pdf'];

drop policy if exists "Curated assets are publicly readable" on storage.objects;
create policy "Curated assets are publicly readable"
  on storage.objects for select
  to public
  using (bucket_id = 'curated-assets');

drop policy if exists "Coordinators and admins can upload curated assets" on storage.objects;
create policy "Coordinators and admins can upload curated assets"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'curated-assets'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.status = 'active'
        and p.role in ('chapter_coordinator', 'moderator', 'super_admin')
    )
  );

drop policy if exists "Coordinators and admins can delete curated assets" on storage.objects;
create policy "Coordinators and admins can delete curated assets"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'curated-assets'
    and (
      public.is_moderator_or_admin()
      or (
        (storage.foldername(name))[2] = auth.uid()::text
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid()
            and p.status = 'active'
            and p.role = 'chapter_coordinator'
        )
      )
    )
  );


-- =============================================================================
-- Migration 0007: Link join_requests to applicant profile & approval-based enrolment
-- =============================================================================
alter table public.join_requests
  add column if not exists applicant_id uuid references public.profiles(id) on delete set null;

create index if not exists idx_join_requests_applicant
  on public.join_requests(applicant_id, created_at desc);

revoke insert on public.join_requests from anon;

drop policy if exists "Anyone can submit a join or chapter request" on public.join_requests;
drop policy if exists "Signed-in active members can submit join or chapter requests" on public.join_requests;
create policy "Signed-in active members can submit join or chapter requests"
  on public.join_requests for insert
  to authenticated
  with check (
    auth.uid() is not null
    and applicant_id = auth.uid()
    and public.is_active_member()
    and status = 'pending'
    and reviewed_by is null
  );

drop policy if exists "Admins and moderators can view and review join requests" on public.join_requests;
drop policy if exists "Applicants view own join requests; admins and moderators view all" on public.join_requests;
create policy "Applicants view own join requests; admins and moderators view all"
  on public.join_requests for select
  using (
    applicant_id = auth.uid()
    or public.is_moderator_or_admin()
  );

drop policy if exists "Active members can join active chapters" on public.chapter_members;
drop policy if exists "Admins, moderators, and coordinators can enroll members into chapters" on public.chapter_members;
create policy "Admins, moderators, and coordinators can enroll members into chapters"
  on public.chapter_members for insert
  with check (
    public.is_moderator_or_admin()
    or public.is_chapter_coordinator(chapter_id)
  );


-- =============================================================================
-- Migration 0008: Limit posts to at most 2 photographs
-- =============================================================================
create or replace function public.enforce_max_post_images()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  img_count integer;
begin
  select count(*) into img_count from public.post_images where post_id = new.post_id;
  if img_count >= 2 then
    raise exception 'A post may contain at most 2 photographs.';
  end if;
  return new;
end;
$$;

-- =============================================================================
-- Migration 0009: RLS InitPlan Optimization & Query Indexes
-- =============================================================================
create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = (select auth.uid());
$$;

create or replace function public.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and status = 'active'
      and role in ('member', 'chapter_coordinator', 'moderator', 'super_admin')
  );
$$;

create or replace function public.is_moderator_or_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and status = 'active'
      and role in ('moderator', 'super_admin')
  );
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and status = 'active'
      and role = 'super_admin'
  );
$$;

create or replace function public.is_chapter_coordinator(target_chapter_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.chapters c
    join public.profiles p on p.id = (select auth.uid())
    where c.id = target_chapter_id
      and c.coordinator_id = (select auth.uid())
      and p.status = 'active'
      and p.role in ('chapter_coordinator', 'moderator', 'super_admin')
  );
$$;

drop policy if exists "Users can view their own full profile" on public.profiles;
create policy "Users can view their own full profile"
  on public.profiles for select
  using ((select auth.uid()) = id or public.is_moderator_or_admin());

drop policy if exists "Users can update their own non-privileged profile fields" on public.profiles;
create policy "Users can update their own non-privileged profile fields"
  on public.profiles for update
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "Anyone can view active chapters" on public.chapters;
create policy "Anyone can view active chapters"
  on public.chapters for select
  using (
    status = 'active'
    or coordinator_id = (select auth.uid())
    or public.is_moderator_or_admin()
  );

drop policy if exists "Super admins or assigned coordinators can update chapters" on public.chapters;
create policy "Super admins or assigned coordinators can update chapters"
  on public.chapters for update
  using (
    public.is_super_admin()
    or (coordinator_id = (select auth.uid()) and public.is_active_member())
  )
  with check (
    public.is_super_admin()
    or (coordinator_id = (select auth.uid()) and public.is_active_member())
  );

drop policy if exists "Members can view their own chapter memberships" on public.chapter_members;
create policy "Members can view their own chapter memberships"
  on public.chapter_members for select
  using (
    profile_id = (select auth.uid())
    or public.is_chapter_coordinator(chapter_id)
    or public.is_moderator_or_admin()
  );

drop policy if exists "Members can leave their chapters" on public.chapter_members;
create policy "Members can leave their chapters"
  on public.chapter_members for delete
  using (
    profile_id = (select auth.uid())
    or public.is_chapter_coordinator(chapter_id)
    or public.is_super_admin()
  );

drop policy if exists "Visitors and members see approved posts; authors and moderators see theirs" on public.posts;
create policy "Visitors and members see approved posts; authors and moderators see theirs"
  on public.posts for select
  using (
    status = 'approved'
    or author_id = (select auth.uid())
    or public.is_moderator_or_admin()
  );

drop policy if exists "Active members can create pending posts only" on public.posts;
create policy "Active members can create pending posts only"
  on public.posts for insert
  with check (
    author_id = (select auth.uid())
    and public.is_active_member()
    and status = 'pending'
    and moderated_by is null
    and moderated_at is null
    and published_at is null
    and exists (
      select 1 from public.chapters c where c.id = chapter_id and c.status = 'active'
    )
  );

drop policy if exists "Authors can edit their own pending posts" on public.posts;
create policy "Authors can edit their own pending posts"
  on public.posts for update
  using (author_id = (select auth.uid()) and status = 'pending' and public.is_active_member())
  with check (author_id = (select auth.uid()) and status = 'pending');

drop policy if exists "Authors can delete their own posts" on public.posts;
create policy "Authors can delete their own posts"
  on public.posts for delete
  using (author_id = (select auth.uid()) or public.is_moderator_or_admin());

drop policy if exists "Chapter coordinators can create announcements for assigned chapters" on public.posts;
create policy "Chapter coordinators can create announcements for assigned chapters"
  on public.posts for insert
  with check (
    author_id = (select auth.uid())
    and activity_category = 'community_announcement'
    and public.is_chapter_coordinator(chapter_id)
  );

drop policy if exists "Chapter coordinators can manage announcements for assigned chapters" on public.posts;
create policy "Chapter coordinators can manage announcements for assigned chapters"
  on public.posts for update
  using (
    author_id = (select auth.uid())
    and activity_category = 'community_announcement'
    and public.is_chapter_coordinator(chapter_id)
  )
  with check (
    author_id = (select auth.uid())
    and activity_category = 'community_announcement'
    and public.is_chapter_coordinator(chapter_id)
  );

drop policy if exists "Images visible only when parent post is visible" on public.post_images;
create policy "Images visible only when parent post is visible"
  on public.post_images for select
  using (
    exists (
      select 1 from public.posts p
      where p.id = post_id
        and (p.status = 'approved' or p.author_id = (select auth.uid()) or public.is_moderator_or_admin())
    )
  );

drop policy if exists "Active members can attach pending images to their own pending posts" on public.post_images;
create policy "Active members can attach pending images to their own pending posts"
  on public.post_images for insert
  with check (
    uploader_id = (select auth.uid())
    and public.is_active_member()
    and storage_bucket = 'community-media-pending'
    and exists (
      select 1 from public.posts p
      where p.id = post_id and p.author_id = (select auth.uid()) and p.status = 'pending'
    )
  );

drop policy if exists "Uploaders or moderators can delete post_images" on public.post_images;
create policy "Uploaders or moderators can delete post_images"
  on public.post_images for delete
  using (uploader_id = (select auth.uid()) or public.is_moderator_or_admin());

drop policy if exists "Approved comments on approved posts are readable" on public.comments;
create policy "Approved comments on approved posts are readable"
  on public.comments for select
  using (
    (
      status = 'approved'
      and exists (select 1 from public.posts p where p.id = post_id and p.status = 'approved')
    )
    or author_id = (select auth.uid())
    or public.is_moderator_or_admin()
  );

drop policy if exists "Active members can comment on approved posts" on public.comments;
create policy "Active members can comment on approved posts"
  on public.comments for insert
  with check (
    author_id = (select auth.uid())
    and public.is_active_member()
    and status = 'approved'
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'approved')
  );

drop policy if exists "Authors can update or delete own comments; moderators can moderate" on public.comments;
create policy "Authors can update or delete own comments; moderators can moderate"
  on public.comments for update
  using (author_id = (select auth.uid()) or public.is_moderator_or_admin())
  with check (author_id = (select auth.uid()) or public.is_moderator_or_admin());

drop policy if exists "Authors or moderators can delete comments" on public.comments;
create policy "Authors or moderators can delete comments"
  on public.comments for delete
  using (author_id = (select auth.uid()) or public.is_moderator_or_admin());

drop policy if exists "Active members can react to approved posts" on public.reactions;
create policy "Active members can react to approved posts"
  on public.reactions for insert
  with check (
    profile_id = (select auth.uid())
    and public.is_active_member()
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'approved')
  );

drop policy if exists "Members can remove their own reactions" on public.reactions;
create policy "Members can remove their own reactions"
  on public.reactions for delete
  using (profile_id = (select auth.uid()));

drop policy if exists "Users see own registrations; chapter coordinators & admins see event registrations" on public.event_registrations;
create policy "Users see own registrations; chapter coordinators & admins see event registrations"
  on public.event_registrations for select
  using (
    profile_id = (select auth.uid())
    or public.is_moderator_or_admin()
    or exists (
      select 1 from public.events e
      where e.id = event_id and e.chapter_id is not null and public.is_chapter_coordinator(e.chapter_id)
    )
  );

drop policy if exists "Public or authenticated users can register for published events requiring registration" on public.event_registrations;
create policy "Public or authenticated users can register for published events requiring registration"
  on public.event_registrations for insert
  with check (
    (profile_id is null or profile_id = (select auth.uid()))
    and exists (
      select 1 from public.events e
      where e.id = event_id and e.status = 'published' and e.registration_required = true
    )
  );

drop policy if exists "Coordinators and admins can remove event registrations" on public.event_registrations;
create policy "Coordinators and admins can remove event registrations"
  on public.event_registrations for delete
  using (
    profile_id = (select auth.uid())
    or public.is_moderator_or_admin()
    or exists (
      select 1 from public.events e
      where e.id = event_id and e.chapter_id is not null and public.is_chapter_coordinator(e.chapter_id)
    )
  );

drop policy if exists "Users can view their own notifications" on public.notifications;
create policy "Users can view their own notifications"
  on public.notifications for select
  using (recipient_id = (select auth.uid()));

drop policy if exists "Users can mark their own notifications as read" on public.notifications;
create policy "Users can mark their own notifications as read"
  on public.notifications for update
  using (recipient_id = (select auth.uid()))
  with check (recipient_id = (select auth.uid()));

drop policy if exists "Active members can submit reports" on public.reports;
create policy "Active members can submit reports"
  on public.reports for insert
  with check (reporter_id = (select auth.uid()) and public.is_active_member());

drop policy if exists "Moderators and admins view and resolve reports; reporters see own" on public.reports;
create policy "Moderators and admins view and resolve reports; reporters see own"
  on public.reports for select
  using (reporter_id = (select auth.uid()) or public.is_moderator_or_admin());

drop policy if exists "Moderators and admins can insert moderation logs" on public.moderation_logs;
create policy "Moderators and admins can insert moderation logs"
  on public.moderation_logs for insert
  with check (actor_id = (select auth.uid()) and public.is_moderator_or_admin());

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
  );

drop policy if exists "Applicants view own join requests; admins and moderators view all" on public.join_requests;
create policy "Applicants view own join requests; admins and moderators view all"
  on public.join_requests for select
  using (
    applicant_id = (select auth.uid())
    or public.is_moderator_or_admin()
  );

create index if not exists idx_posts_status_created on public.posts(status, created_at desc);
create index if not exists idx_comments_created on public.comments(created_at desc);
create index if not exists idx_reactions_post_profile on public.reactions(post_id, profile_id);
create index if not exists idx_reports_reporter on public.reports(reporter_id);

-- =============================================================================
-- Rijāl al-Fajr Kashmir — Scalability Optimizations, 5-Day Notification Retention
-- & Security Hardening
-- Migration: 0010_scalability_optimizations.sql (Idempotent)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Supporting Indexes for Retention Cleanup & Reference-Safe Media Checks
-- -----------------------------------------------------------------------------
create index if not exists idx_notifications_created_at
  on public.notifications(created_at);

create index if not exists idx_post_images_storage_path
  on public.post_images(storage_path);

create index if not exists idx_post_images_thumbnail_path
  on public.post_images(thumbnail_path);

alter table public.events
  add column if not exists reminder_days_before integer[] not null default '{5,1}'::integer[],
  add column if not exists reminder_sent_days integer[] not null default '{}'::integer[],
  add column if not exists last_reminder_sent_at timestamptz;

create index if not exists idx_events_published_reminders
  on public.events(starts_at)
  where status = 'published';

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and status = 'active'
      and role in ('chapter_coordinator', 'moderator', 'super_admin')
  );
$$;

revoke all on function public.is_active_staff() from public;
grant execute on function public.is_active_staff() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Broadcast Notifications (1 row per announcement/event/resource vs N rows)
-- -----------------------------------------------------------------------------
create table if not exists public.broadcast_notifications (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid references public.chapters(id) on delete cascade,
  type public.notification_type not null,
  title text not null,
  body text not null,
  link_url text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_broadcast_notifications_created
  on public.broadcast_notifications(created_at desc);

create index if not exists idx_broadcast_notifications_chapter_created
  on public.broadcast_notifications(chapter_id, created_at desc);

create table if not exists public.broadcast_notification_reads (
  broadcast_id uuid not null references public.broadcast_notifications(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default timezone('utc', now()),
  primary key (broadcast_id, profile_id)
);

create index if not exists idx_broadcast_reads_profile
  on public.broadcast_notification_reads(profile_id, broadcast_id);

create index if not exists idx_broadcast_reads_read_at
  on public.broadcast_notification_reads(read_at);

alter table public.broadcast_notifications enable row level security;
alter table public.broadcast_notification_reads enable row level security;

grant select, insert on public.broadcast_notifications to authenticated;
grant select, insert, delete on public.broadcast_notification_reads to authenticated;
grant all privileges on public.broadcast_notifications, public.broadcast_notification_reads to service_role;

drop policy if exists "Active members can view eligible broadcast notifications" on public.broadcast_notifications;
create policy "Active members can view eligible broadcast notifications"
  on public.broadcast_notifications for select
  to authenticated
  using (
    public.is_active_member()
    and broadcast_notifications.created_at >= timezone('utc', now()) - interval '5 days'
    and (created_by is null or created_by <> (select auth.uid()))
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and broadcast_notifications.created_at >= p.created_at
    )
    and (
      chapter_id is null
      or exists (
        select 1 from public.chapter_members cm
        where cm.chapter_id = broadcast_notifications.chapter_id
          and cm.profile_id = (select auth.uid())
      )
    )
  );

drop policy if exists "Coordinators and admins can create broadcast notifications" on public.broadcast_notifications;
create policy "Coordinators and admins can create broadcast notifications"
  on public.broadcast_notifications for insert
  to authenticated
  with check (
    (created_by is null or created_by = (select auth.uid()))
    and (
      public.is_moderator_or_admin()
      or (chapter_id is not null and public.is_chapter_coordinator(chapter_id))
    )
  );

drop policy if exists "Users can view their own broadcast read receipts" on public.broadcast_notification_reads;
create policy "Users can view their own broadcast read receipts"
  on public.broadcast_notification_reads for select
  to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists "Users can record their own broadcast read receipts" on public.broadcast_notification_reads;
create policy "Users can record their own broadcast read receipts"
  on public.broadcast_notification_reads for insert
  to authenticated
  with check (profile_id = (select auth.uid()) and public.is_active_member());

-- -----------------------------------------------------------------------------
-- 2. O(1) Scalar RPC for Total Media Storage Bytes (Staff / Service-Role Only)
-- -----------------------------------------------------------------------------
create or replace function public.get_total_media_storage_bytes()
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin')
     and not public.is_active_staff() then
    raise exception 'Unauthorized: staff or service_role access required.' using errcode = '42501';
  end if;

  return (select coalesce(sum(file_size_bytes), 0)::bigint from public.post_images);
end;
$$;

revoke all on function public.get_total_media_storage_bytes() from public;
grant execute on function public.get_total_media_storage_bytes() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. SQL Aggregation RPC for Post Reaction & Comment Counts
-- -----------------------------------------------------------------------------
create or replace function public.get_post_engagement_counts(p_post_ids uuid[])
returns table (
  post_id uuid,
  reaction_count bigint,
  comment_count bigint,
  viewer_has_reacted boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with bounded_ids as (
    select unnest(coalesce(p_post_ids[1:100], '{}'::uuid[])) as id
  ),
  target_posts as (
    select p.id
    from public.posts p
    join bounded_ids bi on bi.id = p.id
    where p.status = 'approved'
  ),
  reaction_agg as (
    select
      r.post_id,
      count(*)::bigint as reaction_count,
      coalesce(bool_or(r.profile_id = (select auth.uid())), false) as viewer_has_reacted
    from public.reactions r
    join target_posts tp on tp.id = r.post_id
    group by r.post_id
  ),
  comment_agg as (
    select
      c.post_id,
      count(*)::bigint as comment_count
    from public.comments c
    join target_posts tp on tp.id = c.post_id
    where c.status = 'approved'
    group by c.post_id
  )
  select
    tp.id as post_id,
    coalesce(ra.reaction_count, 0)::bigint as reaction_count,
    coalesce(ca.comment_count, 0)::bigint as comment_count,
    coalesce(ra.viewer_has_reacted, false) as viewer_has_reacted
  from target_posts tp
  left join reaction_agg ra on ra.post_id = tp.id
  left join comment_agg ca on ca.post_id = tp.id;
$$;

revoke all on function public.get_post_engagement_counts(uuid[]) from public;
grant execute on function public.get_post_engagement_counts(uuid[]) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Combined 5-Day Unread Notification Count & Mark-All-Read RPCs
-- -----------------------------------------------------------------------------
create or replace function public.get_user_unread_notification_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select (
    (
      select count(*)::integer
      from public.notifications n
      where n.recipient_id = (select auth.uid())
        and n.is_read = false
        and n.created_at >= timezone('utc', now()) - interval '5 days'
    )
    +
    (
      select count(*)::integer
      from public.broadcast_notifications bn
      join public.profiles p on p.id = (select auth.uid())
      where p.status = 'active'
        and bn.created_at >= p.created_at
        and bn.created_at >= timezone('utc', now()) - interval '5 days'
        and (bn.created_by is null or bn.created_by <> p.id)
        and (
          bn.chapter_id is null
          or exists (
            select 1 from public.chapter_members cm
            where cm.chapter_id = bn.chapter_id
              and cm.profile_id = p.id
          )
        )
        and not exists (
          select 1 from public.broadcast_notification_reads bnr
          where bnr.broadcast_id = bn.id
            and bnr.profile_id = p.id
        )
    )
  )::integer;
$$;

revoke all on function public.get_user_unread_notification_count() from public;
grant execute on function public.get_user_unread_notification_count() to authenticated;

create or replace function public.mark_all_notifications_read()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return;
  end if;

  update public.notifications
  set is_read = true
  where recipient_id = v_uid
    and is_read = false
    and created_at >= timezone('utc', now()) - interval '5 days';

  insert into public.broadcast_notification_reads (broadcast_id, profile_id)
  select bn.id, v_uid
  from public.broadcast_notifications bn
  join public.profiles p on p.id = v_uid
  where p.status = 'active'
    and bn.created_at >= p.created_at
    and bn.created_at >= timezone('utc', now()) - interval '5 days'
    and (bn.created_by is null or bn.created_by <> v_uid)
    and (
      bn.chapter_id is null
      or exists (
        select 1 from public.chapter_members cm
        where cm.chapter_id = bn.chapter_id
          and cm.profile_id = v_uid
      )
    )
  on conflict (broadcast_id, profile_id) do nothing;
end;
$$;

revoke all on function public.mark_all_notifications_read() from public;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Strict 5-Day Notification Retention Cleanup (Read + Unread, Batched)
-- Permanently deletes notifications, broadcast_notifications, and associated
-- broadcast_notification_reads older than p_keep_days (default: 5 days) in
-- bounded batches without touching posts, events, resources, or profiles.
-- -----------------------------------------------------------------------------
drop function if exists public.prune_old_read_notifications(integer);
create or replace function public.prune_old_read_notifications(p_keep_days integer default 5)
returns table (
  notifications_deleted integer,
  broadcasts_deleted integer,
  reads_deleted integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := timezone('utc', now()) - make_interval(days => greatest(1, coalesce(p_keep_days, 5)));
  v_batch integer;
  v_notif_total integer := 0;
  v_broadcast_total integer := 0;
  v_reads_total integer := 0;
begin
  -- 1. Delete expired individual notifications (both read and unread) in batches of 5000
  loop
    delete from public.notifications
    where ctid in (
      select ctid
      from public.notifications
      where created_at < v_cutoff
      limit 5000
    );
    get diagnostics v_batch = row_count;
    v_notif_total := v_notif_total + v_batch;
    exit when v_batch < 5000;
  end loop;

  -- 2. Delete associated broadcast read receipts first in batches (and any stale >5d read receipts)
  loop
    delete from public.broadcast_notification_reads
    where ctid in (
      select bnr.ctid
      from public.broadcast_notification_reads bnr
      left join public.broadcast_notifications bn on bn.id = bnr.broadcast_id
      where bn.id is null
         or bn.created_at < v_cutoff
         or bnr.read_at < v_cutoff
      limit 5000
    );
    get diagnostics v_batch = row_count;
    v_reads_total := v_reads_total + v_batch;
    exit when v_batch < 5000;
  end loop;

  -- 3. Delete expired broadcast notifications (cascades any concurrent read receipts)
  loop
    delete from public.broadcast_notifications
    where ctid in (
      select ctid
      from public.broadcast_notifications
      where created_at < v_cutoff
      limit 5000
    );
    get diagnostics v_batch = row_count;
    v_broadcast_total := v_broadcast_total + v_batch;
    exit when v_batch < 5000;
  end loop;

  return query select v_notif_total, v_broadcast_total, v_reads_total;
end;
$$;

revoke all on function public.prune_old_read_notifications(integer) from public;
grant execute on function public.prune_old_read_notifications(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 5b. Automated Pre-Event Reminder Dispatcher (Runs daily at 02:00 UTC / 07:30 IST)
-- Sends 1 broadcast notification row per due offset (in Asia/Kolkata date)
-- and records the offset in events.reminder_sent_days for strict idempotency.
-- -----------------------------------------------------------------------------
create or replace function public.dispatch_due_event_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev record;
  v_days_until integer;
  v_label text;
  v_when text;
  v_chap_label text;
  v_sent_count integer := 0;
  v_today_ist date := timezone('Asia/Kolkata', timezone('utc', now()))::date;
begin
  for v_ev in
    select
      e.id,
      e.slug,
      e.title,
      e.starts_at,
      e.location_summary,
      e.chapter_id,
      e.created_by,
      e.reminder_days_before,
      e.reminder_sent_days,
      c.name as chapter_name
    from public.events e
    left join public.chapters c on c.id = e.chapter_id
    where e.status = 'published'
      and e.starts_at > timezone('utc', now())
      and e.starts_at <= timezone('utc', now()) + interval '31 days'
      and e.created_at < timezone('utc', now()) - interval '6 hours'
      and cardinality(e.reminder_days_before) > 0
  loop
    v_days_until := timezone('Asia/Kolkata', v_ev.starts_at)::date - v_today_ist;
    if v_days_until < 0 then
      continue;
    end if;

    if v_days_until = any(v_ev.reminder_days_before)
       and not (v_days_until = any(v_ev.reminder_sent_days)) then
      v_label := case
        when v_days_until = 0 then 'Today'
        when v_days_until = 1 then 'Tomorrow'
        else format('In %s days', v_days_until)
      end;
      v_when := to_char(timezone('Asia/Kolkata', v_ev.starts_at), 'DD Mon, FMHH12:MI AM');
      v_chap_label := case
        when v_ev.chapter_name is not null then ' · ' || v_ev.chapter_name
        else ''
      end;

      insert into public.broadcast_notifications (
        chapter_id,
        type,
        title,
        body,
        link_url,
        created_by
      ) values (
        null,
        'event_update',
        format('Reminder (%s): %s', v_label, v_ev.title),
        format('%s IST · %s%s', v_when, v_ev.location_summary, v_chap_label),
        '/events/' || v_ev.slug,
        null
      );

      update public.events
      set reminder_sent_days = array_append(reminder_sent_days, v_days_until),
          last_reminder_sent_at = timezone('utc', now())
      where id = v_ev.id;

      v_sent_count := v_sent_count + 1;
    end if;
  end loop;

  return v_sent_count;
end;
$$;

revoke all on function public.dispatch_due_event_reminders() from public;
grant execute on function public.dispatch_due_event_reminders() to service_role;

-- Register daily pg_cron job at 02:00 UTC (07:30 AM IST) if pg_cron is enabled
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'rijal_cleanup_expired_notifications_daily';

    perform cron.schedule(
      'rijal_cleanup_expired_notifications_daily',
      '0 2 * * *',
      'select * from public.prune_old_read_notifications(5); select public.dispatch_due_event_reminders();'
    );
  end if;
exception when others then
  raise notice 'pg_cron schedule skipped (%). Enable pg_cron in Supabase Dashboard or use Vercel Cron.', sqlerrm;
end $$;

-- -----------------------------------------------------------------------------
-- 6. Single-Round-Trip Admin Overview Metrics RPC (Staff-Gated + Caller RLS)
-- -----------------------------------------------------------------------------
create or replace function public.get_admin_overview_stats()
returns table (
  total_members bigint,
  active_chapters bigint,
  total_chapters bigint,
  pending_posts bigint,
  upcoming_events bigint,
  pending_join_requests bigint,
  open_reports bigint,
  storage_bytes_used bigint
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
    (select count(*)::bigint from public.chapters where status = 'active'),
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
    public.get_total_media_storage_bytes();
end;
$$;

revoke all on function public.get_admin_overview_stats() from public;
grant execute on function public.get_admin_overview_stats() to authenticated;

-- -----------------------------------------------------------------------------
-- 7. PostgreSQL-Paginated Public Gallery RPC (Replaces 60-post JS slicing)
-- -----------------------------------------------------------------------------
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
  total_count bigint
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
      pi.display_order
    from public.post_images pi
    join public.posts p on p.id = pi.post_id
    join public.chapters c on c.id = p.chapter_id
    left join public.public_profiles pp on pp.id = p.author_id
    where p.status = 'approved'
      and c.status = 'active'
      and pi.storage_bucket = 'community-media-public'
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
    count(*) over()::bigint as total_count
  from filtered f
  order by f.published_at desc, f.display_order asc
  limit greatest(1, least(coalesce(p_limit, 12), 48))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) from public;
grant execute on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Fix Trigger Conflict Between sync_profile_storage_bytes and Profile Guard
-- Allows the internal post_images trigger to update profiles.storage_bytes_used
-- when called under an authenticated user session while keeping direct user
-- edits to storage_bytes_used, role, and status strictly blocked.
-- -----------------------------------------------------------------------------
create or replace function public.sync_profile_storage_bytes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('app.internal_storage_sync', 'on', true);

  if tg_op = 'INSERT' then
    update public.profiles
    set storage_bytes_used = storage_bytes_used + new.file_size_bytes
    where id = new.uploader_id;
    perform set_config('app.internal_storage_sync', 'off', true);
    return new;
  elsif tg_op = 'DELETE' then
    update public.profiles
    set storage_bytes_used = greatest(0, storage_bytes_used - old.file_size_bytes)
    where id = old.uploader_id;
    perform set_config('app.internal_storage_sync', 'off', true);
    return old;
  end if;

  perform set_config('app.internal_storage_sync', 'off', true);
  return null;
end;
$$;

create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role public.user_role;
  is_internal_storage_sync boolean :=
    pg_trigger_depth() >= 2
    and current_setting('app.internal_storage_sync', true) = 'on';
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
    if new.storage_bytes_used is distinct from old.storage_bytes_used
       and not is_internal_storage_sync then
      raise exception 'Storage usage is managed by the system.';
    end if;
  end if;

  return new;
end;
$$;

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

-- =============================================================================
-- Rijāl al-Fajr Kashmir — Masjid Community System Upgrade
-- Migration: 0012_masjid_system.sql (Idempotent & Backwards-Compatible)
-- =============================================================================

do $$ begin
  alter type public.chapter_status add value if not exists 'rejected';
exception when duplicate_object then null;
end $$;

do $$ begin
  alter type public.chapter_status add value if not exists 'suspended';
exception when duplicate_object then null;
end $$;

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
