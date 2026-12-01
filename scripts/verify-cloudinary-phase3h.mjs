/**
 * Phase 3H Verification Suite — Community Gallery Pagination Fix
 *
 * Verifies:
 *   1. More than 300 approved photo posts paginated cleanly without a 300-post ceiling
 *   2. Pagination through older posts (beyond offset 300)
 *   3. Zero duplicate or skipped posts/images across all pages (including tied published_at timestamps)
 *   4. Mixed Cloudinary authenticated + legacy Supabase public media resolution,
 *      with pending/rejected/inactive-chapter/malformed rows excluded
 *   5. Signed Cloudinary URL generation runs strictly for the current page's Cloudinary rows only
 *   6. Final page, out-of-range empty page, truly empty dataset, and extreme page inputs handled cleanly
 *   7. Pre-0013 (0001..0012), pre-0018 (0001..0017), and RPC-unavailable batched fallback compatibility
 *   8. Gallery chapter/category/date filters, ordering, and 0018 SECURITY DEFINER hardening
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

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
process.env.ALLOW_DEV_PREVIEW = "false";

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
    if (specifier.startsWith(".")) {
      const relBase = path.relative(ROOT_DIR, path.resolve(path.dirname(fullPath), specifier));
      for (const candidate of [`${relBase}.ts`, `${relBase}.tsx`, path.join(relBase, "index.ts")]) {
        if (fs.existsSync(path.join(ROOT_DIR, candidate))) {
          return loadTsModule(candidate, customMocks);
        }
      }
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

function createPgliteSupabaseAdapter(db, options = {}) {
  function applyWhere(whereClauses) {
    return whereClauses.length > 0 ? ` where ${whereClauses.join(" and ")}` : "";
  }

  class QueryBuilder {
    constructor(table) {
      this.table = table;
      this.columns = "*";
      this.wheres = [];
      this.params = [];
      this.orderBy = null;
      this.limitVal = null;
      this.rangeFrom = null;
      this.rangeTo = null;
    }

    select(cols = "*") {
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

    async _exec() {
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
            const postIds = rows.map((r) => r.id);
            const chMap = new Map();
            if (wantsChapter) {
              const chIds = [...new Set(rows.map((r) => r.chapter_id))];
              const chRes = await db.query(
                `select id, slug, name, district from public.chapters where id = any($1::uuid[])`,
                [chIds]
              );
              for (const c of chRes.rows) chMap.set(c.id, c);
            }
            const imgMap = new Map();
            if (imgCols) {
              const imgRes = await db.query(
                `select ${imgCols} from public.post_images where post_id = any($1::uuid[]) order by display_order asc`,
                [postIds]
              );
              for (const img of imgRes.rows) {
                const list = imgMap.get(img.post_id) ?? [];
                list.push(img);
                imgMap.set(img.post_id, list);
              }
            }
            const hydrated = [];
            for (const row of rows) {
              const out = { ...row };
              if (wantsChapter) out.chapter = chMap.get(row.chapter_id) ?? null;
              if (imgCols) out.images = imgMap.get(row.id) ?? [];
              if (imgInner && (!out.images || out.images.length === 0)) continue;
              hydrated.push(out);
            }
            rows = hydrated;
          }
          return { data: rows, error: null };
        }

        const orderSql = this.orderBy ? ` order by ${this.orderBy}` : "";
        const limitSql =
          typeof this.limitVal === "number" ? ` limit ${this.limitVal}` : "";
        const sql = `select ${this.columns} from public.${this.table}${applyWhere(this.wheres)}${orderSql}${limitSql}`;
        const res = await db.query(sql, this.params);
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

    then(resolve, reject) {
      return this._exec().then(resolve, reject);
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
      if (options.onRpc) options.onRpc(fnName, args);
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
    grant usage on schema auth, storage, public to anon, authenticated, service_role;
  `);

  const migDir = path.join(ROOT_DIR, "supabase", "migrations");
  for (const f of fs.readdirSync(migDir).filter((x) => x.endsWith(".sql")).sort()) {
    if (f.slice(0, 4) > maxMigrationPrefix) continue;
    await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
  }
  return db;
}

function makeUuid(prefixHex, n) {
  return `${prefixHex}-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

async function seedGalleryDataset(db, options = {}) {
  const withCloudinaryCols = options.withCloudinaryCols !== false;
  const totalApprovedPosts = options.totalApprovedPosts ?? 325;

  const chActive1 = makeUuid("10000000", 1);
  const chActive2 = makeUuid("10000000", 2);
  const chInactive = makeUuid("10000000", 3);
  const memberId = makeUuid("20000000", 1);
  const modId = makeUuid("20000000", 2);

  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data) values
      ($1, 'member@test.local', '{"display_name":"Tariq"}'),
      ($2, 'mod@test.local', '{"display_name":"Zaid"}')`,
    [memberId, modId]
  );
  await db.query(`update public.profiles set role = 'member', status = 'active' where id = $1`, [memberId]);
  await db.query(`update public.profiles set role = 'moderator', status = 'active' where id = $1`, [modId]);

  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id) values
      ($1, 'masjid-one', 'Masjid One', 'Srinagar', 'Dalgate', 'active', $3),
      ($2, 'masjid-two', 'Masjid Two', 'Baramulla', 'Sopore', 'active', $3),
      ($4, 'masjid-inactive', 'Masjid Inactive', 'Budgam', 'Chadoora', 'pending', $3)`,
    [chActive1, chActive2, modId, chInactive]
  );

  // Batch insert approved photo posts + post_images efficiently inside one transaction.
  // Include:
  //   - Posts 1..15 share IDENTICAL published_at timestamps across page 1/2 boundary (tests tie-breaker!)
  //   - Mix of categories ('fajr_gathering', 'youth_circle', 'community_iftar')
  //   - Dates spanning last 3 days (<=7d), 20 days (<=30d), 60 days (<=90d), and 120 days (>90d)
  //   - Mix of Cloudinary authenticated + legacy Supabase Storage images, plus multi-image posts
  await db.exec("begin;");

  const postRows = [];
  const imgRows = [];
  let expectedRenderableCount = 0;
  let expectedCloudinaryCount = 0;

  const baseMs = Date.now();
  const tiedIso = new Date(baseMs - 1 * 3600 * 1000).toISOString();

  for (let i = 1; i <= totalApprovedPosts; i += 1) {
    const postId = makeUuid("30000000", i);
    const chapterId = i % 3 === 0 ? chActive2 : chActive1;
    const category =
      i % 4 === 0
        ? "community_activity"
        : i % 5 === 0
        ? "educational_session"
        : "fajr_gathering";

    let publishedAt;
    if (i <= 15) {
      // Forces a tie across page 1 (1..12) and page 2 (13..15)
      publishedAt = tiedIso;
    } else if (i <= 100) {
      publishedAt = new Date(baseMs - i * 3600 * 1000).toISOString(); // within 7d
    } else if (i <= 200) {
      publishedAt = new Date(baseMs - (10 + (i - 100) * 0.15) * 86400 * 1000).toISOString(); // within 30d
    } else if (i <= 280) {
      publishedAt = new Date(baseMs - (40 + (i - 200) * 0.5) * 86400 * 1000).toISOString(); // within 90d
    } else {
      publishedAt = new Date(baseMs - (120 + (i - 280)) * 86400 * 1000).toISOString(); // older than 90d
    }

    postRows.push({
      id: postId,
      authorId: memberId,
      chapterId,
      content: `Approved photo post #${i}`,
      category,
      publishedAt,
    });

    const hash = String(i).padStart(64, "a");
    if (!withCloudinaryCols || i % 7 === 0) {
      imgRows.push({
        id: makeUuid("40000000", i * 2 - 1),
        postId,
        provider: "supabase",
        bucket: "community-media-public",
        storagePath: `mem/post_${i}_full.webp`,
        thumbPath: `mem/post_${i}_thumb.webp`,
        publicId: null,
        deliveryType: null,
        version: null,
        format: null,
        eager: null,
        displayOrder: 0,
        hash,
      });
      expectedRenderableCount += 1;
    } else {
      imgRows.push({
        id: makeUuid("40000000", i * 2 - 1),
        postId,
        provider: "cloudinary",
        bucket: "cloudinary",
        storagePath: `mem/post_${i}_0.webp`,
        thumbPath: `mem/post_${i}_0_t.webp`,
        publicId: `rijal-al-fajr/gallery/${postId}_img0`,
        deliveryType: "authenticated",
        version: 1700000000 + i,
        format: i % 2 === 0 ? "webp" : "jpeg",
        eager: "c_limit,q_auto:good,w_480",
        displayOrder: 0,
        hash,
      });
      expectedRenderableCount += 1;
      expectedCloudinaryCount += 1;
    }

    // Add a 2nd image on every 25th post (spanning mixed Cloudinary + legacy on same post!)
    if (withCloudinaryCols && i % 25 === 0) {
      imgRows.push({
        id: makeUuid("40000000", i * 2),
        postId,
        provider: "cloudinary",
        bucket: "cloudinary",
        storagePath: `mem/post_${i}_1.webp`,
        thumbPath: `mem/post_${i}_1_t.webp`,
        publicId: `rijal-al-fajr/gallery/${postId}_img1`,
        deliveryType: "authenticated",
        version: 1700005000 + i,
        format: "png",
        eager: "c_limit,q_auto:good,w_480",
        displayOrder: 1,
        hash: String(i).padStart(64, "b"),
      });
      expectedRenderableCount += 1;
      expectedCloudinaryCount += 1;
    }
  }

  for (const r of postRows) {
    await db.query(
      `insert into public.posts (id, author_id, chapter_id, content, activity_category, status, published_at)
       values ($1, $2, $3, $4, $5::public.post_category, 'approved', $6)`,
      [r.id, r.authorId, r.chapterId, r.content, r.category, r.publishedAt]
    );
  }

  for (const img of imgRows) {
    if (withCloudinaryCols) {
      await db.query(
        `insert into public.post_images (
          id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path,
          mime_type, file_size_bytes, width, height, sha256_hash, display_order,
          cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, cloudinary_format, cloudinary_eager_transform
        ) values (
          $1, $2, $3, $4, $5, $6, $7, 'image/webp', 12000, 1200, 800, $8, $9, $10, $11, $12, $13, $14
        )`,
        [
          img.id,
          img.postId,
          memberId,
          img.provider,
          img.bucket,
          img.storagePath,
          img.thumbPath,
          img.hash,
          img.displayOrder,
          img.publicId,
          img.deliveryType,
          img.version,
          img.format,
          img.eager,
        ]
      );
    } else {
      await db.query(
        `insert into public.post_images (
          id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path,
          mime_type, file_size_bytes, width, height, sha256_hash, display_order
        ) values (
          $1, $2, $3, 'community-media-public', $4, $5, 'image/webp', 12000, 1200, 800, $6, $7
        )`,
        [
          img.id,
          img.postId,
          memberId,
          img.storagePath,
          img.thumbPath,
          img.hash,
          img.displayOrder,
        ]
      );
    }
  }

  // Noise posts that must NEVER appear in gallery:
  // 1) Pending post with image, 2) Rejected post with image, 3) Approved post in archived chapter
  const pendingPost = makeUuid("50000000", 1);
  const rejectedPost = makeUuid("50000000", 2);
  const archivedPost = makeUuid("50000000", 3);
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, activity_category, status, published_at) values
      ($1, $4, $5, 'Pending leak check', 'fajr_gathering', 'pending', now()),
      ($2, $4, $5, 'Rejected leak check', 'fajr_gathering', 'rejected', now()),
      ($3, $4, $6, 'Archived chapter check', 'fajr_gathering', 'approved', now())`,
    [pendingPost, rejectedPost, archivedPost, memberId, chActive1, chInactive]
  );
  for (let j = 1; j <= 3; j += 1) {
    const pId = j === 1 ? pendingPost : j === 2 ? rejectedPost : archivedPost;
    await db.query(
      `insert into public.post_images (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
       values ($1, $2, $3, 'community-media-public', 'hidden/f.webp', 'hidden/t.webp', 'image/webp', 5000, $4, 0)`,
      [makeUuid("60000000", j), pId, memberId, String(j).padStart(64, "c")]
    );
  }

  if (withCloudinaryCols) {
    // Malformed Cloudinary public_id traversal row on an approved post -> must be excluded by SQL/app validation
    const badMetaPost = makeUuid("50000000", 4);
    await db.query(
      `insert into public.posts (id, author_id, chapter_id, content, activity_category, status, published_at)
       values ($1, $2, $3, 'Invalid cloudinary metadata post', 'fajr_gathering', 'approved', now())`,
      [badMetaPost, memberId, chActive1]
    );
    await db.query(
      `insert into public.post_images (
        id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path,
        mime_type, file_size_bytes, sha256_hash, display_order,
        cloudinary_public_id, cloudinary_delivery_type, cloudinary_version
      ) values (
        $1, $2, $3, 'cloudinary', 'cloudinary', 'bad/f.webp', 'bad/t.webp',
        'image/webp', 5000, $4, 0, 'rijal-al-fajr/gallery/../bad_traversal', 'authenticated', 1
      )`,
      [makeUuid("60000000", 4), badMetaPost, memberId, "d".repeat(64)]
    );
  }

  await db.exec("commit;");

  return {
    chapters: [
      { id: chActive1, slug: "masjid-one", name: "Masjid One", district: "Srinagar" },
      { id: chActive2, slug: "masjid-two", name: "Masjid Two", district: "Baramulla" },
    ],
    expectedRenderableCount,
    expectedCloudinaryCount,
  };
}

async function main() {
  const publicMod = loadTsModule("src/lib/data/public.ts");
  const cloudinaryUrlMod = loadTsModule("src/lib/media/cloudinary-url.ts");

  // -------------------------------------------------------------------------
  // A. Full 0001..0018 DB: >300 posts, page-only signing, no duplicates, filters, empty/final pages
  // -------------------------------------------------------------------------
  const db = await createBootstrappedDb("9999");

  // Confirm 0018 catalog metadata for get_public_gallery_page
  const fnMeta = await db.query(`
    select
      p.prosecdef,
      p.proconfig,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'get_public_gallery_page';
  `);
  assert.equal(fnMeta.rows.length, 1);
  assert.equal(fnMeta.rows[0].prosecdef, true);
  assert.deepEqual(fnMeta.rows[0].proconfig, ["search_path=pg_catalog, pg_temp"]);
  assert.equal(fnMeta.rows[0].anon_exec, true);
  assert.equal(fnMeta.rows[0].auth_exec, true);
  assert.equal(fnMeta.rows[0].service_exec, true);

  const seed = await seedGalleryDataset(db, { totalApprovedPosts: 325, withCloudinaryCols: true });
  const totalExpected = seed.expectedRenderableCount; // 325 + floor(325/25)=13 => 338 images
  assert.ok(totalExpected > 330, `Expected >330 gallery images, got ${totalExpected}`);

  const adapter = createPgliteSupabaseAdapter(db);
  const pageSize = 12;
  const totalPages = Math.ceil(totalExpected / pageSize);

  const makeCountingUrlDeps = () => {
    let signCalls = 0;
    const signedIds = [];
    return {
      getCalls: () => signCalls,
      getSignedIds: () => signedIds,
      deps: {
        isConfigured: () => true,
        buildCloudinaryUrls: (p) => {
          signCalls += 1;
          signedIds.push(p.publicId);
          return cloudinaryUrlMod.buildAuthenticatedGalleryUrls(p);
        },
      },
    };
  };

  // Walk ALL pages sequentially to prove:
  //  - No 300-post ceiling (pages 26..totalPages return older posts cleanly)
  //  - Zero duplicate/missing image IDs across pages (including tied timestamps on pages 1-2)
  //  - Signing calls strictly match current page's Cloudinary images ONLY
  //  - Descending chronological + post_id + ascending display_order ordering preserved
  const allSeenImageIds = new Set();
  const seenPostIds = new Set();
  let previousPublishedMs = Infinity;
  let cloudinaryPageCountVerified = false;
  let legacyPageVerified = false;

  for (let page = 1; page <= totalPages; page += 1) {
    const spy = makeCountingUrlDeps();
    const res = await publicMod.fetchPublicGalleryPhotosWithClient(
      adapter,
      {
        chapterSlug: "",
        category: "",
        dateRange: "",
        page,
        chapters: seed.chapters,
      },
      spy.deps
    );

    assert.equal(res.totalCount, totalExpected, `Page ${page} totalCount mismatch`);
    const isLast = page === totalPages;
    assert.equal(res.hasMore, !isLast, `Page ${page} hasMore mismatch`);
    const expectedOnThisPage = isLast
      ? totalExpected - (totalPages - 1) * pageSize
      : pageSize;
    assert.equal(
      res.photos.length,
      expectedOnThisPage,
      `Page ${page} expected ${expectedOnThisPage} photos, got ${res.photos.length}`
    );

    // Count Cloudinary vs Legacy photos specifically on THIS page
    const cloudinaryOnPage = res.photos.filter((ph) =>
      ph.fullUrl.includes("/image/authenticated/s--")
    );
    const legacyOnPage = res.photos.filter((ph) =>
      ph.fullUrl.includes("/storage/v1/object/public/community-media-public/")
    );
    assert.equal(
      cloudinaryOnPage.length + legacyOnPage.length,
      res.photos.length,
      "Every photo must be either signed Cloudinary or legacy Supabase public"
    );
    assert.equal(
      spy.getCalls(),
      cloudinaryOnPage.length,
      `Page ${page} signed ${spy.getCalls()} URLs instead of ${cloudinaryOnPage.length}`
    );
    assert.ok(spy.getCalls() <= pageSize, "Signing count must never exceed pageSize");

    if (cloudinaryOnPage.length > 0) {
      cloudinaryPageCountVerified = true;
      assert.ok(cloudinaryOnPage[0].thumbnailUrl.includes("c_limit,q_auto:good,w_480"));
      assert.ok(!cloudinaryOnPage[0].fullUrl.includes("w_480"));
    }
    if (legacyOnPage.length > 0) legacyPageVerified = true;

    for (const ph of res.photos) {
      assert.equal(allSeenImageIds.has(ph.id), false, `Duplicate image ${ph.id} on page ${page}`);
      allSeenImageIds.add(ph.id);
      seenPostIds.add(ph.postId);

      // Pending/rejected/archived/broken must never appear
      assert.ok(!ph.caption.includes("Pending leak"));
      assert.ok(!ph.caption.includes("Rejected leak"));
      assert.ok(!ph.caption.includes("Archived chapter"));
      assert.ok(!ph.caption.includes("Invalid cloudinary metadata"));

      const tsMs = new Date(ph.publishedAt).getTime();
      assert.ok(
        tsMs <= previousPublishedMs,
        `Non-monotonic timestamp on page ${page}: ${tsMs} > ${previousPublishedMs}`
      );
      previousPublishedMs = tsMs;
    }
  }

  assert.equal(allSeenImageIds.size, totalExpected, "All approved images across >300 posts must be reachable");
  assert.equal(seenPostIds.size, 325, "All 325 approved posts must be reachable beyond old 300-post limit");
  assert.ok(cloudinaryPageCountVerified && legacyPageVerified);

  // Page 27 (>300 offset!) explicitly check we received old post #300+ content
  const spyOld = makeCountingUrlDeps();
  const page27 = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapter,
    { chapterSlug: "", category: "", dateRange: "", page: 27, chapters: seed.chapters },
    spyOld.deps
  );
  assert.ok(
    page27.photos.some((ph) => /Approved photo post #3\d{2}/.test(ph.caption)),
    "Page 27 must serve posts older than the previous 300-post ceiling"
  );

  // Empty page beyond final page: 0 photos, accurate totalCount, hasMore = false, 0 signing calls
  const spyEmpty = makeCountingUrlDeps();
  const pastEnd = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapter,
    { chapterSlug: "", category: "", dateRange: "", page: totalPages + 5, chapters: seed.chapters },
    spyEmpty.deps
  );
  assert.equal(pastEnd.photos.length, 0);
  assert.equal(pastEnd.totalCount, totalExpected);
  assert.equal(pastEnd.hasMore, false);
  assert.equal(spyEmpty.getCalls(), 0, "Empty page must sign 0 Cloudinary URLs");

  // Huge/malformed page number safely clamped without SQL overflow
  const extremePage = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapter,
    { chapterSlug: "", category: "", dateRange: "", page: Number.POSITIVE_INFINITY, chapters: seed.chapters },
    makeCountingUrlDeps().deps
  );
  assert.equal(extremePage.photos.length, 12);

  // Filters check: chapter + category + dateRange
  const filteredRes = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapter,
    {
      chapterSlug: "masjid-two",
      category: "community_activity",
      dateRange: "30d",
      page: 1,
      chapters: seed.chapters,
    },
    makeCountingUrlDeps().deps
  );
  assert.ok(filteredRes.photos.length > 0);
  assert.ok(filteredRes.photos.every((p) => p.chapter?.slug === "masjid-two"));
  assert.ok(filteredRes.photos.every((p) => p.category === "community_activity"));
  const cutoff30d = Date.now() - 31 * 86400 * 1000;
  assert.ok(filteredRes.photos.every((p) => new Date(p.publishedAt).getTime() >= cutoff30d));

  // Unmatched chapter returns empty cleanly with 0 signing calls
  const spyNoMatch = makeCountingUrlDeps();
  const unmatchedRes = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapter,
    { chapterSlug: "non-existent", category: "", dateRange: "", page: 1, chapters: seed.chapters },
    spyNoMatch.deps
  );
  assert.equal(unmatchedRes.photos.length, 0);
  assert.equal(unmatchedRes.totalCount, 0);
  assert.equal(unmatchedRes.hasMore, false);
  assert.equal(spyNoMatch.getCalls(), 0);
  console.log("PASS: 0001..0018 full pagination (>300 posts, 0 duplicates, page-only signing, filters, empty/final)");

  // -------------------------------------------------------------------------
  // B. Pre-0018 (0001..0017 only) DB compatibility check (>300 posts without 0018 applied!)
  // -------------------------------------------------------------------------
  const dbPre18 = await createBootstrappedDb("0017");
  const seedPre18 = await seedGalleryDataset(dbPre18, { totalApprovedPosts: 315, withCloudinaryCols: true });
  const adapterPre18 = createPgliteSupabaseAdapter(dbPre18);
  const spyPre18 = makeCountingUrlDeps();
  const pre18Page27 = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapterPre18,
    { chapterSlug: "", category: "", dateRange: "", page: 27, chapters: seedPre18.chapters },
    spyPre18.deps
  );
  assert.ok(pre18Page27.photos.length > 0, "Pre-0018 DB must still paginate beyond 300 posts");
  assert.ok(spyPre18.getCalls() <= 12, "Pre-0018 DB must sign only current page URLs");
  console.log("PASS: Pre-0018 (0001..0017) gallery RPC compatibility verified >300 posts");

  // -------------------------------------------------------------------------
  // C. Pre-0013 (0001..0012 only) schema compatibility (0010 15-col RPC)
  // -------------------------------------------------------------------------
  const dbPre13 = await createBootstrappedDb("0012");
  const seedPre13 = await seedGalleryDataset(dbPre13, { totalApprovedPosts: 25, withCloudinaryCols: false });
  const adapterPre13 = createPgliteSupabaseAdapter(dbPre13);
  const spyPre13 = makeCountingUrlDeps();
  const pre13P2 = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapterPre13,
    { chapterSlug: "", category: "", dateRange: "", page: 2, chapters: seedPre13.chapters },
    spyPre13.deps
  );
  assert.equal(pre13P2.totalCount, 25);
  assert.equal(pre13P2.photos.length, 12);
  assert.equal(pre13P2.hasMore, true);
  assert.equal(spyPre13.getCalls(), 0);
  const pre13P3 = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapterPre13,
    { chapterSlug: "", category: "", dateRange: "", page: 3, chapters: seedPre13.chapters },
    spyPre13.deps
  );
  assert.equal(pre13P3.photos.length, 1);
  assert.equal(pre13P3.hasMore, false);
  console.log("PASS: Pre-0013 (0001..0012) multi-page legacy gallery compatibility verified");

  // -------------------------------------------------------------------------
  // D. RPC-unavailable batched fallback (>300 posts, page-only signing!)
  // -------------------------------------------------------------------------
  await db.exec(`drop function if exists public.get_public_gallery_page(text, text, timestamptz, integer, integer);`);
  const spyFallback = makeCountingUrlDeps();
  const fallbackP27 = await publicMod.fetchPublicGalleryPhotosWithClient(
    adapter,
    { chapterSlug: "", category: "", dateRange: "", page: 27, chapters: seed.chapters },
    spyFallback.deps
  );
  assert.equal(fallbackP27.totalCount, totalExpected);
  assert.equal(fallbackP27.photos.length, 12);
  assert.equal(fallbackP27.hasMore, true);
  assert.ok(spyFallback.getCalls() <= 12, `RPC fallback signed ${spyFallback.getCalls()} instead of <=12`);
  console.log("PASS: RPC-unavailable batched fallback verified >300 posts with page-only signing");

  console.log(
    JSON.stringify(
      {
        phase3hVerified: true,
        totalPostsTested: 325,
        totalPhotosPaginated: totalExpected,
        pagesWalkedWithoutDuplicates: totalPages,
        maxSigningCallsPerPage: pageSize,
        pre0018Compatible: true,
        pre0013Compatible: true,
        rpcFallbackUncappedVerified: true,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3H verification failed:", err);
  process.exit(1);
});
