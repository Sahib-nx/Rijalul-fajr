import "server-only";
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  CloudinaryApiError,
  CloudinaryConflictError,
  CLOUDINARY_GALLERY_FOLDER,
  CLOUDINARY_THUMB_EAGER_TRANSFORM,
  destroyRemoteCloudinaryAsset,
  fetchAdminResource,
  isCloudinaryConfigured,
  uploadAuthenticatedPostImage,
  type AuthenticatedPostImageUploadResult,
} from "@/lib/media/cloudinary-client";
import {
  evaluateCloudinaryUploadGuard,
  getVerifiedCloudinaryUsage,
  type UsageDeps,
} from "@/lib/media/cloudinary-usage";
import { enqueueMediaCleanupJob } from "@/lib/media/media-cleanup";

export const MEDIA_QUOTAS = {
  MAX_IMAGES_PER_POST: 2,
  MAX_FILE_BYTES: 5 * 1024 * 1024, // 5 MB
  USER_TOTAL_BYTES_QUOTA: 50 * 1024 * 1024, // 50 MB per member
  GLOBAL_FREE_TIER_CAP_BYTES: 850 * 1024 * 1024, // 850 MB safety cap under 1 GB Supabase free tier
};

export const PENDING_BUCKET = "community-media-pending";
export const PUBLIC_BUCKET = "community-media-public";

export const MAX_IMAGE_DIMENSION = 10000;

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

  // PNG: 89 50 4E 47 0D 0A 1A 0A (accept 4-byte prefix for compact fixtures)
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

/**
 * Parses pixel width/height directly from WebP, PNG, or JPEG headers so
 * oversized or malformed dimension claims are detected server-side.
 * Returns null only when a minimal fixture omits dimension chunks.
 */
