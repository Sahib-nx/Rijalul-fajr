import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  destroyRemoteCloudinaryAsset,
  fetchAdminResource,
  redactCloudinarySecrets,
} from "@/lib/media/cloudinary-client";
import type {
  MediaCleanupOperationType,
  MediaCleanupQueueItem,
} from "@/lib/types/database";

const RETRY_BACKOFF_SECONDS = [
  5 * 60, // attempt 1 -> 5m
  25 * 60, // attempt 2 -> 25m
  2 * 60 * 60, // attempt 3 -> 2h
  10 * 60 * 60, // attempt 4 -> 10h
  24 * 60 * 60, // attempt 5 -> 24h
];

export function computeNextAttemptIso(attempts: number, now = new Date()): string {
  const idx = Math.max(0, Math.min(attempts - 1, RETRY_BACKOFF_SECONDS.length - 1));
  return new Date(now.getTime() + RETRY_BACKOFF_SECONDS[idx] * 1000).toISOString();
}

export function buildCleanupIdempotencyKey(params: {
  operationType: MediaCleanupOperationType;
  storageProvider: "cloudinary" | "supabase";
  deliveryType: "authenticated" | "upload" | "supabase_bucket";
  assetIdentifier: string;
  targetRecordId?: string | null;
}): string {
  return [
    params.operationType,
    params.storageProvider,
    params.deliveryType,
    params.assetIdentifier,
    params.targetRecordId ?? "none",
  ].join(":");
}

export interface EnqueueCleanupInput {
  operationType: MediaCleanupOperationType;
  targetTable?:
    | "post_images"
    | "posts"
    | "media_assets"
    | "media_upload_intents"
    | "events"
    | null;
  targetRecordId?: string | null;
  storageProvider: "cloudinary" | "supabase";
  assetIdentifier: string;
  deliveryType: "authenticated" | "upload" | "supabase_bucket";
  resourceType?: "image" | "raw" | "video";
  assetVersion?: number | null;
  expectedSha256?: string | null;
  payload?: Record<string, unknown>;
  remoteDeleted?: boolean;
  dbReconciled?: boolean;
  lastError?: string | null;
}

export async function enqueueMediaCleanupJob(
  input: EnqueueCleanupInput,
  dbClient?: SupabaseClient
): Promise<{ queued: boolean; idempotencyKey: string; error?: string }> {
  const db = dbClient ?? createSupabaseAdminClient();
  const idempotencyKey = buildCleanupIdempotencyKey({
    operationType: input.operationType,
    storageProvider: input.storageProvider,
    deliveryType: input.deliveryType,
    assetIdentifier: input.assetIdentifier,
    targetRecordId: input.targetRecordId,
  });

  const redactedLastError = input.lastError
    ? redactCloudinarySecrets(input.lastError).slice(0, 1000)
    : null;

  // Prefer atomic PostgreSQL upsert/re-arm RPC from 0015 so previously terminal
  // (`skipped_active_reference` / `completed` / `dead_letter`) jobs are safely
  // re-armed instead of silently ignored by ON CONFLICT DO NOTHING.
  const { data: rpcData, error: rpcErr } = await db.rpc(
    "enqueue_or_rearm_media_cleanup_job",
    {
      p_idempotency_key: idempotencyKey,
      p_operation_type: input.operationType,
      p_target_table: input.targetTable ?? null,
      p_target_record_id: input.targetRecordId ?? null,
      p_storage_provider: input.storageProvider,
      p_asset_identifier: input.assetIdentifier,
      p_delivery_type: input.deliveryType,
      p_resource_type: input.resourceType ?? "image",
      p_asset_version: input.assetVersion ?? null,
      p_expected_sha256: input.expectedSha256 ?? null,
      p_payload: input.payload ?? {},
      p_remote_deleted: Boolean(input.remoteDeleted),
      p_db_reconciled: Boolean(input.dbReconciled),
      p_last_error: redactedLastError,
    }
  );

  if (!rpcErr) {
    const row = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as
      | MediaCleanupQueueItem
      | null
      | undefined;
    const expectDone = Boolean(input.remoteDeleted && input.dbReconciled);
    if (
      row &&
      (row.status === "pending" ||
        row.status === "processing" ||
        (expectDone && row.status === "completed"))
    ) {
      return { queued: true, idempotencyKey };
    }
    return {
      queued: false,
      idempotencyKey,
      error: `Cleanup queue row stayed in unexpected status '${row?.status ?? "unknown"}'.`,
    };
  }

  const missingRpc =
    rpcErr.code === "PGRST202" ||
    rpcErr.code === "42883" ||
    /enqueue_or_rearm_media_cleanup_job/i.test(rpcErr.message ?? "") &&
      /could not find|does not exist/i.test(rpcErr.message ?? "");

  if (!missingRpc) {
    return { queued: false, idempotencyKey, error: rpcErr.message };
  }

  // Fallback for pre-0015 / lightweight mocks: explicitly check existing row & re-arm terminal states.
  const nowIso = new Date().toISOString();
  const baseRow = {
    idempotency_key: idempotencyKey,
    operation_type: input.operationType,
    target_table: input.targetTable ?? null,
    target_record_id: input.targetRecordId ?? null,
    storage_provider: input.storageProvider,
    asset_identifier: input.assetIdentifier,
    delivery_type: input.deliveryType,
    resource_type: input.resourceType ?? "image",
    asset_version: input.assetVersion ?? null,
    expected_sha256: input.expectedSha256 ?? null,
    payload: input.payload ?? {},
    remote_deleted: Boolean(input.remoteDeleted),
    remote_deleted_at: input.remoteDeleted ? nowIso : null,
    db_reconciled: Boolean(input.dbReconciled),
    db_reconciled_at: input.dbReconciled ? nowIso : null,
    last_error: redactedLastError,
  };

  const { data: existing, error: selErr } = await db
    .from("media_cleanup_queue")
    .select("id, status, remote_deleted")
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (selErr) {
    return { queued: false, idempotencyKey, error: selErr.message };
  }

  if (!existing) {
    const { error: insErr } = await db.from("media_cleanup_queue").insert(baseRow);
    if (insErr) {
      return { queued: false, idempotencyKey, error: insErr.message };
    }
    return { queued: true, idempotencyKey };
  }

  const existingStatus = (existing as { status: string }).status;
  if (
    existingStatus === "skipped_active_reference" ||
    existingStatus === "completed" ||
    existingStatus === "dead_letter" ||
    (input.remoteDeleted && !(existing as { remote_deleted?: boolean }).remote_deleted)
  ) {
    const { error: updErr } = await db
      .from("media_cleanup_queue")
      .update({
        ...baseRow,
        status: "pending",
        cancelled_reason: null,
        locked_by: null,
        locked_at: null,
        lease_expires_at: null,
        attempts: 0,
        next_attempt_at: nowIso,
        dead_lettered_at: null,
        updated_at: nowIso,
      })
      .eq("id", (existing as { id: string }).id);
    if (updErr) {
      return { queued: false, idempotencyKey, error: updErr.message };
    }
    return { queued: true, idempotencyKey };
  }

  if (existingStatus === "pending" || existingStatus === "processing") {
    return { queued: true, idempotencyKey };
  }

  return {
    queued: false,
    idempotencyKey,
    error: `Cleanup queue row stayed in unexpected status '${existingStatus}'.`,
  };
}

