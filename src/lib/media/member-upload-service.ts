import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { redactCloudinarySecrets } from "@/lib/media/cloudinary-client";
import {
  evaluateCloudinaryUploadGuard,
  getVerifiedCloudinaryUsage,
  type UsageDeps,
} from "@/lib/media/cloudinary-usage";
import { enqueueMediaCleanupJob } from "@/lib/media/media-cleanup";
import {
  detectImageMimeFromBytes,
  extractImageDimensions,
  MAX_IMAGE_DIMENSION,
  MEDIA_QUOTAS,
  mediaService,
  PENDING_BUCKET,
  sha256Hex,
  type AllowedMime,
  type StoredPendingPair,
} from "@/lib/media/media-service";
import type { UserRole } from "@/lib/types/database";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const ALLOWED_DECLARED_MIMES = new Set([
  "image/webp",
  "image/jpeg",
  "image/jpg",
  "image/png",
]);

export const MEMBER_UPLOAD_ALLOWED_ROLES: readonly UserRole[] = [
  "member",
  "chapter_coordinator",
  "moderator",
  "super_admin",
];

export const MEMBER_UPLOAD_RATE_LIMIT = {
  maxAttempts: 20,
  windowSeconds: 600,
} as const;

export class MemberUploadHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly textOnlyAllowed?: boolean;

  constructor(
    status: number,
    message: string,
    opts?: { code?: string; textOnlyAllowed?: boolean }
  ) {
    super(message);
    this.name = "MemberUploadHttpError";
    this.status = status;
    this.code = opts?.code;
    this.textOnlyAllowed = opts?.textOnlyAllowed;
  }
}

export function assertCanUploadMemberMedia(params: {
  userId?: string | null;
  role: UserRole;
  accountStatus: string;
}): void {
  if (!params.userId) {
    throw new MemberUploadHttpError(
      401,
      "Authentication required to upload community photographs."
    );
  }
  if (params.accountStatus !== "active") {
    throw new MemberUploadHttpError(
      403,
      "Active member account status is required to upload photographs."
    );
  }
  if (!MEMBER_UPLOAD_ALLOWED_ROLES.includes(params.role)) {
    throw new MemberUploadHttpError(
      403,
      "Only active community members may upload photographs."
    );
  }
}

export interface MemberUploadInput {
  userId: string;
  role: UserRole;
  accountStatus: string;
  profileStorageBytesUsed?: number;
  postId: string;
  displayOrder: number;
  width?: number | null;
  height?: number | null;
  mainBytes: Buffer;
  thumbBytes: Buffer;
  declaredMainMime?: string | null;
  declaredThumbMime?: string | null;
  expectedSha256?: string | null;
  expectedThumbSha256?: string | null;
}

export interface MemberUploadDeps {
  userSupabase: SupabaseClient;
  admin?: SupabaseClient | null;
  usageDeps?: UsageDeps;
  uploadPendingPair?: (params: {
    userId: string;
    postId: string;
    mainBytes: Buffer;
    thumbBytes: Buffer;
    mimeType: AllowedMime;
  }) => Promise<StoredPendingPair>;
  removePendingPaths?: (paths: string[]) => Promise<void>;
  now?: () => Date;
}

export interface MemberUploadResult {
  ok: true;
  path: string;
  thumbnailPath: string;
  fileSizeBytes: number;
  sha256Hash: string;
  mimeType: AllowedMime;
  width: number | null;
  height: number | null;
  usageWarning: string | null;
}

function isMissingSchemaError(err: { code?: string; message?: string }): boolean {
  return (
    err.code === "PGRST202" ||
    err.code === "42883" ||
    err.code === "42P01" ||
    /does not exist|could not find/i.test(err.message ?? "")
  );
}

function validateDeclaredMime(declared: string | null | undefined): boolean {
  if (!declared) return true;
  const normalized = declared.trim().toLowerCase();
  if (!normalized || normalized === "application/octet-stream") return true;
  return ALLOWED_DECLARED_MIMES.has(normalized);
}

function parseOptionalDimension(
  val: number | null | undefined,
  label: string
): number | null {
  if (val === null || val === undefined) return null;
  if (!Number.isInteger(val) || val < 1 || val > MAX_IMAGE_DIMENSION) {
    throw new MemberUploadHttpError(
      400,
      `Image ${label} must be between 1 and ${MAX_IMAGE_DIMENSION} pixels.`
    );
  }
  return val;
}

