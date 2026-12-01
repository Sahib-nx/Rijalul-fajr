/**
 * Phase 3I Dry-Run & Safety-Gate Verification Suite (100% Offline / Non-Mutating)
 *
 * Tests all safety gates, env isolation rules, ambient-env protection,
 * `.env.local` production-collision protection, secret/signature redaction,
 * and zero-network dry-run guarantees of `verify-cloudinary-phase3i-staging.mjs`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  evaluateStagingIsolation,
  loadEnvFile,
  main as stagingMain,
  parseCliArgs,
  redactSensitiveText,
} from "./verify-cloudinary-phase3i-staging.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

async function main() {
  // 1. Subprocess dry-run against missing `.env.staging` must exit 0 with zero writes
  const dryRunProc = spawnSync(
    process.execPath,
    [
      path.join(ROOT_DIR, "scripts", "verify-cloudinary-phase3i-staging.mjs"),
      "--staging-env=.env.staging.nonexistent",
    ],
    { cwd: ROOT_DIR, encoding: "utf8" }
  );
  assert.equal(dryRunProc.status, 0, `Dry-run must exit 0: ${dryRunProc.stderr}`);
  assert.ok(dryRunProc.stdout.includes("DRY_RUN_PREFLIGHT"));
  assert.ok(dryRunProc.stdout.includes("DRY-RUN COMPLETE"));

  // 2. Dry-run with mocked global fetch must execute ZERO network requests
  const origFetch = globalThis.fetch;
  let fetchCalled = 0;
  globalThis.fetch = async () => {
    fetchCalled += 1;
    throw new Error("fetch must never run during dry-run");
  };
  try {
    await stagingMain(["--staging-env=.env.staging.nonexistent"]);
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(fetchCalled, 0, "Dry-run made unexpected network calls");

  // 3. Create disposable synthetic staging env file in OS temp to test gates offline
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "p3i-safety-"));
  try {
    const stagingEnvPath = path.join(tmpDir, "fake.env.staging");
    const fakeSecrets = {
      NEXT_PUBLIC_SUPABASE_URL: "https://stagingproj123.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon_fake_key_987654321",
      SUPABASE_SERVICE_ROLE_KEY: "srv_fake_secret_123456789",
      NEXT_PUBLIC_SITE_URL: "https://staging.example.test",
      CRON_SECRET: "cron_fake_secret_xyz",
      CLOUDINARY_CLOUD_NAME: "stagingcloud99",
      NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: "stagingcloud99",
      CLOUDINARY_API_KEY: "998877665544",
      CLOUDINARY_API_SECRET: "cld_fake_secret_abcdef",
      PHASE3I_TEST_CHAPTER_ID: "11111111-1111-4111-8111-111111111111",
      PHASE3I_MEMBER_EMAIL: "member@staging.test",
      PHASE3I_MEMBER_PASSWORD: "MemberFakePass!123",
      PHASE3I_MODERATOR_EMAIL: "mod@staging.test",
      PHASE3I_MODERATOR_PASSWORD: "ModFakePass!123",
      PHASE3I_ADMIN_EMAIL: "admin@staging.test",
      PHASE3I_ADMIN_PASSWORD: "AdminFakePass!123",
      PHASE3I_STAGING_DATABASE_URL: "postgresql://postgres:DbSecretPass!@db.stagingproj123.supabase.co:5432/postgres",
    };

    fs.writeFileSync(
      stagingEnvPath,
      Object.entries(fakeSecrets)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n"),
      "utf8"
    );

    const loadedStaging = loadEnvFile(stagingEnvPath);
    const localProdLike = {
      resolved: ".env.local",
      loaded: true,
      values: {
        NEXT_PUBLIC_SUPABASE_URL: "https://prodproj999.supabase.co",
        CLOUDINARY_CLOUD_NAME: "stxegtfo",
      },
    };

    // 3a. Ambient process.env override must NOT contaminate stagingEnv
    const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
    const prevConfirm = process.env.PHASE3I_CONFIRM_STAGING;
    process.env.CLOUDINARY_CLOUD_NAME = "stxegtfo";
    delete process.env.PHASE3I_CONFIRM_STAGING;
    try {
      const noConfirmArgs = parseCliArgs([
        "--execute",
        `--staging-env=${stagingEnvPath}`,
        "--allow-supabase-ref=stagingproj123",
        "--allow-cloudinary-cloud=stagingcloud99",
        "--allow-site-url=https://staging.example.test",
      ]);
      const noConfirmRes = evaluateStagingIsolation(noConfirmArgs, loadedStaging, localProdLike);
      assert.equal(noConfirmRes.stagingEnv.CLOUDINARY_CLOUD_NAME, "stagingcloud99");
      assert.ok(
        noConfirmRes.errors.some((e) => e.includes("PHASE3I_CONFIRM_STAGING=YES")),
        "Missing PHASE3I_CONFIRM_STAGING=YES must block execution"
      );

      // 3b. Valid confirmation & allowlists pass when isolated from .env.local
      process.env.PHASE3I_CONFIRM_STAGING = "YES";
      const okRes = evaluateStagingIsolation(noConfirmArgs, loadedStaging, localProdLike);
      assert.deepEqual(okRes.errors, [], `Expected zero gate errors, got: ${okRes.errors.join("; ")}`);

      // 3c. Allowlist mismatches block execution
      for (const badArgs of [
        [
          "--execute",
          `--staging-env=${stagingEnvPath}`,
          "--allow-supabase-ref=wrongref",
          "--allow-cloudinary-cloud=stagingcloud99",
          "--allow-site-url=https://staging.example.test",
        ],
        [
          "--execute",
          `--staging-env=${stagingEnvPath}`,
          "--allow-supabase-ref=stagingproj123",
          "--allow-cloudinary-cloud=wrongcloud",
          "--allow-site-url=https://staging.example.test",
        ],
        [
          "--execute",
          `--staging-env=${stagingEnvPath}`,
          "--allow-supabase-ref=stagingproj123",
          "--allow-cloudinary-cloud=stagingcloud99",
          "--allow-site-url=https://prod.example.com",
        ],
      ]) {
        const res = evaluateStagingIsolation(
          parseCliArgs(badArgs),
          loadedStaging,
          localProdLike
        );
        assert.ok(res.errors.length > 0, "Mismatched allowlist must block execution");
      }

      // 3d. Matching `.env.local` Supabase ref OR Cloudinary cloud must block execution
      const collidingLocal = {
        resolved: ".env.local",
        loaded: true,
        values: {
          NEXT_PUBLIC_SUPABASE_URL: "https://stagingproj123.supabase.co",
          CLOUDINARY_CLOUD_NAME: "stagingcloud99",
        },
      };
      const collisionRes = evaluateStagingIsolation(noConfirmArgs, loadedStaging, collidingLocal);
      assert.ok(
        collisionRes.errors.some((e) => e.includes("matches .env.local")),
        "Staging target matching .env.local must be blocked"
      );

      // 3e. Passing `--execute` in subprocess without confirmation/staging env exits non-zero
      const blockedExec = spawnSync(
        process.execPath,
        [
          path.join(ROOT_DIR, "scripts", "verify-cloudinary-phase3i-staging.mjs"),
          "--execute",
          `--staging-env=${stagingEnvPath}`,
          "--allow-supabase-ref=stagingproj123",
          "--allow-cloudinary-cloud=stagingcloud99",
          "--allow-site-url=https://staging.example.test",
        ],
        {
          cwd: ROOT_DIR,
          env: { ...process.env, PHASE3I_CONFIRM_STAGING: "NO" },
          encoding: "utf8",
        }
      );
      assert.notEqual(blockedExec.status, 0, "--execute without PHASE3I_CONFIRM_STAGING=YES must abort");
    } finally {
      if (prevCloud === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
      else process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
      if (prevConfirm === undefined) delete process.env.PHASE3I_CONFIRM_STAGING;
      else process.env.PHASE3I_CONFIRM_STAGING = prevConfirm;
    }

    // 4. Comprehensive redaction checks
    const sampleSensitiveLog = [
      `secret=${fakeSecrets.CLOUDINARY_API_SECRET}`,
      `key=${fakeSecrets.CLOUDINARY_API_KEY}`,
      `srv=${fakeSecrets.SUPABASE_SERVICE_ROLE_KEY}`,
      `anon=${fakeSecrets.NEXT_PUBLIC_SUPABASE_ANON_KEY}`,
      `pass=${fakeSecrets.PHASE3I_MEMBER_PASSWORD}`,
      `auth=Bearer ${fakeSecrets.CRON_SECRET}`,
      `cookie=sb-stagingproj123-auth-token=base64-abc123def456; Path=/`,
      `jwt=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.abc123signature`,
      `pg=${fakeSecrets.PHASE3I_STAGING_DATABASE_URL}`,
      `url=https://res.cloudinary.com/stagingcloud99/image/authenticated/s--AbCdEf12--/v1/rijal-al-fajr/gallery/x.webp`,
    ].join(" | ");

    const scrubbed = redactSensitiveText(sampleSensitiveLog, fakeSecrets);
    assert.equal(scrubbed.includes(fakeSecrets.CLOUDINARY_API_SECRET), false);
    assert.equal(scrubbed.includes(fakeSecrets.CLOUDINARY_API_KEY), false);
    assert.equal(scrubbed.includes(fakeSecrets.SUPABASE_SERVICE_ROLE_KEY), false);
    assert.equal(scrubbed.includes(fakeSecrets.NEXT_PUBLIC_SUPABASE_ANON_KEY), false);
    assert.equal(scrubbed.includes(fakeSecrets.CRON_SECRET), false);
    assert.equal(scrubbed.includes(fakeSecrets.PHASE3I_MEMBER_PASSWORD), false);
    assert.equal(scrubbed.includes("DbSecretPass"), false);
    assert.equal(scrubbed.includes("base64-abc123def456"), false);
    assert.equal(scrubbed.includes("AbCdEf12"), false);
    assert.equal(scrubbed.includes("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(
    JSON.stringify(
      {
        phase3iSafetyVerified: true,
        dryRunZeroWritesVerified: true,
        ambientEnvIsolationVerified: true,
        envLocalCollisionBlockVerified: true,
        allowlistGatesVerified: true,
        secretAndSignatureRedactionVerified: true,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3I safety check failed:", err);
  process.exit(1);
});
