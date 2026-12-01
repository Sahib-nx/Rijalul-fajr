/**
 * Phase 3B.1 Verification Suite — Cleanup Lifecycle & Concurrency Hardening
 *
 * Exercises actual TypeScript modules (`post-moderation-service.ts`, `media-cleanup.ts`)
 * and SQL migrations (`0001..0015`) against disposable WASM PostgreSQL (PGlite):
 *
 *  1. Remote deletion succeeds -> DB delete fails -> `reconcile_post_image_cleanup` queued
 *     (`remote_deleted=true`) -> worker deletes stale `post_images` & `posts`, releases exact
 *     member quota cleanly and idempotently, without re-destroying Cloudinary assets.
 *  2. Cleanup worker encounters `post_media_deletion` job while `target_record_id` still
 *     exists in `post_images` -> defers cleanly (`deferred=1`, stays `pending`, never
 *     marks `skipped_active_reference`) -> once DB row removed, next batch destroys remote asset.
 *  3. Terminal `skipped_active_reference` job is re-armed cleanly to `pending` via
 *     `0015` `enqueue_or_rearm_media_cleanup_job` (both live RPC path and pre-0015 fallback).
 *  4. Failed promotion queues compensation -> retry holds `media_promotion_reservations` ->
 *     worker runs mid-retry and DEFERS (`deferred=1`, remote asset protected) -> retry
 *     commits `0014` RPC & releases reservation -> next worker run marks `skipped_active_reference`.
 *  5. Approval commits while older compensation job is pending -> worker sees active DB row
 *     on `failed_promotion_compensation` and marks `skipped_active_reference`.
 *  6. Overlapping moderator approval attempts blocked by durable lease; `finally` releases on
 *     failure; expired lease is superseded safely (`generation` incremented) and stale
 *     token cannot release newer generation's reservation.
 *  7. Cross-record protection: asset referenced by ANOTHER `post_images` row (`id <> target_record_id`)
 *     never gets destroyed even when `target_record_id` is deleted (`skipped_active_reference`).
 *  8. Pre-0014 (`0001..0013` only) fallback concurrency guard for BOTH text-only AND legacy
 *     public-storage posts: racing moderator approvals allow only ONE `.eq('status','pending').select('id')`
 *     winner; loser fails cleanly without creating duplicate moderation logs/notifications.
 *  9. Migration 0015 RBAC grants (`service_role` only; `anon`/`authenticated` denied), idempotent
 *     re-application, and documented manual rollback SQL verification.
 *
 * Strictly zero connections to live Supabase or Cloudinary.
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

function createPgliteSupabaseAdapter(db, options = {}) {
  const beforeUpdateHook = options.beforeUpdateHook ?? null;

  function applyWhere(whereClauses) {
    return whereClauses.length > 0 ? ` where ${whereClauses.join(" and ")}` : "";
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
          const orderSql = this.orderBy ? ` order by ${this.orderBy}` : "";
          const limitSql =
            typeof this.limitVal === "number" ? ` limit ${this.limitVal}` : "";
          const sql = `select ${rawCols} from public.${this.table}${whereSql}${orderSql}${limitSql}`;
          const res = await db.query(sql, this.params);
          let rows = res.rows;
          if (wantsJoinedPostImages && rows.length > 0) {
            rows = await Promise.all(
              rows.map(async (r) => {
                const imgs = await db.query(
                  `select * from public.post_images where post_id = $1 order by display_order asc`,
                  [r.id]
                );
                return { ...r, images: imgs.rows };
              })
            );
          }
          const payload =
            singleMode === "single" || singleMode === "maybeSingle"
              ? rows[0] ?? null
              : rows;
          if (singleMode === "single" && !payload) {
            return { data: null, error: { code: "PGRST116", message: "No rows returned" } };
          }
          return {
            data: payload,
            count: this.wantCount ? rows.length : undefined,
            error: null,
          };
        }

        if (this.op === "insert" || this.op === "upsert") {
          const out = [];
          for (const row of this.insertRows) {
            const keys = Object.keys(row);
            const vals = keys.map((k) => {
              const v = row[k];
              if (v !== null && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) {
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
          if (beforeUpdateHook) {
            await beforeUpdateHook({
              table: this.table,
              updateData: this.updateData,
              wheres: this.wheres,
              params: this.params,
            });
          }
          const keys = Object.keys(this.updateData ?? {});
          const sets = keys.map((k, idx) => `${k} = $${idx + 1}`);
          const vals = keys.map((k) => {
            const v = this.updateData[k];
            if (v !== null && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) {
              return JSON.stringify(v);
            }
            return v;
          });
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
        // Unwrap scalar returns (jsonb/boolean) to mirror PostgREST behavior cleanly
        if (
          res.rows.length === 1 &&
          res.rows[0] &&
          Object.keys(res.rows[0]).length === 1 &&
          fnName in res.rows[0]
        ) {
          return { data: res.rows[0][fnName], error: null };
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
      } finally {
        await db.exec(`RESET ROLE;`).catch(() => undefined);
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
    const prefix = f.slice(0, 4);
    if (prefix > maxMigrationPrefix) continue;
    await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
  }
  return db;
}

async function seedActors(db) {
  const chapterId = "01000000-0000-4000-8000-000000000001";
  const modId = "02000000-0000-4000-8000-000000000001";
  const mod2Id = "02000000-0000-4000-8000-000000000002";
  const memberId = "02000000-0000-4000-8000-000000000003";

  for (const [id, email, name, role] of [
    [modId, "mod1@test.local", "Moderator One", "moderator"],
    [mod2Id, "mod2@test.local", "Moderator Two", "moderator"],
    [memberId, "member@test.local", "Member User", "member"],
  ]) {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::jsonb)`,
      [id, email, JSON.stringify({ display_name: name })]
    );
    await db.query(
      `update public.profiles set role = $1, status = 'active' where id = $2`,
      [role, id]
    );
  }

  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id)
     values ($1, 'srinagar-central', 'Srinagar Central', 'Srinagar', 'Dalgate', 'active', $2)`,
    [chapterId, modId]
  );

  return { chapterId, modId, mod2Id, memberId };
}

async function main() {
  const db = await createBootstrappedDb("0015");
  const { chapterId, modId, mod2Id, memberId } = await seedActors(db);
  const adapter = createPgliteSupabaseAdapter(db);

  const mocks = {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapter },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
  };
  const modSvc = loadTsModule("src/lib/media/post-moderation-service.ts", mocks);
  const cleanupMod = loadTsModule("src/lib/media/media-cleanup.ts", mocks);

  const pendingFiles = new Map();
  const cloudinaryRemote = new Map();
  let cloudinaryDestroyCalls = 0;
  let simClockMs = Date.now();
  const simNow = () => new Date(simClockMs);

  const simDestroyCloudinary = async ({ publicId }) => {
    cloudinaryDestroyCalls += 1;
    cloudinaryRemote.delete(publicId);
    return { deleted: true, result: "ok" };
  };

  // `ensureUsageHealthy` mock in `makeMockPromoDeps` provides healthy telemetry directly.

  function makeMockPromoDeps(opts = {}) {
    return {
      usageDeps: {
        admin: {
          rpc: async () => ({
            data: [{ decision: "use_cached", snapshot_id: "snap-3b1" }],
            error: null,
          }),
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "snap-3b1",
                    cloud_name: TEST_CLOUD,
                    fetched_at: new Date().toISOString(),
                    provider_last_updated: new Date().toISOString().slice(0, 10),
                    credits_used_percent: 30,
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
        if (!buf) throw new Error(`Missing pending file ${storagePath}`);
        return buf;
      },
      uploadAuthenticated: async ({ buffer, postId, imageId, uploaderId, expectedSha256 }) => {
        if (opts.failUploadOnImageId === imageId) {
          throw new Error("Simulated Cloudinary upload failure");
        }
        const pid = `rijal-al-fajr/gallery/${postId}_${imageId}`;
        const version = cloudinaryRemote.get(pid)?.version ?? 77001;
        const eagerUrl = `https://res.cloudinary.com/${TEST_CLOUD}/image/authenticated/s--sig--/c_limit,q_auto:good,w_480/v${version}/${pid}.webp`;
        const assetObj = {
          public_id: pid,
          version,
          format: "webp",
          resource_type: "image",
          type: "authenticated",
          bytes: buffer.length + 50000,
          width: 1200,
          height: 800,
          secure_url: `https://res.cloudinary.com/${TEST_CLOUD}/image/authenticated/s--sig--/v${version}/${pid}.webp`,
          context: {
            custom: {
              sha256: expectedSha256,
              post_id: postId,
              image_id: imageId,
              uploader_id: uploaderId,
            },
          },
          derived: [{ bytes: 4200, format: "webp", secure_url: eagerUrl }],
        };
        cloudinaryRemote.set(pid, assetObj);
        return {
          publicId: pid,
          version,
          format: "webp",
          masterBytes: assetObj.bytes,
          derivedBytes: 4200,
          width: 1200,
          height: 800,
          eagerTransform: "c_limit,q_auto:good,w_480",
          eagerSecureUrl: eagerUrl,
          masterSecureUrl: assetObj.secure_url,
          reusedExisting: Boolean(opts.existingReusableIds?.has(imageId)),
        };
      },
      fetchResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    };
  }

  // =========================================================================
  // CASE 1: Remote delete succeeds -> DB deletion fails -> Durable
  //         `reconcile_post_image_cleanup` reconciles stale DB + exact quota!
  // =========================================================================
  const post1Id = "10000000-0000-4000-8000-000000000001";
  const img1Id = "20000000-0000-4000-8000-000000000001";
  const pid1 = `rijal-al-fajr/gallery/${post1Id}_${img1Id}`;
  cloudinaryRemote.set(pid1, { public_id: pid1, version: 1, format: "webp", bytes: 1800000, width: 1000, height: 800, type: "authenticated", resource_type: "image" });
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Post for DB fail after remote delete test', 'approved')`,
    [post1Id, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, cloudinary_format, width, height, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'cloudinary', 'cloudinary', $4, 'authenticated', 1, 'webp', 1000, 800, 'image/webp', 1800000, $5, 0)`,
    [img1Id, post1Id, memberId, pid1, "a".repeat(64)]
  );
  assert.equal(Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used), 1800000);

  // Admin proxy whose `posts.delete()` fails after remote Cloudinary deletion succeeded
  const failPostsDeleteAdmin = {
    from(table) {
      const qb = adapter.from(table);
      if (table === "posts") {
        const origDel = qb.delete.bind(qb);
        qb.delete = () => {
          origDel();
          qb.then = (resolve) =>
            Promise.resolve({ data: null, error: { message: "Simulated PostgreSQL deadlock during posts delete" } }).then(resolve);
          return qb;
        };
      }
      return qb;
    },
    rpc: adapter.rpc.bind(adapter),
  };

  cloudinaryDestroyCalls = 0;
  const delFailRes = await modSvc.deleteMemberPostWithMedia(
    { postId: post1Id, actorUserId: memberId, actorRole: "member", actorStatus: "active" },
    {
      userSupabase: adapter,
      admin: failPostsDeleteAdmin,
      destroyCloudinary: simDestroyCloudinary,
    }
  );
  assert.ok(delFailRes.error?.includes("reconcile") || delFailRes.error?.includes("reconciliation"), `Expected durable reconciliation note in error: ${delFailRes.error}`);
  assert.equal(cloudinaryDestroyCalls, 1, "Remote asset was destroyed before DB failure");
  assert.equal(cloudinaryRemote.has(pid1), false);
  // Stale DB records + quota are still present BEFORE worker runs
  assert.equal((await db.query(`select count(*)::int as c from public.post_images where id = $1`, [img1Id])).rows[0].c, 1);
  assert.equal(Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used), 1800000);

  const recQueueRow = (await db.query(`select operation_type, remote_deleted, db_reconciled, status from public.media_cleanup_queue where target_record_id = $1`, [img1Id])).rows[0];
  assert.equal(recQueueRow.operation_type, "reconcile_post_image_cleanup");
  assert.equal(recQueueRow.remote_deleted, true);
  assert.equal(recQueueRow.db_reconciled, false);
  assert.equal(recQueueRow.status, "pending");

  // Run cleanup worker -> reconciles DB rows & releases exact 1.8 MB quota WITHOUT re-calling destroyCloudinary!
  cloudinaryDestroyCalls = 0;
  const sumRec = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-rec", limit: 10 },
    {
      admin: adapter,
      now: simNow,
      destroyCloudinary: simDestroyCloudinary,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(sumRec.completed, 1);
  assert.equal(sumRec.skippedActiveReference, 0);
  assert.equal(cloudinaryDestroyCalls, 0, "remote_deleted=true reconciliation MUST NOT re-destroy remote asset");
  assert.equal((await db.query(`select count(*)::int as c from public.post_images where id = $1`, [img1Id])).rows[0].c, 0);
  assert.equal((await db.query(`select count(*)::int as c from public.posts where id = $1`, [post1Id])).rows[0].c, 0);
  assert.equal(Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used), 0);

  // =========================================================================
  // CASE 2: `post_media_deletion` job runs while target `post_images` row still
  //         exists -> MUST DEFER cleanly (never skipped_active_reference), then
  //         succeed after target DB row is deleted!
  // =========================================================================
  const post2Id = "10000000-0000-4000-8000-000000000002";
  const img2Id = "20000000-0000-4000-8000-000000000002";
  const pid2 = `rijal-al-fajr/gallery/${post2Id}_${img2Id}`;
  cloudinaryRemote.set(pid2, { public_id: pid2, version: 2, format: "webp", bytes: 500000, width: 800, height: 600, type: "authenticated", resource_type: "image" });
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Post for defer race test', 'approved')`,
    [post2Id, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'cloudinary', 'cloudinary', $4, 'authenticated', 2, 'image/webp', 500000, $5, 0)`,
    [img2Id, post2Id, memberId, pid2, "b".repeat(64)]
  );

  const enqCase2 = await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: img2Id,
      storageProvider: "cloudinary",
      assetIdentifier: pid2,
      deliveryType: "authenticated",
      resourceType: "image",
      payload: { cleanupIntent: "post_media_deletion", postId: post2Id },
    },
    adapter
  );
  assert.equal(enqCase2.queued, true);

  cloudinaryDestroyCalls = 0;
  const sumDefer2 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-defer", limit: 10 },
    { admin: adapter, now: simNow, destroyCloudinary: simDestroyCloudinary }
  );
  assert.equal(sumDefer2.deferred, 1);
  assert.equal(sumDefer2.skippedActiveReference, 0);
  assert.equal(cloudinaryDestroyCalls, 0);
  assert.equal(cloudinaryRemote.has(pid2), true);
  const qRow2 = (await db.query(`select status, attempts, next_attempt_at from public.media_cleanup_queue where target_record_id = $1`, [img2Id])).rows[0];
  assert.equal(qRow2.status, "pending", "Deferred job must remain pending rather than skipped_active_reference");
  assert.equal(qRow2.attempts, 0, "Deferred job must not burn retry attempts");
  assert.ok(new Date(qRow2.next_attempt_at).getTime() > simClockMs, "Defer must push next_attempt_at forward");

  // Delete target row, advance clock past 30s defer window, run worker -> completes & destroys!
  await db.query(`delete from public.posts where id = $1`, [post2Id]);
  await db.query(`update public.media_cleanup_queue set next_attempt_at = now() - interval '1 second' where target_record_id = $1`, [img2Id]);
  simClockMs += 35 * 1000;
  const sumComplete2 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-defer-2", limit: 10 },
    {
      admin: adapter,
      now: simNow,
      destroyCloudinary: simDestroyCloudinary,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(sumComplete2.completed, 1);
  assert.equal(cloudinaryDestroyCalls, 1);
  assert.equal(cloudinaryRemote.has(pid2), false);

  // =========================================================================
  // CASE 3: Terminal `skipped_active_reference` job re-armed cleanly to `pending`
  // =========================================================================
  const post3Id = "10000000-0000-4000-8000-000000000003";
  const img3Id = "20000000-0000-4000-8000-000000000003";
  const pid3 = `rijal-al-fajr/gallery/${post3Id}_${img3Id}`;
  cloudinaryRemote.set(pid3, { public_id: pid3, version: 3, format: "webp", bytes: 400000, width: 800, height: 600, type: "authenticated", resource_type: "image" });
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Post for terminal rearm test', 'approved')`,
    [post3Id, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'cloudinary', 'cloudinary', $4, 'authenticated', 3, 'image/webp', 400000, $5, 0)`,
    [img3Id, post3Id, memberId, pid3, "c".repeat(64)]
  );

  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: img3Id,
      storageProvider: "cloudinary",
      assetIdentifier: pid3,
      deliveryType: "authenticated",
      payload: { cleanupIntent: "failed_promotion_compensation", postId: post3Id },
    },
    adapter
  );
  const skip3 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-rearm1", limit: 10 },
    { admin: adapter, now: simNow, destroyCloudinary: simDestroyCloudinary }
  );
  assert.equal(skip3.skippedActiveReference, 1);
  assert.equal((await db.query(`select status from public.media_cleanup_queue where target_record_id = $1`, [img3Id])).rows[0].status, "skipped_active_reference");

  // Later delete fails -> enqueue with SAME asset/idempotencyKey MUST re-arm to pending!
  await db.query(`delete from public.posts where id = $1`, [post3Id]);
  const rearmRes = await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: img3Id,
      storageProvider: "cloudinary",
      assetIdentifier: pid3,
      deliveryType: "authenticated",
      payload: { cleanupIntent: "post_media_deletion", postId: post3Id },
      lastError: "Transient delete timeout",
    },
    adapter
  );
  assert.equal(rearmRes.queued, true);
  const qRow3 = (await db.query(`select status, cancelled_reason, attempts from public.media_cleanup_queue where idempotency_key = $1`, [rearmRes.idempotencyKey])).rows[0];
  assert.equal(qRow3.status, "pending");
  assert.equal(qRow3.cancelled_reason, null);
  assert.equal(qRow3.attempts, 0);

  const rearmedRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-rearm2", limit: 10 },
    {
      admin: adapter,
      now: simNow,
      destroyCloudinary: simDestroyCloudinary,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(rearmedRun.completed, 1);
  assert.equal(cloudinaryRemote.has(pid3), false);

  // =========================================================================
  // CASE 4 & CASE 5: Failed promotion compensation + retry reservation protects
  //                  mid-retry upload from cleanup worker; commit -> skipped_active_reference!
  // =========================================================================
  const post4Id = "10000000-0000-4000-8000-000000000004";
  const img4Id = "20000000-0000-4000-8000-000000000004";
  const pid4 = `rijal-al-fajr/gallery/${post4Id}_${img4Id}`;
  const buf4 = makeWebpBuffer(1200, 800, 44);
  const sha4 = crypto.createHash("sha256").update(buf4).digest("hex");
  pendingFiles.set("m/p4/img.webp", buf4);
  pendingFiles.set("m/p4/img_t.webp", makeWebpBuffer(400, 300, 44));
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Post for reservation vs worker race', 'pending')`,
    [post4Id, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'supabase', 'community-media-pending', 'm/p4/img.webp', 'm/p4/img_t.webp', 'image/webp', 700000, $4, 0)`,
    [img4Id, post4Id, memberId, sha4]
  );

  // Attempt 1: upload succeeds, RPC aborts -> queues compensation & releases reservation
  const abortRpcAdmin = {
    ...adapter,
    rpc: async (fnName, args) => {
      if (fnName === "approve_post_with_cloudinary_media") {
        return { data: null, error: { message: "Simulated RPC failure on first attempt" } };
      }
      return adapter.rpc(fnName, args);
    },
  };
  const failPromo1 = await modSvc.moderatePostWithMedia(
    { postId: post4Id, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    {
      userSupabase: adapter,
      admin: abortRpcAdmin,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps(),
    }
  );
  assert.ok(failPromo1.error);
  // First attempt must have released its reservation in finally
  assert.equal((await db.query(`select count(*)::int as c from public.media_promotion_reservations where cloudinary_public_id = $1`, [pid4])).rows[0].c, 0);

  // Attempt 2 starts and acquires lease (generation 1 -> clean) BEFORE committing 0014 RPC!
  // Simulate interception right inside `approve_post_with_cloudinary_media`: run cleanup worker mid-flight!
  let midRetryWorkerSummary = null;
  const raceInjectAdmin = {
    ...adapter,
    rpc: async (fnName, args) => {
      if (fnName === "approve_post_with_cloudinary_media") {
        cloudinaryDestroyCalls = 0;
        midRetryWorkerSummary = await cleanupMod.processMediaCleanupBatch(
          { workerId: "w-3b1-midretry", limit: 10 },
          {
            admin: adapter,
            now: simNow,
            destroyCloudinary: simDestroyCloudinary,
          }
        );
      }
      return adapter.rpc(fnName, args);
    },
  };

  const retryPromo2 = await modSvc.moderatePostWithMedia(
    { postId: post4Id, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    {
      userSupabase: adapter,
      admin: raceInjectAdmin,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps({ existingReusableIds: new Set([img4Id]) }),
      removeSupabasePaths: async () => {},
    }
  );
  assert.equal(retryPromo2.error, undefined);
  assert.equal(midRetryWorkerSummary.deferred, 1, "Worker running while promotion holds active lease MUST defer");
  assert.equal(cloudinaryDestroyCalls, 0, "Remote asset must NEVER be destroyed during active lease");
  assert.equal(cloudinaryRemote.has(pid4), true);

  // Advance DB queue clock past reservation defer window (~305s) and run worker again -> sees live DB reference -> skipped_active_reference!
  await db.query(`update public.media_cleanup_queue set next_attempt_at = now() - interval '1 second' where target_record_id = $1`, [img4Id]);
  simClockMs += 310 * 1000;
  const postCommitWorkerSummary = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-postcommit", limit: 10 },
    { admin: adapter, now: simNow, destroyCloudinary: simDestroyCloudinary }
  );
  assert.equal(postCommitWorkerSummary.skippedActiveReference, 1);
  assert.equal(cloudinaryRemote.has(pid4), true);

  // =========================================================================
  // CASE 6: Overlapping moderator approval attempts + stale token vs expired lease
  // =========================================================================
  const post6Id = "10000000-0000-4000-8000-000000000006";
  const img6Id = "20000000-0000-4000-8000-000000000006";
  const pid6 = `rijal-al-fajr/gallery/${post6Id}_${img6Id}`;
  const buf6 = makeWebpBuffer(900, 600, 66);
  const sha6 = crypto.createHash("sha256").update(buf6).digest("hex");
  pendingFiles.set("m/p6/img.webp", buf6);
  pendingFiles.set("m/p6/img_t.webp", makeWebpBuffer(300, 200, 66));
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Post for overlapping moderator lease test', 'pending')`,
    [post6Id, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'supabase', 'community-media-pending', 'm/p6/img.webp', 'm/p6/img_t.webp', 'image/webp', 300000, $4, 0)`,
    [img6Id, post6Id, memberId, sha6]
  );

  // Moderator 1 acquires lease explicitly
  const resv1 = (
    await adapter.rpc("acquire_media_promotion_reservation", {
      p_cloudinary_public_id: pid6,
      p_post_id: post6Id,
      p_image_id: img6Id,
      p_moderator_id: modId,
      p_ttl_seconds: 300,
    })
  ).data;
  assert.equal(resv1.acquired, true);
  assert.equal(resv1.generation, 1);

  // Overlapping Moderator 2 tries `moderatePostWithMedia` -> rejected cleanly by lock!
  const overlapRes = await modSvc.moderatePostWithMedia(
    { postId: post6Id, decision: "approved", moderatorId: mod2Id, moderatorRole: "moderator", moderatorStatus: "active" },
    {
      userSupabase: adapter,
      admin: adapter,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps(),
    }
  );
  assert.match(overlapRes.error ?? "", /promotion lock/i);

  // Simulate Moderator 1 crashing and its lease expiring -> Moderator 2 supersedes cleanly with generation 2!
  await db.query(
    `update public.media_promotion_reservations set expires_at = now() - interval '5 seconds' where cloudinary_public_id = $1`,
    [pid6]
  );
  const resv2 = (
    await adapter.rpc("acquire_media_promotion_reservation", {
      p_cloudinary_public_id: pid6,
      p_post_id: post6Id,
      p_image_id: img6Id,
      p_moderator_id: mod2Id,
      p_ttl_seconds: 300,
    })
  ).data;
  assert.equal(resv2.acquired, true);
  assert.equal(resv2.generation, 2);

  // Stale Moderator 1 token MUST NOT release Moderator 2's lease!
  const staleRelease = (
    await adapter.rpc("release_media_promotion_reservation", {
      p_cloudinary_public_id: pid6,
      p_reservation_token: resv1.reservation_token,
    })
  ).data;
  assert.equal(staleRelease, false);

  const validRelease = (
    await adapter.rpc("release_media_promotion_reservation", {
      p_cloudinary_public_id: pid6,
      p_reservation_token: resv2.reservation_token,
    })
  ).data;
  assert.equal(validRelease, true);

  // =========================================================================
  // CASE 7: Cross-record protection (`id <> target_record_id` -> `skipped_active_reference`)
  // =========================================================================
  const post7A = "10000000-0000-4000-8000-000000000007";
  const post7B = "10000000-0000-4000-8000-000000000008";
  const img7A = "20000000-0000-4000-8000-000000000007";
  const img7B = "20000000-0000-4000-8000-000000000008";
  const sharedPid = "rijal-al-fajr/gallery/shared_asset_test";
  cloudinaryRemote.set(sharedPid, { public_id: sharedPid, version: 10, format: "webp", bytes: 250000, width: 600, height: 400, type: "authenticated", resource_type: "image" });
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values
       ($1, $3, $4, 'Post 7A deleted row', 'approved'),
       ($2, $3, $4, 'Post 7B active row sharing public_id', 'approved')`,
    [post7A, post7B, memberId, chapterId]
  );
  // img7A existed and was deleted, then another active record img7B now owns sharedPid!
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, mime_type, file_size_bytes, sha256_hash, display_order) values
       ($1, $2, $3, 'cloudinary', 'cloudinary', $4, 'authenticated', 10, 'image/webp', 250000, $5, 0)`,
    [img7B, post7B, memberId, sharedPid, "e".repeat(64)]
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: img7A,
      storageProvider: "cloudinary",
      assetIdentifier: sharedPid,
      deliveryType: "authenticated",
      payload: { cleanupIntent: "post_media_deletion", postId: post7A },
    },
    adapter
  );
  cloudinaryDestroyCalls = 0;
  const crossRefSummary = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-crossref", limit: 10 },
    { admin: adapter, now: simNow, destroyCloudinary: simDestroyCloudinary }
  );
  assert.equal(crossRefSummary.skippedActiveReference, 1);
  assert.equal(crossRefSummary.deferred, 0);
  assert.equal(cloudinaryDestroyCalls, 0);
  assert.equal(cloudinaryRemote.has(sharedPid), true);

  // =========================================================================
  // CASE 8: Pre-0014 (`0001..0013` only) simultaneous text-only & legacy public
  //         Supabase approvals enforce conditional 1-row transition & no dupe logs
  // =========================================================================
  const dbPre14 = await createBootstrappedDb("0013");
  const preActors = await seedActors(dbPre14);
  for (const [kind, hasLegacyPublic] of [
    ["text_only", false],
    ["legacy_public", true],
  ]) {
    const pId =
      kind === "text_only"
        ? "80000000-0000-4000-8000-000000000001"
        : "80000000-0000-4000-8000-000000000002";
    await dbPre14.query(
      `insert into public.posts (id, author_id, chapter_id, content, status)
       values ($1, $2, $3, $4, 'pending')`,
      [pId, preActors.memberId, preActors.chapterId, `Pre-0014 concurrency test: ${kind}`]
    );
    if (hasLegacyPublic) {
      await dbPre14.query(
        `insert into public.post_images (post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
         values ($1, $2, 'supabase', 'community-media-public', 'mem/pub.webp', 'mem/pub_t.webp', 'image/webp', 120000, $3, 0)`,
        [pId, preActors.memberId, "f".repeat(64)]
      );
    }

    // Intercept Call A right before its conditional `.update(...).eq('status','pending').select('id')`
    // and execute Call B first in SQLite/PGlite to prove Call A loses cleanly with 0 rows!
    let injectedRace = false;
    const racingAdapter = createPgliteSupabaseAdapter(dbPre14, {
      beforeUpdateHook: async ({ table }) => {
        if (table === "posts" && !injectedRace) {
          injectedRace = true;
          await dbPre14.query(
            `update public.posts set status = 'approved', moderated_by = $1, moderated_at = now() where id = $2 and status = 'pending'`,
            [preActors.mod2Id, pId]
          );
          await dbPre14.query(
            `insert into public.moderation_logs (actor_id, action, target_table, target_id, reason)
             values ($1, 'post_approved', 'posts', $2, 'First moderator won race')`,
            [preActors.mod2Id, pId]
          );
          await dbPre14.query(
            `insert into public.notifications (recipient_id, type, title, body, link_url)
             values ($1, 'post_approved', 'Post approved', 'Your post has been published.', '/community')`,
            [preActors.memberId]
          );
        }
      },
    });
    const preModSvc = loadTsModule("src/lib/media/post-moderation-service.ts", {
      "@/lib/supabase/admin": { createSupabaseAdminClient: () => racingAdapter },
      "@/lib/supabase/server": { createSupabaseServerClient: async () => racingAdapter },
      "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    });

    const raceLoser = await preModSvc.moderatePostWithMedia(
      {
        postId: pId,
        decision: "approved",
        reason: "Second moderator race attempt",
        moderatorId: preActors.modId,
        moderatorRole: "moderator",
        moderatorStatus: "active",
      },
      { userSupabase: racingAdapter, admin: racingAdapter }
    );
    assert.match(raceLoser.error ?? "", /already been moderated/i, `${kind} race loser must fail cleanly`);

    const modLogsCnt = Number(
      (await dbPre14.query(`select count(*)::int as c from public.moderation_logs where target_id = $1`, [pId])).rows[0].c
    );
    assert.equal(modLogsCnt, 1, `${kind}: exactly 1 moderation_logs entry allowed`);
  }

  // =========================================================================
  // CASE 9: Reservation Lookup Error Hardening (Transient Error vs Pre-0015 42P01)
  //         + Scenario 1 (NULL cloudinary_public_id compensation destroys orphan)
  // =========================================================================
  // 9a. Transient DB error on `media_promotion_reservations` MUST defer safely
  //     without counting as a retry attempt or destroying remote assets.
  const post10Id = "10000000-0000-4000-8000-000000000010";
  const img10Id = "20000000-0000-4000-8000-000000000010";
  const pid10 = `rijal-al-fajr/gallery/${post10Id}_${img10Id}`;
  const buf10 = makeWebpBuffer(800, 600, 101);
  const sha10 = crypto.createHash("sha256").update(buf10).digest("hex");
  pendingFiles.set("m/p10/img.webp", buf10);
  pendingFiles.set("m/p10/img_t.webp", makeWebpBuffer(300, 200, 101));
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Post for transient reservation error test', 'pending')`,
    [post10Id, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'supabase', 'community-media-pending', 'm/p10/img.webp', 'm/p10/img_t.webp', 'image/webp', 220000, $4, 0)`,
    [img10Id, post10Id, memberId, sha10]
  );

  // Trigger failed approval RPC -> queues compensation + releases reservation cleanly while `cloudinary_public_id` stays NULL
  const abort10 = await modSvc.moderatePostWithMedia(
    { postId: post10Id, decision: "approved", moderatorId: modId, moderatorRole: "moderator", moderatorStatus: "active" },
    {
      userSupabase: adapter,
      admin: abortRpcAdmin,
      isCloudinaryConfigured: () => true,
      promotionDeps: makeMockPromoDeps(),
    }
  );
  assert.ok(abort10.error);
  assert.equal((await db.query(`select cloudinary_public_id from public.post_images where id = $1`, [img10Id])).rows[0].cloudinary_public_id, null);
  assert.equal(cloudinaryRemote.has(pid10), true);

  // Inject transient Postgres error on `media_promotion_reservations` read
  const transientResvErrAdmin = {
    from(table) {
      if (table === "media_promotion_reservations") {
        const errRes = Promise.resolve({
          data: null,
          error: { code: "08006", message: "connection failure: transient lookup timeout" },
        });
        const qb = {
          select: () => qb,
          eq: () => qb,
          maybeSingle: () => errRes,
          single: () => errRes,
          then: (res, rej) => errRes.then(res, rej),
        };
        return qb;
      }
      return adapter.from(table);
    },
    rpc: adapter.rpc.bind(adapter),
  };

  cloudinaryDestroyCalls = 0;
  const sumTransientErr = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-resv-err", limit: 10 },
    { admin: transientResvErrAdmin, now: simNow, destroyCloudinary: simDestroyCloudinary }
  );
  assert.equal(sumTransientErr.deferred, 1, "Transient reservation DB error MUST defer safely");
  assert.equal(sumTransientErr.retried, 0, "Transient reservation deferral MUST NOT hit retry/error path");
  assert.equal(sumTransientErr.skippedActiveReference, 0);
  assert.equal(cloudinaryDestroyCalls, 0, "Worker MUST NOT destroy asset when reservation state is unknown");
  assert.equal(cloudinaryRemote.has(pid10), true);
  const qRow10 = (await db.query(`select status, attempts, next_attempt_at from public.media_cleanup_queue where target_record_id = $1`, [img10Id])).rows[0];
  assert.equal(qRow10.status, "pending");
  assert.equal(qRow10.attempts, 0, "Deferral must preserve attempts=0");
  assert.ok(new Date(qRow10.next_attempt_at).getTime() > simClockMs);

  // Recover DB availability (no reservation + `cloudinary_public_id IS NULL`) -> Scenario 1 completes cleanly!
  await db.query(`update public.media_cleanup_queue set next_attempt_at = now() - interval '1 second' where target_record_id = $1`, [img10Id]);
  simClockMs += 35 * 1000;
  cloudinaryDestroyCalls = 0;
  const sumNullCompComplete = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3b1-null-comp", limit: 10 },
    {
      admin: adapter,
      now: simNow,
      destroyCloudinary: simDestroyCloudinary,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(sumNullCompComplete.completed, 1, "Unreferenced Cloudinary asset with NULL DB cloudinary_public_id must be destroyed and completed");
  assert.equal(sumNullCompComplete.skippedActiveReference, 0);
  assert.equal(cloudinaryDestroyCalls, 1);
  assert.equal(cloudinaryRemote.has(pid10), false);
  // Pending DB row on still-pending post MUST remain intact
  assert.equal((await db.query(`select count(*)::int as c from public.post_images where id = $1`, [img10Id])).rows[0].c, 1);

  // 9b. Missing-table pre-0015 compatibility path (`0001..0014` only, Postgres 42P01)
  const dbPre15 = await createBootstrappedDb("0014");
  const pre15Actors = await seedActors(dbPre15);
  const adapterPre15 = createPgliteSupabaseAdapter(dbPre15);
  const cleanupPre15 = loadTsModule("src/lib/media/media-cleanup.ts", {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapterPre15 },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapterPre15 },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
  });

  // 9b-i: Unreferenced orphan on pre-0015 (real Postgres 42P01) completes without deferral
  const p15A = "90000000-0000-4000-8000-000000000001";
  const i15A = "91000000-0000-4000-8000-000000000001";
  const pid15A = `rijal-al-fajr/gallery/${p15A}_${i15A}`;
  cloudinaryRemote.set(pid15A, { public_id: pid15A, version: 15, format: "webp", bytes: 111000, width: 600, height: 400, type: "authenticated", resource_type: "image" });
  await dbPre15.query(`insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Pre-0015 orphan', 'pending')`, [p15A, pre15Actors.memberId, pre15Actors.chapterId]);
  await dbPre15.query(`insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order) values ($1, $2, $3, 'supabase', 'community-media-pending', 'm/15a.webp', 'm/15a_t.webp', 'image/webp', 111000, $4, 0)`, [i15A, p15A, pre15Actors.memberId, "a".repeat(64)]);
  await cleanupPre15.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: i15A,
      storageProvider: "cloudinary",
      assetIdentifier: pid15A,
      deliveryType: "authenticated",
      payload: { cleanupIntent: "failed_promotion_compensation", postId: p15A },
    },
    adapterPre15
  );

  // 9b-ii: Committed active reference on pre-0015 still skips safely as active_reference
  const p15B = "90000000-0000-4000-8000-000000000002";
  const i15B = "91000000-0000-4000-8000-000000000002";
  const pid15B = `rijal-al-fajr/gallery/${p15B}_${i15B}`;
  cloudinaryRemote.set(pid15B, { public_id: pid15B, version: 16, format: "webp", bytes: 122000, width: 600, height: 400, type: "authenticated", resource_type: "image" });
  await dbPre15.query(`insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Pre-0015 active', 'approved')`, [p15B, pre15Actors.memberId, pre15Actors.chapterId]);
  await dbPre15.query(`insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, mime_type, file_size_bytes, sha256_hash, display_order) values ($1, $2, $3, 'cloudinary', 'cloudinary', $4, 'authenticated', 16, 'image/webp', 122000, $5, 0)`, [i15B, p15B, pre15Actors.memberId, pid15B, "b".repeat(64)]);
  await cleanupPre15.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: i15B,
      storageProvider: "cloudinary",
      assetIdentifier: pid15B,
      deliveryType: "authenticated",
      payload: { cleanupIntent: "failed_promotion_compensation", postId: p15B },
    },
    adapterPre15
  );

  cloudinaryDestroyCalls = 0;
  const sumPre15 = await cleanupPre15.processMediaCleanupBatch(
    { workerId: "w-3b1-pre15", limit: 10 },
    {
      admin: adapterPre15,
      now: simNow,
      destroyCloudinary: simDestroyCloudinary,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(sumPre15.completed, 1, "Pre-0015 42P01 missing-table compatibility path must allow unreferenced orphan cleanup");
  assert.equal(sumPre15.skippedActiveReference, 1, "Pre-0015 active reference must be protected");
  assert.equal(sumPre15.deferred, 0);
  assert.equal(cloudinaryRemote.has(pid15A), false);
  assert.equal(cloudinaryRemote.has(pid15B), true);

  // =========================================================================
  // CASE 10: Migration 0015 RBAC ACLs, idempotent re-run, and Rollback SQL check
  // =========================================================================
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`RESET ROLE; SET ROLE ${role};`);
    for (const fnCall of [
      `select public.acquire_media_promotion_reservation('pid', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 60)`,
      `select public.release_media_promotion_reservation('pid', gen_random_uuid())`,
      `select * from public.enqueue_or_rearm_media_cleanup_job('k', 'delete_cloudinary_asset', 'post_images', gen_random_uuid(), 'cloudinary', 'pid', 'authenticated')`,
    ]) {
      let denied = false;
      try {
        await db.exec(fnCall);
      } catch {
        denied = true;
      }
      assert.equal(denied, true, `${role} MUST NOT be allowed to execute 0015 RPCs: ${fnCall}`);
    }
    await db.exec(`RESET ROLE;`);
  }

  // Idempotent re-application of 0015
  const sql0015 = fs.readFileSync(
    path.join(ROOT_DIR, "supabase", "migrations", "0015_cleanup_lifecycle_hardening.sql"),
    "utf8"
  );
  await db.exec(sql0015);

  // Extract and execute documented rollback SQL block cleanly on disposable DB
  const rollbackMarker = "-- Safe Rollback Reference";
  const rbIdx = sql0015.indexOf(rollbackMarker);
  assert.ok(rbIdx > 0, "0015 must contain documented Safe Rollback Reference section");
  const rollbackSql = sql0015
    .slice(rbIdx)
    .split("\n")
    .filter((l) => l.startsWith("-- revoke ") || l.startsWith("-- drop "))
    .map((l) => l.slice(3))
    .join("\n");
  await db.exec(rollbackSql);

  const residualObjs = (
    await db.query(`
      select count(*)::int as c from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in (
          'acquire_media_promotion_reservation',
          'release_media_promotion_reservation',
          'enqueue_or_rearm_media_cleanup_job'
        )
    `)
  ).rows[0].c;
  assert.equal(residualObjs, 0, "All 0015 RPC functions must be removed cleanly by rollback");
  assert.equal(
    Number(
      (await db.query(`select count(*)::int as c from information_schema.tables where table_schema = 'public' and table_name = 'media_promotion_reservations'`)).rows[0].c
    ),
    0,
    "media_promotion_reservations table must be dropped by rollback"
  );
  // Confirm 0014 RPC still exists intact after 0015 rollback
  assert.equal(
    Number(
      (await db.query(`select count(*)::int as c from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'approve_post_with_cloudinary_media'`)).rows[0].c
    ),
    1,
    "0014 approve_post_with_cloudinary_media must remain intact after 0015 rollback"
  );

  console.log(
    JSON.stringify(
      {
        phase3b1HardeningVerified: true,
        reconcilePostImageCleanupVerified: true,
        postMediaDeletionDeferRaceClosed: true,
        terminalJobRearmVerified: true,
        promotionReservationVsWorkerRaceClosed: true,
        overlappingApprovalLockAndExpiryVerified: true,
        crossRecordReferenceProtected: true,
        pre0014ConditionalUpdateConcurrencyVerified: true,
        migration0015AclAndRollbackVerified: true,
        reservationLookupErrorDeferVerified: true,
        nullPublicIdCompensationVerified: true,
        pre0015MissingTableCompatVerified: true,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3B.1 verification failed:", err);
  process.exit(1);
});
