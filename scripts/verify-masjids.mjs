/**
 * Verification Suite for the Masjid Community System Update
 *
 * Part A (Offline): Tests Masjid registration validation (required fields,
 *   phone numbers, authorisation confirmation, district/area normalization),
 *   SQL migration 0012 invariants (masjid_registration_details private RLS,
 *   self-approval prevention, pending/suspended join blocks, aggregate count
 *   RPC), notification copy, redirect compatibility, and terminology consistency.
 * Part B (Live DB): When .env.local + network + 0012_masjid_system.sql are
 *   available, tests real registration, duplicate trigger, private rep isolation,
 *   admin approval/rejection, join + cancel + suspend safeguards, and cleanup.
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

async function runPartA() {
  console.log("=== Part A: Offline Masjid System Unit, Security & Consistency Checks ===");

  const districtsMod = loadTsModule("src/lib/constants/districts.ts");
  const salahMod = loadTsModule("src/lib/constants/salah.ts");
  const schemas = loadTsModule("src/lib/validations/schemas.ts", {
    zod: { z },
    "@/lib/constants/districts": districtsMod,
    "@/lib/constants/salah": salahMod,
  });

  // 1-4. Masjid Registration Validation (valid, missing fields, bad phone, missing auth checkbox)
  const validPayload = {
    masjidName: "Masjid Hamza",
    area: "Soura",
    district: "Srinagar",
    address: "Hazratbal Road, Soura",
    landmark: "Near Main Market",
    description: "Peaceful morning congregational Fajr community.",
    representativeName: "Tariq Ahmad",
    representativePhone: "+91 9876543210",
    representativeEmail: "rep@example.org",
    authorizationConfirmed: true,
  };
  assert.equal(schemas.masjidRegistrationSchema.safeParse(validPayload).success, true);

  // Optional fields may be blank
  assert.equal(
    schemas.masjidRegistrationSchema.safeParse({
      masjidName: "Masjid Noor",
      area: "Old Town",
      district: "Baramulla",
      representativeName: "Bilal Khan",
      representativePhone: "09419012345",
      representativeEmail: "bilal@example.org",
      authorizationConfirmed: true,
    }).success,
    true
  );

  // Missing required fields
  for (const field of [
    "masjidName",
    "area",
    "district",
    "representativeName",
    "representativePhone",
    "representativeEmail",
  ]) {
    assert.equal(
      schemas.masjidRegistrationSchema.safeParse({
        ...validPayload,
        [field]: "",
      }).success,
      false,
      `Expected missing ${field} to fail validation`
    );
  }

  // Invalid district outside Kashmir list
  assert.equal(
    schemas.masjidRegistrationSchema.safeParse({
      ...validPayload,
      district: "Delhi",
    }).success,
    false
  );

  // Invalid phone numbers
  for (const badPhone of ["123", "not-a-phone", "98765432101234567890", "abc"]) {
    assert.equal(
      schemas.masjidRegistrationSchema.safeParse({
        ...validPayload,
        representativePhone: badPhone,
      }).success,
      false,
      `Expected bad phone '${badPhone}' to fail`
    );
  }

  // Missing authorisation confirmation
  assert.equal(
    schemas.masjidRegistrationSchema.safeParse({
      ...validPayload,
      authorizationConfirmed: false,
    }).success,
    false
  );

  // Normalization supports same area names in different districts consistently
  assert.equal(districtsMod.normalizeKashmirDistrict("  srinagar "), "Srinagar");
  assert.equal(
    districtsMod.normalizeLocationText("  Jamia   Masjid "),
    "jamia masjid"
  );
  console.log("[PASS] Masjid registration validation, phone check, authorisation, and district normalization verified");

  // 5-6, 15-18. SQL migration 0012 & setup_all.sql assertions
  const sql0012 = fs.readFileSync(
    path.join(ROOT_DIR, "supabase/migrations/0012_masjid_system.sql"),
    "utf8"
  );
  const setupAllSql = fs.readFileSync(
    path.join(ROOT_DIR, "supabase/setup_all.sql"),
    "utf8"
  );

  for (const [name, sql] of [
    ["0012_masjid_system.sql", sql0012],
    ["setup_all.sql", setupAllSql],
  ]) {
    assert.match(sql, /create table if not exists public\.masjid_registration_details/i, name);
    assert.match(sql, /revoke all on public\.masjid_registration_details from anon/i, name);
    assert.match(sql, /revoke all on public\.masjid_registration_details from public/i, name);
    assert.match(sql, /authorization_confirmed boolean not null check \(authorization_confirmed = true\)/i, name);
    assert.match(sql, /alter type public\.chapter_status add value if not exists 'rejected'/i, name);
    assert.match(sql, /alter type public\.chapter_status add value if not exists 'suspended'/i, name);
    assert.match(sql, /public\.sync_chapter_normalized_fields\(\)/i, name);
    assert.match(sql, /public\.guard_chapter_privileged_columns\(\)/i, name);
    assert.match(sql, /status::text = 'pending'[\s\S]*reviewed_by is null[\s\S]*coordinator_id is null/i, name);
    assert.match(sql, /"Applicants can cancel their own pending join requests"/i, name);
    assert.match(sql, /public\.get_masjid_member_counts\(/i, name);
    assert.match(sql, /pending_masjids bigint[\s\S]*rejected_masjids bigint[\s\S]*suspended_masjids bigint/i, name);
  }
  console.log("[PASS] SQL migration 0012, private rep RLS, self-approval block, and safe RPCs verified");

  // Privacy & routes checks
  const publicDataSrc = fs.readFileSync(path.join(ROOT_DIR, "src/lib/data/public.ts"), "utf8");
  assert.equal(
    publicDataSrc.includes("masjid_registration_details"),
    false,
    "src/lib/data/public.ts must NEVER query masjid_registration_details"
  );
  assert.equal(
    publicDataSrc.includes("representative_phone"),
    false,
    "src/lib/data/public.ts must NEVER reference representative_phone"
  );

  const proxySrc = fs.readFileSync(path.join(ROOT_DIR, "src/proxy.ts"), "utf8");
  assert.match(proxySrc, /"\/masjids\/register"/);
  const robotsSrc = fs.readFileSync(path.join(ROOT_DIR, "src/app/robots.ts"), "utf8");
  assert.match(robotsSrc, /"\/masjids\/register"/);

  // Notification language & compatibility redirects check
  const adminActionsSrc = fs.readFileSync(
    path.join(ROOT_DIR, "src/app/(admin)/actions.ts"),
    "utf8"
  );
  assert.match(adminActionsSrc, /Masjid registration approved/);
  assert.match(adminActionsSrc, /Masjid registration rejected/);
  assert.match(adminActionsSrc, /Masjid membership approved/);
  assert.match(adminActionsSrc, /Masjid Announcement/);

  for (const compatFile of [
    "src/app/(public)/chapters/page.tsx",
    "src/app/(public)/chapters/[slug]/page.tsx",
    "src/app/(admin)/admin/chapters/page.tsx",
  ]) {
    const content = fs.readFileSync(path.join(ROOT_DIR, compatFile), "utf8");
    assert.match(content, /redirect\(/, `${compatFile} should preserve backward-compatible redirect`);
  }

  // Public directory filter support check
  const masjidsPageSrc = fs.readFileSync(
    path.join(ROOT_DIR, "src/app/(public)/masjids/page.tsx"),
    "utf8"
  );
  assert.match(masjidsPageSrc, /Explore Masjids/);
  assert.match(masjidsPageSrc, /name="q"/);
  assert.match(masjidsPageSrc, /name="district"/);
  assert.match(masjidsPageSrc, /name="area"/);

  console.log("[PASS] Privacy guards, notification wording, directory filters, and redirects verified");
}

async function runPartB() {
  console.log("\n=== Part B: Live Supabase Masjid Lifecycle & RLS Checks ===");
  const env = { ...loadEnvLocal(), ...process.env };
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey || !serviceKey) {
    console.log("[SKIP] Live Supabase env vars not configured; skipping Part B.");
    return;
  }

  const adminClient = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const { error: probeErr } = await adminClient
      .from("masjid_registration_details")
      .select("chapter_id")
      .limit(1);

    if (probeErr) {
      if (/masjid_registration_details|42P01|PGRST205/i.test(probeErr.message)) {
        console.log(
          "[SKIP] masjid_registration_details not found on remote yet (migration 0012 pending approval); skipping live DB checks."
        );
        return;
      }
      if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(probeErr.message)) {
        console.log(`[SKIP] Network unreachable in sandbox (${probeErr.message}); skipping live DB checks.`);
        return;
      }
      throw new Error(probeErr.message);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(msg)) {
      console.log(`[SKIP] Network unreachable (${msg}); skipping live DB checks.`);
      return;
    }
    throw err;
  }

  const tag = Date.now();
  const pw = `RijalMasjid!${tag}`;
  const createdUsers = [];
  let createdMasjidId = null;

  const signIn = async (email) => {
    const c = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await c.auth.signInWithPassword({ email, password: pw });
    assert.ifError(error);
    return c;
  };

  try {
    const mkUser = async (email, role = "member") => {
      const { data, error } = await adminClient.auth.admin.createUser({
        email,
        password: pw,
        email_confirm: true,
        user_metadata: { display_name: `Masjid Verify ${role}` },
      });
      assert.ifError(error);
      createdUsers.push(data.user.id);
      if (role !== "member") {
        await adminClient.from("profiles").update({ role }).eq("id", data.user.id);
      }
      return data.user.id;
    };

    const emailA = `verify-masjid-a-${tag}@example.invalid`;
    const emailB = `verify-masjid-b-${tag}@example.invalid`;
    const emailMod = `verify-masjid-mod-${tag}@example.invalid`;

    const idA = await mkUser(emailA, "member");
    const idB = await mkUser(emailB, "member");
    await mkUser(emailMod, "super_admin");

    const clientA = await signIn(emailA);
    const clientB = await signIn(emailB);
    const clientAdmin = await signIn(emailMod);
    const anonClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // 1. Member A CANNOT self-approve on insert
    const selfApproveAttempt = await clientA.from("chapters").insert({
      slug: `self-approve-${tag}`,
      name: `Self Approve Attempt ${tag}`,
      district: "Srinagar",
      area: "Soura",
      submitted_by: idA,
      status: "active",
    });
    assert.ok(selfApproveAttempt.error, "Member must NOT insert Masjid directly as active");

    // 2. Member A inserts pending Masjid + private representative record
    const { data: pendingMasjid, error: regErr } = await clientA
      .from("chapters")
      .insert({
        slug: `masjid-verify-${tag}`,
        name: `Masjid Verify ${tag}`,
        district: "Srinagar",
        area: "Soura",
        address: "Main Road",
        landmark: "Near Bridge",
        description: "Test registration",
        submitted_by: idA,
        status: "pending",
      })
      .select("id")
      .single();
    assert.ifError(regErr);
    createdMasjidId = pendingMasjid.id;

    const { error: repErr } = await clientA
      .from("masjid_registration_details")
      .insert({
        chapter_id: createdMasjidId,
        submitted_by: idA,
        representative_name: "Test Rep",
        representative_phone: "+91 9876543210",
        representative_email: emailA,
        authorization_confirmed: true,
      });
    assert.ifError(repErr);

    // 3. Duplicate registration in same area+district rejected by trigger
    const dupAttempt = await clientB.from("chapters").insert({
      slug: `masjid-verify-dup-${tag}`,
      name: `  MASJID VERIFY ${tag}  `,
      district: "Srinagar",
      area: "  soura ",
      submitted_by: idB,
      status: "pending",
    });
    assert.ok(dupAttempt.error, "Duplicate Masjid in same district+area must fail");

    // 4. Pending Masjid hidden from anon & Member B; private rep details hidden from anon & Member B
    const anonPending = await anonClient
      .from("chapters")
      .select("id")
      .eq("id", createdMasjidId);
    assert.equal(anonPending.data?.length ?? 0, 0);

    const bRepRead = await clientB
      .from("masjid_registration_details")
      .select("*")
      .eq("chapter_id", createdMasjidId);
    assert.equal(bRepRead.data?.length ?? 0, 0);

    // 5. Member B CANNOT join pending Masjid
    const pendingJoin = await clientB.from("join_requests").insert({
      applicant_id: idB,
      request_type: "general_member",
      applicant_name: "Member B",
      email: emailB,
      district: "Srinagar",
      area: "Soura",
      chapter_id: createdMasjidId,
    });
    assert.ok(pendingJoin.error, "Member must NOT submit join request for pending Masjid");

    // 6. Admin approves Masjid -> now visible publicly & Member B can request & cancel & join
    const { error: approveErr } = await clientAdmin
      .from("chapters")
      .update({ status: "active" })
      .eq("id", createdMasjidId);
    assert.ifError(approveErr);

    const { data: pubRow } = await anonClient
      .from("chapters")
      .select("id")
      .eq("id", createdMasjidId);
    assert.equal(pubRow?.length, 1);

    const { data: joinReq, error: joinOkErr } = await clientB
      .from("join_requests")
      .insert({
        applicant_id: idB,
        request_type: "general_member",
        applicant_name: "Member B",
        email: emailB,
        district: "Srinagar",
        area: "Soura",
        chapter_id: createdMasjidId,
      })
      .select("id")
      .single();
    assert.ifError(joinOkErr);

    // Cancel pending join request
    const { error: cancelErr } = await clientB
      .from("join_requests")
      .delete()
      .eq("id", joinReq.id);
    assert.ifError(cancelErr);

    // Suspend Masjid -> join request blocked again
    const { error: suspErr } = await clientAdmin
      .from("chapters")
      .update({ status: "suspended" })
      .eq("id", createdMasjidId);
    assert.ifError(suspErr);

    const suspendedJoin = await clientB.from("join_requests").insert({
      applicant_id: idB,
      request_type: "general_member",
      applicant_name: "Member B",
      email: emailB,
      district: "Srinagar",
      area: "Soura",
      chapter_id: createdMasjidId,
    });
    assert.ok(suspendedJoin.error, "Suspended Masjid must reject new join requests");

    console.log("[PASS] Live Masjid lifecycle, duplicate trigger, private rep RLS, and join safeguards verified");
  } finally {
    if (createdMasjidId) {
      await adminClient.from("chapters").delete().eq("id", createdMasjidId);
    }
    for (const uid of createdUsers) {
      await adminClient.auth.admin.deleteUser(uid);
    }
  }
}

await runPartA();
await runPartB();
console.log("\nALL EXECUTED CHECKS PASSED");
