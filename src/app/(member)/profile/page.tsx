import React from "react";
import type { Metadata } from "next";
import { ShieldCheck, Settings, PenSquare, HardDrive } from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { getUserOwnPosts } from "@/lib/data/community";
import { MEDIA_QUOTAS } from "@/lib/media/media-service";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { MemberSubmissionsList } from "@/components/community/MemberSubmissionsList";

export const metadata: Metadata = {
  title: "Member Profile",
  robots: { index: false, follow: false },
};

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const session = await getSessionContext();
  if (!session) {
    redirect("/auth/login?redirectTo=/profile");
  }

  const sp = await searchParams;
  const posts = await getUserOwnPosts(session.userId);
  const { profile } = session;

  const usedMb = (profile.storage_bytes_used / (1024 * 1024)).toFixed(2);
  const quotaMb = (
    MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA /
    (1024 * 1024)
  ).toFixed(0);
  const quotaPercent = Math.min(
    100,
    Math.round(
      (profile.storage_bytes_used / MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA) * 100
    )
  );

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-8">
        {sp.notice === "account-restricted" && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Your account is currently not active for posting. Please contact an
            administrator for assistance.
          </div>
        )}

        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="forest">{profile.role.replace("_", " ")}</Badge>
              {profile.district && <Badge tone="sage">{profile.district}</Badge>}
              {profile.is_minor_managed && (
                <Badge tone="gold">
                  <ShieldCheck className="h-3 w-3" />
                  Guardian-Managed Youth Account
                </Badge>
              )}
            </div>

            <h1 className="font-serif text-3xl font-semibold text-[#183D32]">
              {profile.display_name}
            </h1>
            {profile.bio && (
              <p className="text-sm text-[#4D5E57] max-w-xl leading-relaxed">
                {profile.bio}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5">
            <ButtonLink href="/settings" variant="outline" size="sm">
              <Settings className="h-4 w-4" />
              Settings
            </ButtonLink>
            <ButtonLink href="/community/create" size="sm">
              <PenSquare className="h-4 w-4" />
              New Post
            </ButtonLink>
          </div>
        </div>

        {/* Storage Quota Card */}
        <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#183D32]">
            <span className="inline-flex items-center gap-1.5">
              <HardDrive className="h-4 w-4 text-[#C6A66A]" />
              Media Upload Quota
            </span>
            <span>
              {usedMb} MB / {quotaMb} MB ({quotaPercent}%)
            </span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#DCE6DE]">
            <div
              className="h-full rounded-full bg-[#183D32] transition-all"
              style={{ width: `${quotaPercent}%` }}
            />
          </div>
        </div>

        {/* Member Submissions */}
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Your Submissions &amp; Moderation Status
          </h2>

          <MemberSubmissionsList posts={posts} />
        </section>
      </div>
    </div>
  );
}
