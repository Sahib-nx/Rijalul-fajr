import React, { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { PenSquare, Compass, Users } from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getCommunityFeed, type FeedFilter } from "@/lib/data/community";
import { POST_CATEGORY_OPTIONS } from "@/lib/constants/post-categories";
import { PostCard } from "@/components/community/PostCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";
import { ButtonLink } from "@/components/ui/Button";
import { FeedSkeleton } from "@/components/ui/Skeleton";

export const metadata: Metadata = {
  title: "Community Feed",
  description:
    "Approved community reflections and local Masjid updates across Rijāl al-Fajr Kashmir.",
};

const TABS: { key: FeedFilter; label: string }[] = [
  { key: "for-you", label: "For You" },
  { key: "latest", label: "Latest" },
  { key: "my-chapter", label: "My Masjid" },
  { key: "explore", label: "Explore Masjids" },
];

function buildFeedUrl(
  activeTab: FeedFilter,
  activeCategory: string,
  next: {
    tab?: FeedFilter;
    category?: string;
    page?: number;
  }
) {
  const qs = new URLSearchParams();
  qs.set("tab", next.tab ?? activeTab);
  const cat = next.category !== undefined ? next.category : activeCategory;
  if (cat) qs.set("category", cat);
  if (next.page && next.page > 1) qs.set("page", String(next.page));
  return `/community?${qs.toString()}`;
}

async function CommunityFeedStream({
  activeTab,
  activeCategory,
  page,
}: {
  activeTab: FeedFilter;
  activeCategory: string;
  page: number;
}) {
  const session = await getSessionContext();
  const { posts, hasMore, chapters, isPreview } = await getCommunityFeed({
    filter: activeTab,
    category: activeCategory || undefined,
    page,
    viewerId: session?.userId ?? null,
    viewerDistrict: session?.profile.district ?? null,
  });

  return (
    <>
      {isPreview && <DevPreviewBanner context="the community feed" />}

      {activeTab === "explore" ? (
        chapters.length === 0 ? (
          <EmptyState
            icon={<Compass className="h-5 w-5" />}
            title="No approved Masjids yet"
            description="Once Masjids are approved by administrators, you can browse their dedicated community feeds here."
            actionLabel="Register a Masjid"
            actionHref="/masjids/register"
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {chapters.map((chapter) => (
              <Link
                key={chapter.id}
                href={`/community/${chapter.slug}`}
                className="rounded-2xl border border-[#183D32]/12 bg-white p-5 transition hover:border-[#C6A66A]/60 hover:shadow-sm"
              >
                <p className="text-xs font-medium text-[#C6A66A]">
                  {chapter.district}
                </p>
                <h2 className="mt-1 font-serif text-xl font-semibold text-[#183D32]">
                  {chapter.name}
                </h2>
                <p className="mt-1 text-xs text-[#4D5E57]">{chapter.area}</p>
              </Link>
            ))}
          </div>
        )
      ) : activeTab === "my-chapter" && !session ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title="Sign in to view your Masjid feed"
          description="Sign in and join an approved Masjid in the directory to follow local community updates here."
          actionLabel="Sign In"
          actionHref="/auth/login?redirectTo=/community?tab=my-chapter"
        />
      ) : posts.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" />}
          title={
            activeTab === "my-chapter"
              ? "No posts from your Masjid yet"
              : "No approved community posts matching your filters"
          }
          description={
            activeTab === "my-chapter"
              ? "Join an approved Masjid or share the first moderated activity from your local Masjid."
              : "Approved member reflections and photographs will appear here once reviewed by moderators."
          }
          actionLabel={
            activeTab === "my-chapter"
              ? "Explore Masjids"
              : "Share a Reflection"
          }
          actionHref={
            activeTab === "my-chapter" ? "/masjids" : "/community/create"
          }
        />
      ) : (
        <>
          <div className="space-y-6">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUserId={session?.userId ?? null}
                currentUserRole={session?.profile.role ?? null}
              />
            ))}
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between pt-4">
            {page > 1 ? (
              <Link
                href={buildFeedUrl(activeTab, activeCategory, {
                  page: page - 1,
                })}
                className="rounded-xl border border-[#183D32]/20 bg-white px-4 py-2 text-xs font-medium text-[#183D32] hover:bg-[#DCE6DE]/40"
              >
                ← Previous
              </Link>
            ) : (
              <span />
            )}
            {hasMore && (
              <Link
                href={buildFeedUrl(activeTab, activeCategory, {
                  page: page + 1,
                })}
                className="rounded-xl bg-[#183D32] px-4 py-2 text-xs font-medium text-white hover:bg-[#263B35]"
              >
                Next Page →
              </Link>
            )}
          </div>
        </>
      )}
    </>
  );
}

export default async function CommunityFeedPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; category?: string; page?: string }>;
}) {
  const params = await searchParams;
  const rawTab = params.tab;
  const tabParam: FeedFilter | undefined =
    rawTab === "my-masjid" ? "my-chapter" : (rawTab as FeedFilter | undefined);
  const activeTab: FeedFilter = TABS.some((t) => t.key === tabParam)
    ? (tabParam as FeedFilter)
    : "for-you";
  const activeCategory = params.category ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#183D32]/10 pb-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
              Moderated Space
            </p>
            <h1 className="mt-1 font-serif text-3xl sm:text-4xl font-semibold text-[#183D32]">
              Community Feed
            </h1>
            <p className="mt-2 text-sm text-[#4D5E57]">
              Peaceful reflections and approved Masjid moments across Kashmir.
            </p>
          </div>
          <ButtonLink href="/community/create">
            <PenSquare className="h-4 w-4" />
            Share Activity
          </ButtonLink>
        </div>

        {/* Feed Tabs + Category Filters */}
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {TABS.map((t) => {
              const active = activeTab === t.key;
              return (
                <Link
                  key={t.key}
                  href={buildFeedUrl(activeTab, activeCategory, {
                    tab: t.key,
                    page: 1,
                  })}
                  className={`rounded-full px-4 py-2 text-xs font-medium transition ${
                    active
                      ? "bg-[#183D32] text-white"
                      : "bg-white border border-[#183D32]/15 text-[#263B35] hover:bg-[#DCE6DE]/50"
                  }`}
                >
                  {t.label}
                </Link>
              );
            })}
          </div>

          {activeTab !== "explore" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-[#4D5E57] mr-1">
                Category:
              </span>
              <Link
                href={buildFeedUrl(activeTab, activeCategory, {
                  category: "",
                  page: 1,
                })}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  !activeCategory
                    ? "bg-[#DCE6DE] text-[#183D32]"
                    : "text-[#4D5E57] hover:bg-white"
                }`}
              >
                All
              </Link>
              {POST_CATEGORY_OPTIONS.map((opt) => (
                <Link
                  key={opt.value}
                  href={buildFeedUrl(activeTab, activeCategory, {
                    category: opt.value,
                    page: 1,
                  })}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    activeCategory === opt.value
                      ? "bg-[#DCE6DE] text-[#183D32]"
                      : "text-[#4D5E57] hover:bg-white"
                  }`}
                >
                  {opt.label}
                </Link>
              ))}
            </div>
          )}
        </div>

        <Suspense
          key={`${activeTab}:${activeCategory}:${page}`}
          fallback={<FeedSkeleton />}
        >
          <CommunityFeedStream
            activeTab={activeTab}
            activeCategory={activeCategory}
            page={page}
          />
        </Suspense>
      </div>
    </div>
  );
}