export class PermanentCleanupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentCleanupError";
  }
}

export function isMissingSchemaError(
  err: { code?: string | null; message?: string | null } | null | undefined,
  ...keywords: string[]
): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  if (code === "42P01" || code === "42883" || code === "42703" || code === "PGRST202" || code === "PGRST205") {
    return true;
  }
  const msg = err.message ?? "";
  if (!/does not exist|could not find/i.test(msg)) {
    return false;
  }
  if (keywords.length === 0) return true;
  return keywords.some((kw) => msg.toLowerCase().includes(kw.toLowerCase()));
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export interface CleanupDeps {
  admin?: SupabaseClient;
  destroyCloudinary?: typeof destroyRemoteCloudinaryAsset;
  fetchCloudinaryResource?: typeof fetchAdminResource;
  removeSupabaseObject?: (
    admin: SupabaseClient,
    bucket: string,
    objectPath: string
  ) => Promise<void | { deleted?: boolean; result?: string }>;
  now?: () => Date;
}

async function defaultRemoveSupabaseObject(
  admin: SupabaseClient,
  bucket: string,
  objectPath: string
): Promise<{ deleted: boolean; result: "ok" | "not found" }> {
  const { data, error } = await admin.storage.from(bucket).remove([objectPath]);
  if (error) {
    if (/not found/i.test(error.message)) {
      return { deleted: true, result: "not found" };
    }
    throw new Error(`Supabase remove failed (${bucket}/${objectPath}): ${error.message}`);
  }
  const removedCount = Array.isArray(data) ? data.length : 1;
  return { deleted: true, result: removedCount > 0 ? "ok" : "not found" };
}

interface VerifiedIntentContext {
  intentId: string;
  uploaderId: string;
  expectedPublicId: string;
}

type ReferenceCheckOutcome =
  | { status: "clear"; intentContext?: VerifiedIntentContext }
  | { status: "active_reference"; reason: string }
  | { status: "defer"; reason: string; deferUntilIso: string };

function makeDeferral(
  now: Date,
  reason: string,
  deferUntilMs: number = now.getTime() + 30 * 1000
): ReferenceCheckOutcome {
  return {
    status: "defer",
    reason: redactCloudinarySecrets(reason),
    deferUntilIso: new Date(deferUntilMs).toISOString(),
  };
}

