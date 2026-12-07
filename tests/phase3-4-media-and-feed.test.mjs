import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const cloudinary = require("cloudinary");

const ROOT_DIR = path.resolve(import.meta.dirname, "..");

function loadTsModule(relPath, customMocks = {}) {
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
  const localRequire = (specifier) => {
    if (specifier in customMocks) return customMocks[specifier];
    if (specifier === "server-only") return {};
    if (specifier === "cloudinary") return cloudinary;
    if (specifier === "next/cache") {
      return {
        unstable_cache: (fn) => fn,
        revalidatePath: () => {},
        revalidateTag: () => {},
      };
    }
    if (specifier.startsWith("@/")) {
      const subPath = path.join("src", `${specifier.slice(2)}.ts`);
      return loadTsModule(subPath, customMocks);
    }
    return require(specifier);
  };

  const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`;
  const fn = vm.runInThisContext(wrapped, { filename: fullPath });
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

// Minimal valid WebP VP8 buffer (passes magic bytes + dimension header check)
function buildMinimalWebp(width = 1600, height = 1200) {
  const buf = Buffer.alloc(30, 0);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8 ", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  buf[20] = 0x9d;
  buf[21] = 0x01;
  buf[22] = 0x2a;
  // Wait: VP8 frame tag is 3 bytes at 20..22, start code 9d 01 2a at 23..25
  buf[20] = 0x00;
  buf[21] = 0x00;
  buf[22] = 0x00;
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf.writeUInt16LE(width & 0x3fff, 26);
  buf.writeUInt16LE(height & 0x3fff, 28);
  return buf;
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

describe("Phase 3: Direct signed pending post image uploads (member-upload-service.ts)", () => {
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const postId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const now = new Date("2026-12-07T12:00:00Z");

  function createUploadDbMock(opts = {}) {
    const insertedImages = [];
    const removedPaths = [];
    const signedCalls = [];

    const usageSnapshot = {
      id: "snap-1",
      cloud_name: "testcloud",
      fetched_at: "2026-12-07T11:30:00Z",
      credits_used_percent: opts.creditsUsedPercent ?? 20,
      credits_usage: 5,
      credits_limit: 25,
    };

    const userSupabase = {
      from(table) {
        if (table === "posts") {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: { id: postId, author_id: opts.postAuthorId ?? userId, status: "pending" },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "post_images") {
          return {
            select: (_cols, selectOpts) => {
              if (selectOpts?.head) {
                return {
                  eq: async () => ({ count: opts.existingCount ?? 0, error: null }),
                };
              }
              return {
                eq: () => ({
                  eq: () => ({
                    limit: async () => ({ data: opts.duplicateRows ?? [], error: null }),
                  }),
                }),
              };
            },
            insert: async (row) => {
              insertedImages.push(row);
              return { error: null };
            },
          };
        }
        if (table === "profiles") {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: { storage_bytes_used: opts.usedBytes ?? 0 },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected user table ${table}`);
      },
      storage: {
        from(bucket) {
          return {
            createSignedUploadUrl: async (objectPath) => {
              signedCalls.push({ bucket, objectPath });
              return {
                data: {
                  signedUrl: `https://storage.example/${bucket}/${objectPath}`,
                  token: `tok-${signedCalls.length}`,
                },
                error: null,
              };
            },
            remove: async (paths) => {
              removedPaths.push(...paths);
              return { error: null };
            },
          };
        },
      },
    };

    const admin = {
      rpc: async (fn) => {
        if (fn === "consume_media_rate_limit") {
          return { data: [{ allowed: true }], error: null };
        }
        if (fn === "claim_cloudinary_usage_refresh") {
          return {
            data: [{ decision: "use_cached", snapshot_id: "snap-1" }],
            error: null,
          };
        }
        throw new Error(`Unexpected rpc ${fn}`);
      },
      from: (table) => {
        if (table === "cloudinary_usage_snapshots") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: usageSnapshot, error: null }),
              }),
            }),
          };
        }
        if (table === "profiles") {
          return userSupabase.from("profiles");
        }
        if (table === "post_images") {
          return userSupabase.from("post_images");
        }
        throw new Error(`Unexpected admin table ${table}`);
      },
      storage: userSupabase.storage,
    };

    return { userSupabase, admin, insertedImages, removedPaths, signedCalls };
  }

  it("signs main and thumb paths and confirms valid WebP uploads into post_images", async () => {
    const mod = loadTsModule("src/lib/media/member-upload-service.ts", {
      "@/lib/supabase/admin": { createSupabaseAdminClient: () => ({}) },
      "@/lib/supabase/server": { createSupabaseServerClient: async () => null },
      "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    });

    const mainBuf = buildMinimalWebp(1600, 1200);
    const thumbBuf = buildMinimalWebp(480, 360);
    const mock = createUploadDbMock();

    const prep = await mod.prepareSignedPendingPostImageUpload(
      {
        userId,
        role: "member",
        accountStatus: "active",
        postId,
        displayOrder: 0,
        mainSizeBytes: mainBuf.length,
        thumbSizeBytes: thumbBuf.length,
        declaredMainMime: "image/webp",
        declaredThumbMime: "image/webp",
        sha256: sha256(mainBuf),
        thumbSha256: sha256(thumbBuf),
      },
      {
        userSupabase: mock.userSupabase,
        admin: mock.admin,
        now: () => now,
        usageDeps: { admin: mock.admin, now: () => now, getCloudName: () => "testcloud" },
      }
    );

    assert.ok(prep.storagePath.startsWith(`${userId}/${postId}/`));
    assert.ok(prep.thumbnailPath.endsWith("_thumb.webp"));
    assert.equal(mock.signedCalls.length, 2);

    const confirmed = await mod.confirmSignedPendingPostImageUpload(
      {
        userId,
        role: "member",
        accountStatus: "active",
        postId,
        displayOrder: 0,
        width: 1600,
        height: 1200,
        storagePath: prep.storagePath,
        thumbnailPath: prep.thumbnailPath,
        sha256: sha256(mainBuf),
        thumbSha256: sha256(thumbBuf),
      },
      {
        userSupabase: mock.userSupabase,
        admin: mock.admin,
        removePendingPaths: async (paths) => mock.removedPaths.push(...paths),
        downloadPendingPair: async () => ({ mainBytes: mainBuf, thumbBytes: thumbBuf }),
      }
    );

    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.fileSizeBytes, mainBuf.length);
    assert.equal(mock.insertedImages.length, 1);
    assert.equal(mock.removedPaths.length, 0);
  });

  it("rejects tampered bytes / SHA mismatch on confirm and cleans up pending storage objects", async () => {
    const mod = loadTsModule("src/lib/media/member-upload-service.ts", {
      "@/lib/supabase/admin": { createSupabaseAdminClient: () => ({}) },
      "@/lib/supabase/server": { createSupabaseServerClient: async () => null },
      "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
    });

    const mainBuf = buildMinimalWebp(1600, 1200);
    const thumbBuf = buildMinimalWebp(480, 360);
    const mock = createUploadDbMock();
    const assetUuid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const storagePath = `${userId}/${postId}/${assetUuid}.webp`;
    const thumbnailPath = `${userId}/${postId}/${assetUuid}_thumb.webp`;

    // Tampered SHA mismatch -> 400 + immediate storage cleanup
    await assert.rejects(
      () =>
        mod.confirmSignedPendingPostImageUpload(
          {
            userId,
            role: "member",
            accountStatus: "active",
            postId,
            displayOrder: 0,
            storagePath,
            thumbnailPath,
            sha256: "f".repeat(64),
            thumbSha256: sha256(thumbBuf),
          },
          {
            userSupabase: mock.userSupabase,
            admin: mock.admin,
            removePendingPaths: async (paths) => mock.removedPaths.push(...paths),
            downloadPendingPair: async () => ({ mainBytes: mainBuf, thumbBytes: thumbBuf }),
          }
        ),
      (err) => err?.status === 400
    );
    assert.deepEqual(mock.removedPaths, [storagePath, thumbnailPath]);
    assert.equal(mock.insertedImages.length, 0);

    // Path traversal / cross-user path -> rejected before download
    await assert.rejects(
      () =>
        mod.confirmSignedPendingPostImageUpload(
          {
            userId,
            role: "member",
            accountStatus: "active",
            postId,
            displayOrder: 0,
            storagePath: `other-user/${postId}/${assetUuid}.webp`,
            thumbnailPath,
            sha256: sha256(mainBuf),
            thumbSha256: sha256(thumbBuf),
          },
          {
            userSupabase: mock.userSupabase,
            admin: mock.admin,
            downloadPendingPair: async () => {
              throw new Error("Should not download unowned path");
            },
          }
        ),
      (err) => err?.status === 400
    );
  });
});

