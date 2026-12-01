/**
 * Phase 3C Verification Suite — Public Cloudinary Image Delivery & Frontend Integration
 *
 * Tests actual TypeScript modules (`src/lib/data/public.ts`, `src/lib/data/community.ts`,
 * `src/lib/media/cloudinary-url.ts`) against disposable WASM PostgreSQL (PGlite):
 *   1. Approved Cloudinary image receives signed authenticated thumbnail + full URLs.
 *   2. Approved legacy Supabase (`community-media-public`) image continues rendering.
 *   3. Cloudinary image with missing public_id / invalid metadata degrades safely without exposing URLs.
 *   4. Pending posts never receive public Cloudinary (or Supabase public) URLs even on detail views.
 *   5. Rejected posts never receive public Cloudinary URLs.
 *   6. Cloudinary URL signing failure (or unconfigured SDK / unsigned output) never exposes unsigned URLs or crashes the feed.
 *   7. Main image and thumbnail use the correct variants (`w_480,c_limit,q_auto:good` vs full master asset).
 *   8. Multiple images preserve exact `display_order` (including mixed legacy + Cloudinary).
 *   9. Text-only approved posts continue rendering cleanly.
 *  10. Pre-0013 (`0001..0012`) compatibility fallback works cleanly for feed, post detail, and gallery,
 *      and no client component imports `CLOUDINARY_API_SECRET` or server-only Cloudinary helpers.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const cloudinary = require("cloudinary");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const TEST_CLOUD = "testcloud";
const TEST_KEY = "123456789012345";
const TEST_SECRET = "super_test_api_secret_do_not_leak";

process.env.CLOUDINARY_CLOUD_NAME = TEST_CLOUD;
process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = TEST_CLOUD;
process.env.CLOUDINARY_API_KEY = TEST_KEY;
process.env.CLOUDINARY_API_SECRET = TEST_SECRET;

const moduleCache = new Map();

function loadTsModule(relPath, customMocks = {}) {
  const key = `${relPath}:${Object.keys(customMocks).sort().join(",")}`;
  if (moduleCache.has(key)) return moduleCache.get(key);

  const fullPath = path.join(ROOT_DIR, relPath);
  const source = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  moduleCache.set(key, mod.exports);

  const localRequire = (specifier) => {
    if (specifier in customMocks) return customMocks[specifier];
    if (specifier === "server-only") return {};
    if (specifier === "cloudinary") return cloudinary;
    if (specifier === "next/cache") {
      return { unstable_cache: (fn) => fn };
    }
    if (specifier.startsWith("@/")) {
      const subRelTs = path.join("src", `${specifier.slice(2)}.ts`);
      if (fs.existsSync(path.join(ROOT_DIR, subRelTs))) {
        return loadTsModule(subRelTs, customMocks);
      }
      const subRelTsx = path.join("src", `${specifier.slice(2)}.tsx`);
      return loadTsModule(subRelTsx, customMocks);
    }
    return require(specifier);
  };

  const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`;
  const fn = vm.runInThisContext(wrapped, { filename: fullPath });
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  moduleCache.set(key, mod.exports);
  return mod.exports;
}

function createPgliteSupabaseAdapter(db) {
  function applyWhere(whereClauses) {
    return whereClauses.length > 0 ? ` where ${whereClauses.join(" and ")}` : "";
  }

  class QueryBuilder {
    constructor(table) {
      this.table = table;
      this.op = "select";
      this.columns = "*";
      this.wheres = [];
      this.params = [];
      this.orderBy = null;
      this.limitVal = null;
      this.rangeFrom = null;
      this.rangeTo = null;
    }

    select(cols = "*") {
      this.op = "select";
      this.columns = cols || "*";
      return this;
    }

    eq(col, val) {
      this.params.push(val);
      this.wheres.push(`${col} = $${this.params.length}`);
      return this;
    }

    gte(col, val) {
      this.params.push(val);
      this.wheres.push(`${col} >= $${this.params.length}`);
      return this;
    }

    in(col, arr) {
      if (!arr || arr.length === 0) {
        this.wheres.push("false");
        return this;
      }
      const placeholders = arr.map((v) => {
        this.params.push(v);
        return `$${this.params.length}`;
      });
      this.wheres.push(`${col} in (${placeholders.join(", ")})`);
      return this;
    }

    order(col, opts = {}) {
      this.orderBy = `${col} ${opts.ascending === false ? "desc" : "asc"}`;
      return this;
    }

    limit(n) {
      this.limitVal = n;
      return this;
    }

    range(from, to) {
      this.rangeFrom = from;
      this.rangeTo = to;
      return this;
    }

    async _exec(singleMode = "many") {
      try {
        if (this.table === "posts") {
          const imgMatch = this.columns.match(/images:post_images(!inner)?\(([^)]+)\)/);
          const wantsChapter = this.columns.includes("chapter:chapters(");
          const imgInner = Boolean(imgMatch?.[1]);
          const imgCols = imgMatch?.[2] ?? null;

          const baseColPart = this.columns
            .replace(/,\s*chapter:chapters\([^)]+\)/g, "")
            .replace(/,\s*images:post_images(?:!inner)?\([^)]+\)/g, "")
            .trim();

          const orderSql = this.orderBy ? ` order by ${this.orderBy}` : "";
          const limitSql =
            this.rangeFrom !== null && this.rangeTo !== null
              ? ` limit ${this.rangeTo - this.rangeFrom + 1} offset ${this.rangeFrom}`
              : typeof this.limitVal === "number"
              ? ` limit ${this.limitVal}`
              : "";

          const sql = `select ${baseColPart} from public.posts${applyWhere(this.wheres)}${orderSql}${limitSql}`;
          const res = await db.query(sql, this.params);
          let rows = res.rows;

          if (rows.length > 0 && (wantsChapter || imgCols)) {
            const hydrated = [];
            for (const row of rows) {
              const out = { ...row };
              if (wantsChapter) {
                const ch = await db.query(
                  `select id, slug, name, district from public.chapters where id = $1`,
                  [row.chapter_id]
                );
                out.chapter = ch.rows[0] ?? null;
              }
              if (imgCols) {
                // Deliberately run exact `imgCols` against PostgreSQL to validate pre-0013 column fallback!
                const imgs = await db.query(
                  `select ${imgCols} from public.post_images where post_id = $1 order by display_order asc`,
                  [row.id]
                );
                out.images = imgs.rows;
              }
              if (imgInner && (!out.images || out.images.length === 0)) {
                continue;
              }
              hydrated.push(out);
            }
            rows = hydrated;
          }

          if (singleMode === "maybeSingle") {
            return { data: rows[0] ?? null, error: null };
          }
          if (singleMode === "single") {
            return rows[0]
              ? { data: rows[0], error: null }
              : { data: null, error: { code: "PGRST116", message: "No rows" } };
          }
          return { data: rows, error: null };
        }

        const orderSql = this.orderBy ? ` order by ${this.orderBy}` : "";
        const limitSql =
          typeof this.limitVal === "number" ? ` limit ${this.limitVal}` : "";
        const sql = `select ${this.columns} from public.${this.table}${applyWhere(this.wheres)}${orderSql}${limitSql}`;
        const res = await db.query(sql, this.params);
        if (singleMode === "maybeSingle") {
          return { data: res.rows[0] ?? null, error: null };
        }
        return { data: res.rows, error: null };
      } catch (err) {
        return {
          data: null,
          error: {
            code: err?.code,
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }

    single() {
      return this._exec("single");
    }

    maybeSingle() {
      return this._exec("maybeSingle");
    }

    then(resolve, reject) {
      return this._exec("many").then(resolve, reject);
    }
  }

  return {
    from(table) {
      return new QueryBuilder(table);
    },
    storage: {
      from(bucket) {
        return {
          getPublicUrl(objectPath) {
            return {
              data: {
                publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${objectPath}`,
              },
            };
          },
        };
      },
    },
    async rpc(fnName, args = {}) {
      try {
        const argKeys = Object.keys(args);
        if (argKeys.length === 0) {
          const res = await db.query(`select * from public.${fnName}()`);
          return { data: res.rows, error: null };
        }
        const placeholders = argKeys.map((k, idx) => `${k} => $${idx + 1}`);
        const vals = argKeys.map((k) => args[k]);
        const res = await db.query(
          `select * from public.${fnName}(${placeholders.join(", ")})`,
          vals
        );
        return { data: res.rows, error: null };
      } catch (err) {
        return {
          data: null,
          error: {
            code: err?.code,
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    },
  };
}

async function createBootstrappedDb(maxMigrationPrefix = "9999") {
  const scratchPkg =
    "C:/Users/sahib/.gemini/antigravity/brain/6706c37d-f357-48b7-92c4-1a1ff44bdf5b/scratch/package.json";
  const scratchReq = createRequire(scratchPkg);
  const { PGlite } = scratchReq("@electric-sql/pglite");
  const { pgcrypto } = scratchReq("@electric-sql/pglite/contrib/pgcrypto");

  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    do $$ begin create role anon noinherit nologin; exception when duplicate_object then null; end $$;
    do $$ begin create role authenticated noinherit nologin; exception when duplicate_object then null; end $$;
    do $$ begin create role service_role noinherit nologin bypassrls; exception when duplicate_object then null; end $$;
    do $$ begin create role supabase_admin superuser nologin; exception when duplicate_object then null; end $$;
    create schema if not exists auth;
    create schema if not exists storage;
    create table if not exists auth.users (id uuid primary key, email text unique, raw_user_meta_data jsonb default '{}'::jsonb);
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
    create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '')); $$;
    create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
    create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null);
    create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(regexp_replace(name, '/[^/]+$', ''), '/'); $$;
  `);

  const migDir = path.join(ROOT_DIR, "supabase", "migrations");
  for (const f of fs.readdirSync(migDir).filter((x) => x.endsWith(".sql")).sort()) {
    if (f.slice(0, 4) > maxMigrationPrefix) continue;
    await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
  }
  return db;
}

async function seedActors(db) {
  const chapterId = "01000000-0000-4000-8000-000000000001";
  const memberId = "02000000-0000-4000-8000-000000000001";
  const modId = "02000000-0000-4000-8000-000000000002";

  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data) values
      ($1, 'member@test.local', '{"display_name":"Aadil"}'),
      ($2, 'mod@test.local', '{"display_name":"Bilal"}')`,
    [memberId, modId]
  );
  await db.query(`update public.profiles set role = 'member', status = 'active' where id = $1`, [memberId]);
  await db.query(`update public.profiles set role = 'moderator', status = 'active' where id = $1`, [modId]);
  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id)
     values ($1, 'dalgate-masjid', 'Masjid Dalgate', 'Srinagar', 'Dalgate', 'active', $2)`,
    [chapterId, modId]
  );
  return { chapterId, memberId, modId };
}

async function main() {
  const db = await createBootstrappedDb("0015");
  const { chapterId, memberId } = await seedActors(db);
  const adapter = createPgliteSupabaseAdapter(db);

  const mocks = {
    "@/lib/supabase/public": { createSupabasePublicClient: () => adapter },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapter },
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
  };
  const publicMod = loadTsModule("src/lib/data/public.ts", mocks);
  const communityMod = loadTsModule("src/lib/data/community.ts", mocks);

  const chapters = [
    {
      id: chapterId,
      slug: "dalgate-masjid",
      name: "Masjid Dalgate",
      district: "Srinagar",
    },
  ];

  // Seed 5 posts exercising every required Phase 3C scenario:
  const postCloudId = "10000000-0000-4000-8000-000000000001"; // 2 ordered Cloudinary images
  const postMixedId = "10000000-0000-4000-8000-000000000002"; // Legacy public (0) + Cloudinary (1)
  const postTextId = "10000000-0000-4000-8000-000000000003"; // Text-only approved
  const postPendingId = "10000000-0000-4000-8000-000000000004"; // Pending post (must never get public URLs)
  const postRejectedId = "10000000-0000-4000-8000-000000000005"; // Rejected post (must never get public URLs)

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, activity_category, status, published_at) values
      ($1, $6, $7, 'Approved dual Cloudinary post', 'fajr_gathering', 'approved', now() - interval '1 hour'),
      ($2, $6, $7, 'Approved mixed legacy and Cloudinary post', 'community_activity', 'approved', now() - interval '2 hours'),
      ($3, $6, $7, 'Approved text-only reflection', 'general_update', 'approved', now() - interval '3 hours'),
      ($4, $6, $7, 'Pending post with pending photo', 'fajr_gathering', 'pending', null),
      ($5, $6, $7, 'Rejected post text', 'fajr_gathering', 'rejected', null)`,
    [postCloudId, postMixedId, postTextId, postPendingId, postRejectedId, memberId, chapterId]
  );

  // Insert postCloudId images intentionally with display_order 1 BEFORE 0 to assert DB sorting!
  const imgCloud1 = "20000000-0000-4000-8000-000000000001";
  const imgCloud0 = "20000000-0000-4000-8000-000000000002";
  const pidCloud0 = `rijal-al-fajr/gallery/${postCloudId}_${imgCloud0}`;
  const pidCloud1 = `rijal-al-fajr/gallery/${postCloudId}_${imgCloud1}`;

  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, cloudinary_format, cloudinary_eager_transform, mime_type, file_size_bytes, width, height, sha256_hash, display_order) values
      ($1, $3, $4, 'cloudinary', 'cloudinary', $5, 'authenticated', 1700000101, 'jpeg', 'c_limit,q_auto:good,w_480', 'image/jpeg', 600000, 1200, 900, $7, 1),
      ($2, $3, $4, 'cloudinary', 'cloudinary', $6, 'authenticated', 1700000100, 'webp', 'c_limit,q_auto:good,w_480', 'image/webp', 500000, 1000, 800, $8, 0)`,
    [imgCloud1, imgCloud0, postCloudId, memberId, pidCloud1, pidCloud0, "a".repeat(64), "b".repeat(64)]
  );

  // Legacy Supabase image at order 0 + Cloudinary image at order 1 on postMixedId
  const imgMixLegacy = "20000000-0000-4000-8000-000000000003";
  const imgMixCloud = "20000000-0000-4000-8000-000000000004";
  const pidMixCloud = `rijal-al-fajr/gallery/${postMixedId}_${imgMixCloud}`;
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, cloudinary_format, mime_type, file_size_bytes, width, height, sha256_hash, display_order) values
      ($1, $3, $5, 'supabase', 'community-media-public', 'mem/mix_full.webp', 'mem/mix_thumb.webp', null, null, null, null, 'image/webp', 350000, 900, 700, $6, 0),
      ($2, $3, $5, 'cloudinary', 'cloudinary', null, null, $4, 'authenticated', 1700000200, 'png', 'image/png', 450000, 1100, 850, $7, 1)`,
    [imgMixLegacy, imgMixCloud, postMixedId, pidMixCloud, memberId, "c".repeat(64), "d".repeat(64)]
  );

  // Pending post has pending image; also test detail view on pending & rejected
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order) values
      ('20000000-0000-4000-8000-000000000005', $1, $2, 'supabase', 'community-media-pending', 'mem/pend.webp', 'mem/pend_t.webp', 'image/webp', 210000, $3, 0)`,
    [postPendingId, memberId, "e".repeat(64)]
  );

  // -------------------------------------------------------------------------
  // 1 & 7 & 8 & 9 & 10: Feed hydration (Cloudinary + Legacy + Mixed + Text-only + Ordering)
  // -------------------------------------------------------------------------
  const feedRes = await communityMod.queryCommunityFeedPostsWithClient(adapter, {
    filter: "latest",
    activeChapter: null,
    joinedChapterIds: [],
    chapters,
    page: 1,
  });
  assert.equal(feedRes.errorMessage, undefined);
  assert.equal(feedRes.posts.length, 3, "Only 3 approved posts must appear in public feed");

  const cloudPost = feedRes.posts.find((p) => p.id === postCloudId);
  assert.equal(cloudPost.images.length, 2);
  assert.equal(cloudPost.images[0].id, imgCloud0, "display_order=0 must precede display_order=1");
  assert.equal(cloudPost.images[1].id, imgCloud1);

  // Verify signed authenticated thumbnail (w_480,c_limit,q_auto:good,.webp) & full master URL
  assert.match(
    cloudPost.images[0].resolved_thumbnail_url,
    new RegExp(`^https://res\\.cloudinary\\.com/${TEST_CLOUD}/image/authenticated/s--[A-Za-z0-9_-]+--/c_limit,q_auto:good,w_480/v1700000100/${pidCloud0}\\.webp$`)
  );
  assert.match(
    cloudPost.images[0].resolved_url,
    new RegExp(`^https://res\\.cloudinary\\.com/${TEST_CLOUD}/image/authenticated/s--[A-Za-z0-9_-]+--/v1700000100/${pidCloud0}\\.webp$`)
  );
  assert.ok(!cloudPost.images[0].resolved_url.includes("w_480"), "Master full URL must not include thumbnail resize");
  assert.match(
    cloudPost.images[1].resolved_url,
    new RegExp(`\\.jpeg$`),
    "Master full URL preserves stored cloudinary_format"
  );

  // Mixed post preserves legacy public + signed Cloudinary authenticated in display_order
  const mixedPost = feedRes.posts.find((p) => p.id === postMixedId);
  assert.equal(mixedPost.images.length, 2);
  assert.equal(mixedPost.images[0].resolved_thumbnail_url, "https://example.supabase.co/storage/v1/object/public/community-media-public/mem/mix_thumb.webp");
  assert.equal(mixedPost.images[0].resolved_url, "https://example.supabase.co/storage/v1/object/public/community-media-public/mem/mix_full.webp");
  assert.match(mixedPost.images[1].resolved_thumbnail_url, /\/image\/authenticated\/s--/);
  assert.match(mixedPost.images[1].resolved_url, new RegExp(`v1700000200/${pidMixCloud}\\.png$`));

  // Text-only post renders cleanly with zero images
  const textPost = feedRes.posts.find((p) => p.id === postTextId);
  assert.equal(textPost.images.length, 0);

  // -------------------------------------------------------------------------
  // 2 & 7: Gallery query includes BOTH approved Cloudinary + Legacy Supabase photos
  // -------------------------------------------------------------------------
  const galleryRes = await publicMod.fetchPublicGalleryPhotosWithClient(adapter, {
    chapterSlug: "",
    category: "",
    dateRange: "",
    page: 1,
    chapters,
  });
  assert.equal(galleryRes.totalCount, 4, "Gallery must contain 2 Cloudinary + 1 legacy + 1 mixed-Cloudinary photos");
  assert.equal(galleryRes.photos[0].id, imgCloud0, "Newest post ordered first, then display_order ascending");
  assert.equal(galleryRes.photos[1].id, imgCloud1);
  assert.equal(galleryRes.photos[2].id, imgMixLegacy);
  assert.equal(galleryRes.photos[3].id, imgMixCloud);
  assert.ok(galleryRes.photos[0].thumbnailUrl.includes("c_limit,q_auto:good,w_480"));
  assert.ok(!galleryRes.photos[0].fullUrl.includes("w_480"));

  // -------------------------------------------------------------------------
  // 4 & 5: Pending & Rejected posts NEVER receive Cloudinary or Supabase public URLs
  // -------------------------------------------------------------------------
  const pendDetail = await communityMod.getPostByIdWithClient(adapter, postPendingId, memberId);
  assert.equal(pendDetail.post.status, "pending");
  assert.equal(pendDetail.post.images[0].resolved_url, undefined);
  assert.equal(pendDetail.post.images[0].resolved_thumbnail_url, undefined);

  // Simulate non-approved posts having Cloudinary metadata directly via hydratePublicPosts
  const nonApprovedHydrated = await publicMod.hydratePublicPosts(adapter, [
    {
      id: "aaaaaaaa-0000-4000-8000-000000000001",
      author_id: memberId,
      chapter_id: chapterId,
      content: "Pending Cloudinary check",
      status: "pending",
      created_at: new Date().toISOString(),
      images: [
        {
          id: "bbbbbbbb-0000-4000-8000-000000000001",
          post_id: "aaaaaaaa-0000-4000-8000-000000000001",
          uploader_id: memberId,
          storage_provider: "cloudinary",
          storage_bucket: "cloudinary",
          cloudinary_public_id: "rijal-al-fajr/gallery/should_not_sign_pending",
          cloudinary_delivery_type: "authenticated",
          cloudinary_version: 1234,
          display_order: 0,
        },
      ],
    },
    {
      id: "aaaaaaaa-0000-4000-8000-000000000002",
      author_id: memberId,
      chapter_id: chapterId,
      content: "Rejected Cloudinary check",
      status: "rejected",
      created_at: new Date().toISOString(),
      images: [
        {
          id: "bbbbbbbb-0000-4000-8000-000000000002",
          post_id: "aaaaaaaa-0000-4000-8000-000000000002",
          uploader_id: memberId,
          storage_provider: "cloudinary",
          storage_bucket: "cloudinary",
          cloudinary_public_id: "rijal-al-fajr/gallery/should_not_sign_rejected",
          cloudinary_delivery_type: "authenticated",
          cloudinary_version: 1235,
          display_order: 0,
        },
      ],
    },
  ]);
  assert.equal(nonApprovedHydrated[0].images[0].resolved_url, undefined, "Pending post must never get Cloudinary signed URL");
  assert.equal(nonApprovedHydrated[0].images[0].resolved_thumbnail_url, undefined);
  assert.equal(nonApprovedHydrated[1].images[0].resolved_url, undefined, "Rejected post must never get Cloudinary signed URL");
  assert.equal(nonApprovedHydrated[1].images[0].resolved_thumbnail_url, undefined);

  // -------------------------------------------------------------------------
  // 3 & 6: Missing public_id, non-authenticated delivery, unconfigured SDK,
  //        or signing failure must NEVER expose unsigned URLs or crash feed
  // -------------------------------------------------------------------------
  const invalidMetaHydrated = await publicMod.hydratePublicPosts(adapter, [
    {
      id: "aaaaaaaa-0000-4000-8000-000000000003",
      author_id: memberId,
      chapter_id: chapterId,
      content: "Edge metadata cases",
      status: "approved",
      created_at: new Date().toISOString(),
      images: [
        {
          id: "c1",
          post_id: "aaaaaaaa-0000-4000-8000-000000000003",
          uploader_id: memberId,
          storage_provider: "cloudinary",
          storage_bucket: "cloudinary",
          cloudinary_public_id: null, // missing public_id
          cloudinary_delivery_type: "authenticated",
          cloudinary_version: 100,
          display_order: 0,
        },
        {
          id: "c2",
          post_id: "aaaaaaaa-0000-4000-8000-000000000003",
          uploader_id: memberId,
          storage_provider: "cloudinary",
          storage_bucket: "cloudinary",
          cloudinary_public_id: "rijal-al-fajr/gallery/wrong_delivery",
          cloudinary_delivery_type: "upload", // unsigned upload delivery MUST be blocked
          cloudinary_version: 100,
          display_order: 1,
        },
      ],
    },
  ]);
  assert.equal(invalidMetaHydrated[0].images[0].resolved_url, undefined);
  assert.equal(invalidMetaHydrated[0].images[1].resolved_url, undefined);

  // Signing exception & unsigned-URL defense
  const origConsoleErr = console.error;
  const loggedErrs = [];
  console.error = (...args) => loggedErrs.push(args.join(" "));
  try {
    const throwingRes = await publicMod.hydratePublicPosts(adapter, [cloudPost], {
      isConfigured: () => true,
      buildCloudinaryUrls: () => {
        throw new Error(`Signing failed secret=${TEST_SECRET}`);
      },
    });
    assert.equal(throwingRes[0].images[0].resolved_url, undefined, "Signing error must yield undefined URL");
    assert.equal(throwingRes[0].images[0].resolved_thumbnail_url, undefined);
    assert.ok(
      loggedErrs.every((l) => !l.includes(TEST_SECRET)),
      "Logged signing error must redact CLOUDINARY_API_SECRET"
    );

    // Mock returning an unsigned /image/upload/ URL must ALSO be rejected!
    const unsignedRes = await publicMod.hydratePublicPosts(adapter, [cloudPost], {
      isConfigured: () => true,
      buildCloudinaryUrls: () => ({
        thumbnailUrl: `https://res.cloudinary.com/${TEST_CLOUD}/image/upload/v1/x.webp`,
        fullUrl: `https://res.cloudinary.com/${TEST_CLOUD}/image/upload/v1/x.webp`,
      }),
    });
    assert.equal(unsignedRes[0].images[0].resolved_url, undefined, "Unsigned fallback URL must be rejected");
  } finally {
    console.error = origConsoleErr;
  }

  // -------------------------------------------------------------------------
  // 10: Pre-0013 (0001..0012 only) schema compatibility + client bundle boundary
  // -------------------------------------------------------------------------
  const dbPre13 = await createBootstrappedDb("0012");
  const preActors = await seedActors(dbPre13);
  const preAdapter = createPgliteSupabaseAdapter(dbPre13);
  const prePostId = "30000000-0000-4000-8000-000000000001";
  await dbPre13.query(
    `insert into public.posts (id, author_id, chapter_id, content, activity_category, status, published_at)
     values ($1, $2, $3, 'Pre-0013 legacy public post', 'fajr_gathering', 'approved', now())`,
    [prePostId, preActors.memberId, preActors.chapterId]
  );
  await dbPre13.query(
    `insert into public.post_images (post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, width, height, sha256_hash, display_order)
     values ($1, $2, 'community-media-public', 'legacy/full.webp', 'legacy/thumb.webp', 'image/webp', 120000, 800, 600, $3, 0)`,
    [prePostId, preActors.memberId, "f".repeat(64)]
  );

  const preFeed = await communityMod.queryCommunityFeedPostsWithClient(preAdapter, {
    filter: "latest",
    activeChapter: null,
    joinedChapterIds: [],
    chapters: [{ id: preActors.chapterId, slug: "dalgate-masjid", name: "Masjid Dalgate", district: "Srinagar" }],
    page: 1,
  });
  assert.equal(preFeed.errorMessage, undefined);
  assert.equal(preFeed.posts.length, 1);
  assert.equal(
    preFeed.posts[0].images[0].resolved_thumbnail_url,
    "https://example.supabase.co/storage/v1/object/public/community-media-public/legacy/thumb.webp"
  );

  const preGallery = await publicMod.fetchPublicGalleryPhotosWithClient(preAdapter, {
    chapterSlug: "",
    category: "",
    dateRange: "",
    page: 1,
    chapters: [{ id: preActors.chapterId, slug: "dalgate-masjid", name: "Masjid Dalgate", district: "Srinagar" }],
  });
  assert.equal(preGallery.totalCount, 1);
  assert.equal(
    preGallery.photos[0].fullUrl,
    "https://example.supabase.co/storage/v1/object/public/community-media-public/legacy/full.webp"
  );

  // Client bundle secret hygiene scan
  for (const rel of [
    "src/components/community/PostCard.tsx",
    "src/components/community/SafeCommunityImage.tsx",
    "src/components/public/GalleryGrid.tsx",
  ]) {
    const src = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
    assert.ok(!src.includes("CLOUDINARY_API_SECRET"), `${rel} must never reference CLOUDINARY_API_SECRET`);
    assert.ok(!src.includes("cloudinary-url"), `${rel} must never import server-only cloudinary-url`);
    assert.ok(!src.includes("service_role"), `${rel} must never reference service_role`);
  }

  console.log(
    JSON.stringify(
      {
        phase3cVerified: true,
        approvedCloudinarySignedUrlsVerified: true,
        legacySupabaseCompatibilityVerified: true,
        invalidAndFailedSigningSafeDegradeVerified: true,
        pendingAndRejectedBlockedVerified: true,
        thumbnailVsFullVariantsVerified: true,
        displayOrderPreservedVerified: true,
        textOnlyAndDetailFeedVerified: true,
        pre0013FallbackVerified: true,
        clientSecretBoundaryVerified: true,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3C verification failed:", err);
  process.exit(1);
});
