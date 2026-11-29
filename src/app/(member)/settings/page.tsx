import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireActiveMember } from "@/lib/auth/session";
import { getCachedAllActiveChapters } from "@/lib/data/public";
import { DEV_PREVIEW_CHAPTERS, isDevPreviewEnabled } from "@/lib/data/dev-preview";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signOutAction } from "@/app/auth/actions";
import { ProfileSettingsForm } from "@/components/community/ProfileSettingsForm";
import { ChapterJoinButton } from "@/components/community/ChapterJoinButton";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import type { JoinRequestItem } from "@/lib/types/database";

export const metadata: Metadata = {
  title: "Account Settings",
  robots: { index: false, follow: false },
};

const REQUEST_STATUS_BADGE: Record<
  JoinRequestItem["status"],
  { tone: "warning" | "success" | "danger"; label: string }
> = {
  pending: { tone: "warning", label: "Pending Review" },
  approved: { tone: "success", label: "Approved" },
  rejected: { tone: "danger", label: "Rejected" },
};

export default async function SettingsPage() {
  const session = await requireActiveMember("/settings");
  const [{ chapters: liveChapters, hasError }, supabase] = await Promise.all([
    getCachedAllActiveChapters(),
    createSupabaseServerClient(),
  ]);
  const usePreview =
    liveChapters.length === 0 && hasError && isDevPreviewEnabled();
  const chapters = usePreview ? DEV_PREVIEW_CHAPTERS : liveChapters;
  const isPreview = usePreview;

  let joinedSet = new Set<string>();
  let myRequests: JoinRequestItem[] = [];

  if (supabase) {
    const [
      { data: membershipRows, error: memErr },
      { data: requestRows, error: reqErr },
    ] = await Promise.all([
      supabase
        .from("chapter_members")
        .select("chapter_id")
        .eq("profile_id", session.userId),
      supabase
        .from("join_requests")
        .select("*")
        .eq("applicant_id", session.userId)
        .order("created_at", { ascending: false }),
    ]);

    if (memErr || reqErr) {
      throw new Error(
        `Unable to load your settings: ${memErr?.message ?? reqErr?.message}`
      );
    }

    joinedSet = new Set(
      (membershipRows ?? []).map((r) => r.chapter_id as string)
    );
    myRequests = (requestRows ?? []) as JoinRequestItem[];
  }

  const chapterById = new Map(chapters.map((c) => [c.id, c]));
  const joinedChapters = chapters.filter((c) => joinedSet.has(c.id));

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="flex items-center justify-between border-b border-[#183D32]/10 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
              Account
            </p>
            <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
              Settings
            </h1>
          </div>

          <form action={signOutAction}>
            <Button type="submit" variant="outline" size="sm">
              Sign Out
            </Button>
          </form>
        </div>

        <section className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32] mb-5">
            Profile Details
          </h2>
          <ProfileSettingsForm profile={session.profile} />
        </section>

        <section className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                My Chapter Memberships
              </h2>
              <p className="text-sm text-[#4D5E57]">
                Chapters you have been approved to join. Their updates appear in
                your &ldquo;My Chapter&rdquo; feed.
              </p>
            </div>
            <ButtonLink href="/chapters" variant="outline" size="sm">
              Browse Chapters
            </ButtonLink>
          </div>

          {isPreview || joinedChapters.length === 0 ? (
            <div className="rounded-2xl border border-[#183D32]/10 bg-[#F3F1E8]/60 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-sm text-[#4D5E57]">
                You are not enrolled in a chapter yet. Submit an application to
                join a local chapter.
              </p>
              <ButtonLink href="/join" size="sm">
                Apply to Join
              </ButtonLink>
            </div>
          ) : (
            <div className="divide-y divide-[#183D32]/10">
              {joinedChapters.map((chapter) => (
                <div
                  key={chapter.id}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-4"
                >
                  <div>
                    <Link
                      href={`/chapters/${chapter.slug}`}
                      className="text-sm font-semibold text-[#183D32] hover:underline underline-offset-4"
                    >
                      {chapter.name}
                    </Link>
                    <p className="text-xs text-[#4D5E57]">
                      {chapter.area}, {chapter.district}
                    </p>
                  </div>
                  <ChapterJoinButton
                    chapterId={chapter.id}
                    initialJoined={true}
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        <section
          id="applications"
          className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 space-y-4 scroll-mt-24"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                My Chapter &amp; Join Applications
              </h2>
              <p className="text-sm text-[#4D5E57]">
                Track approval status for your submitted requests. Approved
                chapter requests enrol you automatically.
              </p>
            </div>
            <ButtonLink href="/join" size="sm">
              New Application
            </ButtonLink>
          </div>

          {myRequests.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">
              You have not submitted any chapter or membership applications yet.
            </p>
          ) : (
            <div className="space-y-3">
              {myRequests.map((req) => {
                const statusInfo = REQUEST_STATUS_BADGE[req.status];
                const targetChapter = req.chapter_id
                  ? chapterById.get(req.chapter_id)
                  : undefined;

                return (
                  <div
                    key={req.id}
                    className="rounded-2xl border border-[#183D32]/10 bg-[#F3F1E8]/55 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={statusInfo.tone}>
                          {statusInfo.label}
                        </Badge>
                        <Badge tone="gold">
                          {req.request_type.replace("_", " ")}
                        </Badge>
                        <span className="text-sm font-semibold text-[#183D32]">
                          {targetChapter?.name ??
                            req.proposed_chapter_name ??
                            "General Chapter Enquiry"}
                        </span>
                      </div>
                      <span className="text-xs text-[#4D5E57]">
                        Submitted{" "}
                        {new Intl.DateTimeFormat("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }).format(new Date(req.created_at))}
                      </span>
                    </div>

                    <p className="text-xs text-[#4D5E57]">
                      {req.area}, {req.district}
                    </p>

                    {req.status === "approved" && targetChapter && (
                      <p className="text-xs font-medium text-[#183D32]">
                        You are enrolled in this chapter.{" "}
                        <Link
                          href={`/chapters/${targetChapter.slug}`}
                          className="underline underline-offset-4"
                        >
                          Open chapter page →
                        </Link>
                      </p>
                    )}

                    {req.review_note && (
                      <p className="rounded-xl bg-white/80 px-3 py-2 text-xs text-[#263B35]">
                        Moderator note: {req.review_note}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
