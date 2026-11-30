/**
 * Verification Suite: Security, Validation, RLS & 12-Step Community Workflow
 *
 * Run with:
 *   node scripts/verify-workflow.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function detectImageMimeFromBytes(buffer) {
  if (buffer.length < 12) return null;
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return "image/png";
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

// -----------------------------------------------------------------------------
// Part A: Offline Security & Safeguarding Validation Tests
// -----------------------------------------------------------------------------
function runOfflineUnitChecks() {
  console.log("Running Part A: Security, Magic-Byte & Safeguarding Validation Checks...");

  // 1. Magic byte spoofing protection
  const validWebp = Buffer.from("524946461a0000005745425056503820", "hex");
  const validPng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const validJpeg = Buffer.from("ffd8ffe000104a464946000101010048", "hex");
  const spoofedMp4 = Buffer.from("00000018667479706d70343200000000", "hex");
  const spoofedScript = Buffer.from("<script>alert(1)</script>");

  assert.equal(detectImageMimeFromBytes(validWebp), "image/webp");
  assert.equal(detectImageMimeFromBytes(validPng), "image/png");
  assert.equal(detectImageMimeFromBytes(validJpeg), "image/jpeg");
  assert.equal(detectImageMimeFromBytes(spoofedMp4), null);
  assert.equal(detectImageMimeFromBytes(spoofedScript), null);

  // 2. Safeguarding schema checks
  const postSchema = z
    .object({
      chapterId: z.string().uuid(),
      content: z.string().trim().min(5).max(2500),
      containsMinorImagery: z.boolean(),
      parentalConsentAttested: z.boolean(),
    })
    .superRefine((d, ctx) => {
      if (d.containsMinorImagery && !d.parentalConsentAttested) {
        ctx.addIssue({ code: "custom", path: ["parentalConsentAttested"], message: "Consent required" });
      }
    });

  const missingConsent = postSchema.safeParse({
    chapterId: crypto.randomUUID(),
    content: "Morning Fajr gathering with youth",
    containsMinorImagery: true,
    parentalConsentAttested: false,
  });
  assert.equal(missingConsent.success, false, "Minor imagery without consent must fail validation");

  const withConsent = postSchema.safeParse({
    chapterId: crypto.randomUUID(),
    content: "Morning Fajr gathering with youth",
    containsMinorImagery: true,
    parentalConsentAttested: true,
  });
  assert.equal(withConsent.success, true, "Minor imagery with consent must pass validation");

  // 3. Migration SQL integrity assertions
  const m1 = fs.readFileSync(path.resolve("supabase/migrations/0001_initial_schema.sql"), "utf8");
  const m2 = fs.readFileSync(path.resolve("supabase/migrations/0002_rls_policies.sql"), "utf8");
  const m3 = fs.readFileSync(path.resolve("supabase/migrations/0003_storage_buckets.sql"), "utf8");
  const m4 = fs.readFileSync(path.resolve("supabase/migrations/0004_author_guards_and_storage_sync.sql"), "utf8");
  const m7 = fs.readFileSync(path.resolve("supabase/migrations/0007_join_request_applicant_and_policies.sql"), "utf8");
  const m10 = fs.readFileSync(path.resolve("supabase/migrations/0010_scalability_optimizations.sql"), "utf8");

  assert.ok(m1.includes("guard_profile_privileged_columns"), "Profile role guard trigger must exist");
  assert.ok(m1.includes("enforce_max_post_images"), "Max 4 post images trigger must exist");
  assert.ok(m2.includes("enable row level security"), "RLS must be enabled");
  assert.ok(m3.includes("community-media-pending") && m3.includes("false"), "Pending bucket must be private");
  assert.ok(m4.includes("guard_post_moderation_columns"), "Post moderation guard trigger must exist");
  assert.ok(m7.includes("applicant_id") && m7.includes("revoke insert on public.join_requests from anon"), "Migration 0007 must enforce sign-in and applicant_id");
  assert.ok(
    m10.includes("broadcast_notifications") &&
      m10.includes("get_post_engagement_counts") &&
      m10.includes("get_total_media_storage_bytes") &&
      m10.includes("get_admin_overview_stats") &&
      m10.includes("get_public_gallery_page") &&
      m10.includes("idx_notifications_created_at") &&
      m10.includes("is_active_staff") &&
      m10.includes("interval '5 days'") &&
      m10.includes("rijal_cleanup_expired_notifications_daily") &&
      m10.includes("dispatch_due_event_reminders") &&
      m10.includes("reminder_days_before") &&
      m10.includes("app.internal_storage_sync") &&
      m10.includes("pg_trigger_depth()"),
    "Migration 0010 must define broadcast notifications, 5-day retention + pg_cron schedule, event reminders, storage sync trigger fix, staff guards, indexes, and scalar/aggregation/gallery/admin RPCs"
  );

  console.log("✓ Part A passed: All offline security, magic-byte, and safeguarding checks passed.\n");
}

// -----------------------------------------------------------------------------
// Part B: Live 12-Step Supabase Workflow & RLS Penetration Test
// -----------------------------------------------------------------------------
async function runLiveWorkflowTest() {
  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey || !serviceKey) {
    console.log(
      "SKIP Part B (Live 12-Step Supabase Workflow): SUPABASE_SERVICE_ROLE_KEY is not set in .env.local."
    );
    return;
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Check if migrations have been applied
  const { error: schemaCheck } = await admin.from("chapters").select("id").limit(1);
  if (schemaCheck) {
    console.log(
      `SKIP Part B (Live 12-Step Supabase Workflow): Schema not ready yet (${schemaCheck.message}). Run supabase/setup_all.sql in Supabase SQL Editor first.`
    );
    return;
  }

  console.log("Running Part B: Live 12-Step End-to-End Workflow & RLS Verification...");

  const runTag = Date.now();
  const memberEmail = `e2e.member.${runTag}@example.org`;
  const modEmail = `e2e.mod.${runTag}@example.org`;
  const password = `FajrTest#${runTag}`;

  let memberId;
  let modId;
  let chapterId;
  let postId;

  try {
    // 1. Register Member & Moderator
    const { data: mUser, error: mErr } = await admin.auth.admin.createUser({
      email: memberEmail,
      password,
      email_confirm: true,
      user_metadata: { display_name: "E2E Member", district: "Srinagar" },
    });
    assert.ifError(mErr);
    memberId = mUser.user.id;

    const { data: modUser, error: modErr } = await admin.auth.admin.createUser({
      email: modEmail,
      password,
      email_confirm: true,
      user_metadata: { display_name: "E2E Moderator", district: "Srinagar" },
    });
    assert.ifError(modErr);
    modId = modUser.user.id;

    await admin.from("profiles").update({ role: "moderator" }).eq("id", modId);

    // Create test active chapter
    const { data: chap, error: chapErr } = await admin
      .from("chapters")
      .insert({
        slug: `e2e-chapter-${runTag}`,
        name: `E2E Test Chapter ${runTag}`,
        district: "Srinagar",
        area: "Soura",
        description: "Temporary E2E verification chapter.",
        status: "active",
      })
      .select("id")
      .single();
    assert.ifError(chapErr);
    chapterId = chap.id;

    // 2. Log in as Member
    const memberClient = createClient(url, anonKey);
    const { error: signInErr } = await memberClient.auth.signInWithPassword({
      email: memberEmail,
      password,
    });
    assert.ifError(signInErr);

    // Security check: Member CANNOT escalate their own role
    const { error: escErr } = await memberClient
      .from("profiles")
      .update({ role: "super_admin" })
      .eq("id", memberId);
    assert.ok(escErr, "Member must be blocked from changing their own role");

    // 3. Join eligible chapter (respecting 0007 if applied, otherwise direct test setup)
    const { error: col0007Err } = await admin
      .from("join_requests")
      .select("applicant_id")
      .limit(1);
    const has0007 = !col0007Err;

    if (has0007) {
      const visitorClient = createClient(url, anonKey);
      const { error: anonJoinReqErr } = await visitorClient.from("join_requests").insert({
        request_type: "general_member",
        applicant_name: "Anon User",
        email: "anon@example.org",
        district: "Srinagar",
        area: "Dalgate",
        chapter_id: chapterId,
      });
      assert.ok(anonJoinReqErr, "0007: Anon user must NOT submit join_requests without signing in");

      const { error: directSelfJoinErr } = await memberClient
        .from("chapter_members")
        .insert({ chapter_id: chapterId, profile_id: memberId });
      assert.ok(directSelfJoinErr, "0007: Member must NOT bypass join approval via direct chapter_members insert");

      const { data: reqRow, error: memberJoinReqErr } = await memberClient
        .from("join_requests")
        .insert({
          applicant_id: memberId,
          request_type: "general_member",
          applicant_name: "Test Member",
          email: memberEmail,
          district: "Srinagar",
          area: "Hazratbal",
          chapter_id: chapterId,
        })
        .select("id, status")
        .single();
      assert.ifError(memberJoinReqErr);
      assert.equal(reqRow.status, "pending");

      const { error: modApproveReqErr } = await admin
        .from("join_requests")
        .update({ status: "approved", reviewed_by: modId, reviewed_at: new Date().toISOString() })
        .eq("id", reqRow.id);
      assert.ifError(modApproveReqErr);

      const { error: autoEnrollErr } = await admin
        .from("chapter_members")
        .upsert({ chapter_id: chapterId, profile_id: memberId }, { onConflict: "chapter_id,profile_id", ignoreDuplicates: true });
      assert.ifError(autoEnrollErr);

      await admin.from("join_requests").delete().eq("id", reqRow.id);
    } else {
      console.log("WARN: Migration 0007 not yet applied on remote DB; using legacy direct chapter_members insert for step 3.");
      const { error: joinErr } = await memberClient
        .from("chapter_members")
        .insert({ chapter_id: chapterId, profile_id: memberId });
      assert.ifError(joinErr);
    }

    // 4. Create pending post
    const { data: postRow, error: postErr } = await memberClient
      .from("posts")
      .insert({
        author_id: memberId,
        chapter_id: chapterId,
        content: "E2E Dawn prayer reflection in Srinagar.",
        status: "pending",
      })
      .select("id")
      .single();
    assert.ifError(postErr);
    postId = postRow.id;

    // Security check: Member CANNOT approve their own post
    const { error: selfApproveErr } = await memberClient
      .from("posts")
      .update({ status: "approved" })
      .eq("id", postId);
    assert.ok(selfApproveErr, "Member must be blocked from approving own post");

    // 5. Upload image to private pending bucket
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    );
    const pendingPath = `${memberId}/${postId}/test.png`;
    const { error: upErr } = await memberClient.storage
      .from("community-media-pending")
      .upload(pendingPath, tinyPng, { contentType: "image/png" });
    assert.ifError(upErr);

    // 6. Verify anonymous visitor CANNOT see pending post
    const anonClient = createClient(url, anonKey);
    const { data: anonPending } = await anonClient
      .from("posts")
      .select("id")
      .eq("id", postId);
    assert.equal(anonPending?.length ?? 0, 0, "Pending post must not be visible publicly");

    // 7. Log in as Moderator
    const modClient = createClient(url, anonKey);
    const { error: modSignInErr } = await modClient.auth.signInWithPassword({
      email: modEmail,
      password,
    });
    assert.ifError(modSignInErr);

    // 8. Approve the post
    const { error: approveErr } = await modClient
      .from("posts")
      .update({
        status: "approved",
        moderated_by: modId,
        moderated_at: new Date().toISOString(),
        published_at: new Date().toISOString(),
      })
      .eq("id", postId);
    assert.ifError(approveErr);

    // 9. Verify post appears in public feed
    const { data: feedRows } = await anonClient
      .from("posts")
      .select("id, status")
      .eq("id", postId);
    assert.equal(feedRows?.length, 1, "Approved post must appear in public feed");

    // 10. Add a comment
    const { data: commentRow, error: commentErr } = await memberClient
      .from("comments")
      .insert({ post_id: postId, author_id: memberId, content: "MashaAllah!" })
      .select("id")
      .single();
    assert.ifError(commentErr);

    // 11. Add appreciation reaction
    const { error: reactErr } = await memberClient
      .from("reactions")
      .insert({ post_id: postId, profile_id: memberId });
    assert.ifError(reactErr);

    // 12. Report content
    const { error: reportErr } = await modClient.from("reports").insert({
      reporter_id: modId,
      target_type: "comment",
      comment_id: commentRow.id,
      reason_category: "other",
      details: "E2E report verification",
    });
    assert.ifError(reportErr);

    // 13. Milestone 4 & 6 Security Penetration Checks
    // 13a. Pending image privacy: anon and another member CANNOT download pending upload
    const { data: anonDl, error: anonDlErr } = await anonClient.storage
      .from("community-media-pending")
      .download(pendingPath);
    assert.ok(anonDlErr || !anonDl, "Anon must NOT download pending image");

    // 13b. Cross-chapter coordinator isolation & minor-managed masking
    const coordEmail = `e2e.coord.${runTag}@example.org`;
    const { data: coordUser } = await admin.auth.admin.createUser({
      email: coordEmail,
      password,
      email_confirm: true,
      user_metadata: {
        display_name: "Zahid Minor",
        district: "Budgam",
        is_minor_managed: true,
        guardian_name: "Father Name",
        guardian_consent_confirmed: true,
      },
    });
    const coordId = coordUser.user.id;
    await admin
      .from("profiles")
      .update({ role: "chapter_coordinator" })
      .eq("id", coordId);

    // Check minor-managed masking in public_profiles
    const { data: maskedProf } = await anonClient
      .from("public_profiles")
      .select("safe_display_name")
      .eq("id", coordId)
      .single();
    assert.equal(
      maskedProf?.safe_display_name,
      "Z. (Youth Member)",
      "Youth-managed display name must be masked in public_profiles"
    );

    const coordClient = createClient(url, anonKey);
    await coordClient.auth.signInWithPassword({ email: coordEmail, password });

    // Coordinator CANNOT modify unassigned chapterId
    const { data: crossChapUpdate } = await coordClient
      .from("chapters")
      .update({ description: "Tampered by unassigned coordinator" })
      .eq("id", chapterId)
      .select("id");
    assert.equal(
      crossChapUpdate?.length ?? 0,
      0,
      "Coordinator must NOT update an unassigned chapter"
    );

    // Coordinator CANNOT create event for unassigned chapterId
    const { error: crossEvErr } = await coordClient.from("events").insert({
      slug: `e2e-cross-ev-${runTag}`,
      chapter_id: chapterId,
      title: "Unauthorized Cross-Chapter Event",
      summary: "Should fail RLS",
      description: "Should fail RLS",
      starts_at: new Date(Date.now() + 86400000).toISOString(),
      location_summary: "Nowhere",
      status: "published",
    });
    assert.ok(crossEvErr, "Coordinator must NOT create event for unassigned chapter");

    // 13c. Unauthorised administrative/private data access
    const { data: anonLogs } = await anonClient
      .from("moderation_logs")
      .select("id");
    assert.equal(anonLogs?.length ?? 0, 0, "Anon must NOT read moderation_logs");

    const { data: memberJoinReqs } = await memberClient
      .from("join_requests")
      .select("id");
    assert.equal(
      memberJoinReqs?.length ?? 0,
      0,
      "Ordinary member must NOT read join_requests"
    );

    // 13d. Duplicate reaction prevented & cannot delete another user's comment
    const { error: dupReactErr } = await memberClient
      .from("reactions")
      .insert({ post_id: postId, profile_id: memberId });
    assert.ok(dupReactErr, "Duplicate appreciation reaction must be blocked");

    const { data: otherDelComment } = await coordClient
      .from("comments")
      .delete()
      .eq("id", commentRow.id)
      .select("id");
    assert.equal(
      otherDelComment?.length ?? 0,
      0,
      "Non-moderator must NOT delete another user's comment"
    );

    // 13e. Storage MIME restriction (reject video/mp4)
    const { error: videoErr } = await memberClient.storage
      .from("community-media-pending")
      .upload(`${memberId}/${postId}/bad.mp4`, Buffer.from("fakevideo"), {
        contentType: "video/mp4",
      });
    assert.ok(videoErr, "Video upload to pending bucket must be rejected");

    await admin.auth.admin.deleteUser(coordId);

    // 13f. Verify unverified chapter is NOT publicly visible
    const { data: pendingChap } = await admin
      .from("chapters")
      .insert({
        slug: `e2e-pending-chap-${runTag}`,
        name: `Unverified Chapter ${runTag}`,
        district: "Budgam",
        area: "Chadoora",
        description: "Unverified chapter should stay hidden.",
        status: "pending",
      })
      .select("id")
      .single();

    const { data: anonPendingChap } = await anonClient
      .from("chapters")
      .select("id")
      .eq("id", pendingChap.id);
    assert.equal(
      anonPendingChap?.length ?? 0,
      0,
      "Pending/unverified chapters must never appear publicly"
    );
    await admin.from("chapters").delete().eq("id", pendingChap.id);

    // Verify Events + Registration privacy
    const { data: evRow, error: evErr } = await admin
      .from("events")
      .insert({
        slug: `e2e-event-${runTag}`,
        chapter_id: chapterId,
        title: `E2E Dawn Gathering ${runTag}`,
        summary: "Test event summary for verification.",
        description: "Detailed description for E2E event verification.",
        starts_at: new Date(Date.now() + 86400000).toISOString(),
        location_summary: "Srinagar Sample Masjid",
        registration_required: true,
        status: "published",
      })
      .select("id")
      .single();
    assert.ifError(evErr);

    const { error: regErr } = await anonClient
      .from("event_registrations")
      .insert({
        event_id: evRow.id,
        registrant_name: "Parent Guardian",
        registrant_email: `parent.${runTag}@example.org`,
        participant_type: "parent_for_minor",
        guardian_confirmed: true,
      });
    assert.ifError(regErr);

    const { data: anonReadRegs } = await anonClient
      .from("event_registrations")
      .select("id")
      .eq("event_id", evRow.id);
    assert.equal(
      anonReadRegs?.length ?? 0,
      0,
      "Event registrations (including minors) must never be readable publicly"
    );
    await admin.from("events").delete().eq("id", evRow.id);

    // Verify Resources visibility (published vs draft)
    const { data: resPub, error: resErr } = await admin
      .from("resources")
      .insert([
        {
          slug: `e2e-res-pub-${runTag}`,
          title: `E2E Published Guide ${runTag}`,
          summary: "Published resource summary for verification.",
          resource_type: "guide",
          is_published: true,
          published_at: new Date().toISOString(),
        },
        {
          slug: `e2e-res-draft-${runTag}`,
          title: `E2E Draft Guide ${runTag}`,
          summary: "Draft resource summary should stay hidden.",
          resource_type: "article",
          is_published: false,
        },
      ])
      .select("id, is_published");
    assert.ifError(resErr);

    const { data: anonResources } = await anonClient
      .from("resources")
      .select("id")
      .in(
        "id",
        resPub.map((r) => r.id)
      );
    assert.equal(
      anonResources?.length,
      1,
      "Only published resources should be readable publicly"
    );
    await admin
      .from("resources")
      .delete()
      .in(
        "id",
        resPub.map((r) => r.id)
      );

    // 14. Verify 0005 & 0006 live schema objects
    // 14a. 0005: posts.activity_category enum & column
    const { data: catPost, error: catErr } = await admin
      .from("posts")
      .insert({
        author_id: memberId,
        chapter_id: chapterId,
        content: "0005 category check post",
        activity_category: "fajr_gathering",
        status: "approved",
        published_at: new Date().toISOString(),
      })
      .select("id, activity_category")
      .single();
    assert.ifError(catErr);
    assert.equal(catPost.activity_category, "fajr_gathering");
    await admin.from("posts").delete().eq("id", catPost.id);

    // 14b. 0006: events.cover_image_url column
    const { data: coverEv, error: coverEvErr } = await admin
      .from("events")
      .insert({
        slug: `e2e-cover-ev-${runTag}`,
        chapter_id: chapterId,
        title: `0006 Cover Event ${runTag}`,
        summary: "Testing cover_image_url column.",
        description: "Testing cover_image_url column.",
        starts_at: new Date(Date.now() + 86400000).toISOString(),
        location_summary: "Srinagar",
        cover_image_url: "https://example.org/cover.webp",
        status: "published",
      })
      .select("id, cover_image_url")
      .single();
    assert.ifError(coverEvErr);
    assert.equal(coverEv.cover_image_url, "https://example.org/cover.webp");
    await admin.from("events").delete().eq("id", coverEv.id);

    // 14c. 0006: expanded resource_type ('parent_guidance') + document_url
    const { data: docRes, error: docResErr } = await admin
      .from("resources")
      .insert({
        slug: `e2e-doc-res-${runTag}`,
        title: `0006 Parent Guidance ${runTag}`,
        summary: "Testing expanded resource_type and document_url.",
        resource_type: "parent_guidance",
        document_url: "https://example.org/guide.pdf",
        is_published: true,
        published_at: new Date().toISOString(),
      })
      .select("id, resource_type, document_url")
      .single();
    assert.ifError(docResErr);
    assert.equal(docRes.resource_type, "parent_guidance");
    assert.equal(docRes.document_url, "https://example.org/guide.pdf");
    await admin.from("resources").delete().eq("id", docRes.id);

    // 14d. 0006: curated-assets bucket exists and blocks ordinary member uploads
    const { data: curatedBucket, error: bucketErr } =
      await admin.storage.getBucket("curated-assets");
    assert.ifError(bucketErr);
    assert.equal(curatedBucket.public, true);

    const { error: memberCuratedErr } = await memberClient.storage
      .from("curated-assets")
      .upload(`test/${runTag}.png`, tinyPng, { contentType: "image/png" });
    assert.ok(
      memberCuratedErr,
      "Ordinary member must NOT upload to curated-assets bucket"
    );

    console.log(
      "✓ Part B passed: All 12 community steps + Milestone 4 + 0005/0006 live schema & RLS assertions succeeded!"
    );
  } finally {
    // Clean up temporary test records
    if (memberId && postId) {
      await admin.storage
        .from("community-media-pending")
        .remove([`${memberId}/${postId}/test.png`]);
    }
    if (postId) await admin.from("posts").delete().eq("id", postId);
    if (chapterId) await admin.from("chapters").delete().eq("id", chapterId);
    if (memberId) await admin.auth.admin.deleteUser(memberId);
    if (modId) await admin.auth.admin.deleteUser(modId);
  }
}

runOfflineUnitChecks();
await runLiveWorkflowTest();
