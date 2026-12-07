import { ApiHttpError } from "@/lib/api-client";
import { getErrorMessage } from "@/lib/format";

export type UploadPreflightStatus =
  | "checking"
  | "error"
  | "blocked"
  | "ready"
  | "unavailable";

export interface UploadPreflightState {
  status: UploadPreflightStatus;
  canPickPhotos: boolean;
  canSubmitPhotos: boolean;
  reason: string | null;
  shouldShowRetry: boolean;
}

export interface UploadStatusSnapshot {
  uploadAllowed: boolean;
  blockedReason: string | null;
  warningMessage: string | null;
}

export function formatCreatePostError(
  err: unknown,
  fallback = "Unable to complete request. Please try again."
): string {
  if (err instanceof ApiHttpError) {
    if (
      err.category === "config" ||
      err.category === "auth_refresh" ||
      err.category === "timeout" ||
      err.category === "http" ||
      err.category === "network"
    ) {
      return err.message;
    }
  }
  return getErrorMessage(err, fallback);
}

/**
 * Resolves whether photo selection & upload should be enabled from the
 * `/api/media/upload-status` pre-flight query. Never defaults to allowed on
 * loading or error states.
 */
export function resolveUploadPreflightState(input: {
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  data?: UploadStatusSnapshot | null;
}): UploadPreflightState {
  if (input.isLoading) {
    return {
      status: "checking",
      canPickPhotos: false,
      canSubmitPhotos: false,
      reason: "Checking photo upload availability...",
      shouldShowRetry: false,
    };
  }

  if (input.isError) {
    return {
      status: "error",
      canPickPhotos: false,
      canSubmitPhotos: false,
      reason: formatCreatePostError(
        input.error,
        "Unable to verify photo upload availability. You can retry or submit a text-only post."
      ),
      shouldShowRetry: true,
    };
  }

  if (!input.data) {
    return {
      status: "unavailable",
      canPickPhotos: false,
      canSubmitPhotos: false,
      reason:
        "Photo upload availability has not been confirmed. Retry the check or submit a text-only post.",
      shouldShowRetry: true,
    };
  }

  if (!input.data.uploadAllowed) {
    return {
      status: "blocked",
      canPickPhotos: false,
      canSubmitPhotos: false,
      reason:
        input.data.blockedReason ??
        "Photo uploads are currently paused. You can still submit a text-only post.",
      shouldShowRetry: false,
    };
  }

  return {
    status: "ready",
    canPickPhotos: true,
    canSubmitPhotos: true,
    reason: input.data.warningMessage ?? null,
    shouldShowRetry: false,
  };
}

export type SubmitCreatePostResult =
  | {
      outcome: "published";
      postId: string;
      uploadedCount: number;
    }
  | {
      outcome: "preflight_blocked";
      message: string;
    }
  | {
      outcome: "upload_failed_rolled_back";
      error: unknown;
      message: string;
    }
  | {
      outcome: "upload_failed_draft_kept";
      postId: string;
      failedIndex: number;
      uploadedIndices: number[];
      error: unknown;
      rollbackFailed: boolean;
      message: string;
    };

/**
 * Coordinates pending post creation and optional photo uploads so that:
 * - Text-only posts succeed even when media pre-flight checks fail/block.
 * - Photo posts fail fast BEFORE creating a pending DB row if pre-flight is not ready.
 * - Images upload concurrently (bounded by MAX_IMAGES_PER_POST = 2) with per-index tracking.
 * - If zero photos succeeded on a brand-new post, the empty pending row is rolled back
 *   instead of leaving an unexplained orphaned pending post.
 */
export async function submitCreatePostFlow<TImage>(params: {
  images: TImage[];
  preflight: UploadPreflightState;
  existingFailedPostId: string | null;
  existingFailedUploadIndex: number;
  existingUploadedIndices?: number[];
  createPendingPost: () => Promise<{ id: string }>;
  uploadImage: (postId: string, image: TImage, index: number) => Promise<void>;
  rollbackEmptyPendingPost: (postId: string) => Promise<void>;
  onUploadProgress?: (current: number, total: number) => void;
}): Promise<SubmitCreatePostResult> {
  const { images, preflight, existingFailedPostId, existingFailedUploadIndex } =
    params;

  // Text-only submissions bypass media pre-flight blocks cleanly
  if (images.length === 0) {
    const postId = existingFailedPostId ?? (await params.createPendingPost()).id;
    return {
      outcome: "published",
      postId,
      uploadedCount: 0,
    };
  }

  if (!existingFailedPostId && !preflight.canSubmitPhotos) {
    return {
      outcome: "preflight_blocked",
      message:
        preflight.reason ??
        "Photo uploads cannot be verified right now. Retry the check or remove photos to submit text-only.",
    };
  }

  const createdFreshPost = !existingFailedPostId;
  const targetPostId =
    existingFailedPostId ?? (await params.createPendingPost()).id;

  const uploadedSet = new Set<number>(
    params.existingUploadedIndices ??
      (createdFreshPost
        ? []
        : Array.from({ length: existingFailedUploadIndex }, (_, idx) => idx))
  );
  const pendingIndices = images
    .map((_, idx) => idx)
    .filter((idx) => !uploadedSet.has(idx));

  let completedInRun = uploadedSet.size;
  params.onUploadProgress?.(
    Math.min(completedInRun + 1, images.length),
    images.length
  );

  const results = await Promise.all(
    pendingIndices.map(async (idx) => {
      try {
        await params.uploadImage(targetPostId, images[idx], idx);
        uploadedSet.add(idx);
        completedInRun++;
        params.onUploadProgress?.(completedInRun, images.length);
        return { idx, ok: true as const };
      } catch (err) {
        return { idx, ok: false as const, error: err };
      }
    })
  );

  const firstFailure = results.find((r) => !r.ok);
  if (firstFailure && !firstFailure.ok) {
    const message = formatCreatePostError(
      firstFailure.error,
      "Photo upload could not be completed."
    );
    const uploadedIndices = Array.from(uploadedSet).sort((a, b) => a - b);

    // If zero photos were uploaded on a newly created post, roll back the empty row
    if (createdFreshPost && uploadedIndices.length === 0) {
      try {
        await params.rollbackEmptyPendingPost(targetPostId);
        return {
          outcome: "upload_failed_rolled_back",
          error: firstFailure.error,
          message,
        };
      } catch {
        return {
          outcome: "upload_failed_draft_kept",
          postId: targetPostId,
          failedIndex: firstFailure.idx,
          uploadedIndices: [],
          error: firstFailure.error,
          rollbackFailed: true,
          message,
        };
      }
    }

    return {
      outcome: "upload_failed_draft_kept",
      postId: targetPostId,
      failedIndex: firstFailure.idx,
      uploadedIndices,
      error: firstFailure.error,
      rollbackFailed: false,
      message,
    };
  }

  return {
    outcome: "published",
    postId: targetPostId,
    uploadedCount: images.length,
  };
}
