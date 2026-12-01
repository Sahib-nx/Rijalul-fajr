import "server-only";
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  CLOUDINARY_EVENTS_FOLDER,
  fetchAdminResource,
  isCloudinaryConfigured,
  redactCloudinarySecrets,
  signCuratedEventCoverUpload,
  verifyCloudinaryUploadSignature,
  type SignedUploadPayload,
} from "@/lib/media/cloudinary-client";
import { enqueueMediaCleanupJob } from "@/lib/media/media-cleanup";
import {
  evaluateCloudinaryUploadGuard,
  getVerifiedCloudinaryUsage,
  MIN_OVERRIDE_REASON_LENGTH,
  type UsageDeps,
} from "@/lib/media/cloudinary-usage";
import type {
  MediaAsset,
  MediaUploadIntent,
  UserRole,
} from "@/lib/types/database";

export const INTENT_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_CURATED_EVENT_COVER_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_CURATED_IMAGE_FORMATS = new Set([
  "webp",
  "jpeg",
  "jpg",
  "png",
]);
export const SIGN_UPLOAD_RATE_LIMIT = { maxAttempts: 20, windowSeconds: 300 };
export const CONFIRM_UPLOAD_RATE_LIMIT = { maxAttempts: 30, windowSeconds: 300 };

export class MediaServiceHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "MediaServiceHttpError";
    this.status = status;
  }
}

export const CURATED_UPLOAD_ALLOWED_ROLES: readonly UserRole[] = [
  "chapter_coordinator",
  "moderator",
  "super_admin",
];

export function isStaffRole(role: UserRole): boolean {
  return CURATED_UPLOAD_ALLOWED_ROLES.includes(role);
}

export function assertCanManageCuratedMedia(params: {
  userId?: string | null;
  role: UserRole;
  accountStatus: string;
}): void {
  if (!params.userId) {
    throw new MediaServiceHttpError(401, "Authentication required.");
  }
  if (params.accountStatus !== "active") {
    throw new MediaServiceHttpError(
      403,
      "Active account status required for curated media operations."
    );
  }
  if (!CURATED_UPLOAD_ALLOWED_ROLES.includes(params.role)) {
    throw new MediaServiceHttpError(
      403,
      "Authorized Masjid coordinator, moderator, or super_admin access required."
    );
  }
}

export interface CuratedMediaDeps {
  admin?: SupabaseClient;
  usageDeps?: UsageDeps;
  signUpload?: typeof signCuratedEventCoverUpload;
  verifySignature?: typeof verifyCloudinaryUploadSignature;
  fetchResource?: typeof fetchAdminResource;
  isConfigured?: () => boolean;
  now?: () => Date;
  randomUuid?: () => string;
}

export interface CreateUploadIntentResult {
  intentId: string;
  expiresAt: string;
  expectedPublicId: string;
  signedUpload: SignedUploadPayload;
  usageWarning: string | null;
  usedOverride: boolean;
}