async function cleanupFailedPendingObjects(params: {
  paths: string[];
  admin: SupabaseClient | null;
  userSupabase: SupabaseClient;
  removePendingPaths?: (paths: string[]) => Promise<void>;
}): Promise<{ immediateDeleted: boolean; queued: boolean }> {
  const uniquePaths = [...new Set(params.paths.filter(Boolean))];
  if (uniquePaths.length === 0) {
    return { immediateDeleted: true, queued: false };
  }

  let removeFailed = false;
  let lastError: string | null = null;

  try {
    if (params.removePendingPaths) {
      await params.removePendingPaths(uniquePaths);
    } else if (params.admin) {
      const { error } = await params.admin.storage
        .from(PENDING_BUCKET)
        .remove(uniquePaths);
      if (error) {
        removeFailed = true;
        lastError = error.message;
      }
    } else {
      const { error } = await params.userSupabase.storage
        .from(PENDING_BUCKET)
        .remove(uniquePaths);
      if (error) {
        removeFailed = true;
        lastError = error.message;
      }
    }
  } catch (err) {
    removeFailed = true;
    lastError = err instanceof Error ? err.message : "Pending cleanup failed.";
  }

  if (!removeFailed) {
    return { immediateDeleted: true, queued: false };
  }

  let allQueued = Boolean(params.admin);
  if (params.admin) {
    for (const objectPath of uniquePaths) {
      try {
        const res = await enqueueMediaCleanupJob(
          {
            operationType: "delete_pending_supabase",
            storageProvider: "supabase",
            deliveryType: "supabase_bucket",
            assetIdentifier: `${PENDING_BUCKET}:${objectPath}`,
            lastError: redactCloudinarySecrets(
              lastError ?? "Immediate pending storage rollback failed."
            ),
          },
          params.admin
        );
        if (!res.queued) {
          allQueued = false;
        }
      } catch {
        allQueued = false;
      }
    }
  }

  return { immediateDeleted: false, queued: allQueued };
}

const extensionByAllowedMime: Record<AllowedMime, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

function isOwnedPendingImagePath(
  objectPath: string,
  userId: string,
  postId: string,
  isThumb: boolean
): boolean {
  const prefix = `${userId}/${postId}/`;
  if (!objectPath.startsWith(prefix)) return false;
  if (objectPath.includes("..") || objectPath.includes("//")) return false;
  const filename = objectPath.slice(prefix.length);
  return isThumb
    ? /^[0-9a-f-]{36}_thumb\.webp$/i.test(filename)
    : /^[0-9a-f-]{36}\.(webp|jpg|png)$/i.test(filename);
}

function normalizeDeclaredImageMime(declared: string | null | undefined): AllowedMime {
  const normalized = (declared ?? "image/webp").trim().toLowerCase();
  if (normalized === "image/jpg" || normalized === "image/jpeg") {
    return "image/jpeg";
  }
  if (normalized === "image/png") {
    return "image/png";
  }
  if (normalized === "image/webp") {
    return "image/webp";
  }
  throw new MemberUploadHttpError(
    400,
    "Only authentic WebP, JPEG, or PNG images are permitted."
  );
}

function validateImageSizesAndOrder(params: {
  postId: string;
  displayOrder: number;
  mainBytesLength: number;
  thumbBytesLength: number;
}): void {
  if (!UUID_PATTERN.test(params.postId)) {
    throw new MemberUploadHttpError(400, "Invalid post identifier.");
  }

  if (
    !Number.isInteger(params.displayOrder) ||
    params.displayOrder < 0 ||
    params.displayOrder >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST
  ) {
    throw new MemberUploadHttpError(
      400,
      `Maximum ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} images per post is permitted.`
    );
  }

  if (
    !Number.isFinite(params.mainBytesLength) ||
    !Number.isFinite(params.thumbBytesLength) ||
    params.mainBytesLength <= 0 ||
    params.thumbBytesLength <= 0
  ) {
    throw new MemberUploadHttpError(
      400,
      "Empty or zero-byte image files are not allowed."
    );
  }

  if (
    params.mainBytesLength > MEDIA_QUOTAS.MAX_FILE_BYTES ||
    params.thumbBytesLength > MEDIA_QUOTAS.MAX_FILE_BYTES
  ) {
    throw new MemberUploadHttpError(
      400,
      "Image exceeds the 5 MB per-file upload limit."
    );
  }

  if (
    params.mainBytesLength + params.thumbBytesLength >
    MEDIA_QUOTAS.MAX_FILE_BYTES
  ) {
    throw new MemberUploadHttpError(
      400,
      "Combined image and thumbnail size exceeds the 5 MB upload limit."
    );
  }
}

