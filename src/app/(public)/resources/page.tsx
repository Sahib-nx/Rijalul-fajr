import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Search } from "lucide-react";
import { getPublishedResources } from "@/lib/data/public";
import { ResourceCard } from "@/components/public/ResourceCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Beneficial Resources",
  description:
    "Curated articles, beneficial reminders, preparation guides, parent guidance, and verified links published by administrators.",
};

const RESOURCE_FILTERS = [
  { value: "", label: "All Resources" },
  { value: "article", label: "Articles" },
  { value: "beneficial_reminder", label: "Beneficial Reminders" },
  { value: "preparation_guide", label: "Preparation Guides" },
  { value: "parent_guidance", label: "Parent Guidance" },
  { value: "document", label: "Documents" },
  { value: "external_link", label: "External Links" },
];

export default async function ResourcesPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; q?: string; page?: string }>;
}) {
  const params = await searchParams;
  const activeType = params.type ?? "";
  const query = params.q ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const { resources, totalCount, hasMore, isPreview } =
    await getPublishedResources({
      resourceType: activeType || undefined,
      query: query || undefined,
      page,
    });

  function buildHref(next: { type?: string; page?: number }) {
    const qs = new URLSearchParams();
    const t = next.type !== undefined ? next.type : activeType;
    if (t) qs.set("type", t);
    if (query) qs.set("q", query);
    if (next.page && next.page > 1) qs.set("page", String(next.page));
    const s = qs.toString();
    return s ? `/resources?${s}` : "/resources";
  }

  return (
    <div className="py-12 sm:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-8">
        {isPreview && <DevPreviewBanner context="the resource library" />}

        <div className="max-w-2xl border-b border-[#183D32]/10 pb-8">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
            Curated Library
          </p>
          <h1 className="mt-2 font-serif text-4xl font-semibold text-[#183D32]">
            Beneficial Resources
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[#4D5E57] leading-relaxed">
            Verified articles, beneficial reminders, preparation guides, parent
            guidance, downloadable documents, and trusted external references.
          </p>
        </div>

        {/* Search Bar */}
        <form
          method="get"
          className="flex flex-col sm:flex-row gap-3 rounded-2xl border border-[#183D32]/10 bg-white p-4"
        >
          {activeType && <input type="hidden" name="type" value={activeType} />}
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[#4D5E57] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              name="q"
              defaultValue={query}
              placeholder="Search resources by title, summary, or source..."
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 pl-10 pr-3.5 py-2.5 text-sm text-[#17221E]"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="rounded-xl bg-[#183D32] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#263B35] cursor-pointer"
            >
              Search
            </button>
            {(query || activeType) && (
              <Link
                href="/resources"
                className="rounded-xl border border-[#183D32]/20 px-4 py-2.5 text-sm font-medium text-[#183D32]"
              >
                Reset
              </Link>
            )}
          </div>
        </form>

        {/* Category Pills */}
        <div className="flex flex-wrap gap-2">
          {RESOURCE_FILTERS.map((f) => {
            const active = activeType === f.value;
            return (
              <Link
                key={f.label}
                href={buildHref({ type: f.value, page: 1 })}
                className={`rounded-full px-4 py-2 text-xs font-medium transition ${
                  active
                    ? "bg-[#183D32] text-white"
                    : "bg-white border border-[#183D32]/15 text-[#263B35] hover:bg-[#DCE6DE]/50"
                }`}
              >
                {f.label}
              </Link>
            );
          })}
        </div>

        <p className="text-xs text-[#4D5E57]">
          Showing {resources.length} of {totalCount} published{" "}
          {totalCount === 1 ? "resource" : "resources"}
          {query || activeType ? " matching your filter" : ""}.
        </p>

        {resources.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-5 w-5" />}
            title="No resources published matching your criteria"
            description="Administrators curate and publish verified guides, parent resources, and documents here."
          />
        ) : (
          <>
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {resources.map((res) => (
                <ResourceCard key={res.id} resource={res} />
              ))}
            </div>

            <div className="flex items-center justify-between pt-4">
              {page > 1 ? (
                <Link
                  href={buildHref({ page: page - 1 })}
                  className="rounded-xl border border-[#183D32]/20 bg-white px-4 py-2 text-xs font-medium text-[#183D32]"
                >
                  ← Previous
                </Link>
              ) : (
                <span />
              )}
              {hasMore && (
                <Link
                  href={buildHref({ page: page + 1 })}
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