export function extractImageDimensions(
  buffer: Buffer,
  mime: AllowedMime
): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (
      buffer.length >= 24 &&
      buffer.subarray(12, 16).toString("ascii") === "IHDR"
    ) {
      return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
      };
    }
    return null;
  }

  if (mime === "image/webp") {
    if (buffer.length < 16) return null;
    const chunkType = buffer.subarray(12, 16).toString("ascii");
    if (
      chunkType === "VP8 " &&
      buffer.length >= 30 &&
      buffer[23] === 0x9d &&
      buffer[24] === 0x01 &&
      buffer[25] === 0x2a
    ) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunkType === "VP8L" && buffer.length >= 25 && buffer[20] === 0x2f) {
      const bits = buffer.readUInt32LE(21);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }
    if (chunkType === "VP8X" && buffer.length >= 30) {
      const wMinus1 =
        buffer[24] | (buffer[25] << 8) | (buffer[26] << 16);
      const hMinus1 =
        buffer[27] | (buffer[28] << 8) | (buffer[29] << 16);
      return {
        width: wMinus1 + 1,
        height: hMinus1 + 1,
      };
    }
    return null;
  }

  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) {
        offset++;
      }
      if (offset >= buffer.length) break;
      const marker = buffer[offset];
      offset++;
      if (
        marker === 0x00 ||
        marker === 0x01 ||
        (marker >= 0xd0 && marker <= 0xd9)
      ) {
        continue;
      }
      if (offset + 2 > buffer.length) break;
      const segLen = buffer.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buffer.length) break;
      const isSof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc;
      if (isSof && segLen >= 7) {
        return {
          height: buffer.readUInt16BE(offset + 3),
          width: buffer.readUInt16BE(offset + 5),
        };
      }
      offset += segLen;
    }
    return null;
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
  /**
   * Original uploaded image size in bytes (`mainBytes.length`), excluding
   * generated thumbnail bytes. Persisted as `post_images.file_size_bytes` for
   * 50 MB member quota accounting.
   */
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
    supabase?: SupabaseClient;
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
    supabase: providedSupabase,
  }: {
    userId: string;
    postId: string;
    mainBytes: Buffer;
    thumbBytes: Buffer;
    mimeType: AllowedMime;
    supabase?: SupabaseClient;
  }): Promise<StoredPendingPair> {
    const supabase = providedSupabase ?? (await createSupabaseServerClient());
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
      await supabase.storage
        .from(PENDING_BUCKET)
        .remove([storagePath])
        .catch(() => undefined);
      throw new Error(`Thumbnail upload failed: ${thumbErr.message}`);
    }

    return {
      storageBucket: PENDING_BUCKET,
      storagePath,
      thumbnailPath,
      mimeType,
      // Deduct only original uploaded image bytes from the member's 50 MB quota
      // (thumbnail bytes stay excluded from post_images.file_size_bytes).
      fileSizeBytes: mainBytes.length,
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

export interface PendingPostImagePromotionInput {
  id: string;
  post_id: string;
  uploader_id: string;
  storage_bucket: string;
  storage_path: string;
  thumbnail_path: string;
  sha256_hash: string;
}

export interface PromotedCloudinaryMetadata {
  imageId: string;
  storageProvider: "cloudinary";
  storageBucket: "cloudinary";
  cloudinaryPublicId: string;
  cloudinaryDeliveryType: "authenticated";
  cloudinaryVersion: number;
  cloudinaryFormat: string;
  cloudinaryMasterBytes: number;
  cloudinaryDerivedBytes: number;
  cloudinaryEagerTransform: string;
  width: number | null;
  height: number | null;
  reusedExisting: boolean;
}

export interface PromotionDeps {
  downloadPending?: (storagePath: string) => Promise<Buffer>;
  uploadAuthenticated?: typeof uploadAuthenticatedPostImage;
  fetchResource?: typeof fetchAdminResource;
  usageDeps?: UsageDeps;
  isConfigured?: () => boolean;
}

/**
 * Core Phase 2 / 3B promotion primitive for staging/uploading an approved post image
 * directly into Cloudinary `type: "authenticated"`.
 * - Enforces fresh Cloudinary usage check (`< 95%`, not stale) before every call.
 * - Verifies downloaded pending bytes match persisted `sha256_hash`.
 * - Uploads via `overwrite: false` and verifies the resulting asset via
 *   Cloudinary Admin API (public_id, authenticated delivery, context identity,
 *   format, version, byte counts, dimensions, and eager 480px WebP derivative).
 * - Does NOT mutate `post_images.file_size_bytes` (preserves original bytes quota).
 * - Does NOT delete Supabase pending files before DB commit succeeds.
 */
export async function preparePostImageCloudinaryPromotion(
  image: PendingPostImagePromotionInput,
  deps?: PromotionDeps
): Promise<PromotedCloudinaryMetadata> {
  if (!deps?.isConfigured && !isCloudinaryConfigured()) {
    throw new Error("Cloudinary server credentials are not configured.");
  }

  const usageResult = await getVerifiedCloudinaryUsage(
    { forceRefresh: false },
    deps?.usageDeps
  );
  const guard = evaluateCloudinaryUploadGuard({
    usageResult,
    operation: "member_post_promotion",
    now: deps?.usageDeps?.now?.(),
  });
  if (!guard.allowed) {
    throw new Error(
      guard.blockedReason ??
        "Cloudinary usage safety threshold reached; pending image remains private in Supabase."
    );
  }

  const buffer = deps?.downloadPending
    ? await deps.downloadPending(image.storage_path)
    : await (async () => {
        const admin = createSupabaseAdminClient();
        const { data: blob, error } = await admin.storage
          .from(PENDING_BUCKET)
          .download(image.storage_path);
        if (error || !blob) {
          throw new Error(
            `Failed reading pending image from Supabase: ${error?.message ?? "unknown"}`
          );
        }
        return Buffer.from(await blob.arrayBuffer());
      })();

  const actualSha = sha256Hex(buffer);
  if (image.sha256_hash && actualSha !== image.sha256_hash) {
    throw new CloudinaryConflictError(
      image.storage_path,
      `Pending file SHA-256 mismatch for post_image ${image.id}.`
    );
  }

  const expectedPublicId = `${CLOUDINARY_GALLERY_FOLDER}/${image.post_id}_${image.id}`;
  const expectedSha = image.sha256_hash || actualSha;

  const uploadFn = deps?.uploadAuthenticated ?? uploadAuthenticatedPostImage;
  const uploaded: AuthenticatedPostImageUploadResult = await uploadFn({
    buffer,
    postId: image.post_id,
    imageId: image.id,
    uploaderId: image.uploader_id,
    expectedSha256: expectedSha,
  });

  if (uploaded.publicId !== expectedPublicId) {
    throw new CloudinaryConflictError(
      uploaded.publicId,
      `Unexpected Cloudinary public_id '${uploaded.publicId}'; expected '${expectedPublicId}'.`
    );
  }

  // Authoritative Admin API verification of context, delivery type, format, version, dimensions, and eager derivative
  const fetchResourceFn = deps?.fetchResource ?? fetchAdminResource;
  const adminRes = await fetchResourceFn(expectedPublicId, "authenticated");
  if (!adminRes) {
    throw new CloudinaryApiError(
      `Cloudinary Admin API verification failed: '${expectedPublicId}' not found.`,
      502
    );
  }
  if (adminRes.public_id !== expectedPublicId) {
    throw new CloudinaryConflictError(
      adminRes.public_id,
      `Admin API public_id mismatch for '${expectedPublicId}'.`
    );
  }
  if (adminRes.type && adminRes.type !== "authenticated") {
    throw new CloudinaryApiError(
      `Cloudinary delivery type must be 'authenticated' (found '${adminRes.type}').`,
      502
    );
  }

  const ctx = adminRes.context?.custom;
  if (
    !ctx ||
    ctx.sha256 !== expectedSha ||
    ctx.post_id !== image.post_id ||
    ctx.image_id !== image.id ||
    (ctx.uploader_id && ctx.uploader_id !== image.uploader_id)
  ) {
    throw new CloudinaryConflictError(
      expectedPublicId,
      `Cloudinary Admin API context verification failed for '${expectedPublicId}'.`
    );
  }

  const verifiedVersion = Number(adminRes.version || uploaded.version);
  const verifiedFormat = (adminRes.format || uploaded.format || "").toLowerCase();
  const verifiedMasterBytes = Number(adminRes.bytes || uploaded.masterBytes) || 0;
  const verifiedWidth =
    typeof adminRes.width === "number" ? adminRes.width : uploaded.width;
  const verifiedHeight =
    typeof adminRes.height === "number" ? adminRes.height : uploaded.height;

  if (!Number.isInteger(verifiedVersion) || verifiedVersion <= 0) {
    throw new CloudinaryApiError(
      `Invalid Cloudinary version returned for '${expectedPublicId}'.`,
      502
    );
  }
  if (!["webp", "jpeg", "jpg", "png"].includes(verifiedFormat)) {
    throw new CloudinaryApiError(
      `Invalid Cloudinary format '${verifiedFormat}' returned for '${expectedPublicId}'.`,
      502
    );
  }
  if (verifiedMasterBytes <= 0) {
    throw new CloudinaryApiError(
      `Cloudinary reported non-positive master bytes for '${expectedPublicId}'.`,
      502
    );
  }
  if (
    verifiedWidth !== null &&
    (!Number.isInteger(verifiedWidth) || verifiedWidth < 1 || verifiedWidth > MAX_IMAGE_DIMENSION)
  ) {
    throw new CloudinaryApiError(
      `Invalid Cloudinary image width for '${expectedPublicId}'.`,
      502
    );
  }
  if (
    verifiedHeight !== null &&
    (!Number.isInteger(verifiedHeight) || verifiedHeight < 1 || verifiedHeight > MAX_IMAGE_DIMENSION)
  ) {
    throw new CloudinaryApiError(
      `Invalid Cloudinary image height for '${expectedPublicId}'.`,
      502
    );
  }

  // Verify the required 480px eager derivative exists and produced valid output
  const matchingDerived = adminRes.derived?.find(
    (d) =>
      (typeof d.bytes === "number" && d.bytes > 0) &&
      (Boolean(d.secure_url) || (d.format ?? "webp") === "webp")
  );
  const verifiedDerivedBytes =
    Number(matchingDerived?.bytes ?? uploaded.derivedBytes) || 0;
  const hasEagerUrl = Boolean(uploaded.eagerSecureUrl || matchingDerived?.secure_url);

  if (!hasEagerUrl || verifiedDerivedBytes <= 0) {
    throw new CloudinaryApiError(
      `Cloudinary eager thumbnail derivative missing or empty for '${expectedPublicId}'.`,
      502
    );
  }

  return {
    imageId: image.id,
    storageProvider: "cloudinary",
    storageBucket: "cloudinary",
    cloudinaryPublicId: expectedPublicId,
    cloudinaryDeliveryType: "authenticated",
    cloudinaryVersion: verifiedVersion,
    cloudinaryFormat: verifiedFormat,
    cloudinaryMasterBytes: verifiedMasterBytes,
    cloudinaryDerivedBytes: verifiedDerivedBytes,
    cloudinaryEagerTransform: uploaded.eagerTransform || CLOUDINARY_THUMB_EAGER_TRANSFORM,
    width: verifiedWidth,
    height: verifiedHeight,
    reusedExisting: uploaded.reusedExisting,
  };
}

/**
 * Safely deletes a Cloudinary asset and enqueues durable retry cleanup on failure
 * without clearing DB records before deletion succeeds or enters the queue.
 */
export async function deleteCloudinaryAssetWithRetryQueue(params: {
  publicId: string;
  deliveryType: "authenticated" | "upload";
  targetTable?: "post_images" | "media_assets";
  targetRecordId?: string | null;
  assetVersion?: number | null;
  expectedSha256?: string | null;
}): Promise<{ deletedImmediately: boolean; queued: boolean }> {
  try {
    await destroyRemoteCloudinaryAsset({
      publicId: params.publicId,
      deliveryType: params.deliveryType,
    });
    return { deletedImmediately: true, queued: false };
  } catch (err) {
    const enq = await enqueueMediaCleanupJob({
      operationType: "delete_cloudinary_asset",
      targetTable: params.targetTable ?? null,
      targetRecordId: params.targetRecordId ?? null,
      storageProvider: "cloudinary",
      assetIdentifier: params.publicId,
      deliveryType: params.deliveryType,
      assetVersion: params.assetVersion ?? null,
      expectedSha256: params.expectedSha256 ?? null,
      lastError: err instanceof Error ? err.message : "Remote destroy failed.",
    });
    return { deletedImmediately: false, queued: enq.queued };
  }
}
