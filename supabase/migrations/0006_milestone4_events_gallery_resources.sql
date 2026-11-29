-- =============================================================================
-- Rijāl al-Fajr Kashmir — Milestone 4: Event Covers, Resource Types & Docs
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
