/**
 * Phase 3E Verification Suite — Cleanup Worker, Scheduling & Automated Media Reconciliation
 *
 * Exercises actual TypeScript modules (`src/lib/media/media-cleanup.ts`,
 * `src/app/api/cron/media-cleanup/route.ts`, `src/lib/media/curated-media-service.ts`,
 * `src/lib/media/post-moderation-service.ts`) against disposable WASM PostgreSQL
 * (PGlite 0001..0015 and pre-0013 0001..0012).
 *
 * Note: PGlite executes on a single connection; genuine multi-connection Postgres
 * lock contention requires live Postgres/Docker.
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

const TEST_CLOUD = "testcloud3e";
const TEST_KEY = "555666777888999";
const TEST_SECRET = "phase3e_secret_must_never_leak_999";
const TEST_CRON_SECRET = "phase3e_cron_secret_token_32chars_ok";

process.env.CLOUDINARY_CLOUD_NAME = TEST_CLOUD;
process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = TEST_CLOUD;
process.env.CLOUDINARY_API_KEY = TEST_KEY;
process.env.CLOUDINARY_API_SECRET = TEST_SECRET;

const moduleCache = new Map();

function loadTsModule(relPath, customMocks = {}, cacheScope = "default") {
  const key = `${cacheScope}:${relPath}:${Object.keys(customMocks).sort().join(",")}`;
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
    if (specifier === "next/server") {
      return {
        NextResponse: {
          json(body, init = {}) {
            return {
              status: init.status ?? 200,
              headers: init.headers ?? {},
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
      const subTs = path.join("src", `${specifier.slice(2)}.ts`);
      if (fs.existsSync(path.join(ROOT_DIR, subTs))) {
        return loadTsModule(subTs, customMocks, cacheScope);
      }
      return loadTsModule(path.join("src", `${specifier.slice(2)}.tsx`), customMocks, cacheScope);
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
  const storageState = options.storageState ?? {
    removed: [],
    missingPaths: new Set(),
    failNextRemove: false,
  };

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
            return { data: null, error: { code: "PGRST116", message: "No rows" } };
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
              sql += ` on conflict (${this.upsertOpts.onConflict}) do nothing`;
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
            code: err?.code ?? "PGERR",
            message: err?.message ?? String(err),
          },
        };
      }
    }

    maybeSingle() {
      return this._exec("maybeSingle");
    }
    single() {
      return this._exec("single");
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
        await db.query("select set_config('request.jwt.claim.role', 'service_role', false)");
        const keys = Object.keys(args);
        const placeholders = keys.map((k, i) => `${k} => $${i + 1}`);
        const vals = keys.map((k) => {
          const v = args[k];
          if (v !== null && typeof v === "object" && !Array.isArray(v)) {
            return JSON.stringify(v);
          }
          return v;
        });
        const sql = `select * from public.${fnName}(${placeholders.join(", ")})`;
        const res = await db.query(sql, vals);
        if (fnName === "claim_media_cleanup_batch") {
          return { data: res.rows, error: null };
        }
        if (fnName === "enqueue_or_rearm_media_cleanup_job") {
          return { data: res.rows[0] ?? null, error: null };
        }
        return { data: res.rows[0]?.[fnName] ?? res.rows, error: null };
      } catch (err) {
        return {
          data: null,
          error: { code: err?.code ?? "PGERR", message: err?.message ?? String(err) },
        };
      }
    },
    storage: {
      from(bucket) {
        return {
          async remove(paths) {
            if (storageState.failNextRemove) {
              storageState.failNextRemove = false;
              return { data: null, error: { message: "transient supabase storage failure" } };
            }
            const deletedRows = [];
            for (const p of paths) {
              const key = `${bucket}:${p}`;
              if (!storageState.missingPaths.has(key)) {
                deletedRows.push({ name: p });
              }
              storageState.removed.push({ bucket, paths: [p] });
            }
            return { data: deletedRows, error: null };
          },
        };
      },
    },
  };
}

async function createBootstrappedDb(upToMigrationPrefix = "0015") {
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
    if (f.slice(0, 4) > upToMigrationPrefix) continue;
    await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
  }
  return db;
}

async function seedActors(db) {
  const adminId = "10000000-0000-4000-8000-000000000001";
  const modId = "10000000-0000-4000-8000-000000000002";
  const memberId = "10000000-0000-4000-8000-000000000003";
  const chapterId = "20000000-0000-4000-8000-000000000001";

  for (const [id, email, name, role] of [
    [adminId, "admin3e@test.local", "Super Admin", "super_admin"],
    [modId, "mod3e@test.local", "Moderator", "moderator"],
    [memberId, "mem3e@test.local", "Member", "member"],
  ]) {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::jsonb) on conflict (id) do nothing`,
      [id, email, JSON.stringify({ display_name: name })]
    );
    await db.query(
      `update public.profiles set role = $2::public.user_role, status = 'active'::public.account_status where id = $1`,
      [id, role]
    );
  }

  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id)
     values ($1, 'masjid-3e', 'Masjid Phase 3E', 'Srinagar', 'Dalgate', 'active', $2)`,
    [chapterId, adminId]
  );

  return { adminId, modId, memberId, chapterId };
}

async function main() {
  const db = await createBootstrappedDb("0015");
  const actors = await seedActors(db);
  const storageState = {
    removed: [],
    missingPaths: new Set(),
    failNextRemove: false,
  };
  const adapter = createPgliteSupabaseAdapter(db, { storageState });

  let serviceRoleConfigured = true;
  const mocks = {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapter },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => serviceRoleConfigured },
  };

  const cleanupMod = loadTsModule("src/lib/media/media-cleanup.ts", mocks);
  const cronRoute = loadTsModule("src/app/api/cron/media-cleanup/route.ts", mocks);
  const curatedMod = loadTsModule("src/lib/media/curated-media-service.ts", mocks);
  const modService = loadTsModule("src/lib/media/post-moderation-service.ts", mocks);

  // =========================================================================
  // 1 & 2. Route Authentication & Bounded Invocation (`/api/cron/media-cleanup`)
  // =========================================================================
  delete process.env.CRON_SECRET;
  const unconfRes = await cronRoute.GET(
    new Request("http://localhost:3000/api/cron/media-cleanup", { method: "GET" })
  );
  assert.equal(unconfRes.status, 503);

  process.env.CRON_SECRET = TEST_CRON_SECRET;
  for (const badAuth of [
    null,
    "",
    "Bearer wrong",
    `Bearer ${"x".repeat(TEST_CRON_SECRET.length)}`,
  ]) {
    const hdrs = badAuth !== null ? { authorization: badAuth } : {};
    const unauth = await cronRoute.GET(
      new Request("http://localhost:3000/api/cron/media-cleanup", {
        method: "GET",
        headers: hdrs,
      })
    );
    assert.equal(unauth.status, 401);
  }

  serviceRoleConfigured = false;
  const noSr = await cronRoute.POST(
    new Request("http://localhost:3000/api/cron/media-cleanup", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
    })
  );
  assert.equal(noSr.status, 503);
  serviceRoleConfigured = true;

  // Authorized GET & POST (limit=200 must clamp cleanly to max 25; secrets/signed URLs never leaked)
  const authGetRes = await cronRoute.GET(
    new Request("http://localhost:3000/api/cron/media-cleanup?limit=200&inspect=dead_letter", {
      method: "GET",
      headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
    })
  );
  assert.equal(authGetRes.status, 200);
  assert.equal(authGetRes.headers["Cache-Control"], "no-store");
  assert.equal(authGetRes.body.ok, true);
  assert.equal(authGetRes.body.schemaReady, true);
  assert.equal(authGetRes.body.batchLimit, 25);
  assert.equal(typeof authGetRes.body.totalDurationMs, "number");
  const serializedAuthBody = JSON.stringify(authGetRes.body);
  assert.ok(!serializedAuthBody.includes(TEST_SECRET));
  assert.ok(!serializedAuthBody.includes(TEST_CRON_SECRET));

  const authPostRes = await cronRoute.POST(
    new Request("http://localhost:3000/api/cron/media-cleanup?limit=10&reconcile=0", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
    })
  );
  assert.equal(authPostRes.status, 200);
  assert.equal(authPostRes.body.batchLimit, 10);
  assert.equal(authPostRes.body.intentReconciliation, null);

  // =========================================================================
  // 3 & 4. Atomic Claiming + Non-Overlapping Batch Claims (Single-Connection Note)
  // =========================================================================
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/future_not_due",
      deliveryType: "authenticated",
    },
    adapter
  );
  await db.query(
    `update public.media_cleanup_queue set next_attempt_at = now() + interval '10 minutes' where asset_identifier = 'rijal-al-fajr/gallery/future_not_due'`
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/due_claim_1",
      deliveryType: "authenticated",
    },
    adapter
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/due_claim_2",
      deliveryType: "authenticated",
    },
    adapter
  );

  // Simulate overlapping claim requests: Worker A claims limit 1 -> Worker B claims remaining due job
  const claimA = await adapter.rpc("claim_media_cleanup_batch", {
    p_worker_id: "worker-overlap-a",
    p_limit: 1,
    p_lease_seconds: 120,
  });
  const claimB = await adapter.rpc("claim_media_cleanup_batch", {
    p_worker_id: "worker-overlap-b",
    p_limit: 5,
    p_lease_seconds: 120,
  });
  assert.equal(claimA.data.length, 1);
  assert.equal(claimB.data.length, 1);
  assert.notEqual(claimA.data[0].id, claimB.data[0].id);
  const claimC = await adapter.rpc("claim_media_cleanup_batch", {
    p_worker_id: "worker-overlap-c",
    p_limit: 5,
    p_lease_seconds: 120,
  });
  assert.equal(claimC.data.length, 0, "Already-claimed processing jobs & future jobs must not double-claim");

  // Clean up test claim rows
  await db.query(
    `delete from public.media_cleanup_queue where asset_identifier like 'rijal-al-fajr/gallery/due_claim_%' or asset_identifier = 'rijal-al-fajr/gallery/future_not_due'`
  );

  // =========================================================================
  // 5 & 6. Active Reservation Protection + Transient Lookup Errors (Zero Retries Consumed)
  // =========================================================================
  const postResv = "50000000-0000-4000-8000-000000000001";
  const imgResv = "51000000-0000-4000-8000-000000000001";
  const pidResv = `rijal-al-fajr/gallery/${postResv}_${imgResv}`;
  const cloudinaryRemote = new Map([
    [pidResv, { public_id: pidResv, version: 11, context: { custom: {} } }],
  ]);

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Pending resv', 'pending')`,
    [postResv, actors.memberId, actors.chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'supabase', 'community-media-pending', 'm/r.webp', 'm/r_t.webp', 'image/webp', 50000, $4, 0)`,
    [imgResv, postResv, actors.memberId, "a".repeat(64)]
  );

  const acqRes = await adapter.rpc("acquire_media_promotion_reservation", {
    p_cloudinary_public_id: pidResv,
    p_post_id: postResv,
    p_image_id: imgResv,
    p_moderator_id: actors.modId,
    p_ttl_seconds: 300,
  });
  assert.equal(acqRes.data.acquired, true);

  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: imgResv,
      storageProvider: "cloudinary",
      assetIdentifier: pidResv,
      deliveryType: "authenticated",
      payload: { cleanupIntent: "failed_promotion_compensation", postId: postResv },
    },
    adapter
  );

  let destroyCount = 0;
  const simDestroy = async ({ publicId }) => {
    destroyCount += 1;
    if (!cloudinaryRemote.has(publicId)) {
      return { deleted: true, result: "not found" };
    }
    cloudinaryRemote.delete(publicId);
    return { deleted: true, result: "ok" };
  };

  const activeResvRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-resv", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );
  assert.equal(activeResvRun.deferred, 1);
  assert.equal(activeResvRun.retried, 0);
  assert.equal(destroyCount, 0);
  assert.equal(cloudinaryRemote.has(pidResv), true);

  // Release reservation -> test transient DB lookup errors on BOTH reservation AND curated-assets checks!
  await adapter.rpc("release_media_promotion_reservation", {
    p_cloudinary_public_id: pidResv,
    p_reservation_token: acqRes.data.reservation_token,
  });
  await db.query(
    `update public.media_cleanup_queue set next_attempt_at = now() - interval '1 second' where target_record_id = $1`,
    [imgResv]
  );

  const transientResvAdmin = {
    from(table) {
      if (table === "media_promotion_reservations") {
        const res = Promise.resolve({ data: null, error: { code: "08006", message: "connection failure" } });
        const qb = { select: () => qb, eq: () => qb, maybeSingle: () => res, then: (r, j) => res.then(r, j) };
        return qb;
      }
      return adapter.from(table);
    },
    rpc: adapter.rpc.bind(adapter),
  };
  const errResvRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-resv-err", limit: 10 },
    { admin: transientResvAdmin, destroyCloudinary: simDestroy }
  );
  assert.equal(errResvRun.deferred, 1);
  assert.equal(errResvRun.retried, 0);
  assert.equal(destroyCount, 0);

  // Also verify transient DB error on Supabase `curated-assets` check defers safely (fixing swallowed error bug)
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_curated_supabase",
      storageProvider: "supabase",
      deliveryType: "supabase_bucket",
      assetIdentifier: "curated-assets:event_cover/err-check.webp",
    },
    adapter
  );
  const transientCuratedSbAdmin = {
    from(table) {
      if (table === "events") {
        const res = Promise.resolve({ data: null, count: null, error: { code: "57014", message: `statement timeout secret=${TEST_SECRET}` } });
        const qb = { select: () => qb, ilike: () => qb, eq: () => qb, then: (r, j) => res.then(r, j) };
        return qb;
      }
      return adapter.from(table);
    },
    rpc: adapter.rpc.bind(adapter),
    storage: adapter.storage,
  };
  let sbRemoveCalls = 0;
  const errCuratedSbRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-cur-sb-err", limit: 10 },
    {
      admin: transientCuratedSbAdmin,
      destroyCloudinary: simDestroy,
      removeSupabaseObject: async () => {
        sbRemoveCalls += 1;
      },
    }
  );
  assert.equal(errCuratedSbRun.deferred, 1);
  assert.equal(errCuratedSbRun.retried, 0);
  assert.equal(sbRemoveCalls, 0);
  const errQueueMsg = (
    await db.query(
      `select attempts, last_error from public.media_cleanup_queue where asset_identifier = 'curated-assets:event_cover/err-check.webp'`
    )
  ).rows[0];
  assert.equal(errQueueMsg.attempts, 0);
  assert.ok(!errQueueMsg.last_error.includes(TEST_SECRET));
  await db.query(`delete from public.media_cleanup_queue where asset_identifier = 'curated-assets:event_cover/err-check.webp'`);

  // =========================================================================
  // 7 & 8. Different DB Reference Protection vs Successful Cloudinary Deletion
  // =========================================================================
  const postOther = "50000000-0000-4000-8000-000000000002";
  const imgOther = "51000000-0000-4000-8000-000000000002";
  const sharedPid = `rijal-al-fajr/gallery/${postResv}_shared`;
  cloudinaryRemote.set(sharedPid, { public_id: sharedPid, version: 22 });

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Approved ref', 'approved')`,
    [postOther, actors.memberId, actors.chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'cloudinary', 'cloudinary', $4, 'authenticated', 22, 'image/webp', 55000, $5, 0)`,
    [imgOther, postOther, actors.memberId, sharedPid, "b".repeat(64)]
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      targetTable: "post_images",
      targetRecordId: imgResv,
      storageProvider: "cloudinary",
      assetIdentifier: sharedPid,
      deliveryType: "authenticated",
    },
    adapter
  );

  // Also make pidResv due now (unreferenced because post_images row still has cloudinary_public_id = NULL)
  await db.query(
    `update public.media_cleanup_queue set next_attempt_at = now() - interval '1 second' where target_record_id = $1`,
    [imgResv]
  );

  destroyCount = 0;
  const refAndDestroyRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-ref-dest", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );
  assert.equal(refAndDestroyRun.skippedActiveReference, 1);
  assert.equal(refAndDestroyRun.completed, 1);
  assert.equal(refAndDestroyRun.remoteDeletions, 1);
  assert.equal(destroyCount, 1);
  assert.equal(cloudinaryRemote.has(sharedPid), true, "Other post_images ref must protect asset");
  assert.equal(cloudinaryRemote.has(pidResv), false, "Unreferenced failed-promotion asset must be destroyed");

  // =========================================================================
  // 9. Successful Supabase Deletion (Pending + Public + Curated)
  // =========================================================================
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_pending_supabase",
      storageProvider: "supabase",
      deliveryType: "supabase_bucket",
      assetIdentifier: "community-media-pending:member/p1.webp",
    },
    adapter
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_public_supabase",
      storageProvider: "supabase",
      deliveryType: "supabase_bucket",
      assetIdentifier: "community-media-public:member/pub1.webp",
    },
    adapter
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_curated_supabase",
      storageProvider: "supabase",
      deliveryType: "supabase_bucket",
      assetIdentifier: "curated-assets:event_cover/sup1.webp",
    },
    adapter
  );

  const sbRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-sb-3", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );
  assert.equal(sbRun.completed, 3);
  assert.equal(sbRun.remoteDeletions, 3);
  assert.equal(storageState.removed.some((r) => r.bucket === "community-media-pending" && r.paths.includes("member/p1.webp")), true);
  assert.equal(storageState.removed.some((r) => r.bucket === "community-media-public" && r.paths.includes("member/pub1.webp")), true);
  assert.equal(storageState.removed.some((r) => r.bucket === "curated-assets" && r.paths.includes("event_cover/sup1.webp")), true);

  // =========================================================================
  // 10. Remote Deletion Followed by DB Reconciliation Failure -> Recovery Without Double Destroy
  // =========================================================================
  const postRec = "50000000-0000-4000-8000-000000000003";
  const imgRec = "51000000-0000-4000-8000-000000000003";
  const pidRec = `rijal-al-fajr/gallery/${postRec}_${imgRec}`;
  cloudinaryRemote.set(pidRec, { public_id: pidRec, version: 33 });

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Rec post', 'approved')`,
    [postRec, actors.memberId, actors.chapterId]
  );
  await db.query(
    `insert into public.post_images (id, post_id, uploader_id, storage_provider, storage_bucket, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, $3, 'cloudinary', 'cloudinary', $4, 'authenticated', 33, 'image/webp', 45000, $5, 0)`,
    [imgRec, postRec, actors.memberId, pidRec, "c".repeat(64)]
  );

  // Simulate moderation rejection where remote destroy succeeds but DB fails -> reconcile_post_image_cleanup queued
  const failRejectDb = {
    from(table) {
      if (table === "posts") {
        const orig = adapter.from("posts");
        return {
          select: (...a) => orig.select(...a),
          update: () => ({
            eq: () => Promise.resolve({ data: null, error: { message: "DB connection lost during post reject" } }),
          }),
        };
      }
      return adapter.from(table);
    },
    rpc: adapter.rpc.bind(adapter),
    storage: adapter.storage,
  };
  const modFail = await modService.moderatePostWithMedia(
    {
      postId: postRec,
      decision: "rejected",
      reason: "Rejected",
      moderatorId: actors.modId,
      moderatorRole: "moderator",
      moderatorStatus: "active",
    },
    {
      userSupabase: failRejectDb,
      admin: adapter,
      destroyCloudinary: simDestroy,
    }
  );
  assert.ok(modFail.error);
  assert.equal(cloudinaryRemote.has(pidRec), false, "Remote was destroyed before DB fail");

  // Worker picks up reconcile_post_image_cleanup, but DB reconcile fails on pass 1!
  let failReconcileOnce = true;
  const flakeyReconcileAdmin = {
    from(table) {
      if (table === "post_images" && failReconcileOnce) {
        return {
          delete: () => ({
            eq: () => {
              failReconcileOnce = false;
              return Promise.resolve({ data: null, error: { message: "deadlock detected on post_images" } });
            },
          }),
        };
      }
      return adapter.from(table);
    },
    rpc: adapter.rpc.bind(adapter),
  };

  destroyCount = 0;
  const recFailPass1 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-rec-1", limit: 5 },
    { admin: flakeyReconcileAdmin, destroyCloudinary: simDestroy }
  );
  assert.equal(recFailPass1.retried, 1);
  assert.equal(recFailPass1.dbReconciliationFailures, 1);
  assert.equal(destroyCount, 0, "remote_deleted was already true so remote destroy is skipped");

  // Now simulate fresh curated deletion where remote destroy SUCCEEDS inside worker, checkpoint saves, then media_assets delete fails!
  const assetDbFailRes = await db.query(
    `insert into public.media_assets (uploader_id, purpose, storage_provider, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, format, secure_url, bytes)
     values ($1, 'event_cover', 'cloudinary', 'rijal-al-fajr/events/db_fail_after_remote', 'upload', 44, 'webp', 'https://res.cloudinary.com/testcloud3e/image/upload/v44/rijal-al-fajr/events/db_fail_after_remote.webp', 21000)
     returning id`,
    [actors.adminId]
  );
  const assetDbFailId = assetDbFailRes.rows[0].id;
  cloudinaryRemote.set("rijal-al-fajr/events/db_fail_after_remote", {
    public_id: "rijal-al-fajr/events/db_fail_after_remote",
    version: 44,
  });
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "reconcile_curated_asset_delete",
      targetTable: "media_assets",
      targetRecordId: assetDbFailId,
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/events/db_fail_after_remote",
      deliveryType: "upload",
      assetVersion: 44,
    },
    adapter
  );

  let failMediaAssetsDelOnce = true;
  const flakeyAssetDelAdmin = {
    from(table) {
      if (table === "media_assets" && failMediaAssetsDelOnce) {
        const orig = adapter.from("media_assets");
        return {
          select: (...a) => orig.select(...a),
          delete: () => ({
            eq: () => {
              failMediaAssetsDelOnce = false;
              return Promise.resolve({ data: null, error: { message: "temporary DB write fail" } });
            },
          }),
        };
      }
      return adapter.from(table);
    },
    rpc: adapter.rpc.bind(adapter),
  };

  destroyCount = 0;
  const remoteOkDbFail = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-remote-ok-db-fail", limit: 10 },
    {
      admin: flakeyAssetDelAdmin,
      destroyCloudinary: simDestroy,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(remoteOkDbFail.remoteDeletions, 1);
  assert.equal(remoteOkDbFail.dbReconciliationFailures, 1);
  assert.equal(remoteOkDbFail.retried, 1);
  assert.equal(cloudinaryRemote.has("rijal-al-fajr/events/db_fail_after_remote"), false);

  // Make both retried jobs due again -> recover cleanly WITHOUT calling destroyCloudinary again!
  await db.query(
    `update public.media_cleanup_queue set next_attempt_at = now() - interval '1 second' where status = 'pending'`
  );
  destroyCount = 0;
  const recRecover = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-rec-2", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );
  assert.equal(recRecover.completed, 2);
  assert.equal(destroyCount, 0, "Recovery after DB fail MUST NOT re-invoke remote destroy");
  assert.equal((await db.query(`select status from public.posts where id = $1`, [postRec])).rows[0].status, "rejected");
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [assetDbFailId])).rows[0].c, 0);

  // =========================================================================
  // 11 & 12. Interrupted Worker Lease Expiry Recovery & MaxRuntimeMs Time Budget
  // =========================================================================
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/expired_lease_asset",
      deliveryType: "authenticated",
    },
    adapter
  );
  cloudinaryRemote.set("rijal-al-fajr/gallery/expired_lease_asset", {
    public_id: "rijal-al-fajr/gallery/expired_lease_asset",
    version: 55,
  });
  await db.query(
    `update public.media_cleanup_queue
     set status = 'processing', locked_by = 'crashed-worker', locked_at = now() - interval '5 minutes', lease_expires_at = now() - interval '2 minutes'
     where asset_identifier = 'rijal-al-fajr/gallery/expired_lease_asset'`
  );

  const leaseRecover = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-recover-lease", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );
  assert.equal(leaseRecover.completed, 1);
  assert.equal(leaseRecover.remoteDeletions, 1);

  // Time-budget release test (`maxRuntimeMs`): queue 2 due jobs, advance clock on job 1 so job 2 releases cleanly without consuming attempts
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/budget_job_1",
      deliveryType: "authenticated",
    },
    adapter
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/budget_job_2",
      deliveryType: "authenticated",
    },
    adapter
  );
  let budgetClock = Date.now();
  const budgetRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-budget", limit: 10, maxRuntimeMs: 500 },
    {
      admin: adapter,
      now: () => new Date(budgetClock),
      destroyCloudinary: async () => {
        budgetClock += 700; // exceed maxRuntimeMs after first job completes
        return { deleted: true, result: "ok" };
      },
    }
  );
  assert.equal(budgetRun.completed, 1);
  assert.equal(budgetRun.releasedDueToTimeBudget, 1);
  const releasedRow = (
    await db.query(
      `select status, attempts, locked_by from public.media_cleanup_queue where asset_identifier like 'rijal-al-fajr/gallery/budget_job_%' and status = 'pending'`
    )
  ).rows;
  assert.equal(releasedRow.length, 1);
  assert.equal(releasedRow[0].attempts, 0, "Time-budget release must NOT increment attempts");
  assert.equal(releasedRow[0].locked_by, null);

  // Drain the released job cleanly
  await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-budget-drain", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );

  // =========================================================================
  // 13 & 14. Transient Backoff -> Dead Letter, Permanent Mismatch -> Direct Dead Letter, Terminal Rearming
  // =========================================================================
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/perm_version_mismatch",
      deliveryType: "authenticated",
      assetVersion: 999,
    },
    adapter
  );
  cloudinaryRemote.set("rijal-al-fajr/gallery/perm_version_mismatch", {
    public_id: "rijal-al-fajr/gallery/perm_version_mismatch",
    version: 1000,
  });
  destroyCount = 0;
  const permRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-perm", limit: 10 },
    {
      admin: adapter,
      destroyCloudinary: simDestroy,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(permRun.deadLettered, 1, "Deterministic mismatch must go straight to dead_letter");
  assert.equal(permRun.retried, 0);
  assert.equal(destroyCount, 0);

  // Transient failure backoff -> dead_letter after max_attempts
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/transient_dlq_asset",
      deliveryType: "authenticated",
    },
    adapter
  );
  await db.query(
    `update public.media_cleanup_queue set max_attempts = 2 where asset_identifier = 'rijal-al-fajr/gallery/transient_dlq_asset'`
  );
  const tr1 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-tr-1", limit: 5 },
    {
      admin: adapter,
      destroyCloudinary: async () => {
        throw new Error(`502 upstream error secret=${TEST_SECRET}`);
      },
    }
  );
  assert.equal(tr1.retried, 1);

  await db.query(
    `update public.media_cleanup_queue set next_attempt_at = now() - interval '1 second' where asset_identifier = 'rijal-al-fajr/gallery/transient_dlq_asset'`
  );
  const tr2 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-tr-2", limit: 5 },
    {
      admin: adapter,
      destroyCloudinary: async () => {
        throw new Error("502 upstream still down");
      },
    }
  );
  assert.equal(tr2.deadLettered, 1);

  const dlqHealth = await cleanupMod.getMediaCleanupHealthSnapshot(adapter, {
    includeDeadLetters: true,
  });
  assert.equal(dlqHealth.counts.deadLetter >= 2, true);
  assert.ok(!JSON.stringify(dlqHealth).includes(TEST_SECRET));

  // Terminal job rearming (0015 enqueue_or_rearm_media_cleanup_job)
  const rearmRes = await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/transient_dlq_asset",
      deliveryType: "authenticated",
    },
    adapter
  );
  assert.equal(rearmRes.queued, true);
  const rearmedDone = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-rearm", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );
  assert.equal(rearmedDone.completed, 1);

  // Clean up remaining DLQ row from perm_version_mismatch so later assertions stay clear
  await db.query(
    `delete from public.media_cleanup_queue where asset_identifier = 'rijal-al-fajr/gallery/perm_version_mismatch'`
  );

  // =========================================================================
  // 15 & 16. Curated Event Cover Cleanup & Shared Reference Protection
  // =========================================================================
  const curDelId = (
    await db.query(
      `insert into public.media_assets (uploader_id, purpose, storage_provider, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, format, secure_url, bytes)
       values ($1, 'event_cover', 'cloudinary', 'rijal-al-fajr/events/cur_del_1', 'upload', 70, 'webp', 'https://res.cloudinary.com/testcloud3e/image/upload/v70/rijal-al-fajr/events/cur_del_1.webp', 25000)
       returning id`,
      [actors.adminId]
    )
  ).rows[0].id;
  const curSharedId = (
    await db.query(
      `insert into public.media_assets (uploader_id, purpose, storage_provider, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, format, secure_url, bytes)
       values ($1, 'event_cover', 'cloudinary', 'rijal-al-fajr/events/cur_shared_2', 'upload', 71, 'webp', 'https://res.cloudinary.com/testcloud3e/image/upload/v71/rijal-al-fajr/events/cur_shared_2.webp', 26000)
       returning id`,
      [actors.adminId]
    )
  ).rows[0].id;
  cloudinaryRemote.set("rijal-al-fajr/events/cur_del_1", {
    public_id: "rijal-al-fajr/events/cur_del_1",
    version: 70,
  });
  cloudinaryRemote.set("rijal-al-fajr/events/cur_shared_2", {
    public_id: "rijal-al-fajr/events/cur_shared_2",
    version: 71,
  });

  await db.query(
    `insert into public.events (id, slug, chapter_id, title, summary, description, starts_at, location_summary, cover_image_url, cover_media_asset_id, status, created_by)
     values ('60000000-0000-4000-8000-000000000001', 'shared-cover-ev', $1, 'Shared Cover Ev', 'Shared cover summary for test', 'Full shared cover test description.', now() + interval '5 days', 'Srinagar', 'https://res.cloudinary.com/testcloud3e/image/upload/v71/rijal-al-fajr/events/cur_shared_2.webp', $2, 'published', $3)`,
    [actors.chapterId, curSharedId, actors.adminId]
  );

  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "reconcile_curated_asset_delete",
      targetTable: "media_assets",
      targetRecordId: curDelId,
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/events/cur_del_1",
      deliveryType: "upload",
      assetVersion: 70,
    },
    adapter
  );
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "reconcile_curated_asset_delete",
      targetTable: "media_assets",
      targetRecordId: curSharedId,
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/events/cur_shared_2",
      deliveryType: "upload",
      assetVersion: 71,
    },
    adapter
  );

  const curWorker = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-cur", limit: 10 },
    {
      admin: adapter,
      destroyCloudinary: simDestroy,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(curWorker.completed, 1);
  assert.equal(curWorker.skippedActiveReference, 1);
  assert.equal(cloudinaryRemote.has("rijal-al-fajr/events/cur_del_1"), false);
  assert.equal(cloudinaryRemote.has("rijal-al-fajr/events/cur_shared_2"), true);
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [curDelId])).rows[0].c, 0);
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [curSharedId])).rows[0].c, 1);

  // =========================================================================
  // 17 & 18. Expired Upload Intent & Unattached Curated Asset Reconciliation
  // =========================================================================
  // 17a: Intent with matching expired metadata & Cloudinary context -> cleans remote + marks intent 'cleaned'
  const expIntentId = (
    await db.query(
      `insert into public.media_upload_intents (uploader_id, purpose, expected_public_id, expected_folder, status, expires_at)
       values ($1, 'event_cover', 'rijal-al-fajr/events/exp_ok_1', 'rijal-al-fajr/events', 'pending', now() - interval '40 minutes')
       returning id`,
      [actors.adminId]
    )
  ).rows[0].id;
  cloudinaryRemote.set("rijal-al-fajr/events/exp_ok_1", {
    public_id: "rijal-al-fajr/events/exp_ok_1",
    version: 81,
    context: { custom: { intent_id: expIntentId, uploader_id: actors.adminId } },
  });

  // 17b: Intent that got confirmed -> reconciler marks confirmed without queuing cleanup
  const confAssetId = (
    await db.query(
      `insert into public.media_assets (uploader_id, purpose, storage_provider, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, format, secure_url, bytes)
       values ($1, 'event_cover', 'cloudinary', 'rijal-al-fajr/events/exp_confirmed_2', 'upload', 82, 'webp', 'https://res.cloudinary.com/testcloud3e/image/upload/v82/rijal-al-fajr/events/exp_confirmed_2.webp', 15000)
       returning id`,
      [actors.adminId]
    )
  ).rows[0].id;
  const confIntentId = (
    await db.query(
      `insert into public.media_upload_intents (uploader_id, purpose, expected_public_id, expected_folder, status, expires_at)
       values ($1, 'event_cover', 'rijal-al-fajr/events/exp_confirmed_2', 'rijal-al-fajr/events', 'pending', now() - interval '40 minutes')
       returning id`,
      [actors.adminId]
    )
  ).rows[0].id;

  // 17c: Direct worker guard: pre-queued intent whose Cloudinary context belongs to ANOTHER intent -> direct dead_letter!
  const wrongCtxIntentId = (
    await db.query(
      `insert into public.media_upload_intents (uploader_id, purpose, expected_public_id, expected_folder, status, expires_at)
       values ($1, 'event_cover', 'rijal-al-fajr/events/exp_ctx_mismatch', 'rijal-al-fajr/events', 'pending', now() - interval '40 minutes')
       returning id`,
      [actors.adminId]
    )
  ).rows[0].id;
  cloudinaryRemote.set("rijal-al-fajr/events/exp_ctx_mismatch", {
    public_id: "rijal-al-fajr/events/exp_ctx_mismatch",
    version: 83,
    context: { custom: { intent_id: "99999999-9999-4999-8999-999999999999", uploader_id: actors.modId } },
  });

  // 18: Unattached old event cover (>24h grace) vs fresh (<24h)
  const oldUnattachedId = (
    await db.query(
      `insert into public.media_assets (uploader_id, purpose, storage_provider, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, format, secure_url, bytes, created_at)
       values ($1, 'event_cover', 'cloudinary', 'rijal-al-fajr/events/unattached_old_1', 'upload', 84, 'webp', 'https://res.cloudinary.com/testcloud3e/image/upload/v84/rijal-al-fajr/events/unattached_old_1.webp', 18000, now() - interval '30 hours')
       returning id`,
      [actors.adminId]
    )
  ).rows[0].id;
  cloudinaryRemote.set("rijal-al-fajr/events/unattached_old_1", {
    public_id: "rijal-al-fajr/events/unattached_old_1",
    version: 84,
  });

  const recAbSummary = await cleanupMod.reconcileExpiredIntentsAndUnattachedCovers(
    { intentGraceMinutes: 15, assetGraceHours: 24, limit: 25 },
    { admin: adapter }
  );
  assert.equal(recAbSummary.intentsMarkedConfirmed, 1);
  assert.equal(recAbSummary.intentsQueuedForCleanup, 2);
  assert.equal(recAbSummary.unattachedAssetsQueuedForCleanup, 1);
  assert.equal((await db.query(`select status from public.media_upload_intents where id = $1`, [confIntentId])).rows[0].status, "confirmed");

  // Also test confirmed asset protection even if queued for intent cleanup directly
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "cleanup_abandoned_upload_intent",
      targetTable: "media_upload_intents",
      targetRecordId: confIntentId,
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/events/exp_confirmed_2",
      deliveryType: "upload",
    },
    adapter
  );

  // Invoke via protected cron route (default reconcile=1 + batch processing) using custom fetch isn't possible on real Cloudinary in offline sandbox,
  // so verify worker directly with mock fetchCloudinaryResource + destroyCloudinary, then verify clean queue afterward via cronRoute!
  const recWorker = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-intent-reconcile", limit: 25 },
    {
      admin: adapter,
      destroyCloudinary: simDestroy,
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(recWorker.completed, 2, "exp_ok_1 & unattached_old_1 must complete");
  assert.equal(recWorker.deadLettered, 1, "exp_ctx_mismatch must go directly to dead_letter");
  assert.equal(recWorker.skippedActiveReference, 1, "confirmed intent must skip safely");
  assert.equal(cloudinaryRemote.has("rijal-al-fajr/events/exp_ok_1"), false);
  assert.equal(cloudinaryRemote.has("rijal-al-fajr/events/unattached_old_1"), false);
  assert.equal(cloudinaryRemote.has("rijal-al-fajr/events/exp_ctx_mismatch"), true);
  assert.equal((await db.query(`select status from public.media_upload_intents where id = $1`, [expIntentId])).rows[0].status, "cleaned");
  assert.equal((await db.query(`select status from public.media_upload_intents where id = $1`, [confIntentId])).rows[0].status, "confirmed");
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [oldUnattachedId])).rows[0].c, 0);
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [confAssetId])).rows[0].c, 1);

  // Ensure dead_letter intent doesn't get destroyed
  assert.equal((await db.query(`select status from public.media_cleanup_queue where target_record_id = $1`, [wrongCtxIntentId])).rows[0].status, "dead_letter");

  // Clean up test curatedMod unused import check by doing quick upsert check to ensure zero dead code
  assert.equal(typeof curatedMod.upsertCuratedEvent, "function");

  // =========================================================================
  // 19. Already-Missing Remote Asset Handling (Cloudinary 'not found' & Supabase missing)
  // =========================================================================
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/already_gone_cloud",
      deliveryType: "authenticated",
    },
    adapter
  );
  storageState.missingPaths.add("community-media-pending:member/already_gone.webp");
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_pending_supabase",
      storageProvider: "supabase",
      deliveryType: "supabase_bucket",
      assetIdentifier: "community-media-pending:member/already_gone.webp",
    },
    adapter
  );

  const goneRun = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-gone", limit: 10 },
    { admin: adapter, destroyCloudinary: simDestroy }
  );
  assert.equal(goneRun.completed, 2);
  assert.equal(goneRun.remoteDeletions, 0, "Already-missing remote assets must complete with remoteDeletions = 0");

  // =========================================================================
  // 20. Pre-0013 Compatibility Check via Cron Endpoint (`0001..0012`)
  // =========================================================================
  const dbPre13 = await createBootstrappedDb("0012");
  const pre13Adapter = createPgliteSupabaseAdapter(dbPre13);
  const cronPre13 = loadTsModule(
    "src/app/api/cron/media-cleanup/route.ts",
    {
      "@/lib/supabase/admin": { createSupabaseAdminClient: () => pre13Adapter },
      "@/lib/supabase/server": { createSupabaseServerClient: async () => pre13Adapter },
      "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    },
    "pre13"
  );
  const pre13Res = await cronPre13.GET(
    new Request("http://localhost:3000/api/cron/media-cleanup", {
      method: "GET",
      headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
    })
  );
  assert.equal(pre13Res.status, 200);
  assert.equal(pre13Res.body.ok, true);
  assert.equal(pre13Res.body.schemaReady, false);

  const pre13BatchOnlyRes = await cronPre13.GET(
    new Request("http://localhost:3000/api/cron/media-cleanup?reconcile=0", {
      method: "GET",
      headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
    })
  );
  assert.equal(pre13BatchOnlyRes.status, 200);
  assert.equal(pre13BatchOnlyRes.body.ok, true);
  assert.equal(pre13BatchOnlyRes.body.schemaReady, false);

  console.log(
    JSON.stringify(
      {
        phase3eVerified: true,
        cronAuthAndBatchLimitVerified: true,
        atomicClaimAndLeaseRecoveryVerified: true,
        reservationAndLookupErrorDeferVerified: true,
        twoPhaseRemoteThenDbReconcileVerified: true,
        retryBackoffAndDirectDeadLetterVerified: true,
        terminalRearmVerified: true,
        curatedAndSharedCoverProtectionVerified: true,
        intentExpiryAndContextVerificationVerified: true,
        alreadyMissingRemoteVerified: true,
        maxRuntimeMsReleaseVerified: true,
        pre0013CronCompatVerified: true,
        concurrencyNote:
          "Single-connection PGlite verified disjoint SKIP LOCKED claim behavior sequentially; genuine multi-connection Postgres lock contention requires live Postgres/Docker.",
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3E verification failed:", err);
  process.exit(1);
});
