/**
 * Phase 3I — Staging End-to-End Verification Harness (Safety-Gated)
 *
 * Dry-run by default. Refuses to execute any mutating database, HTTP, or
 * Cloudinary workflow unless ALL explicit staging isolation gates pass:
 *   1. `--execute` CLI flag
 *   2. `PHASE3I_CONFIRM_STAGING=YES` in process environment
 *   3. Existing `--staging-env=<path>` (defaults to `.env.staging`; never overridden
 *      by ambient `process.env` secrets/targets)
 *   4. Explicit target allowlist flags matching the loaded staging env file:
 *        --allow-supabase-ref=<staging-project-ref>
 *        --allow-cloudinary-cloud=<staging-cloud-name>
 *        --allow-site-url=<staging-origin>
 *   5. Loaded Supabase project ref & Cloudinary cloud must NOT match `.env.local`
 *      (unless `--allow-same-as-env-local` is intentionally passed — omitted by default
 *      so local production credentials cannot pass accidentally).
 *
 * Usage (Dry-Run Preflight — zero network or DB calls):
 *   node scripts/verify-cloudinary-phase3i-staging.mjs --staging-env=.env.staging
 *
 * Usage (Staging Execution after isolation & migrations are confirmed):
 *   PHASE3I_CONFIRM_STAGING=YES node scripts/verify-cloudinary-phase3i-staging.mjs \
 *     --execute \
 *     --staging-env=.env.staging \
 *     --allow-supabase-ref=<staging-ref> \
 *     --allow-cloudinary-cloud=<staging-cloud> \
 *     --allow-site-url=<staging-origin>
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const cloudinary = require("cloudinary").v2;
const { createClient } = require("@supabase/supabase-js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const ALLOWED_STAGING_ENV_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SITE_URL",
  "CRON_SECRET",
  "CLOUDINARY_CLOUD_NAME",
  "NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "PHASE3I_TEST_CHAPTER_ID",
  "PHASE3I_MEMBER_EMAIL",
  "PHASE3I_MEMBER_PASSWORD",
  "PHASE3I_MODERATOR_EMAIL",
  "PHASE3I_MODERATOR_PASSWORD",
  "PHASE3I_ADMIN_EMAIL",
  "PHASE3I_ADMIN_PASSWORD",
  "PHASE3I_STAGING_DATABASE_URL",
];

export function parseCliArgs(argv) {
  const args = {
    execute: false,
    envFile: ".env.staging",
    allowSupabaseRef: "",
    allowCloudinaryCloud: "",
    allowSiteUrl: "",
    reportPath: "",
  };

  for (const raw of argv) {
    if (raw === "--execute") {
      args.execute = true;
    } else if (raw.startsWith("--staging-env=")) {
      args.envFile = raw.slice("--staging-env=".length).trim();
    } else if (raw.startsWith("--allow-supabase-ref=")) {
      args.allowSupabaseRef = raw.slice("--allow-supabase-ref=".length).trim();
    } else if (raw.startsWith("--allow-cloudinary-cloud=")) {
      args.allowCloudinaryCloud = raw.slice("--allow-cloudinary-cloud=".length).trim();
    } else if (raw.startsWith("--allow-site-url=")) {
      args.allowSiteUrl = raw.slice("--allow-site-url=".length).trim();
    } else if (raw.startsWith("--report=")) {
      args.reportPath = raw.slice("--report=".length).trim();
    }
  }
  return args;
}

export function loadEnvFile(relOrAbsPath) {
  const resolved = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : path.resolve(ROOT_DIR, relOrAbsPath);
  if (!fs.existsSync(resolved)) {
    return { resolved, loaded: false, values: {} };
  }
  const values = {};
  const lines = fs.readFileSync(resolved, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    values[key] = val;
  }
  return { resolved, loaded: true, values };
}

export function extractSupabaseRef(supabaseUrl) {
  try {
    const u = new URL(supabaseUrl);
    return u.hostname.split(".")[0] ?? "";
  } catch {
    return "";
  }
}

export function normalizeOrigin(rawUrl) {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return "";
  }
}

/**
 * Scrubs secrets, bearer credentials, cookies, JWTs, database URLs, and
 * Cloudinary signed-URL signature segments from logs, errors, and reports.
 */
export function redactSensitiveText(input, env = {}) {
  const raw = typeof input === "string" ? input : JSON.stringify(input) ?? "";
  let out = raw;

  const secretKeys = [
    "CLOUDINARY_API_SECRET",
    "CLOUDINARY_API_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "CRON_SECRET",
    "PHASE3I_MEMBER_PASSWORD",
    "PHASE3I_MODERATOR_PASSWORD",
    "PHASE3I_ADMIN_PASSWORD",
    "PHASE3I_STAGING_DATABASE_URL",
  ];
  for (const k of secretKeys) {
    const v = env[k];
    if (typeof v === "string" && v.length >= 4) {
      out = out.split(v).join(`[REDACTED_${k}]`);
    }
  }

  out = out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(
      /sb-[A-Za-z0-9-]+-auth-token=[^;\s"']+/gi,
      "sb-[PROJECT]-auth-token=[REDACTED_COOKIE]"
    )
    .replace(/\/s--[A-Za-z0-9_-]+--\//g, "/s--[REDACTED_SIG]--/")
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
      "[REDACTED_JWT]"
    )
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_PG_URL]");

  return out;
}

