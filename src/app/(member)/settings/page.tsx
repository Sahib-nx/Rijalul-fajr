import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireActiveMember } from "@/lib/auth/session";
import { getCachedAllActiveMasjids } from "@/lib/data/public";
import { DEV_PREVIEW_CHAPTERS, isDevPreviewEnabled } from "@/lib/data/dev-preview";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signOutAction } from "@/app/auth/actions";
import { ProfileSettingsForm } from "@/components/community/ProfileSettingsForm";
import { ChapterJoinButton } from "@/components/community/ChapterJoinButton";
import { CancelJoinRequestButton } from "@/components/community/CancelJoinRequestButton";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import type { Chapter, JoinRequestItem } from "@/lib/types/database";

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

const MASJID_STATUS_BADGE: Record<
  Chapter["status"],
  { tone: "warning" | "success" | "danger" | "neutral"; label: string }
> = {
  pending: { tone: "warning", label: "Pending Review" },
  active: { tone: "success", label: "Approved" },
  rejected: { tone: "danger", label: "Rejected" },
  suspended: { tone: "neutral", label: "Suspended" },
  inactive: { tone: "neutral", label: "Suspended" },
};

const REQUEST_TYPE_LABELS: Record<JoinRequestItem["request_type"], string> = {
  general_member: "Join Masjid",
  volunteer: "Volunteer",
  parent_guardian: "Parent / Guardian",
  new_chapter: "Masjid Registration (Legacy)",
};

