import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { MapPin, Search, Plus } from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getActiveMasjids } from "@/lib/data/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import { MasjidCard } from "@/components/public/MasjidCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";
import { ButtonLink } from "@/components/ui/Button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Explore Masjids",
  description:
    "Explore approved local Masjids participating in Rijāl al-Fajr Kashmir across districts in the Kashmir Valley.",
};

export default async function MasjidsPage({
  searchParams,
}: {
  searchParams: Promise<{
    district?: string;
    area?: string;
    q?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  const activeDistrict = params.district ?? "";
  const activeArea = params.area ?? "";
  const query = params.q ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const [{ chapters: masjids, totalCount, hasMore, isPreview }, session] =
    await Promise.all([
      getActiveMasjids({
        district: activeDistrict || undefined,
        area: activeArea || undefined,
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

  const hasFilters = Boolean(activeDistrict || activeArea || query);

  function pageHref(nextPage: number) {
    const qs = new URLSearchParams();
    if (activeDistrict) qs.set("district", activeDistrict);
    if (activeArea) qs.set("area", activeArea);
    if (query) qs.set("q", query);
    if (nextPage > 1) qs.set("page", String(nextPage));
    const s = qs.toString();
    return s ? `/masjids?${s}` : "/masjids";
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
              Explore Masjids
            </h1>
            <p className="mt-3 text-sm sm:text-base text-[#4D5E57] leading-relaxed">
              Approved local Masjids participating in Rijāl al-Fajr Kashmir
              across the Valley. If your neighbourhood Masjid is not listed yet,
              you can register it for review.
            </p>
          </div>
          <ButtonLink href="/masjids/register" size="md">
            <Plus className="h-4 w-4" />
            Register a Masjid
          </ButtonLink>
        </div>

        {/* Filter Bar: Masjid name search, District filter, Area/locality filter */}
        <form
          method="get"
          className="mt-8 grid gap-3 sm:grid-cols-12 items-center rounded-2xl border border-[#183D32]/10 bg-white p-4"
        >
          <div className="sm:col-span-4 relative">
            <Search className="h-4 w-4 text-[#4D5E57] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              name="q"
              aria-label="Search by Masjid name"
              defaultValue={query}
              placeholder="Search Masjid name..."
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 pl-10 pr-3.5 py-2.5 text-sm text-[#17221E] focus:border-[#183D32] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-3">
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
          <div className="sm:col-span-3">
            <input
              type="text"
              name="area"
              aria-label="Filter by area or locality"
              defaultValue={activeArea}
              placeholder="Area / locality (e.g. Soura)"
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 px-3.5 py-2.5 text-sm text-[#17221E] focus:border-[#183D32] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2 flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-[#183D32] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#263B35] transition cursor-pointer"
            >
              Search
            </button>
            {hasFilters && (
              <Link
                href="/masjids"
                className="rounded-xl border border-[#183D32]/20 px-3 py-2.5 text-sm font-medium text-[#183D32] hover:bg-[#DCE6DE]/40"
              >
                Reset
              </Link>
            )}
          </div>
        </form>

        {/* Results */}
        <div className="mt-8 space-y-6">
          {isPreview && <DevPreviewBanner context="the Masjids directory" />}

          <p className="text-xs text-[#4D5E57]">
            Showing {masjids.length} of {totalCount} approved{" "}
            {totalCount === 1 ? "Masjid" : "Masjids"}
            {hasFilters ? " matching filters" : ""}.
          </p>

          {masjids.length === 0 ? (
            <EmptyState
              icon={<MapPin className="h-5 w-5" />}
              title={
                hasFilters
                  ? "No matching Masjids found"
                  : "No approved Masjids listed yet"
              }
              description={
                hasFilters
                  ? "Try clearing or broadening your search filters, or register a local Masjid for approval."
                  : "Masjids are listed here once approved by Valley administrators. Register your local Masjid community to get started."
              }
              actionLabel="Register a Masjid"
              actionHref="/masjids/register"
            />
          ) : (
            <>
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {masjids.map((masjid) => (
                  <MasjidCard
                    key={masjid.id}
                    chapter={masjid}
                    isJoined={joinedSet.has(masjid.id)}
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
