import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import {
  evaluateCloudinaryUploadGuard,
  getVerifiedCloudinaryUsage,
} from "@/lib/media/cloudinary-usage";
import { MEDIA_QUOTAS } from "@/lib/media/media-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request);
    if (!auth.ok) {
      return auth.response;
    }

    const usageResult = await getVerifiedCloudinaryUsage({ forceRefresh: false });
    const usageGuard = evaluateCloudinaryUploadGuard({
      usageResult,
      operation: "member_pending_upload",
      actorRole: auth.context.profile.role,
    });

    return NextResponse.json(
      {
        uploadAllowed: usageGuard.allowed,
        blockedReason: usageGuard.allowed
          ? null
          : usageGuard.blockedReason ??
            "Cloudinary media telemetry is currently unavailable.",
        warningMessage: usageGuard.warningMessage,
        quotaUsedBytes: auth.context.profile.storage_bytes_used,
        quotaLimitBytes: MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA,
        maxImagesPerPost: MEDIA_QUOTAS.MAX_IMAGES_PER_POST,
        maxFileBytes: MEDIA_QUOTAS.MAX_FILE_BYTES,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed checking upload status:", err);
    return NextResponse.json(
      { error: "Unable to check media upload availability." },
      { status: 500 }
    );
  }
}
