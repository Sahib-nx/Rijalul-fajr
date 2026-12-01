import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ShieldCheck,
  Settings,
  PenSquare,
  HardDrive,
  Building2,
  MapPin,
  CheckCircle2,
} from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { getUserOwnPosts } from "@/lib/data/community";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MEDIA_QUOTAS } from "@/lib/media/media-service";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { ChapterJoinButton } from "@/components/community/ChapterJoinButton";
import { MemberSubmissionsList } from "@/components/community/MemberSubmissionsList";
import type { Chapter } from "@/lib/types/database";

export const metadata: Metadata = {
  title: "Member Profile",
  robots: { index: false, follow: false },
};

interface ProfileChapterEntry {
  chapter: Pick<
    Chapter,
    "id" | "name" | "slug" | "district" | "area" | "coordinator_id" | "status"
  >;
  joinedAt: string | null;
  isCoordinator: boolean;
}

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
  const [posts, supabase] = await Promise.all([
    getUserOwnPosts(session.userId),
    createSupabaseServerClient(),
  ]);
  const { profile } = session;

  const chapterEntries: ProfileChapterEntry[] = [];
  if (supabase) {
    const [{ data: memberships }, { data: coordinatedChapters }] =
      await Promise.all([
        supabase
          .from("chapter_members")
          .select("chapter_id, joined_at")
          .eq("profile_id", session.userId)
          .order("joined_at", { ascending: false }),
        supabase
          .from("chapters")
          .select("id, name, slug, district, area, coordinator_id, status")
          .eq("coordinator_id", session.userId),
      ]);

    const memberChapterIds = (memberships ?? []).map(
      (m) => m.chapter_id as string
    );
    const chapterMap = new Map<string, ProfileChapterEntry["chapter"]>();

    for (const c of coordinatedChapters ?? []) {
      chapterMap.set(c.id as string, c as ProfileChapterEntry["chapter"]);
    }

    const missingIds = memberChapterIds.filter((id) => !chapterMap.has(id));
    if (missingIds.length > 0) {
      const { data: extraChapters } = await supabase
        .from("chapters")
        .select("id, name, slug, district, area, coordinator_id, status")
        .in("id", missingIds);
      for (const c of extraChapters ?? []) {
        chapterMap.set(c.id as string, c as ProfileChapterEntry["chapter"]);
      }
    }

    const seen = new Set<string>();
    for (const m of memberships ?? []) {
      const ch = chapterMap.get(m.chapter_id as string);
      if (ch) {
        seen.add(ch.id);
        chapterEntries.push({
          chapter: ch,
          joinedAt: (m.joined_at as string | null) ?? null,
          isCoordinator: ch.coordinator_id === session.userId,
        });
      }
    }
    for (const c of coordinatedChapters ?? []) {
      const id = c.id as string;
      if (!seen.has(id)) {
        chapterEntries.push({
          chapter: c as ProfileChapterEntry["chapter"],
          joinedAt: null,
          isCoordinator: true,
        });
      }
    }
  }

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
              <Badge tone="forest">
                {profile.role === "chapter_coordinator"
                  ? "Masjid coordinator"
                  : profile.role.replace("_", " ")}
              </Badge>
              {profile.district && <Badge tone="sage">{profile.district}</Badge>}
              {chapterEntries.map((entry) => (
                <Badge key={entry.chapter.id} tone="gold">
                  {entry.isCoordinator ? "Coordinator" : "Member"} ·{" "}
                  {entry.chapter.name}
                </Badge>
              ))}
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
            <ButtonLink href="/salah-tracker" variant="outline" size="sm">
              <CheckCircle2 className="h-4 w-4 text-[#1E5B46]" />
              Salah Tracker
            </ButtonLink>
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

        {/* My Joined Masjids */}
        <section className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                My Masjid Membership
              </h2>
              <p className="text-sm text-[#4D5E57]">
                Local Masjid you currently belong to or coordinate.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <ButtonLink href="/settings#applications" variant="outline" size="sm">
                Request Status
              </ButtonLink>
              <ButtonLink href="/masjids" variant="outline" size="sm">
                Explore Masjids
              </ButtonLink>
            </div>
          </div>

          {chapterEntries.length === 0 ? (
            <div className="rounded-2xl border border-[#183D32]/10 bg-[#F3F1E8]/60 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-sm text-[#4D5E57]">
                You are not a member of any Masjid yet. Apply to join an
                approved Masjid to appear here.
              </p>
              <ButtonLink href="/join" size="sm">
                Join a Masjid
              </ButtonLink>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {chapterEntries.map(({ chapter, joinedAt, isCoordinator }) => (
                <div
                  key={chapter.id}
                  className="rounded-2xl border border-[#183D32]/12 bg-[#F3F1E8]/45 p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#183D32]">
                      <Building2 className="h-3.5 w-3.5 text-[#C6A66A]" />
                      {isCoordinator ? "Masjid Coordinator" : "Masjid Member"}
                    </div>
                    <Badge tone="sage">{chapter.district}</Badge>
                  </div>

                  <div>
                    <h3 className="font-serif text-xl font-semibold text-[#183D32]">
                      {chapter.name}
                    </h3>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-[#4D5E57]">
                      <MapPin className="h-3.5 w-3.5 text-[#C6A66A]" />
                      {chapter.area}, {chapter.district}
                    </p>
                    {joinedAt && (
                      <p className="mt-1 text-xs text-[#4D5E57]">
                        Joined{" "}
                        {new Intl.DateTimeFormat("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }).format(new Date(joinedAt))}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap gap-3 text-xs font-semibold text-[#183D32]">
                      <Link
                        href={`/masjids/${chapter.slug}`}
                        className="underline underline-offset-4 hover:text-[#263B35]"
                      >
                        Masjid Details →
                      </Link>
                      <Link
                        href={`/community/${chapter.slug}`}
                        className="underline underline-offset-4 hover:text-[#263B35]"
                      >
                        Masjid Feed →
                      </Link>
                    </div>
                    {joinedAt !== null && (
                      <ChapterJoinButton
                        chapterId={chapter.id}
                        initialJoined={true}
                        masjidName={chapter.name}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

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
