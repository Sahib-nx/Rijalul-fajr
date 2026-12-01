-- =============================================================================
-- Rijāl al-Fajr Kashmir — Community Gallery Pagination Hardening
-- Migration: 0018_gallery_pagination_hardening.sql
--
-- Phase 3H additive hardening for public.get_public_gallery_page(...):
--   1. Preserves the exact signature, parameter defaults, 21-column return
--      shape, filtering semantics, and anon/authenticated/service_role grants
--      from 0013_cloudinary_media.sql.
--   2. Adds deterministic tie-breakers (f.post_id desc, f.display_order asc,
--      f.image_id asc) so LIMIT/OFFSET pagination never duplicates or skips
--      items across page boundaries when posts share published_at timestamps.
--   3. Excludes malformed Cloudinary/Supabase media rows in SQL (blank or
--      path-traversal public_id/paths, non-positive cloudinary_version) so
--      total_count matches app-side delivery validation.
--   4. Hardens SECURITY DEFINER search_path to pg_catalog, pg_temp with explicit
--      public. table references.
-- =============================================================================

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
  total_count bigint,
  storage_provider text,
  storage_bucket text,
  cloudinary_public_id text,
  cloudinary_version bigint,
  cloudinary_format text,
  cloudinary_eager_transform text
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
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
      pi.display_order,
      pi.storage_provider,
      pi.storage_bucket,
      pi.cloudinary_public_id,
      pi.cloudinary_version,
      pi.cloudinary_format,
      pi.cloudinary_eager_transform
    from public.post_images pi
    join public.posts p on p.id = pi.post_id
    join public.chapters c on c.id = p.chapter_id
    left join public.public_profiles pp on pp.id = p.author_id
    where p.status = 'approved'
      and c.status = 'active'
      and (
        (
          pi.storage_provider = 'supabase'
          and pi.storage_bucket = 'community-media-public'
          and nullif(pg_catalog.btrim(pi.storage_path), '') is not null
          and nullif(pg_catalog.btrim(pi.thumbnail_path), '') is not null
          and pi.storage_path not like '%..%'
          and pi.thumbnail_path not like '%..%'
        )
        or (
          pi.storage_provider = 'cloudinary'
          and pi.storage_bucket = 'cloudinary'
          and pi.cloudinary_delivery_type = 'authenticated'
          and nullif(pg_catalog.btrim(pi.cloudinary_public_id), '') is not null
          and pi.cloudinary_public_id not like '%..%'
          and pi.cloudinary_public_id not like '%//%'
          and pi.cloudinary_version is not null
          and pi.cloudinary_version > 0
        )
      )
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
    count(*) over()::bigint as total_count,
    f.storage_provider,
    f.storage_bucket,
    f.cloudinary_public_id,
    f.cloudinary_version,
    f.cloudinary_format,
    f.cloudinary_eager_transform
  from filtered f
  order by f.published_at desc, f.post_id desc, f.display_order asc, f.image_id asc
  limit greatest(1, least(coalesce(p_limit, 12), 48))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) from public;
grant execute on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) to anon, authenticated, service_role;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- To restore migration 0013's get_public_gallery_page definition, re-run the
-- `create or replace function public.get_public_gallery_page(...)` block from
-- supabase/migrations/0013_cloudinary_media.sql lines 753-859.
