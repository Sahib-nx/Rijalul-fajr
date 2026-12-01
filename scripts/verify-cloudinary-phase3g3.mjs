/**
 * Phase 3G.3 Verification Suite — 0017_security_definer_search_path_hardening.sql
 *
 * Verifies in disposable WASM PostgreSQL (PGlite) with migrations 0001..0017:
 *   1. Clean execution of 0001..0017 and idempotent re-run of 0017
 *   2. Exact function signatures, SECURITY DEFINER flag, search_path = pg_catalog, pg_temp
 *   3. pg_get_functiondef contains explicit public. table qualification (no unqualified references)
 *   4. pg_temp shadowing resistance (temp tables with same names do not hijack queries/updates)
 *   5. Privilege enforcement on consume_media_rate_limit (service_role only; PUBLIC/anon/authenticated denied)
 *   6. Rate-limit logic parity (allow, decrement, block at limit, window expiry reset)
 *   7. Trigger trg_sync_profile_storage_bytes parity (INSERT, UPDATE delta, DELETE, floor at 0)
 *      plus guard trigger integrity (app.internal_storage_sync restored to 'off')
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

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

  const migDir = path.join(ROOT_DIR, "supabase", "migrations");
  const migrationFiles = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  assert.ok(
    migrationFiles.includes("0017_security_definer_search_path_hardening.sql"),
    "0017_security_definer_search_path_hardening.sql must exist in supabase/migrations"
  );

  for (const file of migrationFiles) {
    await db.exec(fs.readFileSync(path.join(migDir, file), "utf8"));
  }

  // Idempotent re-run of 0017 must succeed cleanly
  const sql0017 = fs.readFileSync(
    path.join(migDir, "0017_security_definer_search_path_hardening.sql"),
    "utf8"
  );
  await db.exec(sql0017);
  console.log("PASS: Migrations 0001..0017 + idempotent re-run of 0017 executed");

  // 1. Inspect catalog metadata & definitions for both functions
  const catalogRes = await db.query(`
    select
      p.oid::regprocedure::text as signature,
      p.proname,
      p.prosecdef,
      p.proconfig,
      pg_get_function_result(p.oid) as result_type,
      pg_get_function_arguments(p.oid) as args,
      pg_get_functiondef(p.oid) as def,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec,
      exists (
        select 1
        from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'
      ) as public_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('consume_media_rate_limit', 'sync_profile_storage_bytes')
    order by p.proname;
  `);

  assert.equal(catalogRes.rows.length, 2, "Exactly two target functions must exist in public");

  const rateLimitFn = catalogRes.rows.find((r) => r.proname === "consume_media_rate_limit");
  const storageSyncFn = catalogRes.rows.find((r) => r.proname === "sync_profile_storage_bytes");

  assert.equal(rateLimitFn.prosecdef, true, "consume_media_rate_limit must be SECURITY DEFINER");
  assert.equal(storageSyncFn.prosecdef, true, "sync_profile_storage_bytes must be SECURITY DEFINER");

  assert.deepEqual(
    rateLimitFn.proconfig,
    ["search_path=pg_catalog, pg_temp"],
    "consume_media_rate_limit search_path must be pg_catalog, pg_temp"
  );
  assert.deepEqual(
    storageSyncFn.proconfig,
    ["search_path=pg_catalog, pg_temp"],
    "sync_profile_storage_bytes search_path must be pg_catalog, pg_temp"
  );

  assert.equal(
    rateLimitFn.args,
    "p_user_id uuid, p_action text, p_max_attempts integer, p_window_seconds integer"
  );
  assert.equal(
    rateLimitFn.result_type,
    "TABLE(allowed boolean, remaining integer, reset_at timestamp with time zone)"
  );
  assert.equal(storageSyncFn.args, "");
  assert.equal(storageSyncFn.result_type, "trigger");

  // Check privilege matrix on consume_media_rate_limit
  assert.equal(rateLimitFn.public_exec, false, "PUBLIC must NOT have EXECUTE on consume_media_rate_limit");
  assert.equal(rateLimitFn.anon_exec, false, "anon must NOT have EXECUTE on consume_media_rate_limit");
  assert.equal(rateLimitFn.auth_exec, false, "authenticated must NOT have EXECUTE on consume_media_rate_limit");
  assert.equal(rateLimitFn.service_exec, true, "service_role must have EXECUTE on consume_media_rate_limit");

  // Check function body qualification (strip comments / signature header before matching table names)
  const stripLeadingHeader = (def) => def.slice(def.indexOf("AS $function$"));
  const rateBody = stripLeadingHeader(rateLimitFn.def);
  const syncBody = stripLeadingHeader(storageSyncFn.def);

  assert.ok(rateBody.includes("pg_catalog.now()"), "rateBody must use pg_catalog.now()");
  assert.equal(rateBody.includes("timezone("), false, "rateBody must not coerce now() via timezone()");
  assert.ok(rateBody.includes("public.media_upload_rate_limits"), "rateBody must qualify public.media_upload_rate_limits");
  assert.equal(
    rateBody.replaceAll("public.media_upload_rate_limits", "").includes("media_upload_rate_limits"),
    false,
    "rateBody must have zero unqualified references to media_upload_rate_limits"
  );
  assert.ok(syncBody.includes("public.profiles"), "syncBody must qualify public.profiles");
  assert.equal(
    syncBody.replaceAll("public.profiles", "").includes("profiles"),
    false,
    "syncBody must have zero unqualified references to profiles"
  );

  // Confirm trigger remains attached to public.post_images
  const trgRes = await db.query(`
    select tgname, tgenabled
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'post_images'
      and t.tgname = 'trg_sync_profile_storage_bytes'
      and not t.tgisinternal;
  `);
  assert.equal(trgRes.rows.length, 1, "trg_sync_profile_storage_bytes must remain attached to public.post_images");
  console.log("PASS: Catalog metadata, search_path, qualifications, trigger, and ACL checks passed");

  // 2. Seed test user, chapter & post
  const userId = "11111111-1111-4111-8111-111111111111";
  const coordId = "11111111-1111-4111-8111-111111111112";
  const chapterId = "21111111-1111-4111-8111-111111111111";
  const postId = "22222222-2222-4222-8222-222222222222";
  await db.query(
    `insert into auth.users (id, email) values ($1, 'member@example.com'), ($2, 'coord@example.com')`,
    [userId, coordId]
  );
  await db.query(
    `update public.profiles set role = 'member', status = 'active' where id = $1`,
    [userId]
  );
  await db.query(
    `update public.profiles set role = 'chapter_coordinator', status = 'active' where id = $1`,
    [coordId]
  );
  await db.query(
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id)
     values ($1, 'test-chapter', 'Test Chapter', 'Srinagar', 'Hazratbal', 'active', $2)`,
    [chapterId, coordId]
  );
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Test post body for storage sync verification.', 'pending')`,
    [postId, userId, chapterId]
  );

  // 3. Create pg_temp shadow tables BEFORE exercising both hardened functions
  //    to prove pg_temp cannot intercept public.media_upload_rate_limits or public.profiles
  await db.exec(`
    create temp table media_upload_rate_limits (
      user_id uuid,
      action text,
      window_started_at timestamptz,
      attempt_count integer
    );
    create temp table profiles (
      id uuid,
      storage_bytes_used bigint
    );
    insert into pg_temp.profiles (id, storage_bytes_used)
    values ('${userId}', 777777);
  `);

  // 4. Functional verification of consume_media_rate_limit under service_role (with temp shadow present)
  await db.exec(`begin; set local role service_role;`);
  const r1 = await db.query(
    `select * from public.consume_media_rate_limit($1::uuid, 'admin_sign_upload', 2, 60)`,
    [userId]
  );
  assert.equal(r1.rows[0].allowed, true);
  assert.equal(r1.rows[0].remaining, 1);

  const r2 = await db.query(
    `select * from public.consume_media_rate_limit($1::uuid, 'admin_sign_upload', 2, 60)`,
    [userId]
  );
  assert.equal(r2.rows[0].allowed, true);
  assert.equal(r2.rows[0].remaining, 0);

  const r3 = await db.query(
    `select * from public.consume_media_rate_limit($1::uuid, 'admin_sign_upload', 2, 60)`,
    [userId]
  );
  assert.equal(r3.rows[0].allowed, false);
  assert.equal(r3.rows[0].remaining, 0);
  await db.exec(`commit;`);

  // Ensure pg_temp shadow table remained completely untouched
  const shadowRateRows = await db.query(`select count(*)::int as c from pg_temp.media_upload_rate_limits`);
  assert.equal(shadowRateRows.rows[0].c, 0, "pg_temp.media_upload_rate_limits must stay untouched");

  // Backdate window_started_at beyond 60s and verify reset behavior under non-UTC session TimeZone
  await db.query(
    `update public.media_upload_rate_limits
     set window_started_at = pg_catalog.now() - interval '120 seconds'
     where user_id = $1 and action = 'admin_sign_upload'`,
    [userId]
  );
  await db.exec(`begin; set local role service_role; set local timezone to 'Asia/Kolkata';`);
  const r4 = await db.query(
    `select allowed, remaining, extract(epoch from (reset_at - pg_catalog.now()))::double precision as reset_delta_s
     from public.consume_media_rate_limit($1::uuid, 'admin_sign_upload', 2, 60)`,
    [userId]
  );
  await db.exec(`commit;`);
  assert.equal(r4.rows[0].allowed, true);
  assert.equal(r4.rows[0].remaining, 1);
  assert.ok(
    r4.rows[0].reset_delta_s >= 55 && r4.rows[0].reset_delta_s <= 65,
    `reset_at must stay ~60s ahead of now() under non-UTC session timezone (got ${r4.rows[0].reset_delta_s})`
  );

  // Confirm authenticated / anon cannot execute consume_media_rate_limit
  await db.exec(`begin; set local role authenticated;`);
  await assert.rejects(
    db.query(`select * from public.consume_media_rate_limit($1::uuid, 'admin_sign_upload', 2, 60)`, [userId]),
    /permission denied/i
  );
  await db.exec(`rollback;`);
  console.log("PASS: consume_media_rate_limit rate-limit parity, ACLs, and pg_temp isolation passed");

  // 5. Functional verification of sync_profile_storage_bytes trigger (with pg_temp.profiles present)
  const img1 = "33333333-3333-4333-8333-333333333333";
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values
      ($1, $2, $3, 'community-media-pending', 'p1/img.webp', 'p1/img_t.webp', 'image/webp', 1024, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 0)`,
    [img1, postId, userId]
  );
  let pRow = await db.query(`select storage_bytes_used::int as used from public.profiles where id = $1`, [userId]);
  assert.equal(pRow.rows[0].used, 1024, "INSERT must increment public.profiles.storage_bytes_used");

  await db.query(`update public.post_images set file_size_bytes = 2500 where id = $1`, [img1]);
  pRow = await db.query(`select storage_bytes_used::int as used from public.profiles where id = $1`, [userId]);
  assert.equal(pRow.rows[0].used, 2500, "UPDATE delta increase must update storage_bytes_used");

  await db.query(`update public.post_images set file_size_bytes = 600 where id = $1`, [img1]);
  pRow = await db.query(`select storage_bytes_used::int as used from public.profiles where id = $1`, [userId]);
  assert.equal(pRow.rows[0].used, 600, "UPDATE delta decrease must update storage_bytes_used");

  await db.query(`delete from public.post_images where id = $1`, [img1]);
  pRow = await db.query(`select storage_bytes_used::int as used from public.profiles where id = $1`, [userId]);
  assert.equal(pRow.rows[0].used, 0, "DELETE must decrement storage_bytes_used");

  // Confirm pg_temp.profiles was never altered by trigger
  const shadowProfile = await db.query(`select storage_bytes_used::int as used from pg_temp.profiles where id = $1`, [userId]);
  assert.equal(shadowProfile.rows[0].used, 777777, "pg_temp.profiles must remain untouched by trigger");

  // Confirm app.internal_storage_sync is reset to 'off' immediately after trigger execution
  // within the same transaction, and is not left 'on' after commit.
  const img2 = "44444444-4444-4444-8444-444444444444";
  await db.exec(`begin;`);
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values
      ($1, $2, $3, 'community-media-pending', 'p1/img2.webp', 'p1/img2_t.webp', 'image/webp', 512, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 1)`,
    [img2, postId, userId]
  );
  const inTxSetting = await db.query(`select current_setting('app.internal_storage_sync', true) as val`);
  assert.equal(inTxSetting.rows[0].val, "off", "app.internal_storage_sync must be reset to off inside transaction");
  await db.exec(`commit;`);

  const postCommitSetting = await db.query(`select current_setting('app.internal_storage_sync', true) as val`);
  assert.notEqual(postCommitSetting.rows[0].val, "on", "app.internal_storage_sync must never remain on");

  await db.exec(`begin; set local role authenticated;`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
  await assert.rejects(
    db.query(`update public.profiles set storage_bytes_used = 999999 where id = $1`, [userId]),
    /Storage usage is managed by the system/i
  );
  await db.exec(`rollback;`);
  console.log("PASS: sync_profile_storage_bytes trigger parity, pg_temp isolation, and guard check passed");
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