export async function createCuratedUploadIntent(
  params: {
    userId: string;
    role: UserRole;
    accountStatus: string;
    purpose: "event_cover";
    overrideUsageGuard?: boolean;
    overrideReason?: string;
  },
  deps?: CuratedMediaDeps
): Promise<CreateUploadIntentResult> {
  assertCanManageCuratedMedia(params);

  const configured = deps?.isConfigured
    ? deps.isConfigured()
    : isCloudinaryConfigured();
  if (!configured) {
    throw new MediaServiceHttpError(
      503,
      "Cloudinary media storage is not configured on the server."
    );
  }
  if (!deps?.admin && !hasSupabaseServiceRole()) {
    throw new MediaServiceHttpError(
      503,
      "SUPABASE_SERVICE_ROLE_KEY is required for signed media intents."
    );
  }

  if (params.overrideUsageGuard) {
    if (params.role !== "super_admin") {
      throw new MediaServiceHttpError(
        403,
        "Only a super_admin may override Cloudinary usage protections."
      );
    }
    if (
      !params.overrideReason ||
      params.overrideReason.trim().length < MIN_OVERRIDE_REASON_LENGTH
    ) {
      throw new MediaServiceHttpError(
        400,
        `Override reason must be at least ${MIN_OVERRIDE_REASON_LENGTH} characters.`
      );
    }
  }

  const admin = deps?.admin ?? createSupabaseAdminClient();
  const now = (deps?.now ?? (() => new Date()))();
  const uuidFn = deps?.randomUuid ?? (() => crypto.randomUUID());

  // 1. Database-backed rate limiting
  const { data: rlRows, error: rlErr } = await admin.rpc(
    "consume_media_rate_limit",
    {
      p_user_id: params.userId,
      p_action: "admin_sign_upload",
      p_max_attempts: SIGN_UPLOAD_RATE_LIMIT.maxAttempts,
      p_window_seconds: SIGN_UPLOAD_RATE_LIMIT.windowSeconds,
    }
  );
  if (rlErr) {
    throw new MediaServiceHttpError(
      500,
      `Failed checking upload rate limit: ${rlErr.message}`
    );
  }
  const rl = Array.isArray(rlRows) ? rlRows[0] : rlRows;
  if (rl && rl.allowed === false) {
    throw new MediaServiceHttpError(
      429,
      `Upload signing rate limit exceeded. Try again after ${rl.reset_at ?? "later"}.`
    );
  }

  // 2. Fresh Cloudinary usage guard + fail-closed check
  const usageResult = await getVerifiedCloudinaryUsage(
    { forceRefresh: false },
    deps?.usageDeps ?? { admin }
  );
  const guard = evaluateCloudinaryUploadGuard({
    usageResult,
    operation: "curated_event_cover",
    actorRole: params.role,
    overrideUsageGuard: params.overrideUsageGuard,
    overrideReason: params.overrideReason,
    now,
  });

  if (!guard.allowed) {
    throw new MediaServiceHttpError(
      503,
      guard.blockedReason ??
        "Curated Cloudinary uploads are temporarily blocked by usage safety policy."
    );
  }

  // 3. Persist durable upload intent BEFORE generating signed parameters
  const intentId = uuidFn();
  const expectedPublicId = `${CLOUDINARY_EVENTS_FOLDER}/${uuidFn()}`;
  const expiresAtIso = new Date(now.getTime() + INTENT_TTL_MS).toISOString();

  const { data: insertedIntent, error: intentErr } = await admin
    .from("media_upload_intents")
    .insert({
      id: intentId,
      uploader_id: params.userId,
      purpose: params.purpose,
      expected_public_id: expectedPublicId,
      expected_folder: CLOUDINARY_EVENTS_FOLDER,
      status: "pending",
      expires_at: expiresAtIso,
    })
    .select("*")
    .single();

  if (intentErr || !insertedIntent) {
    throw new MediaServiceHttpError(
      500,
      `Failed recording durable upload intent: ${intentErr?.message ?? "unknown"}`
    );
  }

  // 4. Write audit log whenever super_admin explicitly overrides the usage guard
  if (guard.usedOverride) {
    const { error: logErr } = await admin.from("moderation_logs").insert({
      actor_id: params.userId,
      action: "curated_upload_usage_override",
      target_table: "media_upload_intents",
      target_id: intentId,
      reason: params.overrideReason!.trim(),
      metadata: {
        purpose: params.purpose,
        expected_public_id: expectedPublicId,
        snapshot_id: guard.snapshotId,
        credits_used_percent: guard.creditsUsedPercent,
        fetched_at: guard.fetchedAt,
        provider_last_updated: guard.providerLastUpdated,
        telemetry_stale: guard.telemetryStale,
      },
    });
    if (logErr) {
      await admin
        .from("media_upload_intents")
        .update({ status: "expired" })
        .eq("id", intentId);
      throw new MediaServiceHttpError(
        500,
        `Failed recording override audit log: ${logErr.message}`
      );
    }
  }

  const signUpload = deps?.signUpload ?? signCuratedEventCoverUpload;
  const signedUpload = signUpload({
    intentId,
    uploaderId: params.userId,
    expectedPublicId,
    expectedFolder: CLOUDINARY_EVENTS_FOLDER,
    timestamp: Math.floor(now.getTime() / 1000),
  });

  return {
    intentId,
    expiresAt: expiresAtIso,
    expectedPublicId,
    signedUpload,
    usageWarning: guard.warningMessage,
    usedOverride: guard.usedOverride,
  };
}

export interface ConfirmUploadIntentResult {
  asset: MediaAsset;
  intent: MediaUploadIntent;
  alreadyConfirmed: boolean;
}

