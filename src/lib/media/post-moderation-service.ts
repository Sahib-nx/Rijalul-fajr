import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  CLOUDINARY_GALLERY_FOLDER,
  destroyRemoteCloudinaryAsset,
  isCloudinaryConfigured,
  redactCloudinarySecrets,
} from "@/lib/media/cloudinary-client";
import { enqueueMediaCleanupJob } from "@/lib/media/media-cleanup";
import {
  PENDING_BUCKET,
  preparePostImageCloudinaryPromotion,
  type PromotionDeps,
  sha256Hex,
} from "@/lib/media/media-service";
import type { AccountStatus, PostImage, UserRole } from "@/lib/types/database";

export type ModerationDecision = "approved" | "rejected" | "removed";

export interface ModeratePostParams {
  postId: string;
  decision: ModerationDecision;
  reason?: string | null;
  moderatorId: string;
  moderatorRole: UserRole;
  moderatorStatus: AccountStatus;
}

export interface ModeratePostResult {
  error?: string;
  warning?: string;
  authorId?: string;
  approvedViaRpc?: boolean;
  promotedCount?: number;
}

export interface DeletePostParams {
  postId: string;
  actorUserId: string;
  actorRole: UserRole;
  actorStatus: AccountStatus;
}

export interface DeletePostResult {
  error?: string;
  deletedImmediatelyCount?: number;
  queuedCleanupCount?: number;
}

export interface PostModerationDeps {
  userSupabase: SupabaseClient;
  admin?: SupabaseClient | null;
  isCloudinaryConfigured?: () => boolean;
  promotionDeps?: PromotionDeps;
  destroyCloudinary?: typeof destroyRemoteCloudinaryAsset;
  removeSupabasePaths?: (
    bucket: "community-media-pending" | "community-media-public",
    paths: string[]
  ) => Promise<void>;
  enqueueCleanup?: typeof enqueueMediaCleanupJob;
  now?: () => Date;
}

interface StagedPromotion {
  imageId: string;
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
  reservationGeneration: number | null;
  sha256Hash: string;
  pendingStoragePath: string;
  pendingThumbnailPath: string;
}

interface DestroyedMediaRecord {
  imageId: string;
  storageProvider: "cloudinary" | "supabase";
  assetIdentifier: string;
  deliveryType: "authenticated" | "upload" | "supabase_bucket";
}

function isMissingRpcError(err: { code?: string; message?: string }): boolean {
  return (
    err.code === "PGRST202" ||
    err.code === "42883" ||
    /approve_post_with_cloudinary_media/i.test(err.message ?? "") &&
      /could not find|does not exist/i.test(err.message ?? "")
  );
}

function defaultRemoveSupabaseFn(client: SupabaseClient) {
  return async (
    bucket: "community-media-pending" | "community-media-public",
    paths: string[]
  ): Promise<void> => {
    const unique = [...new Set(paths.filter(Boolean))];
    if (unique.length === 0) return;
    const { error } = await client.storage.from(bucket).remove(unique);
    if (error && !/not found/i.test(error.message ?? "")) {
      throw new Error(error.message);
    }
  };
}

async function hasOtherPostImageReference(params: {
  db: SupabaseClient;
  postId: string;
  provider: "cloudinary" | "supabase";
  cloudinaryPublicId?: string | null;
  bucket?: string;
  objectPath?: string;
}): Promise<boolean> {
  if (params.provider === "cloudinary" && params.cloudinaryPublicId) {
    const [{ count: otherPostImgCount, error: piErr }, { count: assetCount, error: maErr }] =
      await Promise.all([
        params.db
          .from("post_images")
          .select("id", { count: "exact", head: true })
          .eq("cloudinary_public_id", params.cloudinaryPublicId)
          .neq("post_id", params.postId),
        params.db
          .from("media_assets")
          .select("id", { count: "exact", head: true })
          .eq("cloudinary_public_id", params.cloudinaryPublicId),
      ]);
    if (piErr) {
      throw new Error(`Reference check failed on post_images: ${piErr.message}`);
    }
    if (maErr && !/does not exist|could not find/i.test(maErr.message ?? "")) {
      throw new Error(`Reference check failed on media_assets: ${maErr.message}`);
    }
    return (otherPostImgCount ?? 0) > 0 || (assetCount ?? 0) > 0;
  }

  if (params.provider === "supabase" && params.bucket && params.objectPath) {
    const { count, error } = await params.db
      .from("post_images")
      .select("id", { count: "exact", head: true })
      .eq("storage_bucket", params.bucket)
      .neq("post_id", params.postId)
      .or(
        `storage_path.eq.${params.objectPath},thumbnail_path.eq.${params.objectPath}`
      );
    if (error) {
      throw new Error(`Reference check failed on post_images path: ${error.message}`);
    }
    return (count ?? 0) > 0;
  }

  return false;
}

