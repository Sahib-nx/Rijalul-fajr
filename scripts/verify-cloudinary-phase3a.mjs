/**
 * Phase 3A Verification Suite — Member Upload Integration
 *
 * Part A (Unit & Route Handler Tests):
 *   - Route & service auth (`401` anon, `403` visitor/suspended/pending)
 *   - Magic-byte signature validation vs spoofed extensions/MIME
 *   - Zero-byte, >5 MB, oversized-dimension (>10000px), and SHA-256 mismatch rejection
 *   - Fail-closed Cloudinary telemetry (missing, stale >6h, >=95%) returning 503 + textOnlyAllowed
 *   - Zero Cloudinary SDK uploads on member pending uploads (Supabase private pending bucket only)
 *   - Equal 50 MB quota across ordinary member AND super_admin (no admin exemption)
 *   - Pending storage rollback cleanup & secret redaction on DB failure
 *
 * Part B (Disposable PostgreSQL Integration Tests via PGlite 0001..0013):
 *   - Real SQL migrations 0001..0013 with PGlite
 *   - Full `uploadMemberPendingImage` flow persisting `post_images` (`storage_provider='supabase'`)
 *     and updating `profiles.storage_bytes_used`
 *   - Duplicate hash (`409`), max 2 images (`400`), text-only post unaffected when >=95%
 *   - Super-admin 50 MB quota enforcement via atomic Postgres trigger + cleanup queue on remove failure
 *   - DB-backed `consume_media_rate_limit` (`member_upload`) -> 429 on excess attempts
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

// ---------------------------------------------------------------------------
// Synthetic Binary Image Builders (real magic bytes + dimension headers)
// ---------------------------------------------------------------------------
function makePngBuffer(width, height, saltByte = 0) {
  const buf = Buffer.alloc(32, 0);
  // 8-byte PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR chunk length = 13
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  buf[31] = saltByte & 0xff;
  return buf;
}

function makeWebpVp8xBuffer(width, height, saltByte = 0) {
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

function makeJpegSof0Buffer(width, height) {
  const buf = Buffer.alloc(24, 0);
  // SOI
  buf[0] = 0xff;
  buf[1] = 0xd8;
  // SOF0 marker
  buf[2] = 0xff;
  buf[3] = 0xc0;
  buf.writeUInt16BE(11, 4); // length
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3; // components
  buf[22] = 0xff;
  buf[23] = 0xd9; // EOI
  return buf;
}

// ---------------------------------------------------------------------------
// Minimal Supabase-JS Query Builder Adapter Backed by PGlite SQL
// ---------------------------------------------------------------------------
function createPgliteSupabaseAdapter(db, storageState = { removes: [] }) {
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

    async _exec(singleMode = "many") {
      try {
        if (this.op === "select") {
          const whereSql = applyWhere(this.wheres);
          if (this.headOnly) {
            const sql = `select count(*)::int as cnt from public.${this.table}${whereSql}`;
            const res = await db.query(sql, this.params);
            return { data: null, count: res.rows[0]?.cnt ?? 0, error: null };
          }
          const cols =
            this.columns === "*"
              ? "*"
              : this.columns
                  .split(",")
                  .map((c) => c.trim())
                  .join(", ");
          let sql = `select ${cols} from public.${this.table}${whereSql}`;
          if (this.orderBy) sql += ` order by ${this.orderBy}`;
          if (this.limitVal !== null) sql += ` limit ${this.limitVal}`;
          const res = await db.query(sql, this.params);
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
              const updates = keys
                .filter((k) => k !== conflictCol)
                .map((k) => `${k} = excluded.${k}`);
              sql +=
                updates.length > 0
                  ? ` on conflict (${conflictCol}) do update set ${updates.join(", ")}`
                  : ` on conflict (${conflictCol}) do nothing`;
            }
            if (this.returningCols) {
              sql += ` returning ${this.returningCols}`;
            }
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
    storage: {
      from(bucket) {
        return {
          async remove(paths) {
            storageState.removes.push({ bucket, paths });
            if (storageState.failNextRemove) {
              storageState.failNextRemove = false;
              return { error: { message: "Simulated storage delete timeout" } };
            }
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
// Part A: Unit & Route Handler Tests
// ---------------------------------------------------------------------------
async function runPartA() {
  let cloudinaryUploadCount = 0;
  const origUpload = cloudinary.v2.uploader.upload;
  cloudinary.v2.uploader.upload = async (...args) => {
    cloudinaryUploadCount++;
    return origUpload.apply(cloudinary.v2.uploader, args);
  };

  try {
    let mockSession = null;
    const validPng = makePngBuffer(800, 600, 1);
    const validThumb = makeWebpVp8xBuffer(320, 240, 2);
    const validJpeg = makeJpegSof0Buffer(1024, 768);
    const validSha = crypto.createHash("sha256").update(validPng).digest("hex");
    const validThumbSha = crypto.createHash("sha256").update(validThumb).digest("hex");
    const postId = "11111111-1111-4111-8111-111111111111";

    const removedPaths = [];
    const uploadedToPending = [];

    const mockSupabaseStub = {
      from: (table) => ({
        select: () => ({
          eq: () => ({
            single: async () => {
              if (table === "posts") {
                return {
                  data: {
                    id: postId,
                    author_id: mockSession?.userId ?? "u-mem",
                    status: "pending",
                  },
                  error: null,
                };
              }
              return {
                data: { storage_bytes_used: mockSession?.profile?.storage_bytes_used ?? 0 },
                error: null,
              };
            },
            eq: () => ({
              limit: async () => ({ data: [], error: null }),
            }),
            then: (resolve) => resolve({ data: null, count: 0, error: null }),
          }),
        }),
        insert: async () => ({ error: null }),
      }),
      storage: {
        from: () => ({
          remove: async (paths) => {
            removedPaths.push(...paths);
            return { error: null };
          },
        }),
      },
    };

    const mocks = {
      "@/lib/supabase/admin": {
        createSupabaseAdminClient: () => {
          throw new Error("Should not use real admin client in Part A");
        },
      },
      "@/lib/supabase/env": {
        hasSupabaseServiceRole: () => false,
      },
      "@/lib/supabase/server": {
        createSupabaseServerClient: async () => mockSupabaseStub,
      },
      "@/lib/auth/session": {
        getSessionContext: async () => mockSession,
      },
    };

    const mediaSvc = loadTsModule("src/lib/media/media-service.ts", mocks);
    const memberSvc = loadTsModule("src/lib/media/member-upload-service.ts", mocks);
    const uploadRoute = loadTsModule("src/app/api/media/upload/route.ts", mocks);

    // 1. Server-side image signature & dimension extraction unit checks
    assert.equal(mediaSvc.detectImageMimeFromBytes(validPng), "image/png");
    assert.equal(mediaSvc.detectImageMimeFromBytes(validThumb), "image/webp");
    assert.equal(mediaSvc.detectImageMimeFromBytes(validJpeg), "image/jpeg");
    assert.equal(
      mediaSvc.detectImageMimeFromBytes(Buffer.from("%PDF-1.7 fake image")),
      null
    );
    assert.deepEqual(mediaSvc.extractImageDimensions(validPng, "image/png"), {
      width: 800,
      height: 600,
    });
    assert.deepEqual(mediaSvc.extractImageDimensions(validThumb, "image/webp"), {
      width: 320,
      height: 240,
    });
    assert.deepEqual(mediaSvc.extractImageDimensions(validJpeg, "image/jpeg"), {
      width: 1024,
      height: 768,
    });

    // 2. Route auth checks: anonymous -> 401; visitor / suspended / pending -> 403
    mockSession = null;
    const unauthRes = await uploadRoute.POST(
      new Request("http://localhost:3000/api/media/upload", { method: "POST" })
    );
    assert.equal(unauthRes.status, 401);

    for (const [role, status] of [
      ["visitor", "active"],
      ["member", "suspended"],
      ["chapter_coordinator", "pending"],
      ["super_admin", "suspended"],
    ]) {
      mockSession = {
        userId: `u-${role}-${status}`,
        profile: { role, status, storage_bytes_used: 0 },
      };
      const res = await uploadRoute.POST(
        new Request("http://localhost:3000/api/media/upload", { method: "POST" })
      );
      assert.equal(res.status, 403, `${role}/${status} must be rejected 403`);
    }

    // 3. FormData validation checks via Route Handler (zero-byte, >5 MB, fake PDF as WebP)
    mockSession = {
      userId: "u-active-mem",
      profile: { role: "member", status: "active", storage_bytes_used: 0 },
    };

    const mkUploadReq = ({
      mainBuf = validPng,
      thumbBuf = validThumb,
      mainType = "image/png",
      thumbType = "image/webp",
      sha = validSha,
      thumbSha = validThumbSha,
    } = {}) => {
      const fd = new FormData();
      fd.append("postId", postId);
      fd.append("displayOrder", "0");
      fd.append("width", "800");
      fd.append("height", "600");
      if (sha !== null) fd.append("sha256", sha);
      if (thumbSha !== null) fd.append("thumbSha256", thumbSha);
      fd.append("main", new File([mainBuf], "photo.png", { type: mainType }));
      fd.append("thumb", new File([thumbBuf], "thumb.webp", { type: thumbType }));
      return new Request("http://localhost:3000/api/media/upload", {
        method: "POST",
        body: fd,
      });
    };

    assert.equal(
      (await uploadRoute.POST(mkUploadReq({ mainBuf: Buffer.alloc(0) }))).status,
      400,
      "Zero-byte file must fail 400"
    );
    assert.equal(
      (
        await uploadRoute.POST(
          mkUploadReq({ mainBuf: Buffer.alloc(5 * 1024 * 1024 + 1) })
        )
      ).status,
      400,
      ">5 MB file must fail 400"
    );

    const fakePdf = Buffer.from("%PDF-1.7\n1 0 obj\n%%EOF", "utf8");
    const fakePdfRes = await uploadRoute.POST(
      mkUploadReq({
        mainBuf: fakePdf,
        mainType: "image/webp",
        sha: null,
      })
    );
    assert.equal(fakePdfRes.status, 400, "Spoofed MIME/extension must fail magic-byte check");

    // 4. Direct service unit tests: oversized dimensions, SHA-256 mismatch, fail-closed usage, equal 50 MB quota
    const healthyUsageDeps = {
      admin: {
        rpc: async () => ({
          data: [{ decision: "use_cached", snapshot_id: "snap-ok" }],
          error: null,
        }),
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "snap-ok",
                  cloud_name: TEST_CLOUD,
                  fetched_at: new Date().toISOString(),
                  provider_last_updated: new Date().toISOString().slice(0, 10),
                  credits_used_percent: 32,
                },
                error: null,
              }),
            }),
          }),
        }),
      },
      getCloudName: () => TEST_CLOUD,
    };

    // 4a. Oversized image header dimensions (>10000 px) -> 400
    await assert.rejects(
      () =>
        memberSvc.uploadMemberPendingImage(
          {
            userId: "u-active-mem",
            role: "member",
            accountStatus: "active",
            postId,
            displayOrder: 0,
            mainBytes: makePngBuffer(12000, 12000),
            thumbBytes: validThumb,
          },
          { userSupabase: mockSupabaseStub, admin: null, usageDeps: healthyUsageDeps }
        ),
      (err) => err?.status === 400
    );

    // 4b. Client-supplied SHA-256 mismatch -> 400
    await assert.rejects(
      () =>
        memberSvc.uploadMemberPendingImage(
          {
            userId: "u-active-mem",
            role: "member",
            accountStatus: "active",
            postId,
            displayOrder: 0,
            mainBytes: validPng,
            thumbBytes: validThumb,
            expectedSha256: "f".repeat(64),
          },
          { userSupabase: mockSupabaseStub, admin: null, usageDeps: healthyUsageDeps }
        ),
      (err) => err?.status === 400 && /SHA-256/i.test(err.message)
    );

    // 4c. Missing, stale (>6h), and >=95% telemetry fail closed (503 + textOnlyAllowed: true)
    //     for BOTH ordinary members AND super_admin (no override allowed!)
    for (const badSnap of [
      null,
      {
        id: "snap-stale",
        cloud_name: TEST_CLOUD,
        fetched_at: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString(),
        provider_last_updated: new Date().toISOString().slice(0, 10),
        credits_used_percent: 15,
      },
      {
        id: "snap-full",
        cloud_name: TEST_CLOUD,
        fetched_at: new Date().toISOString(),
        provider_last_updated: new Date().toISOString().slice(0, 10),
        credits_used_percent: 96.4,
      },
    ]) {
      const badUsageDeps = {
        admin: {
          rpc: async () => ({
            data: badSnap
              ? [{ decision: "use_cached", snapshot_id: badSnap.id }]
              : [{ decision: "rate_limit_deferred", snapshot_id: null }],
            error: null,
          }),
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: badSnap, error: null }),
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: badSnap, error: null }),
                  }),
                }),
              }),
            }),
          }),
        },
        getCloudName: () => TEST_CLOUD,
      };

      for (const actorRole of ["member", "super_admin"]) {
        await assert.rejects(
          () =>
            memberSvc.uploadMemberPendingImage(
              {
                userId: "u-active-mem",
                role: actorRole,
                accountStatus: "active",
                postId,
                displayOrder: 0,
                mainBytes: validPng,
                thumbBytes: validThumb,
                expectedSha256: validSha,
              },
              { userSupabase: mockSupabaseStub, admin: null, usageDeps: badUsageDeps }
            ),
          (err) => err?.status === 503 && err?.textOnlyAllowed === true
        );
      }
    }

    // 4d. Original-only quota accounting & thumbnail exclusion (50 MB quota vs 5 MB combined upload limit)
    const TWO_MB = 2 * 1024 * 1024;
    const TWO_HUNDRED_KB = 200 * 1024;
    const bigMainPng = makePngBuffer(1600, 1200, 1);
    const bigMainBuf = Buffer.concat([bigMainPng, Buffer.alloc(TWO_MB - bigMainPng.length, 0)]);
    const bigThumbBuf = Buffer.concat([validThumb, Buffer.alloc(TWO_HUNDRED_KB - validThumb.length, 0)]);
    const bigMainSha = crypto.createHash("sha256").update(bigMainBuf).digest("hex");

    // Helper profile-stubbed supabase
    const mkQuotaSupabase = (usedBytes, insertedRowsOut = []) => ({
      from: (table) => ({
        select: () => ({
          eq: () => ({
            single: async () =>
              table === "profiles"
                ? { data: { storage_bytes_used: usedBytes }, error: null }
                : { data: { id: postId, author_id: "u-active-mem", status: "pending" }, error: null },
            eq: () => ({ limit: async () => ({ data: [], error: null }) }),
            then: (r) => r({ data: null, count: 0, error: null }),
          }),
        }),
        insert: async (row) => {
          insertedRowsOut.push(row);
          return { error: null };
        },
      }),
      storage: mockSupabaseStub.storage,
    });

    // At (50 MB - (2 MiB + 100 KiB)) used: remaining = 2,199,552 bytes.
    // Uploading 2 MiB main + 200 KiB thumb (2,301,952 combined) SUCCEEDS because thumbnail is excluded from quota!
    const insertedQuotaRows = [];
    const almostFullUsed = 50 * 1024 * 1024 - (TWO_MB + 100 * 1024);
    const okQuotaRes = await memberSvc.uploadMemberPendingImage(
      {
        userId: "u-active-mem",
        role: "member",
        accountStatus: "active",
        profileStorageBytesUsed: almostFullUsed,
        postId,
        displayOrder: 0,
        mainBytes: bigMainBuf,
        thumbBytes: bigThumbBuf,
        expectedSha256: bigMainSha,
      },
      {
        userSupabase: mkQuotaSupabase(almostFullUsed, insertedQuotaRows),
        admin: null,
        usageDeps: healthyUsageDeps,
        uploadPendingPair: async ({ mainBytes, mimeType }) => ({
          storageBucket: "community-media-pending",
          storagePath: "u-active-mem/p/big.png",
          thumbnailPath: "u-active-mem/p/big_thumb.webp",
          mimeType,
          fileSizeBytes: mainBytes.length,
          sha256Hash: bigMainSha,
        }),
      }
    );
    assert.equal(okQuotaRes.fileSizeBytes, TWO_MB, "Quota deduction must equal mainBytes only (2 MB), excluding 200 KB thumb");
    assert.equal(insertedQuotaRows[0].file_size_bytes, TWO_MB);

    // Technical 5 MB combined upload-pair constraint still enforced even when 50 MB member quota has plenty of room
    const largeMain49 = Buffer.concat([validPng, Buffer.alloc(4_900_000 - validPng.length, 0)]);
    const largeThumb400k = Buffer.concat([validThumb, Buffer.alloc(400_000 - validThumb.length, 0)]);
    await assert.rejects(
      () =>
        memberSvc.uploadMemberPendingImage(
          {
            userId: "u-active-mem",
            role: "member",
            accountStatus: "active",
            postId,
            displayOrder: 0,
            mainBytes: largeMain49,
            thumbBytes: largeThumb400k,
          },
          { userSupabase: mkQuotaSupabase(0), admin: null, usageDeps: healthyUsageDeps }
        ),
      (err) => err?.status === 400 && /Combined image and thumbnail size exceeds/i.test(err.message)
    );

    // 50 MB quota applies equally to super_admin, moderator, chapter_coordinator, member
    for (const actorRole of ["member", "chapter_coordinator", "moderator", "super_admin"]) {
      await assert.rejects(
        () =>
          memberSvc.uploadMemberPendingImage(
            {
              userId: "u-active-mem",
              role: actorRole,
              accountStatus: "active",
              profileStorageBytesUsed: 50 * 1024 * 1024 - 10,
              postId,
              displayOrder: 0,
              mainBytes: validPng,
              thumbBytes: validThumb,
            },
            {
              userSupabase: mkQuotaSupabase(50 * 1024 * 1024 - 10),
              admin: null,
              usageDeps: healthyUsageDeps,
            }
          ),
        (err) => err?.status === 429
      );
    }

    // 4e. Unexpected throw during DB insert STILL cleans up pending storage objects & redacts secrets
    const throwRemoved = [];
    await assert.rejects(
      () =>
        memberSvc.uploadMemberPendingImage(
          {
            userId: "u-active-mem",
            role: "member",
            accountStatus: "active",
            postId,
            displayOrder: 0,
            mainBytes: validPng,
            thumbBytes: validThumb,
            expectedSha256: validSha,
          },
          {
            userSupabase: {
              ...mockSupabaseStub,
              from: (table) => ({
                select: () => ({
                  eq: () => ({
                    single: async () =>
                      table === "posts"
                        ? { data: { id: postId, author_id: "u-active-mem", status: "pending" }, error: null }
                        : { data: { storage_bytes_used: 0 }, error: null },
                    eq: () => ({ limit: async () => ({ data: [], error: null }) }),
                    then: (r) => r({ data: null, count: 0, error: null }),
                  }),
                }),
                insert: async () => {
                  throw new Error(`Unexpected DB socket crash secret=${TEST_SECRET}`);
                },
              }),
            },
            admin: null,
            usageDeps: healthyUsageDeps,
            uploadPendingPair: async ({ mainBytes, mimeType }) => ({
              storageBucket: "community-media-pending",
              storagePath: "u-active-mem/p/throw.png",
              thumbnailPath: "u-active-mem/p/throw_thumb.webp",
              mimeType,
              fileSizeBytes: mainBytes.length,
              sha256Hash: validSha,
            }),
            removePendingPaths: async (paths) => {
              throwRemoved.push(...paths);
            },
          }
        ),
      (err) => err?.status === 500 && !err.message.includes(TEST_SECRET)
    );
    assert.ok(
      throwRemoved.includes("u-active-mem/p/throw.png") &&
        throwRemoved.includes("u-active-mem/p/throw_thumb.webp"),
      "Pending storage pair must be rolled back on unexpected exception"
    );

    // 4e. DB insert failure cleans up pending storage & redacts leaked API secret
    await assert.rejects(
      () =>
        memberSvc.uploadMemberPendingImage(
          {
            userId: "u-active-mem",
            role: "member",
            accountStatus: "active",
            postId,
            displayOrder: 0,
            mainBytes: validPng,
            thumbBytes: validThumb,
            expectedSha256: validSha,
          },
          {
            userSupabase: {
              ...mockSupabaseStub,
              from: (table) => ({
                select: () => ({
                  eq: () => ({
                    single: async () =>
                      table === "posts"
                        ? { data: { id: postId, author_id: "u-active-mem", status: "pending" }, error: null }
                        : { data: { storage_bytes_used: 0 }, error: null },
                    eq: () => ({ limit: async () => ({ data: [], error: null }) }),
                    then: (r) => r({ data: null, count: 0, error: null }),
                  }),
                }),
                insert: async () => ({
                  error: { message: `DB err with secret=${TEST_SECRET}` },
                }),
              }),
            },
            admin: null,
            usageDeps: healthyUsageDeps,
            uploadPendingPair: async ({ mainBytes, thumbBytes, mimeType }) => {
              const pair = {
                storageBucket: "community-media-pending",
                storagePath: "u-active-mem/p/img.png",
                thumbnailPath: "u-active-mem/p/img_thumb.webp",
                mimeType,
                fileSizeBytes: mainBytes.length + thumbBytes.length,
                sha256Hash: validSha,
              };
              uploadedToPending.push(pair);
              return pair;
            },
            removePendingPaths: async (paths) => {
              removedPaths.push(...paths);
            },
          }
        ),
      (err) => err?.status === 400 && !err.message.includes(TEST_SECRET)
    );
    assert.ok(
      removedPaths.includes("u-active-mem/p/img.png") &&
        removedPaths.includes("u-active-mem/p/img_thumb.webp"),
      "Pending storage pair must be rolled back when DB insert fails"
    );

    assert.equal(
      cloudinaryUploadCount,
      0,
      "Pending member uploads must never invoke Cloudinary upload API"
    );

    return {
      unitAndRouteTestsPassed: true,
      cloudinarySdkUploadsCalled: cloudinaryUploadCount,
    };
  } finally {
    cloudinary.v2.uploader.upload = origUpload;
  }
}

// ---------------------------------------------------------------------------
// Part B: Disposable PostgreSQL (PGlite 0001..0013) Integration Tests
// ---------------------------------------------------------------------------
async function runPartB() {
  let PGlite;
  let pgcrypto;
  try {
    const scratchPkg =
      "C:/Users/sahib/.gemini/antigravity/brain/6706c37d-f357-48b7-92c4-1a1ff44bdf5b/scratch/package.json";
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
    create table if not exists auth.users (
      id uuid primary key default gen_random_uuid(),
      email text unique,
      raw_user_meta_data jsonb default '{}'::jsonb,
      created_at timestamptz default now()
    );
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create or replace function auth.role() returns text language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), ''));
    $$;
    create table if not exists storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table if not exists storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text references storage.buckets(id),
      name text not null,
      owner uuid,
      created_at timestamptz default now()
    );
    create or replace function storage.foldername(name text) returns text[] language sql immutable as $$
      select string_to_array(regexp_replace(name, '/[^/]+$', ''), '/');
    $$;
    grant usage on schema auth, storage, public to anon, authenticated, service_role;
  `);

  const migrationFiles = fs
    .readdirSync(path.join(ROOT_DIR, "supabase", "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(ROOT_DIR, "supabase", "migrations", file), "utf8");
    await db.exec(sql);
  }

  // Seed users: member, moderator, super_admin, plus an active Masjid chapter & pending posts
  const memId = "aaaaaaaa-0000-4000-8000-000000000001";
  const adminId = "aaaaaaaa-0000-4000-8000-000000000002";
  const chapterId = "bbbbbbbb-0000-4000-8000-000000000010";
  const memPostId = "cccccccc-0000-4000-8000-000000000020";
  const adminPostId = "cccccccc-0000-4000-8000-000000000021";
  const textOnlyPostId = "cccccccc-0000-4000-8000-000000000022";

  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data) values
      ($1, 'member@test.local', '{"display_name":"Tariq"}'),
      ($2, 'admin@test.local', '{"display_name":"Admin"}')`,
    [memId, adminId]
  );
  await db.query(`update public.profiles set role = 'member', status = 'active' where id = $1`, [memId]);
  await db.query(`update public.profiles set role = 'super_admin', status = 'active' where id = $1`, [adminId]);

  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id)
     values ($1, 'srinagar-central', 'Srinagar Central Masjid', 'Srinagar', 'Lal Chowk', 'active', $2)`,
    [chapterId, adminId]
  );

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values
      ($1, $2, $3, 'Morning Fajr reflection with community photo.', 'pending'),
      ($4, $5, $3, 'Super admin post also subject to 50 MB quota.', 'pending')`,
    [memPostId, memId, chapterId, adminPostId, adminId]
  );

  const storageState = { removes: [], failNextRemove: false };
  const adapter = createPgliteSupabaseAdapter(db, storageState);
  const memberSvc = loadTsModule("src/lib/media/member-upload-service.ts", {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapter },
  });

  // Seed fresh Cloudinary snapshot at 45% usage
  await db.query(
    `insert into public.cloudinary_usage_snapshots
      (cloud_name, plan, fetched_at, provider_last_updated, credits_usage, credits_limit, credits_used_percent, raw_payload)
     values ($1, 'Free', now(), current_date, 11.25, 25, 45.0, '{}'::jsonb)`,
    [TEST_CLOUD]
  );

  const pendingStore = new Map();
  const fakeUploadPendingPair = async ({ userId, postId, mainBytes, thumbBytes, mimeType }) => {
    const ext = mimeType === "image/png" ? "png" : mimeType === "image/jpeg" ? "jpg" : "webp";
    const id = crypto.randomUUID();
    const storagePath = `${userId}/${postId}/${id}.${ext}`;
    const thumbnailPath = `${userId}/${postId}/${id}_thumb.webp`;
    pendingStore.set(storagePath, mainBytes);
    pendingStore.set(thumbnailPath, thumbBytes);
    return {
      storageBucket: "community-media-pending",
      storagePath,
      thumbnailPath,
      mimeType,
      // Original uploaded image bytes only (thumbBytes excluded)
      fileSizeBytes: mainBytes.length,
      sha256Hash: crypto.createHash("sha256").update(mainBytes).digest("hex"),
    };
  };

  // 1. Member uploads photo 0 (PNG) & photo 1 (WebP); thumbnail bytes must NOT deduct from 50 MB quota
  const png1 = makePngBuffer(1280, 720, 1);
  const thumb1 = makeWebpVp8xBuffer(480, 270, 1);
  const res1 = await memberSvc.uploadMemberPendingImage(
    {
      userId: memId,
      role: "member",
      accountStatus: "active",
      postId: memPostId,
      displayOrder: 0,
      mainBytes: png1,
      thumbBytes: thumb1,
      expectedSha256: crypto.createHash("sha256").update(png1).digest("hex"),
      expectedThumbSha256: crypto.createHash("sha256").update(thumb1).digest("hex"),
    },
    { userSupabase: adapter, admin: adapter, uploadPendingPair: fakeUploadPendingPair }
  );
  assert.equal(res1.ok, true);
  assert.equal(res1.width, 1280);
  assert.equal(res1.height, 720);
  assert.equal(res1.fileSizeBytes, png1.length);

  // Verify DB row in post_images uses storage_provider='supabase', original-only file_size_bytes
  const piRows1 = await db.query(
    `select id, storage_provider, storage_bucket, cloudinary_public_id, file_size_bytes, width, height
     from public.post_images where post_id = $1`,
    [memPostId]
  );
  assert.equal(piRows1.rows[0].storage_provider, "supabase");
  assert.equal(piRows1.rows[0].storage_bucket, "community-media-pending");
  assert.equal(piRows1.rows[0].cloudinary_public_id, null);
  assert.equal(Number(piRows1.rows[0].file_size_bytes), png1.length);

  // Verify trigger synced storage_bytes_used equal to original mainBytes ONLY (not main + thumb)
  const memProfile1 = await db.query(
    `select storage_bytes_used from public.profiles where id = $1`,
    [memId]
  );
  assert.equal(Number(memProfile1.rows[0].storage_bytes_used), png1.length);

  // 2. Duplicate SHA-256 on same post -> 409
  await assert.rejects(
    () =>
      memberSvc.uploadMemberPendingImage(
        {
          userId: memId,
          role: "member",
          accountStatus: "active",
          postId: memPostId,
          displayOrder: 1,
          mainBytes: png1,
          thumbBytes: thumb1,
        },
        { userSupabase: adapter, admin: adapter, uploadPendingPair: fakeUploadPendingPair }
      ),
    (err) => err?.status === 409
  );

  // 3. Second distinct photo succeeds -> display_order 1; 3rd photo blocked by max-2 limit
  const webp2 = makeWebpVp8xBuffer(1000, 800, 2);
  const thumb2 = makeWebpVp8xBuffer(400, 320, 2);
  const res2 = await memberSvc.uploadMemberPendingImage(
    {
      userId: memId,
      role: "member",
      accountStatus: "active",
      postId: memPostId,
      displayOrder: 1,
      mainBytes: webp2,
      thumbBytes: thumb2,
    },
    { userSupabase: adapter, admin: adapter, uploadPendingPair: fakeUploadPendingPair }
  );
  assert.equal(res2.ok, true);

  await assert.rejects(
    () =>
      memberSvc.uploadMemberPendingImage(
        {
          userId: memId,
          role: "member",
          accountStatus: "active",
          postId: memPostId,
          displayOrder: 0,
          mainBytes: makePngBuffer(640, 480, 9),
          thumbBytes: thumb2,
        },
        { userSupabase: adapter, admin: adapter, uploadPendingPair: fakeUploadPendingPair }
      ),
    (err) => err?.status === 400
  );

  // 4. Super-admin 50 MB quota enforcement (no admin exemption!) via real Postgres trigger
  await db.exec(`
    do $$ begin
       perform set_config('app.internal_storage_sync', 'on', true);
       update public.profiles set storage_bytes_used = 52428790 where id = '${adminId}';
       perform set_config('app.internal_storage_sync', 'off', true);
    end $$;
  `);

  // Service check returns 429 for super_admin too
  await assert.rejects(
    () =>
      memberSvc.uploadMemberPendingImage(
        {
          userId: adminId,
          role: "super_admin",
          accountStatus: "active",
          postId: adminPostId,
          displayOrder: 0,
          mainBytes: makePngBuffer(200, 200, 4),
          thumbBytes: makeWebpVp8xBuffer(100, 100, 4),
        },
        { userSupabase: adapter, admin: adapter, uploadPendingPair: fakeUploadPendingPair }
      ),
    (err) => err?.status === 429
  );

  // Direct DB insert bypass test: trigger `trg_10_enforce_post_images_quota` rejects > 50 MB for super_admin
  await assert.rejects(
    () =>
      db.query(
        `insert into public.post_images
          (post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
         values ($1, $2, 'community-media-pending', 'a/p/1.png', 'a/p/1t.webp', 'image/png', 100, $3, 0)`,
        [adminPostId, adminId, "a".repeat(64)]
      ),
    /Personal 50 MB community image quota exceeded/
  );

  // Reset admin quota to 0 and test DB insert failure when storage remove fails -> queues delete_pending_supabase
  await db.exec(`
    do $$ begin
       perform set_config('app.internal_storage_sync', 'on', true);
       update public.profiles set storage_bytes_used = 0 where id = '${adminId}';
       perform set_config('app.internal_storage_sync', 'off', true);
    end $$;
  `);
  // Insert duplicate/trigger error via max-2 already on memPostId with direct bypassed count check?
  // Test cleanup queue on failed insert by triggering display_order > 1 constraint failure with mock storage failure:
  storageState.failNextRemove = true;
  const img3 = makePngBuffer(500, 500, 7);
  await assert.rejects(
    () =>
      memberSvc.uploadMemberPendingImage(
        {
          userId: adminId,
          role: "super_admin",
          accountStatus: "active",
          postId: adminPostId,
          displayOrder: 0,
          mainBytes: img3,
          thumbBytes: thumb1,
        },
        {
          userSupabase: {
            from: (t) => adapter.from(t),
          },
          admin: {
            ...adapter,
            from: (t) => {
              if (t === "post_images") {
                const real = adapter.from(t);
                return {
                  ...real,
                  insert: async () => ({ error: { message: "Simulated transient DB write failure" } }),
                };
              }
              return adapter.from(t);
            },
          },
          uploadPendingPair: fakeUploadPendingPair,
        }
      ),
    (err) => err?.status === 400
  );
  const cleanupQueued = await db.query(
    `select count(*)::int as cnt from public.media_cleanup_queue where operation_type = 'delete_pending_supabase'`
  );
  assert.equal(cleanupQueued.rows[0].cnt, 2, "Main + thumb orphaned paths must enqueue on storage rollback failure");

  // 5. Rate-limit check (`member_upload`) throttles after 20 calls
  for (let i = 0; i < 20; i++) {
    await db.query(
      `select * from public.consume_media_rate_limit($1, 'member_upload', 20, 600)`,
      [adminId]
    );
  }
  await assert.rejects(
    () =>
      memberSvc.uploadMemberPendingImage(
        {
          userId: adminId,
          role: "super_admin",
          accountStatus: "active",
          postId: adminPostId,
          displayOrder: 0,
          mainBytes: img3,
          thumbBytes: thumb1,
        },
        { userSupabase: adapter, admin: adapter, uploadPendingPair: fakeUploadPendingPair }
      ),
    (err) => err?.status === 429
  );

  // 6. When Cloudinary hits 96%, member image uploads fail closed (503, textOnlyAllowed: true)
  //    AND text-only post creation in PostgreSQL still succeeds cleanly!
  await db.query(`delete from public.media_upload_rate_limits where user_id = $1`, [memId]);
  await db.query(
    `insert into public.cloudinary_usage_snapshots
      (cloud_name, plan, fetched_at, provider_last_updated, credits_usage, credits_limit, credits_used_percent, raw_payload)
     values ($1, 'Free', now() + interval '1 second', current_date, 24.0, 25, 96.0, '{}'::jsonb)`,
    [TEST_CLOUD]
  );

  await assert.rejects(
    () =>
      memberSvc.uploadMemberPendingImage(
        {
          userId: memId,
          role: "member",
          accountStatus: "active",
          postId: memPostId,
          displayOrder: 0,
          mainBytes: img3,
          thumbBytes: thumb1,
        },
        { userSupabase: adapter, admin: adapter, uploadPendingPair: fakeUploadPendingPair }
      ),
    (err) => err?.status === 503 && err?.textOnlyAllowed === true
  );

  // Text-only post insertion still works cleanly
  const txtRes = await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Text-only Fajr reminder while photo uploads are paused.', 'pending')
     returning id, status`,
    [textOnlyPostId, memId, chapterId]
  );
  assert.equal(txtRes.rows[0].status, "pending");

  // 7. Cloudinary promotion MUST keep original file_size_bytes immutable & preserve member quota;
  //    deleting legacy & Cloudinary records MUST release exact file_size_bytes.
  const promotedId = piRows1.rows[0].id;
  await db.query(
    `update public.post_images
     set storage_provider = 'cloudinary',
         storage_bucket = 'cloudinary',
         cloudinary_public_id = 'rijal-al-fajr/gallery/promo-test-1',
         cloudinary_delivery_type = 'authenticated',
         cloudinary_version = 1001,
         cloudinary_format = 'webp',
         cloudinary_master_bytes = 950000,
         cloudinary_derived_bytes = 12000
     where id = $1`,
    [promotedId]
  );
  const memAfterPromo = await db.query(
    `select storage_bytes_used from public.profiles where id = $1`,
    [memId]
  );
  assert.equal(
    Number(memAfterPromo.rows[0].storage_bytes_used),
    png1.length + webp2.length,
    "Cloudinary promotion must preserve original file_size_bytes quota without adding cloudinary master/derived bytes"
  );

  // Trigger must forbid altering file_size_bytes during/after Cloudinary promotion
  await assert.rejects(
    () =>
      db.query(
        `update public.post_images set file_size_bytes = 950000 where id = $1`,
        [promotedId]
      ),
    /Original file_size_bytes cannot be overwritten during Cloudinary promotion/
  );

  // Seed legacy public Supabase image record for same member & verify cumulative quota + clean deletion release
  const legacyPostId = "cccccccc-0000-4000-8000-000000000099";
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status, published_at)
     values ($1, $2, $3, 'Legacy community post already published in public bucket.', 'approved', now())`,
    [legacyPostId, memId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values ($1, $2, 'community-media-public', 'mem/legacy/1.webp', 'mem/legacy/1_thumb.webp', 'image/webp', 500000, $3, 0)`,
    [legacyPostId, memId, "b".repeat(64)]
  );
  const withLegacy = await db.query(
    `select storage_bytes_used from public.profiles where id = $1`,
    [memId]
  );
  assert.equal(Number(withLegacy.rows[0].storage_bytes_used), png1.length + webp2.length + 500000);

  // Deleting Cloudinary-promoted image releases original png1.length; deleting legacy post releases 500000
  await db.query(`delete from public.post_images where id = $1`, [promotedId]);
  await db.query(`delete from public.posts where id = $1`, [legacyPostId]);
  const afterDeletes = await db.query(
    `select storage_bytes_used from public.profiles where id = $1`,
    [memId]
  );
  assert.equal(
    Number(afterDeletes.rows[0].storage_bytes_used),
    webp2.length,
    "Deleting legacy + promoted rows must release their exact original file_size_bytes"
  );

  return {
    pglitePassed: true,
    uploadedBytesRecorded: res1.fileSizeBytes + res2.fileSizeBytes,
    quotaAfterPromoAndDeletes: Number(afterDeletes.rows[0].storage_bytes_used),
    cleanupJobsQueuedOnStorageFailure: cleanupQueued.rows[0].cnt,
    textOnlyPostStatusDuringBlock: txtRes.rows[0].status,
  };
}

// ---------------------------------------------------------------------------
// Part C: Pre-0013 Migration Behaviour (0001..0012 only, NO 0013 applied)
// ---------------------------------------------------------------------------
async function runPartPre0013() {
  let PGlite;
  let pgcrypto;
  try {
    const scratchPkg =
      "C:/Users/sahib/.gemini/antigravity/brain/6706c37d-f357-48b7-92c4-1a1ff44bdf5b/scratch/package.json";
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
    create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
    create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), ''); $$;
    create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
    create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null);
    create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(regexp_replace(name, '/[^/]+$', ''), '/'); $$;
    grant usage on schema auth, storage, public to anon, authenticated, service_role;
  `);

  const migDir = path.join(ROOT_DIR, "supabase", "migrations");
  const pre0013Files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith(".sql") && f.slice(0, 4) <= "0012")
    .sort();
  for (const f of pre0013Files) {
    await db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
  }

  const memId = "dddddddd-0000-4000-8000-000000000001";
  const chapterId = "eeeeeeee-0000-4000-8000-000000000001";
  const postId = "ffffffff-0000-4000-8000-000000000001";
  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data) values ($1, 'pre@test.local', '{"display_name":"PreMem"}')`,
    [memId]
  );
  await db.query(`update public.profiles set role = 'member', status = 'active' where id = $1`, [memId]);
  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status) values ($1, 'pre-masjid', 'Pre 0013 Masjid', 'Srinagar', 'Area', 'active')`,
    [chapterId]
  );
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values ($1, $2, $3, 'Text post created before 0013.', 'pending')`,
    [postId, memId, chapterId]
  );

  const storageState = { removes: [], failNextRemove: false };
  const adapter = createPgliteSupabaseAdapter(db, storageState);
  let usageHttpCalledPre0013 = 0;

  const memberSvcPre = loadTsModule("src/lib/media/member-upload-service.ts", {
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => adapter },
    "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    "@/lib/supabase/server": { createSupabaseServerClient: async () => adapter },
  });

  // 1. Missing rate-limit RPC + missing usage schema fails closed 503 BEFORE any Cloudinary fetchUsage or storage upload!
  let storageUploadCalled = false;
  await assert.rejects(
    () =>
      memberSvcPre.uploadMemberPendingImage(
        {
          userId: memId,
          role: "member",
          accountStatus: "active",
          postId,
          displayOrder: 0,
          mainBytes: makePngBuffer(400, 400),
          thumbBytes: makeWebpVp8xBuffer(200, 200),
        },
        {
          userSupabase: adapter,
          admin: adapter,
          usageDeps: {
            admin: adapter,
            fetchUsage: async () => {
              usageHttpCalledPre0013++;
              throw new Error("Should not call Cloudinary /usage API when telemetry schema is missing");
            },
            getCloudName: () => TEST_CLOUD,
          },
          uploadPendingPair: async () => {
            storageUploadCalled = true;
            throw new Error("Should never upload pending pair when telemetry fails closed");
          },
        }
      ),
    (err) => err?.status === 503 && err?.textOnlyAllowed === true
  );
  assert.equal(usageHttpCalledPre0013, 0);
  assert.equal(storageUploadCalled, false);

  // 2. Pre-0013 cleanup queue absence + immediate remove failure MUST NEVER return a misleading success response!
  const fakeHealthyDeps = {
    admin: {
      rpc: async () => ({
        data: [{ decision: "use_cached", snapshot_id: "snap-pre" }],
        error: null,
      }),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: "snap-pre",
                cloud_name: TEST_CLOUD,
                fetched_at: new Date().toISOString(),
                provider_last_updated: new Date().toISOString().slice(0, 10),
                credits_used_percent: 10,
              },
              error: null,
            }),
          }),
        }),
      }),
    },
    getCloudName: () => TEST_CLOUD,
  };
  storageState.failNextRemove = true;
  await assert.rejects(
    () =>
      memberSvcPre.uploadMemberPendingImage(
        {
          userId: memId,
          role: "member",
          accountStatus: "active",
          postId,
          displayOrder: 0,
          mainBytes: makePngBuffer(400, 400),
          thumbBytes: makeWebpVp8xBuffer(200, 200),
        },
        {
          userSupabase: adapter,
          admin: {
            ...adapter,
            from: (t) => {
              if (t === "post_images") {
                const real = adapter.from(t);
                return {
                  ...real,
                  insert: async () => ({ error: { message: "Simulated DB error pre-0013" } }),
                };
              }
              return adapter.from(t);
            },
          },
          usageDeps: fakeHealthyDeps,
          uploadPendingPair: async ({ mainBytes, mimeType }) => ({
            storageBucket: "community-media-pending",
            storagePath: "mem/pre/1.png",
            thumbnailPath: "mem/pre/1_thumb.webp",
            mimeType,
            fileSizeBytes: mainBytes.length,
            sha256Hash: crypto.createHash("sha256").update(mainBytes).digest("hex"),
          }),
        }
      ),
    (err) => err?.status === 400
  );
  assert.equal(storageState.removes.length, 1, "Immediate remove must still be attempted before 0013 queue exists");

  // 3. Text-only pending post remains persisted cleanly pre-0013
  const txtCheck = await db.query(`select status from public.posts where id = $1`, [postId]);
  assert.equal(txtCheck.rows[0].status, "pending");

  return {
    pre0013Passed: true,
    wastedUsageHttpCalls: usageHttpCalledPre0013,
    textPostStatus: txtCheck.rows[0].status,
  };
}

// ---------------------------------------------------------------------------
// Part D: Abandoned Draft Cleanup Predicate Verification (Non-destructive)
// ---------------------------------------------------------------------------
function isProposedAbandonedDraftEligible(post, nowMs) {
  const MAX_DRAFT_AGE_MS = 24 * 60 * 60 * 1000;
  if (post.status !== "pending") return false;
  if (post.moderated_by !== null || post.moderated_at !== null || post.published_at !== null) {
    return false;
  }
  if (!post.is_unfinalized_media_draft) return false;
  if (post.image_count > 0 || post.comment_count > 0 || post.reaction_count > 0 || post.report_count > 0) {
    return false;
  }
  return nowMs - Date.parse(post.created_at) >= MAX_DRAFT_AGE_MS;
}

function runPartDraftConditions() {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const oldIso = "2026-12-01T10:00:00Z"; // 26h old
  const freshIso = "2026-12-02T10:00:00Z"; // 2h old

  const base = {
    id: "d1",
    status: "pending",
    moderated_by: null,
    moderated_at: null,
    published_at: null,
    is_unfinalized_media_draft: true,
    image_count: 0,
    comment_count: 0,
    reaction_count: 0,
    report_count: 0,
    created_at: oldIso,
  };

  // Must NEVER delete posts with uploaded images
  assert.equal(isProposedAbandonedDraftEligible({ ...base, image_count: 1 }, now), false);
  // Must NEVER delete approved / rejected / removed posts
  assert.equal(isProposedAbandonedDraftEligible({ ...base, status: "approved" }, now), false);
  assert.equal(isProposedAbandonedDraftEligible({ ...base, status: "rejected" }, now), false);
  assert.equal(isProposedAbandonedDraftEligible({ ...base, status: "removed" }, now), false);
  // Must preserve legitimate text-only pending posts (even if >24h old!)
  assert.equal(
    isProposedAbandonedDraftEligible({ ...base, is_unfinalized_media_draft: false }, now),
    false
  );
  // Must respect 24h age threshold
  assert.equal(isProposedAbandonedDraftEligible({ ...base, created_at: freshIso }, now), false);
  // Must select genuinely abandoned empty unfinalized media drafts idempotently
  assert.equal(isProposedAbandonedDraftEligible(base, now), true);

  return { draftConditionsPassed: true };
}

async function main() {
  const partA = await runPartA();
  const partB = await runPartB();
  const partPre0013 = await runPartPre0013();
  const partDraft = runPartDraftConditions();
  console.log(JSON.stringify({ partA, partB, partPre0013, partDraft }, null, 2));
}

main().catch((err) => {
  console.error("Phase 3A verification failed:", err);
  process.exit(1);
});
