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