describe("Phase 4: Mobile feed SQL engagement RPC, search query & concurrent moderation", () => {
  it("uses get_post_engagement_summary RPC when includeReactionBreakdown is true and passes ilike searchQuery", async () => {
    const communityMod = loadTsModule("src/lib/data/community.ts", {
      "@/lib/supabase/server": { createSupabaseServerClient: async () => null },
      "@/lib/supabase/public": { createSupabasePublicClient: () => null },
      "@/lib/supabase/admin": { createSupabaseAdminClient: () => ({}) },
      "@/lib/supabase/env": {
        hasSupabaseServiceRole: () => false,
        hasSupabasePublicEnv: () => false,
      },
      "@/lib/media/media-service": {
        PENDING_BUCKET: "community-media-pending",
        mediaService: { getSignedPreviewUrls: async () => ({}) },
      },
      "@/lib/media/cloudinary-client": { isCloudinaryConfigured: () => false },
      "@/lib/media/cloudinary-url": {
        buildAuthenticatedGalleryUrls: () => ({ fullUrl: "", thumbnailUrl: "" }),
      },
    });

    const postId = "11111111-1111-4111-8111-111111111111";
    const authorId = "22222222-2222-4222-8222-222222222222";
    const chapterId = "33333333-3333-4333-8333-333333333333";

    const rawReactionReads = [];
    const ilikeCalls = [];
    const rpcCalls = [];

    const mockSupabase = {
      from(table) {
        if (table === "posts") {
          const chain = {
            select: () => chain,
            eq: () => chain,
            in: () => chain,
            order: () => chain,
            range: () => chain,
            ilike: (col, pat) => {
              ilikeCalls.push({ col, pat });
              return chain;
            },
            then: (resolve) =>
              Promise.resolve({
                data: [
                  {
                    id: postId,
                    author_id: authorId,
                    chapter_id: chapterId,
                    content: "Fajr reflection in 100% peace",
                    activity_category: "fajr_gathering",
                    status: "approved",
                    published_at: "2026-12-07T06:00:00Z",
                    created_at: "2026-12-07T05:30:00Z",
                    images: [],
                  },
                ],
                error: null,
              }).then(resolve),
          };
          return chain;
        }
        if (table === "public_profiles") {
          return {
            select: () => ({
              in: async () => ({
                data: [{ id: authorId, safe_display_name: "Bilal", avatar_url: null, district: "Srinagar", role: "member", is_minor_managed: false }],
                error: null,
              }),
            }),
          };
        }
        if (table === "reactions" || table === "comments") {
          rawReactionReads.push(table);
          throw new Error(`Should not query raw ${table} when summary RPC succeeds`);
        }
        throw new Error(`Unexpected table ${table}`);
      },
      rpc: async (fn, args) => {
        rpcCalls.push({ fn, args });
        if (fn === "get_post_engagement_summary") {
          return {
            data: [
              {
                post_id: postId,
                reaction_count: 5,
                comment_count: 2,
                viewer_has_reacted: true,
                viewer_reaction: "ameen",
                reaction_breakdown: { ameen: 3, heart: 2 },
              },
            ],
            error: null,
          };
        }
        throw new Error(`Unexpected rpc ${fn}`);
      },
    };

    const res = await communityMod.queryCommunityFeedPostsWithClient(mockSupabase, {
      filter: "latest",
      activeChapter: null,
      joinedChapterIds: [],
      viewerId: authorId,
      chapters: [
        {
          id: chapterId,
          slug: "srinagar",
          name: "Masjid Noor",
          district: "Srinagar",
          area: "Khanyar",
        },
      ],
      searchQuery: "100%_fajr",
      page: 1,
      includeReactionBreakdown: true,
    });

    assert.equal(rawReactionReads.length, 0);
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].fn, "get_post_engagement_summary");
    assert.deepEqual(ilikeCalls, [{ col: "content", pat: "%100\\%\\_fajr%" }]);
    assert.equal(res.posts.length, 1);
    assert.equal(res.posts[0].reaction_count, 5);
    assert.equal(res.posts[0].comment_count, 2);
    assert.equal(res.posts[0].viewer_has_reacted, true);
    assert.equal(res.posts[0].viewer_reaction, "ameen");
    assert.deepEqual(res.posts[0].reaction_counts, { ameen: 3, heart: 2 });
  });

  it("promotes pending images concurrently during approval and compensates succeeded assets if another fails", async () => {
    const enqueued = [];
    const releasedTokens = [];

    const mod = loadTsModule("src/lib/media/post-moderation-service.ts", {
      "@/lib/supabase/admin": { createSupabaseAdminClient: () => ({}) },
      "@/lib/supabase/env": { hasSupabaseServiceRole: () => true },
      "@/lib/media/media-cleanup": {
        enqueueMediaCleanupJob: async (item) => {
          enqueued.push(item);
          return { queued: true };
        },
      },
      "@/lib/media/media-service": {
        PENDING_BUCKET: "community-media-pending",
        PUBLIC_BUCKET: "community-media-public",
        preparePostImageCloudinaryPromotion: async (img) => {
          if (img.id === "img-2") {
            throw new Error("Simulated transient Cloudinary timeout");
          }
          return {
            imageId: img.id,
            cloudinaryPublicId: `rijal-al-fajr/gallery/${img.post_id}_${img.id}`,
            cloudinaryVersion: 100,
            cloudinaryFormat: "webp",
            cloudinaryMasterBytes: 120000,
            cloudinaryDerivedBytes: 30000,
            cloudinaryEagerTransform: "c_limit,q_auto:good,w_480",
            width: 1600,
            height: 1200,
            reusedExisting: false,
          };
        },
        sha256Hex: () => "a".repeat(64),
      },
    });

    const postId = "11111111-1111-4111-8111-111111111111";
    const authorId = "22222222-2222-4222-8222-222222222222";
    const moderatorId = "33333333-3333-4333-8333-333333333333";

    const admin = {
      from: (table) => {
        if (table === "post_images" || table === "media_assets") {
          const chain = {
            select: () => chain,
            neq: () => chain,
            eq: () => chain,
            then: (resolve) =>
              Promise.resolve({ count: 0, error: null }).then(resolve),
          };
          return chain;
        }
        throw new Error(`Unexpected admin table ${table}`);
      },
      rpc: async (fn, args) => {
        if (fn === "acquire_media_promotion_reservation") {
          return {
            data: [
              {
                acquired: true,
                reservation_token: `resv-${args.p_image_id}`,
                generation: 1,
              },
            ],
            error: null,
          };
        }
        if (fn === "release_media_promotion_reservation") {
          releasedTokens.push(args.p_reservation_token);
          return { error: null };
        }
        throw new Error(`Unexpected rpc ${fn}`);
      },
    };

    const userSupabase = {
      from: (table) => {
        if (table === "posts") {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: postId,
                    author_id: authorId,
                    status: "pending",
                    images: [
                      {
                        id: "img-1",
                        post_id: postId,
                        uploader_id: authorId,
                        storage_provider: "supabase",
                        storage_bucket: "community-media-pending",
                        storage_path: `${authorId}/${postId}/1.webp`,
                        thumbnail_path: `${authorId}/${postId}/1_thumb.webp`,
                        sha256_hash: "a".repeat(64),
                        display_order: 0,
                      },
                      {
                        id: "img-2",
                        post_id: postId,
                        uploader_id: authorId,
                        storage_provider: "supabase",
                        storage_bucket: "community-media-pending",
                        storage_path: `${authorId}/${postId}/2.webp`,
                        thumbnail_path: `${authorId}/${postId}/2_thumb.webp`,
                        sha256_hash: "b".repeat(64),
                        display_order: 1,
                      },
                    ],
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const res = await mod.moderatePostWithMedia(
      {
        postId,
        decision: "approved",
        moderatorId,
        moderatorRole: "moderator",
        moderatorStatus: "active",
      },
      {
        userSupabase,
        admin,
        isCloudinaryConfigured: () => true,
        destroyCloudinary: async () => {
          throw new Error("Force cleanup enqueue");
        },
      }
    );

    assert.match(res.error ?? "", /Approval aborted cleanly/);
    assert.equal(enqueued.length, 1);
    assert.equal(
      enqueued[0].assetIdentifier,
      `rijal-al-fajr/gallery/${postId}_img-1`
    );
    assert.deepEqual(releasedTokens.sort(), ["resv-img-1", "resv-img-2"]);
  });
});