export async function confirmCuratedUploadIntent(
  params: {
    userId: string;
    role: UserRole;
    accountStatus: string;
    intentId: string;
    version?: number;
    signature?: string;
  },
  deps?: CuratedMediaDeps
): Promise<ConfirmUploadIntentResult> {
  assertCanManageCuratedMedia(params);

  const configured = deps?.isConfigured
    ? deps.isConfigured()
    : isCloudinaryConfigured();
  if (!configured) {
    throw new MediaServiceHttpError(
      503,
      "Cloudinary media storage is not configured on the server."
    );
  }
  if (!deps?.admin && !hasSupabaseServiceRole()) {
    throw new MediaServiceHttpError(
      503,
      "SUPABASE_SERVICE_ROLE_KEY is required for media confirmation."
    );
  }

  const admin = deps?.admin ?? createSupabaseAdminClient();
  const now = (deps?.now ?? (() => new Date()))();
  const verifySignature = deps?.verifySignature ?? verifyCloudinaryUploadSignature;
  const fetchResource = deps?.fetchResource ?? fetchAdminResource;

  // 1. DB rate limiting
  const { data: rlRows, error: rlErr } = await admin.rpc(
    "consume_media_rate_limit",
    {
      p_user_id: params.userId,
      p_action: "admin_confirm_upload",
      p_max_attempts: CONFIRM_UPLOAD_RATE_LIMIT.maxAttempts,
      p_window_seconds: CONFIRM_UPLOAD_RATE_LIMIT.windowSeconds,
    }
  );
  if (rlErr) {
    throw new MediaServiceHttpError(
      500,
      `Failed checking confirmation rate limit: ${rlErr.message}`
    );
  }
  const rl = Array.isArray(rlRows) ? rlRows[0] : rlRows;
  if (rl && rl.allowed === false) {
    throw new MediaServiceHttpError(
      429,
      "Upload confirmation rate limit exceeded. Please try again shortly."
    );
  }

  // 2. Load intent row and enforce strict uploader ownership
  const { data: intentRow, error: intentErr } = await admin
    .from("media_upload_intents")
    .select("*")
    .eq("id", params.intentId)
    .maybeSingle();

  if (intentErr) {
    throw new MediaServiceHttpError(
      500,
      `Failed loading upload intent: ${intentErr.message}`
    );
  }
  if (!intentRow) {
    throw new MediaServiceHttpError(404, "Upload intent not found.");
  }

  const intent = intentRow as MediaUploadIntent;
  if (intent.uploader_id !== params.userId) {
    throw new MediaServiceHttpError(
      403,
      "You are not authorized to confirm another user's upload intent."
    );
  }

  // 3. Idempotent return if already confirmed by this owner, validating existing asset still matches original intent
  if (intent.status === "confirmed") {
    if (intent.confirmed_asset_id) {
      const { data: existingAsset } = await admin
        .from("media_assets")
        .select("*")
        .eq("id", intent.confirmed_asset_id)
        .maybeSingle();
      if (existingAsset) {
        const asset = existingAsset as MediaAsset;
        const matchesIntent =
          asset.cloudinary_public_id === intent.expected_public_id &&
          asset.uploader_id === intent.uploader_id &&
          asset.purpose === intent.purpose &&
          asset.cloudinary_delivery_type === "upload" &&
          (params.version === undefined ||
            Number(asset.cloudinary_version) === Number(params.version));
        if (!matchesIntent) {
          throw new MediaServiceHttpError(
            409,
            "Confirmed media asset metadata no longer matches original upload intent."
          );
        }
        return {
          asset,
          intent,
          alreadyConfirmed: true,
        };
      }
    }
    throw new MediaServiceHttpError(
      409,
      "Upload intent was marked confirmed without an associated asset record."
    );
  }

  if (intent.status !== "pending") {
    throw new MediaServiceHttpError(
      410,
      `Upload intent can no longer be confirmed (status: ${intent.status}).`
    );
  }

  if (Date.parse(intent.expires_at) <= now.getTime()) {
    await admin
      .from("media_upload_intents")
      .update({ status: "expired", updated_at: now.toISOString() })
      .eq("id", intent.id)
      .eq("status", "pending");

    throw new MediaServiceHttpError(
      410,
      "Upload intent has expired. Please request a fresh upload signature."
    );
  }

  // 4. Require upload-response version and signature, verifying against expected_public_id
  if (!params.version || !params.signature) {
    throw new MediaServiceHttpError(
      400,
      "Cloudinary upload version and signature are required for confirmation."
    );
  }
  const validSig = verifySignature({
    publicId: intent.expected_public_id,
    version: params.version,
    signature: params.signature,
  });
  if (!validSig) {
    throw new MediaServiceHttpError(
      400,
      "Cloudinary upload response signature verification failed."
    );
  }

  // 5. Fetch authoritative metadata from Cloudinary Admin API (never trust client size/URL/format)
  const resource = await fetchResource(intent.expected_public_id, "upload");
  if (!resource) {
    throw new MediaServiceHttpError(
      404,
      "Uploaded asset could not be verified in Cloudinary for this intent."
    );
  }

  if (
    resource.public_id !== intent.expected_public_id ||
    !resource.public_id.startsWith(`${intent.expected_folder}/`)
  ) {
    throw new MediaServiceHttpError(
      409,
      "Verified Cloudinary public_id or folder does not match the reserved intent."
    );
  }

  if (resource.resource_type !== "image") {
    throw new MediaServiceHttpError(
      400,
      "Curated event covers must be Cloudinary image resources."
    );
  }

  if (resource.type !== "upload") {
    throw new MediaServiceHttpError(
      400,
      "Curated event covers must use Cloudinary public 'upload' delivery type."
    );
  }

  if (Number(resource.version) !== Number(params.version)) {
    throw new MediaServiceHttpError(
      409,
      "Confirmed upload version does not match authoritative Cloudinary asset version."
    );
  }

  const customCtx = resource.context?.custom;
  if (
    customCtx?.intent_id !== intent.id ||
    customCtx?.uploader_id !== params.userId
  ) {
    throw new MediaServiceHttpError(
      403,
      "Cloudinary asset ownership context does not match this upload intent."
    );
  }

  const verifiedBytes = Number(resource.bytes);
  if (
    !Number.isFinite(verifiedBytes) ||
    verifiedBytes <= 0 ||
    verifiedBytes > MAX_CURATED_EVENT_COVER_BYTES
  ) {
    throw new MediaServiceHttpError(
      400,
      `Event cover size must be between 1 byte and ${MAX_CURATED_EVENT_COVER_BYTES} bytes.`
    );
  }

  if (
    typeof resource.width !== "number" ||
    !Number.isFinite(resource.width) ||
    resource.width <= 0 ||
    typeof resource.height !== "number" ||
    !Number.isFinite(resource.height) ||
    resource.height <= 0
  ) {
    throw new MediaServiceHttpError(
      400,
      "Cloudinary Admin API reported invalid event cover image dimensions."
    );
  }

  const verifiedFormat = (resource.format ?? "").trim().toLowerCase();
  if (!ALLOWED_CURATED_IMAGE_FORMATS.has(verifiedFormat)) {
    throw new MediaServiceHttpError(
      400,
      "Event covers must be valid WebP, JPEG, or PNG images."
    );
  }

  if (
    typeof resource.secure_url !== "string" ||
    !resource.secure_url.startsWith("https://")
  ) {
    throw new MediaServiceHttpError(
      502,
      "Cloudinary Admin API returned incomplete asset metadata."
    );
  }

  // 6. Insert or recover authoritative media_assets row
  const { data: existingByPublicId } = await admin
    .from("media_assets")
    .select("*")
    .eq("cloudinary_public_id", resource.public_id)
    .maybeSingle();

  let confirmedAsset = existingByPublicId as MediaAsset | null;
  if (confirmedAsset) {
    if (
      confirmedAsset.uploader_id !== params.userId ||
      confirmedAsset.purpose !== intent.purpose
    ) {
      throw new MediaServiceHttpError(
        409,
        "Verified Cloudinary asset is already associated with another uploader or purpose."
      );
    }
  } else {
    const derivedBytes = (resource.derived ?? []).reduce(
      (sum, d) => sum + (Number(d.bytes) || 0),
      0
    );
    const { data: insertedAsset, error: assetErr } = await admin
      .from("media_assets")
      .insert({
        uploader_id: params.userId,
        purpose: intent.purpose,
        storage_provider: "cloudinary",
        cloudinary_public_id: resource.public_id,
        cloudinary_delivery_type: "upload",
        cloudinary_version: Number(resource.version),
        format: verifiedFormat,
        secure_url: resource.secure_url,
        bytes: Math.trunc(verifiedBytes),
        derived_bytes: derivedBytes,
        width: resource.width,
        height: resource.height,
        sha256_hash: customCtx?.sha256 ?? null,
      })
      .select("*")
      .single();

    if (assetErr || !insertedAsset) {
      throw new MediaServiceHttpError(
        500,
        `Failed recording verified media asset: ${assetErr?.message ?? "unknown"}`
      );
    }
    confirmedAsset = insertedAsset as MediaAsset;
  }

  // 7. Atomically mark intent confirmed linking confirmed_asset_id
  const { data: updatedIntent, error: updErr } = await admin
    .from("media_upload_intents")
    .update({
      status: "confirmed",
      confirmed_asset_id: confirmedAsset.id,
      updated_at: now.toISOString(),
    })
    .eq("id", intent.id)
    .eq("status", "pending")
    .select("*")
    .single();

  if (updErr || !updatedIntent) {
    throw new MediaServiceHttpError(
      500,
      `Media asset saved but upload intent confirmation failed: ${updErr?.message ?? "unknown"}`
    );
  }

  return {
    asset: confirmedAsset,
    intent: updatedIntent as MediaUploadIntent,
    alreadyConfirmed: false,
  };
}

