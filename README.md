# Rijāl al-Fajr Kashmir

A community-driven platform connecting neighbourhoods and Masājid across the Kashmir Valley around congregational Fajr prayer, inspired by the Rijāl al-Fajr movement originating in Algeria.

## Architecture Overview

- **Framework:** Next.js 16 (`App Router`), TypeScript, Tailwind CSS, Framer Motion
- **Backend & Security:** Supabase Authentication, PostgreSQL with Row Level Security (RLS), Supabase Storage (`community-media-pending`, `community-media-public`, `curated-assets`)
- **Public Routes:** `/`, `/about`, `/chapters`, `/chapters/[slug]`, `/events`, `/events/[slug]`, `/gallery`, `/resources`, `/join`, `/contact`
- **Member Community Routes:** `/community`, `/community/[chapter]`, `/community/create`, `/community/post/[id]`, `/notifications`, `/profile`, `/settings`
- **Protected Administration Routes:** `/admin`, `/admin/posts`, `/admin/reports`, `/admin/chapters`, `/admin/events`, `/admin/resources`, `/admin/members`
- **SEO & Discovery:** `/robots.txt` (disallowing `/admin`, `/api`, `/auth`, `/profile`, `/settings`, `/notifications`, `/community/create`, `/community/post/`), dynamic `/sitemap.xml`, Open Graph metadata, and Schema.org JSON-LD (`Organization`, `Event`).

## Safeguarding & Security Design

1. **Moderation-Before-Publication:** Every member-submitted post enters `pending` status. Attached photographs are stored in the private `community-media-pending` bucket and are promoted to `community-media-public` only after Moderator/Super Admin approval.
2. **Child & Youth Safeguarding:**
   - Youth-managed accounts (`is_minor_managed`) mask full names in `public_profiles` and never expose private contact details, attendance lists, or private location data.
   - Posts containing imagery of minors require an explicit parental/guardian consent attestation (`minor_imagery_requires_consent` DB constraint + UI attestation).
   - Post and comment reporting routes directly to `/admin/reports` with child safeguarding categories.
3. **Zero-Trust Authorization:**
   - Every role check (`member`, `chapter_coordinator`, `moderator`, `super_admin`) is enforced server-side via `requireRole()` / `requireActiveMember()` and at the PostgreSQL layer via RLS policies and column-guard triggers.
   - `SUPABASE_SERVICE_ROLE_KEY` is isolated to `server-only` modules and never exposed to the browser.
4. **Free-Tier Media Pipeline (`src/lib/media/`):**
   - Images only (JPEG, PNG, WebP); videos are rejected client-side, at `/api/media/upload`, and in Storage bucket MIME constraints.
   - Client-side WebP resizing & compression (`max 1600×1600` main image + `480×480` thumbnail).
   - Server-side magic-byte validation, SHA-256 duplicate upload prevention, per-member quota (50 MB), and global free-tier cap (850 MB).
   - Abstracted behind `MediaProvider` (`src/lib/media/media-service.ts`) so storage providers can be swapped in the future without changing UI components.

---

## Deployment & Operations Guide (Vercel + Supabase)

### 1. Environment Variables

Copy `.env.example` to `.env.local` (and configure the same keys in **Vercel → Project Settings → Environment Variables**):

