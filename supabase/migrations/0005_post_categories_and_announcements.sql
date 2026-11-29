-- =============================================================================
-- Rijāl al-Fajr Kashmir — Post Activity Categories & Coordinator Announcements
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
