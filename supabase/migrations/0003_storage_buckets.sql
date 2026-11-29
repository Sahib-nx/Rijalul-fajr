-- =============================================================================
-- Rijāl al-Fajr Kashmir — Supabase Storage Buckets & Access Policies (Idempotent)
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