async function findActiveDatabaseReference(
  admin: SupabaseClient,
  item: MediaCleanupQueueItem,
  now: Date
): Promise<ReferenceCheckOutcome> {
  const isPostMediaDeletionIntent =
    item.payload?.cleanupIntent === "post_media_deletion" ||
    item.operation_type === "reconcile_post_image_cleanup";

  if (item.storage_provider === "cloudinary") {
    const publicId = (item.asset_identifier ?? "").trim();
    if (!publicId || /\s/.test(publicId) || publicId.includes("..")) {
      throw new PermanentCleanupError(
        `Invalid Cloudinary asset_identifier '${item.asset_identifier}'.`
      );
    }

    // 1. Check active promotion reservation first so cleanup workers never destroy
    //    an asset while an approval retry is actively reserving/reusing it.
    const { data: reservation, error: resvErr } = await admin
      .from("media_promotion_reservations")
      .select("expires_at, generation")
      .eq("cloudinary_public_id", publicId)
      .maybeSingle();

    if (resvErr) {
      const errMsg = resvErr.message ?? "";
      const missingReservationTable =
        resvErr.code === "42P01" ||
        resvErr.code === "PGRST205" ||
        (/media_promotion_reservations/i.test(errMsg) &&
          /does not exist|could not find/i.test(errMsg));

      if (!missingReservationTable) {
        return makeDeferral(
          now,
          `Deferring cleanup because promotion reservation status could not be verified: ${errMsg || "unknown database error"}.`
        );
      }
    } else if (reservation?.expires_at) {
      const expiresMs = Date.parse(String(reservation.expires_at));
      if (!Number.isFinite(expiresMs)) {
        return makeDeferral(
          now,
          `Deferring cleanup because reservation expiry timestamp for '${publicId}' could not be parsed.`
        );
      }
      if (expiresMs > now.getTime()) {
        return makeDeferral(
          now,
          `Cloudinary asset '${publicId}' is actively reserved for in-progress promotion (generation ${String(reservation.generation)}).`,
          expiresMs + 5000
        );
      }
    }

    // 2. Check public.post_images references, distinguishing the target record being
    //    deleted from references belonging to OTHER post_images records.
    const { data: matchingPostImgs, error: piErr } = await admin
      .from("post_images")
      .select("id")
      .eq("cloudinary_public_id", publicId);
    if (piErr) {
      return makeDeferral(
        now,
        `Deferring cleanup because post_images reference lookup failed: ${piErr.message}`
      );
    }

    const imgRows = (matchingPostImgs ?? []) as Array<{ id: string }>;
    const otherRefs = imgRows.filter((r) => r.id !== item.target_record_id);
    if (otherRefs.length > 0) {
      return {
        status: "active_reference",
        reason: "Asset is referenced by another public.post_images record.",
      };
    }

    const ownTargetExists = Boolean(
      item.target_record_id && imgRows.some((r) => r.id === item.target_record_id)
    );
    if (ownTargetExists) {
      if (isPostMediaDeletionIntent) {
        return makeDeferral(
          now,
          "Target post_images record is still present; deferring deletion cleanup until DB deletion finishes."
        );
      }
      return {
        status: "active_reference",
        reason: "Asset is still referenced by public.post_images.",
      };
    }

    // 3. Check public.media_assets and events / resources references
    const { data: assetRow, error: maErr } = await admin
      .from("media_assets")
      .select("id, secure_url")
      .eq("cloudinary_public_id", publicId)
      .maybeSingle();
    if (maErr) {
      return makeDeferral(
        now,
        `Deferring cleanup because media_assets lookup failed: ${maErr.message}`
      );
    }

    if (item.operation_type === "cleanup_abandoned_upload_intent" && assetRow?.id) {
      return {
        status: "active_reference",
        reason: "Upload intent already has a confirmed media_assets record.",
      };
    }

    if (assetRow?.id) {
      const { count: byFkCount, error: fkErr } = await admin
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("cover_media_asset_id", assetRow.id);
      if (fkErr) {
        return makeDeferral(
          now,
          `Deferring cleanup because events.cover_media_asset_id lookup failed: ${fkErr.message}`
        );
      }
      if ((byFkCount ?? 0) > 0) {
        return {
          status: "active_reference",
          reason: "Asset is referenced by events.cover_media_asset_id.",
        };
      }

      if (assetRow.secure_url) {
        const { count: byUrlCount, error: urlErr } = await admin
          .from("events")
          .select("id", { count: "exact", head: true })
          .eq("cover_image_url", assetRow.secure_url);
        if (urlErr) {
          return makeDeferral(
            now,
            `Deferring cleanup because events.cover_image_url lookup failed: ${urlErr.message}`
          );
        }
        if ((byUrlCount ?? 0) > 0) {
          return {
            status: "active_reference",
            reason: "Asset URL is referenced by events.cover_image_url.",
          };
        }
      }
    }

    const escapedPublicId = escapeLikePattern(publicId);
    const { count: rawUrlCount, error: rawUrlErr } = await admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .ilike("cover_image_url", `%${escapedPublicId}%`);
    if (rawUrlErr) {
      return makeDeferral(
        now,
        `Deferring cleanup because events.cover_image_url pattern check failed: ${rawUrlErr.message}`
      );
    }
    if ((rawUrlCount ?? 0) > 0) {
      return {
        status: "active_reference",
        reason: "Asset identifier appears in events.cover_image_url.",
      };
    }

    const { count: docUrlCount, error: docUrlErr } = await admin
      .from("resources")
      .select("id", { count: "exact", head: true })
      .ilike("document_url", `%${escapedPublicId}%`);
    if (docUrlErr) {
      return makeDeferral(
        now,
        `Deferring cleanup because resources.document_url reference check failed: ${docUrlErr.message}`
      );
    }
    if ((docUrlCount ?? 0) > 0) {
      return {
        status: "active_reference",
        reason: "Asset identifier appears in resources.document_url.",
      };
    }

    // 4. Intent ownership and expiry re-verification for curated intent/asset cleanups
    if (item.operation_type === "cleanup_abandoned_upload_intent") {
      let intentQuery = admin
        .from("media_upload_intents")
        .select("id, uploader_id, expected_public_id, status, expires_at, confirmed_asset_id");
      intentQuery = item.target_record_id
        ? intentQuery.eq("id", item.target_record_id)
        : intentQuery.eq("expected_public_id", publicId);

      const { data: intentRow, error: intentErr } = await intentQuery.maybeSingle();
      if (intentErr) {
        return makeDeferral(
          now,
          `Deferring cleanup because media_upload_intents lookup failed: ${intentErr.message}`
        );
      }
      if (!intentRow) {
        return makeDeferral(
          now,
          `Deferring cleanup because target upload intent '${item.target_record_id ?? publicId}' could not be verified.`
        );
      }

      const intent = intentRow as {
        id: string;
        uploader_id: string;
        expected_public_id: string;
        status: string;
        expires_at: string;
        confirmed_asset_id: string | null;
      };

      if (intent.expected_public_id !== publicId) {
        throw new PermanentCleanupError(
          `Upload intent ${intent.id} expected_public_id '${intent.expected_public_id}' does not match cleanup target '${publicId}'.`
        );
      }
      if (intent.status === "confirmed" || intent.confirmed_asset_id) {
        return {
          status: "active_reference",
          reason: "Upload intent is confirmed and may still be referenced.",
        };
      }
      if (intent.status === "skipped_active_reference") {
        return {
          status: "active_reference",
          reason: "Upload intent is marked skipped_active_reference.",
        };
      }
      if (intent.status !== "pending" && intent.status !== "expired") {
        return makeDeferral(
          now,
          `Deferring cleanup because upload intent ${intent.id} is in ambiguous status '${intent.status}'.`
        );
      }

      const expiresMs = Date.parse(String(intent.expires_at));
      if (!Number.isFinite(expiresMs)) {
        return makeDeferral(
          now,
          `Deferring cleanup because upload intent ${intent.id} expiry timestamp could not be parsed.`
        );
      }
      if (expiresMs > now.getTime()) {
        return makeDeferral(
          now,
          `Upload intent ${intent.id} has not yet expired.`,
          expiresMs + 5000
        );
      }

      return {
        status: "clear",
        intentContext: {
          intentId: intent.id,
          uploaderId: intent.uploader_id,
          expectedPublicId: intent.expected_public_id,
        },
      };
    }

    if (item.operation_type === "reconcile_unattached_curated_asset") {
      const { data: activeIntent, error: activeIntentErr } = await admin
        .from("media_upload_intents")
        .select("id, status, expires_at")
        .eq("expected_public_id", publicId)
        .eq("status", "pending")
        .maybeSingle();
      if (activeIntentErr) {
        return makeDeferral(
          now,
          `Deferring unattached curated asset cleanup because upload intent lookup failed: ${activeIntentErr.message}`
        );
      }
      if (activeIntent) {
        const expMs = Date.parse(String((activeIntent as { expires_at: string }).expires_at));
        if (!Number.isFinite(expMs) || expMs > now.getTime()) {
          return makeDeferral(
            now,
            "An active upload intent still owns this curated asset.",
            Number.isFinite(expMs) ? expMs + 5000 : now.getTime() + 30 * 1000
          );
        }
      }
    }

    return { status: "clear" };
  }

  // Supabase bucket:objectPath format
  const sep = item.asset_identifier.indexOf(":");
  if (sep <= 0) {
    throw new PermanentCleanupError(`Invalid Supabase asset_identifier: ${item.asset_identifier}`);
  }
  const bucket = item.asset_identifier.slice(0, sep).trim();
  const objectPath = item.asset_identifier.slice(sep + 1).trim();
  if (!bucket || !objectPath || objectPath.includes("..")) {
    throw new PermanentCleanupError(`Invalid Supabase bucket/objectPath in '${item.asset_identifier}'.`);
  }

  if (bucket === "community-media-pending" || bucket === "community-media-public") {
    const { data: sbRows, error } = await admin
      .from("post_images")
      .select("id")
      .eq("storage_bucket", bucket)
      .or(`storage_path.eq.${objectPath},thumbnail_path.eq.${objectPath}`);
    if (error) {
      return makeDeferral(
        now,
        `Deferring cleanup because post_images path lookup failed: ${error.message}`
      );
    }

    const matching = (sbRows ?? []) as Array<{ id: string }>;
    const otherSbRefs = matching.filter((r) => r.id !== item.target_record_id);
    if (otherSbRefs.length > 0) {
      return {
        status: "active_reference",
        reason: `Supabase path is referenced by another post_images record (${bucket}).`,
      };
    }

    const ownSbTargetExists = Boolean(
      item.target_record_id && matching.some((r) => r.id === item.target_record_id)
    );
    if (ownSbTargetExists) {
      if (isPostMediaDeletionIntent) {
        return makeDeferral(
          now,
          `Target post_images record still exists for ${bucket}:${objectPath}; deferring cleanup.`
        );
      }
      return {
        status: "active_reference",
        reason: `Supabase path is still referenced in post_images (${bucket}).`,
      };
    }
  } else if (bucket === "curated-assets") {
    const escapedPath = escapeLikePattern(objectPath);
    const [
      { count: evtCount, error: evErr },
      { count: resCount, error: resErr },
    ] = await Promise.all([
      admin
        .from("events")
        .select("id", { count: "exact", head: true })
        .ilike("cover_image_url", `%${escapedPath}%`),
      admin
        .from("resources")
        .select("id", { count: "exact", head: true })
        .ilike("document_url", `%${escapedPath}%`),
    ]);

    if (evErr || resErr) {
      return makeDeferral(
        now,
        `Deferring curated-assets cleanup because DB reference verification failed: ${(evErr?.message ?? resErr?.message) || "unknown error"}.`
      );
    }
    if ((evtCount ?? 0) > 0) {
      return {
        status: "active_reference",
        reason: "Curated Supabase object is referenced by events.cover_image_url.",
      };
    }
    if ((resCount ?? 0) > 0) {
      return {
        status: "active_reference",
        reason: "Curated Supabase object is referenced by resources.document_url.",
      };
    }
  } else {
    throw new PermanentCleanupError(`Unsupported Supabase bucket '${bucket}' in cleanup queue.`);
  }

  return { status: "clear" };
}

