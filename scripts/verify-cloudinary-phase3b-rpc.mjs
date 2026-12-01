/**
 * Phase 3B Prerequisite DB Verification Suite — 0014_atomic_post_approval_rpc.sql
 *
 * Tests `public.approve_post_with_cloudinary_media(...)` against disposable WASM
 * PostgreSQL (PGlite) running all migrations 0001..0014:
 *   - Full 0001..0014 execution + idempotent re-run
 *   - Privilege enforcement (anon/authenticated blocked; service_role-only)
 *   - Independent profile verification (member/coordinator/inactive/missing blocked;
 *     non-self-approval enforced for moderator, allowed for super_admin)
 *   - Text-only, 1-image, 2-image, and legacy public Supabase image compatibility
 *   - Strict JSON payload validation (missing/extra/duplicate/cross-post/bad metadata/
 *     wrong delivery_type/forbidden file_size_bytes mutation)
 *   - Quota preservation (`file_size_bytes` and `profiles.storage_bytes_used` unchanged)
 *   - True SQL transaction rollback when Step 6 media update OR Step 9 audit/publication fails
 *   - Repeated/second approval rejection on non-pending posts
 *   - Manual rollback SQL verification preserving 0001..0013 functions
 *
 * Limitation: Single-connection PGlite verifies PL/pgSQL `FOR UPDATE` syntax and
 * state checks; multi-connection concurrent lock contention was NOT executed because
 * local PostgreSQL (`psql` / Docker) is not installed in this environment.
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
    migrationFiles.includes("0014_atomic_post_approval_rpc.sql"),
    "0014_atomic_post_approval_rpc.sql must exist in supabase/migrations"
  );

  for (const file of migrationFiles) {
    await db.exec(fs.readFileSync(path.join(migDir, file), "utf8"));
  }

  // Idempotent re-run of 0014 must succeed cleanly
  const sql0014 = fs.readFileSync(
    path.join(migDir, "0014_atomic_post_approval_rpc.sql"),
    "utf8"
  );
  await db.exec(sql0014);

  // Seed users across roles/statuses
  const memberId = "10000000-0000-4000-8000-000000000001";
  const coordId = "10000000-0000-4000-8000-000000000002";
  const modId = "10000000-0000-4000-8000-000000000003";
  const mod2Id = "10000000-0000-4000-8000-000000000004";
  const inactiveModId = "10000000-0000-4000-8000-000000000005";
  const superAdminId = "10000000-0000-4000-8000-000000000006";
  const missingModId = "10000000-0000-4000-8000-999999999999";
  const chapterId = "20000000-0000-4000-8000-000000000001";

  for (const [id, email, name, role, status] of [
    [memberId, "member@test.local", "Member", "member", "active"],
    [coordId, "coord@test.local", "Coordinator", "chapter_coordinator", "active"],
    [modId, "mod1@test.local", "Moderator 1", "moderator", "active"],
    [mod2Id, "mod2@test.local", "Moderator 2", "moderator", "active"],
    [inactiveModId, "inmod@test.local", "Suspended Mod", "moderator", "suspended"],
    [superAdminId, "sa@test.local", "Super Admin", "super_admin", "active"],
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
    `insert into public.chapters (id, slug, name, district, area, status, coordinator_id)
     values ($1, 'masjid-one', 'Masjid One', 'Srinagar', 'Hazratbal', 'active', $2)`,
    [chapterId, coordId]
  );

  // Helper to run RPC as service_role JWT
  async function callApproveAsServiceRole(postId, moderatorId, reason, mediaUpdates) {
    await db.exec(`SET LOCAL ROLE service_role;`);
    await db.query(`select set_config('request.jwt.claim.role', 'service_role', true)`);
    await db.query(`select set_config('request.jwt.claim.sub', '', true)`);
    const res = await db.query(
      `select public.approve_post_with_cloudinary_media($1::uuid, $2::uuid, $3::text, $4::jsonb) as result`,
      [postId, moderatorId, reason, JSON.stringify(mediaUpdates)]
    );
    return res.rows[0].result;
  }

  const mkUpdate = (imageId, postId, suffix = imageId) => ({
    image_id: imageId,
    cloudinary_public_id: `rijal-al-fajr/gallery/${postId}_${suffix}`,
    cloudinary_delivery_type: "authenticated",
    cloudinary_version: 1700000100,
    cloudinary_format: "webp",
    cloudinary_master_bytes: 145000,
    cloudinary_derived_bytes: 18500,
    cloudinary_eager_transform: "c_limit,q_auto:good,w_480",
    width: 1200,
    height: 800,
  });

  // -------------------------------------------------------------------------
  // 1. Authorization checks: anon / authenticated blocked; bad moderator blocked
  // -------------------------------------------------------------------------
  const textPostId = "30000000-0000-4000-8000-000000000001";
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Text-only Friday reflection waiting approval.', 'pending')`,
    [textPostId, memberId, chapterId]
  );

  // Blocked for anon & authenticated even if called directly
  for (const [pgRole, jwtRole, uid] of [
    ["anon", "anon", ""],
    ["authenticated", "authenticated", modId],
  ]) {
    await db.exec(`RESET ROLE; SET ROLE ${pgRole};`);
    await db.query(`select set_config('request.jwt.claim.role', $1, false)`, [jwtRole]);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
    await assert.rejects(
      () =>
        db.query(
          `select public.approve_post_with_cloudinary_media($1::uuid, $2::uuid, null, '[]'::jsonb)`,
          [textPostId, modId]
        ),
      /permission denied|Unauthorized/i
    );
  }
  await db.exec(`RESET ROLE;`);

  // Under service_role: reject member, coordinator, inactive moderator, missing profile
  for (const badModId of [memberId, coordId, inactiveModId, missingModId]) {
    await db.exec(`BEGIN`);
    try {
      await assert.rejects(
        () => callApproveAsServiceRole(textPostId, badModId, null, []),
        /Unauthorized/i
      );
    } finally {
      await db.exec(`ROLLBACK`);
    }
  }

  // Non-self-approval rule: moderator cannot approve own post; super_admin can
  const selfModPostId = "30000000-0000-4000-8000-000000000002";
  const selfSaPostId = "30000000-0000-4000-8000-000000000003";
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values
     ($1, $2, $3, 'Moderator submitted reflection.', 'pending'),
     ($4, $5, $3, 'Super admin submitted announcement.', 'pending')`,
    [selfModPostId, modId, chapterId, selfSaPostId, superAdminId]
  );

  await db.exec(`BEGIN`);
  try {
    await assert.rejects(
      () => callApproveAsServiceRole(selfModPostId, modId, null, []),
      /cannot approve their own submissions/i
    );
  } finally {
    await db.exec(`ROLLBACK`);
  }

  // Another moderator approves selfModPostId cleanly; super_admin approves own selfSaPostId cleanly
  await db.exec(`BEGIN`);
  const selfModRes = await callApproveAsServiceRole(selfModPostId, mod2Id, "Verified by peer mod", []);
  await db.exec(`COMMIT`);
  assert.equal(selfModRes.status, "approved");

  await db.exec(`BEGIN`);
  const selfSaRes = await callApproveAsServiceRole(selfSaPostId, superAdminId, "SA publish", []);
  await db.exec(`COMMIT`);
  assert.equal(selfSaRes.status, "approved");

  // -------------------------------------------------------------------------
  // 2. Text-only approval & second approval attempt rejected
  // -------------------------------------------------------------------------
  await db.exec(`BEGIN`);
  const textApproved = await callApproveAsServiceRole(textPostId, modId, "Clean text-only post", []);
  await db.exec(`COMMIT`);
  assert.equal(textApproved.post_id, textPostId);
  assert.equal(textApproved.status, "approved");
  assert.equal(textApproved.promoted_images_count, 0);

  const textAudit = await db.query(
    `select action, target_id, reason from public.moderation_logs where target_id = $1`,
    [textPostId]
  );
  assert.equal(textAudit.rows[0].action, "post_approved");
  assert.equal(textAudit.rows[0].reason, "Clean text-only post");

  // Second approval attempt rejected
  await db.exec(`BEGIN`);
  try {
    await assert.rejects(
      () => callApproveAsServiceRole(textPostId, modId, null, []),
      /Only pending posts may be approved/i
    );
  } finally {
    await db.exec(`ROLLBACK`);
  }

  // -------------------------------------------------------------------------
  // 3. Single-image & Multi-image approval + Quota preservation
  // -------------------------------------------------------------------------
  const oneImgPostId = "30000000-0000-4000-8000-000000000004";
  const oneImgId = "40000000-0000-4000-8000-000000000001";
  const twoImgPostId = "30000000-0000-4000-8000-000000000005";
  const twoImgIdA = "40000000-0000-4000-8000-000000000002";
  const twoImgIdB = "40000000-0000-4000-8000-000000000003";

  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status) values
     ($1, $2, $3, 'Single image Fajr post.', 'pending'),
     ($4, $2, $3, 'Two image gallery post.', 'pending')`,
    [oneImgPostId, memberId, chapterId, twoImgPostId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values
      ($1, $2, $3, 'community-media-pending', 'm/1.webp', 'm/1_t.webp', 'image/webp', 800000, $4, 0),
      ($5, $6, $3, 'community-media-pending', 'm/2a.webp', 'm/2a_t.webp', 'image/webp', 900000, $7, 0),
      ($8, $6, $3, 'community-media-pending', 'm/2b.webp', 'm/2b_t.webp', 'image/webp', 1100000, $9, 1)`,
    [oneImgId, oneImgPostId, memberId, "a".repeat(64), twoImgIdA, twoImgPostId, "b".repeat(64), twoImgIdB, "c".repeat(64)]
  );

  const quotaBeforePromo = Number(
    (await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used
  );
  assert.equal(quotaBeforePromo, 800000 + 900000 + 1100000);

  await db.exec(`BEGIN`);
  const oneRes = await callApproveAsServiceRole(oneImgPostId, modId, null, [mkUpdate(oneImgId, oneImgPostId)]);
  await db.exec(`COMMIT`);
  assert.equal(oneRes.promoted_images_count, 1);

  await db.exec(`BEGIN`);
  const twoRes = await callApproveAsServiceRole(twoImgPostId, modId, "Multi photo approved", [
    mkUpdate(twoImgIdA, twoImgPostId),
    mkUpdate(twoImgIdB, twoImgPostId),
  ]);
  await db.exec(`COMMIT`);
  assert.equal(twoRes.promoted_images_count, 2);

  // Verify original file_size_bytes and member storage_bytes_used stayed identical after promotion
  const quotaAfterPromo = Number(
    (await db.query(`select storage_bytes_used from public.profiles where id = $1`, [memberId])).rows[0].storage_bytes_used
  );
  assert.equal(quotaAfterPromo, quotaBeforePromo, "Member quota must stay locked to original bytes after promotion");

  const promotedRow = (
    await db.query(`select * from public.post_images where id = $1`, [oneImgId])
  ).rows[0];
  assert.equal(promotedRow.storage_provider, "cloudinary");
  assert.equal(promotedRow.storage_bucket, "cloudinary");
  assert.equal(promotedRow.cloudinary_delivery_type, "authenticated");
  assert.equal(Number(promotedRow.file_size_bytes), 800000);
  assert.equal(Number(promotedRow.cloudinary_master_bytes), 145000);
  assert.equal(Number(promotedRow.cloudinary_derived_bytes), 18500);

  // -------------------------------------------------------------------------
  // 4. Payload & Invariant Rejection Matrix (all roll back atomically!)
  // -------------------------------------------------------------------------
  const matrixPostId = "30000000-0000-4000-8000-000000000006";
  const mImgA = "40000000-0000-4000-8000-000000000004";
  const mImgB = "40000000-0000-4000-8000-000000000005";
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Matrix validation post.', 'pending')`,
    [matrixPostId, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values
      ($1, $2, $3, 'community-media-pending', 'm/ma.webp', 'm/ma_t.webp', 'image/webp', 100000, $4, 0),
      ($5, $2, $3, 'community-media-pending', 'm/mb.webp', 'm/mb_t.webp', 'image/webp', 100000, $6, 1)`,
    [mImgA, matrixPostId, memberId, "d".repeat(64), mImgB, "e".repeat(64)]
  );

  const badPayloads = [
    // Missing update (only 1 for 2 pending)
    { label: "missing_update", payload: [mkUpdate(mImgA, matrixPostId)], rx: /Missing media update/i },
    // Extra update (3rd invalid/duplicate)
    {
      label: "extra_update",
      payload: [
        mkUpdate(mImgA, matrixPostId),
        mkUpdate(mImgB, matrixPostId),
        mkUpdate("40000000-0000-4000-8000-999999999999", matrixPostId),
      ],
      rx: /not found/i,
    },
    // Duplicate image ID
    {
      label: "duplicate_image_id",
      payload: [mkUpdate(mImgA, matrixPostId), mkUpdate(mImgA, matrixPostId, "dup")],
      rx: /Duplicate image_id/i,
    },
    // Cross-post image ID (belongs to oneImgPostId and already promoted)
    {
      label: "cross_post_image",
      payload: [mkUpdate(mImgA, matrixPostId), mkUpdate(oneImgId, matrixPostId)],
      rx: /Cross-post image_id/i,
    },
    // Incorrect delivery type ('upload')
    {
      label: "wrong_delivery_type",
      payload: [
        mkUpdate(mImgA, matrixPostId),
        { ...mkUpdate(mImgB, matrixPostId), cloudinary_delivery_type: "upload" },
      ],
      rx: /must be 'authenticated'/i,
    },
    // Attempted mutation of original file_size_bytes
    {
      label: "mutate_file_size_bytes",
      payload: [
        { ...mkUpdate(mImgA, matrixPostId), file_size_bytes: 50 },
        mkUpdate(mImgB, matrixPostId),
      ],
      rx: /Original file_size_bytes cannot be modified/i,
    },
    // Unexpected JSON field
    {
      label: "unexpected_field",
      payload: [
        { ...mkUpdate(mImgA, matrixPostId), signature: "secret-sig" },
        mkUpdate(mImgB, matrixPostId),
      ],
      rx: /Unexpected JSON field/i,
    },
    // Invalid cloudinary_public_id path
    {
      label: "invalid_public_id",
      payload: [
        { ...mkUpdate(mImgA, matrixPostId), cloudinary_public_id: "other-folder/evil/../id" },
        mkUpdate(mImgB, matrixPostId),
      ],
      rx: /Invalid cloudinary_public_id/i,
    },
    // Invalid version (0)
    {
      label: "invalid_version",
      payload: [
        { ...mkUpdate(mImgA, matrixPostId), cloudinary_version: 0 },
        mkUpdate(mImgB, matrixPostId),
      ],
      rx: /cloudinary_version must be a positive integer/i,
    },
    // Invalid eager transform
    {
      label: "invalid_eager_transform",
      payload: [
        { ...mkUpdate(mImgA, matrixPostId), cloudinary_eager_transform: "bad_transform" },
        mkUpdate(mImgB, matrixPostId),
      ],
      rx: /Invalid cloudinary_eager_transform/i,
    },
  ];

  for (const tc of badPayloads) {
    await db.exec(`BEGIN`);
    try {
      await assert.rejects(
        () => callApproveAsServiceRole(matrixPostId, modId, null, tc.payload),
        tc.rx,
        `Case ${tc.label} must reject cleanly`
      );
    } finally {
      await db.exec(`ROLLBACK`);
    }
  }

  // Also test passing an extra update for already-promoted image on same post after promoting text+1 or public legacy:
  // Verify already-promoted oneImgId cannot be passed cleanly
  const alreadyPromotedPost = oneImgPostId;
  await db.exec(`BEGIN`);
  try {
    await assert.rejects(
      () => callApproveAsServiceRole(alreadyPromotedPost, modId, null, [mkUpdate(oneImgId, alreadyPromotedPost)]),
      /Only pending posts may be approved/i
    );
  } finally {
    await db.exec(`ROLLBACK`);
  }

  // -------------------------------------------------------------------------
  // 5. Transaction Rollback Verification:
  //    a) Step 6 media update failure on Image B rolls back Image A & Post!
  //    b) Step 9 audit insert failure rolls back BOTH promoted images & Post!
  // -------------------------------------------------------------------------
  // 5a: Image B uses an existing Cloudinary public_id (already assigned to oneImgId) -> hits uq_post_images_cloudinary_public_id in Step 6 AFTER Image A updated!
  // Execute outside an explicit BEGIN/ROLLBACK to prove Postgres automatic statement-level rollback!
  await db.exec(`RESET ROLE; SET ROLE service_role;`);
  await db.query(`select set_config('request.jwt.claim.role', 'service_role', false)`);
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  await assert.rejects(
    () =>
      db.query(
        `select public.approve_post_with_cloudinary_media($1::uuid, $2::uuid, null, $3::jsonb)`,
        [
          matrixPostId,
          modId,
          JSON.stringify([
            mkUpdate(mImgA, matrixPostId),
            {
              ...mkUpdate(mImgB, matrixPostId),
              cloudinary_public_id: `rijal-al-fajr/gallery/${oneImgPostId}_${oneImgId}`,
            },
          ]),
        ]
      ),
    /duplicate key value violates unique constraint/i
  );
  await db.exec(`RESET ROLE;`);

  const afterFailStep6 = await db.query(
    `select status from public.posts where id = $1`,
    [matrixPostId]
  );
  const imgsAfterFailStep6 = await db.query(
    `select id, storage_provider, storage_bucket, cloudinary_public_id
     from public.post_images where post_id = $1 order by display_order asc`,
    [matrixPostId]
  );
  assert.equal(afterFailStep6.rows[0].status, "pending", "Post must remain pending when 2nd image update fails");
  assert.equal(imgsAfterFailStep6.rows[0].storage_provider, "supabase", "Image A must stay reverted to supabase");
  assert.equal(imgsAfterFailStep6.rows[0].storage_bucket, "community-media-pending");
  assert.equal(imgsAfterFailStep6.rows[0].cloudinary_public_id, null);

  // 5b: Inject failure at Step 9 (moderation_logs insert) via test trigger -> verifies Step 6 media updates & Step 8 post update roll back atomically!
  await db.exec(`
    create or replace function public._test_fail_audit_insert()
    returns trigger language plpgsql as $$
    begin
      if new.target_id = '${matrixPostId}'::uuid then
        raise exception 'Simulated Step 9 publication/audit failure';
      end if;
      return new;
    end $$;
    create trigger _trg_test_fail_audit
      before insert on public.moderation_logs
      for each row execute function public._test_fail_audit_insert();
  `);

  // Also execute Step 5b without outer BEGIN/ROLLBACK to verify automatic rollback across Step 6 -> Step 9!
  await db.exec(`RESET ROLE; SET ROLE service_role;`);
  await db.query(`select set_config('request.jwt.claim.role', 'service_role', false)`);
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  await assert.rejects(
    () =>
      db.query(
        `select public.approve_post_with_cloudinary_media($1::uuid, $2::uuid, null, $3::jsonb)`,
        [
          matrixPostId,
          modId,
          JSON.stringify([
            mkUpdate(mImgA, matrixPostId),
            mkUpdate(mImgB, matrixPostId),
          ]),
        ]
      ),
    /Simulated Step 9 publication\/audit failure/
  );
  await db.exec(`RESET ROLE;`);

  await db.exec(`
    drop trigger if exists _trg_test_fail_audit on public.moderation_logs;
    drop function if exists public._test_fail_audit_insert();
  `);

  const afterFailStep9 = await db.query(
    `select status, published_at, moderated_by from public.posts where id = $1`,
    [matrixPostId]
  );
  const imgsAfterFailStep9 = await db.query(
    `select storage_provider, storage_bucket from public.post_images where post_id = $1`,
    [matrixPostId]
  );
  assert.equal(afterFailStep9.rows[0].status, "pending");
  assert.equal(afterFailStep9.rows[0].published_at, null);
  assert.equal(afterFailStep9.rows[0].moderated_by, null);
  assert.ok(
    imgsAfterFailStep9.rows.every(
      (r) => r.storage_provider === "supabase" && r.storage_bucket === "community-media-pending"
    ),
    "All media rows must roll back atomically when post/audit commit fails"
  );

  // -------------------------------------------------------------------------
  // 6. Legacy Public Supabase Image Compatibility
  // -------------------------------------------------------------------------
  const legacyMixedPostId = "30000000-0000-4000-8000-000000000007";
  const legacyPublicImgId = "40000000-0000-4000-8000-000000000006";
  await db.query(
    `insert into public.posts (id, author_id, chapter_id, content, status)
     values ($1, $2, $3, 'Post holding already-public legacy Supabase image.', 'pending')`,
    [legacyMixedPostId, memberId, chapterId]
  );
  await db.query(
    `insert into public.post_images
      (id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, sha256_hash, display_order)
     values
      ($1, $2, $3, 'community-media-public', 'legacy/img.webp', 'legacy/img_t.webp', 'image/webp', 250000, $4, 0)`,
    [legacyPublicImgId, legacyMixedPostId, memberId, "f".repeat(64)]
  );

  await db.exec(`BEGIN`);
  const legacyRes = await callApproveAsServiceRole(legacyMixedPostId, modId, "Legacy compatible approval", []);
  await db.exec(`COMMIT`);
  assert.equal(legacyRes.status, "approved");
  assert.equal(legacyRes.promoted_images_count, 0);

  const legacyImgCheck = (
    await db.query(`select storage_provider, storage_bucket, storage_path from public.post_images where id = $1`, [legacyPublicImgId])
  ).rows[0];
  assert.equal(legacyImgCheck.storage_provider, "supabase");
  assert.equal(legacyImgCheck.storage_bucket, "community-media-public");

  // -------------------------------------------------------------------------
  // 7. Rollback SQL Verification (0014 cleanly removable while preserving 0001..0013)
  // -------------------------------------------------------------------------
  await db.exec(`
    revoke all on function public.approve_post_with_cloudinary_media(uuid, uuid, text, jsonb) from service_role;
    drop function if exists public.approve_post_with_cloudinary_media(uuid, uuid, text, jsonb);
  `);

  const procAfterRollback = await db.query(
    `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'approve_post_with_cloudinary_media'`
  );
  assert.equal(procAfterRollback.rows.length, 0, "0014 function must be cleanly dropped by rollback");

  // Re-apply 0014 and verify hardened pg_catalog search_path & null-safe settings in pg_proc
  await db.exec(sql0014);
  const procMeta = await db.query(
    `select p.prosecdef, p.proconfig
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'approve_post_with_cloudinary_media'`
  );
  assert.equal(procMeta.rows[0].prosecdef, true);
  assert.ok(
    Array.isArray(procMeta.rows[0].proconfig) &&
      procMeta.rows[0].proconfig.some((c) => /search_path=pg_catalog,\s*pg_temp/i.test(c)),
    "pg_proc.proconfig must lock search_path=pg_catalog, pg_temp"
  );

  const proc0013Check = await db.query(
    `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('get_public_gallery_page', 'get_media_storage_breakdown', 'claim_media_cleanup_batch')`
  );
  assert.equal(proc0013Check.rows.length, 3, "Existing 0013 functions must remain intact after 0014 rollback");

  console.log(
    JSON.stringify(
      {
        rpcVerified: true,
        textOnlyApproved: true,
        singleAndMultiImageAtomic: true,
        quotaInvariantPreserved: true,
        legacyPublicImageCompatible: true,
        rollbackVerified: true,
        concurrencyNote:
          "Single-connection PGlite verified FOR UPDATE locking syntax and state guards; multi-connection concurrency requires live Postgres/Docker.",
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Phase 3B RPC verification failed:", err);
  process.exit(1);
});