// -----------------------------------------------------------------------------
// Event Cover Attachment, Ownership Verification & Safe Cleanup Lifecycle
// -----------------------------------------------------------------------------

export async function assertCoordinatorCanManageChapters(
  supabase: SupabaseClient,
  userId: string,
  role: UserRole,
  chapterIds: Array<string | null | undefined>
): Promise<{ ok: boolean; error?: string }> {
  if (role === "moderator" || role === "super_admin") {
    return { ok: true };
  }
  if (role !== "chapter_coordinator") {
    return { ok: false, error: "Authorized coordinator or admin access required." };
  }

  const normalized = chapterIds.map((c) => c || null);
  if (normalized.some((c) => !c)) {
    return {
      ok: false,
      error: "Masjid Coordinators must assign events exclusively to their own Masjid.",
    };
  }

  const uniqueIds = [...new Set(normalized as string[])];
  for (const chId of uniqueIds) {
    const { data: chapter } = await supabase
      .from("chapters")
      .select("coordinator_id")
      .eq("id", chId)
      .maybeSingle();
    if (!chapter || chapter.coordinator_id !== userId) {
      return {
        ok: false,
        error: "You may only manage events for Masjids you coordinate.",
      };
    }
  }

  return { ok: true };
}

export async function resolveAndVerifyEventCoverAttachment(
  params: {
    actorUserId: string;
    existingEventId?: string | null;
    existingAssetId?: string | null;
    existingCoverUrl?: string | null;
    requestedAssetId?: string | null;
    requestedCoverUrl?: string | null;
  },
  deps?: { admin?: SupabaseClient | null }
): Promise<{ coverMediaAssetId: string | null; coverImageUrl: string | null }> {
  const requestedUrl = params.requestedCoverUrl?.trim() || null;
  const requestedAssetId = params.requestedAssetId?.trim() || null;
  const admin =
    deps?.admin !== undefined
      ? deps.admin
      : hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : null;

  const ensureAssetAvailableForEvent = async (asset: MediaAsset) => {
    if (
      asset.purpose !== "event_cover" ||
      asset.storage_provider !== "cloudinary" ||
      asset.cloudinary_delivery_type !== "upload" ||
      !asset.cloudinary_public_id ||
      !asset.cloudinary_public_id.startsWith(`${CLOUDINARY_EVENTS_FOLDER}/`) ||
      !asset.secure_url?.startsWith("https://res.cloudinary.com/")
    ) {
      throw new MediaServiceHttpError(
        400,
        "Selected media asset is not a valid confirmed event cover."
      );
    }

    const keepingOwnAttachedCover =
      Boolean(params.existingEventId) && params.existingAssetId === asset.id;

    if (!keepingOwnAttachedCover && asset.uploader_id !== params.actorUserId) {
      throw new MediaServiceHttpError(
        403,
        "You cannot attach an uploaded event cover created by another user."
      );
    }

    if (!keepingOwnAttachedCover && admin) {
      const { data: intentRow } = await admin
        .from("media_upload_intents")
        .select("id, status, uploader_id, confirmed_asset_id")
        .eq("confirmed_asset_id", asset.id)
        .maybeSingle();
      if (intentRow) {
        if (intentRow.status !== "confirmed") {
          throw new MediaServiceHttpError(
            409,
            "Upload intent for this event cover is not confirmed."
          );
        }
        if (intentRow.uploader_id !== params.actorUserId) {
          throw new MediaServiceHttpError(
            403,
            "Upload intent ownership does not match the current user."
          );
        }
      }
    }

    if (admin) {
      let fkQuery = admin
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("cover_media_asset_id", asset.id);
      if (params.existingEventId) {
        fkQuery = fkQuery.neq("id", params.existingEventId);
      }
      const { count: otherFkRefs, error: fkErr } = await fkQuery;
      if (fkErr) {
        throw new MediaServiceHttpError(
          500,
          `Failed verifying event cover attachment uniqueness: ${redactCloudinarySecrets(fkErr.message)}`
        );
      }
      if ((otherFkRefs ?? 0) > 0) {
        throw new MediaServiceHttpError(
          409,
          "This uploaded event cover is already attached to another event."
        );
      }

      let urlQuery = admin
        .from("events")
        .select("id", { count: "exact", head: true })
        .or(
          `cover_image_url.eq.${asset.secure_url},cover_image_url.ilike.%${asset.cloudinary_public_id}%`
        );
      if (params.existingEventId) {
        urlQuery = urlQuery.neq("id", params.existingEventId);
      }
      const { count: otherUrlRefs, error: urlErr } = await urlQuery;
      if (urlErr) {
        throw new MediaServiceHttpError(
          500,
          `Failed verifying event cover URL uniqueness: ${redactCloudinarySecrets(urlErr.message)}`
        );
      }
      if ((otherUrlRefs ?? 0) > 0) {
        throw new MediaServiceHttpError(
          409,
          "This uploaded event cover URL is already referenced by another event."
        );
      }
    }
  };

  if (requestedAssetId) {
    if (!admin) {
      throw new MediaServiceHttpError(
        503,
        "Service-role configuration is required to attach verified Cloudinary event covers."
      );
    }

    const { data: assetRow, error: assetErr } = await admin
      .from("media_assets")
      .select("*")
      .eq("id", requestedAssetId)
      .maybeSingle();

    if (assetErr) {
      throw new MediaServiceHttpError(
        500,
        `Failed loading verified cover asset: ${redactCloudinarySecrets(assetErr.message)}`
      );
    }
    if (!assetRow) {
      throw new MediaServiceHttpError(
        404,
        "Confirmed Cloudinary event cover asset was not found."
      );
    }

    const asset = assetRow as MediaAsset;
    await ensureAssetAvailableForEvent(asset);
    return {
      coverMediaAssetId: asset.id,
      coverImageUrl: asset.secure_url,
    };
  }

  if (!requestedUrl) {
    return { coverMediaAssetId: null, coverImageUrl: null };
  }

  // Editing existing event without changing its already-attached cover preserves cover_media_asset_id
  if (
    params.existingEventId &&
    params.existingAssetId &&
    params.existingCoverUrl &&
    requestedUrl === params.existingCoverUrl
  ) {
    return {
      coverMediaAssetId: params.existingAssetId,
      coverImageUrl: params.existingCoverUrl,
    };
  }

  // Prevent manual pasting of an existing Cloudinary curated asset URL belonging to another user/event
  if (admin && requestedUrl.includes(`${CLOUDINARY_EVENTS_FOLDER}/`)) {
    const match = requestedUrl.match(/rijal-al-fajr\/events\/[A-Za-z0-9_-]+/);
    if (match) {
      const { data: matchedAsset } = await admin
        .from("media_assets")
        .select("*")
        .eq("cloudinary_public_id", match[0])
        .maybeSingle();
      if (matchedAsset) {
        const asset = matchedAsset as MediaAsset;
        await ensureAssetAvailableForEvent(asset);
        return {
          coverMediaAssetId: asset.id,
          coverImageUrl: asset.secure_url,
        };
      }
    }
  }

  return { coverMediaAssetId: null, coverImageUrl: requestedUrl };
}

