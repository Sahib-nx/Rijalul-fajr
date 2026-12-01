import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ImageIcon } from "lucide-react";
import { getPublicGalleryPhotos } from "@/lib/data/public";
import { POST_CATEGORY_OPTIONS } from "@/lib/constants/post-categories";
import { GalleryGrid } from "@/components/public/GalleryGrid";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Community Gallery",
  description:
    "Approved community photographs shared across local Rijāl al-Fajr Kashmir Masjids.",
};

export default async function GalleryPage({
  searchParams,
}: {
  searchParams: Promise<{
    chapter?: string;
    category?: string;
    range?: string;
    page?: string;
  }>;
}) {
  const sp = await searchParams;
  const chapterSlug = sp.chapter ?? "";
  const category = sp.category ?? "";
  const dateRange = sp.range ?? "";
  const parsedPage = Number(sp.page ?? 1);
  const page = Number.isFinite(parsedPage)
    ? Math.max(1, Math.min(100_000, Math.floor(parsedPage)))
    : 1;

  const { photos, totalCount, hasMore, chapters, isPreview } =
    await getPublicGalleryPhotos({
      chapterSlug: chapterSlug || undefined,
      category: category || undefined,
      dateRange: dateRange || undefined,
      page,
    });

  function pageHref(nextPage: number) {
    const qs = new URLSearchParams();
    if (chapterSlug) qs.set("chapter", chapterSlug);
    if (category) qs.set("category", category);
    if (dateRange) qs.set("range", dateRange);
    if (nextPage > 1) qs.set("page", String(nextPage));
    const qStr = qs.toString();
    return qStr ? `/gallery?${qStr}` : "/gallery";
  }

  return (
    <div className="py-12 sm:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-8">
        {isPreview && <DevPreviewBanner context="the community gallery" />}

        <div className="max-w-2xl border-b border-[#183D32]/10 pb-8">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
            Moderated Photography
          </p>
          <h1 className="mt-2 font-serif text-4xl font-semibold text-[#183D32]">
            Community Gallery
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[#4D5E57] leading-relaxed">
            Approved photographs from dawn gatherings and Masjid activities
            across Kashmir. Pending or unapproved images are never displayed.
          </p>
        </div>

        {/* Filters */}
        <form
          method="get"
          className="grid gap-3 sm:grid-cols-12 items-center rounded-2xl border border-[#183D32]/10 bg-white p-4"
        >
          <div className="sm:col-span-4">
            <select
              name="chapter"
              defaultValue={chapterSlug}
              aria-label="Filter by Masjid"
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 px-3.5 py-2.5 text-sm text-[#17221E]"
            >
              <option value="">All Masjids</option>
              {chapters.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.name} ({c.district})
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <select
              name="category"
              defaultValue={category}
              aria-label="Filter by activity category"
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 px-3.5 py-2.5 text-sm text-[#17221E]"
            >
              <option value="">All Categories</option>
              {POST_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <select
              name="range"
              defaultValue={dateRange}
              aria-label="Filter by date"
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 px-3.5 py-2.5 text-sm text-[#17221E]"
            >
              <option value="">Any Date</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>
          </div>

          <div className="sm:col-span-2 flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-[#183D32] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#263B35] cursor-pointer"
            >
              Filter
            </button>
            {(chapterSlug || category || dateRange) && (
              <Link
                href="/gallery"
                className="rounded-xl border border-[#183D32]/20 px-3 py-2.5 text-xs font-medium text-[#183D32] flex items-center"
              >
                Reset
              </Link>
            )}
          </div>
        </form>

        {/* Search / Filter Feedback */}
        <p className="text-xs text-[#4D5E57]">
          Showing {photos.length} of {totalCount} approved{" "}
          {totalCount === 1 ? "photograph" : "photographs"}
          {chapterSlug || category || dateRange ? " matching filters" : ""}.
        </p>

        {photos.length === 0 ? (
          <EmptyState
            icon={<ImageIcon className="h-5 w-5" />}
            title="No approved photographs found"
            description={
              chapterSlug || category || dateRange
                ? "Try clearing your filters to view other approved community photographs."
                : "Approved photographs from moderated community posts will appear here."
            }
            actionLabel="Share in Community"
            actionHref="/community/create"
          />
        ) : (
          <>
            <GalleryGrid photos={photos} />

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
  );
}
