import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  detectImageMimeFromBytes,
  MEDIA_QUOTAS,
  mediaService,
  PENDING_BUCKET,
  sha256Hex,
} from "@/lib/media/media-service";

export async function POST(request: Request) {
  try {
    const session = await getSessionContext();
    if (!session || session.profile.status !== "active") {
      return NextResponse.json(
        { error: "Authentication required to upload community photographs." },
        { status: 401 }
      );
    }

    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json(
        { error: "Storage service is not configured." },
        { status: 503 }
      );
    }

    const formData = await request.formData();
    const postId = formData.get("postId")?.toString() ?? "";
    const displayOrder = Number(formData.get("displayOrder") ?? 0);
    const width = Number(formData.get("width") ?? 0) || null;
    const height = Number(formData.get("height") ?? 0) || null;
    const mainFile = formData.get("main") as File | null;
    const thumbFile = formData.get("thumb") as File | null;

    if (!postId || !mainFile || !thumbFile) {
      return NextResponse.json(
        { error: "Missing required post reference or image files." },
        { status: 400 }
      );
    }

    if (
      displayOrder < 0 ||
      displayOrder >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST
    ) {
      return NextResponse.json(
        {
          error: `Maximum ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} images per post is permitted.`,
        },
        { status: 400 }
      );
    }

    // Verify ownership of the pending post and enforce image limit
    const [{ data: post }, { count: existingImageCount }] = await Promise.all([
      supabase
        .from("posts")
        .select("id, author_id, status")
        .eq("id", postId)
        .single(),
      supabase
        .from("post_images")
        .select("id", { count: "exact", head: true })
        .eq("post_id", postId),
    ]);

    if (!post || post.author_id !== session.userId || post.status !== "pending") {
      return NextResponse.json(
        { error: "Images may only be attached to your own pending post." },
        { status: 403 }
      );
    }

    if ((existingImageCount ?? 0) >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST) {
      return NextResponse.json(
        {
          error: `A post may contain at most ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} photographs.`,
        },
        { status: 400 }
      );
    }

    if (
      mainFile.size > MEDIA_QUOTAS.MAX_FILE_BYTES ||
      thumbFile.size > MEDIA_QUOTAS.MAX_FILE_BYTES
    ) {
      return NextResponse.json(
        { error: "Image exceeds the 5 MB per-file upload limit." },
        { status: 400 }
      );
    }

    const mainBytes = Buffer.from(await mainFile.arrayBuffer());
    const thumbBytes = Buffer.from(await thumbFile.arrayBuffer());

    const detectedMainMime = detectImageMimeFromBytes(mainBytes);
    const detectedThumbMime = detectImageMimeFromBytes(thumbBytes);

    if (!detectedMainMime || !detectedThumbMime) {
      return NextResponse.json(
        {
          error:
            "File content validation failed. Only authentic WebP, JPEG, or PNG images are allowed.",
        },
        { status: 400 }
      );
    }

    const totalUploadBytes = mainBytes.length + thumbBytes.length;

    // Enforce user quota
    if (
      session.profile.storage_bytes_used + totalUploadBytes >
      MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA
    ) {
      return NextResponse.json(
        {
          error:
            "Your member photo storage quota (50 MB) has been reached. Remove older posts or contact a moderator.",
        },
        { status: 429 }
      );
    }

    // Enforce global free-tier cap via O(1) SQL aggregate RPC (with fallback)
    if (hasSupabaseServiceRole()) {
      const admin = createSupabaseAdminClient();
      const totalRpc = await admin.rpc("get_total_media_storage_bytes");
      let currentTotal =
        typeof totalRpc.data === "number" || typeof totalRpc.data === "string"
          ? Number(totalRpc.data) || 0
          : null;
      if (totalRpc.error || currentTotal === null) {
        const { data: usageRows } = await admin
          .from("post_images")
          .select("file_size_bytes");
        currentTotal = (usageRows ?? []).reduce(
          (sum, row) => sum + (row.file_size_bytes ?? 0),
          0
        );
      }
      if (currentTotal + totalUploadBytes > MEDIA_QUOTAS.GLOBAL_FREE_TIER_CAP_BYTES) {
        return NextResponse.json(
          {
            error:
              "Platform storage safety threshold reached. Please notify administrators before uploading new photographs.",
          },
          { status: 507 }
        );
      }
    }

    // Prevent duplicate upload of the same photograph within the same post
    const imageHash = sha256Hex(mainBytes);
    const { data: duplicate } = await supabase
      .from("post_images")
      .select("id")
      .eq("post_id", postId)
      .eq("sha256_hash", imageHash)
      .limit(1);

    if (duplicate && duplicate.length > 0) {
      return NextResponse.json(
        {
          error:
            "This photograph is already attached to this post (duplicate prevented).",
        },
        { status: 409 }
      );
    }

    const stored = await mediaService.uploadPendingPair({
      userId: session.userId,
      postId,
      mainBytes,
      thumbBytes,
      mimeType: detectedMainMime,
    });

    const dbWriter = hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : supabase;

    const { error: insertErr } = await dbWriter.from("post_images").insert({
      post_id: postId,
      uploader_id: session.userId,
      storage_bucket: stored.storageBucket,
      storage_path: stored.storagePath,
      thumbnail_path: stored.thumbnailPath,
      mime_type: stored.mimeType,
      file_size_bytes: stored.fileSizeBytes,
      width,
      height,
      sha256_hash: stored.sha256Hash,
      display_order: displayOrder,
    });

    if (insertErr) {
      // Prevent orphaned objects in private pending storage if DB insert fails
      await supabase.storage
        .from(PENDING_BUCKET)
        .remove([stored.storagePath, stored.thumbnailPath])
        .catch(() => undefined);
      return NextResponse.json(
        { error: `Failed to record uploaded image: ${insertErr.message}` },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      path: stored.storagePath,
      fileSizeBytes: stored.fileSizeBytes,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected upload failure.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