const tsModuleCache = new Map();
function loadTsModule(relPath) {
  if (tsModuleCache.has(relPath)) return tsModuleCache.get(relPath);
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
  tsModuleCache.set(relPath, mod.exports);

  const localRequire = (specifier) => {
    if (specifier === "server-only") return {};
    if (specifier === "cloudinary") return require("cloudinary");
    if (specifier === "next/cache") return { unstable_cache: (fn) => fn };
    if (specifier.startsWith(".")) {
      const relBase = path.relative(ROOT_DIR, path.resolve(path.dirname(fullPath), specifier));
      for (const candidate of [`${relBase}.ts`, `${relBase}.tsx`, path.join(relBase, "index.ts")]) {
        if (fs.existsSync(path.join(ROOT_DIR, candidate))) return loadTsModule(candidate);
      }
    }
    if (specifier.startsWith("@/")) {
      const subRelTs = path.join("src", `${specifier.slice(2)}.ts`);
      if (fs.existsSync(path.join(ROOT_DIR, subRelTs))) return loadTsModule(subRelTs);
      return loadTsModule(path.join("src", `${specifier.slice(2)}.tsx`));
    }
    return require(specifier);
  };

  const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`;
  const fn = vm.runInThisContext(wrapped, { filename: fullPath });
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  tsModuleCache.set(relPath, mod.exports);
  return mod.exports;
}

function createMinimalWebpBuffer() {
  return Buffer.from(
    "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
    "base64"
  );
}

function createMinimalPdfBuffer(runId) {
  return Buffer.from(
    `%PDF-1.4\n% ${runId}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    "ascii"
  );
}

export function evaluateStagingIsolation(args, envData, localEnvData) {
  // Never let ambient shell process.env override the explicit staging env file
  const stagingEnv = {};
  for (const key of ALLOWED_STAGING_ENV_KEYS) {
    if (envData.values[key] !== undefined) {
      stagingEnv[key] = envData.values[key];
    }
  }

  const requiredBase = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "NEXT_PUBLIC_SITE_URL",
    "CRON_SECRET",
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
  ];
  const requiredActors = [
    "PHASE3I_TEST_CHAPTER_ID",
    "PHASE3I_MEMBER_EMAIL",
    "PHASE3I_MEMBER_PASSWORD",
    "PHASE3I_MODERATOR_EMAIL",
    "PHASE3I_MODERATOR_PASSWORD",
    "PHASE3I_ADMIN_EMAIL",
    "PHASE3I_ADMIN_PASSWORD",
  ];

  const missingBase = requiredBase.filter((k) => !stagingEnv[k]);
  const missingActors = requiredActors.filter((k) => !stagingEnv[k]);

  const supabaseRef = extractSupabaseRef(stagingEnv.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const cloudName = stagingEnv.CLOUDINARY_CLOUD_NAME ?? "";
  const siteOrigin = normalizeOrigin(stagingEnv.NEXT_PUBLIC_SITE_URL ?? "");

  const localRef = localEnvData?.loaded
    ? extractSupabaseRef(localEnvData.values.NEXT_PUBLIC_SUPABASE_URL ?? "")
    : "";
  const localCloud = localEnvData?.loaded
    ? localEnvData.values.CLOUDINARY_CLOUD_NAME ?? ""
    : "";

  const matchesLocalSupabase = Boolean(localRef && supabaseRef && localRef === supabaseRef);
  const matchesLocalCloud = Boolean(localCloud && cloudName && localCloud === cloudName);
  const allowSiteOrigin = normalizeOrigin(args.allowSiteUrl);

  const gates = {
    envFileExists: envData.loaded,
    hasExecuteFlag: args.execute,
    hasConfirmEnvVar: process.env.PHASE3I_CONFIRM_STAGING === "YES",
    supabaseRefMatchesAllowlist:
      Boolean(args.allowSupabaseRef) && supabaseRef === args.allowSupabaseRef,
    cloudinaryCloudMatchesAllowlist:
      Boolean(args.allowCloudinaryCloud) && cloudName === args.allowCloudinaryCloud,
    siteUrlMatchesAllowlist:
      Boolean(allowSiteOrigin) && siteOrigin === allowSiteOrigin,
    isolatedFromEnvLocalSupabase: !matchesLocalSupabase,
    isolatedFromEnvLocalCloudinary: !matchesLocalCloud,
    directPgUrlConfigured: Boolean(stagingEnv.PHASE3I_STAGING_DATABASE_URL),
  };

  const summary = {
    mode: args.execute ? "EXECUTE" : "DRY_RUN_PREFLIGHT",
    envFilePath: envData.resolved,
    envFileLoaded: envData.loaded,
    supabaseProjectRef: supabaseRef || "<missing>",
    cloudinaryCloudName: cloudName || "<missing>",
    siteOrigin: siteOrigin || "<missing>",
    missingBaseEnvVars: missingBase,
    missingTestActorVars: missingActors,
    isolationGates: gates,
  };

  const errors = [];
  if (!gates.envFileExists) {
    errors.push(`Staging env file does not exist: ${envData.resolved}`);
  }
  if (!gates.hasConfirmEnvVar) {
    errors.push("PHASE3I_CONFIRM_STAGING=YES environment variable is required.");
  }
  if (!gates.supabaseRefMatchesAllowlist) {
    errors.push(
      `Supabase ref '${supabaseRef}' does not match --allow-supabase-ref='${args.allowSupabaseRef}'.`
    );
  }
  if (!gates.cloudinaryCloudMatchesAllowlist) {
    errors.push(
      `Cloudinary cloud '${cloudName}' does not match --allow-cloudinary-cloud='${args.allowCloudinaryCloud}'.`
    );
  }
  if (!gates.siteUrlMatchesAllowlist) {
    errors.push(
      `Site URL origin '${siteOrigin}' does not match --allow-site-url='${allowSiteOrigin}'.`
    );
  }
  if (matchesLocalSupabase) {
    errors.push(
      `Target Supabase project ref '${supabaseRef}' matches .env.local (blocked to protect production).`
    );
  }
  if (matchesLocalCloud) {
    errors.push(
      `Target Cloudinary cloud '${cloudName}' matches .env.local (blocked to protect production).`
    );
  }
  if (missingBase.length > 0 || missingActors.length > 0) {
    errors.push(
      `Missing required staging variables: ${[...missingBase, ...missingActors].join(", ")}`
    );
  }

  return { stagingEnv, summary, errors };
}

