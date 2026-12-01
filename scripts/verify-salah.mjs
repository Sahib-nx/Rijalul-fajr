/**
 * Verification Suite for the Private Salah Tracker
 *
 * Part A (Offline): Tests pure date/stat logic and Zod schemas loaded directly
 *   from src/, checks SQL migration & RLS invariants, and verifies privacy
 *   boundaries (route protection, robots disallow, zero admin/public queries).
 * Part B (Live DB): When .env.local + network + 0011_salah_tracker.sql are
 *   available, tests real upsert/edit/clear, duplicate prevention, anon
 *   denial, and cross-user + admin RLS isolation, then cleans up temp users.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { z } = require("zod");
const { createClient } = require("@supabase/supabase-js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function loadEnvLocal() {
  const envPath = path.join(ROOT_DIR, ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function loadTsModule(relPath, customImports = {}) {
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

  const moduleObj = { exports: {} };
  const sandbox = {
    module: moduleObj,
    exports: moduleObj.exports,
    require: (id) => {
      if (id in customImports) return customImports[id];
      if (id.startsWith("@/")) {
        const targetRel = `src/${id.slice(2)}.ts`;
        if (fs.existsSync(path.join(ROOT_DIR, targetRel))) {
          return loadTsModule(targetRel, customImports);
        }
      }
      return require(id);
    },
    Intl,
    Date,
    Math,
    String,
    Number,
    Array,
    Object,
  };

  vm.runInNewContext(transpiled.outputText, sandbox, { filename: fullPath });
  return moduleObj.exports;
}

function collectFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

async function runPartA() {
  console.log("=== Part A: Offline Salah Tracker Unit & Privacy Checks ===");

  const salahConstants = loadTsModule("src/lib/constants/salah.ts");
  assert.equal(salahConstants.SALAH_PRAYERS.length, 5);
  assert.equal(
    JSON.stringify(salahConstants.SALAH_PRAYERS.map((p) => p.key)),
    JSON.stringify(["fajr", "dhuhr", "asr", "maghrib", "isha"])
  );
  assert.equal(
    JSON.stringify(Object.keys(salahConstants.SALAH_STATUS_META).sort()),
    JSON.stringify(["late", "missed", "not_applicable", "on_time"])
  );

  // Date validation & calendar math
  assert.equal(salahConstants.isValidYmd("2026-02-28"), true);
  assert.equal(salahConstants.isValidYmd("2024-02-29"), true);
  assert.equal(salahConstants.isValidYmd("2025-02-29"), false);
  assert.equal(salahConstants.isValidYmd("2026-04-31"), false);
  assert.equal(salahConstants.isValidYmd("2026-13-01"), false);
  assert.equal(salahConstants.isValidYmd("not-a-date"), false);

  assert.equal(salahConstants.addDaysYmd("2026-03-01", -1), "2026-02-28");
  assert.equal(salahConstants.addDaysYmd("2024-02-28", 1), "2024-02-29");
  assert.equal(salahConstants.addMonthsYm("2026-01", -1), "2025-12");
  assert.equal(salahConstants.addMonthsYm("2026-12", 1), "2027-01");

  const feb2024 = salahConstants.getMonthDetails("2024-02");
  assert.equal(feb2024.daysInMonth, 29);
  assert.equal(feb2024.startDate, "2024-02-01");
  assert.equal(feb2024.endDate, "2024-02-29");

  // Weekly calculation: verify unrecorded slots are NEVER counted as missed
  const weeklySample = [
    ...Array.from({ length: 10 }, (_, i) => ({
      prayer_date: `2026-11-0${(i % 5) + 1}`,
      prayer_name: "fajr",
      status: "on_time",
    })),
    { prayer_date: "2026-11-01", prayer_name: "dhuhr", status: "late" },
    { prayer_date: "2026-11-02", prayer_name: "dhuhr", status: "late" },
    { prayer_date: "2026-11-03", prayer_name: "dhuhr", status: "late" },
    { prayer_date: "2026-11-04", prayer_name: "asr", status: "missed" },
    { prayer_date: "2026-11-05", prayer_name: "isha", status: "not_applicable" },
  ];
  const weeklyStats = salahConstants.calculateSalahStats(weeklySample, 7);
  assert.equal(weeklyStats.daysCount, 7);
  assert.equal(weeklyStats.totalPrayerSlots, 35);
  assert.equal(weeklyStats.recordedCount, 15);
  assert.equal(weeklyStats.unrecordedCount, 20);
  assert.equal(weeklyStats.onTimeCount, 10);
  assert.equal(weeklyStats.lateCount, 3);
  assert.equal(weeklyStats.missedCount, 1);
  assert.equal(weeklyStats.notApplicableCount, 1);
  assert.equal(weeklyStats.onTimeOfRecordedPct, 67);
  assert.equal(weeklyStats.onTimeOfAllSlotsPct, 29);
  assert.equal(weeklyStats.recordedCoveragePct, 43);

  // Empty period: 0 missed, 100% unrecorded, null recorded pct
  const emptyMonthly = salahConstants.calculateSalahStats([], 30);
  assert.equal(emptyMonthly.totalPrayerSlots, 150);
  assert.equal(emptyMonthly.recordedCount, 0);
  assert.equal(emptyMonthly.unrecordedCount, 150);
  assert.equal(emptyMonthly.missedCount, 0);
  assert.equal(emptyMonthly.onTimeOfRecordedPct, null);
  assert.equal(emptyMonthly.onTimeOfAllSlotsPct, 0);
  assert.equal(emptyMonthly.recordedCoveragePct, 0);
  console.log("[PASS] Date utilities & weekly/monthly Salah stats verified");

  // Zod schemas loaded directly from src/lib/validations/schemas.ts
  const schemas = loadTsModule("src/lib/validations/schemas.ts", {
    zod: { z },
    "@/lib/constants/salah": salahConstants,
  });

  assert.equal(
    schemas.salahUpsertSchema.safeParse({
      prayerDate: "2026-11-15",
      prayerName: "fajr",
      status: "on_time",
    }).success,
    true
  );
  assert.equal(
    schemas.salahUpsertSchema.safeParse({
      prayerDate: "2026-02-30",
      prayerName: "fajr",
      status: "on_time",
    }).success,
    false
  );
  assert.equal(
    schemas.salahUpsertSchema.safeParse({
      prayerDate: "2026-11-15",
      prayerName: "tahajjud",
      status: "on_time",
    }).success,
    false
  );
  assert.equal(
    schemas.salahUpsertSchema.safeParse({
      prayerDate: "2026-11-15",
      prayerName: "isha",
      status: "skipped",
    }).success,
    false
  );
  assert.equal(
    schemas.salahClearSchema.safeParse({
      prayerDate: "2026-11-15",
      prayerName: "maghrib",
    }).success,
    true
  );
  console.log("[PASS] Zod validation schemas for Salah Tracker verified");

  // SQL migration & setup_all.sql invariants
  const migrationSql = fs.readFileSync(
    path.join(ROOT_DIR, "supabase/migrations/0011_salah_tracker.sql"),
    "utf8"
  );
  const setupAllSql = fs.readFileSync(
    path.join(ROOT_DIR, "supabase/setup_all.sql"),
    "utf8"
  );

  for (const sqlLabel of [
    ["0011_salah_tracker.sql", migrationSql],
    ["setup_all.sql", setupAllSql],
  ]) {
    const [name, sql] = sqlLabel;
    assert.match(sql, /create table if not exists public\.salah_entries/i, name);
    assert.match(
      sql,
      /unique\s*\(\s*user_id\s*,\s*prayer_date\s*,\s*prayer_name\s*\)/i,
      name
    );
    assert.match(
      sql,
      /prayer_name\s+in\s*\(\s*'fajr'\s*,\s*'dhuhr'\s*,\s*'asr'\s*,\s*'maghrib'\s*,\s*'isha'\s*\)/i,
      name
    );
    assert.match(
      sql,
      /status\s+in\s*\(\s*'on_time'\s*,\s*'late'\s*,\s*'missed'\s*,\s*'not_applicable'\s*\)/i,
      name
    );
    assert.match(
      sql,
      /alter table public\.salah_entries enable row level security/i,
      name
    );
    assert.match(sql, /revoke all on public\.salah_entries from anon/i, name);
    assert.match(sql, /revoke all on public\.salah_entries from public/i, name);
    assert.match(
      sql,
      /on public\.salah_entries for select[\s\S]*using\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i,
      name
    );
    assert.match(
      sql,
      /on public\.salah_entries for insert[\s\S]*with check\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i,
      name
    );
    assert.match(
      sql,
      /on public\.salah_entries for update[\s\S]*using\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)[\s\S]*with check\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i,
      name
    );
    assert.match(
      sql,
      /on public\.salah_entries for delete[\s\S]*using\s*\(\(select auth\.uid\(\)\)\s*=\s*user_id\)/i,
      name
    );
    // Extract only the salah_entries section from setup_all.sql to verify no admin bypass policy exists
    const sectionIdx = sql.indexOf("public.salah_entries");
    const nextSectionIdx = sql.indexOf("Migration: 0012_masjid_system.sql", sectionIdx);
    const salahSection =
      nextSectionIdx !== -1 ? sql.slice(sectionIdx, nextSectionIdx) : sql.slice(sectionIdx);
    assert.equal(
      /is_moderator_or_admin|admin_override/i.test(salahSection),
      false,
      `${name} must NOT allow admin/moderator access on salah_entries`
    );
  }
  console.log("[PASS] SQL migration, uniqueness, and strict owner-only RLS verified");

  // Privacy & routing boundary checks
  const proxySrc = fs.readFileSync(path.join(ROOT_DIR, "src/proxy.ts"), "utf8");
  assert.match(proxySrc, /"\/salah-tracker"/);
  const robotsSrc = fs.readFileSync(path.join(ROOT_DIR, "src/app/robots.ts"), "utf8");
  assert.match(robotsSrc, /"\/salah-tracker"/);

  const dataSalahSrc = fs.readFileSync(
    path.join(ROOT_DIR, "src/lib/data/salah.ts"),
    "utf8"
  );
  const actionSalahSrc = fs.readFileSync(
    path.join(ROOT_DIR, "src/app/(member)/salah-tracker/actions.ts"),
    "utf8"
  );
  assert.equal(/createSupabaseAdminClient/.test(dataSalahSrc), false);
  assert.equal(/createSupabaseAdminClient/.test(actionSalahSrc), false);

  // Verify no public/admin routes or unrelated data modules query salah_entries
  const checkedDirs = [
    path.join(ROOT_DIR, "src/app/(public)"),
    path.join(ROOT_DIR, "src/app/(admin)"),
    path.join(ROOT_DIR, "src/lib/data"),
  ];
  for (const dir of checkedDirs) {
    for (const file of collectFiles(dir)) {
      if (file.endsWith(`${path.sep}salah.ts`)) continue;
      const content = fs.readFileSync(file, "utf8");
      assert.equal(
        content.includes("salah_entries"),
        false,
        `Unexpected reference to salah_entries in ${path.relative(ROOT_DIR, file)}`
      );
    }
  }

  // Verify no gamification / shame terms appear in Salah UI components
  const forbiddenUiTerms = [
    /\bleaderboard\b/i,
    /\bstreak\b/i,
    /\btrophy\b/i,
    /\bpoints\b/i,
  ];
  for (const file of collectFiles(path.join(ROOT_DIR, "src/components/salah"))) {
    const content = fs
      .readFileSync(file, "utf8")
      .replace(/No public streaks, points, rankings/gi, "");
    for (const pattern of forbiddenUiTerms) {
      assert.equal(
        pattern.test(content),
        false,
        `Disallowed gamification term ${pattern} found in ${path.relative(
          ROOT_DIR,
          file
        )}`
      );
    }
  }
  console.log("[PASS] Route protection, privacy boundaries, and non-gamified copy verified");
}

async function runPartB() {
  console.log("\n=== Part B: Live Supabase CRUD & RLS Isolation Checks ===");
  const env = { ...loadEnvLocal(), ...process.env };
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey || !serviceKey) {
    console.log(
      "[SKIP] Live Supabase env vars not configured; skipping Part B."
    );
    return;
  }

  const adminClient = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Probe whether network & migration 0011 are live
  try {
    const { error: probeError } = await adminClient
      .from("salah_entries")
      .select("id")
      .limit(1);
    if (probeError) {
      if (
        probeError.code === "PGRST205" ||
        probeError.code === "42P01" ||
        probeError.message.includes("salah_entries")
      ) {
        console.log(
          "[SKIP] public.salah_entries does not exist on remote yet (migration 0011_salah_tracker.sql pending approval); skipping live DB tests."
        );
        return;
      }
      if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(probeError.message)) {
        console.log(`[SKIP] Network unreachable in sandbox (${probeError.message}); skipping live DB tests.`);
        return;
      }
      throw new Error(`Probe error: ${probeError.message}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(msg)) {
      console.log(`[SKIP] Network unreachable (${msg}); skipping live DB tests.`);
      return;
    }
    throw err;
  }

  const tsTag = Date.now();
  const pw = `RijalFajr!${tsTag}`;
  const createdUserIds = [];

  const signInAs = async (email, password) => {
    const client = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });
    assert.ifError(error);
    assert.ok(data.session);
    return { client, userId: data.user.id };
  };

  try {
    const createUser = async (email, role = "member") => {
      const { data, error } = await adminClient.auth.admin.createUser({
        email,
        password: pw,
        email_confirm: true,
        user_metadata: { display_name: `Verify ${role}` },
      });
      assert.ifError(error);
      createdUserIds.push(data.user.id);
      if (role !== "member") {
        await adminClient
          .from("profiles")
          .update({ role })
          .eq("id", data.user.id);
      }
      return data.user.id;
    };

    const emailA = `verify-salah-a-${tsTag}@example.invalid`;
    const emailB = `verify-salah-b-${tsTag}@example.invalid`;
    const emailAdmin = `verify-salah-admin-${tsTag}@example.invalid`;

    const idA = await createUser(emailA, "member");
    await createUser(emailB, "member");
    await createUser(emailAdmin, "admin");

    const userA = await signInAs(emailA, pw);
    const userB = await signInAs(emailB, pw);
    const adminUser = await signInAs(emailAdmin, pw);
    const anonClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const testDate = "2026-11-15";

    // 1. Member A upserts Fajr -> on_time, then edits to late (same row updated, no duplicate)
    const up1 = await userA.client
      .from("salah_entries")
      .upsert(
        {
          user_id: idA,
          prayer_date: testDate,
          prayer_name: "fajr",
          status: "on_time",
        },
        { onConflict: "user_id,prayer_date,prayer_name" }
      )
      .select()
      .single();
    assert.ifError(up1.error);

    const up2 = await userA.client
      .from("salah_entries")
      .upsert(
        {
          user_id: idA,
          prayer_date: testDate,
          prayer_name: "fajr",
          status: "late",
        },
        { onConflict: "user_id,prayer_date,prayer_name" }
      )
      .select()
      .single();
    assert.ifError(up2.error);
    assert.equal(up2.data.id, up1.data.id);
    assert.equal(up2.data.status, "late");

    // Raw duplicate insert without onConflict must fail unique constraint
    const dupRes = await userA.client.from("salah_entries").insert({
      user_id: idA,
      prayer_date: testDate,
      prayer_name: "fajr",
      status: "missed",
    });
    assert.ok(dupRes.error, "Duplicate prayer_date+prayer_name insert must fail");

    // Upsert Dhuhr then clear it; remaining prayers stay unrecorded
    await userA.client.from("salah_entries").upsert(
      {
        user_id: idA,
        prayer_date: testDate,
        prayer_name: "dhuhr",
        status: "on_time",
      },
      { onConflict: "user_id,prayer_date,prayer_name" }
    );
    const delRes = await userA.client
      .from("salah_entries")
      .delete()
      .eq("user_id", idA)
      .eq("prayer_date", testDate)
      .eq("prayer_name", "dhuhr");
    assert.ifError(delRes.error);

    const listA = await userA.client
      .from("salah_entries")
      .select("*")
      .eq("prayer_date", testDate);
    assert.ifError(listA.error);
    assert.equal(listA.data.length, 1);
    assert.equal(listA.data[0].prayer_name, "fajr");

    // 2. Anon cannot read
    const anonRead = await anonClient.from("salah_entries").select("*");
    assert.ok(anonRead.error || anonRead.data?.length === 0);

    // 3. Member B and Admin CANNOT read, insert for A, update A, or delete A
    for (const [label, other] of [
      ["Member B", userB],
      ["Admin", adminUser],
    ]) {
      const readOther = await other.client
        .from("salah_entries")
        .select("*")
        .eq("user_id", idA);
      assert.equal(
        readOther.data?.length ?? 0,
        0,
        `${label} must see 0 entries for Member A`
      );

      const insOther = await other.client.from("salah_entries").insert({
        user_id: idA,
        prayer_date: testDate,
        prayer_name: "asr",
        status: "on_time",
      });
      assert.ok(insOther.error, `${label} must be blocked from inserting for A`);

      const updOther = await other.client
        .from("salah_entries")
        .update({ status: "missed" })
        .eq("id", up2.data.id)
        .select();
      assert.equal(
        updOther.data?.length ?? 0,
        0,
        `${label} must update 0 rows of A`
      );

      const delOther = await other.client
        .from("salah_entries")
        .delete()
        .eq("id", up2.data.id)
        .select();
      assert.equal(
        delOther.data?.length ?? 0,
        0,
        `${label} must delete 0 rows of A`
      );
    }

    console.log("[PASS] Live Supabase CRUD, duplicate constraint, and strict owner-only RLS (member + admin isolation) verified");
  } finally {
    for (const uid of createdUserIds) {
      await adminClient.auth.admin.deleteUser(uid);
    }
  }
}

await runPartA();
await runPartB();
console.log("\nALL EXECUTED CHECKS PASSED");