async function assertPendingPostQuotaAndDuplicate(params: {
  userId: string;
  postId: string;
  quotaBytes: number;
  profileStorageBytesUsed?: number;
  sha256Hash?: string | null;
  userSupabase: SupabaseClient;
  adminClient: SupabaseClient | null;
}): Promise<void> {
  const quotaReader = params.adminClient ?? params.userSupabase;
  const [{ data: post }, { count: existingImageCount }, { data: freshProfile }] =
    await Promise.all([
      params.userSupabase
        .from("posts")
        .select("id, author_id, status")
        .eq("id", params.postId)
        .single(),
      params.userSupabase
        .from("post_images")
        .select("id", { count: "exact", head: true })
        .eq("post_id", params.postId),
      quotaReader
        .from("profiles")
        .select("storage_bytes_used")
        .eq("id", params.userId)
        .single(),
    ]);

  if (!post || post.author_id !== params.userId || post.status !== "pending") {
    throw new MemberUploadHttpError(
      403,
      "Images may only be attached to your own pending post."
    );
  }

  if ((existingImageCount ?? 0) >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST) {
    throw new MemberUploadHttpError(
      400,
      `A post may contain at most ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} photographs.`
    );
  }

  const currentUsedBytes =
    typeof freshProfile?.storage_bytes_used === "number"
      ? freshProfile.storage_bytes_used
      : params.profileStorageBytesUsed ?? 0;

  if (
    currentUsedBytes + params.quotaBytes >
    MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA
  ) {
    throw new MemberUploadHttpError(
      429,
      "Your member photo storage quota (50 MB) has been reached. Remove older posts or contact a moderator."
    );
  }

  if (params.sha256Hash) {
    const { data: duplicate } = await params.userSupabase
      .from("post_images")
      .select("id")
      .eq("post_id", params.postId)
      .eq("sha256_hash", params.sha256Hash)
      .limit(1);

    if (duplicate && duplicate.length > 0) {
      throw new MemberUploadHttpError(
        409,
        "This photograph is already attached to this post (duplicate prevented)."
      );
    }
  }
}

export interface SignedPendingUploadPrepResult {
  storagePath: string;
  thumbnailPath: string;
  mainSignedUrl: string;
  mainToken: string;
  thumbSignedUrl: string;
  thumbToken: string;
  usageWarning: string | null;
}

/**
 * Validates member upload rate limits, Cloudinary usage policy, post ownership,
 * and quota, then generates signed direct-to-Supabase Storage URLs for the
 * main and thumbnail files so binaries bypass the Vercel serverless payload cap.
 */
