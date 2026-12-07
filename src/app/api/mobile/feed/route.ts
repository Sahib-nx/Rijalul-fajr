import { NextResponse } from "next/server";
import { resolveRequestSession } from "@/lib/auth/request-auth";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import {
  queryCommunityFeedPostsWithClient,
  type FeedFilter,
} from "@/lib/data/community";
import { getCachedAllActiveChapters } from "@/lib/data/public";

export const dynamic = "force-dynamic";

const VALID_FILTERS = new Set<FeedFilter>([
  "for-you",
  "latest",
  "my-chapter",
  "explore",
]);

export async function GET(request: Request) {
  const startedAt = performance.now();
  try {
    const auth = await resolveRequestSession(request);
    if (auth.status === "invalid_bearer") {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawTab = searchParams.get("tab") ?? "for-you";
    const normalizedTab = rawTab === "my-masjid" ? "my-chapter" : rawTab;
    const filter: FeedFilter = VALID_FILTERS.has(normalizedTab as FeedFilter)
      ? (normalizedTab as FeedFilter)
      : "for-you";
    const chapterSlug = searchParams.get("chapterSlug")?.trim() || undefined;
    const category = searchParams.get("category")?.trim() || undefined;
    const searchQuery = searchParams.get("q")?.trim().slice(0, 80) || undefined;
    const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);

    const supabase =
      auth.status === "authenticated"
        ? auth.context.supabase
        : createSupabasePublicClient();

    if (!supabase) {
      return NextResponse.json(
        { error: "Backend is not configured." },
        { status: 503 }
      );
    }

    const viewerId = auth.status === "authenticated" ? auth.context.userId : null;
    const viewerDistrict =
      auth.status === "authenticated" ? auth.context.profile.district : null;

    const [{ chapters, hasError: chapErr }, membershipsRes] = await Promise.all([
      getCachedAllActiveChapters(),
      viewerId
        ? supabase
            .from("chapter_members")
            .select("chapter_id")
            .eq("profile_id", viewerId)
        : Promise.resolve({ data: [] as { chapter_id: string }[] }),
    ]);

    if (chapErr) {
      return NextResponse.json(
        { error: "Unable to load community Masjids right now." },
        { status: 502 }
      );
    }

    const joinedChapterIds = (membershipsRes.data ?? []).map(
      (m) => m.chapter_id as string
    );

    const activeChapter = chapterSlug
      ? chapters.find((c) => c.slug === chapterSlug) ?? null
      : null;

    if (chapterSlug && !activeChapter) {
      return NextResponse.json(
        {
          posts: [],
          hasMore: false,
          chapters,
          activeChapter: null,
          joinedChapterIds,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (filter === "explore" && !activeChapter) {
      return NextResponse.json(
        {
          posts: [],
          hasMore: false,
          chapters,
          activeChapter: null,
          joinedChapterIds,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (
      filter === "my-chapter" &&
      !activeChapter &&
      joinedChapterIds.length === 0
    ) {
      return NextResponse.json(
        {
          posts: [],
          hasMore: false,
          chapters,
          activeChapter: null,
          joinedChapterIds,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const feedRes = await queryCommunityFeedPostsWithClient(supabase, {
      filter,
      activeChapter,
      joinedChapterIds,
      viewerId,
      viewerDistrict,
      chapters,
      category,
      searchQuery,
      page,
      includeReactionBreakdown: true,
    });

    if (feedRes.errorMessage) {
      return NextResponse.json(
        { error: `Unable to load community feed: ${feedRes.errorMessage}` },
        { status: 500 }
      );
    }

    const durMs = Math.round(performance.now() - startedAt);
    return NextResponse.json(
      {
        posts: feedRes.posts,
        hasMore: feedRes.hasMore,
        chapters: page === 1 ? chapters : [],
        activeChapter,
        joinedChapterIds,
      },
      {
        headers: {
          "Cache-Control": "no-store",
          "Server-Timing": `total;dur=${durMs}`,
        },
      }
    );
  } catch (err) {
    console.error("Failed loading mobile feed:", err);
    return NextResponse.json(
      { error: "Unable to load community feed right now." },
      { status: 500 }
    );
  }
}
