-- =============================================================================
-- Rijāl al-Fajr Kashmir — RLS InitPlan Optimization & Query Indexes
-- Migration: 0009_rls_initplan_and_indexes.sql (Idempotent)
-- Wraps auth.uid() calls in (select auth.uid()) so Postgres evaluates the scalar
-- once per statement rather than per row, and adds composite indexes for
-- community feed, comments review, reactions, and reports.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Security-definer helper functions with (select auth.uid())
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 2. Profiles RLS policies
-- -----------------------------------------------------------------------------
drop policy if exists "Users can view their own full profile" on public.profiles;
create policy "Users can view their own full profile"
  on public.profiles for select
  using ((select auth.uid()) = id or public.is_moderator_or_admin());

drop policy if exists "Users can update their own non-privileged profile fields" on public.profiles;
create policy "Users can update their own non-privileged profile fields"
  on public.profiles for update
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- -----------------------------------------------------------------------------
-- 3. Chapters & Chapter Members RLS policies
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 4. Posts & Post Images RLS policies
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 5. Comments & Reactions RLS policies
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 6. Event Registrations, Notifications, Reports, Logs & Join Requests
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 7. Additional query indexes for hot paths
-- -----------------------------------------------------------------------------
create index if not exists idx_posts_status_created on public.posts(status, created_at desc);
create index if not exists idx_comments_created on public.comments(created_at desc);
create index if not exists idx_reactions_post_profile on public.reactions(post_id, profile_id);
create index if not exists idx_reports_reporter on public.reports(reporter_id);
