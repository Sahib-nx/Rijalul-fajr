-- =============================================================================
-- Rijāl al-Fajr Kashmir — Row Level Security Policies & Safeguarding Views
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
