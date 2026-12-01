import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Calendar, Search } from "lucide-react";
import { getPublicEvents } from "@/lib/data/public";
import { EventCard } from "@/components/public/EventCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Events",
  description:
    "Discover upcoming and past Rijāl al-Fajr Kashmir gatherings across local Masjids.",
};

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; chapter?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const query = sp.q ?? "";
  const chapterSlug = sp.chapter ?? "";
  const page = Math.max(1, Number(sp.page ?? 1) || 1);

  const { upcoming, past, chapters, hasMorePast, isPreview } =
    await getPublicEvents({
      query: query || undefined,
      chapterSlug: chapterSlug || undefined,
      page,
    });

  function pageHref(nextPage: number) {
    const qs = new URLSearchParams();
    if (query) qs.set("q", query);
    if (chapterSlug) qs.set("chapter", chapterSlug);
    if (nextPage > 1) qs.set("page", String(nextPage));
    const s = qs.toString();
    return s ? `/events?${s}` : "/events";
  }

  return (
    <div className="py-12 sm:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-12">
        {isPreview && <DevPreviewBanner context="the events listing" />}

        <div className="max-w-2xl border-b border-[#183D32]/10 pb-8">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
            Valley Gatherings
          </p>
          <h1 className="mt-2 font-serif text-4xl font-semibold text-[#183D32]">
            Community Events
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[#4D5E57] leading-relaxed">
            Scheduled Fajr gatherings, family circles, and local Masjid
            activities across Kashmir.
          </p>
        </div>

        {/* Filter Bar */}
        <form
          method="get"
          className="grid gap-3 sm:grid-cols-12 items-center rounded-2xl border border-[#183D32]/10 bg-white p-4"
        >
          <div className="sm:col-span-5 relative">
            <Search className="h-4 w-4 text-[#4D5E57] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              name="q"
              defaultValue={query}
              placeholder="Search events by title or location..."
              className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 pl-10 pr-3.5 py-2.5 text-sm text-[#17221E]"
            />
          </div>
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
          <div className="sm:col-span-3 flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-[#183D32] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#263B35] cursor-pointer"
            >
              Filter
            </button>
            {(query || chapterSlug) && (
              <Link
                href="/events"
                className="rounded-xl border border-[#183D32]/20 px-3.5 py-2.5 text-sm font-medium text-[#183D32]"
              >
                Reset
              </Link>
            )}
          </div>
        </form>

        {(query || chapterSlug) && (
          <p className="text-xs text-[#4D5E57]">
            Found {upcoming.length} upcoming and {past.length} past matching{" "}
            {upcoming.length + past.length === 1 ? "event" : "events"}.
          </p>
        )}

        <section className="space-y-6">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Upcoming Events
          </h2>
          {upcoming.length === 0 ? (
            <EmptyState
              icon={<Calendar className="h-5 w-5" />}
              title="No upcoming events published yet"
              description="When Masjid representatives or administrators publish upcoming gatherings, their dates, locations, and registration details will appear here."
              actionLabel="Explore Masjids"
              actionHref="/masjids"
            />
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {upcoming.map((event) => (
                <EventCard key={event.id} event={event} />
              ))}
            </div>
          )}
        </section>

        <section className="space-y-6">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Past Events
          </h2>
          {past.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">
              No past events archived yet.
            </p>
          ) : (
            <>
              <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {past.map((event) => (
                  <EventCard key={event.id} event={event} isPast />
                ))}
              </div>
              <div className="flex items-center justify-between pt-2">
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
                {hasMorePast && (
                  <Link
                    href={pageHref(page + 1)}
                    className="rounded-xl bg-[#183D32] px-4 py-2 text-xs font-medium text-white"
                  >
                    Older Events →
                  </Link>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