async function compensateFailedPromotions(params: {
  staged: StagedPromotion[];
  postId: string;
  admin: SupabaseClient;
  enqueueFn: typeof enqueueMediaCleanupJob;
  reason: string;
}): Promise<{ enqueued: number; queueFailures: string[] }> {
  let enqueued = 0;
  const queueFailures: string[] = [];

  for (const item of params.staged) {
    // Never destroy or schedule deletion for pre-existing reused Cloudinary assets
    if (item.reusedExisting) {
      continue;
    }

    try {
      const referenced = await hasOtherPostImageReference({
        db: params.admin,
        postId: params.postId,
        provider: "cloudinary",
        cloudinaryPublicId: item.cloudinaryPublicId,
      });
      if (referenced) {
        continue;
      }

      const enq = await params.enqueueFn(
        {
          operationType: "delete_cloudinary_asset",
          targetTable: "post_images",
          targetRecordId: item.imageId,
          storageProvider: "cloudinary",
          assetIdentifier: item.cloudinaryPublicId,
          deliveryType: "authenticated",
          resourceType: "image",
          assetVersion: item.cloudinaryVersion,
          expectedSha256: item.sha256Hash,
          payload: {
            cleanupIntent: "failed_promotion_compensation",
            postId: params.postId,
            reservationGeneration: item.reservationGeneration,
            reason: params.reason,
          },
          lastError: params.reason,
        },
        params.admin
      );
      if (enq.queued) {
        enqueued += 1;
      } else {
        queueFailures.push(
          `${item.cloudinaryPublicId}: ${redactCloudinarySecrets(enq.error ?? "enqueue rejected")}`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown queue failure";
      queueFailures.push(`${item.cloudinaryPublicId}: ${redactCloudinarySecrets(msg)}`);
    }
  }

  return { enqueued, queueFailures };
}

async function enqueueDbReconciliationForDestroyedMedia(params: {
  destroyedAssets: DestroyedMediaRecord[];
  postId: string;
  admin: SupabaseClient | null;
  enqueueFn: typeof enqueueMediaCleanupJob;
  deleteParentPost?: boolean;
  moderationDecision?: "rejected" | "removed";
  moderationReason?: string | null;
  moderatorId?: string | null;
  dbErrorMessage: string;
}): Promise<{ reconciledQueued: number; reconcileFailures: string[] }> {
  let reconciledQueued = 0;
  const reconcileFailures: string[] = [];

  if (params.destroyedAssets.length === 0) {
    return { reconciledQueued, reconcileFailures };
  }

  if (!params.admin) {
    return {
      reconciledQueued: 0,
      reconcileFailures: ["SUPABASE_SERVICE_ROLE_KEY unavailable to record DB reconciliation."],
    };
  }

  for (const asset of params.destroyedAssets) {
    try {
      const enq = await params.enqueueFn(
        {
          operationType: "reconcile_post_image_cleanup",
          targetTable: "post_images",
          targetRecordId: asset.imageId,
          storageProvider: asset.storageProvider,
          assetIdentifier: asset.assetIdentifier,
          deliveryType: asset.deliveryType,
          resourceType: "image",
          remoteDeleted: true,
          dbReconciled: false,
          payload: {
            cleanupIntent: "post_media_deletion",
            postId: params.postId,
            deleteParentPost: Boolean(params.deleteParentPost),
            ...(params.moderationDecision
              ? {
                  moderationDecision: params.moderationDecision,
                  moderationReason: params.moderationReason ?? null,
                  moderatorId: params.moderatorId ?? null,
                }
              : {}),
          },
          lastError: redactCloudinarySecrets(params.dbErrorMessage),
        },
        params.admin
      );
      if (enq.queued) {
        reconciledQueued += 1;
      } else {
        reconcileFailures.push(
          `${asset.assetIdentifier}: ${redactCloudinarySecrets(enq.error ?? "enqueue failed")}`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown reconciliation error";
      reconcileFailures.push(`${asset.assetIdentifier}: ${redactCloudinarySecrets(msg)}`);
    }
  }

  return { reconciledQueued, reconcileFailures };
}

/**
 * Safely deletes or durably enqueues cleanup for all unreferenced remote media
 * attached to a post BEFORE removing DB metadata (so member quota is never
 * released prior to remote deletion or durable cleanup-queue ownership).
 */
async function cleanupPostMediaBeforeDbDelete(params: {
  postId: string;
  images: PostImage[];
  admin: SupabaseClient | null;
  userSupabase: SupabaseClient;
  destroyCloudinary: typeof destroyRemoteCloudinaryAsset;
  removeSupabasePaths: (
    bucket: "community-media-pending" | "community-media-public",
    paths: string[]
  ) => Promise<void>;
  enqueueFn: typeof enqueueMediaCleanupJob;
}): Promise<{
  error?: string;
  deletedImmediatelyCount: number;
  queuedCleanupCount: number;
  destroyedAssets: DestroyedMediaRecord[];
}> {
  const refReader = params.admin ?? params.userSupabase;
  let deletedImmediatelyCount = 0;
  let queuedCleanupCount = 0;
  const destroyedAssets: DestroyedMediaRecord[] = [];
  const unresolvedErrors: string[] = [];

  for (const img of params.images) {
    const isCloudinary =
      img.storage_provider === "cloudinary" || img.storage_bucket === "cloudinary";

    if (isCloudinary) {
      if (!img.cloudinary_public_id) {
        unresolvedErrors.push(
          `Image ${img.id} is marked Cloudinary without a cloudinary_public_id.`
        );
        continue;
      }
      if (!params.admin) {
        unresolvedErrors.push(
          "Service-role client is required to delete Cloudinary assets safely."
        );
        continue;
      }

      const externalRef = await hasOtherPostImageReference({
        db: refReader,
        postId: params.postId,
        provider: "cloudinary",
        cloudinaryPublicId: img.cloudinary_public_id,
      });
      if (externalRef) {
        continue;
      }

      const deliveryType =
        img.cloudinary_delivery_type === "upload" ? "upload" : "authenticated";

      try {
        await params.destroyCloudinary({
          publicId: img.cloudinary_public_id,
          deliveryType,
          resourceType: "image",
        });
        deletedImmediatelyCount += 1;
        destroyedAssets.push({
          imageId: img.id,
          storageProvider: "cloudinary",
          assetIdentifier: img.cloudinary_public_id,
          deliveryType,
        });
      } catch (destroyErr) {
        const destroyMsg = redactCloudinarySecrets(
          destroyErr instanceof Error ? destroyErr.message : "Cloudinary destroy failed."
        );
        try {
          const enq = await params.enqueueFn(
            {
              operationType: "delete_cloudinary_asset",
              targetTable: "post_images",
              targetRecordId: img.id,
              storageProvider: "cloudinary",
              assetIdentifier: img.cloudinary_public_id,
              deliveryType,
              resourceType: "image",
              assetVersion: img.cloudinary_version ?? null,
              expectedSha256: img.sha256_hash ?? null,
              payload: {
                cleanupIntent: "post_media_deletion",
                postId: params.postId,
              },
              lastError: destroyMsg,
            },
            params.admin
          );
          if (enq.queued) {
            queuedCleanupCount += 1;
          } else {
            unresolvedErrors.push(
              `Failed deleting ${img.cloudinary_public_id} (${destroyMsg}) and failed queuing durable cleanup (${redactCloudinarySecrets(enq.error ?? "unknown")}).`
            );
          }
        } catch (queueErr) {
          const qMsg = redactCloudinarySecrets(
            queueErr instanceof Error ? queueErr.message : "cleanup queue error"
          );
          unresolvedErrors.push(
            `Failed deleting ${img.cloudinary_public_id} (${destroyMsg}) and failed queuing durable cleanup (${qMsg}).`
          );
        }
      }
      continue;
    }

    // Legacy Supabase pending or public media pair
    const bucket =
      img.storage_bucket === "community-media-public"
        ? "community-media-public"
        : "community-media-pending";
    const candidatePaths = [...new Set([img.storage_path, img.thumbnail_path].filter(Boolean))] as string[];
    const unreferencedPaths: string[] = [];

    for (const objectPath of candidatePaths) {
      const stillReferenced = await hasOtherPostImageReference({
        db: refReader,
        postId: params.postId,
        provider: "supabase",
        bucket,
        objectPath,
      });
      if (!stillReferenced) {
        unreferencedPaths.push(objectPath);
      }
    }

    if (unreferencedPaths.length === 0) continue;

    if (bucket === "community-media-public" && !params.admin) {
      unresolvedErrors.push(
        "Service-role client is required to remove legacy public storage files safely."
      );
      continue;
    }

    try {
      await params.removeSupabasePaths(bucket, unreferencedPaths);
      deletedImmediatelyCount += unreferencedPaths.length;
      for (const objectPath of unreferencedPaths) {
        destroyedAssets.push({
          imageId: img.id,
          storageProvider: "supabase",
          assetIdentifier: `${bucket}:${objectPath}`,
          deliveryType: "supabase_bucket",
        });
      }
    } catch (rmErr) {
      const rmMsg = redactCloudinarySecrets(
        rmErr instanceof Error ? rmErr.message : "Supabase storage remove failed."
      );
      if (!params.admin) {
        unresolvedErrors.push(
          `Failed deleting ${bucket} files (${rmMsg}) without durable cleanup queue access.`
        );
        continue;
      }

      const opType =
        bucket === "community-media-public"
          ? "delete_public_supabase"
          : "delete_pending_supabase";

      for (const objectPath of unreferencedPaths) {
        try {
          const enq = await params.enqueueFn(
            {
              operationType: opType,
              targetTable: "post_images",
              targetRecordId: img.id,
              storageProvider: "supabase",
              assetIdentifier: `${bucket}:${objectPath}`,
              deliveryType: "supabase_bucket",
              payload: {
                cleanupIntent: "post_media_deletion",
                postId: params.postId,
              },
              lastError: rmMsg,
            },
            params.admin
          );
          if (enq.queued) {
            queuedCleanupCount += 1;
          } else {
            unresolvedErrors.push(
              `Failed removing ${bucket}:${objectPath} and failed queuing cleanup (${redactCloudinarySecrets(enq.error ?? "unknown")}).`
            );
          }
        } catch (qErr) {
          const qMsg = redactCloudinarySecrets(
            qErr instanceof Error ? qErr.message : "cleanup queue error"
          );
          unresolvedErrors.push(
            `Failed removing ${bucket}:${objectPath} and failed queuing cleanup (${qMsg}).`
          );
        }
      }
    }
  }

  if (unresolvedErrors.length > 0) {
    return {
      error: `Media cleanup failed without durable queue ownership; DB records and storage quota were preserved. Details: ${unresolvedErrors.join(" ")}`,
      deletedImmediatelyCount,
      queuedCleanupCount,
      destroyedAssets,
    };
  }

  return { deletedImmediatelyCount, queuedCleanupCount, destroyedAssets };
}

export async function moderatePostWithMedia(
  params: ModeratePostParams,
  deps: PostModerationDeps
): Promise<ModeratePostResult> {
  if (!params.moderatorId) {
    return { error: "Authentication required." };
  }
  if (params.moderatorStatus !== "active") {
    return { error: "Active moderator account status is required." };
  }
  if (
    params.moderatorRole !== "moderator" &&
    params.moderatorRole !== "super_admin"
  ) {
    return { error: "Moderator or super_admin authorization is required." };
  }

  const adminClient =
    deps.admin !== undefined
      ? deps.admin
      : hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : null;
  const enqueueFn = deps.enqueueCleanup ?? enqueueMediaCleanupJob;
  const destroyCloudinary = deps.destroyCloudinary ?? destroyRemoteCloudinaryAsset;
  const removeSupabase =
    deps.removeSupabasePaths ??
    defaultRemoveSupabaseFn(adminClient ?? deps.userSupabase);
  const now = (deps.now ?? (() => new Date()))();

  const { data: post, error: fetchErr } = await deps.userSupabase
    .from("posts")
    .select("*, images:post_images(*)")
    .eq("id", params.postId)
    .single();

  if (fetchErr || !post) {
    return { error: "Post not found." };
  }

  const images = ((post.images ?? []) as PostImage[])
    .slice()
    .sort((a, b) => a.display_order - b.display_order);

  if (params.decision === "approved") {
    if (post.status !== "pending") {
      return { error: `Only pending posts may be approved (current status: ${post.status}).` };
    }

    if (
      post.author_id === params.moderatorId &&
      params.moderatorRole !== "super_admin"
    ) {
      return {
        error:
          "Moderators cannot approve their own submissions. Another moderator must review it.",
      };
    }

    const pendingImages = images.filter(
      (img) =>
        (img.storage_provider ?? "supabase") === "supabase" &&
        img.storage_bucket === PENDING_BUCKET
    );

    // Reject inconsistent state where a pending post has unapproved non-pending/non-legacy records
    const invalidPendingImg = images.find(
      (img) =>
        img.storage_bucket === "cloudinary" || img.storage_provider === "cloudinary"
    );
    if (invalidPendingImg) {
      return {
        error: `Unexpected pre-promoted Cloudinary state on pending image ${invalidPendingImg.id}.`,
      };
    }

    // Text-only or legacy public Supabase-only posts do not require Cloudinary telemetry or config
    if (pendingImages.length === 0) {
      if (adminClient) {
        const { error: rpcErr } = await adminClient.rpc(
          "approve_post_with_cloudinary_media",
          {
            p_post_id: params.postId,
            p_moderator_id: params.moderatorId,
            p_reason: params.reason?.trim() || null,
            p_media_updates: [],
          }
        );

        if (!rpcErr) {
          return {
            authorId: post.author_id as string,
            approvedViaRpc: true,
            promotedCount: 0,
          };
        }

        if (!isMissingRpcError(rpcErr)) {
          return { error: redactCloudinarySecrets(rpcErr.message) };
        }
      }

      // Pre-0014 fallback strictly for text-only or legacy-public posts with zero pending images.
      // Check affected rows atomically via conditional status filter to avoid duplicate logs/notifications.
      const { data: updatedRows, error: updErr } = await deps.userSupabase
        .from("posts")
        .update({
          status: "approved",
          moderation_reason: params.reason?.trim() || null,
          moderated_by: params.moderatorId,
          moderated_at: now.toISOString(),
          published_at: now.toISOString(),
        })
        .eq("id", params.postId)
        .eq("status", "pending")
        .select("id");

      if (updErr) return { error: updErr.message };
      if (!updatedRows || updatedRows.length !== 1) {
        return {
          error:
            "Post is no longer pending approval (it may have already been moderated by another reviewer).",
        };
      }

      return {
        authorId: post.author_id as string,
        approvedViaRpc: false,
        promotedCount: 0,
      };
    }

    // Pending images present: must promote ALL atomically into Cloudinary authenticated storage
    if (!adminClient) {
      return {
        error:
          "SUPABASE_SERVICE_ROLE_KEY is required to verify, promote, and atomically publish pending photographs.",
      };
    }

    const cloudConfigured = deps.isCloudinaryConfigured
      ? deps.isCloudinaryConfigured()
      : isCloudinaryConfigured();
    if (!cloudConfigured) {
      return {
        error:
          "Cloudinary server credentials are required to promote pending photographs. Post remains pending.",
      };
    }

    const acquiredReservations: Array<{
      imageId: string;
      publicId: string;
      reservationToken: string;
      generation: number;
    }> = [];

    const releaseAllReservations = async () => {
      for (const r of acquiredReservations) {
        await adminClient
          .rpc("release_media_promotion_reservation", {
            p_cloudinary_public_id: r.publicId,
            p_reservation_token: r.reservationToken,
          })
          .then(
            () => undefined,
            () => undefined
          );
      }
    };

    const staged: StagedPromotion[] = [];

    try {
      // Acquire durable promotion leases concurrently for EVERY pending image before touching Cloudinary
      const reservationChecks = await Promise.all(
        pendingImages.map(async (img) => {
          const expectedPublicId = `${CLOUDINARY_GALLERY_FOLDER}/${params.postId}_${img.id}`;
          const { data: resvRaw, error: resvErr } = await adminClient.rpc(
            "acquire_media_promotion_reservation",
            {
              p_cloudinary_public_id: expectedPublicId,
              p_post_id: params.postId,
              p_image_id: img.id,
              p_moderator_id: params.moderatorId,
              p_ttl_seconds: 300,
            }
          );

          if (resvErr) {
            throw new Error(
              `Failed acquiring promotion reservation: ${redactCloudinarySecrets(resvErr.message)}`
            );
          }

          const resvFirst = Array.isArray(resvRaw) ? resvRaw[0] : resvRaw;
          const unwrappedResv =
            resvFirst &&
            typeof resvFirst === "object" &&
            "acquire_media_promotion_reservation" in resvFirst
              ? (resvFirst as Record<string, unknown>).acquire_media_promotion_reservation
              : resvFirst;
          const resvObj = unwrappedResv as {
            acquired?: boolean;
            reservation_token?: string;
            generation?: number;
          } | null;

          return {
            img,
            expectedPublicId,
            resvObj,
          };
        })
      );

      for (const item of reservationChecks) {
        if (!item.resvObj?.acquired || !item.resvObj.reservation_token) {
          return {
            error:
              "Another approval attempt currently holds a promotion lock for this post. Please wait briefly and retry.",
          };
        }
        acquiredReservations.push({
          imageId: item.img.id,
          publicId: item.expectedPublicId,
          reservationToken: item.resvObj.reservation_token,
          generation: Number(item.resvObj.generation) || 1,
        });
      }

      try {
        const promoResults = await Promise.allSettled(
          pendingImages.map(async (img) => {
            if (!img.storage_path || !img.thumbnail_path || !img.sha256_hash) {
              throw new Error(
                `Pending image ${img.id} is missing storage path or SHA-256 metadata.`
              );
            }

            const resv = acquiredReservations.find((r) => r.imageId === img.id);
            const promoted = await preparePostImageCloudinaryPromotion(
              {
                id: img.id,
                post_id: img.post_id,
                uploader_id: img.uploader_id,
                storage_bucket: img.storage_bucket,
                storage_path: img.storage_path,
                thumbnail_path: img.thumbnail_path,
                sha256_hash: img.sha256_hash,
              },
              {
                ...(deps.promotionDeps ?? {}),
                isConfigured: deps.isCloudinaryConfigured,
                usageDeps:
                  deps.promotionDeps?.usageDeps ?? {
                    admin: adminClient,
                    now: () => now,
                  },
              }
            );

            return {
              imageId: promoted.imageId,
              cloudinaryPublicId: promoted.cloudinaryPublicId,
              cloudinaryDeliveryType: "authenticated" as const,
              cloudinaryVersion: promoted.cloudinaryVersion,
              cloudinaryFormat: promoted.cloudinaryFormat,
              cloudinaryMasterBytes: promoted.cloudinaryMasterBytes,
              cloudinaryDerivedBytes: promoted.cloudinaryDerivedBytes,
              cloudinaryEagerTransform: promoted.cloudinaryEagerTransform,
              width: promoted.width,
              height: promoted.height,
              reusedExisting: promoted.reusedExisting,
              reservationGeneration: resv?.generation ?? null,
              sha256Hash: img.sha256_hash || sha256Hex(Buffer.alloc(0)),
              pendingStoragePath: img.storage_path,
              pendingThumbnailPath: img.thumbnail_path,
            };
          })
        );

        let firstPromoFailure: unknown = null;
        for (const outcome of promoResults) {
          if (outcome.status === "fulfilled") {
            staged.push(outcome.value);
          } else if (firstPromoFailure === null) {
            firstPromoFailure = outcome.reason;
          }
        }
        if (firstPromoFailure !== null) {
          throw firstPromoFailure;
        }
      } catch (promoErr) {
        const promoMsg = redactCloudinarySecrets(
          promoErr instanceof Error
            ? promoErr.message
            : "Pending photograph promotion failed."
        );
        const comp = await compensateFailedPromotions({
          staged,
          postId: params.postId,
          admin: adminClient,
          enqueueFn,
          reason: `Pre-RPC partial promotion abort: ${promoMsg}`,
        });
        const orphanSuffix =
          comp.queueFailures.length > 0
            ? ` Additionally, durable cleanup enqueueing failed for: ${comp.queueFailures.join("; ")}.`
            : "";

        return {
          error: `Approval aborted cleanly; post remains pending with no photos exposed. ${promoMsg}${orphanSuffix}`,
        };
      }

      // All pending images succeeded Cloudinary upload + Admin API verification;
      // execute single atomic database RPC commit (never mutating file_size_bytes).
      const mediaUpdatesPayload = staged.map((item) => ({
        image_id: item.imageId,
        cloudinary_public_id: item.cloudinaryPublicId,
        cloudinary_delivery_type: item.cloudinaryDeliveryType,
        cloudinary_version: item.cloudinaryVersion,
        cloudinary_format: item.cloudinaryFormat,
        cloudinary_master_bytes: item.cloudinaryMasterBytes,
        cloudinary_derived_bytes: item.cloudinaryDerivedBytes,
        cloudinary_eager_transform: item.cloudinaryEagerTransform,
        width: item.width,
        height: item.height,
      }));

      const { error: rpcErr } = await adminClient.rpc(
        "approve_post_with_cloudinary_media",
        {
          p_post_id: params.postId,
          p_moderator_id: params.moderatorId,
          p_reason: params.reason?.trim() || null,
          p_media_updates: mediaUpdatesPayload,
        }
      );

      if (rpcErr) {
        const rpcMsg = redactCloudinarySecrets(
          rpcErr.message ?? "Atomic approval RPC failed."
        );
        const comp = await compensateFailedPromotions({
          staged,
          postId: params.postId,
          admin: adminClient,
          enqueueFn,
          reason: `Atomic RPC failure compensation: ${rpcMsg}`,
        });
        const orphanSuffix =
          comp.queueFailures.length > 0
            ? ` Durable cleanup enqueueing also failed for: ${comp.queueFailures.join("; ")}.`
            : "";

        return {
          error: `Post remains pending because publication did not commit atomically: ${rpcMsg}${orphanSuffix}`,
        };
      }
    } finally {
      await releaseAllReservations();
    }

    // Database transaction committed cleanly: NOW delete original pending Supabase objects safely.
    const pendingCleanupWarnings: string[] = [];
    for (const item of staged) {
      const rawPaths = [
        ...new Set(
          [item.pendingStoragePath, item.pendingThumbnailPath].filter(Boolean)
        ),
      ];
      const safeToDelete: string[] = [];
      for (const p of rawPaths) {
        try {
          const referencedPending = await hasOtherPostImageReference({
            db: adminClient,
            postId: params.postId,
            provider: "supabase",
            bucket: PENDING_BUCKET,
            objectPath: p,
          });
          if (!referencedPending) {
            safeToDelete.push(p);
          }
        } catch {
          // Conservatively enqueue check/delete if ref query fails
          safeToDelete.push(p);
        }
      }

      if (safeToDelete.length === 0) continue;

      try {
        await removeSupabase(PENDING_BUCKET, safeToDelete);
      } catch (rmErr) {
        const rmMsg = redactCloudinarySecrets(
          rmErr instanceof Error ? rmErr.message : "Pending delete failed."
        );
        for (const objectPath of safeToDelete) {
          try {
            const enq = await enqueueFn(
              {
                operationType: "delete_pending_supabase",
                targetTable: "post_images",
                targetRecordId: item.imageId,
                storageProvider: "supabase",
                assetIdentifier: `${PENDING_BUCKET}:${objectPath}`,
                deliveryType: "supabase_bucket",
                lastError: rmMsg,
              },
              adminClient
            );
            if (!enq.queued) {
              pendingCleanupWarnings.push(
                `${objectPath} (${redactCloudinarySecrets(enq.error ?? "queue failed")})`
              );
            }
          } catch (qErr) {
            pendingCleanupWarnings.push(
              `${objectPath} (${redactCloudinarySecrets(qErr instanceof Error ? qErr.message : "queue failed")})`
            );
          }
        }
      }
    }

    return {
      authorId: post.author_id as string,
      approvedViaRpc: true,
      promotedCount: staged.length,
      ...(pendingCleanupWarnings.length > 0
        ? {
            warning: `Post approved, but pending Supabase cleanup needs manual attention for: ${pendingCleanupWarnings.join(", ")}`,
          }
        : {}),
    };
  }

  // Rejection or Moderator Removal:
  // Remote deletion or durable queue ownership MUST succeed before post_images deletion / quota release.
  let destroyedForPost: DestroyedMediaRecord[] = [];
  if (images.length > 0) {
    const cleanupRes = await cleanupPostMediaBeforeDbDelete({
      postId: params.postId,
      images,
      admin: adminClient,
      userSupabase: deps.userSupabase,
      destroyCloudinary,
      removeSupabasePaths: removeSupabase,
      enqueueFn,
    });
    destroyedForPost = cleanupRes.destroyedAssets;

    if (cleanupRes.error) {
      return { error: cleanupRes.error };
    }

    const dbWriter = adminClient ?? deps.userSupabase;
    const { error: delImgsErr } = await dbWriter
      .from("post_images")
      .delete()
      .eq("post_id", params.postId);

    if (delImgsErr) {
      const rec = await enqueueDbReconciliationForDestroyedMedia({
        destroyedAssets: destroyedForPost,
        postId: params.postId,
        admin: adminClient,
        enqueueFn,
        moderationDecision: params.decision,
        moderationReason: params.reason?.trim() || null,
        moderatorId: params.moderatorId,
        dbErrorMessage: delImgsErr.message,
      });
      const recNote =
        rec.reconcileFailures.length > 0
          ? ` Durable DB reconciliation also failed for: ${rec.reconcileFailures.join("; ")}.`
          : rec.reconciledQueued > 0
          ? " Durable DB reconciliation has been queued to clear stale references and release quota."
          : "";
      return { error: `Failed clearing image metadata: ${delImgsErr.message}${recNote}` };
    }
  }

  const { error: statusErr } = await deps.userSupabase
    .from("posts")
    .update({
      status: params.decision,
      moderation_reason: params.reason?.trim() || null,
      moderated_by: params.moderatorId,
      moderated_at: now.toISOString(),
    })
    .eq("id", params.postId);

  if (statusErr) {
    if (destroyedForPost.length > 0) {
      await enqueueDbReconciliationForDestroyedMedia({
        destroyedAssets: destroyedForPost,
        postId: params.postId,
        admin: adminClient,
        enqueueFn,
        moderationDecision: params.decision,
        moderationReason: params.reason?.trim() || null,
        moderatorId: params.moderatorId,
        dbErrorMessage: statusErr.message,
      });
    }
    return { error: statusErr.message };
  }

  return {
    authorId: post.author_id as string,
    approvedViaRpc: false,
    promotedCount: 0,
  };
}

export async function deleteMemberPostWithMedia(
  params: DeletePostParams,
  deps: PostModerationDeps
): Promise<DeletePostResult> {
  if (!params.actorUserId) {
    return { error: "Authentication required." };
  }
  if (params.actorStatus !== "active") {
    return { error: "Active member account status is required." };
  }

  const adminClient =
    deps.admin !== undefined
      ? deps.admin
      : hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : null;
  const enqueueFn = deps.enqueueCleanup ?? enqueueMediaCleanupJob;
  const destroyCloudinary = deps.destroyCloudinary ?? destroyRemoteCloudinaryAsset;
  const removeSupabase =
    deps.removeSupabasePaths ??
    defaultRemoveSupabaseFn(adminClient ?? deps.userSupabase);

  const { data: post } = await deps.userSupabase
    .from("posts")
    .select("id, author_id, images:post_images(*)")
    .eq("id", params.postId)
    .single();

  const isModOrAdmin =
    params.actorRole === "moderator" || params.actorRole === "super_admin";
  if (!post || (post.author_id !== params.actorUserId && !isModOrAdmin)) {
    return { error: "Not authorized to delete this post." };
  }

  const images = (post.images ?? []) as PostImage[];

  let deletedImmediatelyCount = 0;
  let queuedCleanupCount = 0;
  let destroyedAssets: DestroyedMediaRecord[] = [];

  if (images.length > 0) {
    const cleanupRes = await cleanupPostMediaBeforeDbDelete({
      postId: params.postId,
      images,
      admin: adminClient,
      userSupabase: deps.userSupabase,
      destroyCloudinary,
      removeSupabasePaths: removeSupabase,
      enqueueFn,
    });
    deletedImmediatelyCount = cleanupRes.deletedImmediatelyCount;
    queuedCleanupCount = cleanupRes.queuedCleanupCount;
    destroyedAssets = cleanupRes.destroyedAssets;

    if (cleanupRes.error) {
      return {
        error: cleanupRes.error,
        deletedImmediatelyCount,
        queuedCleanupCount,
      };
    }
  }

  const dbWriter = adminClient ?? deps.userSupabase;
  const { error: delErr } = await dbWriter
    .from("posts")
    .delete()
    .eq("id", params.postId);

  if (delErr) {
    const rec = await enqueueDbReconciliationForDestroyedMedia({
      destroyedAssets,
      postId: params.postId,
      admin: adminClient,
      enqueueFn,
      deleteParentPost: true,
      dbErrorMessage: delErr.message,
    });
    const recNote =
      rec.reconcileFailures.length > 0
        ? ` Durable DB reconciliation also failed for: ${rec.reconcileFailures.join("; ")}.`
        : rec.reconciledQueued > 0
        ? " Durable DB reconciliation has been queued to clear stale references and release quota."
        : "";
    return {
      error: `${delErr.message}${recNote}`,
      deletedImmediatelyCount,
      queuedCleanupCount: queuedCleanupCount + rec.reconciledQueued,
    };
  }

  return {
    deletedImmediatelyCount,
    queuedCleanupCount,
  };
}