| Variable | Visibility | Purpose |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Base Supabase project URL (`https://<ref>.supabase.co`, without `/rest/v1/`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Supabase publishable/anon key (safe for browser with RLS active) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only** | Supabase secret / `service_role` key for pending preview signed URLs, media promotion, and system notifications |
| `NEXT_PUBLIC_SITE_URL` | Public | Canonical site URL (`http://localhost:3000` locally, `https://your-domain.vercel.app` in production) |
| `NEXT_PUBLIC_ENABLE_DEV_PREVIEW` | Optional | Set to `true` only if you want sample placeholder cards when DB tables are empty |

### 2. Database Migrations

Run the consolidated idempotent script [supabase/setup_all.sql](./supabase/setup_all.sql) in the **Supabase SQL Editor**, or execute the numbered migrations sequentially:

1. `supabase/migrations/0001_initial_schema.sql` — Enums, 15 tables, constraints, signup trigger, profile column guard
2. `supabase/migrations/0002_rls_policies.sql` — RLS policies, `public_profiles` view, schema/table grants
3. `supabase/migrations/0003_storage_buckets.sql` — `community-media-pending` (private) & `community-media-public` (public) buckets & storage RLS
4. `supabase/migrations/0004_author_guards_and_storage_sync.sql` — Author edit/moderation guards & atomic `storage_bytes_used` trigger
5. `supabase/migrations/0005_post_categories_and_announcements.sql` — `post_category` enum & coordinator announcement policies
6. `supabase/migrations/0006_milestone4_events_gallery_resources.sql` — Event cover images, expanded resource categories, downloadable documents, and `curated-assets` bucket

### 3. Storage Setup Verification

In **Supabase Dashboard → Storage**, verify all three buckets exist after migration:
- `community-media-pending` — **Private** (`public = false`), 5 MB limit, `image/webp`, `image/jpeg`, `image/png`.
- `community-media-public` — **Public read** (`public = true`), 5 MB limit, `image/webp`, `image/jpeg`, `image/png`, writes restricted to moderators/admins.
- `curated-assets` — **Public read** (`public = true`), 10 MB limit, images + `application/pdf`, writes restricted to coordinators/moderators/admins.

### 4. Supabase Auth Configuration

1. In **Supabase → Authentication → URL Configuration**:
   - Set **Site URL** to your production domain (e.g. `https://rijal-al-fajr-kashmir.vercel.app`).
   - Add **Redirect URLs**: `http://localhost:3000/auth/callback` and `https://your-domain.vercel.app/auth/callback`.
2. In **Authentication → Providers → Email**, ensure Email signup & password recovery emails are enabled.

### 5. Initial Super Admin Setup

No administrator credentials are hardcoded. To bootstrap your first Super Admin:
1. Register your account normally via `/auth/signup`.
2. Open **Supabase Dashboard → Authentication → Users**, copy your user's UUID.
3. Run in **Supabase SQL Editor**:
   ```sql
   update public.profiles
   set role = 'super_admin'
   where id = 'YOUR-USER-UUID-HERE';
   ```
4. Sign out and sign back in, then manage additional Moderators and Chapter Coordinators from `/admin/members`.

### 6. Backup & Recovery Recommendations

- **Database Backups:** On Supabase Free Tier, schedule weekly manual PostgreSQL dumps via `pg_dump` (using your direct connection string from Supabase Project Settings → Database) and store encrypted snapshots offline; upgrade to Supabase Pro for automated daily PITR backups when community volume grows.
- **Schema Version Control:** All DDL changes live exclusively in `supabase/migrations/` (`0001`–`0006`). Never make untracked schema edits directly in the Dashboard.
- **Media Backups:** Periodically mirror the `community-media-public` and `curated-assets` buckets using `supabase storage` or S3-compatible sync if migrating off free tier.

### 7. Free-Tier Usage Monitoring

- **In-App Guardrails:**
  - `/admin` displays live total storage consumed across `post_images` against the **850 MB safety threshold** (`MEDIA_QUOTAS.GLOBAL_FREE_TIER_CAP_BYTES`), leaving headroom under Supabase's 1 GB free storage tier.
  - Each member is capped at **50 MB** (`USER_TOTAL_BYTES_QUOTA`), **4 images per post**, **5 MB per image**, WebP compression (`1600×1600` + `480×480` thumbnails), and SHA-256 duplicate blocking.
  - Rejecting or deleting posts automatically deletes associated storage files and reclaims member quota via `trg_sync_profile_storage_bytes`.
- **Supabase Dashboard Monitoring:** Weekly check **Project Settings → Billing / Usage** for Database Size (500 MB free limit), Storage Size (1 GB free limit), Storage Egress (2–5 GB bandwidth), and Monthly Active Users (MAU).

---

## Local Verification & Testing

```bash
npm install
npx tsc --noEmit
npm run lint
npm run build
node scripts/verify-workflow.mjs
```