export async function prepareSignedPendingPostImageUpload(
  input: {
    userId: string;
    role: UserRole;
    accountStatus: string;
    profileStorageBytesUsed?: number;
    postId: string;
    displayOrder: number;
    mainSizeBytes: number;
    thumbSizeBytes: number;
    declaredMainMime?: string | null;
    declaredThumbMime?: string | null;
    sha256: string;
    thumbSha256: string;
  },
  deps: MemberUploadDeps
): Promise<SignedPendingUploadPrepResult> {
  assertCanUploadMemberMedia({
    userId: input.userId,
    role: input.role,
    accountStatus: input.accountStatus,
  });

  validateImageSizesAndOrder({
    postId: input.postId,
    displayOrder: input.displayOrder,
    mainBytesLength: input.mainSizeBytes,
    thumbBytesLength: input.thumbSizeBytes,
  });

  if (
    !validateDeclaredMime(input.declaredMainMime) ||
    !validateDeclaredMime(input.declaredThumbMime)
  ) {
    throw new MemberUploadHttpError(
      400,
      "Only authentic WebP, JPEG, or PNG images are permitted."
    );
  }

  const trimmedMainSha = input.sha256.trim().toLowerCase();
  const trimmedThumbSha = input.thumbSha256.trim().toLowerCase();
  if (
    !SHA256_HEX_PATTERN.test(trimmedMainSha) ||
    !SHA256_HEX_PATTERN.test(trimmedThumbSha)
  ) {
    throw new MemberUploadHttpError(400, "Valid SHA-256 checksums are required.");
  }

  const normalizedMime = normalizeDeclaredImageMime(input.declaredMainMime);
  const ext = extensionByAllowedMime[normalizedMime];

  const adminClient =
    deps.admin !== undefined
      ? deps.admin
      : hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : null;

  if (adminClient) {
    const { data: rlRows, error: rlErr } = await adminClient.rpc(
      "consume_media_rate_limit",
      {
        p_user_id: input.userId,
        p_action: "member_upload",
        p_max_attempts: MEMBER_UPLOAD_RATE_LIMIT.maxAttempts,
        p_window_seconds: MEMBER_UPLOAD_RATE_LIMIT.windowSeconds,
      }
    );
    if (rlErr) {
      if (!isMissingSchemaError(rlErr)) {
        throw new MemberUploadHttpError(
          500,
          redactCloudinarySecrets(`Failed checking upload rate limit: ${rlErr.message}`)
        );
      }
    } else {
      const rl = Array.isArray(rlRows) ? rlRows[0] : rlRows;
      if (rl && rl.allowed === false) {
        throw new MemberUploadHttpError(
          429,
          "You have reached the temporary photograph upload rate limit. Please try again shortly."
        );
      }
    }
  }

  const now = (deps.now ?? (() => new Date()))();
  const usageResult = await getVerifiedCloudinaryUsage(
    { forceRefresh: false },
    deps.usageDeps ?? (adminClient ? { admin: adminClient, now: () => now } : undefined)
  );
  const usageGuard = evaluateCloudinaryUploadGuard({
    usageResult,
    operation: "member_pending_upload",
    actorRole: input.role,
    now,
  });

  if (!usageGuard.allowed) {
    throw new MemberUploadHttpError(
      503,
      `${
        usageGuard.blockedReason ??
        "Cloudinary media telemetry is unavailable or usage threshold reached."
      } You can still submit a text-only post for moderation.`,
      {
        code: usageGuard.telemetryStale
          ? "CLOUDINARY_TELEMETRY_UNAVAILABLE"
          : "CLOUDINARY_USAGE_LIMIT_REACHED",
        textOnlyAllowed: true,
      }
    );
  }

  await assertPendingPostQuotaAndDuplicate({
    userId: input.userId,
    postId: input.postId,
    quotaBytes: input.mainSizeBytes,
    profileStorageBytesUsed: input.profileStorageBytesUsed,
    sha256Hash: trimmedMainSha,
    userSupabase: deps.userSupabase,
    adminClient,
  });

  const assetId = crypto.randomUUID();
  const storagePath = `${input.userId}/${input.postId}/${assetId}.${ext}`;
  const thumbnailPath = `${input.userId}/${input.postId}/${assetId}_thumb.webp`;

  const [mainSigned, thumbSigned] = await Promise.all([
    deps.userSupabase.storage.from(PENDING_BUCKET).createSignedUploadUrl(storagePath),
    deps.userSupabase.storage.from(PENDING_BUCKET).createSignedUploadUrl(thumbnailPath),
  ]);

  if (mainSigned.error || !mainSigned.data?.signedUrl || !mainSigned.data?.token) {
    throw new MemberUploadHttpError(
      400,
      mainSigned.error?.message
        ? `Unable to prepare upload: ${mainSigned.error.message}`
        : "Unable to prepare photograph upload."
    );
  }
  if (thumbSigned.error || !thumbSigned.data?.signedUrl || !thumbSigned.data?.token) {
    throw new MemberUploadHttpError(
      400,
      thumbSigned.error?.message
        ? `Unable to prepare thumbnail upload: ${thumbSigned.error.message}`
        : "Unable to prepare thumbnail upload."
    );
  }

  return {
    storagePath,
    thumbnailPath,
    mainSignedUrl: mainSigned.data.signedUrl,
    mainToken: mainSigned.data.token,
    thumbSignedUrl: thumbSigned.data.signedUrl,
    thumbToken: thumbSigned.data.token,
    usageWarning: usageGuard.warningMessage,
  };
}

/**
 * Verifies a direct-to-Supabase pending image upload (ownership, size, magic
 * bytes, dimensions, SHA-256 integrity, and member quota) and records the
 * `post_images` row atomically, cleaning up failed storage objects on error.
 */
