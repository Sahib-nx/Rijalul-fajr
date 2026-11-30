import "server-only";
import crypto from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const MEDIA_QUOTAS = {
  MAX_IMAGES_PER_POST: 2,
  MAX_FILE_BYTES: 5 * 1024 * 1024, // 5 MB
  USER_TOTAL_BYTES_QUOTA: 50 * 1024 * 1024, // 50 MB per member
  GLOBAL_FREE_TIER_CAP_BYTES: 850 * 1024 * 1024, // 850 MB safety cap under 1 GB Supabase free tier
};

export const PENDING_BUCKET = "community-media-pending";
export const PUBLIC_BUCKET = "community-media-public";

export type AllowedMime = "image/webp" | "image/jpeg" | "image/png";

/**
 * Verifies actual magic bytes of an uploaded buffer to prevent MIME spoofing.
 */
export function detectImageMimeFromBytes(buffer: Buffer): AllowedMime | null {
  if (buffer.length < 12) return null;

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  return null;
}

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export interface StoredPendingPair {
  storageBucket: "community-media-pending";
  storagePath: string;
  thumbnailPath: string;
  mimeType: AllowedMime;
  fileSizeBytes: number;
  sha256Hash: string;
}

export interface MediaProvider {
  uploadPendingPair(params: {
    userId: string;
    postId: string;
    mainBytes: Buffer;
    thumbBytes: Buffer;
    mimeType: AllowedMime;
  }): Promise<StoredPendingPair>;
  getSignedPreviewUrl(path: string, expiresInSeconds?: number): Promise<string | null>;
  getSignedPreviewUrls(
    paths: string[],
    expiresInSeconds?: number
  ): Promise<Record<string, string>>;
  promotePendingPairToPublic(
    storagePath: string,
    thumbnailPath: string
  ): Promise<void>;
  deletePair(
    bucket: "community-media-pending" | "community-media-public",
    storagePath: string,
    thumbnailPath: string
  ): Promise<void>;
  safeDeletePairIfUnreferenced(
    bucket: "community-media-pending" | "community-media-public",
    storagePath: string,
    thumbnailPath: string
  ): Promise<void>;
}

const extensionByMime: Record<AllowedMime, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

class SupabaseMediaProvider implements MediaProvider {
  async uploadPendingPair({
    userId,
    postId,
    mainBytes,
    thumbBytes,
    mimeType,
  }: {
    userId: string;
    postId: string;
    mainBytes: Buffer;
    thumbBytes: Buffer;
    mimeType: AllowedMime;
  }): Promise<StoredPendingPair> {
    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      throw new Error("Storage backend is not configured.");
    }

    const ext = extensionByMime[mimeType];
    const assetId = crypto.randomUUID();
    const storagePath = `${userId}/${postId}/${assetId}.${ext}`;
    const thumbnailPath = `${userId}/${postId}/${assetId}_thumb.webp`;

    const { error: mainErr } = await supabase.storage
      .from(PENDING_BUCKET)
      .upload(storagePath, mainBytes, {
        contentType: mimeType,
        upsert: false,
      });

    if (mainErr) {
      throw new Error(`Image upload failed: ${mainErr.message}`);
    }

    const { error: thumbErr } = await supabase.storage
      .from(PENDING_BUCKET)
      .upload(thumbnailPath, thumbBytes, {
        contentType: "image/webp",
        upsert: false,
      });

    if (thumbErr) {
      await supabase.storage.from(PENDING_BUCKET).remove([storagePath]);
      throw new Error(`Thumbnail upload failed: ${thumbErr.message}`);
    }

    return {
      storageBucket: PENDING_BUCKET,
      storagePath,
      thumbnailPath,
      mimeType,
      fileSizeBytes: mainBytes.length + thumbBytes.length,
      sha256Hash: sha256Hex(mainBytes),
    };
  }

  async getSignedPreviewUrl(
    path: string,
    expiresInSeconds = 900
  ): Promise<string | null> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.storage
      .from(PENDING_BUCKET)
      .createSignedUrl(path, expiresInSeconds);

    if (error || !data) return null;
    return data.signedUrl;
  }

  async getSignedPreviewUrls(
    paths: string[],
    expiresInSeconds = 900
  ): Promise<Record<string, string>> {
    const uniquePaths = [...new Set(paths.filter(Boolean))];
    if (uniquePaths.length === 0) return {};

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.storage
      .from(PENDING_BUCKET)
      .createSignedUrls(uniquePaths, expiresInSeconds);

    if (error || !data) return {};

    const map: Record<string, string> = {};
    for (const item of data) {
      if (item.path && item.signedUrl) {
        map[item.path] = item.signedUrl;
      }
    }
    return map;
  }

  async promotePendingPairToPublic(
    storagePath: string,
    thumbnailPath: string
  ): Promise<void> {
    const admin = createSupabaseAdminClient();

    for (const path of [storagePath, thumbnailPath]) {
      const { data: fileBlob, error: dlErr } = await admin.storage
        .from(PENDING_BUCKET)
        .download(path);
      if (dlErr || !fileBlob) {
        throw new Error(`Failed reading pending media asset: ${dlErr?.message}`);
      }

      const contentType = path.endsWith(".png")
        ? "image/png"
        : path.endsWith(".jpg")
        ? "image/jpeg"
        : "image/webp";

      const { error: upErr } = await admin.storage
        .from(PUBLIC_BUCKET)
        .upload(path, fileBlob, {
          contentType,
          cacheControl: "31536000",
          upsert: true,
        });

      if (upErr) {
        throw new Error(`Failed publishing approved asset: ${upErr.message}`);
      }
    }

    await admin.storage
      .from(PENDING_BUCKET)
      .remove([storagePath, thumbnailPath]);
  }

  async deletePair(
    bucket: "community-media-pending" | "community-media-public",
    storagePath: string,
    thumbnailPath: string
  ): Promise<void> {
    const admin = createSupabaseAdminClient();
    await admin.storage.from(bucket).remove([storagePath, thumbnailPath]);
  }

  /**
   * Deletes storage objects only after confirming no remaining `post_images`
   * row references either path in the same bucket.
   */
  async safeDeletePairIfUnreferenced(
    bucket: "community-media-pending" | "community-media-public",
    storagePath: string,
    thumbnailPath: string
  ): Promise<void> {
    const db = hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : await createSupabaseServerClient();
    if (!db) return;

    const paths = [...new Set([storagePath, thumbnailPath].filter(Boolean))];
    if (paths.length === 0) return;

    const toDelete: string[] = [];
    for (const p of paths) {
      const { count, error } = await db
        .from("post_images")
        .select("id", { count: "exact", head: true })
        .eq("storage_bucket", bucket)
        .or(`storage_path.eq.${p},thumbnail_path.eq.${p}`);
      if (!error && (count ?? 0) === 0) {
        toDelete.push(p);
      }
    }

    if (toDelete.length === 0) return;

    if (hasSupabaseServiceRole()) {
      const admin = createSupabaseAdminClient();
      await admin.storage.from(bucket).remove(toDelete);
    } else if (bucket === PENDING_BUCKET) {
      await db.storage.from(PENDING_BUCKET).remove(toDelete);
    }
  }
}

export const mediaService: MediaProvider = new SupabaseMediaProvider();
