-- =============================================================================
-- Rijāl al-Fajr Kashmir — Service-Role Table Privileges for Cloudinary Media
-- Migration: 0016_service_role_media_table_grants.sql (Additive & Idempotent)
-- =============================================================================
-- Background (Phase 3F Live Audit Finding):
--   Migrations 0011 and 0012 explicitly granted table privileges to
--   `service_role`, whereas 0013 and 0015 enabled RLS without explicit
--   `service_role` table grants. On Supabase projects whose default privileges
--   do not auto-grant `service_role` access on newly created tables, direct
--   PostgREST `.from(...)` calls using `SUPABASE_SERVICE_ROLE_KEY` fail with
--   PostgreSQL 42501 ("permission denied").
--
-- Prerequisites & Ordering:
--   1. Apply only AFTER migrations 0013, 0014, and 0015 are present.
--   2. Strictly additive: grants `service_role` table privileges only.
--   3. Preserves all RLS policies, `anon`/`authenticated` restrictions, and
--      existing `SECURITY DEFINER` function ACLs unchanged.
--   4. No sequences are defined on these 7 tables (UUID / natural / composite
--      primary keys only).
-- =============================================================================

-- Migration 0013 curated media, intent, cleanup, usage & rate-limit tables
grant all privileges on table public.media_assets to service_role;
grant all privileges on table public.media_upload_intents to service_role;
grant all privileges on table public.media_cleanup_queue to service_role;
grant all privileges on table public.cloudinary_usage_snapshots to service_role;
grant all privileges on table public.cloudinary_usage_refresh_leases to service_role;
grant all privileges on table public.media_upload_rate_limits to service_role;

-- Migration 0015 promotion reservation table
grant all privileges on table public.media_promotion_reservations to service_role;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- revoke all privileges on table public.media_promotion_reservations from service_role;
-- revoke all privileges on table public.media_upload_rate_limits from service_role;
-- revoke all privileges on table public.cloudinary_usage_refresh_leases from service_role;
-- revoke all privileges on table public.cloudinary_usage_snapshots from service_role;
-- revoke all privileges on table public.media_cleanup_queue from service_role;
-- revoke all privileges on table public.media_upload_intents from service_role;
-- revoke all privileges on table public.media_assets from service_role;
-- =============================================================================