export async function cleanupOrphanedEventCoverAfterCommit(
  params: {
    oldAssetId?: string | null;
    oldCoverUrl?: string | null;
  },
  deps?: {
    admin?: SupabaseClient | null;
    storageClient?: SupabaseClient | null;
    enqueueCleanup?: typeof enqueueMediaCleanupJob;
  }
): Promise<{
  action: "none" | "skipped_referenced" | "queued_cloudinary" | "removed_supabase" | "queued_supabase";
  warning?: string;
}> {
  const oldAssetId = params.oldAssetId ?? null;
  const oldCoverUrl = params.oldCoverUrl ?? null;
  if (!oldAssetId && !oldCoverUrl) {
    return { action: "none" };
  }

  const admin =
    deps?.admin !== undefined
      ? deps.admin
      : hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : null;
  const storageDb = admin ?? deps?.storageClient ?? null;
  const enqueueFn = deps?.enqueueCleanup ?? enqueueMediaCleanupJob;

  // 1. Cloudinary curated media_asset cleanup (always via durable queue so media_assets stays as reference until remote destroy succeeds)
  let targetAsset: MediaAsset | null = null;
  if (admin && oldAssetId) {
    const { data } = await admin
      .from("media_assets")
      .select("*")
      .eq("id", oldAssetId)
      .maybeSingle();
    if (data) targetAsset = data as MediaAsset;
  } else if (
    admin &&
    oldCoverUrl &&
    oldCoverUrl.includes(`${CLOUDINARY_EVENTS_FOLDER}/`)
  ) {
    const match = oldCoverUrl.match(/rijal-al-fajr\/events\/[A-Za-z0-9_-]+/);
    if (match) {
      const { data } = await admin
        .from("media_assets")
        .select("*")
        .eq("cloudinary_public_id", match[0])
        .maybeSingle();
      if (data) targetAsset = data as MediaAsset;
    }
  }

  if (targetAsset && targetAsset.storage_provider === "cloudinary" && targetAsset.cloudinary_public_id) {
    if (!admin) {
      return {
        action: "none",
        warning:
          "Service-role client unavailable to queue superseded Cloudinary cover cleanup.",
      };
    }

    const { count: fkRefs, error: fkErr } = await admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("cover_media_asset_id", targetAsset.id);

    const { count: urlRefs, error: urlErr } = await admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .or(
        `cover_image_url.eq.${targetAsset.secure_url},cover_image_url.ilike.%${targetAsset.cloudinary_public_id}%`
      );

    if (fkErr || urlErr) {
      return {
        action: "none",
        warning: `Failed verifying event cover references before cleanup; asset ${targetAsset.id} preserved.`,
      };
    }
    if ((fkRefs ?? 0) > 0 || (urlRefs ?? 0) > 0) {
      return { action: "skipped_referenced" };
    }

    const enq = await enqueueFn(
      {
        operationType: "reconcile_curated_asset_delete",
        targetTable: "media_assets",
        targetRecordId: targetAsset.id,
        storageProvider: "cloudinary",
        assetIdentifier: targetAsset.cloudinary_public_id,
        deliveryType:
          targetAsset.cloudinary_delivery_type === "authenticated"
            ? "authenticated"
            : "upload",
        resourceType: "image",
        assetVersion: targetAsset.cloudinary_version,
        expectedSha256: targetAsset.sha256_hash,
        payload: {
          cleanupIntent: "curated_event_cover_cleanup",
          mediaAssetId: targetAsset.id,
        },
      },
      admin
    );

    if (!enq.queued) {
      return {
        action: "none",
        warning: `Failed queueing Cloudinary event cover cleanup (${redactCloudinarySecrets(enq.error ?? "unknown")}); media_assets row ${targetAsset.id} preserved for reconciliation.`,
      };
    }

    return { action: "queued_cloudinary" };
  }

  // 2. Legacy Supabase `curated-assets` cleanup preservation (with queue fallback on remove failure)
  if (!oldCoverUrl) return { action: "none" };
  const marker = "/storage/v1/object/public/curated-assets/";
  const idx = oldCoverUrl.indexOf(marker);
  if (idx === -1) return { action: "none" };
  const objectPath = decodeURIComponent(
    oldCoverUrl.slice(idx + marker.length).split("?")[0] ?? ""
  );
  if (!objectPath || objectPath.includes("..") || !storageDb) {
    return { action: "none" };
  }

  const [{ count: eventRefs, error: evErr }, { count: resRefs, error: resErr }] =
    await Promise.all([
      storageDb
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("cover_image_url", oldCoverUrl),
      storageDb
        .from("resources")
        .select("id", { count: "exact", head: true })
        .eq("document_url", oldCoverUrl),
    ]);

  if (evErr || resErr || (eventRefs ?? 0) > 0 || (resRefs ?? 0) > 0) {
    return { action: "skipped_referenced" };
  }

  const { error: rmErr } = await storageDb.storage
    .from("curated-assets")
    .remove([objectPath]);

  if (rmErr && !/not found/i.test(rmErr.message ?? "")) {
    if (!admin) {
      return {
        action: "none",
        warning: `Failed removing legacy curated-assets object ${objectPath}.`,
      };
    }
    const enq = await enqueueFn(
      {
        operationType: "delete_curated_supabase",
        targetTable: "events",
        targetRecordId: null,
        storageProvider: "supabase",
        assetIdentifier: `curated-assets:${objectPath}`,
        deliveryType: "supabase_bucket",
        lastError: rmErr.message,
      },
      admin
    );
    if (!enq.queued) {
      return {
        action: "none",
        warning: `Failed removing legacy curated-assets object ${objectPath} and failed queueing cleanup.`,
      };
    }
    return { action: "queued_supabase" };
  }

  return { action: "removed_supabase" };
}