export default async function SettingsPage() {
  const session = await requireActiveMember("/settings");
  const [{ chapters: liveMasjids, hasError }, supabase] = await Promise.all([
    getCachedAllActiveMasjids(),
    createSupabaseServerClient(),
  ]);
  const usePreview =
    liveMasjids.length === 0 && hasError && isDevPreviewEnabled();
  const masjids = usePreview ? DEV_PREVIEW_CHAPTERS : liveMasjids;
  const isPreview = usePreview;

  let joinedSet = new Set<string>();
  let myRequests: JoinRequestItem[] = [];
  let myRegisteredMasjids: Chapter[] = [];

  if (supabase) {
    const [
      { data: membershipRows, error: memErr },
      { data: requestRows, error: reqErr },
      myMasjidsRes,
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
      supabase
        .from("chapters")
        .select("*")
        .eq("submitted_by", session.userId)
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
    if (!myMasjidsRes.error && Array.isArray(myMasjidsRes.data)) {
      myRegisteredMasjids = myMasjidsRes.data as Chapter[];
    }
  }

  const masjidById = new Map(masjids.map((c) => [c.id, c]));
  const joinedMasjids = masjids.filter((c) => joinedSet.has(c.id));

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
                My Masjid Membership
              </h2>
              <p className="text-sm text-[#4D5E57]">
                The local Masjid you belong to. Updates from your Masjid appear
                in your &ldquo;My Masjid&rdquo; feed.
              </p>
            </div>
            <ButtonLink href="/masjids" variant="outline" size="sm">
              Explore Masjids
            </ButtonLink>
          </div>

          {isPreview || joinedMasjids.length === 0 ? (
            <div className="rounded-2xl border border-[#183D32]/10 bg-[#F3F1E8]/60 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-sm text-[#4D5E57]">
                You are not a member of a Masjid yet. Submit a request to join
                an approved local Masjid.
              </p>
              <ButtonLink href="/join" size="sm">
                Join a Masjid
              </ButtonLink>
            </div>
          ) : (
            <div className="divide-y divide-[#183D32]/10">
              {joinedMasjids.map((masjid) => (
                <div
                  key={masjid.id}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-4"
                >
                  <div>
                    <Link
                      href={`/masjids/${masjid.slug}`}
                      className="text-sm font-semibold text-[#183D32] hover:underline underline-offset-4"
                    >
                      {masjid.name}
                    </Link>
                    <p className="text-xs text-[#4D5E57]">
                      {masjid.area}, {masjid.district}
                    </p>
                  </div>
                  <ChapterJoinButton
                    chapterId={masjid.id}
                    initialJoined={true}
                    masjidName={masjid.name}
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        <section
          id="masjids"
          className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 space-y-4 scroll-mt-24"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                My Masjid Registrations
              </h2>
              <p className="text-sm text-[#4D5E57]">
                Masjids you have submitted for listing in Rijāl al-Fajr Kashmir.
              </p>
            </div>
            <ButtonLink href="/masjids/register" variant="outline" size="sm">
              Register a Masjid
            </ButtonLink>
          </div>

          {myRegisteredMasjids.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">
              You have not registered a Masjid listing yet.
            </p>
          ) : (
            <div className="space-y-3">
              {myRegisteredMasjids.map((masjid) => {
                const statusInfo = MASJID_STATUS_BADGE[masjid.status];
                return (
                  <div
                    key={masjid.id}
                    className="rounded-2xl border border-[#183D32]/10 bg-[#F3F1E8]/55 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={statusInfo.tone}>
                          {statusInfo.label}
                        </Badge>
                        <span className="text-sm font-semibold text-[#183D32]">
                          {masjid.name}
                        </span>
                      </div>
                      <span className="text-xs text-[#4D5E57]">
                        Submitted{" "}
                        {new Intl.DateTimeFormat("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }).format(new Date(masjid.created_at))}
                      </span>
                    </div>
                    <p className="text-xs text-[#4D5E57]">
                      {masjid.area}, {masjid.district}
                    </p>
                    {masjid.status === "active" && (
                      <Link
                        href={`/masjids/${masjid.slug}`}
                        className="inline-block text-xs font-semibold text-[#183D32] underline underline-offset-4"
                      >
                        View public Masjid page →
                      </Link>
                    )}
                    {masjid.rejection_reason && (
                      <p className="rounded-xl bg-white/85 px-3 py-2 text-xs text-[#263B35]">
                        Review note: {masjid.rejection_reason}
                      </p>
                    )}
                  </div>
                );
              })}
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
                My Masjid Join &amp; Participation Requests
              </h2>
              <p className="text-sm text-[#4D5E57]">
                Track approval status for your requests. Approved Masjid
                membership requests enrol you automatically.
              </p>
            </div>
            <ButtonLink href="/join" size="sm">
              New Request
            </ButtonLink>
          </div>

          {myRequests.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">
              You have not submitted any Masjid membership requests yet.
            </p>
          ) : (
            <div className="space-y-3">
              {myRequests.map((req) => {
                const statusInfo = REQUEST_STATUS_BADGE[req.status];
                const targetMasjid = req.chapter_id
                  ? masjidById.get(req.chapter_id)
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
                          {REQUEST_TYPE_LABELS[req.request_type] ??
                            req.request_type.replace("_", " ")}
                        </Badge>
                        <span className="text-sm font-semibold text-[#183D32]">
                          {targetMasjid?.name ??
                            req.proposed_chapter_name ??
                            "General Masjid Enquiry"}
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

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-[#4D5E57]">
                        {req.area}, {req.district}
                      </p>
                      {req.status === "pending" && (
                        <CancelJoinRequestButton
                          requestId={req.id}
                          masjidName={
                            targetMasjid?.name ?? req.proposed_chapter_name
                          }
                        />
                      )}
                    </div>

                    {req.status === "approved" && targetMasjid && (
                      <p className="text-xs font-medium text-[#183D32]">
                        You are enrolled in this Masjid.{" "}
                        <Link
                          href={`/masjids/${targetMasjid.slug}`}
                          className="underline underline-offset-4"
                        >
                          Open Masjid page →
                        </Link>
                      </p>
                    )}

                    {req.review_note && (
                      <p className="rounded-xl bg-white/80 px-3 py-2 text-xs text-[#263B35]">
                        Review note: {req.review_note}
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
