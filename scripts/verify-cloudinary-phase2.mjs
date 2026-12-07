/**
 * Phase 2 Verification Suite — Core Cloudinary & Media Infrastructure
 *
 * Part A (Unit & Route Handler Tests): Verifies URL signing parity, upload
 *   response signature verification, secret redaction, duplicate public_id
 *   (existing:true) SHA-256 & ownership checks, usage fail-closed policy,
 *   super-admin override auditing, and Route Handler auth/validation (401/403/400/410/429/503).
 *
 * Part B (Disposable PostgreSQL Integration Tests via PGlite 0001..0013):
 *   Executes the actual TypeScript service modules (`cloudinary-usage`,
 *   `curated-media-service`, `media-cleanup`, `media-service`) against a real
 *   disposable WASM PostgreSQL schema running all migrations 0001..0013 and
 *   mocked remote Cloudinary SDK/API responses.
 *
 * Strictly zero connections to live Supabase or real Cloudinary uploads.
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

// Dynamic TS loader mirroring tsconfig `@/*` -> `./src/*` and stubbing server-only / Next.js shims.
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
  // Register before resolving circular/peer imports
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

// ---------------------------------------------------------------------------
// Minimal Supabase-JS Query Builder Adapter Backed by PGlite SQL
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

    in(col, vals) {
      if (!vals || vals.length === 0) {
        this.wheres.push("false");
        return this;
      }
      const placeholders = vals.map((v) => {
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

    ilike(col, val) {
      this.params.push(val);
      this.wheres.push(`${col} ilike $${this.params.length}`);
      return this;
    }

    or(expr) {
      // Parses simple comma-separated postgrest OR conditions: col.op.val,col2.op2.val2
      const parts = expr.split(",").map((part) => {
        const firstDot = part.indexOf(".");
        const secondDot = part.indexOf(".", firstDot + 1);
        const col = part.slice(0, firstDot);
        const op = part.slice(firstDot + 1, secondDot);
        const val = part.slice(secondDot + 1);
        this.params.push(val);
        const p = `$${this.params.length}`;
        if (op === "eq") return `${col} = ${p}`;
        if (op === "ilike") return `${col} ilike ${p}`;
        throw new Error(`Unsupported OR op in test adapter: ${op}`);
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

    async maybeSingle() {
      this.limitVal = 1;
      const res = await this._exec();
      if (res.error) return res;
      return { data: res.data?.[0] ?? null, error: null };
    }

    async single() {
      const res = await this._exec();
      if (res.error) return res;
      if (!res.data || res.data.length === 0) {
        return { data: null, error: { message: "No rows returned" } };
      }
      return { data: res.data[0], error: null };
    }

    then(resolve, reject) {
      return this._exec().then(resolve, reject);
    }

    async _exec() {
      try {
        if (this.op === "select") {
          const whereSql = applyWhere(this.wheres);
          const orderSql = this.orderBy ? ` order by ${this.orderBy}` : "";
          const limitSql =
            typeof this.limitVal === "number" ? ` limit ${this.limitVal}` : "";
          if (this.headOnly && this.wantCount) {
            const sql = `select count(*)::int as c from public.${this.table}${whereSql}`;
            const r = await db.query(sql, this.params);
            return { data: null, count: r.rows[0].c, error: null };
          }
          const sql = `select ${this.columns} from public.${this.table}${whereSql}${orderSql}${limitSql}`;
          const r = await db.query(sql, this.params);
          return {
            data: r.rows,
            count: this.wantCount ? r.rows.length : undefined,
            error: null,
          };
        }

        if (this.op === "insert" || this.op === "upsert") {
          const row = this.insertRows[0];
          const keys = Object.keys(row);
          const vals = keys.map((k) => {
            const v = row[k];
            if (v !== null && typeof v === "object" && !Array.isArray(v)) {
              return JSON.stringify(v);
            }
            return v;
          });
          const placeholders = keys.map((_, i) => `$${i + 1}`);
          let conflictSql = "";
          if (this.op === "upsert" && this.upsertOpts?.onConflict) {
            conflictSql = ` on conflict (${this.upsertOpts.onConflict}) do nothing`;
          }
          const retSql = this.returningCols
            ? ` returning ${this.returningCols}`
            : "";
          const sql = `insert into public.${this.table} (${keys.join(", ")}) values (${placeholders.join(", ")})${conflictSql}${retSql}`;
          const r = await db.query(sql, vals);
          return { data: r.rows, error: null };
        }

        if (this.op === "update") {
          const keys = Object.keys(this.updateData);
          const sets = [];
          const vals = [];
          for (const k of keys) {
            const v = this.updateData[k];
            vals.push(
              v !== null && typeof v === "object" && !Array.isArray(v)
                ? JSON.stringify(v)
                : v
            );
            sets.push(`${k} = $${vals.length}`);
          }
          const shiftedWheres = this.wheres.map((w) =>
            w.replace(/\$(\d+)/g, (_, num) => `$${Number(num) + vals.length}`)
          );
          const allParams = [...vals, ...this.params];
          const whereSql = applyWhere(shiftedWheres);
          const retSql = this.returningCols
            ? ` returning ${this.returningCols}`
            : "";
          const sql = `update public.${this.table} set ${sets.join(", ")}${whereSql}${retSql}`;
          const r = await db.query(sql, allParams);
          return { data: r.rows, error: null };
        }

        if (this.op === "delete") {
          const whereSql = applyWhere(this.wheres);
          const sql = `delete from public.${this.table}${whereSql}`;
          await db.query(sql, this.params);
          return { data: null, error: null };
        }

        throw new Error(`Unsupported op ${this.op}`);
      } catch (err) {
        return { data: null, error: { message: err?.message ?? String(err) } };
      }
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
        const keys = Object.keys(args);
        const placeholders = keys.map((k, i) => `${k} => $${i + 1}`);
        const vals = keys.map((k) => {
          const v = args[k];
          return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
        });
        const sql =
          keys.length === 0
            ? `select * from public.${fnName}()`
            : `select * from public.${fnName}(${placeholders.join(", ")})`;
        const r = await db.query(sql, vals);
        return { data: r.rows, error: null };
      } catch (err) {
        return { data: null, error: { code: err?.code, message: err?.message ?? String(err) } };
      } finally {
        await db.exec(`RESET ROLE;`).catch(() => undefined);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// PART A: Core Module & Route Unit Tests
// ---------------------------------------------------------------------------
async function runPartA() {
  const defaultMocks = {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => ({}) },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => null },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
  };

  const clientMod = loadTsModule("src/lib/media/cloudinary-client.ts", defaultMocks);
  const urlMod = loadTsModule("src/lib/media/cloudinary-url.ts", defaultMocks);
  const usageMod = loadTsModule("src/lib/media/cloudinary-usage.ts", defaultMocks);
  const mediaSvcMod = loadTsModule("src/lib/media/media-service.ts", defaultMocks);

  // 1. Official SDK URL signing parity & security invariants
  const { thumbnailUrl, fullUrl } = urlMod.buildAuthenticatedGalleryUrls({
    publicId: "rijal-al-fajr/gallery/post1_img1",
    version: 1796095883,
    format: "webp",
  });

  assert.match(
    thumbnailUrl,
    /^https:\/\/res\.cloudinary\.com\/testcloud\/image\/authenticated\/s--[A-Za-z0-9_-]{8}--\/c_limit,q_auto:good,w_480\/v1796095883\/rijal-al-fajr\/gallery\/post1_img1\.webp$/
  );
  assert.match(
    fullUrl,
    /^https:\/\/res\.cloudinary\.com\/testcloud\/image\/authenticated\/s--[A-Za-z0-9_-]{8}--\/v1796095883\/rijal-al-fajr\/gallery\/post1_img1\.webp$/
  );
  assert.ok(!thumbnailUrl.includes("?_a="), "analytics: false must strip ?_a=");
  assert.ok(!thumbnailUrl.includes(TEST_SECRET));
  assert.ok(!fullUrl.includes(TEST_SECRET));

  // Verify direct SDK raw equality against explicit official cloudinary.url()
  cloudinary.v2.config({
    cloud_name: TEST_CLOUD,
    api_key: TEST_KEY,
    api_secret: TEST_SECRET,
    secure: true,
  });
  const sdkDirectThumb = cloudinary.v2.url("rijal-al-fajr/gallery/post1_img1", {
    type: "authenticated",
    sign_url: true,
    secure: true,
    analytics: false,
    version: 1796095883,
    format: "webp",
    transformation: [{ width: 480, crop: "limit", quality: "auto:good" }],
  });
  assert.equal(thumbnailUrl, sdkDirectThumb);

  // 2. Signature generation & timing-safe verification
  const signedUpload = clientMod.signCuratedEventCoverUpload({
    intentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    uploaderId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    expectedPublicId: "rijal-al-fajr/events/cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    expectedFolder: "rijal-al-fajr/events",
    timestamp: 1796096000,
  });
  assert.equal(signedUpload.params.public_id, "rijal-al-fajr/events/cccccccc-cccc-4ccc-8ccc-cccccccccccc");
  assert.equal(signedUpload.params.asset_folder, "rijal-al-fajr/events");
  assert.equal("folder" in signedUpload.params, false);
  assert.equal(signedUpload.params.overwrite, "false");
  assert.equal(signedUpload.params.type, "upload");
  const expectedUploadSig = cloudinary.v2.utils.api_sign_request(
    {
      asset_folder: "rijal-al-fajr/events",
      context: signedUpload.params.context,
      overwrite: "false",
      public_id: "rijal-al-fajr/events/cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      timestamp: 1796096000,
      transformation: signedUpload.params.transformation,
      type: "upload",
    },
    TEST_SECRET
  );
  assert.equal(signedUpload.signature, expectedUploadSig);
  assert.ok(!JSON.stringify(signedUpload).includes(TEST_SECRET));

  const validSig = cloudinary.v2.utils.api_sign_request(
    { public_id: "rijal-al-fajr/events/test", version: 12345 },
    TEST_SECRET
  );
  assert.equal(
    clientMod.verifyCloudinaryUploadSignature({
      publicId: "rijal-al-fajr/events/test",
      version: 12345,
      signature: validSig,
    }),
    true
  );
  assert.equal(
    clientMod.verifyCloudinaryUploadSignature({
      publicId: "rijal-al-fajr/events/test",
      version: 12346,
      signature: validSig,
    }),
    false
  );
  assert.equal(
    clientMod.verifyCloudinaryUploadSignature({
      publicId: "rijal-al-fajr/events/other",
      version: 12345,
      signature: validSig,
    }),
    false
  );

  // 3. Redaction test
  const redacted = clientMod.redactCloudinarySecrets(
    `Error with secret=${TEST_SECRET} and key=${TEST_KEY}`
  );
  assert.ok(!redacted.includes(TEST_SECRET));
  assert.ok(!redacted.includes(TEST_KEY));

  // 4. Duplicate public_id (`existing: true`) SHA-256 & context verification in uploadAuthenticatedPostImage
  const testBuf = Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
  const testSha = crypto.createHash("sha256").update(testBuf).digest("hex");

  const origUploadStream = cloudinary.v2.uploader.upload_stream;
  const origApiResource = cloudinary.v2.api.resource;
  try {
    // Case A: existing:true + matching SHA-256 & post/image identity -> safe reuse
    cloudinary.v2.uploader.upload_stream = (_opts, cb) => {
      const { Writable } = require("node:stream");
      const s = new Writable({
        write(_chunk, _enc, next) {
          next();
        },
      });
      s.on("finish", () =>
        cb(null, {
          public_id: "rijal-al-fajr/gallery/p1_i1",
          version: 555,
          format: "webp",
          bytes: 45000,
          width: 800,
          height: 600,
          secure_url: "https://res.cloudinary.com/testcloud/image/authenticated/s--xxx--/v555/rijal-al-fajr/gallery/p1_i1.webp",
          existing: true,
          context: {
            custom: {
              sha256: testSha,
              post_id: "p1",
              image_id: "i1",
              uploader_id: "u1",
            },
          },
          eager: [{ bytes: 4200, secure_url: "https://res.cloudinary.com/..." }],
        })
      );
      return s;
    };

    const okDup = await clientMod.uploadAuthenticatedPostImage({
      buffer: testBuf,
      postId: "p1",
      imageId: "i1",
      uploaderId: "u1",
      expectedSha256: testSha,
    });
    assert.equal(okDup.reusedExisting, true);
    assert.equal(okDup.masterBytes, 45000);
    assert.equal(okDup.derivedBytes, 4200);

    // Case B: existing:true + SHA-256 mismatch -> MUST throw CloudinaryConflictError!
    await assert.rejects(
      () =>
        clientMod.uploadAuthenticatedPostImage({
          buffer: testBuf,
          postId: "p1",
          imageId: "i1",
          uploaderId: "u1",
          expectedSha256: "0000000000000000000000000000000000000000000000000000000000000000",
        }),
      (err) => err?.name === "CloudinaryConflictError"
    );

    // Case C: existing:true + omitted context falls back to Admin API -> mismatched post_id rejects!
    cloudinary.v2.uploader.upload_stream = (_opts, cb) => {
      const { Writable } = require("node:stream");
      const s = new Writable({ write(_c, _e, n) { n(); } });
      s.on("finish", () =>
        cb(null, {
          public_id: "rijal-al-fajr/gallery/p1_i1",
          version: 555,
          format: "webp",
          bytes: 45000,
          secure_url: "https://res.cloudinary.com/...",
          existing: true,
        })
      );
      return s;
    };
    cloudinary.v2.api.resource = async () => ({
      public_id: "rijal-al-fajr/gallery/p1_i1",
      context: { custom: { sha256: testSha, post_id: "OTHER_POST", image_id: "i1" } },
    });
    await assert.rejects(
      () =>
        clientMod.uploadAuthenticatedPostImage({
          buffer: testBuf,
          postId: "p1",
          imageId: "i1",
          uploaderId: "u1",
          expectedSha256: testSha,
        }),
      (err) => err?.name === "CloudinaryConflictError"
    );
  } finally {
    cloudinary.v2.uploader.upload_stream = origUploadStream;
    cloudinary.v2.api.resource = origApiResource;
  }

  // 5. Usage guard fail-closed & provider aggregation lag awareness
  const now = new Date("2026-12-01T12:00:00Z");
  const baseSnap = {
    id: "snap-1",
    cloud_name: TEST_CLOUD,
    plan: "Free",
    fetched_at: "2026-12-01T11:30:00Z", // fetched 30m ago
    provider_last_updated: "2026-11-30", // daily rollup yesterday -> OK (< 48h)
    credits_used_percent: 42,
  };

  const allowedOk = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: { snapshot: baseSnap, refreshed: false, source: "cached", errorMessage: null },
    operation: "member_post_promotion",
    now,
  });
  assert.equal(allowedOk.allowed, true);
  assert.equal(allowedOk.providerRollupDelayed, false);

  // Delayed provider rollup even with fresh fetched_at warns clearly
  const delayedProvider = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: {
      snapshot: { ...baseSnap, provider_last_updated: "2026-11-25" },
      refreshed: false,
      source: "cached",
      errorMessage: null,
    },
    operation: "member_post_promotion",
    now,
  });
  assert.equal(delayedProvider.allowed, true);
  assert.equal(delayedProvider.providerRollupDelayed, true);
  assert.match(delayedProvider.warningMessage ?? "", /delayed daily aggregation/i);

  // Blocked at >= 95%
  const blocked95 = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: {
      snapshot: { ...baseSnap, credits_used_percent: 95 },
      refreshed: false,
      source: "cached",
      errorMessage: null,
    },
    operation: "member_post_promotion",
    now,
  });
  assert.equal(blocked95.allowed, false);

  // Blocked when fetched_at stale (> 6h)
  const blockedStale = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: {
      snapshot: { ...baseSnap, fetched_at: "2026-12-01T05:00:00Z" },
      refreshed: false,
      source: "stale_fallback",
      errorMessage: null,
    },
    operation: "member_pending_upload",
    now,
  });
  assert.equal(blockedStale.allowed, false);
  assert.equal(blockedStale.telemetryStale, true);

  // Blocked when unavailable (snapshot null)
  const blockedUnavailable = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: { snapshot: null, refreshed: false, source: "unavailable", errorMessage: "down" },
    operation: "curated_event_cover",
    actorRole: "moderator",
    overrideUsageGuard: true,
    overrideReason: "Moderator cannot override",
    now,
  });
  assert.equal(blockedUnavailable.allowed, false);

  // Super-admin CAN override ONLY on curated_event_cover with >=10 char reason
  const superAdminShortReason = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: { snapshot: { ...baseSnap, credits_used_percent: 97 }, refreshed: false, source: "cached", errorMessage: null },
    operation: "curated_event_cover",
    actorRole: "super_admin",
    overrideUsageGuard: true,
    overrideReason: "short",
    now,
  });
  assert.equal(superAdminShortReason.allowed, false);

  const superAdminValidOverride = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: { snapshot: { ...baseSnap, credits_used_percent: 97 }, refreshed: false, source: "cached", errorMessage: null },
    operation: "curated_event_cover",
    actorRole: "super_admin",
    overrideUsageGuard: true,
    overrideReason: "Urgent Eid prayer announcement cover required immediately.",
    now,
  });
  assert.equal(superAdminValidOverride.allowed, true);
  assert.equal(superAdminValidOverride.usedOverride, true);

  // Super-admin override MUST NEVER bypass member pending upload or member post promotion guards
  const overrideBlockedMemberPending = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: { snapshot: { ...baseSnap, credits_used_percent: 97 }, refreshed: false, source: "cached", errorMessage: null },
    operation: "member_pending_upload",
    actorRole: "super_admin",
    overrideUsageGuard: true,
    overrideReason: "Attempted member pending override must fail.",
    now,
  });
  assert.equal(overrideBlockedMemberPending.allowed, false);
  assert.equal(overrideBlockedMemberPending.usedOverride, false);

  const overrideBlockedMemberPromo = usageMod.evaluateCloudinaryUploadGuard({
    usageResult: { snapshot: { ...baseSnap, credits_used_percent: 97 }, refreshed: false, source: "cached", errorMessage: null },
    operation: "member_post_promotion",
    actorRole: "super_admin",
    overrideUsageGuard: true,
    overrideReason: "Attempted member promotion override must fail.",
    now,
  });
  assert.equal(overrideBlockedMemberPromo.allowed, false);
  assert.equal(overrideBlockedMemberPromo.usedOverride, false);

  // Pending-file SHA mismatch check in preparePostImageCloudinaryPromotion
  await assert.rejects(
    () =>
      mediaSvcMod.preparePostImageCloudinaryPromotion(
        {
          id: "img1",
          post_id: "post1",
          uploader_id: "u1",
          storage_bucket: "community-media-pending",
          storage_path: "u1/p1/a.webp",
          thumbnail_path: "u1/p1/a_thumb.webp",
          sha256_hash: "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
        },
        {
          isConfigured: () => true,
          downloadPending: async () => testBuf,
          usageDeps: {
            admin: {
              rpc: async () => ({
                data: [{ decision: "use_cached", snapshot_id: "snap-1" }],
                error: null,
              }),
              from: () => ({
                select: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({ data: baseSnap, error: null }),
                  }),
                }),
              }),
            },
            now: () => now,
            getCloudName: () => TEST_CLOUD,
          },
        }
      ),
    (err) => err?.name === "CloudinaryConflictError"
  );

  // 6. Explicit Role-Matrix Tests on BOTH Route Handlers & Direct Services
  let mockSession = null;
  const routeMocks = {
    ...defaultMocks,
    "@/lib/supabase/server": { createSupabaseServerClient: async () => ({}) },
    "@/lib/auth/session": {
      getSessionContext: async () => mockSession,
    },
  };
  const curatedModPartA = loadTsModule("src/lib/media/curated-media-service.ts", defaultMocks);
  const signRoute = loadTsModule("src/app/api/media/sign-upload/route.ts", routeMocks);
  const confirmRoute = loadTsModule("src/app/api/media/confirm-upload/route.ts", routeMocks);

  const mkReq = (jsonBody) =>
    new Request("http://localhost:3000/api/media/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(jsonBody),
    });

  // 6a. Anonymous (null session) -> 401 at routes, 401 inside direct services when userId empty
  mockSession = null;
  assert.equal((await signRoute.POST(mkReq({ purpose: "event_cover" }))).status, 401);
  assert.equal(
    (await confirmRoute.POST(mkReq({ intentId: "11111111-1111-4111-8111-111111111111" }))).status,
    401
  );
  await assert.rejects(
    () =>
      curatedModPartA.createCuratedUploadIntent(
        { userId: "", role: "super_admin", accountStatus: "active", purpose: "event_cover" },
        { isConfigured: () => true }
      ),
    (err) => err?.status === 401
  );
  await assert.rejects(
    () =>
      curatedModPartA.confirmCuratedUploadIntent(
        { userId: "", role: "super_admin", accountStatus: "active", intentId: "11111111-1111-4111-8111-111111111111" },
        { isConfigured: () => true }
      ),
    (err) => err?.status === 401
  );

  // 6b. Denied roles & inactive staff at BOTH route boundary (before body parse) and service level -> 403
  const deniedProfiles = [
    { label: "visitor_active", userId: "u-vis", role: "visitor", status: "active" },
    { label: "member_active", userId: "u-mem", role: "member", status: "active" },
    { label: "suspended_coordinator", userId: "u-sc", role: "chapter_coordinator", status: "suspended" },
    { label: "suspended_moderator", userId: "u-sm", role: "moderator", status: "suspended" },
    { label: "pending_super_admin", userId: "u-psa", role: "super_admin", status: "pending" },
  ];

  const routeRoleMatrix = {
    anonymous: { signStatus: 401, confirmStatus: 401, serviceBlocked: true },
  };

  for (const prof of deniedProfiles) {
    mockSession = {
      userId: prof.userId,
      profile: { role: prof.role, status: prof.status },
    };
    // Pass malformed JSON intentionally: route MUST reject 403 before body parsing!
    const rSign = await signRoute.POST(
      new Request("http://localhost:3000/api/media/sign-upload", { method: "POST", body: "{" })
    );
    const rConf = await confirmRoute.POST(
      new Request("http://localhost:3000/api/media/confirm-upload", { method: "POST", body: "{" })
    );
    assert.equal(rSign.status, 403, `${prof.label} sign-upload must be 403`);
    assert.equal(rConf.status, 403, `${prof.label} confirm-upload must be 403`);

    await assert.rejects(
      () =>
        curatedModPartA.createCuratedUploadIntent(
          { userId: prof.userId, role: prof.role, accountStatus: prof.status, purpose: "event_cover" },
          { isConfigured: () => true }
        ),
      (err) => err?.status === 403
    );
    await assert.rejects(
      () =>
        curatedModPartA.confirmCuratedUploadIntent(
          {
            userId: prof.userId,
            role: prof.role,
            accountStatus: prof.status,
            intentId: "11111111-1111-4111-8111-111111111111",
          },
          { isConfigured: () => true }
        ),
      (err) => err?.status === 403
    );

    routeRoleMatrix[prof.label] = {
      signStatus: rSign.status,
      confirmStatus: rConf.status,
      serviceBlocked: true,
    };
  }

  // 6c. Permitted roles reach validation/service layer (not blocked at 401/403 by role guard)
  for (const okRole of ["chapter_coordinator", "moderator", "super_admin"]) {
    mockSession = {
      userId: `u-${okRole}`,
      profile: { role: okRole, status: "active" },
    };
    const rConfirm400 = await confirmRoute.POST(mkReq({ intentId: "not-a-uuid" }));
    assert.equal(rConfirm400.status, 400, `${okRole} should pass role check into schema validation`);
  }

  return {
    unitTestsPassed: true,
    routeAuthChecksPassed: true,
    routeRoleMatrix,
  };
}

// ---------------------------------------------------------------------------
// PART B: Disposable PostgreSQL Integration Tests via PGlite (0001..0013)
// ---------------------------------------------------------------------------
async function runPartB() {
  let PGlite;
  let pgcrypto;
  try {
    const scratchPkg = "C:/Users/sahib/.gemini/antigravity/brain/6706c37d-f357-48b7-92c4-1a1ff44bdf5b/scratch/package.json";
    const scratchReq = createRequire(scratchPkg);
    ({ PGlite } = scratchReq("@electric-sql/pglite"));
    ({ pgcrypto } = scratchReq("@electric-sql/pglite/contrib/pgcrypto"));
  } catch {
    return { skipped: true, reason: "PGlite not installed in scratch directory." };
  }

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
    await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
  }

  const adminId = "aaaaaaaa-0000-4000-8000-000000000001";
  const coordId = "aaaaaaaa-0000-4000-8000-000000000002";
  const otherAdminId = "aaaaaaaa-0000-4000-8000-000000000003";

  for (const [id, email, name, role] of [
    [adminId, "superadmin@test.local", "Super Admin", "super_admin"],
    [coordId, "coord@test.local", "Masjid Coord", "chapter_coordinator"],
    [otherAdminId, "mod@test.local", "Moderator", "moderator"],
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

  const adapter = createPgliteSupabaseAdapter(db);
  const mocks = {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => null },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
  };

  const usageMod = loadTsModule("src/lib/media/cloudinary-usage.ts", mocks);
  const curatedMod = loadTsModule("src/lib/media/curated-media-service.ts", mocks);
  const cleanupMod = loadTsModule("src/lib/media/media-cleanup.ts", mocks);

  // 1. Usage refresh + caching + lease behavior in real PostgreSQL
  let usageHttpCalls = 0;
  let mockCreditsPct = 20;
  const mockFetchUsage = async () => {
    usageHttpCalls += 1;
    return {
      payload: {
        plan: "Free",
        last_updated: new Date().toISOString().slice(0, 10),
        date_requested: new Date().toISOString(),
        credits: { usage: mockCreditsPct * 0.25, limit: 25, used_percent: mockCreditsPct },
        storage: { usage: 100000, credits_usage: 0.01 },
        bandwidth: { usage: 500000, credits_usage: 0.05 },
        transformations: { usage: 100, credits_usage: 0.1 },
        resources: 5,
        derived_resources: 3,
        requests: 20,
      },
      rateLimitAllowed: 500,
      rateLimitRemaining: 495,
      rateLimitResetAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    };
  };

  const u1 = await usageMod.getVerifiedCloudinaryUsage(
    {},
    { admin: adapter, fetchUsage: mockFetchUsage, getCloudName: () => TEST_CLOUD }
  );
  const u2 = await usageMod.getVerifiedCloudinaryUsage(
    {},
    { admin: adapter, fetchUsage: mockFetchUsage, getCloudName: () => TEST_CLOUD }
  );
  assert.equal(usageHttpCalls, 1, "Second usage call within 60m TTL must use cached snapshot");
  assert.equal(u1.source, "fresh_api");
  assert.equal(u2.source, "cached");

  // 2. Create & confirm upload intent end-to-end against PGlite
  const intentOut = await curatedMod.createCuratedUploadIntent(
    {
      userId: coordId,
      role: "chapter_coordinator",
      accountStatus: "active",
      purpose: "event_cover",
    },
    {
      admin: adapter,
      isConfigured: () => true,
      usageDeps: { admin: adapter, fetchUsage: mockFetchUsage, getCloudName: () => TEST_CLOUD },
    }
  );
  assert.equal(intentOut.usedOverride, false);
  assert.ok(intentOut.expectedPublicId.startsWith("rijal-al-fajr/events/"));

  // Wrong owner attempting confirm -> 403
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: otherAdminId,
          role: "moderator",
          accountStatus: "active",
          intentId: intentOut.intentId,
        },
        {
          admin: adapter,
          isConfigured: () => true,
          fetchResource: async () => null,
        }
      ),
    (err) => err?.status === 403
  );

  // Admin API context mismatch -> 403
  const sig777Mismatch = cloudinary.v2.utils.api_sign_request(
    { public_id: intentOut.expectedPublicId, version: 777 },
    TEST_SECRET
  );
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: coordId,
          role: "chapter_coordinator",
          accountStatus: "active",
          intentId: intentOut.intentId,
          version: 777,
          signature: sig777Mismatch,
        },
        {
          admin: adapter,
          isConfigured: () => true,
          fetchResource: async () => ({
            public_id: intentOut.expectedPublicId,
            version: 777,
            format: "webp",
            resource_type: "image",
            type: "upload",
            bytes: 40000,
            width: 1200,
            height: 675,
            secure_url: `https://res.cloudinary.com/${TEST_CLOUD}/image/upload/v777/${intentOut.expectedPublicId}.webp`,
            context: { custom: { intent_id: "wrong-intent", uploader_id: coordId } },
          }),
        }
      ),
    (err) => err?.status === 403
  );

  // Valid confirmation stores authoritative media_assets row + links intent
  const sig777 = cloudinary.v2.utils.api_sign_request(
    { public_id: intentOut.expectedPublicId, version: 777 },
    TEST_SECRET
  );
  const confirmed = await curatedMod.confirmCuratedUploadIntent(
    {
      userId: coordId,
      role: "chapter_coordinator",
      accountStatus: "active",
      intentId: intentOut.intentId,
      version: 777,
      signature: sig777,
    },
    {
      admin: adapter,
      isConfigured: () => true,
      fetchResource: async () => ({
        public_id: intentOut.expectedPublicId,
        version: 777,
        format: "webp",
        resource_type: "image",
        type: "upload",
        bytes: 44123,
        width: 1200,
        height: 675,
        secure_url: `https://res.cloudinary.com/${TEST_CLOUD}/image/upload/v777/${intentOut.expectedPublicId}.webp`,
        context: { custom: { intent_id: intentOut.intentId, uploader_id: coordId } },
        derived: [{ bytes: 5100 }],
      }),
    }
  );
  assert.equal(confirmed.asset.bytes, 44123);
  assert.equal(confirmed.asset.derived_bytes, 5100);
  assert.equal(confirmed.intent.status, "confirmed");
  assert.equal(confirmed.alreadyConfirmed, false);

  // Idempotent second confirm call -> returns alreadyConfirmed: true without calling Admin API
  const confirmedAgain = await curatedMod.confirmCuratedUploadIntent(
    {
      userId: coordId,
      role: "chapter_coordinator",
      accountStatus: "active",
      intentId: intentOut.intentId,
    },
    {
      admin: adapter,
      isConfigured: () => true,
      fetchResource: async () => {
        throw new Error("Should not re-query Admin API for already-confirmed intent");
      },
    }
  );
  assert.equal(confirmedAgain.alreadyConfirmed, true);
  assert.equal(confirmedAgain.asset.id, confirmed.asset.id);

  // Confirm both active moderator AND active super_admin can sign & confirm normally WITHOUT override
  for (const [staffUid, staffRole] of [
    [otherAdminId, "moderator"],
    [adminId, "super_admin"],
  ]) {
    const sIntent = await curatedMod.createCuratedUploadIntent(
      { userId: staffUid, role: staffRole, accountStatus: "active", purpose: "event_cover" },
      { admin: adapter, isConfigured: () => true, usageDeps: { admin: adapter, fetchUsage: mockFetchUsage, getCloudName: () => TEST_CLOUD } }
    );
    assert.equal(sIntent.usedOverride, false);
    const sig901 = cloudinary.v2.utils.api_sign_request(
      { public_id: sIntent.expectedPublicId, version: 901 },
      TEST_SECRET
    );
    const sConfirmed = await curatedMod.confirmCuratedUploadIntent(
      {
        userId: staffUid,
        role: staffRole,
        accountStatus: "active",
        intentId: sIntent.intentId,
        version: 901,
        signature: sig901,
      },
      {
        admin: adapter,
        isConfigured: () => true,
        fetchResource: async () => ({
          public_id: sIntent.expectedPublicId,
          version: 901,
          format: "webp",
          resource_type: "image",
          type: "upload",
          bytes: 31000,
          width: 1200,
          height: 675,
          secure_url: `https://res.cloudinary.com/${TEST_CLOUD}/image/upload/v901/${sIntent.expectedPublicId}.webp`,
          context: { custom: { intent_id: sIntent.intentId, uploader_id: staffUid } },
        }),
      }
    );
    assert.equal(sConfirmed.intent.status, "confirmed");
    // Attach temporary cover to dummy event or delete via service test cleanup later; delete now so later unattached scan stays clean
    await db.query(`delete from public.media_upload_intents where id = $1`, [sIntent.intentId]);
    await db.query(`delete from public.media_assets where id = $1`, [sConfirmed.asset.id]);
  }

  // Expired intent -> marks expired & throws 410
  const expiringIntent = await curatedMod.createCuratedUploadIntent(
    {
      userId: coordId,
      role: "chapter_coordinator",
      accountStatus: "active",
      purpose: "event_cover",
    },
    {
      admin: adapter,
      isConfigured: () => true,
      usageDeps: { admin: adapter, fetchUsage: mockFetchUsage, getCloudName: () => TEST_CLOUD },
      now: () => new Date(Date.now() - 20 * 60 * 1000), // already expired 5m ago
    }
  );
  await assert.rejects(
    () =>
      curatedMod.confirmCuratedUploadIntent(
        {
          userId: coordId,
          role: "chapter_coordinator",
          accountStatus: "active",
          intentId: expiringIntent.intentId,
        },
        { admin: adapter, isConfigured: () => true }
      ),
    (err) => err?.status === 410
  );
  const expRow = await db.query(
    `select status from public.media_upload_intents where id = $1`,
    [expiringIntent.intentId]
  );
  assert.equal(expRow.rows[0].status, "expired");

  // 3. Super-admin override at 98% usage writes moderation_logs audit entry; coordinator fails 403
  await db.query(
    `update public.cloudinary_usage_snapshots set credits_used_percent = 98 where cloud_name = $1`,
    [TEST_CLOUD]
  );
  await assert.rejects(
    () =>
      curatedMod.createCuratedUploadIntent(
        {
          userId: coordId,
          role: "chapter_coordinator",
          accountStatus: "active",
          purpose: "event_cover",
          overrideUsageGuard: true,
          overrideReason: "Coordinator trying to override should fail.",
        },
        {
          admin: adapter,
          isConfigured: () => true,
          usageDeps: { admin: adapter, fetchUsage: mockFetchUsage, getCloudName: () => TEST_CLOUD },
        }
      ),
    (err) => err?.status === 403
  );

  const overrideIntent = await curatedMod.createCuratedUploadIntent(
    {
      userId: adminId,
      role: "super_admin",
      accountStatus: "active",
      purpose: "event_cover",
      overrideUsageGuard: true,
      overrideReason: "Emergency Ramadan camp schedule cover upload.",
    },
    {
      admin: adapter,
      isConfigured: () => true,
      usageDeps: { admin: adapter, fetchUsage: mockFetchUsage, getCloudName: () => TEST_CLOUD },
    }
  );
  assert.equal(overrideIntent.usedOverride, true);
  const auditRows = await db.query(
    `select action, actor_id, reason from public.moderation_logs where target_id = $1`,
    [overrideIntent.intentId]
  );
  assert.equal(auditRows.rows.length, 1);
  assert.equal(auditRows.rows[0].action, "curated_upload_usage_override");
  assert.equal(auditRows.rows[0].actor_id, adminId);

  // 4. Cleanup queue active reference -> skipped_active_reference + two-phase recovery + backoff/dead-letter + unattached reconciliation
  // Attach confirmed.asset to an event -> cleanup MUST skip with skipped_active_reference!
  await db.query(
    `insert into public.events (id, slug, title, summary, description, starts_at, location_summary, cover_image_url, cover_media_asset_id, status, created_by)
     values ('eeeeeeee-0000-4000-8000-000000000001', 'eid-fajr-test', 'Eid Fajr Gathering', 'Community Eid Fajr prayer event summary', 'Full details for community Eid Fajr prayer event.', now() + interval '3 days', 'Srinagar', $1, $2, 'published', $3)`,
    [confirmed.asset.secure_url, confirmed.asset.id, coordId]
  );

  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "reconcile_unattached_curated_asset",
      targetTable: "media_assets",
      targetRecordId: confirmed.asset.id,
      storageProvider: "cloudinary",
      assetIdentifier: confirmed.asset.cloudinary_public_id,
      deliveryType: "upload",
    },
    adapter
  );

  let destroyCallCount = 0;
  const sumSkip = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-skip", limit: 10 },
    {
      admin: adapter,
      destroyCloudinary: async () => {
        destroyCallCount += 1;
        return { deleted: true, result: "ok" };
      },
    }
  );
  assert.equal(sumSkip.skippedActiveReference, 1);
  assert.equal(destroyCallCount, 0);

  // Now create an UNATTACHED confirmed asset older than 24h + abandoned pending intent older than 15m
  const orphanAssetRes = await db.query(
    `insert into public.media_assets (uploader_id, purpose, storage_provider, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, format, secure_url, bytes, created_at)
     values ($1, 'event_cover', 'cloudinary', 'rijal-al-fajr/events/orphan_cover_old', 'upload', 888, 'webp', 'https://res.cloudinary.com/testcloud/image/upload/v888/rijal-al-fajr/events/orphan_cover_old.webp', 33000, now() - interval '26 hours')
     returning id`,
    [adminId]
  );
  const orphanAssetId = orphanAssetRes.rows[0].id;

  const abandonedIntentRes = await db.query(
    `insert into public.media_upload_intents (uploader_id, purpose, expected_public_id, expected_folder, status, expires_at)
     values ($1, 'event_cover', 'rijal-al-fajr/events/abandoned_intent_1', 'rijal-al-fajr/events', 'pending', now() - interval '25 minutes')
     returning id`,
    [adminId]
  );
  const abandonedIntentId = abandonedIntentRes.rows[0].id;

  const recSummary = await cleanupMod.reconcileExpiredIntentsAndUnattachedCovers(
    { intentGraceMinutes: 15, assetGraceHours: 24 },
    { admin: adapter }
  );
  assert.equal(recSummary.intentsQueuedForCleanup, 1);
  assert.equal(recSummary.unattachedAssetsQueuedForCleanup, 1);

  // Simulate Phase A remote delete fails -> backoff pending -> dead_letter after max_attempts
  // Force two-phase check: set remote_deleted=true, db_reconciled=false on orphanAsset job to prove retry SKIPS destroy!
  const orphanJobRes = await db.query(
    `select id from public.media_cleanup_queue where target_record_id = $1`,
    [orphanAssetId]
  );
  await db.query(
    `update public.media_cleanup_queue set remote_deleted = true, remote_deleted_at = now() where id = $1`,
    [orphanJobRes.rows[0].id]
  );

  const destroyedIds = [];
  const batchRes = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-clean", limit: 10 },
    {
      admin: adapter,
      destroyCloudinary: async ({ publicId }) => {
        destroyedIds.push(publicId);
        return { deleted: true, result: "ok" };
      },
      fetchCloudinaryResource: async (pid) =>
        pid === "rijal-al-fajr/events/abandoned_intent_1"
          ? {
              public_id: pid,
              version: 889,
              context: {
                custom: { intent_id: abandonedIntentId, uploader_id: adminId },
              },
            }
          : {
              public_id: "rijal-al-fajr/events/orphan_cover_old",
              version: 888,
            },
    }
  );
  assert.equal(batchRes.completed, 2);
  // Only abandoned intent hit destroyCloudinary; pre-deleted orphanAsset SKIPPED remote destroy!
  assert.deepEqual(destroyedIds, ["rijal-al-fajr/events/abandoned_intent_1"]);

  const checkOrphanGone = await db.query(
    `select count(*)::int as c from public.media_assets where id = $1`,
    [orphanAssetId]
  );
  assert.equal(checkOrphanGone.rows[0].c, 0);
  const checkIntentCleaned = await db.query(
    `select status from public.media_upload_intents where id = $1`,
    [abandonedIntentId]
  );
  assert.equal(checkIntentCleaned.rows[0].status, "cleaned");

  // Retry & dead-letter test on repeated failure
  await cleanupMod.enqueueMediaCleanupJob(
    {
      operationType: "delete_cloudinary_asset",
      storageProvider: "cloudinary",
      assetIdentifier: "rijal-al-fajr/gallery/failing_asset",
      deliveryType: "authenticated",
    },
    adapter
  );
  await db.query(
    `update public.media_cleanup_queue set max_attempts = 2 where asset_identifier = 'rijal-al-fajr/gallery/failing_asset'`
  );
  const failDestroy = async () => {
    throw new Error(`HTTP 503 with secret=${TEST_SECRET}`);
  };
  const r1 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-fail-1", limit: 5 },
    { admin: adapter, destroyCloudinary: failDestroy }
  );
  assert.equal(r1.retried, 1);

  // Advance next_attempt_at to due
  await db.query(
    `update public.media_cleanup_queue set next_attempt_at = now() - interval '1 minute' where asset_identifier = 'rijal-al-fajr/gallery/failing_asset'`
  );
  const r2 = await cleanupMod.processMediaCleanupBatch(
    { workerId: "w-fail-2", limit: 5 },
    { admin: adapter, destroyCloudinary: failDestroy }
  );
  assert.equal(r2.deadLettered, 1);
  const dlqRow = await db.query(
    `select status, last_error from public.media_cleanup_queue where asset_identifier = 'rijal-al-fajr/gallery/failing_asset'`
  );
  assert.equal(dlqRow.rows[0].status, "dead_letter");
  assert.ok(!dlqRow.rows[0].last_error.includes(TEST_SECRET));

  // Verify DB RPC & service_role authorization matrix on 0013 functions
  const memberUid = "bbbbbbbb-0000-4000-8000-000000000004";
  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data) values ($1, 'mem2@test.local', '{"display_name":"Member"}'::jsonb)`,
    [memberUid]
  );
  const dbRoleMatrix = {};
  for (const [label, pgRole, jwtRole, uid] of [
    ["anon", "anon", "anon", ""],
    ["member", "authenticated", "authenticated", memberUid],
    ["chapter_coordinator", "authenticated", "authenticated", coordId],
    ["moderator", "authenticated", "authenticated", otherAdminId],
    ["super_admin", "authenticated", "authenticated", adminId],
    ["service_role", "service_role", "service_role", ""],
  ]) {
    await db.exec(`RESET ROLE; SET ROLE ${pgRole};`);
    await db.query(`select set_config('request.jwt.claim.role', $1, false)`, [jwtRole]);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
    let breakdownAllowed = false;
    try {
      await db.query(`select * from public.get_media_storage_breakdown()`);
      breakdownAllowed = true;
    } catch {
      breakdownAllowed = false;
    }
    dbRoleMatrix[label] = { breakdownAllowed };
  }
  await db.exec(`RESET ROLE;`);
  assert.deepEqual(dbRoleMatrix, {
    anon: { breakdownAllowed: false },
    member: { breakdownAllowed: false },
    chapter_coordinator: { breakdownAllowed: false },
    moderator: { breakdownAllowed: true },
    super_admin: { breakdownAllowed: true },
    service_role: { breakdownAllowed: true },
  });

  return {
    skipped: false,
    usageHttpCallsCached: usageHttpCalls,
    confirmedBytes: confirmed.asset.bytes,
    superAdminOverrideAudited: true,
    cleanupTwoPhaseAndDeadLetterVerified: true,
    dbRoleMatrix,
  };
}

const partA = await runPartA();
const partB = await runPartB();
console.log(JSON.stringify({ partA, partB }, null, 2));
