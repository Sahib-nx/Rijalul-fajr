import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, PenSquare, MapPin, Users } from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getCommunityFeed } from "@/lib/data/community";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PostCard } from "@/components/community/PostCard";
import { ChapterJoinButton } from "@/components/community/ChapterJoinButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";
import { ButtonLink } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default async function ChapterCommunityPage({
  params,
  searchParams,
}: {
  params: Promise<{ chapter: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { chapter: chapterSlug } = await params;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const session = await getSessionContext();

  const { posts, hasMore, chapters, activeChapter, joinedChapterIds, isPreview } =
    await getCommunityFeed({
      filter: "latest",
      chapterSlug,
      page,
      viewerId: session?.userId ?? null,
    });

  if (!activeChapter) {
    notFound();
  }

  const isJoined = joinedChapterIds.includes(activeChapter.id);

  let pendingRequestId: string | null = null;
  const alreadyInChapterName =
    !isJoined && joinedChapterIds.length > 0
      ? chapters.find((c) => c.id === joinedChapterIds[0])?.name ?? null
      : null;

  if (session && !isJoined) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { data: pendingReq, error: reqErr } = await supabase
        .from("join_requests")
        .select("id")
        .eq("applicant_id", session.userId)
        .eq("chapter_id", activeChapter.id)
        .eq("status", "pending")
        .maybeSingle();
      if (reqErr) {
        console.error("Error checking Masjid join request:", reqErr.message);
      }
      pendingRequestId = (pendingReq?.id as string | undefined) ?? null;
    }
  }

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-8">
        {isPreview && <DevPreviewBanner context="this Masjid feed" />}
        <Link
          href="/community"
          className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to community feed
        </Link>

        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <Badge tone="sage">{activeChapter.district}</Badge>
            <h1 className="mt-2 font-serif text-3xl font-semibold text-[#183D32]">
              {activeChapter.name}
            </h1>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-[#4D5E57]">
              <MapPin className="h-3.5 w-3.5 text-[#C6A66A]" />
              {activeChapter.area}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {session ? (
              <ChapterJoinButton
                chapterId={activeChapter.id}
                initialJoined={isJoined}
                isPending={Boolean(pendingRequestId)}
                pendingRequestId={pendingRequestId}
                masjidName={activeChapter.name}
                alreadyInChapterName={alreadyInChapterName}
              />
            ) : (
              <ButtonLink
                href={`/auth/login?redirectTo=${encodeURIComponent(`/join?masjid=${activeChapter.id}`)}`}
                size="sm"
                variant="outline"
              >
                Sign in to Join Masjid
              </ButtonLink>
            )}
            <ButtonLink
              href={`/community/create?masjid=${activeChapter.id}`}
              size="sm"
            >
              <PenSquare className="h-4 w-4" />
              Post in Masjid Feed
            </ButtonLink>
          </div>
        </div>

        {posts.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No approved posts for this Masjid yet"
            description="Share the first activity or reflection from this local Masjid community."
            actionLabel="Create Post"
            actionHref={`/community/create?masjid=${activeChapter.id}`}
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

            <div className="flex items-center justify-between pt-4">
              {page > 1 ? (
                <Link
                  href={`/community/${activeChapter.slug}?page=${page - 1}`}
                  className="rounded-xl border border-[#183D32]/20 bg-white px-4 py-2 text-xs font-medium text-[#183D32]"
                >
                  ← Previous
                </Link>
              ) : (
                <span />
              )}
              {hasMore && (
                <Link
                  href={`/community/${activeChapter.slug}?page=${page + 1}`}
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