async function reconcileDatabaseState(
  admin: SupabaseClient,
  item: MediaCleanupQueueItem,
  nowIso: string
): Promise<void> {
  if (item.operation_type === "reconcile_post_image_cleanup") {
    const payload = (item.payload ?? {}) as {
      postId?: string;
      deleteParentPost?: boolean;
      moderationDecision?: "rejected" | "removed";
      moderationReason?: string | null;
      moderatorId?: string | null;
    };

    if (item.target_record_id) {
      const { error: delImgErr } = await admin
        .from("post_images")
        .delete()
        .eq("id", item.target_record_id);
      if (delImgErr) {
        throw new Error(
          `Failed reconciling deleted post_images row: ${delImgErr.message}`
        );
      }
    }

    if (typeof payload.postId === "string" && payload.postId) {
      const { count: remainingImgs, error: cntErr } = await admin
        .from("post_images")
        .select("id", { count: "exact", head: true })
        .eq("post_id", payload.postId);
      if (cntErr) {
        throw new Error(
          `Failed checking remaining post_images during reconciliation: ${cntErr.message}`
        );
      }

      if ((remainingImgs ?? 0) === 0) {
        if (payload.deleteParentPost) {
          const { error: delPostErr } = await admin
            .from("posts")
            .delete()
            .eq("id", payload.postId);
          if (delPostErr) {
            throw new Error(
              `Failed reconciling deleted parent post: ${delPostErr.message}`
            );
          }
        } else if (
          payload.moderationDecision === "rejected" ||
          payload.moderationDecision === "removed"
        ) {
          const { error: updPostErr } = await admin
            .from("posts")
            .update({
              status: payload.moderationDecision,
              moderation_reason: payload.moderationReason ?? null,
              moderated_by: payload.moderatorId ?? null,
              moderated_at: nowIso,
            })
            .eq("id", payload.postId);
          if (updPostErr) {
            throw new Error(
              `Failed reconciling post moderation status: ${updPostErr.message}`
            );
          }
        }
      }
    }
    return;
  }

  if (item.operation_type === "cleanup_abandoned_upload_intent" && item.target_record_id) {
    const { error } = await admin
      .from("media_upload_intents")
      .update({ status: "cleaned", updated_at: nowIso })
      .eq("id", item.target_record_id)
      .in("status", ["pending", "expired"]);
    if (error) {
      throw new Error(`Failed updating upload intent status: ${error.message}`);
    }
    return;
  }

  if (
    item.operation_type === "reconcile_curated_asset_delete" ||
    item.operation_type === "reconcile_unattached_curated_asset"
  ) {
    if (item.target_record_id) {
      const { error } = await admin
        .from("media_assets")
        .delete()
        .eq("id", item.target_record_id);
      if (error) {
        throw new Error(`Failed deleting media_assets row: ${error.message}`);
      }
    } else {
      const { error } = await admin
        .from("media_assets")
        .delete()
        .eq("cloudinary_public_id", item.asset_identifier);
      if (error) {
        throw new Error(`Failed deleting media_assets by public_id: ${error.message}`);
      }
    }
  }
}