function isMissingEventColumnError(
  err: { message?: string | null } | null | undefined,
  columnName: string
): boolean {
  const msg = err?.message ?? "";
  return (
    msg.includes(columnName) &&
    /does not exist|could not find/i.test(msg)
  );
}

export interface UpsertCuratedEventInput {
  id?: string;
  title: string;
  slug: string;
  chapterId?: string;
  summary: string;
  description: string;
  startsAt: string;
  endsAt?: string;
  locationSummary: string;
  coverImageUrl?: string;
  coverMediaAssetId?: string | null;
  registrationRequired: boolean;
  maxCapacity?: number;
  status: "draft" | "published" | "cancelled";
  reminderDaysBefore?: number[];
}

export async function upsertCuratedEvent(
  params: {
    actorUserId: string;
    actorRole: UserRole;
    actorStatus: string;
    data: UpsertCuratedEventInput;
  },
  deps: {
    userSupabase: SupabaseClient;
    admin?: SupabaseClient | null;
    enqueueCleanup?: typeof enqueueMediaCleanupJob;
  }
): Promise<{
  error?: string;
  warning?: string;
  eventId?: string;
  mode?: "created" | "updated";
  previousEvent?: {
    status: string;
    starts_at: string;
    location_summary: string;
    cover_image_url: string | null;
    chapter_id: string | null;
    cover_media_asset_id?: string | null;
  } | null;
  persistedPayload?: {
    title: string;
    slug: string;
    chapter_id: string | null;
    starts_at: string;
    location_summary: string;
    status: "draft" | "published" | "cancelled";
    reminderDaysBefore: number[];
    cover_media_asset_id: string | null;
    cover_image_url: string | null;
  };
}> {
  try {
    assertCanManageCuratedMedia({
      userId: params.actorUserId,
      role: params.actorRole,
      accountStatus: params.actorStatus,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Unauthorized.",
    };
  }

  const { userSupabase } = deps;
  const normalizedReminderDays = [
    ...new Set(params.data.reminderDaysBefore ?? [5, 1]),
  ].sort((a, b) => b - a);

  type ExistingCuratedEventRow = {
    status: string;
    starts_at: string;
    location_summary: string;
    cover_image_url: string | null;
    chapter_id: string | null;
    cover_media_asset_id?: string | null;
  };
  let existingEvent: ExistingCuratedEventRow | null = null;

  if (params.data.id) {
    let evRes = await userSupabase
      .from("events")
      .select(
        "status, starts_at, location_summary, cover_image_url, chapter_id, cover_media_asset_id"
      )
      .eq("id", params.data.id)
      .maybeSingle();

    if (isMissingEventColumnError(evRes.error, "cover_media_asset_id")) {
      evRes = await userSupabase
        .from("events")
        .select("status, starts_at, location_summary, cover_image_url, chapter_id")
        .eq("id", params.data.id)
        .maybeSingle();
    }

    if (evRes.error) {
      return { error: evRes.error.message };
    }
    if (!evRes.data) {
      return { error: "Event not found." };
    }

    existingEvent = evRes.data as ExistingCuratedEventRow;
    const perm = await assertCoordinatorCanManageChapters(
      userSupabase,
      params.actorUserId,
      params.actorRole,
      [existingEvent?.chapter_id, params.data.chapterId]
    );
    if (!perm.ok) {
      return { error: perm.error };
    }
  } else {
    const perm = await assertCoordinatorCanManageChapters(
      userSupabase,
      params.actorUserId,
      params.actorRole,
      [params.data.chapterId]
    );
    if (!perm.ok) {
      return { error: perm.error };
    }
  }

  let resolvedCover: { coverMediaAssetId: string | null; coverImageUrl: string | null };
  try {
    resolvedCover = await resolveAndVerifyEventCoverAttachment(
      {
        actorUserId: params.actorUserId,
        existingEventId: params.data.id ?? null,
        existingAssetId: existingEvent?.cover_media_asset_id ?? null,
        existingCoverUrl: existingEvent?.cover_image_url ?? null,
        requestedAssetId: params.data.coverMediaAssetId,
        requestedCoverUrl: params.data.coverImageUrl,
      },
      { admin: deps.admin }
    );
  } catch (err) {
    return {
      error:
        err instanceof Error ? redactCloudinarySecrets(err.message) : "Invalid event cover.",
    };
  }

  const basePayloadWithoutAssetId = {
    title: params.data.title,
    slug: params.data.slug,
    chapter_id: params.data.chapterId || null,
    summary: params.data.summary,
    description: params.data.description,
    starts_at: new Date(params.data.startsAt).toISOString(),
    ends_at: params.data.endsAt
      ? new Date(params.data.endsAt).toISOString()
      : null,
    location_summary: params.data.locationSummary,
    cover_image_url: resolvedCover.coverImageUrl,
    registration_required: params.data.registrationRequired,
    max_capacity: params.data.maxCapacity || null,
    status: params.data.status,
  };

  let cleanupWarning: string | undefined;

  if (params.data.id && existingEvent) {
    const dateChanged =
      existingEvent.starts_at &&
      new Date(existingEvent.starts_at).toISOString() !==
        basePayloadWithoutAssetId.starts_at;

    const fullPayload = {
      ...basePayloadWithoutAssetId,
      cover_media_asset_id: resolvedCover.coverMediaAssetId,
      reminder_days_before: normalizedReminderDays,
      ...(dateChanged ? { reminder_sent_days: [] as number[] } : {}),
    };

    let { error } = await userSupabase
      .from("events")
      .update(fullPayload)
      .eq("id", params.data.id);

    if (
      error &&
      (isMissingEventColumnError(error, "cover_media_asset_id") ||
        isMissingEventColumnError(error, "reminder_days_before"))
    ) {
      if (
        resolvedCover.coverMediaAssetId &&
        isMissingEventColumnError(error, "cover_media_asset_id")
      ) {
        return {
          error:
            "Cloudinary event cover attachment requires database migration 0013 (cover_media_asset_id).",
        };
      }
      const fallbackPayload: Record<string, unknown> = {
        ...basePayloadWithoutAssetId,
      };
      if (!isMissingEventColumnError(error, "cover_media_asset_id")) {
        fallbackPayload.cover_media_asset_id = resolvedCover.coverMediaAssetId;
      }
      if (!isMissingEventColumnError(error, "reminder_days_before")) {
        fallbackPayload.reminder_days_before = normalizedReminderDays;
        if (dateChanged) fallbackPayload.reminder_sent_days = [];
      }
      ({ error } = await userSupabase
        .from("events")
        .update(fallbackPayload)
        .eq("id", params.data.id));
    }

    if (error) {
      return { error: error.message };
    }

    const oldAssetId = existingEvent.cover_media_asset_id ?? null;
    const oldCoverUrl = existingEvent.cover_image_url ?? null;
    const coverChanged =
      (oldAssetId !== null && oldAssetId !== resolvedCover.coverMediaAssetId) ||
      (oldCoverUrl !== null && oldCoverUrl !== resolvedCover.coverImageUrl);

    if (coverChanged) {
      const cleanRes = await cleanupOrphanedEventCoverAfterCommit(
        { oldAssetId, oldCoverUrl },
        {
          admin: deps.admin,
          storageClient: userSupabase,
          enqueueCleanup: deps.enqueueCleanup,
        }
      );
      cleanupWarning = cleanRes.warning;
    }

    return {
      eventId: params.data.id,
      mode: "updated",
      previousEvent: existingEvent,
      warning: cleanupWarning,
      persistedPayload: {
        title: basePayloadWithoutAssetId.title,
        slug: basePayloadWithoutAssetId.slug,
        chapter_id: basePayloadWithoutAssetId.chapter_id,
        starts_at: basePayloadWithoutAssetId.starts_at,
        location_summary: basePayloadWithoutAssetId.location_summary,
        status: basePayloadWithoutAssetId.status,
        reminderDaysBefore: normalizedReminderDays,
        cover_media_asset_id: resolvedCover.coverMediaAssetId,
        cover_image_url: resolvedCover.coverImageUrl,
      },
    };
  }

  // Create new event
  let { data: created, error: createErr } = await userSupabase
    .from("events")
    .insert({
      ...basePayloadWithoutAssetId,
      cover_media_asset_id: resolvedCover.coverMediaAssetId,
      reminder_days_before: normalizedReminderDays,
      created_by: params.actorUserId,
    })
    .select("id")
    .single();

  if (
    createErr &&
    (isMissingEventColumnError(createErr, "cover_media_asset_id") ||
      isMissingEventColumnError(createErr, "reminder_days_before"))
  ) {
    if (
      resolvedCover.coverMediaAssetId &&
      isMissingEventColumnError(createErr, "cover_media_asset_id")
    ) {
      return {
        error:
          "Cloudinary event cover attachment requires database migration 0013 (cover_media_asset_id).",
      };
    }
    const fallbackInsert: Record<string, unknown> = {
      ...basePayloadWithoutAssetId,
      created_by: params.actorUserId,
    };
    if (!isMissingEventColumnError(createErr, "cover_media_asset_id")) {
      fallbackInsert.cover_media_asset_id = resolvedCover.coverMediaAssetId;
    }
    if (!isMissingEventColumnError(createErr, "reminder_days_before")) {
      fallbackInsert.reminder_days_before = normalizedReminderDays;
    }
    ({ data: created, error: createErr } = await userSupabase
      .from("events")
      .insert(fallbackInsert)
      .select("id")
      .single());
  }

  if (createErr || !created) {
    return { error: createErr?.message ?? "Create failed." };
  }

  return {
    eventId: created.id as string,
    mode: "created",
    persistedPayload: {
      title: basePayloadWithoutAssetId.title,
      slug: basePayloadWithoutAssetId.slug,
      chapter_id: basePayloadWithoutAssetId.chapter_id,
      starts_at: basePayloadWithoutAssetId.starts_at,
      location_summary: basePayloadWithoutAssetId.location_summary,
      status: basePayloadWithoutAssetId.status,
      reminderDaysBefore: normalizedReminderDays,
      cover_media_asset_id: resolvedCover.coverMediaAssetId,
      cover_image_url: resolvedCover.coverImageUrl,
    },
  };
}

export async function deleteCuratedEvent(
  params: {
    eventId: string;
    actorUserId: string;
    actorRole: UserRole;
    actorStatus: string;
  },
  deps: {
    userSupabase: SupabaseClient;
    admin?: SupabaseClient | null;
    enqueueCleanup?: typeof enqueueMediaCleanupJob;
  }
): Promise<{ error?: string; warning?: string }> {
  try {
    assertCanManageCuratedMedia({
      userId: params.actorUserId,
      role: params.actorRole,
      accountStatus: params.actorStatus,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Unauthorized.",
    };
  }

  let evRes = await deps.userSupabase
    .from("events")
    .select("id, chapter_id, cover_image_url, cover_media_asset_id")
    .eq("id", params.eventId)
    .maybeSingle();

  if (isMissingEventColumnError(evRes.error, "cover_media_asset_id")) {
    evRes = await deps.userSupabase
      .from("events")
      .select("id, chapter_id, cover_image_url")
      .eq("id", params.eventId)
      .maybeSingle();
  }

  if (evRes.error || !evRes.data) {
    return { error: "Event not found." };
  }

  const ev = evRes.data as {
    id: string;
    chapter_id: string | null;
    cover_image_url: string | null;
    cover_media_asset_id?: string | null;
  };

  const perm = await assertCoordinatorCanManageChapters(
    deps.userSupabase,
    params.actorUserId,
    params.actorRole,
    [ev.chapter_id]
  );
  if (!perm.ok) {
    return {
      error:
        params.actorRole === "chapter_coordinator"
          ? "You may only delete events for your assigned Masjid."
          : perm.error,
    };
  }

  const { error: delErr } = await deps.userSupabase
    .from("events")
    .delete()
    .eq("id", params.eventId);

  if (delErr) {
    return { error: delErr.message };
  }

  const cleanRes = await cleanupOrphanedEventCoverAfterCommit(
    {
      oldAssetId: ev.cover_media_asset_id ?? null,
      oldCoverUrl: ev.cover_image_url ?? null,
    },
    {
      admin: deps.admin,
      storageClient: deps.userSupabase,
      enqueueCleanup: deps.enqueueCleanup,
    }
  );

  return cleanRes.warning ? { warning: cleanRes.warning } : {};
}