async function loginSupabaseSession(supabaseUrl, anonKey, email, password) {
  const client = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    throw new Error(`Staging login failed for ${email}: ${error?.message ?? "no session"}`);
  }
  return {
    client,
    userId: data.user.id,
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    projectRef: extractSupabaseRef(supabaseUrl),
  };
}

function buildSupabaseAuthCookieHeader(projectRef, session) {
  const payload = JSON.stringify({
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: session.userId },
  });
  const encoded = `base64-${Buffer.from(payload, "utf8").toString("base64url")}`;
  return `sb-${projectRef}-auth-token=${encoded}`;
}

async function verifyMigrationsAndCatalog(stagingEnv, admin) {
  // Check core 0013..0016 tables & grants via PostgREST service_role first
  const requiredTables = [
    "media_assets",
    "media_upload_intents",
    "media_cleanup_queue",
    "media_promotion_reservations",
    "cloudinary_usage_snapshots",
    "cloudinary_usage_refresh_leases",
    "media_upload_rate_limits",
  ];
  for (const tbl of requiredTables) {
    const { error } = await admin.from(tbl).select("*").limit(0);
    if (error) {
      throw new Error(`Staging schema/grant preflight failed for table '${tbl}': ${error.message}`);
    }
  }

  // Verify 0013/0018 gallery RPC signature returns expected fields cleanly
  const { error: galErr } = await admin.rpc("get_public_gallery_page", {
    p_chapter_slug: null,
    p_category: null,
    p_since: null,
    p_limit: 1,
    p_offset: 0,
  });
  if (galErr) {
    throw new Error(`Staging preflight failed for get_public_gallery_page: ${galErr.message}`);
  }

  // If direct PostgreSQL access is configured and `pg` is installed, inspect exact
  // supabase_migrations.schema_migrations & pg_proc search_path/definitions directly.
  if (!stagingEnv.PHASE3I_STAGING_DATABASE_URL) {
    return {
      postgrestTablesAndRpcReady: true,
      directPgCatalogChecked: false,
      directPgNote: "NOT VERIFIED via pg_catalog (PHASE3I_STAGING_DATABASE_URL not set)",
    };
  }

  let pgMod;
  try {
    pgMod = await import("pg");
  } catch {
    return {
      postgrestTablesAndRpcReady: true,
      directPgCatalogChecked: false,
      directPgNote: "NOT VERIFIED via pg_catalog (`pg` driver not installed)",
    };
  }

  const PgClient = pgMod.default?.Client ?? pgMod.Client;
  const pgClient = new PgClient({ connectionString: stagingEnv.PHASE3I_STAGING_DATABASE_URL });
  await pgClient.connect();
  try {
    const migRes = await pgClient.query(
      `select version from supabase_migrations.schema_migrations order by version`
    );
    const versions = migRes.rows.map((r) => String(r.version));
    const procRes = await pgClient.query(`
      select p.proname, p.prosecdef, p.proconfig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in (
          'consume_media_rate_limit',
          'sync_profile_storage_bytes',
          'get_public_gallery_page'
        )
      order by p.proname
    `);
    for (const row of procRes.rows) {
      assert.equal(row.prosecdef, true, `${row.proname} must be SECURITY DEFINER`);
      assert.deepEqual(
        row.proconfig,
        ["search_path=pg_catalog, pg_temp"],
        `${row.proname} must have search_path=pg_catalog, pg_temp (0017/0018)`
      );
    }
    return {
      postgrestTablesAndRpcReady: true,
      directPgCatalogChecked: true,
      recordedMigrationVersions: versions,
      hardenedFunctionsVerified: procRes.rows.map((r) => r.proname),
    };
  } finally {
    await pgClient.end();
  }
}

async function runGenuinePgConcurrencyTest(stagingEnv, admin, cleanupTracker, runId) {
  if (!stagingEnv.PHASE3I_STAGING_DATABASE_URL) {
    return {
      status: "NOT TESTED",
      reason: "PHASE3I_STAGING_DATABASE_URL not configured for direct multi-connection lock test",
    };
  }

  let pgMod;
  try {
    pgMod = await import("pg");
  } catch {
    return {
      status: "NOT TESTED",
      reason: "`pg` package not installed in workspace for direct multi-connection PostgreSQL test",
    };
  }

  const PgClient = pgMod.default?.Client ?? pgMod.Client;
  const c1 = new PgClient({ connectionString: stagingEnv.PHASE3I_STAGING_DATABASE_URL });
  const c2 = new PgClient({ connectionString: stagingEnv.PHASE3I_STAGING_DATABASE_URL });
  await Promise.all([c1.connect(), c2.connect()]);

  try {
    // Seed 2 short-lived test cleanup jobs scoped strictly to this runId, then prove
    // two simultaneous BEGIN/SKIP LOCKED transactions claim disjoint rows.
    const key1 = `delete_cloudinary_asset:cloudinary:authenticated:phase3i/conc/${runId}_1:none`;
    const key2 = `delete_cloudinary_asset:cloudinary:authenticated:phase3i/conc/${runId}_2:none`;
    await Promise.all([
      admin.rpc("enqueue_or_rearm_media_cleanup_job", {
        p_idempotency_key: key1,
        p_operation_type: "delete_cloudinary_asset",
        p_storage_provider: "cloudinary",
        p_asset_identifier: `phase3i/conc/${runId}_1`,
        p_delivery_type: "authenticated",
        p_payload: { runId, concurrencyTest: true },
      }),
      admin.rpc("enqueue_or_rearm_media_cleanup_job", {
        p_idempotency_key: key2,
        p_operation_type: "delete_cloudinary_asset",
        p_storage_provider: "cloudinary",
        p_asset_identifier: `phase3i/conc/${runId}_2`,
        p_delivery_type: "authenticated",
        p_payload: { runId, concurrencyTest: true },
      }),
    ]);

    const { data: seededRows } = await admin
      .from("media_cleanup_queue")
      .select("id")
      .in("idempotency_key", [key1, key2]);
    for (const r of seededRows ?? []) cleanupTracker.cleanupQueueIds.push(r.id);

    await Promise.all([c1.query("BEGIN"), c2.query("BEGIN")]);
    const [b1, b2] = await Promise.all([
      c1.query(`select id from public.claim_media_cleanup_batch('p3i-conc-1', 1, 30)`),
      c2.query(`select id from public.claim_media_cleanup_batch('p3i-conc-2', 1, 30)`),
    ]);
    const ids1 = new Set(b1.rows.map((r) => r.id));
    const ids2 = new Set(b2.rows.map((r) => r.id));
    const overlap = [...ids1].filter((id) => ids2.has(id));
    assert.equal(overlap.length, 0, "Simultaneous SKIP LOCKED claims must never overlap");
    await Promise.all([c1.query("ROLLBACK"), c2.query("ROLLBACK")]);

    return {
      status: "PASS",
      connection1Claimed: [...ids1].length,
      connection2Claimed: [...ids2].length,
      overlapCount: overlap.length,
    };
  } finally {
    await Promise.all([c1.end(), c2.end()]);
  }
}

