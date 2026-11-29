-- =============================================================================
-- Rijāl al-Fajr Kashmir — Author Post/Comment Guards & Atomic Storage Sync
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
