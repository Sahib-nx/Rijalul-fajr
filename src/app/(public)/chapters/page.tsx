import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { MapPin, Search, Plus } from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getActiveChapters } from "@/lib/data/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import { ChapterCard } from "@/components/public/ChapterCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";
import { ButtonLink } from "@/components/ui/Button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Kashmir Chapters",
  description:
    "Explore verified local Rijāl al-Fajr Kashmir chapters across districts in the Kashmir Valley.",
};

export default async function ChaptersPage({
  searchParams,
}: {
  searchParams: Promise<{ district?: string; q?: string; page?: string }>;
}) {
  const params = await searchParams;
  const activeDistrict = params.district ?? "";
  const query = params.q ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const [{ chapters, totalCount, hasMore, isPreview }, session] = await Promise.all([
    getActiveChapters({
      district: activeDistrict || undefined,
      query: query || undefined,
      page,
    }),
    getSessionContext(),
  ]);

  const joinedSet = new Set<string>();
  if (session && !isPreview) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { data: memberships } = await supabase
        .from("chapter_members")
        .select("chapter_id")
        .eq("profile_id", session.userId);
      for (const m of memberships ?? []) {
        joinedSet.add(m.chapter_id as string);
      }
    }
  }

  function pageHref(nextPage: number) {
    const qs = new URLSearchParams();
    if (activeDistrict) qs.set("district", activeDistrict);
    if (query) qs.set("q", query);
    if (nextPage > 1) qs.set("page", String(nextPage));
    const s = qs.toString();
    return s ? `/chapters?${s}` : "/chapters";
  }

  return (
    <div className="py-12 sm:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-[#183D32]/10 pb-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
              Local Directory
            </p>
            <h1 className="mt-2 font-serif text-4xl font-semibold text-[#183D32]">
              Kashmir Chapters
            </h1>
            <p className="mt-3 text-sm sm:text-base text-[#4D5E57] leading-relaxed">
              Verified local Masjid chapters across the Valley. If your locality
              does not have a chapter yet, you can apply to start one.
            </p>
          </div>
          <ButtonLink href="/join?type=new_chapter" size="md">
            <Plus className="h-4 w-4" />
            Request a New Chapter
          </ButtonLink>
        </div>

        {/* Filter Bar */}
        <form
          method="get"
          className="mt-8 grid gap-3 sm:grid-cols-12 items-center rounded-2xl border border-[#183D32]/10 bg-white p-4"
        >
          <div className="sm:col-span-5 relative">
            <Search className="h-4 w-4 text-[#4D5E57] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              name="q"
              defaultValue={query}
              placeholder="Search by Masjid, area, or chapter name..."
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 pl-10 pr-3.5 py-2.5 text-sm text-[#17221E] focus:border-[#183D32] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-4">
            <select
              name="district"
              aria-label="Filter by Kashmir district"
              defaultValue={activeDistrict}
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 px-3.5 py-2.5 text-sm text-[#17221E] focus:border-[#183D32] focus:outline-none"
            >
              <option value="">All Kashmir Districts</option>
              {KASHMIR_DISTRICTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3 flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-[#183D32] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#263B35] transition cursor-pointer"
            >
              Filter
            </button>
            {(activeDistrict || query) && (
              <Link
                href="/chapters"
                className="rounded-xl border border-[#183D32]/20 px-3.5 py-2.5 text-sm font-medium text-[#183D32] hover:bg-[#DCE6DE]/40"
              >
                Reset
              </Link>
            )}
          </div>
        </form>

        {/* Results */}
        <div className="mt-8 space-y-6">
          {isPreview && <DevPreviewBanner context="the chapter directory" />}

          <p className="text-xs text-[#4D5E57]">
            Showing {chapters.length} of {totalCount} verified{" "}
            {totalCount === 1 ? "chapter" : "chapters"}
            {activeDistrict || query ? " matching filters" : ""}.
          </p>

          {chapters.length === 0 ? (
            <EmptyState
              icon={<MapPin className="h-5 w-5" />}
              title={
                activeDistrict || query
                  ? "No matching chapters found"
                  : "No active chapters listed yet"
              }
              description={
                activeDistrict || query
                  ? "Try clearing your filters, or submit an application to initiate a chapter in this area."
                  : "Chapters are added by administrators only after local verification. Apply to propose the first chapter in your locality."
              }
              actionLabel="Request a New Chapter"
              actionHref="/join?type=new_chapter"
            />
          ) : (
            <>
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {chapters.map((chapter) => (
                  <ChapterCard
                    key={chapter.id}
                    chapter={chapter}
                    isJoined={joinedSet.has(chapter.id)}
                  />
                ))}
              </div>

              <div className="flex items-center justify-between pt-4">
                {page > 1 ? (
                  <Link
                    href={pageHref(page - 1)}
                    className="rounded-xl border border-[#183D32]/20 bg-white px-4 py-2 text-xs font-medium text-[#183D32]"
                  >
                    ← Previous
                  </Link>
                ) : (
                  <span />
                )}
                {hasMore && (
                  <Link
                    href={pageHref(page + 1)}
                    className="rounded-xl bg-[#183D32] px-4 py-2 text-xs font-medium text-white"
                  >
                    Next Page →
                  </Link>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