export interface ProcessCleanupSummary {
  schemaReady: boolean;
  claimed: number;
  processed: number;
  completed: number;
  skippedActiveReference: number;
  deferred: number;
  retried: number;
  deadLettered: number;
  remoteDeletions: number;
  dbReconciliationFailures: number;
  releasedDueToTimeBudget: number;
  durationMs: number;
}

/**
 * Claims and processes due jobs in `public.media_cleanup_queue` with two-phase
 * idempotency (`remote_deleted` tracked independently from `db_reconciled`).
 */
export async function processMediaCleanupBatch(
  params: {
    workerId: string;
    limit?: number;
    leaseSeconds?: number;
    maxRuntimeMs?: number;
  },
  deps?: CleanupDeps
): Promise<ProcessCleanupSummary> {
  const admin = deps?.admin ?? createSupabaseAdminClient();
  const destroyCloudinary =
    deps?.destroyCloudinary ?? destroyRemoteCloudinaryAsset;
  const fetchCloudinaryResource =
    deps?.fetchCloudinaryResource ?? fetchAdminResource;
  const removeSupabaseObject =
    deps?.removeSupabaseObject ?? defaultRemoveSupabaseObject;
  const nowFn = deps?.now ?? (() => new Date());
  const startedAtMs = nowFn().getTime();
  const boundedLimit = Math.max(1, Math.min(params.limit ?? 20, 25));

  const summary: ProcessCleanupSummary = {
    schemaReady: true,
    claimed: 0,
    processed: 0,
    completed: 0,
    skippedActiveReference: 0,
    deferred: 0,
    retried: 0,
    deadLettered: 0,
    remoteDeletions: 0,
    dbReconciliationFailures: 0,
    releasedDueToTimeBudget: 0,
    durationMs: 0,
  };

  const { data: claimedRows, error: claimErr } = await admin.rpc(
    "claim_media_cleanup_batch",
    {
      p_worker_id: params.workerId,
      p_limit: boundedLimit,
      p_lease_seconds: params.leaseSeconds ?? 120,
    }
  );

  if (claimErr) {
    if (
      isMissingSchemaError(
        claimErr,
        "claim_media_cleanup_batch",
        "media_cleanup_queue"
      )
    ) {
      summary.schemaReady = false;
      summary.durationMs = Math.max(0, nowFn().getTime() - startedAtMs);
      return summary;
    }
    throw new Error(`Failed claiming cleanup batch: ${claimErr.message}`);
  }

  const jobs = (claimedRows ?? []) as MediaCleanupQueueItem[];
  summary.claimed = jobs.length;

  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i];
    const stepNow = nowFn();

    if (
      typeof params.maxRuntimeMs === "number" &&
      params.maxRuntimeMs > 0 &&
      i > 0 &&
      stepNow.getTime() - startedAtMs >= params.maxRuntimeMs
    ) {
      const remainingIds = jobs.slice(i).map((j) => j.id);
      const releaseNowIso = stepNow.toISOString();
      const { error: relErr } = await admin
        .from("media_cleanup_queue")
        .update({
          status: "pending",
          locked_by: null,
          locked_at: null,
          lease_expires_at: null,
          updated_at: releaseNowIso,
        })
        .in("id", remainingIds)
        .eq("locked_by", params.workerId);
      if (!relErr) {
        summary.releasedDueToTimeBudget += remainingIds.length;
      }
      break;
    }

    const stepNowIso = stepNow.toISOString();
    summary.processed += 1;
    let enteredDbReconciliation = false;

    try {
      let remoteDeleted = job.remote_deleted;
      let remoteDeletedAt = job.remote_deleted_at;

      if (!remoteDeleted) {
        const refCheck = await findActiveDatabaseReference(admin, job, stepNow);
        if (refCheck.status === "defer") {
          const { error: defErr } = await admin
            .from("media_cleanup_queue")
            .update({
              status: "pending",
              next_attempt_at: refCheck.deferUntilIso,
              last_error: refCheck.reason.slice(0, 1000),
              locked_by: null,
              locked_at: null,
              lease_expires_at: null,
              updated_at: stepNowIso,
            })
            .eq("id", job.id)
            .eq("locked_by", params.workerId);

          if (defErr) {
            throw new Error(`Failed persisting cleanup deferral: ${defErr.message}`);
          }
          summary.deferred += 1;
          continue;
        }

        if (refCheck.status === "active_reference") {
          const { error: skipErr } = await admin
            .from("media_cleanup_queue")
            .update({
              status: "skipped_active_reference",
              cancelled_reason: refCheck.reason,
              remote_deleted: false,
              db_reconciled: true,
              db_reconciled_at: stepNowIso,
              locked_by: null,
              locked_at: null,
              lease_expires_at: null,
              last_error: null,
              updated_at: stepNowIso,
            })
            .eq("id", job.id)
            .eq("locked_by", params.workerId);

          if (skipErr) {
            throw new Error(`Failed persisting active-reference skip: ${skipErr.message}`);
          }

          if (
            job.operation_type === "cleanup_abandoned_upload_intent" &&
            job.target_record_id
          ) {
            await admin
              .from("media_upload_intents")
              .update({
                status: "skipped_active_reference",
                updated_at: stepNowIso,
              })
              .eq("id", job.target_record_id)
              .in("status", ["pending", "expired"]);
          }

          summary.skippedActiveReference += 1;
          continue;
        }

        if (job.storage_provider === "cloudinary") {
          const deliveryType =
            job.delivery_type === "upload" ? "upload" : "authenticated";

          const mustFetchRemote = Boolean(
            job.asset_version ||
              job.expected_sha256 ||
              job.operation_type === "cleanup_abandoned_upload_intent"
          );

          if (mustFetchRemote) {
            const remote = await fetchCloudinaryResource(
              job.asset_identifier,
              deliveryType
            );
            if (remote) {
              if (remote.public_id && remote.public_id !== job.asset_identifier) {
                throw new PermanentCleanupError(
                  `Cloudinary public_id mismatch aborting remote destroy: expected '${job.asset_identifier}', found '${remote.public_id}'.`
                );
              }
              if (
                job.asset_version &&
                Number(remote.version) !== Number(job.asset_version)
              ) {
                throw new PermanentCleanupError(
                  `Version mismatch aborting remote destroy: expected v${job.asset_version}, found v${remote.version}.`
                );
              }
              if (
                job.expected_sha256 &&
                remote.context?.custom?.sha256 &&
                remote.context.custom.sha256 !== job.expected_sha256
              ) {
                throw new PermanentCleanupError(
                  "SHA-256 context mismatch aborting remote destroy."
                );
              }
              if (refCheck.intentContext) {
                const customCtx = remote.context?.custom;
                if (
                  (customCtx?.intent_id &&
                    customCtx.intent_id !== refCheck.intentContext.intentId) ||
                  (customCtx?.uploader_id &&
                    customCtx.uploader_id !== refCheck.intentContext.uploaderId)
                ) {
                  throw new PermanentCleanupError(
                    `Upload intent identity context mismatch for '${job.asset_identifier}'; aborting remote destroy.`
                  );
                }
              }
            }
          }

          const destroyRes = await destroyCloudinary({
            publicId: job.asset_identifier,
            deliveryType,
            resourceType:
              job.resource_type === "raw" || job.resource_type === "video"
                ? job.resource_type
                : "image",
          });
          if (!destroyRes || destroyRes.result !== "not found") {
            summary.remoteDeletions += 1;
          }
        } else {
          const sep = job.asset_identifier.indexOf(":");
          if (sep <= 0) {
            throw new PermanentCleanupError(
              `Invalid Supabase identifier: ${job.asset_identifier}`
            );
          }
          const bucket = job.asset_identifier.slice(0, sep);
          const objectPath = job.asset_identifier.slice(sep + 1);
          const rmRes = await removeSupabaseObject(admin, bucket, objectPath);
          if (!rmRes || rmRes.result !== "not found") {
            summary.remoteDeletions += 1;
          }
        }

        remoteDeleted = true;
        remoteDeletedAt = stepNowIso;
        enteredDbReconciliation = true;

        // Persist remote_deleted checkpoint immediately before DB reconciliation
        // so any subsequent DB error does not re-attempt remote destruction.
        const { error: chkErr } = await admin
          .from("media_cleanup_queue")
          .update({
            remote_deleted: true,
            remote_deleted_at: remoteDeletedAt,
            updated_at: stepNowIso,
          })
          .eq("id", job.id)
          .eq("locked_by", params.workerId);
        if (chkErr) {
          throw new Error(
            `Remote asset deleted but checkpoint save failed: ${chkErr.message}`
          );
        }
      } else {
        enteredDbReconciliation = true;
      }

      if (!job.db_reconciled) {
        enteredDbReconciliation = true;
        await reconcileDatabaseState(admin, job, stepNowIso);
      }

      const { error: completeErr } = await admin
        .from("media_cleanup_queue")
        .update({
          remote_deleted: remoteDeleted,
          remote_deleted_at: remoteDeletedAt,
          db_reconciled: true,
          db_reconciled_at: stepNowIso,
          status: "completed",
          locked_by: null,
          locked_at: null,
          lease_expires_at: null,
          last_error: null,
          updated_at: stepNowIso,
        })
        .eq("id", job.id)
        .eq("locked_by", params.workerId);

      if (completeErr) {
        throw new Error(`Failed marking cleanup job completed: ${completeErr.message}`);
      }

      summary.completed += 1;
    } catch (err) {
      if (enteredDbReconciliation) {
        summary.dbReconciliationFailures += 1;
      }

      const isPermanent = err instanceof PermanentCleanupError;
      const nextAttempts = job.attempts + 1;
      const exhausted = isPermanent || nextAttempts >= job.max_attempts;
      const rawMsg = err instanceof Error ? err.message : "Cleanup job failed.";
      const redactedMsg = redactCloudinarySecrets(rawMsg).slice(0, 1000);

      await admin
        .from("media_cleanup_queue")
        .update({
          attempts: nextAttempts,
          status: exhausted ? "dead_letter" : "pending",
          next_attempt_at: exhausted
            ? stepNowIso
            : computeNextAttemptIso(nextAttempts, stepNow),
          dead_lettered_at: exhausted ? stepNowIso : null,
          last_error: redactedMsg,
          locked_by: null,
          locked_at: null,
          lease_expires_at: null,
          updated_at: stepNowIso,
        })
        .eq("id", job.id);

      if (exhausted) {
        summary.deadLettered += 1;
      } else {
        summary.retried += 1;
      }
    }
  }

  summary.durationMs = Math.max(0, nowFn().getTime() - startedAtMs);
  return summary;
}

