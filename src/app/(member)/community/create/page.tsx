import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireActiveMember } from "@/lib/auth/session";
import { getCachedAllActiveChapters } from "@/lib/data/public";
import { isDevPreviewEnabled, DEV_PREVIEW_CHAPTERS } from "@/lib/data/dev-preview";
import {
  evaluateCloudinaryUploadGuard,
  getVerifiedCloudinaryUsage,
} from "@/lib/media/cloudinary-usage";
import { MEDIA_QUOTAS } from "@/lib/media/media-service";
import { PostComposer } from "@/components/community/PostComposer";

export const metadata: Metadata = {
  title: "Share Activity",
};

export default async function CreatePostPage({
  searchParams,
}: {
  searchParams: Promise<{ chapter?: string; masjid?: string }>;
}) {
  const session = await requireActiveMember("/community/create");
  const params = await searchParams;
  const [{ chapters: liveChapters, hasError }, usageResult] = await Promise.all([
    getCachedAllActiveChapters(),
    getVerifiedCloudinaryUsage({ forceRefresh: false }),
  ]);

  const usageGuard = evaluateCloudinaryUploadGuard({
    usageResult,
    operation: "member_pending_upload",
    actorRole: session.profile.role,
  });

  const usePreview = liveChapters.length === 0 && hasError && isDevPreviewEnabled();
  const chapters = usePreview ? DEV_PREVIEW_CHAPTERS : liveChapters;
  const isPreview = usePreview;

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 space-y-6">
        <Link
          href="/community"
          className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to community feed
        </Link>

        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-9 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
            New Submission
          </p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
            Share a Community Activity
          </h1>
          <p className="mt-2 text-sm text-[#4D5E57] mb-6">
            Share reflections or approved photographs from your local Masjid.
          </p>

          <PostComposer
            chapters={isPreview ? [] : chapters}
            defaultChapterId={params.masjid ?? params.chapter ?? ""}
            mediaUploadBlockedReason={
              usageGuard.allowed
                ? null
                : usageGuard.blockedReason ??
                  "Cloudinary media telemetry is currently unavailable."
            }
            mediaUsageWarning={usageGuard.warningMessage}
            memberQuotaUsedBytes={session.profile.storage_bytes_used}
            memberQuotaLimitBytes={MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA}
          />
        </div>
      </div>
    </div>
  );
}
