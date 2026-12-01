import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { getActiveMasjids } from "@/lib/data/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { JoinForm } from "@/components/public/JoinForm";
import { ButtonLink } from "@/components/ui/Button";
import type { JoinRequestType } from "@/lib/types/database";
import { ShieldCheck, Building2, Sunrise, LogIn } from "lucide-react";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Join a Masjid",
  description:
    "Apply to join an approved local Masjid, volunteer, submit a parent/guardian enquiry, or register a new Masjid in Kashmir.",
};

const VALID_TYPES: JoinRequestType[] = [
  "general_member",
  "volunteer",
  "parent_guardian",
];

export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; chapter?: string; masjid?: string }>;
}) {
  const params = await searchParams;
  if (params.type === "new_chapter") {
    redirect("/masjids/register");
  }

  const targetMasjidId = params.masjid ?? params.chapter ?? "";
  const [session, { chapters: masjids, isPreview }] = await Promise.all([
    getSessionContext(),
    getActiveMasjids({ pageSize: 100 }),
  ]);
  const initialType = VALID_TYPES.includes(params.type as JoinRequestType)
    ? (params.type as JoinRequestType)
    : "general_member";

  let existingMasjidName: string | null = null;
  let hasPendingMasjidRequest = false;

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
        const matched = masjids.find((c) => c.id === firstMembership);
        if (matched) {
          existingMasjidName = matched.name;
        } else {
          const { data: ch } = await supabase
            .from("chapters")
            .select("name")
            .eq("id", firstMembership)
            .maybeSingle();
          existingMasjidName =
            (ch?.name as string | undefined) ?? "your current Masjid";
        }
      }

      hasPendingMasjidRequest = (pendingReqs ?? []).length > 0;
    }
  }

  const resolvedInitialType: JoinRequestType =
    (Boolean(existingMasjidName) || hasPendingMasjidRequest) &&
    initialType === "general_member"
      ? "volunteer"
      : initialType;

  const nextQuery = new URLSearchParams();
  if (params.type) nextQuery.set("type", params.type);
  if (targetMasjidId) nextQuery.set("masjid", targetMasjidId);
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
              Join a Masjid
            </h1>
            <p className="text-sm sm:text-base text-[#4D5E57] leading-relaxed">
              Submit a short request to join an approved Masjid near you, offer
              to volunteer, enquire as a parent or guardian, or register a local
              Masjid that is not yet listed.
            </p>

            <div className="space-y-4 pt-2">
              <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5 flex gap-3.5">
                <Sunrise className="h-5 w-5 shrink-0 text-[#C6A66A] mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-[#183D32]">
                    Minimal Personal Information
                  </h2>
                  <p className="mt-1 text-xs text-[#4D5E57] leading-relaxed">
                    We collect only what local representatives and Valley
                    administrators need to respond respectfully. Nothing
                    submitted here is published publicly.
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

              <div className="rounded-2xl border border-[#C6A66A]/45 bg-[#F3F1E8]/80 p-5 flex gap-3.5">
                <Building2 className="h-5 w-5 shrink-0 text-[#183D32] mt-0.5" />
                <div className="space-y-2">
                  <h2 className="text-sm font-semibold text-[#183D32]">
                    Masjid Not Listed Yet?
                  </h2>
                  <p className="text-xs text-[#4D5E57] leading-relaxed">
                    Submit a dedicated Masjid registration request if you are
                    authorised to list your neighbourhood Masjid.
                  </p>
                  <Link
                    href="/masjids/register"
                    className="inline-block text-xs font-semibold text-[#183D32] underline underline-offset-4 hover:text-[#263B35]"
                  >
                    Register a Masjid →
                  </Link>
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
                      To join an approved Masjid, volunteer, share community
                      updates, or register a Masjid, please sign in or create a
                      member account first. Once approved, you will be notified
                      and enrolled automatically.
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
                  . Only active accounts may submit Masjid membership requests.
                </div>
              ) : (
                <JoinForm
                  chapters={isPreview ? [] : masjids}
                  initialType={resolvedInitialType}
                  initialChapterId={targetMasjidId}
                  defaultName={session.profile.display_name}
                  defaultEmail={session.email ?? ""}
                  defaultDistrict={session.profile.district ?? ""}
                  existingChapterName={existingMasjidName}
                  hasPendingChapterRequest={hasPendingMasjidRequest}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