export interface ReconcileAbandonedSummary {
  schemaReady: boolean;
  expiredIntentsScanned: number;
  intentsQueuedForCleanup: number;
  intentsMarkedConfirmed: number;
  unattachedAssetsScanned: number;
  unattachedAssetsQueuedForCleanup: number;
  lookupErrorsSkipped: number;
}

/**
 * Scans:
 * 1. Expired `media_upload_intents` (`expires_at < now - 15m` and still `'pending'`).
 * 2. Confirmed `event_cover` `media_assets` older than `graceHours` (default 24h)
 *    that were never linked to any `events` row.
 */
export async function reconcileExpiredIntentsAndUnattachedCovers(
  options?: { intentGraceMinutes?: number; assetGraceHours?: number; limit?: number },
  deps?: CleanupDeps
): Promise<ReconcileAbandonedSummary> {
  const admin = deps?.admin ?? createSupabaseAdminClient();
  const now = (deps?.now ?? (() => new Date()))();
  const intentGraceMs = (options?.intentGraceMinutes ?? 15) * 60 * 1000;
  const assetGraceMs = (options?.assetGraceHours ?? 24) * 60 * 60 * 1000;
  const limit = Math.max(1, Math.min(options?.limit ?? 50, 50));

  const intentCutoffIso = new Date(now.getTime() - intentGraceMs).toISOString();
  const assetCutoffIso = new Date(now.getTime() - assetGraceMs).toISOString();

  const summary: ReconcileAbandonedSummary = {
    schemaReady: true,
    expiredIntentsScanned: 0,
    intentsQueuedForCleanup: 0,
    intentsMarkedConfirmed: 0,
    unattachedAssetsScanned: 0,
    unattachedAssetsQueuedForCleanup: 0,
    lookupErrorsSkipped: 0,
  };

  // 1. Reconcile expired pending upload intents
  const { data: expiredIntents, error: intentErr } = await admin
    .from("media_upload_intents")
    .select("id, expected_public_id, uploader_id, expires_at")
    .eq("status", "pending")
    .lt("expires_at", intentCutoffIso)
    .order("expires_at", { ascending: true })
    .limit(limit);

  if (intentErr) {
    if (isMissingSchemaError(intentErr, "media_upload_intents")) {
      summary.schemaReady = false;
      return summary;
    }
    throw new Error(`Failed scanning expired upload intents: ${intentErr.message}`);
  }

  for (const intent of expiredIntents ?? []) {
    summary.expiredIntentsScanned += 1;

    const { data: existingAsset, error: assetErr } = await admin
      .from("media_assets")
      .select("id, secure_url")
      .eq("cloudinary_public_id", intent.expected_public_id)
      .maybeSingle();

    if (assetErr) {
      summary.lookupErrorsSkipped += 1;
      continue;
    }

    if (existingAsset?.id) {
      await admin
        .from("media_upload_intents")
        .update({
          status: "confirmed",
          confirmed_asset_id: existingAsset.id,
          updated_at: now.toISOString(),
        })
        .eq("id", intent.id);
      summary.intentsMarkedConfirmed += 1;
      continue;
    }

    const escapedIntentPid = escapeLikePattern(intent.expected_public_id);
    const { count: eventUrlRefs, error: evtRefErr } = await admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .ilike("cover_image_url", `%${escapedIntentPid}%`);

    if (evtRefErr) {
      summary.lookupErrorsSkipped += 1;
      continue;
    }

    if ((eventUrlRefs ?? 0) > 0) {
      await admin
        .from("media_upload_intents")
        .update({
          status: "skipped_active_reference",
          updated_at: now.toISOString(),
        })
        .eq("id", intent.id);
      continue;
    }

    const enq = await enqueueMediaCleanupJob(
      {
        operationType: "cleanup_abandoned_upload_intent",
        targetTable: "media_upload_intents",
        targetRecordId: intent.id,
        storageProvider: "cloudinary",
        assetIdentifier: intent.expected_public_id,
        deliveryType: "upload",
        resourceType: "image",
        payload: {
          intentId: intent.id,
          uploaderId: intent.uploader_id,
          expiredAt: intent.expires_at,
        },
      },
      admin
    );
    if (enq.queued) {
      summary.intentsQueuedForCleanup += 1;
    }
  }

  // 2. Reconcile confirmed event_cover assets unattached after grace window
  const { data: oldCovers, error: coversErr } = await admin
    .from("media_assets")
    .select("id, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, secure_url, sha256_hash")
    .eq("purpose", "event_cover")
    .eq("storage_provider", "cloudinary")
    .lt("created_at", assetCutoffIso)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (coversErr) {
    if (isMissingSchemaError(coversErr, "media_assets")) {
      summary.schemaReady = false;
      return summary;
    }
    throw new Error(`Failed scanning unattached event covers: ${coversErr.message}`);
  }

  for (const asset of oldCovers ?? []) {
    summary.unattachedAssetsScanned += 1;
    if (!asset.cloudinary_public_id) continue;

    const { count: byFk, error: fkErr } = await admin
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("cover_media_asset_id", asset.id);
    if (fkErr) {
      summary.lookupErrorsSkipped += 1;
      continue;
    }
    if ((byFk ?? 0) > 0) continue;

    const escapedAssetPid = escapeLikePattern(asset.cloudinary_public_id);
    const [
      { count: byExactUrl, error: exactErr },
      { count: byPatternUrl, error: patternErr },
      { data: pendingIntent, error: pendErr },
    ] = await Promise.all([
      asset.secure_url
        ? admin
            .from("events")
            .select("id", { count: "exact", head: true })
            .eq("cover_image_url", asset.secure_url)
        : Promise.resolve({ count: 0, error: null }),
      admin
        .from("events")
        .select("id", { count: "exact", head: true })
        .ilike("cover_image_url", `%${escapedAssetPid}%`),
      admin
        .from("media_upload_intents")
        .select("id, expires_at")
        .eq("expected_public_id", asset.cloudinary_public_id)
        .eq("status", "pending")
        .maybeSingle(),
    ]);

    if (exactErr || patternErr || pendErr) {
      summary.lookupErrorsSkipped += 1;
      continue;
    }
    if ((byExactUrl ?? 0) > 0 || (byPatternUrl ?? 0) > 0) continue;
    if (pendingIntent) {
      const expMs = Date.parse(String((pendingIntent as { expires_at: string }).expires_at));
      if (!Number.isFinite(expMs) || expMs > now.getTime()) {
        continue;
      }
    }

    const enq = await enqueueMediaCleanupJob(
      {
        operationType: "reconcile_unattached_curated_asset",
        targetTable: "media_assets",
        targetRecordId: asset.id,
        storageProvider: "cloudinary",
        assetIdentifier: asset.cloudinary_public_id,
        deliveryType:
          asset.cloudinary_delivery_type === "authenticated"
            ? "authenticated"
            : "upload",
        resourceType: "image",
        assetVersion: asset.cloudinary_version,
        expectedSha256: asset.sha256_hash,
        payload: { reason: "unattached_after_24h_grace" },
      },
      admin
    );
    if (enq.queued) {
      summary.unattachedAssetsQueuedForCleanup += 1;
    }
  }

  return summary;
}

