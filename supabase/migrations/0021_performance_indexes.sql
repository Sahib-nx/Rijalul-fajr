-- =============================================================================
-- Rijāl al-Fajr Kashmir — Verified Performance Indexes & Gallery RPC Plan Fix
-- Migration: 0021_performance_indexes.sql
--
-- Additive, non-destructive index additions backed by active query predicates:
--   1. Enable pg_trgm for ilike '%...%' search predicates on profiles, chapters,
--      and events.
--   2. Add composite B-tree indexes matching active filter + ORDER BY clauses.
--   3. Add missing FK index on masjid_registration_details(submitted_by) (RLS).
--   4. Drop exact duplicate index idx_reactions_post_profile (duplicates
--      unique constraint on reactions(post_id, profile_id)).
--   5. Replace p.activity_category::text cast in get_public_gallery_page so
--      PostgreSQL can leverage idx_posts_category_approved cleanly.
-- =============================================================================

create extension if not exists pg_trgm;

-- Trigram indexes for ilike '%term%' searches
create index if not exists idx_profiles_display_name_trgm
  on public.profiles using gin (display_name gin_trgm_ops);

create index if not exists idx_profiles_district_trgm
  on public.profiles using gin (district gin_trgm_ops);

create index if not exists idx_chapters_name_trgm
  on public.chapters using gin (name gin_trgm_ops);

create index if not exists idx_chapters_area_trgm
  on public.chapters using gin (area gin_trgm_ops);

create index if not exists idx_chapters_district_trgm
  on public.chapters using gin (district gin_trgm_ops);

create index if not exists idx_events_title_trgm
  on public.events using gin (title gin_trgm_ops);

create index if not exists idx_events_location_trgm
  on public.events using gin (location_summary gin_trgm_ops);

-- Composite B-tree indexes for sorted & filtered queries
create index if not exists idx_profiles_created_desc
  on public.profiles (created_at desc);

create index if not exists idx_profiles_role_status_created
  on public.profiles (role, status, created_at desc);

create index if not exists idx_chapters_active_district_name
  on public.chapters (district, name)
  where status = 'active';

create index if not exists idx_chapters_created_desc
  on public.chapters (created_at desc);

create index if not exists idx_events_chapter_status_starts
  on public.events (chapter_id, status, starts_at asc);

create index if not exists idx_chapter_members_chapter_joined
  on public.chapter_members (chapter_id, joined_at desc);

create index if not exists idx_posts_chapter_category_created
  on public.posts (chapter_id, activity_category, created_at desc);

create index if not exists idx_masjid_reg_details_submitted_by
  on public.masjid_registration_details (submitted_by);

-- Drop exact duplicate index (unique (post_id, profile_id) already creates it)
drop index if exists public.idx_reactions_post_profile;

-- Optimize category predicate in get_public_gallery_page without altering signature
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
      and (
        nullif(p_category, '') is null
        or (
          p_category in (
            'fajr_gathering',
            'community_activity',
            'educational_session',
            'community_announcement',
            'general_update'
          )
          and p.activity_category = p_category::public.post_category
        )
      )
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