export async function confirmSignedPendingPostImageUpload(
  input: {
    userId: string;
    role: UserRole;
    accountStatus: string;
    profileStorageBytesUsed?: number;
    postId: string;
    displayOrder: number;
    width?: number | null;
    height?: number | null;
    storagePath: string;
    thumbnailPath: string;
    sha256: string;
    thumbSha256: string;
  },
  deps: MemberUploadDeps & {
    downloadPendingPair?: (
      storagePath: string,
      thumbnailPath: string
    ) => Promise<{ mainBytes: Buffer; thumbBytes: Buffer }>;
  }
): Promise<MemberUploadResult> {
  assertCanUploadMemberMedia({
    userId: input.userId,
    role: input.role,
    accountStatus: input.accountStatus,
  });

  if (!UUID_PATTERN.test(input.postId)) {
    throw new MemberUploadHttpError(400, "Invalid post identifier.");
  }

  if (
    !Number.isInteger(input.displayOrder) ||
    input.displayOrder < 0 ||
    input.displayOrder >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST
  ) {
    throw new MemberUploadHttpError(
      400,
      `Maximum ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} images per post is permitted.`
    );
  }

  if (
    !isOwnedPendingImagePath(input.storagePath, input.userId, input.postId, false) ||
    !isOwnedPendingImagePath(input.thumbnailPath, input.userId, input.postId, true)
  ) {
    throw new MemberUploadHttpError(400, "Invalid pending image storage path.");
  }

  const trimmedMainSha = input.sha256.trim().toLowerCase();
  const trimmedThumbSha = input.thumbSha256.trim().toLowerCase();
  if (
    !SHA256_HEX_PATTERN.test(trimmedMainSha) ||
    !SHA256_HEX_PATTERN.test(trimmedThumbSha)
  ) {
    throw new MemberUploadHttpError(400, "Valid SHA-256 checksums are required.");
  }

  const adminClient =
    deps.admin !== undefined
      ? deps.admin
      : hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : null;

  let postUploadCleaned = false;
  const runRollbackCleanup = async () => {
    if (postUploadCleaned) return;
    postUploadCleaned = true;
    await cleanupFailedPendingObjects({
      paths: [input.storagePath, input.thumbnailPath],
      admin: adminClient,
      userSupabase: deps.userSupabase,
      removePendingPaths: deps.removePendingPaths,
    });
  };

  try {
    const reader = adminClient ?? deps.userSupabase;
    const { mainBytes, thumbBytes } = deps.downloadPendingPair
      ? await deps.downloadPendingPair(input.storagePath, input.thumbnailPath)
      : await (async () => {
          const [mainRes, thumbRes] = await Promise.all([
            reader.storage.from(PENDING_BUCKET).download(input.storagePath),
            reader.storage.from(PENDING_BUCKET).download(input.thumbnailPath),
          ]);
          if (mainRes.error || !mainRes.data || thumbRes.error || !thumbRes.data) {
            throw new MemberUploadHttpError(
              400,
              "Uploaded photograph could not be found in pending storage."
            );
          }
          const [mainArr, thumbArr] = await Promise.all([
            mainRes.data.arrayBuffer(),
            thumbRes.data.arrayBuffer(),
          ]);
          return {
            mainBytes: Buffer.from(mainArr),
            thumbBytes: Buffer.from(thumbArr),
          };
        })();

    validateImageSizesAndOrder({
      postId: input.postId,
      displayOrder: input.displayOrder,
      mainBytesLength: mainBytes.length,
      thumbBytesLength: thumbBytes.length,
    });

    const detectedMainMime = detectImageMimeFromBytes(mainBytes);
    const detectedThumbMime = detectImageMimeFromBytes(thumbBytes);
    if (!detectedMainMime || !detectedThumbMime) {
      throw new MemberUploadHttpError(
        400,
        "File content validation failed. Only authentic WebP, JPEG, or PNG images are allowed."
      );
    }

    const clientWidth = parseOptionalDimension(input.width, "width");
    const clientHeight = parseOptionalDimension(input.height, "height");
    const parsedMainDims = extractImageDimensions(mainBytes, detectedMainMime);
    if (
      parsedMainDims &&
      (parsedMainDims.width < 1 ||
        parsedMainDims.height < 1 ||
        parsedMainDims.width > MAX_IMAGE_DIMENSION ||
        parsedMainDims.height > MAX_IMAGE_DIMENSION)
    ) {
      throw new MemberUploadHttpError(
        400,
        `Image dimensions must be between 1 and ${MAX_IMAGE_DIMENSION} pixels.`
      );
    }

    const computedMainSha = sha256Hex(mainBytes);
    const computedThumbSha = sha256Hex(thumbBytes);
    if (computedMainSha !== trimmedMainSha || computedThumbSha !== trimmedThumbSha) {
      throw new MemberUploadHttpError(
        400,
        "Uploaded photograph failed SHA-256 integrity verification."
      );
    }

    const quotaBytes = mainBytes.length;
    await assertPendingPostQuotaAndDuplicate({
      userId: input.userId,
      postId: input.postId,
      quotaBytes,
      profileStorageBytesUsed: input.profileStorageBytesUsed,
      sha256Hash: computedMainSha,
      userSupabase: deps.userSupabase,
      adminClient,
    });

    const verifiedWidth = parsedMainDims?.width ?? clientWidth;
    const verifiedHeight = parsedMainDims?.height ?? clientHeight;
    const dbWriter = adminClient ?? deps.userSupabase;

    const { error: insertErr } = await dbWriter.from("post_images").insert({
      post_id: input.postId,
      uploader_id: input.userId,
      storage_bucket: PENDING_BUCKET,
      storage_path: input.storagePath,
      thumbnail_path: input.thumbnailPath,
      mime_type: detectedMainMime,
      file_size_bytes: quotaBytes,
      width: verifiedWidth,
      height: verifiedHeight,
      sha256_hash: computedMainSha,
      display_order: input.displayOrder,
    });

    if (insertErr) {
      const rawMsg = redactCloudinarySecrets(insertErr.message ?? "unknown");
      if (/50 mb|quota/i.test(rawMsg)) {
        throw new MemberUploadHttpError(
          429,
          "Your member photo storage quota (50 MB) has been reached. Remove older posts or contact a moderator."
        );
      }
      if (/at most 2/i.test(rawMsg)) {
        throw new MemberUploadHttpError(
          400,
          `A post may contain at most ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} photographs.`
        );
      }
      throw new MemberUploadHttpError(
        400,
        `Failed to record uploaded image: ${rawMsg}`
      );
    }

    return {
      ok: true,
      path: input.storagePath,
      thumbnailPath: input.thumbnailPath,
      fileSizeBytes: quotaBytes,
      sha256Hash: computedMainSha,
      mimeType: detectedMainMime,
      width: verifiedWidth,
      height: verifiedHeight,
      usageWarning: null,
    };
  } catch (err) {
    await runRollbackCleanup();
    if (err instanceof MemberUploadHttpError) {
      throw err;
    }
    const rawMsg = redactCloudinarySecrets(
      err instanceof Error ? err.message : "Unexpected failure confirming upload."
    );
    throw new MemberUploadHttpError(500, `Upload could not be completed: ${rawMsg}`);
  }
}