async function runStagingE2E(stagingEnv, args) {
  // Apply ONLY validated staging env vars for server-only TS modules loaded below
  for (const key of ALLOWED_STAGING_ENV_KEYS) {
    if (stagingEnv[key] !== undefined) {
      process.env[key] = stagingEnv[key];
    } else {
      delete process.env[key];
    }
  }

  cloudinary.config({
    cloud_name: stagingEnv.CLOUDINARY_CLOUD_NAME,
    api_key: stagingEnv.CLOUDINARY_API_KEY,
    api_secret: stagingEnv.CLOUDINARY_API_SECRET,
    secure: true,
  });

  const admin = createClient(
    stagingEnv.NEXT_PUBLIC_SUPABASE_URL,
    stagingEnv.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const postModSvc = loadTsModule("src/lib/media/post-moderation-service.ts");
  const curatedSvc = loadTsModule("src/lib/media/curated-media-service.ts");
  const mediaSvc = loadTsModule("src/lib/media/media-service.ts");
  const usageSvc = loadTsModule("src/lib/media/cloudinary-usage.ts");
  const publicData = loadTsModule("src/lib/data/public.ts");
  const cloudClient = loadTsModule("src/lib/media/cloudinary-client.ts");

  const runId = `p3i-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const marker = `[PHASE3I-RUN-${runId}]`;
  const siteUrl = normalizeOrigin(stagingEnv.NEXT_PUBLIC_SITE_URL);

  const tracker = {
    runId,
    postIds: [],
    eventIds: [],
    intentIds: [],
    assetIds: [],
    cleanupQueueIds: [],
    cloudinaryAssets: [], // Array<{ publicId, deliveryType, expectedRunId?, expectedIntentId? }>
    storageObjects: [], // Array<{ bucket, path }>
  };

  const results = {
    runId,
    marker,
    preflight: {},
    policyInvariants: {},
    scenarios: {},
    cleanup: {},
  };

  let memberBaselineBytes = null;
  let memberUserId = null;

  try {
    // 0. Preflight: verify migrations/schema & distinct staging test actors
    const schemaPreflight = await verifyMigrationsAndCatalog(stagingEnv, admin);
    const member = await loginSupabaseSession(
      stagingEnv.NEXT_PUBLIC_SUPABASE_URL,
      stagingEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      stagingEnv.PHASE3I_MEMBER_EMAIL,
      stagingEnv.PHASE3I_MEMBER_PASSWORD
    );
    const moderator = await loginSupabaseSession(
      stagingEnv.NEXT_PUBLIC_SUPABASE_URL,
      stagingEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      stagingEnv.PHASE3I_MODERATOR_EMAIL,
      stagingEnv.PHASE3I_MODERATOR_PASSWORD
    );
    const staffAdmin = await loginSupabaseSession(
      stagingEnv.NEXT_PUBLIC_SUPABASE_URL,
      stagingEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      stagingEnv.PHASE3I_ADMIN_EMAIL,
      stagingEnv.PHASE3I_ADMIN_PASSWORD
    );

    const { data: actorProfiles } = await admin
      .from("profiles")
      .select("id, role, status, storage_bytes_used")
      .in("id", [member.userId, moderator.userId, staffAdmin.userId]);
    const byId = new Map((actorProfiles ?? []).map((p) => [p.id, p]));
    const mProf = byId.get(member.userId);
    const modProf = byId.get(moderator.userId);
    const admProf = byId.get(staffAdmin.userId);

    assert.equal(mProf?.role, "member", "Staging member actor must have role 'member'");
    assert.equal(mProf?.status, "active", "Staging member actor must be active");
    assert.ok(
      modProf && ["moderator", "super_admin"].includes(modProf.role) && modProf.status === "active",
      "Staging moderator actor must be active moderator/super_admin"
    );
    assert.ok(
      admProf &&
        ["chapter_coordinator", "moderator", "super_admin"].includes(admProf.role) &&
        admProf.status === "active",
      "Staging admin actor must be active staff/admin"
    );
    assert.notEqual(
      member.userId,
      moderator.userId,
      "Staging member and moderator must be distinct identities"
    );

    memberUserId = member.userId;
    memberBaselineBytes = Number(mProf.storage_bytes_used) || 0;

    const { data: chapterRow } = await admin
      .from("chapters")
      .select("id, slug, name, district, status")
      .eq("id", stagingEnv.PHASE3I_TEST_CHAPTER_ID)
      .single();
    assert.equal(chapterRow?.status, "active", "Staging test chapter must exist and be active");

    results.preflight = {
      ...schemaPreflight,
      actorsVerified: true,
      chapterSlug: chapterRow.slug,
      memberBaselineBytes,
    };

    // Verify policy constants remain unchanged
    assert.equal(mediaSvc.MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA, 50 * 1024 * 1024);
    assert.equal(mediaSvc.MEDIA_QUOTAS.MAX_FILE_BYTES, 5 * 1024 * 1024);
    assert.equal(mediaSvc.MEDIA_QUOTAS.MAX_IMAGES_PER_POST, 2);
    assert.equal(usageSvc.USAGE_WARNING_THRESHOLD_PERCENT, 80);
    assert.equal(usageSvc.USAGE_BLOCK_THRESHOLD_PERCENT, 95);
    assert.equal(usageSvc.USAGE_HARD_STALENESS_MS, 6 * 60 * 60 * 1000);
    results.policyInvariants = {
      quota50MbIntact: true,
      maxFile5MbAndMax2ImagesIntact: true,
      usage80Warn95Block6hStaleIntact: true,
    };

    const memberCookie = buildSupabaseAuthCookieHeader(member.projectRef, member);
    const adminCookie = buildSupabaseAuthCookieHeader(staffAdmin.projectRef, staffAdmin);
    const webp = createMinimalWebpBuffer();

    // -----------------------------------------------------------------------
    // Scenario 9: Unauthorized cron calls must return 401
    // -----------------------------------------------------------------------
    const unauthCron = await fetch(`${siteUrl}/api/cron/media-cleanup`, { method: "POST" });
    assert.equal(unauthCron.status, 401);
    const badCron = await fetch(`${siteUrl}/api/cron/media-cleanup`, {
      method: "POST",
      headers: { Authorization: `Bearer wrong-secret-${runId}` },
    });
    assert.equal(badCron.status, 401);
    results.scenarios.scenario9_unauthorizedCronRejected = { passed: true, status: 401 };

    // -----------------------------------------------------------------------
    // Scenario 1: Member pending post + /api/media/upload
    // -----------------------------------------------------------------------
    const { data: post1, error: p1Err } = await member.client
      .from("posts")
      .insert({
        author_id: member.userId,
        chapter_id: chapterRow.id,
        content: `${marker} Approved gallery verification post`,
        activity_category: "fajr_gathering",
        status: "pending",
      })
      .select("id")
      .single();
    if (p1Err || !post1) throw new Error(`Post 1 create failed: ${p1Err?.message}`);
    tracker.postIds.push(post1.id);

    const form1 = new FormData();
    form1.set("postId", post1.id);
    form1.set("displayOrder", "0");
    form1.set("width", "1");
    form1.set("height", "1");
    form1.set("main", new File([webp], "main.webp", { type: "image/webp" }));
    form1.set("thumb", new File([webp], "thumb.webp", { type: "image/webp" }));

    const upRes1 = await fetch(`${siteUrl}/api/media/upload`, {
      method: "POST",
      headers: { Cookie: memberCookie },
      body: form1,
    });
    const upBody1 = await upRes1.json();
    assert.equal(upRes1.status, 200, `Upload 1 failed: ${upBody1?.error}`);

    const { data: imgs1 } = await admin.from("post_images").select("*").eq("post_id", post1.id);
    assert.equal(imgs1?.length, 1);
    const pendingImg1 = imgs1[0];
    assert.equal(pendingImg1.storage_bucket, "community-media-pending");
    tracker.storageObjects.push(
      { bucket: "community-media-pending", path: pendingImg1.storage_path },
      { bucket: "community-media-pending", path: pendingImg1.thumbnail_path }
    );
    const expectedGalleryPublicId = `${cloudClient.CLOUDINARY_GALLERY_FOLDER}/${post1.id}_${pendingImg1.id}`;
    tracker.cloudinaryAssets.push({
      publicId: expectedGalleryPublicId,
      deliveryType: "authenticated",
      expectedPostId: post1.id,
      expectedImageId: pendingImg1.id,
    });

    results.scenarios.scenario1_memberUpload = { passed: true, postId: post1.id };

    // -----------------------------------------------------------------------
    // Scenarios 2 & 3 & 10a: Simultaneous `moderatePostWithMedia` race + Cloudinary promotion
    // -----------------------------------------------------------------------
    const [modApproveA, modApproveB] = await Promise.all([
      postModSvc.moderatePostWithMedia(
        {
          postId: post1.id,
          decision: "approved",
          reason: `${marker} concurrent staging approval A`,
          moderatorId: moderator.userId,
          moderatorRole: modProf.role,
          moderatorStatus: modProf.status,
        },
        { userSupabase: moderator.client, admin }
      ),
      postModSvc.moderatePostWithMedia(
        {
          postId: post1.id,
          decision: "approved",
          reason: `${marker} concurrent staging approval B`,
          moderatorId: moderator.userId,
          moderatorRole: modProf.role,
          moderatorStatus: modProf.status,
        },
        { userSupabase: moderator.client, admin }
      ),
    ]);
    const approveWinners = [modApproveA, modApproveB].filter((r) => !r.error);
    const approveLosers = [modApproveA, modApproveB].filter((r) => Boolean(r.error));
    assert.equal(approveWinners.length, 1, "Exactly one simultaneous approval must succeed");
    assert.equal(approveLosers.length, 1, "Second simultaneous approval must fail deterministically");
    assert.equal(approveWinners[0].approvedViaRpc, true);
    assert.equal(approveWinners[0].promotedCount, 1);

    // Admin API verification: resource exists as authenticated WebP + 480px derived eager thumbnail
    const adminAsset = await cloudClient.fetchAdminResource(
      expectedGalleryPublicId,
      "authenticated"
    );
    assert.ok(adminAsset, "Cloudinary Admin API must return promoted authenticated resource");
    assert.equal(adminAsset.format, "webp");
    assert.equal(adminAsset.context?.custom?.post_id, post1.id);
    assert.equal(adminAsset.context?.custom?.image_id, pendingImg1.id);
    const has480Derived = (adminAsset.derived ?? []).some((d) =>
      String(d.transformation ?? "").includes("w_480")
    );
    assert.ok(has480Derived, "Cloudinary Admin API must confirm w_480 derived thumbnail exists");

    results.scenarios.scenario2_3_realModerationAndAdminVerify = {
      passed: true,
      approvedViaRpc: true,
      derivedThumbnailVerified: true,
    };

    // -----------------------------------------------------------------------
    // Scenario 4: Real gallery service + signed thumbnail/master + /gallery SSR
    // -----------------------------------------------------------------------
    const publicClient = createClient(
      stagingEnv.NEXT_PUBLIC_SUPABASE_URL,
      stagingEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const galleryData = await publicData.fetchPublicGalleryPhotosWithClient(publicClient, {
      chapterSlug: chapterRow.slug,
      category: "fajr_gathering",
      dateRange: "7d",
      page: 1,
      chapters: [chapterRow],
    });
    const matchedPhoto = (galleryData?.photos ?? []).find((p) => p.postId === post1.id);
    assert.ok(matchedPhoto, "Approved post must appear in fetchPublicGalleryPhotosWithClient");
    assert.ok(matchedPhoto.thumbnailUrl.includes("c_limit,q_auto:good,w_480"));
    assert.ok(!matchedPhoto.fullUrl.includes("w_480"));

    const [thumbFetch, fullFetch, ssrRes] = await Promise.all([
      fetch(matchedPhoto.thumbnailUrl),
      fetch(matchedPhoto.fullUrl),
      fetch(`${siteUrl}/gallery?chapter=${encodeURIComponent(chapterRow.slug)}`),
    ]);
    assert.equal(thumbFetch.status, 200, "Signed 480px thumbnail must deliver HTTP 200");
    assert.equal(fullFetch.status, 200, "Signed master URL must deliver HTTP 200");
    assert.equal(ssrRes.status, 200);
    const ssrHtml = await ssrRes.text();
    assert.equal(ssrHtml.includes(stagingEnv.CLOUDINARY_API_SECRET), false);
    assert.equal(ssrHtml.includes(stagingEnv.SUPABASE_SERVICE_ROLE_KEY), false);

    results.scenarios.scenario4_publicDeliveryAndGallery = {
      passed: true,
      thumbStatus: thumbFetch.status,
      fullStatus: fullFetch.status,
    };

    // -----------------------------------------------------------------------
    // Scenario 5: Real `moderatePostWithMedia` rejection + cleanup verification
    // -----------------------------------------------------------------------
    const { data: post2 } = await member.client
      .from("posts")
      .insert({
        author_id: member.userId,
        chapter_id: chapterRow.id,
        content: `${marker} Rejected cleanup verification post`,
        activity_category: "fajr_gathering",
        status: "pending",
      })
      .select("id")
      .single();
    tracker.postIds.push(post2.id);

    const form2 = new FormData();
    form2.set("postId", post2.id);
    form2.set("displayOrder", "0");
    form2.set("main", new File([webp], "reject.webp", { type: "image/webp" }));
    form2.set("thumb", new File([webp], "reject_t.webp", { type: "image/webp" }));
    const upRes2 = await fetch(`${siteUrl}/api/media/upload`, {
      method: "POST",
      headers: { Cookie: memberCookie },
      body: form2,
    });
    assert.equal(upRes2.status, 200);
    const { data: imgs2 } = await admin.from("post_images").select("*").eq("post_id", post2.id);
    for (const i2 of imgs2 ?? []) {
      tracker.storageObjects.push(
        { bucket: "community-media-pending", path: i2.storage_path },
        { bucket: "community-media-pending", path: i2.thumbnail_path }
      );
    }

    const modReject2 = await postModSvc.moderatePostWithMedia(
      {
        postId: post2.id,
        decision: "rejected",
        reason: `${marker} staging rejection`,
        moderatorId: moderator.userId,
        moderatorRole: modProf.role,
        moderatorStatus: modProf.status,
      },
      { userSupabase: moderator.client, admin }
    );
    assert.equal(modReject2.error, undefined, `moderatePostWithMedia reject failed: ${modReject2.error}`);
    const { data: post2ImgsAfter } = await admin.from("post_images").select("id").eq("post_id", post2.id);
    assert.equal(post2ImgsAfter?.length ?? 0, 0, "Rejected post_images rows must be cleared");
    results.scenarios.scenario5_rejectedPostCleanup = { passed: true };

    // -----------------------------------------------------------------------
    // Scenarios 6 & 7: Correct `/api/media/sign-upload` + `/api/media/confirm-upload`
    // + `upsertCuratedEvent` replacement + `deleteCuratedEvent` + PDF check
    // -----------------------------------------------------------------------
    async function uploadAndConfirmEventCover(fileLabel) {
      const signRes = await fetch(`${siteUrl}/api/media/sign-upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ purpose: "event_cover" }),
      });
      const signBody = await signRes.json();
      assert.equal(signRes.status, 200, `sign-upload failed: ${signBody?.error}`);
      tracker.intentIds.push(signBody.intentId);
      tracker.cloudinaryAssets.push({
        publicId: signBody.expectedPublicId,
        deliveryType: "upload",
        expectedIntentId: signBody.intentId,
      });

      const p = signBody.signedUpload.params;
      const fd = new FormData();
      fd.set("file", new File([webp], fileLabel, { type: "image/webp" }));
      fd.set("api_key", signBody.signedUpload.apiKey);
      fd.set("timestamp", String(signBody.signedUpload.timestamp));
      fd.set("signature", signBody.signedUpload.signature);
      fd.set("public_id", p.public_id);
      fd.set("folder", p.folder);
      fd.set("type", p.type);
      fd.set("overwrite", p.overwrite);
      fd.set("transformation", p.transformation);
      fd.set("context", p.context);

      const directRes = await fetch(signBody.signedUpload.uploadUrl, { method: "POST", body: fd });
      const directJson = await directRes.json();
      assert.equal(directRes.status, 200, `Direct Cloudinary upload failed`);

      const confRes = await fetch(`${siteUrl}/api/media/confirm-upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({
          intentId: signBody.intentId,
          version: directJson.version,
          signature: directJson.signature,
        }),
      });
      const confBody = await confRes.json();
      assert.equal(confRes.status, 200, `confirm-upload failed: ${confBody?.error}`);
      tracker.assetIds.push(confBody.asset.id);
      return confBody.asset;
    }

    const cover1 = await uploadAndConfirmEventCover("cover1.webp");
    const cover2 = await uploadAndConfirmEventCover("cover2.webp");

    const evCreate = await curatedSvc.upsertCuratedEvent(
      {
        actorUserId: staffAdmin.userId,
        actorRole: admProf.role,
        actorStatus: admProf.status,
        data: {
          title: `${marker} Staging Event`,
          slug: `phase3i-${runId}`,
          chapterId: chapterRow.id,
          summary: "Phase 3I staging verification event",
          description: "Temporary staging event for Phase 3I",
          startsAt: new Date(Date.now() + 86400 * 1000).toISOString(),
          endsAt: "",
          locationSummary: "Staging Hall",
          coverImageUrl: cover1.secure_url,
          coverMediaAssetId: cover1.id,
          registrationRequired: false,
          maxCapacity: undefined,
          status: "draft",
          reminderDaysBefore: [],
        },
      },
      { userSupabase: staffAdmin.client, admin }
    );
    assert.equal(evCreate.error, undefined, `upsertCuratedEvent create failed: ${evCreate.error}`);
    tracker.eventIds.push(evCreate.eventId);

    // Replace cover1 with cover2 via real `upsertCuratedEvent`
    const evReplace = await curatedSvc.upsertCuratedEvent(
      {
        actorUserId: staffAdmin.userId,
        actorRole: admProf.role,
        actorStatus: admProf.status,
        data: {
          id: evCreate.eventId,
          title: `${marker} Staging Event Replaced`,
          slug: `phase3i-${runId}`,
          chapterId: chapterRow.id,
          summary: "Phase 3I staging verification event updated",
          description: "Temporary staging event cover replacement",
          startsAt: new Date(Date.now() + 86400 * 1000).toISOString(),
          endsAt: "",
          locationSummary: "Staging Hall",
          coverImageUrl: cover2.secure_url,
          coverMediaAssetId: cover2.id,
          registrationRequired: false,
          maxCapacity: undefined,
          status: "draft",
          reminderDaysBefore: [],
        },
      },
      { userSupabase: staffAdmin.client, admin }
    );
    assert.equal(evReplace.error, undefined, `upsertCuratedEvent replace failed: ${evReplace.error}`);

    // Delete event via real `deleteCuratedEvent`
    const evDelete = await curatedSvc.deleteCuratedEvent(
      {
        eventId: evCreate.eventId,
        actorUserId: staffAdmin.userId,
        actorRole: admProf.role,
        actorStatus: admProf.status,
      },
      { userSupabase: staffAdmin.client, admin }
    );
    assert.equal(evDelete.error, undefined, `deleteCuratedEvent failed: ${evDelete.error}`);

    // PDF stays on Supabase `curated-assets`
    const pdfFd = new FormData();
    pdfFd.set("kind", "resource_document");
    pdfFd.set("file", new File([createMinimalPdfBuffer(runId)], `p3i-${runId}.pdf`, { type: "application/pdf" }));
    const pdfRes = await fetch(`${siteUrl}/api/admin/curated-upload`, {
      method: "POST",
      headers: { Cookie: adminCookie },
      body: pdfFd,
    });
    const pdfBody = await pdfRes.json();
    assert.equal(pdfRes.status, 200, `PDF curated upload failed: ${pdfBody?.error}`);
    assert.ok(String(pdfBody.publicUrl).includes("/curated-assets/"), "PDF must live in curated-assets");
    const markerIdx = String(pdfBody.publicUrl).indexOf("/curated-assets/");
    if (markerIdx >= 0) {
      tracker.storageObjects.push({
        bucket: "curated-assets",
        path: String(pdfBody.publicUrl).slice(markerIdx + "/curated-assets/".length),
      });
    }

    results.scenarios.scenario6_7_curatedAndPdf = { passed: true, pdfOnSupabaseCuratedAssets: true };

    // -----------------------------------------------------------------------
    // Scenarios 8 & 10b/c: Active reservation deferral + Concurrent cleanup workers + Direct PG
    // -----------------------------------------------------------------------
    const resvPublicId = `rijal-al-fajr/gallery/phase3i_resv_${runId}`;
    const resvImgId = crypto.randomUUID();
    const resvPostId = post1.id;
    const { data: resvAck, error: resvAckErr } = await admin.rpc(
      "acquire_media_promotion_reservation",
      {
        p_cloudinary_public_id: resvPublicId,
        p_post_id: resvPostId,
        p_image_id: resvImgId,
        p_moderator_id: moderator.userId,
        p_ttl_seconds: 120,
      }
    );
    assert.equal(resvAckErr, null, `acquire_media_promotion_reservation failed: ${resvAckErr?.message}`);
    const resvToken = (Array.isArray(resvAck) ? resvAck[0] : resvAck)?.reservation_token;
    assert.ok(resvToken, "Promotion reservation token must be returned");

    const resvCleanupKey = `delete_cloudinary_asset:cloudinary:authenticated:${resvPublicId}:none`;
    const { data: resvJobRow } = await admin.rpc("enqueue_or_rearm_media_cleanup_job", {
      p_idempotency_key: resvCleanupKey,
      p_operation_type: "delete_cloudinary_asset",
      p_storage_provider: "cloudinary",
      p_asset_identifier: resvPublicId,
      p_delivery_type: "authenticated",
      p_payload: { runId, reservationDeferTest: true },
    });
    const resvJobId = (Array.isArray(resvJobRow) ? resvJobRow[0] : resvJobRow)?.id;
    if (resvJobId) tracker.cleanupQueueIds.push(resvJobId);

    const [cronA, cronB] = await Promise.all([
      fetch(`${siteUrl}/api/cron/media-cleanup?limit=10&maxRuntimeMs=15000`, {
        method: "POST",
        headers: { Authorization: `Bearer ${stagingEnv.CRON_SECRET}` },
      }),
      fetch(`${siteUrl}/api/cron/media-cleanup?limit=10&maxRuntimeMs=15000`, {
        method: "POST",
        headers: { Authorization: `Bearer ${stagingEnv.CRON_SECRET}` },
      }),
    ]);
    assert.equal(cronA.status, 200);
    assert.equal(cronB.status, 200);
    const [cronJsonA, cronJsonB] = await Promise.all([cronA.json(), cronB.json()]);
    assert.equal(cronJsonA.ok, true);
    assert.equal(cronJsonB.ok, true);

    if (resvJobId) {
      const { data: resvJobAfter } = await admin
        .from("media_cleanup_queue")
        .select("status")
        .eq("id", resvJobId)
        .single();
      assert.ok(
        resvJobAfter && resvJobAfter.status !== "completed",
        "Cleanup job protected by active promotion reservation must remain deferred"
      );
    }

    await admin.rpc("release_media_promotion_reservation", {
      p_cloudinary_public_id: resvPublicId,
      p_reservation_token: resvToken,
    });

    // Check cover1 & cover2 are actually absent via Cloudinary Admin API
    const [cover1After, cover2After] = await Promise.all([
      cloudClient.fetchAdminResource(cover1.cloudinary_public_id, "upload"),
      cloudClient.fetchAdminResource(cover2.cloudinary_public_id, "upload"),
    ]);
    assert.equal(cover1After, null, "Replaced cover #1 must be deleted from Cloudinary");
    assert.equal(cover2After, null, "Deleted event cover #2 must be deleted from Cloudinary");

    const directPgConcurrency = await runGenuinePgConcurrencyTest(
      stagingEnv,
      admin,
      tracker,
      runId
    );
    results.scenarios.scenario8_10_cleanupAndConcurrency = {
      passed: true,
      reservationDeferralVerified: true,
      cover1DeletedVerified: true,
      cover2DeletedVerified: true,
      workerAClaimed: cronJsonA.batch?.claimed ?? null,
      workerBClaimed: cronJsonB.batch?.claimed ?? null,
      directPgConcurrency,
    };
  } finally {
    // Retryable, run-ID-scoped cleanup for both delivery types + Supabase records/storage
    for (const evId of tracker.eventIds) {
      await admin.from("events").delete().eq("id", evId);
    }
    for (const pId of tracker.postIds) {
      await admin.from("posts").delete().eq("id", pId);
    }
    if (tracker.intentIds.length > 0) {
      await admin.from("media_upload_intents").delete().in("id", tracker.intentIds);
    }
    if (tracker.assetIds.length > 0) {
      await admin.from("media_assets").delete().in("id", tracker.assetIds);
    }
    if (tracker.cleanupQueueIds.length > 0) {
      await admin.from("media_cleanup_queue").delete().in("id", tracker.cleanupQueueIds);
    }
    for (const obj of tracker.storageObjects) {
      await admin.storage.from(obj.bucket).remove([obj.path]);
    }
    for (const asset of tracker.cloudinaryAssets) {
      try {
        const existing = await cloudClient.fetchAdminResource(
          asset.publicId,
          asset.deliveryType
        );
        if (!existing) continue;
        // Verify context ownership belongs to THIS run's records before deleting
        const custom = existing.context?.custom ?? {};
        const owned =
          (asset.expectedPostId && custom.post_id === asset.expectedPostId) ||
          (asset.expectedIntentId && custom.intent_id === asset.expectedIntentId);
        if (!owned) continue;
        await cloudClient.destroyRemoteCloudinaryAsset({
          publicId: asset.publicId,
          deliveryType: asset.deliveryType,
          resourceType: "image",
        });
      } catch {
        // Best effort; captured in cleanup count
      }
    }

    let finalMemberBytes = null;
    if (memberUserId) {
      const { data: endProf } = await admin
        .from("profiles")
        .select("storage_bytes_used")
        .eq("id", memberUserId)
        .single();
      finalMemberBytes = Number(endProf?.storage_bytes_used) ?? null;
    }

    results.cleanup = {
      postsTargeted: tracker.postIds.length,
      eventsTargeted: tracker.eventIds.length,
      cloudinaryAssetsChecked: tracker.cloudinaryAssets.length,
      memberBaselineBytes,
      finalMemberBytes,
      quotaReturnedToBaseline:
        memberBaselineBytes !== null && finalMemberBytes === memberBaselineBytes,
    };
  }

  const outFile =
    args.reportPath ||
    path.join(os.tmpdir(), `phase3i-staging-report-${runId}.json`);
  const safeJson = redactSensitiveText(JSON.stringify(results, null, 2), stagingEnv);
  fs.writeFileSync(outFile, safeJson, "utf8");
  console.log(safeJson);
  console.log(`Staging report written to: ${outFile}`);
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  const envData = loadEnvFile(args.envFile);
  const localEnvData = loadEnvFile(".env.local");
  const check = evaluateStagingIsolation(args, envData, localEnvData);

  console.log(JSON.stringify(check.summary, null, 2));

  if (!args.execute) {
    console.log(
      "\nDRY-RUN COMPLETE: No SQL, upload, moderation, or deletion calls were made."
    );
    return;
  }

  if (check.errors.length > 0) {
    throw new Error(`Safety abort:\n- ${check.errors.join("\n- ")}`);
  }

  try {
    await runStagingE2E(check.stagingEnv, args);
  } catch (err) {
    const safeMsg = redactSensitiveText(
      err instanceof Error ? err.message : String(err),
      check.stagingEnv
    );
    throw new Error(safeMsg);
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(
      "Phase 3I staging harness stopped:",
      redactSensitiveText(err instanceof Error ? err.message : String(err))
    );
    process.exit(1);
  });
}
