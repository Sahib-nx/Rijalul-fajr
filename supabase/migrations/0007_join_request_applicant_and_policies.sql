-- =============================================================================
-- Rijāl al-Fajr Kashmir — Migration 0007
-- Link join_requests to authenticated applicant profiles, enforce sign-in first,
-- allow applicants to check their own request status, and route chapter
-- enrolment through approved requests / coordinators / admins.
-- =============================================================================

alter table public.join_requests
  add column if not exists applicant_id uuid references public.profiles(id) on delete set null;

create index if not exists idx_join_requests_applicant
  on public.join_requests(applicant_id, created_at desc);

-- Visitors (anon) must sign in before submitting join or chapter requests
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

-- Route chapter membership enrolment through approved requests / coordinators / admins
-- rather than allowing unapproved self-insertions into chapter_members.
drop policy if exists "Active members can join active chapters" on public.chapter_members;
drop policy if exists "Admins, moderators, and coordinators can enroll members into chapters" on public.chapter_members;
create policy "Admins, moderators, and coordinators can enroll members into chapters"
  on public.chapter_members for insert
  with check (
    public.is_moderator_or_admin()
    or public.is_chapter_coordinator(chapter_id)
  );