export async function uploadMemberPendingImage(
  input: MemberUploadInput,
  deps: MemberUploadDeps
): Promise<MemberUploadResult> {
  assertCanUploadMemberMedia({
    userId: input.userId,
    role: input.role,
    accountStatus: input.accountStatus,
  });

  if (!UUID_PATTERN.test(input.postId)) {
    throw new MemberUploadHttpError(400, "Invalid post identifier.");
  }

  if (
    !Number.isInteger(input.displayOrder) ||
    input.displayOrder < 0 ||
    input.displayOrder >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST
  ) {
    throw new MemberUploadHttpError(
      400,
      `Maximum ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} images per post is permitted.`
    );
  }

  if (input.mainBytes.length <= 0 || input.thumbBytes.length <= 0) {
    throw new MemberUploadHttpError(
      400,
      "Empty or zero-byte image files are not allowed."
    );
  }

  if (
    input.mainBytes.length > MEDIA_QUOTAS.MAX_FILE_BYTES ||
    input.thumbBytes.length > MEDIA_QUOTAS.MAX_FILE_BYTES
  ) {
    throw new MemberUploadHttpError(
      400,
      "Image exceeds the 5 MB per-file upload limit."
    );
  }

  // Technical transport limit: combined upload pair must not exceed 5 MB.
  // Member 50 MB quota below counts ONLY original image bytes (`quotaBytes`), never thumbnails.
  const combinedPairBytes = input.mainBytes.length + input.thumbBytes.length;
  const quotaBytes = input.mainBytes.length;
  if (combinedPairBytes > MEDIA_QUOTAS.MAX_FILE_BYTES) {
    throw new MemberUploadHttpError(
      400,
      "Combined image and thumbnail size exceeds the 5 MB upload limit."
    );
  }

  if (
    !validateDeclaredMime(input.declaredMainMime) ||
    !validateDeclaredMime(input.declaredThumbMime)
  ) {
    throw new MemberUploadHttpError(
      400,
      "Only authentic WebP, JPEG, or PNG images are permitted."
    );
  }

  // Validate actual file signatures (magic bytes) rather than file extensions or MIME headers
  const detectedMainMime = detectImageMimeFromBytes(input.mainBytes);
  const detectedThumbMime = detectImageMimeFromBytes(input.thumbBytes);
  if (!detectedMainMime || !detectedThumbMime) {
    throw new MemberUploadHttpError(
      400,
      "File content validation failed. Only authentic WebP, JPEG, or PNG images are allowed."
    );
  }

  const clientWidth = parseOptionalDimension(input.width, "width");
  const clientHeight = parseOptionalDimension(input.height, "height");

  const parsedMainDims = extractImageDimensions(input.mainBytes, detectedMainMime);
  if (parsedMainDims) {
    if (
      parsedMainDims.width < 1 ||
      parsedMainDims.height < 1 ||
      parsedMainDims.width > MAX_IMAGE_DIMENSION ||
      parsedMainDims.height > MAX_IMAGE_DIMENSION
    ) {
      throw new MemberUploadHttpError(
        400,
        `Image dimensions must be between 1 and ${MAX_IMAGE_DIMENSION} pixels.`
      );
    }
  }

  const parsedThumbDims = extractImageDimensions(
    input.thumbBytes,
    detectedThumbMime
  );
  if (parsedThumbDims) {
    if (
      parsedThumbDims.width < 1 ||
      parsedThumbDims.height < 1 ||
      parsedThumbDims.width > MAX_IMAGE_DIMENSION ||
      parsedThumbDims.height > MAX_IMAGE_DIMENSION
    ) {
      throw new MemberUploadHttpError(
        400,
        `Thumbnail dimensions must be between 1 and ${MAX_IMAGE_DIMENSION} pixels.`
      );
    }
  }

  const verifiedWidth = parsedMainDims?.width ?? clientWidth;
  const verifiedHeight = parsedMainDims?.height ?? clientHeight;

  // Compute and verify SHA-256 digests
  const computedMainSha = sha256Hex(input.mainBytes);
  const computedThumbSha = sha256Hex(input.thumbBytes);

  if (input.expectedSha256 !== undefined && input.expectedSha256 !== null && input.expectedSha256 !== "") {
    const trimmedSha = input.expectedSha256.trim().toLowerCase();
    if (!SHA256_HEX_PATTERN.test(trimmedSha) || trimmedSha !== computedMainSha) {
      throw new MemberUploadHttpError(
        400,
        "Uploaded photograph failed SHA-256 integrity verification."
      );
    }
  }

  if (
    input.expectedThumbSha256 !== undefined &&
    input.expectedThumbSha256 !== null &&
    input.expectedThumbSha256 !== ""
  ) {
    const trimmedThumbSha = input.expectedThumbSha256.trim().toLowerCase();
    if (
      !SHA256_HEX_PATTERN.test(trimmedThumbSha) ||
      trimmedThumbSha !== computedThumbSha
    ) {
      throw new MemberUploadHttpError(
        400,
        "Uploaded thumbnail failed SHA-256 integrity verification."
      );
    }
  }

  const adminClient =
    deps.admin !== undefined
      ? deps.admin
      : hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : null;

  // Enforce DB-backed upload rate limit when schema & service role are active
  if (adminClient) {
    const { data: rlRows, error: rlErr } = await adminClient.rpc(
      "consume_media_rate_limit",
      {
        p_user_id: input.userId,
        p_action: "member_upload",
        p_max_attempts: MEMBER_UPLOAD_RATE_LIMIT.maxAttempts,
        p_window_seconds: MEMBER_UPLOAD_RATE_LIMIT.windowSeconds,
      }
    );
    if (rlErr) {
      if (!isMissingSchemaError(rlErr)) {
        throw new MemberUploadHttpError(
          500,
          redactCloudinarySecrets(`Failed checking upload rate limit: ${rlErr.message}`)
        );
      }
    } else {
      const rl = Array.isArray(rlRows) ? rlRows[0] : rlRows;
      if (rl && rl.allowed === false) {
        throw new MemberUploadHttpError(
          429,
          "You have reached the temporary photograph upload rate limit. Please try again shortly."
        );
      }
    }
  }

  // Enforce Cloudinary usage telemetry fail-closed BEFORE storing pending bytes.
  // Super-admin override never applies to member pending uploads, and text-only posts remain open.
  const now = (deps.now ?? (() => new Date()))();
  const usageResult = await getVerifiedCloudinaryUsage(
    { forceRefresh: false },
    deps.usageDeps ?? (adminClient ? { admin: adminClient, now: () => now } : undefined)
  );
  const usageGuard = evaluateCloudinaryUploadGuard({
    usageResult,
    operation: "member_pending_upload",
    actorRole: input.role,
    now,
  });

  if (!usageGuard.allowed) {
    throw new MemberUploadHttpError(
      503,
      `${
        usageGuard.blockedReason ??
        "Cloudinary media telemetry is unavailable or usage threshold reached."
      } You can still submit a text-only post for moderation.`,
      {
        code: usageGuard.telemetryStale
          ? "CLOUDINARY_TELEMETRY_UNAVAILABLE"
          : "CLOUDINARY_USAGE_LIMIT_REACHED",
        textOnlyAllowed: true,
      }
    );
  }

  // Verify ownership of the pending post and enforce max images + duplicate check
  const [{ data: post }, { count: existingImageCount }] = await Promise.all([
    deps.userSupabase
      .from("posts")
      .select("id, author_id, status")
      .eq("id", input.postId)
      .single(),
    deps.userSupabase
      .from("post_images")
      .select("id", { count: "exact", head: true })
      .eq("post_id", input.postId),
  ]);

  if (!post || post.author_id !== input.userId || post.status !== "pending") {
    throw new MemberUploadHttpError(
      403,
      "Images may only be attached to your own pending post."
    );
  }

  if ((existingImageCount ?? 0) >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST) {
    throw new MemberUploadHttpError(
      400,
      `A post may contain at most ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} photographs.`
    );
  }

  // Enforce 50 MB individual member quota equally across ALL roles (including staff),
  // deducting only original uploaded image bytes (`quotaBytes`), never thumbnail bytes.
  const quotaReader = adminClient ?? deps.userSupabase;
  const { data: freshProfile } = await quotaReader
    .from("profiles")
    .select("storage_bytes_used")
    .eq("id", input.userId)
    .single();

  const currentUsedBytes =
    typeof freshProfile?.storage_bytes_used === "number"
      ? freshProfile.storage_bytes_used
      : input.profileStorageBytesUsed ?? 0;

  if (
    currentUsedBytes + quotaBytes >
    MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA
  ) {
    throw new MemberUploadHttpError(
      429,
      "Your member photo storage quota (50 MB) has been reached. Remove older posts or contact a moderator."
    );
  }

  // Prevent duplicate photograph within the same post
  const { data: duplicate } = await deps.userSupabase
    .from("post_images")
    .select("id")
    .eq("post_id", input.postId)
    .eq("sha256_hash", computedMainSha)
    .limit(1);

  if (duplicate && duplicate.length > 0) {
    throw new MemberUploadHttpError(
      409,
      "This photograph is already attached to this post (duplicate prevented)."
    );
  }

  // Store pending files strictly in private Supabase pending storage (never public Cloudinary)
  const uploadPendingFn =
    deps.uploadPendingPair ??
    ((args: {
      userId: string;
      postId: string;
      mainBytes: Buffer;
      thumbBytes: Buffer;
      mimeType: AllowedMime;
    }) =>
      mediaService.uploadPendingPair({
        ...args,
        supabase: deps.userSupabase,
      }));

  const stored = await uploadPendingFn({
    userId: input.userId,
    postId: input.postId,
    mainBytes: input.mainBytes,
    thumbBytes: input.thumbBytes,
    mimeType: detectedMainMime,
  });

  let postUploadCleaned = false;
  const runRollbackCleanup = async () => {
    if (postUploadCleaned) return;
    postUploadCleaned = true;
    await cleanupFailedPendingObjects({
      paths: [stored.storagePath, stored.thumbnailPath],
      admin: adminClient,
      userSupabase: deps.userSupabase,
      removePendingPaths: deps.removePendingPaths,
    });
  };

  try {
    if (stored.storageBucket !== PENDING_BUCKET) {
      throw new MemberUploadHttpError(
        500,
        "Member pending photographs must be stored in private pending storage."
      );
    }

    if (stored.sha256Hash !== computedMainSha) {
      throw new MemberUploadHttpError(
        500,
        "Stored photograph checksum did not match uploaded content."
      );
    }

    const dbWriter = adminClient ?? deps.userSupabase;

    const { error: insertErr } = await dbWriter.from("post_images").insert({
      post_id: input.postId,
      uploader_id: input.userId,
      storage_bucket: stored.storageBucket,
      storage_path: stored.storagePath,
      thumbnail_path: stored.thumbnailPath,
      mime_type: stored.mimeType,
      file_size_bytes: quotaBytes,
      width: verifiedWidth,
      height: verifiedHeight,
      sha256_hash: stored.sha256Hash,
      display_order: input.displayOrder,
    });

    if (insertErr) {
      await runRollbackCleanup();

      const rawMsg = redactCloudinarySecrets(insertErr.message ?? "unknown");
      if (/50 mb|quota/i.test(rawMsg)) {
        throw new MemberUploadHttpError(
          429,
          "Your member photo storage quota (50 MB) has been reached. Remove older posts or contact a moderator."
        );
      }
      if (/at most 2/i.test(rawMsg)) {
        throw new MemberUploadHttpError(
          400,
          `A post may contain at most ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} photographs.`
        );
      }

      throw new MemberUploadHttpError(
        400,
        `Failed to record uploaded image: ${rawMsg}`
      );
    }
  } catch (err) {
    await runRollbackCleanup();
    if (err instanceof MemberUploadHttpError) {
      throw err;
    }
    const rawMsg = redactCloudinarySecrets(
      err instanceof Error ? err.message : "Unexpected failure recording image."
    );
    throw new MemberUploadHttpError(500, `Upload could not be completed: ${rawMsg}`);
  }

  return {
    ok: true,
    path: stored.storagePath,
    thumbnailPath: stored.thumbnailPath,
    fileSizeBytes: quotaBytes,
    sha256Hash: stored.sha256Hash,
    mimeType: stored.mimeType,
    width: verifiedWidth,
    height: verifiedHeight,
    usageWarning: usageGuard.warningMessage,
  };
}
