import React from "react";
import type { Metadata } from "next";
import { getSessionContext } from "@/lib/auth/session";
import { getActiveChapters } from "@/lib/data/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { JoinForm } from "@/components/public/JoinForm";
import { ButtonLink } from "@/components/ui/Button";
import type { JoinRequestType } from "@/lib/types/database";
import { ShieldCheck, Users, Sunrise, LogIn } from "lucide-react";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Join the Initiative",
  description:
    "Apply for membership, volunteer interest, parent/guardian enquiries, or propose a new local chapter in Kashmir.",
};

const VALID_TYPES: JoinRequestType[] = [
  "general_member",
  "volunteer",
  "parent_guardian",
  "new_chapter",
];

export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; chapter?: string }>;
}) {
  const params = await searchParams;
  const [session, { chapters, isPreview }] = await Promise.all([
    getSessionContext(),
    getActiveChapters({ pageSize: 100 }),
  ]);
  const initialType = VALID_TYPES.includes(params.type as JoinRequestType)
    ? (params.type as JoinRequestType)
    : "general_member";

  let existingChapterName: string | null = null;
  let hasPendingChapterRequest = false;

  if (session && !isPreview) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const [{ data: memberships }, { data: pendingReqs }] = await Promise.all([
        supabase
          .from("chapter_members")
          .select("chapter_id")
          .eq("profile_id", session.userId)
          .limit(1),
        supabase
          .from("join_requests")
          .select("id")
          .eq("applicant_id", session.userId)
          .eq("request_type", "general_member")
          .eq("status", "pending")
          .limit(1),
      ]);

      const firstMembership = memberships?.[0]?.chapter_id as string | undefined;
      if (firstMembership) {
        const matched = chapters.find((c) => c.id === firstMembership);
        if (matched) {
          existingChapterName = matched.name;
        } else {
          const { data: ch } = await supabase
            .from("chapters")
            .select("name")
            .eq("id", firstMembership)
            .maybeSingle();
          existingChapterName = (ch?.name as string | undefined) ?? "your current chapter";
        }
      }

      hasPendingChapterRequest = (pendingReqs ?? []).length > 0;
    }
  }

  const resolvedInitialType: JoinRequestType =
    (Boolean(existingChapterName) || hasPendingChapterRequest) &&
    initialType === "general_member"
      ? "volunteer"
      : initialType;

  const nextQuery = new URLSearchParams();
  if (params.type) nextQuery.set("type", params.type);
  if (params.chapter) nextQuery.set("chapter", params.chapter);
  const currentJoinPath = nextQuery.toString()
    ? `/join?${nextQuery.toString()}`
    : "/join";

  return (
    <div className="py-12 sm:py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
              Participate
            </p>
            <h1 className="font-serif text-4xl font-semibold text-[#183D32]">
              Join Rijāl al-Fajr Kashmir
            </h1>
            <p className="text-sm sm:text-base text-[#4D5E57] leading-relaxed">
              Submit a short application to connect with a nearby chapter,
              volunteer, enquire as a parent/guardian, or initiate a chapter at
              your neighbourhood Masjid.
            </p>

            <div className="space-y-4 pt-2">
              <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5 flex gap-3.5">
                <Sunrise className="h-5 w-5 shrink-0 text-[#C6A66A] mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-[#183D32]">
                    Minimal Personal Information
                  </h2>
                  <p className="mt-1 text-xs text-[#4D5E57] leading-relaxed">
                    We collect only what local coordinators need to respond
                    respectfully. Nothing submitted here is published publicly.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5 flex gap-3.5">
                <ShieldCheck className="h-5 w-5 shrink-0 text-[#183D32] mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-[#183D32]">
                    Parent &amp; Guardian Oversight
                  </h2>
                  <p className="mt-1 text-xs text-[#4D5E57] leading-relaxed">
                    Children and teenagers participate under parent or guardian
                    guidance. Please use the Parent/Guardian enquiry option for
                    under-18 participation.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5 flex gap-3.5">
                <Users className="h-5 w-5 shrink-0 text-[#183D32] mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-[#183D32]">
                    Establish a New Chapter
                  </h2>
                  <p className="mt-1 text-xs text-[#4D5E57] leading-relaxed">
                    Every proposed chapter is reviewed by Valley administrators
                    and connected with a verified local coordinator.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-9 shadow-xs">
              {!session ? (
                <div className="space-y-5 py-4 text-center sm:text-left">
                  <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DCE6DE] text-[#183D32]">
                    <LogIn className="h-5 w-5" />
                  </div>
                  <div className="space-y-2">
                    <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                      Please sign in first
                    </h2>
                    <p className="text-sm leading-relaxed text-[#4D5E57]">
                      To join a local chapter, volunteer, upload community
                      updates, or request a new chapter, you need to sign in or
                      create a member account first. Once approved, you will be
                      enrolled into your chapter automatically and notified.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-3 pt-2 justify-center sm:justify-start">
                    <ButtonLink
                      href={`/auth/login?redirectTo=${encodeURIComponent(currentJoinPath)}`}
                      size="lg"
                    >
                      Sign In to Continue
                    </ButtonLink>
                    <ButtonLink
                      href={`/auth/signup?redirectTo=${encodeURIComponent(currentJoinPath)}`}
                      variant="outline"
                      size="lg"
                    >
                      Create Member Account
                    </ButtonLink>
                  </div>
                </div>
              ) : session.profile.status !== "active" ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-900">
                  Your account is currently{" "}
                  <span className="font-semibold">{session.profile.status}</span>
                  . Only active accounts may submit chapter or membership
                  applications.
                </div>
              ) : (
                <JoinForm
                  chapters={isPreview ? [] : chapters}
                  initialType={resolvedInitialType}
                  initialChapterId={params.chapter ?? ""}
                  defaultName={session.profile.display_name}
                  defaultEmail={session.email ?? ""}
                  defaultDistrict={session.profile.district ?? ""}
                  existingChapterName={existingChapterName}
                  hasPendingChapterRequest={hasPendingChapterRequest}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