export interface MediaCleanupHealthSnapshot {
  schemaReady: boolean;
  counts: {
    pending: number;
    processing: number;
    deadLetter: number;
  };
  deadLetters?: Array<{
    id: string;
    operationType: MediaCleanupOperationType;
    targetTable: string | null;
    storageProvider: "cloudinary" | "supabase";
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    deadLetteredAt: string | null;
    createdAt: string;
  }>;
}

/**
 * Returns redacted queue metrics (zero secrets, zero signed URLs) for internal
 * operator diagnostics and dead-letter inspectability.
 */
export async function getMediaCleanupHealthSnapshot(
  admin: SupabaseClient,
  options?: { includeDeadLetters?: boolean; deadLetterLimit?: number }
): Promise<MediaCleanupHealthSnapshot> {
  const [
    { count: pendingCount, error: pendErr },
    { count: processingCount, error: procErr },
    { count: dlCount, error: dlErr },
  ] = await Promise.all([
    admin
      .from("media_cleanup_queue")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    admin
      .from("media_cleanup_queue")
      .select("id", { count: "exact", head: true })
      .eq("status", "processing"),
    admin
      .from("media_cleanup_queue")
      .select("id", { count: "exact", head: true })
      .eq("status", "dead_letter"),
  ]);

  const anyErr = pendErr ?? procErr ?? dlErr;
  if (anyErr) {
    if (isMissingSchemaError(anyErr, "media_cleanup_queue")) {
      return {
        schemaReady: false,
        counts: { pending: 0, processing: 0, deadLetter: 0 },
      };
    }
    throw new Error(`Failed reading cleanup queue health: ${anyErr.message}`);
  }

  const snapshot: MediaCleanupHealthSnapshot = {
    schemaReady: true,
    counts: {
      pending: pendingCount ?? 0,
      processing: processingCount ?? 0,
      deadLetter: dlCount ?? 0,
    },
  };

  if (options?.includeDeadLetters) {
    const dlLimit = Math.max(1, Math.min(options.deadLetterLimit ?? 15, 25));
    const { data: dlRows, error: dlListErr } = await admin
      .from("media_cleanup_queue")
      .select(
        "id, operation_type, target_table, storage_provider, attempts, max_attempts, last_error, dead_lettered_at, created_at"
      )
      .eq("status", "dead_letter")
      .order("dead_lettered_at", { ascending: false })
      .limit(dlLimit);

    if (dlListErr) {
      throw new Error(`Failed loading dead-letter rows: ${dlListErr.message}`);
    }

    snapshot.deadLetters = (dlRows ?? []).map((r) => ({
      id: String(r.id),
      operationType: r.operation_type as MediaCleanupOperationType,
      targetTable: (r.target_table as string | null) ?? null,
      storageProvider: r.storage_provider as "cloudinary" | "supabase",
      attempts: Number(r.attempts ?? 0),
      maxAttempts: Number(r.max_attempts ?? 5),
      lastError: r.last_error
        ? redactCloudinarySecrets(String(r.last_error)).slice(0, 300)
        : null,
      deadLetteredAt: (r.dead_lettered_at as string | null) ?? null,
      createdAt: String(r.created_at),
    }));
  }

  return snapshot;
}
