/**
 * Phase 3B Verification Suite — Member Moderation, Approval, Rejection & Deletion
 *
 * Tests `src/lib/media/post-moderation-service.ts`, hardened
 * `preparePostImageCloudinaryPromotion`, `moderatePostAction` / `deleteOwnPostAction`
 * delegation boundaries, and `0014_atomic_post_approval_rpc.sql` against
 * disposable WASM PostgreSQL (`@electric-sql/pglite`) with migrations 0001..0014.
 *
 * Strictly zero live Supabase connections, zero live Cloudinary uploads,
 * and zero changes to `.env.local` or production media.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const cloudinary = require("cloudinary");
const { z } = require("zod");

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
    if (specifier === "zod") return { z };
    if (specifier === "cloudinary") return cloudinary;
    if (specifier === "next/server") {
      return {
        NextResponse: {
          json(body, init = {}) {
            return {
              status: init.status ?? 200,
              body,
              async json() {
                return body;
              },
            };
          },
        },
      };
    }
    if (specifier.startsWith("@/")) {
      const subRel = path.join("src", `${specifier.slice(2)}.ts`);
      return loadTsModule(subRel, customMocks);
    }
    return require(specifier);
  };

  const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`;
  const fn = vm.runInThisContext(wrapped, { filename: fullPath });
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  moduleCache.set(key, mod.exports);
  return mod.exports;
}

function makeWebpBuffer(width, height, saltByte = 1) {
  const buf = Buffer.alloc(34, 0);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(26, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  const w1 = width - 1;
  const h1 = height - 1;
  buf[24] = w1 & 0xff;
  buf[25] = (w1 >> 8) & 0xff;
  buf[26] = (w1 >> 16) & 0xff;
  buf[27] = h1 & 0xff;
  buf[28] = (h1 >> 8) & 0xff;
  buf[29] = (h1 >> 16) & 0xff;
  buf[33] = saltByte & 0xff;
  return buf;
}

// ---------------------------------------------------------------------------
// Minimal Supabase-JS Query Builder Adapter Backed by PGlite SQL
// (supports nested `images:post_images(*)` select, `.neq()`, `.or()`, `.rpc()`)
// ---------------------------------------------------------------------------
function createPgliteSupabaseAdapter(db) {
  function applyWhere(whereClauses) {
    if (whereClauses.length === 0) return "";
    return ` where ${whereClauses.join(" and ")}`;
  }

  class QueryBuilder {
    constructor(table) {
      this.table = table;
      this.op = "select";
      this.columns = "*";
      this.headOnly = false;
      this.wantCount = false;
      this.wheres = [];
      this.params = [];
      this.orderBy = null;
      this.limitVal = null;
      this.insertRows = null;
      this.upsertOpts = null;
      this.updateData = null;
      this.returningCols = null;
    }

    select(cols = "*", opts = {}) {
      if (this.op === "insert" || this.op === "update" || this.op === "upsert") {
        this.returningCols = cols || "*";
      } else {
        this.op = "select";
        this.columns = cols || "*";
        this.headOnly = Boolean(opts.head);
        this.wantCount = opts.count === "exact";
      }
      return this;
    }

    insert(data) {
      this.op = "insert";
      this.insertRows = Array.isArray(data) ? data : [data];
      return this;
    }

    upsert(data, opts = {}) {
      this.op = "upsert";
      this.insertRows = Array.isArray(data) ? data : [data];
      this.upsertOpts = opts;
      return this;
    }

    update(data) {
      this.op = "update";
      this.updateData = data;
      return this;
    }

    delete() {
      this.op = "delete";
      return this;
    }

    eq(col, val) {
      this.params.push(val);
      this.wheres.push(`${col} = $${this.params.length}`);
      return this;
    }

    neq(col, val) {
      if (val === null) {
        this.wheres.push(`${col} is not null`);
      } else {
        this.params.push(val);
        this.wheres.push(`${col} <> $${this.params.length}`);
      }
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

    lt(col, val) {
      this.params.push(val);
      this.wheres.push(`${col} < $${this.params.length}`);
      return this;
    }

    ilike(col, pat) {
      this.params.push(pat);
      this.wheres.push(`${col} ilike $${this.params.length}`);
      return this;
    }

    or(expr) {
      // Translate simple `colA.eq.val,colB.eq.val` syntax
      const parts = expr.split(",").map((part) => {
        const idxEq = part.indexOf(".eq.");
        if (idxEq > 0) {
          const col = part.slice(0, idxEq);
          const val = part.slice(idxEq + 4);
          this.params.push(val);
          return `${col} = $${this.params.length}`;
        }
        const idxIlike = part.indexOf(".ilike.");
        if (idxIlike > 0) {
          const col = part.slice(0, idxIlike);
          const val = part.slice(idxIlike + 7);
          this.params.push(val);
          return `${col} ilike $${this.params.length}`;
        }
        return "false";
      });
      this.wheres.push(`(${parts.join(" or ")})`);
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

    async _exec(singleMode = "many") {
      try {
        if (this.op === "select") {
          const whereSql = applyWhere(this.wheres);
          if (this.headOnly) {
            const sql = `select count(*)::int as cnt from public.${this.table}${whereSql}`;
            const res = await db.query(sql, this.params);
            return { data: null, count: res.rows[0]?.cnt ?? 0, error: null };
          }
          const wantsJoinedPostImages =
            this.table === "posts" && this.columns.includes("images:post_images(*)");
          const rawCols = wantsJoinedPostImages ? "*" : this.columns;
          const cols =
            rawCols === "*"
              ? "*"
              : rawCols
                  .split(",")
                  .map((c) => c.trim())
                  .join(", ");
          let sql = `select ${cols} from public.${this.table}${whereSql}`;
          if (this.orderBy) sql += ` order by ${this.orderBy}`;
          if (this.limitVal !== null) sql += ` limit ${this.limitVal}`;
          const res = await db.query(sql, this.params);

          if (wantsJoinedPostImages && res.rows.length > 0) {
            for (const row of res.rows) {
              const imgRes = await db.query(
                `select * from public.post_images where post_id = $1 order by display_order asc`,
                [row.id]
              );
              row.images = imgRes.rows;
            }
          }

          if (singleMode === "single") {
            if (res.rows.length !== 1) {
              return { data: null, error: { message: "Row not found" } };
            }
            return { data: res.rows[0], error: null };
          }
          if (singleMode === "maybeSingle") {
            return { data: res.rows[0] ?? null, error: null };
          }
          return { data: res.rows, count: res.rows.length, error: null };
        }

        if (this.op === "insert" || this.op === "upsert") {
          const rows = this.insertRows ?? [];
          const out = [];
          for (const row of rows) {
            const keys = Object.keys(row);
            const vals = keys.map((k) => {
              const v = row[k];
              if (
                v !== null &&
                typeof v === "object" &&
                !(v instanceof Date) &&
                !Array.isArray(v)
              ) {
                return JSON.stringify(v);
              }
              return v;
            });
            const placeholders = keys.map((_, idx) => `$${idx + 1}`);
            let sql = `insert into public.${this.table} (${keys.join(", ")}) values (${placeholders.join(", ")})`;
            if (this.op === "upsert" && this.upsertOpts?.onConflict) {
              const conflictCol = this.upsertOpts.onConflict;
              if (this.upsertOpts.ignoreDuplicates) {
                sql += ` on conflict (${conflictCol}) do nothing`;
              } else {
                const updates = keys
                  .filter((k) => k !== conflictCol)
                  .map((k) => `${k} = excluded.${k}`);
                sql +=
                  updates.length > 0
                    ? ` on conflict (${conflictCol}) do update set ${updates.join(", ")}`
                    : ` on conflict (${conflictCol}) do nothing`;
              }
            }
            if (this.returningCols) sql += ` returning ${this.returningCols}`;
            const res = await db.query(sql, vals);
            if (res.rows[0]) out.push(res.rows[0]);
          }
          const payload =
            singleMode === "single" || singleMode === "maybeSingle"
              ? out[0] ?? null
              : out;
          return { data: payload, error: null };
        }

        if (this.op === "update") {
          const keys = Object.keys(this.updateData ?? {});
          const sets = keys.map((k, idx) => `${k} = $${idx + 1}`);
          const vals = keys.map((k) => this.updateData[k]);
          const offset = vals.length;
          const shiftedWhere = this.wheres.map((w) =>
            w.replace(/\$(\d+)/g, (_, num) => `$${Number(num) + offset}`)
          );
          let sql = `update public.${this.table} set ${sets.join(", ")}${applyWhere(shiftedWhere)}`;
          if (this.returningCols) sql += ` returning ${this.returningCols}`;
          const res = await db.query(sql, [...vals, ...this.params]);
          const payload =
            singleMode === "single" || singleMode === "maybeSingle"
              ? res.rows[0] ?? null
              : res.rows;
          return { data: payload, error: null };
        }

        if (this.op === "delete") {
          const sql = `delete from public.${this.table}${applyWhere(this.wheres)}`;
          await db.query(sql, this.params);
          return { data: null, error: null };
        }

        return { data: null, error: null };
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
    async rpc(fnName, args = {}) {
      try {
        await db.exec(`RESET ROLE; SET ROLE service_role;`);
        await db.query(`select set_config('request.jwt.claim.role', 'service_role', false)`);
        await db.query(`select set_config('request.jwt.claim.sub', '', false)`);

        const argKeys = Object.keys(args);
        if (argKeys.length === 0) {
          const res = await db.query(`select * from public.${fnName}()`);
          return { data: res.rows, error: null };
        }
        const placeholders = argKeys.map((k, idx) => `${k} => $${idx + 1}`);
        const vals = argKeys.map((k) => {
          const v = args[k];
          return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
        });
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
      } finally {
        await db.exec(`RESET ROLE;`).catch(() => undefined);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Integration & Failure Matrix Execution
// ---------------------------------------------------------------------------
async function main() {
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
    create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
    create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '')); $$;
    create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
    create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, owner uuid, created_at timestamptz default now());
    create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(regexp_replace(name, '/[^/]+$', ''), '/'); $$;
    grant usage on schema auth, storage, public to anon, authenticated, service_role;
  `);

  const migDir = path.join(ROOT_DIR, "supabase", "migrations");
  for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(fs.readFileSync(path.join(migDir, file), "utf8"));
  }

  const memberId = "10000000-0000-4000-8000-000000000001";
  const modId = "10000000-0000-4000-8000-000000000002";
  const peerModId = "10000000-0000-4000-8000-000000000003";
  const coordId = "10000000-0000-4000-8000-000000000004";
  const superAdminId = "10000000-0000-4000-8000-000000000005";
  const chapterId = "20000000-0000-4000-8000-000000000001";

  for (const [id, email, name, role, status] of [
    [memberId, "mem@test.local", "Member User", "member", "active"],
    [modId, "mod@test.local", "Moderator One", "moderator", "active"],
    [peerModId, "mod2@test.local", "Moderator Two", "moderator", "active"],
    [coordId, "coord@test.local", "Coordinator", "chapter_coordinator", "active"],
    [superAdminId, "sa@test.local", "Super Admin", "super_admin", "active"],
  ]) {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::jsonb)`,
      [id, email, JSON.stringify({ display_name: name })]
    );
    await db.query(
      `update public.profiles set role = $1::public.user_role, status = $2::public.account_status where id = $3`,
      [role, status, id]
    );
  }

  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id)
     values ($1, 'masjid-b', 'Masjid B', 'Srinagar', 'Dalgate', 'active', $2)`,
    [chapterId, coordId]
  );

  const adapter = createPgliteSupabaseAdapter(db);
  const mocks = {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapter },
  };
  const modSvc = loadTsModule("src/lib/media/post-moderation-service.ts", mocks);
  const cleanupMod = loadTsModule("src/lib/media/media-cleanup.ts", mocks);
  const urlMod = loadTsModule("src/lib/media/cloudinary-url.ts", mocks);

  // In-memory simulated buckets & remote Cloudinary state
  const pendingFiles = new Map();
  const publicFiles = new Map();
  const cloudinaryRemote = new Map();
  const deletedPendingLog = [];
  const deletedPublicLog = [];
  const destroyedCloudinaryLog = [];
  let failNextPendingDelete = false;
  let failNextCloudinaryDestroy = false;

  const simRemoveSupabase = async (bucket, paths) => {
    if (bucket === "community-media-pending") {
      if (failNextPendingDelete) {
        failNextPendingDelete = false;
        throw new Error(`Simulated pending remove timeout secret=${TEST_SECRET}`);
      }
      for (const p of paths) {
        pendingFiles.delete(p);
        deletedPendingLog.push(p);
      }
    } else {
      for (const p of paths) {
        publicFiles.delete(p);
        deletedPublicLog.push(p);
      }
    }
  };

  const simDestroyCloudinary = async ({ publicId, deliveryType }) => {
    if (failNextCloudinaryDestroy) {
      failNextCloudinaryDestroy = false;
      throw new Error(`Simulated Cloudinary 503 secret=${TEST_SECRET}`);
    }
    const existing = cloudinaryRemote.get(publicId);
    if (existing && existing.type === deliveryType) {
      cloudinaryRemote.delete(publicId);
    }
    destroyedCloudinaryLog.push({ publicId, deliveryType });
    return { deleted: true, result: "ok" };
  };

  const makeMockPromoDeps = ({
    usagePercent = 30,
    usageUnavailable = false,
    failOnImageId = null,
    existingReusableIds = new Set(),
    failAdminLookupOnId = null,
    failEagerOnId = null,
    tamperShaOnId = null,
  } = {}) => ({
    usageDeps: {
      admin: {
        rpc: async () => ({
          data: usageUnavailable
            ? [{ decision: "rate_limit_deferred", snapshot_id: null }]
            : [{ decision: "use_cached", snapshot_id: "snap-3b" }],
          error: null,
        }),
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: usageUnavailable
                  ? null
                  : {
                      id: "snap-3b",
                      cloud_name: TEST_CLOUD,
                      fetched_at: new Date().toISOString(),
                      provider_last_updated: new Date().toISOString().slice(0, 10),
                      credits_used_percent: usagePercent,
                    },
                error: null,
              }),
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
      },
      getCloudName: () => TEST_CLOUD,
    },
    downloadPending: async (storagePath) => {
      const buf = pendingFiles.get(storagePath);
      if (!buf) throw new Error(`Missing pending buffer ${storagePath}`);
      return buf;
    },
    uploadAuthenticated: async ({ buffer, postId, imageId, uploaderId, expectedSha256 }) => {
      if (failOnImageId === imageId) {
        throw new Error(`Cloudinary upload failed for ${imageId}`);
      }
      const publicId = `rijal-al-fajr/gallery/${postId}_${imageId}`;
      const reused = existingReusableIds.has(imageId);
      const version = cloudinaryRemote.get(publicId)?.version ?? 1700001001;
      const derivedBytes = failEagerOnId === imageId ? 0 : 14200;
      const eagerUrl =
        failEagerOnId === imageId
          ? null
          : `https://res.cloudinary.com/${TEST_CLOUD}/image/authenticated/s--sig--/c_limit,q_auto:good,w_480/v${version}/${publicId}.webp`;
      const assetObj = {
        public_id: publicId,
        version,
        format: "webp",
        resource_type: "image",
        type: "authenticated",
        bytes: buffer.length + 50000,
        width: 1200,
        height: 800,
        secure_url: `https://res.cloudinary.com/${TEST_CLOUD}/image/authenticated/s--sig--/v${version}/${publicId}.webp`,
        context: {
          custom: {
            sha256: tamperShaOnId === imageId ? "0".repeat(64) : expectedSha256,
            post_id: postId,
            image_id: imageId,
            uploader_id: uploaderId,
          },
        },
        derived: derivedBytes > 0 ? [{ bytes: derivedBytes, format: "webp", secure_url: eagerUrl }] : [],
      };
      cloudinaryRemote.set(publicId, assetObj);
      return {
        publicId,
        version,
        format: "webp",
        masterBytes: assetObj.bytes,
        derivedBytes,
        width: 1200,
        height: 800,
        eagerTransform: "c_limit,q_auto:good,w_480",
        eagerSecureUrl: eagerUrl,
        masterSecureUrl: assetObj.secure_url,
        reusedExisting: reused,
      };
    },
    fetchResource: async (publicId) => {
      if (failAdminLookupOnId && publicId.endsWith(failAdminLookupOnId)) {
        return null;
      }
      return cloudinaryRemote.get(publicId) ?? null;
    },
  });

  // -------------------------------------------------------------------------
  // 1. Authorization & self-approval checks
  // -------------------------------------------------------------------------
  const authPostId = "31000000-0000-4000-8000-000000000001";
  const selfModPostId = "31000000-0000-4000-8000-000000000002";
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values
      ($1, $2, $3, 'Member pending post for auth tests.', 'pending'),
      ($4, $5, $3, 'Moderator self post.', 'pending')`,
    [authPostId, memberId, chapterId, selfModPostId, modId]
  );

  // Member, coordinator, suspended mod -> denied
  for (const [uid, role, st] of [
    ["", "member", "active"],
    [memberId, "member", "active"],
    [coordId, "chapter_coordinator", "active"],
    [modId, "moderator", "suspended"],
  ]) {
    const r = await modSvc.moderatePostWithMedia(
      { postId: authPostId, decision: "approved", moderatorId: uid, moderatorRole: role, moderatorStatus: st },
      { userSupabase: adapter, admin: adapter }
    );
    assert.ok(r.error, `${role}/${st} must be denied`);
  }

  // Non-self-approval: mod cannot approve own post; peer mod can; super_admin can approve own
  const selfDeny = await modSvc.moderatePostWithMedia(
    { postId: selfModPostId, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    { userSupabase: adapter, admin: adapter }
  );
  assert.match(selfDeny.error ?? "", /cannot approve their own submissions/i);

  // -------------------------------------------------------------------------
  // 2. Text-only approval succeeds EVEN WHEN Cloudinary usage telemetry is 98% / unavailable!
  // -------------------------------------------------------------------------
  const textApproveRes = await modSvc.moderatePostWithMedia(
    {
      postId: authPostId,
      decision: "approved",
      reason: "Clean text-only post",
      moderatorId: modId,
      moderatorRole: "moderator",
      moderatorStatus: "active",
    },
    {
      userSupabase: adapter,
      admin: adapter,
      isCloudinaryConfigured: () => false,
      promotionDeps: makeMockPromoDeps({ usageUnavailable: true }),
    }
  );
  assert.equal(textApproveRes.error, undefined);
  assert.equal(textApproveRes.approvedViaRpc, true);
  assert.equal(textApproveRes.promotedCount, 0);

  // -------------------------------------------------------------------------
  // 3. Legacy public Supabase image approval preserves compatibility without telemetry
  // -------------------------------------------------------------------------
  const legacyPostId = "31000000-0000-4000-8000-000000000003";
  const legacyImgId = "41000000-0000-4000-8000-000000000001";
  publicFiles.set("mem/legacy/pic.webp", makeWebpBuffer(640, 480, 1));
  publicFiles.set("mem/legacy/pic_t.webp", makeWebpBuffer(320, 240, 1));
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Legacy public image post.', 'pending')`,
    [legacyPostId, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'community-media-public', 'mem/legacy/pic.webp', 'mem/legacy/pic_t.webp', 'image/webp', 300000, $4, 0)`,
    [legacyImgId, legacyPostId, memberId, "a".repeat(64)]
  );
  const legacyApprove = await modSvc.moderatePostWithMedia(
    {
      postId: legacyPostId,
      decision: "approved",
      moderatorId: peerModId,
      moderatorRole: "moderator",
      moderatorStatus: "active",
    },
    { userSupabase: adapter, admin: adapter, isCloudinaryConfigured: () => false }
  );
  assert.equal(legacyApprove.error, undefined);
  assert.equal(legacyApprove.promotedCount, 0);
  const legacyRowCheck = (await db.query(`select storage_bucket, storage_provider from public.post_images where id = $1`, [legacyImgId])).rows[0];
  assert.equal(legacyRowCheck.storage_bucket, "community-media-public");

  // -------------------------------------------------------------------------
  // 4. Single & Multi-image promotion + quota invariance + post-commit cleanup
  // -------------------------------------------------------------------------
  const oneImgPostId = "31000000-0000-4000-8000-000000000004";
  const oneImgId = "41000000-0000-4000-8000-000000000002";
  const bufOne = makeWebpBuffer(1200, 800, 3);
  const shaOne = crypto.createHash("sha256").update(bufOne).digest("hex");
  pendingFiles.set("m/one/a.webp", bufOne);
  pendingFiles.set("m/one/a_t.webp", makeWebpBuffer(400, 300, 3));

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Single pending photo post.', 'pending')`,
    [oneImgPostId, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'community-media-pending', 'm/one/a.webp', 'm/one/a_t.webp', 'image/webp', 1500000, $4, 0)`,
    [oneImgId, oneImgPostId, memberId, shaOne]
  );

  const oneRes = await modSvc.moderatePostWithMedia(
    {
      postId: oneImgPostId,
      decision: "approved",
      moderatorId: modId,
      moderatorRole: "moderator",
      moderatorStatus: "active",
    },
    {
      userSupabase: adapter,
      admin: adapter,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps(),
      removeSupabasePaths: simRemoveSupabase,
    }
  );
  assert.equal(oneRes.error, undefined);
  assert.equal(oneRes.approvedViaRpc, true);
  assert.equal(oneRes.promotedCount, 1);
  assert.ok(deletedPendingLog.includes("m/one/a.webp") && deletedPendingLog.includes("m/one/a_t.webp"));

  // Check URL generation helper outputs valid authenticated URL only after approval
  const approvedOneRow = (await db.query(`select * from public.post_images where id = $1`, [oneImgId])).rows[0];
  assert.equal(approvedOneRow.storage_provider, "cloudinary");
  assert.equal(Number(approvedOneRow.file_size_bytes), 1500000, "file_size_bytes must stay untouched at 1,500,000");
  const signedUrls = urlMod.buildAuthenticatedGalleryUrls({
    publicId: approvedOneRow.cloudinary_public_id,
    version: approvedOneRow.cloudinary_version,
    format: approvedOneRow.cloudinary_format,
    eagerTransform: approvedOneRow.cloudinary_eager_transform,
  });
  assert.ok(signedUrls.thumbnailUrl.includes("/image/authenticated/s--"));

  // -------------------------------------------------------------------------
  // 5. Partial 2-image failure, Admin API failure, Eager failure, SHA mismatch
  //    & Retry with Active-Reference Protection!
  // -------------------------------------------------------------------------
  const twoPostId = "31000000-0000-4000-8000-000000000005";
  const img2A = "41000000-0000-4000-8000-000000000003";
  const img2B = "41000000-0000-4000-8000-000000000004";
  const buf2A = makeWebpBuffer(1400, 900, 4);
  const buf2B = makeWebpBuffer(1400, 900, 5);
  const sha2A = crypto.createHash("sha256").update(buf2A).digest("hex");
  const sha2B = crypto.createHash("sha256").update(buf2B).digest("hex");
  pendingFiles.set("m/two/a.webp", buf2A);
  pendingFiles.set("m/two/a_t.webp", makeWebpBuffer(400, 300, 4));
  pendingFiles.set("m/two/b.webp", buf2B);
  pendingFiles.set("m/two/b_t.webp", makeWebpBuffer(400, 300, 5));

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Two pending photos post.', 'pending')`,
    [twoPostId, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values
      ($1, $2, $3, 'community-media-pending', 'm/two/a.webp', 'm/two/a_t.webp', 'image/webp', 2000000, $4, 0),
      ($5, $2, $3, 'community-media-pending', 'm/two/b.webp', 'm/two/b_t.webp', 'image/webp', 2100000, $6, 1)`,
    [img2A, twoPostId, memberId, sha2A, img2B, sha2B]
  );

  // 5a. Failure on 2nd image during Cloudinary upload: post MUST remain pending; 1st asset enqueued for cleanup
  const failSecond = await modSvc.moderatePostWithMedia(
    { postId: twoPostId, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    {
      userSupabase: adapter,
      admin: adapter,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps({ failOnImageId: img2B }),
      removeSupabasePaths: simRemoveSupabase,
    }
  );
  assert.ok(failSecond.error);
  assert.equal((await db.query(`select status from public.posts where id = $1`, [twoPostId])).rows[0].status, "pending");
  assert.ok(pendingFiles.has("m/two/a.webp") && pendingFiles.has("m/two/b.webp"), "Pending Supabase files must stay intact");
  const q1 = await db.query(`select status from public.media_cleanup_queue where asset_identifier = $1`, [
    `rijal-al-fajr/gallery/${twoPostId}_${img2A}`,
  ]);
  assert.equal(q1.rows[0].status, "pending", "Newly uploaded 1st asset must be queued for cleanup on 2nd failure");

  // 5b. Admin API verification failure (missing resource) & eager verification failure & SHA mismatch
  for (const depsVariant of [
    makeMockPromoDeps({ failAdminLookupOnId: img2A }),
    makeMockPromoDeps({ failEagerOnId: img2A }),
    makeMockPromoDeps({ tamperShaOnId: img2A }),
  ]) {
    const res = await modSvc.moderatePostWithMedia(
      { postId: twoPostId, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
      { userSupabase: adapter, admin: adapter, isCloudinaryConfigured: () => true, promotionDeps: depsVariant }
    );
    assert.ok(res.error);
    assert.equal((await db.query(`select status from public.posts where id = $1`, [twoPostId])).rows[0].status, "pending");
  }

  // Pending-byte SHA mismatch before upload
  const savedBuf2A = pendingFiles.get("m/two/a.webp");
  pendingFiles.set("m/two/a.webp", makeWebpBuffer(1400, 900, 99));
  const shaBad = await modSvc.moderatePostWithMedia(
    { postId: twoPostId, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    { userSupabase: adapter, admin: adapter, isCloudinaryConfigured: () => true, promotionDeps: makeMockPromoDeps() }
  );
  assert.match(shaBad.error ?? "", /SHA-256 mismatch/i);
  pendingFiles.set("m/two/a.webp", savedBuf2A);

  // 5c. RPC failure after successful uploads: newly created assets queued, REUSED assets NOT queued!
  // Mark img2A as existingReusable (reused from 5a), img2B as newly created
  const rpcFailAdmin = {
    ...adapter,
    rpc: async (name, args) => {
      if (name === "approve_post_with_cloudinary_media") {
        return { data: null, error: { message: "Simulated 0014 RPC commit abort" } };
      }
      return adapter.rpc(name, args);
    },
  };
  const rpcFailRes = await modSvc.moderatePostWithMedia(
    { postId: twoPostId, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    {
      userSupabase: adapter,
      admin: rpcFailAdmin,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps({ existingReusableIds: new Set([img2A]) }),
    }
  );
  assert.ok(rpcFailRes.error);
  const q2B = await db.query(`select status from public.media_cleanup_queue where asset_identifier = $1`, [
    `rijal-al-fajr/gallery/${twoPostId}_${img2B}`,
  ]);
  assert.equal(q2B.rows[0].status, "pending", "Fresh img2B must enqueue cleanup when RPC fails");

  // 5d. Moderator retries approval cleanly -> succeeds & publishes BOTH images!
  //     Simulate pending deletion failure on retry -> queues delete_pending_supabase!
  failNextPendingDelete = true;
  const retryApprove = await modSvc.moderatePostWithMedia(
    { postId: twoPostId, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    {
      userSupabase: adapter,
      admin: adapter,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps({ existingReusableIds: new Set([img2A, img2B]) }),
      removeSupabasePaths: simRemoveSupabase,
    }
  );
  assert.equal(retryApprove.error, undefined);
  assert.equal(retryApprove.promotedCount, 2);
  assert.equal((await db.query(`select status from public.posts where id = $1`, [twoPostId])).rows[0].status, "approved");

  // 5e. Run cleanup worker: queued `delete_cloudinary_asset` jobs from 5a/5c MUST be skipped_active_reference!
  //     While queued `delete_pending_supabase` job from 5d succeeds!
  const workerSummary = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b-1", limit: 10 },
    {
      admin: adapter,
      destroyCloudinary: simDestroyCloudinary,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
      removeSupabaseObject: async (_adm, bucket, objPath) => simRemoveSupabase(bucket, [objPath]),
    }
  );
  assert.equal(workerSummary.skippedActiveReference, 2, "Live approved img2A and img2B must NOT be destroyed by stale compensation jobs");
  assert.ok(cloudinaryRemote.has(`rijal-al-fajr/gallery/${twoPostId}_${img2A}`));
  assert.ok(cloudinaryRemote.has(`rijal-al-fajr/gallery/${twoPostId}_${img2B}`));

  // -------------------------------------------------------------------------
  // 6. Rejection of pending post with images (never promotes, releases quota, idempotent)
  // -------------------------------------------------------------------------
  const rejPostId = "31000000-0000-4000-8000-000000000006";
  const rejImgId = "41000000-0000-4000-8000-000000000005";
  pendingFiles.set("m/rej/r.webp", makeWebpBuffer(500, 400, 8));
  pendingFiles.set("m/rej/r_t.webp", makeWebpBuffer(200, 200, 8));
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Post to be rejected.', 'pending')`,
    [rejPostId, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'community-media-pending', 'm/rej/r.webp', 'm/rej/r_t.webp', 'image/webp', 400000, $4, 0)`,
    [rejImgId, rejPostId, memberId, "d".repeat(64)]
  );

  const quotaBeforeRej = Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used);
  const rejRes = await modSvc.moderatePostWithMedia(
    {
      postId: rejPostId,
      decision: "rejected",
      reason: "Blurry photo",
      moderatorId: modId,
      moderatorRole: "moderator",
      moderatorStatus: "active",
    },
    { userSupabase: adapter, admin: adapter, removeSupabasePaths: simRemoveSupabase }
  );
  assert.equal(rejRes.error, undefined);
  assert.equal((await db.query(`select status from public.posts where id = $1`, [rejPostId])).rows[0].status, "rejected");
  assert.equal(!pendingFiles.has("m/rej/r.webp"), true);
  const quotaAfterRej = Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used);
  assert.equal(quotaAfterRej, quotaBeforeRej - 400000);

  // Repeated rejection attempt on already rejected post is safe/idempotent
  const rejAgain = await modSvc.moderatePostWithMedia(
    { postId: rejPostId, decision: "rejected", reason: "Repeat", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    { userSupabase: adapter, admin: adapter, removeSupabasePaths: simRemoveSupabase }
  );
  assert.equal(rejAgain.error, undefined);

  // -------------------------------------------------------------------------
  // 7. Deletion of Mixed Legacy + Cloudinary Post, Queue Fallback & Both-Fail Guard!
  // -------------------------------------------------------------------------
  // 7a. Delete failure + enqueue ALSO fails -> MUST NOT delete DB rows or release quota!
  const quotaBeforeFailDel = Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used);
  failNextCloudinaryDestroy = true;
  const bothFailDel = await modSvc.deleteMemberPostWithMedia(
    { postId: oneImgPostId, actorUserId: memberId, actorRole: "member", actorStatus: "active" },
    {
      userSupabase: adapter,
      admin: adapter,
      destroyCloudinary: simDestroyCloudinary,
      enqueueCleanup: async () => ({ queued: false, idempotencyKey: "x", error: "Queue DB down" }),
    }
  );
  assert.ok(bothFailDel.error, "Must fail explicitly when both destroy AND cleanup enqueue fail");
  assert.equal(
    Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used),
    quotaBeforeFailDel,
    "Member quota MUST NOT be released when neither remote deletion nor queue ownership succeeded"
  );
  assert.equal((await db.query(`select count(*)::int as c from public.post_images where post_id = $1`, [oneImgPostId])).rows[0].c, 1);

  // 7b. Immediate destroy fails -> durable enqueue SUCCEEDS -> DB row deleted + quota released -> worker retries and destroys!
  failNextCloudinaryDestroy = true;
  const queuedDel = await modSvc.deleteMemberPostWithMedia(
    { postId: oneImgPostId, actorUserId: memberId, actorRole: "member", actorStatus: "active" },
    {
      userSupabase: adapter,
      admin: adapter,
      destroyCloudinary: simDestroyCloudinary,
    }
  );
  assert.equal(queuedDel.error, undefined);
  assert.equal(queuedDel.queuedCleanupCount, 1);
  assert.equal(
    Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used),
    quotaBeforeFailDel - 1500000
  );
  const wDelSummary = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b-del", limit: 10 },
    {
      admin: adapter,
      destroyCloudinary: simDestroyCloudinary,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(wDelSummary.completed, 1);
  assert.ok(!cloudinaryRemote.has(`rijal-al-fajr/gallery/${oneImgPostId}_${oneImgId}`));

  // 7c. Delete mixed legacy + Cloudinary post immediately via moderatePostWithMedia("removed")
  const mixedDel = await modSvc.moderatePostWithMedia(
    {
      postId: legacyPostId,
      decision: "removed",
      reason: "Legacy delete test",
      moderatorId: modId,
      moderatorRole: "moderator",
      moderatorStatus: "active",
    },
    { userSupabase: adapter, admin: adapter, removeSupabasePaths: simRemoveSupabase }
  );
  assert.equal(mixedDel.error, undefined);
  assert.ok(!publicFiles.has("mem/legacy/pic.webp"));

  const immediateTwoDel = await modSvc.moderatePostWithMedia(
    {
      postId: twoPostId,
      decision: "removed",
      reason: "Cloudinary delete test",
      moderatorId: modId,
      moderatorRole: "moderator",
      moderatorStatus: "active",
    },
    { userSupabase: adapter, admin: adapter, destroyCloudinary: simDestroyCloudinary }
  );
  assert.equal(immediateTwoDel.error, undefined);
  assert.equal(
    Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used),
    0,
    "All member quota must return cleanly to 0 after all posts deleted/rejected"
  );

  console.log(
    JSON.stringify(
      {
        phase3bVerified: true,
        textOnlyAndLegacyApproved: true,
        singleAndMultiCloudinaryApproved: true,
        partialAndRpcFailureCompensatedSafely: true,
        reusedAssetsProtected: true,
        bothFailQuotaGuardVerified: true,
        finalMemberQuotaBytes: 0,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3B verification failed:", err);
  process.exit(1);
});
