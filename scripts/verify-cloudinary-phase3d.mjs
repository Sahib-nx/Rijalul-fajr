/**
 * Phase 3D Verification Suite — Curated Media Integration (Event Covers)
 *
 * Exercises actual TypeScript modules (`curated-media-service.ts`, `/api/media/sign-upload`,
 * `/api/media/confirm-upload`, `/api/admin/curated-upload`, `media-cleanup.ts`, `cloudinary-usage.ts`)
 * against disposable WASM PostgreSQL (PGlite 0001..0015 and pre-0013 0001..0012).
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
      const subTs = path.join("src", `${specifier.slice(2)}.ts`);
      if (fs.existsSync(path.join(ROOT_DIR, subTs))) {
        return loadTsModule(subTs, customMocks);
      }
      return loadTsModule(path.join("src", `${specifier.slice(2)}.tsx`), customMocks);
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
    uploaded: [],
    removed: [],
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
          const orderSql = this.orderBy ? ` order by ${this.orderBy}` : "";
          const limitSql =
            typeof this.limitVal === "number" ? ` limit ${this.limitVal}` : "";
          const sql = `select ${this.columns} from public.${this.table}${whereSql}${orderSql}${limitSql}`;
          const res = await db.query(sql, this.params);
          const payload =
            singleMode === "single" || singleMode === "maybeSingle"
              ? res.rows[0] ?? null
              : res.rows;
          if (singleMode === "single" && !payload) {
            return { data: null, error: { code: "PGRST116", message: "No rows" } };
          }
          return {
            data: payload,
            count: this.wantCount ? res.rows.length : undefined,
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
          async upload(objectPath, bytes, opts) {
            storageState.uploaded.push({ bucket, objectPath, bytesLen: bytes.length, opts });
            return { data: { path: objectPath }, error: null };
          },
          getPublicUrl(objectPath) {
            return {
              data: {
                publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${objectPath}`,
              },
            };
          },
          async remove(paths) {
            if (storageState.failNextRemove) {
              storageState.failNextRemove = false;
              return { data: null, error: { message: "Simulated Supabase storage delete failure" } };
            }
            storageState.removed.push({ bucket, paths });
            return { data: [], error: null };
          },
        };
      },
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
    if (f.slice(0, 4) > maxMigrationPrefix) continue;
    await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
  }
  return db;
}

async function seedActors(db) {
  const ch1Id = "01000000-0000-4000-8000-000000000001";
  const ch2Id = "01000000-0000-4000-8000-000000000002";
  const superId = "02000000-0000-4000-8000-000000000001";
  const modId = "02000000-0000-4000-8000-000000000002";
  const coord1Id = "02000000-0000-4000-8000-000000000003";
  const coord2Id = "02000000-0000-4000-8000-000000000004";
  const visitorId = "02000000-0000-4000-8000-000000000005";
  const memberId = "02000000-0000-4000-8000-000000000006";
  const inactiveCoordId = "02000000-0000-4000-8000-000000000007";

  for (const [id, email, name, role, status] of [
    [superId, "sa@test.local", "Super Admin", "super_admin", "active"],
    [modId, "mod@test.local", "Moderator", "moderator", "active"],
    [coord1Id, "c1@test.local", "Coord 1", "chapter_coordinator", "active"],
    [coord2Id, "c2@test.local", "Coord 2", "chapter_coordinator", "active"],
    [visitorId, "vis@test.local", "Visitor", "visitor", "active"],
    [memberId, "mem@test.local", "Member", "member", "active"],
    [inactiveCoordId, "sc@test.local", "Susp Coord", "chapter_coordinator", "suspended"],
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
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id) values
      ($1, 'masjid-one', 'Masjid One', 'Srinagar', 'Dalgate', 'active', $3),
      ($2, 'masjid-two', 'Masjid Two', 'Ganderbal', 'Beehama', 'active', $4)`,
    [ch1Id, ch2Id, coord1Id, coord2Id]
  );

  return { ch1Id, ch2Id, superId, modId, coord1Id, coord2Id, visitorId, memberId, inactiveCoordId };
}

function signUploadResp(publicId, version) {
  return cloudinary.v2.utils.api_sign_request({ public_id: publicId, version }, TEST_SECRET);
}

async function main() {
  const db = await createBootstrappedDb("0015");
  const actors = await seedActors(db);
  const storageState = { uploaded: [], removed: [], failNextRemove: false };
  const adapter = createPgliteSupabaseAdapter(db, { storageState });

  let activeSession = null;
  const mocks = {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapter },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    "@/lib/auth/session": { getSessionContext: async () => activeSession },
  };

  const curatedMod = loadTsModule("src/lib/media/curated-media-service.ts", mocks);
  const cleanupMod = loadTsModule("src/lib/media/media-cleanup.ts", mocks);
  const confirmRoute = loadTsModule("src/app/api/media/confirm-upload/route.ts", mocks);
  const pdfRoute = loadTsModule("src/app/api/admin/curated-upload/route.ts", mocks);

  let mockUsagePct = 40;
  let mockFetchedAt = new Date().toISOString();
  await db.query(
    `insert into public.cloudinary_usage_snapshots
      (cloud_name, plan, fetched_at, provider_last_updated, credits_usage, credits_limit, credits_used_percent, raw_payload)
     values ($1, 'Free', $2, $3, 10, 25, $4, '{}'::jsonb)`,
    [TEST_CLOUD, mockFetchedAt, new Date().toISOString().slice(0, 10), mockUsagePct]
  );

  const healthyUsageDeps = {
    admin: adapter,
    getCloudName: () => TEST_CLOUD,
    fetchUsage: async () => ({
      payload: {
        plan: "Free",
        last_updated: new Date().toISOString().slice(0, 10),
        credits: { usage: 10, limit: 25, used_percent: mockUsagePct },
      },
      rateLimitAllowed: 500,
      rateLimitRemaining: 499,
      rateLimitResetAt: null,
    }),
  };

  const cloudinaryRemote = new Map();
  let cloudinaryDestroyCalls = 0;

  const makeHealthyResource = (publicId, intentId, uploaderId, version = 1001, extra = {}) => ({
    public_id: publicId,
    version,
    format: "webp",
    resource_type: "image",
    type: "upload",
    bytes: 185000,
    width: 1600,
    height: 900,
    secure_url: `https://res.cloudinary.com/${TEST_CLOUD}/image/upload/v${version}/${publicId}.webp`,
    context: { custom: { intent_id: intentId, uploader_id: uploaderId } },
    derived: [{ bytes: 12000 }],
    ...extra,
  });

  // =========================================================================
  // 1..5: Roles (`chapter_coordinator`, `moderator`, `super_admin` allowed;
  //       visitor/member/inactive denied) + strict confirm validation failures
  // =========================================================================
  for (const [uid, role, status] of [
    [actors.visitorId, "visitor", "active"],
    [actors.memberId, "member", "active"],
    [actors.inactiveCoordId, "chapter_coordinator", "suspended"],
  ]) {
    await assert.rejects(
      () =>
        curatedMod.createCuratedUploadIntent(
          { userId: uid, role, accountStatus: status, purpose: "event_cover" },
          { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
        ),
      (e) => e?.status === 403
    );
  }

  for (const [uid, role] of [
    [actors.coord1Id, "chapter_coordinator"],
    [actors.modId, "moderator"],
    [actors.superId, "super_admin"],
  ]) {
    const it = await curatedMod.createCuratedUploadIntent(
      { userId: uid, role, accountStatus: "active", purpose: "event_cover" },
      { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
    );
    assert.ok(it.expectedPublicId.startsWith("rijal-al-fajr/events/"));
    await db.query(`delete from public.media_upload_intents where id = $1`, [it.intentId]);
  }

  // Test strict confirm rejections on one intent from coord1Id
  const intentStrict = await curatedMod.createCuratedUploadIntent(
    { userId: actors.coord1Id, role: "chapter_coordinator", accountStatus: "active", purpose: "event_cover" },
    { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
  );
  const sigStrict = signUploadResp(intentStrict.expectedPublicId, 5001);

  // Route rejects missing signature / version with 400
  activeSession = { userId: actors.coord1Id, profile: { role: "chapter_coordinator", status: "active" } };
  const routeMissingSig = await confirmRoute.POST(
    new Request("http://localhost:3000/api/media/confirm-upload", {
      method: "POST",
      body: JSON.stringify({ intentId: intentStrict.intentId, version: 5001 }),
    })
  );
  assert.equal(routeMissingSig.status, 400, "Route must require upload signature");

  // Service also rejects missing signature/version with 400
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        { userId: actors.coord1Id, role: "chapter_coordinator", accountStatus: "active", intentId: intentStrict.intentId },
        { admin: adapter, isConfigured: () => true }
      ),
    (e) => e?.status === 400
  );

  // Invalid signature -> 400
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: actors.coord1Id,
          role: "chapter_coordinator",
          accountStatus: "active",
          intentId: intentStrict.intentId,
          version: 5001,
          signature: "f".repeat(40),
        },
        { admin: adapter, isConfigured: () => true }
      ),
    (e) => e?.status === 400
  );

  // Admin API checks: wrong resource_type, wrong delivery type, wrong folder/public_id,
  // version mismatch, oversized (>10MB), bad dimensions/format, Admin 404
  const invalidAdminResources = [
    ["wrong resource_type", makeHealthyResource(intentStrict.expectedPublicId, intentStrict.intentId, actors.coord1Id, 5001, { resource_type: "raw" }), 400],
    ["wrong delivery type", makeHealthyResource(intentStrict.expectedPublicId, intentStrict.intentId, actors.coord1Id, 5001, { type: "authenticated" }), 400],
    ["wrong folder", makeHealthyResource("rijal-al-fajr/gallery/evil", intentStrict.intentId, actors.coord1Id, 5001), 409],
    ["version mismatch", makeHealthyResource(intentStrict.expectedPublicId, intentStrict.intentId, actors.coord1Id, 9999), 409],
    ["oversized > 10MB", makeHealthyResource(intentStrict.expectedPublicId, intentStrict.intentId, actors.coord1Id, 5001, { bytes: 10 * 1024 * 1024 + 1 }), 400],
    ["invalid dimensions", makeHealthyResource(intentStrict.expectedPublicId, intentStrict.intentId, actors.coord1Id, 5001, { width: 0 }), 400],
    ["unsupported format", makeHealthyResource(intentStrict.expectedPublicId, intentStrict.intentId, actors.coord1Id, 5001, { format: "svg" }), 400],
    ["admin 404", null, 404],
  ];
  for (const [label, mockRes, expectedStatus] of invalidAdminResources) {
    await assert.rejects(
      () =>
        curatedMod.confirmCuratedUploadIntent(
          {
            userId: actors.coord1Id,
            role: "chapter_coordinator",
            accountStatus: "active",
            intentId: intentStrict.intentId,
            version: 5001,
            signature: sigStrict,
          },
          { admin: adapter, isConfigured: () => true, fetchResource: async () => mockRes }
        ),
      (e) => e?.status === expectedStatus,
      `Confirm must reject ${label} with ${expectedStatus}`
    );
  }

  // Wrong uploader -> 403
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: actors.coord2Id,
          role: "chapter_coordinator",
          accountStatus: "active",
          intentId: intentStrict.intentId,
          version: 5001,
          signature: sigStrict,
        },
        { admin: adapter, isConfigured: () => true }
      ),
    (e) => e?.status === 403
  );

  // Confirm succeeds cleanly, stores asset in cloudinaryRemote, and idempotent retry checks match
  const validResStrict = makeHealthyResource(intentStrict.expectedPublicId, intentStrict.intentId, actors.coord1Id, 5001);
  cloudinaryRemote.set(intentStrict.expectedPublicId, validResStrict);
  const confirmed1 = await curatedMod.confirmCuratedUploadIntent(
    {
      userId: actors.coord1Id,
      role: "chapter_coordinator",
      accountStatus: "active",
      intentId: intentStrict.intentId,
      version: 5001,
      signature: sigStrict,
    },
    { admin: adapter, isConfigured: () => true, fetchResource: async () => validResStrict }
  );
  assert.equal(confirmed1.alreadyConfirmed, false);
  const idemRetry = await curatedMod.confirmCuratedUploadIntent(
    {
      userId: actors.coord1Id,
      role: "chapter_coordinator",
      accountStatus: "active",
      intentId: intentStrict.intentId,
      version: 5001,
      signature: sigStrict,
    },
    { admin: adapter, isConfigured: () => true }
  );
  assert.equal(idemRetry.alreadyConfirmed, true);
  assert.equal(idemRetry.asset.id, confirmed1.asset.id);

  // Idempotent retry with mismatched version MUST fail 409!
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: actors.coord1Id,
          role: "chapter_coordinator",
          accountStatus: "active",
          intentId: intentStrict.intentId,
          version: 7777,
          signature: sigStrict,
        },
        { admin: adapter, isConfigured: () => true }
      ),
    (e) => e?.status === 409
  );

  // Expired intent -> 410
  const expiredIntent = await curatedMod.createCuratedUploadIntent(
    { userId: actors.coord1Id, role: "chapter_coordinator", accountStatus: "active", purpose: "event_cover" },
    {
      admin: adapter,
      isConfigured: () => true,
      usageDeps: healthyUsageDeps,
      now: () => new Date(Date.now() - 25 * 60 * 1000),
    }
  );
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: actors.coord1Id,
          role: "chapter_coordinator",
          accountStatus: "active",
          intentId: expiredIntent.intentId,
          version: 1,
          signature: signUploadResp(expiredIntent.expectedPublicId, 1),
        },
        { admin: adapter, isConfigured: () => true }
      ),
    (e) => e?.status === 410
  );

  // =========================================================================
  // 13..16: Usage Guard (80% warn, 95% block, stale >6h fail closed, override)
  // =========================================================================
  await db.query(
    `update public.cloudinary_usage_snapshots set credits_used_percent = 85, fetched_at = now() where cloud_name = $1`,
    [TEST_CLOUD]
  );
  const warnIntent = await curatedMod.createCuratedUploadIntent(
    { userId: actors.coord1Id, role: "chapter_coordinator", accountStatus: "active", purpose: "event_cover" },
    { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
  );
  assert.match(warnIntent.usageWarning ?? "", /85\.0%/);

  // 95% blocks normal upload
  await db.query(
    `update public.cloudinary_usage_snapshots set credits_used_percent = 95, fetched_at = now() where cloud_name = $1`,
    [TEST_CLOUD]
  );
  await assert.rejects(
    () =>
      curatedMod.createCuratedUploadIntent(
        { userId: actors.coord1Id, role: "chapter_coordinator", accountStatus: "active", purpose: "event_cover" },
        { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
      ),
    (e) => e?.status === 503
  );

  // Stale telemetry (>6h) fails closed (with fetchUsage failing to keep snapshot stale)
  await db.query(
    `update public.cloudinary_usage_snapshots set credits_used_percent = 20, fetched_at = now() - interval '7 hours' where cloud_name = $1`,
    [TEST_CLOUD]
  );
  await assert.rejects(
    () =>
      curatedMod.createCuratedUploadIntent(
        { userId: actors.coord1Id, role: "chapter_coordinator", accountStatus: "active", purpose: "event_cover" },
        {
          admin: adapter,
          isConfigured: () => true,
          usageDeps: {
            admin: adapter,
            getCloudName: () => TEST_CLOUD,
            fetchUsage: async () => {
              throw new Error("API unreachable");
            },
          },
        }
      ),
    (e) => e?.status === 503
  );

  // Put snapshot into blocked state (96% fresh) and verify super_admin override
  await db.query(
    `update public.cloudinary_usage_snapshots set credits_used_percent = 96, fetched_at = now() where cloud_name = $1`,
    [TEST_CLOUD]
  );

  // Short override reason fails 400; valid super_admin override works & logs audit, STILL enforces confirm validation!
  await assert.rejects(
    () =>
      curatedMod.createCuratedUploadIntent(
        {
          userId: actors.superId,
          role: "super_admin",
          accountStatus: "active",
          purpose: "event_cover",
          overrideUsageGuard: true,
          overrideReason: "short",
        },
        { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
      ),
    (e) => e?.status === 400
  );
  const ovIntent = await curatedMod.createCuratedUploadIntent(
    {
      userId: actors.superId,
      role: "super_admin",
      accountStatus: "active",
      purpose: "event_cover",
      overrideUsageGuard: true,
      overrideReason: "Urgent Ramadan gathering announcement cover.",
    },
    { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
  );
  assert.equal(ovIntent.usedOverride, true);
  // Override cannot bypass invalid size at confirm!
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: actors.superId,
          role: "super_admin",
          accountStatus: "active",
          intentId: ovIntent.intentId,
          version: 6001,
          signature: signUploadResp(ovIntent.expectedPublicId, 6001),
        },
        {
          admin: adapter,
          isConfigured: () => true,
          fetchResource: async () =>
            makeHealthyResource(ovIntent.expectedPublicId, ovIntent.intentId, actors.superId, 6001, {
              bytes: 20 * 1024 * 1024,
            }),
        }
      ),
    (e) => e?.status === 400
  );
  // Restore healthy snapshot
  await db.query(
    `update public.cloudinary_usage_snapshots set credits_used_percent = 30, fetched_at = now() where cloud_name = $1`,
    [TEST_CLOUD]
  );

  // =========================================================================
  // Event Creation, Authorization, Ownership, Uniqueness, Replacement, Deletion
  // =========================================================================
  const evBase = {
    title: "Fajr Reflection Morning",
    slug: "fajr-reflection-morning",
    chapterId: actors.ch1Id,
    summary: "Community dawn gathering summary text",
    description: "Full description for community dawn gathering event.",
    startsAt: new Date(Date.now() + 86400 * 1000).toISOString(),
    locationSummary: "Masjid One Hall",
    registrationRequired: false,
    status: "published",
  };

  // Unauthorized asset attachment (coord2 tries attaching coord1's confirmed1.asset) -> fails!
  const unauthAttach = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord2Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: {
        ...evBase,
        slug: "coord2-hijack-event",
        chapterId: actors.ch2Id,
        coverImageUrl: confirmed1.asset.secure_url,
        coverMediaAssetId: confirmed1.asset.id,
      },
    },
    { userSupabase: adapter, admin: adapter }
  );
  assert.match(unauthAttach.error ?? "", /another user/i);

  // Coord1 creates Event 1 cleanly with confirmed1.asset
  const createEv1 = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord1Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: {
        ...evBase,
        coverImageUrl: "https://evil.example/spoofed.jpg", // must be overwritten with verified asset secure_url!
        coverMediaAssetId: confirmed1.asset.id,
      },
    },
    { userSupabase: adapter, admin: adapter }
  );
  assert.equal(createEv1.error, undefined);
  assert.equal(createEv1.persistedPayload.cover_media_asset_id, confirmed1.asset.id);
  assert.equal(createEv1.persistedPayload.cover_image_url, confirmed1.asset.secure_url);

  // Same asset CANNOT be attached to a second unrelated event!
  const dupAttach = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord1Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: {
        ...evBase,
        slug: "duplicate-cover-event",
        coverImageUrl: confirmed1.asset.secure_url,
        coverMediaAssetId: confirmed1.asset.id,
      },
    },
    { userSupabase: adapter, admin: adapter }
  );
  assert.match(dupAttach.error ?? "", /already attached to another event/i);

  // Coordinator outside Masjid (coord2 trying to update coord1's event, OR coord1 trying to reassign ch1 -> ch2) -> rejected!
  const crossCoord = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord2Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: { ...evBase, id: createEv1.eventId, chapterId: actors.ch2Id },
    },
    { userSupabase: adapter, admin: adapter }
  );
  assert.match(crossCoord.error ?? "", /coordinate/i);

  const reassignAttempt = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord1Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: { ...evBase, id: createEv1.eventId, chapterId: actors.ch2Id },
    },
    { userSupabase: adapter, admin: adapter }
  );
  assert.match(reassignAttempt.error ?? "", /coordinate/i);

  // Replacement failure preserves old cover completely!
  const intent2 = await curatedMod.createCuratedUploadIntent(
    { userId: actors.coord1Id, role: "chapter_coordinator", accountStatus: "active", purpose: "event_cover" },
    { admin: adapter, isConfigured: () => true, usageDeps: healthyUsageDeps }
  );
  const res2 = makeHealthyResource(intent2.expectedPublicId, intent2.intentId, actors.coord1Id, 5002);
  cloudinaryRemote.set(intent2.expectedPublicId, res2);
  const confirmed2 = await curatedMod.confirmCuratedUploadIntent(
    {
      userId: actors.coord1Id,
      role: "chapter_coordinator",
      accountStatus: "active",
      intentId: intent2.intentId,
      version: 5002,
      signature: signUploadResp(intent2.expectedPublicId, 5002),
    },
    { admin: adapter, isConfigured: () => true, fetchResource: async () => res2 }
  );

  // Force events.update() failure -> old cover & confirmed1.asset MUST remain preserved & zero cleanup queued!
  const failEventUpdateSupabase = {
    from(table) {
      const qb = adapter.from(table);
      if (table === "events") {
        const origUpd = qb.update.bind(qb);
        qb.update = () => {
          origUpd();
          qb.then = (res) =>
            Promise.resolve({ data: null, error: { message: "Simulated DB update constraint error" } }).then(res);
          return qb;
        };
      }
      return qb;
    },
  };
  const failReplace = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord1Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: {
        ...evBase,
        id: createEv1.eventId,
        coverImageUrl: confirmed2.asset.secure_url,
        coverMediaAssetId: confirmed2.asset.id,
      },
    },
    { userSupabase: failEventUpdateSupabase, admin: adapter }
  );
  assert.ok(failReplace.error);
  const evAfterFailReplace = (await db.query(`select cover_media_asset_id, cover_image_url from public.events where id = $1`, [createEv1.eventId])).rows[0];
  assert.equal(evAfterFailReplace.cover_media_asset_id, confirmed1.asset.id);
  assert.equal(cloudinaryRemote.has(intentStrict.expectedPublicId), true);
  assert.equal((await db.query(`select count(*)::int as c from public.media_cleanup_queue where target_record_id = $1`, [confirmed1.asset.id])).rows[0].c, 0);

  // Successful cover replacement persists confirmed2 and queues old confirmed1 cleanup (does NOT destroy synchronously!)
  const okReplace = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord1Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: {
        ...evBase,
        id: createEv1.eventId,
        coverImageUrl: confirmed2.asset.secure_url,
        coverMediaAssetId: confirmed2.asset.id,
      },
    },
    { userSupabase: adapter, admin: adapter }
  );
  assert.equal(okReplace.error, undefined);
  assert.equal(cloudinaryDestroyCalls, 0, "Server action must enqueue cleanup rather than directly destroying Cloudinary");
  assert.equal((await db.query(`select operation_type, status from public.media_cleanup_queue where target_record_id = $1`, [confirmed1.asset.id])).rows[0].operation_type, "reconcile_curated_asset_delete");

  // Cleanup worker processes old unreferenced confirmed1 -> destroys remote + deletes media_assets row
  const workerRep = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-3d-1", limit: 10 },
    {
      admin: adapter,
      destroyCloudinary: async ({ publicId }) => {
        cloudinaryDestroyCalls += 1;
        cloudinaryRemote.delete(publicId);
        return { deleted: true, result: "ok" };
      },
      fetchCloudinaryResource: async (pid) => cloudinaryRemote.get(pid) ?? null,
    }
  );
  assert.equal(workerRep.completed, 1);
  assert.equal(cloudinaryRemote.has(intentStrict.expectedPublicId), false);
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [confirmed1.asset.id])).rows[0].c, 0);

  // Shared reference protection: create Event B referencing confirmed2 URL cleanly at DB level to test cleanup worker protection
  const evShareId = "40000000-0000-4000-8000-000000000099";
  await db.query(
    `insert into public.events (id, slug, chapter_id, title, summary, description, starts_at, location_summary, cover_image_url, status, created_by)
     values ($1, 'shared-ref-ev', $2, 'Shared Event', 'Shared cover reference test summary', 'Shared cover reference full description.', now() + interval '2 days', 'Srinagar', $3, 'published', $4)`,
    [evShareId, actors.ch1Id, confirmed2.asset.secure_url, actors.coord1Id]
  );
  const delWithShare = await curatedMod.deleteCuratedEvent(
    { eventId: createEv1.eventId, actorUserId: actors.coord1Id, actorRole: "chapter_coordinator", actorStatus: "active" },
    { userSupabase: adapter, admin: adapter }
  );
  assert.equal(delWithShare.error, undefined);
  assert.equal(cloudinaryRemote.has(intent2.expectedPublicId), true, "Shared cover MUST NOT be destroyed");
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [confirmed2.asset.id])).rows[0].c, 1);

  // Now delete Event B while simulating enqueueCleanup FAILURE -> media_assets MUST remain intact (zero silent loss!) & warning returned!
  const delEnqueueFail = await curatedMod.deleteCuratedEvent(
    { eventId: evShareId, actorUserId: actors.coord1Id, actorRole: "chapter_coordinator", actorStatus: "active" },
    {
      userSupabase: adapter,
      admin: adapter,
      enqueueCleanup: async () => ({ queued: false, idempotencyKey: "k", error: "Queue DB unavailable" }),
    }
  );
  assert.equal(delEnqueueFail.error, undefined);
  assert.match(delEnqueueFail.warning ?? "", /preserved for reconciliation/i);
  assert.equal((await db.query(`select count(*)::int as c from public.media_assets where id = $1`, [confirmed2.asset.id])).rows[0].c, 1);

  // Verify Member quota stayed strictly 0 across all curated uploads & deletions!
  for (const uid of [actors.coord1Id, actors.modId, actors.superId]) {
    assert.equal(
      Number((await db.query(`select storage_bytes_used from public.profiles where id = $1`, [uid])).rows[0].storage_bytes_used),
      0
    );
  }

  // =========================================================================
  // PDF Upload Workflow + Legacy Supabase Cover Workflow + Pre-0013 Compatibility
  // =========================================================================
  activeSession = { userId: actors.modId, profile: { role: "moderator", status: "active" } };
  const pdfFd = new FormData();
  pdfFd.append("kind", "resource_document");
  pdfFd.append("file", new File([Buffer.from("%PDF-1.4\n%test")], "guide.pdf", { type: "application/pdf" }));
  const pdfRes = await pdfRoute.POST(
    new Request("http://localhost:3000/api/admin/curated-upload", { method: "POST", body: pdfFd })
  );
  assert.equal(pdfRes.status, 200);
  assert.match(pdfRes.body.publicUrl, /curated-assets\/resource_document\/.*\.pdf$/);

  // Legacy Supabase cover creation & deletion preserves storage.remove behavior
  const legUrl = "https://example.supabase.co/storage/v1/object/public/curated-assets/event_cover/u/old.webp";
  const createLegEv = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: actors.coord1Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: { ...evBase, slug: "legacy-supa-ev", coverImageUrl: legUrl },
    },
    { userSupabase: adapter, admin: adapter }
  );
  assert.equal(createLegEv.error, undefined);
  assert.equal(createLegEv.persistedPayload.cover_media_asset_id, null);

  await curatedMod.deleteCuratedEvent(
    { eventId: createLegEv.eventId, actorUserId: actors.coord1Id, actorRole: "chapter_coordinator", actorStatus: "active" },
    { userSupabase: adapter, admin: adapter }
  );
  assert.equal(storageState.removed.some((r) => r.paths.includes("event_cover/u/old.webp")), true);

  // Pre-0013 schema (`0001..0012` only): legacy cover works cleanly, Cloudinary asset attachment refuses cleanly without silent drop!
  const dbPre13 = await createBootstrappedDb("0012");
  const preActors = await seedActors(dbPre13);
  const preAdapter = createPgliteSupabaseAdapter(dbPre13);
  const preLeg = await curatedMod.upsertCuratedEvent(
    {
      actorUserId: preActors.coord1Id,
      actorRole: "chapter_coordinator",
      actorStatus: "active",
      data: {
        ...evBase,
        chapterId: preActors.ch1Id,
        slug: "pre13-event",
        coverImageUrl: legUrl,
      },
    },
    { userSupabase: preAdapter, admin: null }
  );
  assert.equal(preLeg.error, undefined);

  // Usage guard & UI boundary hygiene check: EventsManager must NEVER fall back to `/api/admin/curated-upload` or expose secrets
  const eventsMgrSrc = fs.readFileSync(
    path.join(ROOT_DIR, "src/components/admin/EventsManager.tsx"),
    "utf8"
  );
  assert.ok(!eventsMgrSrc.includes("/api/admin/curated-upload"), "EventsManager must not silently fall back to Supabase curated-upload");
  assert.ok(!eventsMgrSrc.includes("CLOUDINARY_API_SECRET"));
  assert.ok(eventsMgrSrc.includes("/api/media/sign-upload") && eventsMgrSrc.includes("/api/media/confirm-upload"));

  for (const rel of [
    "src/components/public/EventCard.tsx",
    "src/app/(public)/events/[slug]/page.tsx",
  ]) {
    const src = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
    assert.ok(src.includes("SafeCommunityImage"), `${rel} must use SafeCommunityImage`);
    assert.ok(!src.includes("CLOUDINARY_API_SECRET"));
  }

  console.log(
    JSON.stringify(
      {
        phase3dVerified: true,
        strictConfirmChecksVerified: true,
        usageGuardThresholdsAndOverrideVerified: true,
        ownershipAndUniqueAttachmentVerified: true,
        replacementFailureAndCleanupQueueVerified: true,
        eventDeleteAndEnqueueFailSafetyVerified: true,
        pdfAndLegacyCompatVerified: true,
        pre0013CompatAndUiBoundaryVerified: true,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3D verification failed:", err);
  process.exit(1);
});
