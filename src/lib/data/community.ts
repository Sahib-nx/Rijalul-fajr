import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DEV_PREVIEW_CHAPTERS,
  DEV_PREVIEW_POSTS,
  isDevPreviewEnabled,
} from "@/lib/data/dev-preview";
import type {
  Chapter,
  CommentItem,
  NotificationItem,
  Post,
  PostCategory,
  PublicProfile,
} from "@/lib/types/database";
import { POST_CATEGORY_LABELS } from "@/lib/constants/post-categories";
import { hydratePublicPosts } from "@/lib/data/public";

export type FeedFilter = "for-you" | "latest" | "my-chapter" | "explore";

const PAGE_SIZE = 10;

export async function getCommunityFeed(params: {
  filter: FeedFilter;
  chapterSlug?: string;
  category?: string;
  page: number;
  viewerId?: string | null;
  viewerDistrict?: string | null;
}): Promise<{
  posts: Post[];
  hasMore: boolean;
  chapters: Chapter[];
  activeChapter: Chapter | null;
  joinedChapterIds: string[];
  isPreview: boolean;
}> {
  const supabase = await createSupabaseServerClient();

  if (supabase) {
    const { data: chaptersData, error: chapErr } = await supabase
      .from("chapters")
      .select("*")
      .eq("status", "active")
      .order("district", { ascending: true })
      .order("name", { ascending: true });

    const chapters = !chapErr ? ((chaptersData ?? []) as Chapter[]) : [];

    let activeChapter: Chapter | null = null;
    if (params.chapterSlug) {
      activeChapter =
        chapters.find((c) => c.slug === params.chapterSlug) ?? null;
    }

    let joinedChapterIds: string[] = [];
    if (params.viewerId) {
      const { data: memberships } = await supabase
        .from("chapter_members")
        .select("chapter_id")
        .eq("profile_id", params.viewerId);
      joinedChapterIds = (memberships ?? []).map((m) => m.chapter_id as string);
    }

    if (chapters.length > 0 || (!chapErr && !params.chapterSlug)) {
      const offset = Math.max(0, (params.page - 1) * PAGE_SIZE);

      let query = supabase
        .from("posts")
        .select(
          "*, chapter:chapters(id, slug, name, district), images:post_images(*)"
        )
        .eq("status", "approved")
        .order("published_at", { ascending: false })
        .range(offset, offset + PAGE_SIZE);

      if (activeChapter) {
        query = query.eq("chapter_id", activeChapter.id);
      } else if (params.filter === "my-chapter") {
        if (joinedChapterIds.length === 0) {
          return {
            posts: [],
            hasMore: false,
            chapters,
            activeChapter,
            joinedChapterIds,
            isPreview: false,
          };
        }
        query = query.in("chapter_id", joinedChapterIds);
      } else if (params.filter === "for-you" && joinedChapterIds.length > 0) {
        query = query.in("chapter_id", joinedChapterIds);
      } else if (
        params.filter === "for-you" &&
        joinedChapterIds.length === 0 &&
        params.viewerDistrict
      ) {
        const districtChapterIds = chapters
          .filter((c) => c.district === params.viewerDistrict)
          .map((c) => c.id);
        if (districtChapterIds.length > 0) {
          query = query.in("chapter_id", districtChapterIds);
        }
      }

      if (
        params.category &&
        params.category in POST_CATEGORY_LABELS
      ) {
        query = query.eq("activity_category", params.category as PostCategory);
      }

      const { data: rawPosts, error: postErr } = await query;
      if (!postErr && rawPosts && rawPosts.length > 0) {
        const rows = rawPosts as Post[];
        const hasMore = rows.length > PAGE_SIZE;
        const pagePosts = rows.slice(0, PAGE_SIZE);
        const hydrated = await hydratePublicPosts(supabase, pagePosts);

        const postIds = hydrated.map((p) => p.id);
        const [{ data: reactionsData }, { data: commentsData }] =
          await Promise.all([
            supabase
              .from("reactions")
              .select("post_id, profile_id")
              .in("post_id", postIds),
            supabase
              .from("comments")
              .select("post_id")
              .in("post_id", postIds)
              .eq("status", "approved"),
          ]);

        const reactionCounts = new Map<string, number>();
        const viewerReacted = new Set<string>();
        for (const r of reactionsData ?? []) {
          reactionCounts.set(r.post_id, (reactionCounts.get(r.post_id) ?? 0) + 1);
          if (params.viewerId && r.profile_id === params.viewerId) {
            viewerReacted.add(r.post_id);
          }
        }

        const commentCounts = new Map<string, number>();
        for (const c of commentsData ?? []) {
          commentCounts.set(c.post_id, (commentCounts.get(c.post_id) ?? 0) + 1);
        }

        return {
          posts: hydrated.map((p) => ({
            ...p,
            reaction_count: reactionCounts.get(p.id) ?? 0,
            comment_count: commentCounts.get(p.id) ?? 0,
            viewer_has_reacted: viewerReacted.has(p.id),
          })),
          hasMore,
          chapters,
          activeChapter,
          joinedChapterIds,
          isPreview: false,
        };
      }
    }
  }

  // Separated development preview fallback when database has no live approved posts/chapters
  if (isDevPreviewEnabled()) {
    const activeChapter = params.chapterSlug
      ? DEV_PREVIEW_CHAPTERS.find((c) => c.slug === params.chapterSlug) ?? null
      : null;

    if (params.chapterSlug && !activeChapter) {
      return {
        posts: [],
        hasMore: false,
        chapters: DEV_PREVIEW_CHAPTERS,
        activeChapter: null,
        joinedChapterIds: [],
        isPreview: true,
      };
    }

    let previewPosts = activeChapter
      ? DEV_PREVIEW_POSTS.filter((p) => p.chapter_id === activeChapter.id)
      : params.filter === "my-chapter"
      ? []
      : DEV_PREVIEW_POSTS;

    if (params.category && params.category in POST_CATEGORY_LABELS) {
      previewPosts = previewPosts.filter(
        (p) => p.activity_category === params.category
      );
    }

    return {
      posts: previewPosts,
      hasMore: false,
      chapters: DEV_PREVIEW_CHAPTERS,
      activeChapter,
      joinedChapterIds: [],
      isPreview: true,
    };
  }

  return {
    posts: [],
    hasMore: false,
    chapters: [],
    activeChapter: null,
    joinedChapterIds: [],
    isPreview: false,
  };
}

export async function getPostComments(postId: string): Promise<CommentItem[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const { data } = await supabase
    .from("comments")
    .select("*")
    .eq("post_id", postId)
    .eq("status", "approved")
    .order("created_at", { ascending: true })
    .limit(50);

  const items = (data ?? []) as CommentItem[];
  if (items.length === 0) return [];

  const authorIds = [...new Set(items.map((c) => c.author_id))];
  const { data: profiles } = await supabase
    .from("public_profiles")
    .select("*")
    .in("id", authorIds);

  const map = new Map<string, PublicProfile>();
  for (const p of (profiles ?? []) as PublicProfile[]) {
    map.set(p.id, p);
  }

  return items.map((c) => ({
    ...c,
    author: map.get(c.author_id) ?? null,
  }));
}

export async function getUserNotifications(
  userId: string
): Promise<NotificationItem[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const { data } = await supabase
    .from("notifications")
    .select("*")
    .eq("recipient_id", userId)
    .order("created_at", { ascending: false })
    .limit(40);

  return (data ?? []) as NotificationItem[];
}

export async function getUserOwnPosts(userId: string): Promise<Post[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const { data } = await supabase
    .from("posts")
    .select(
      "*, chapter:chapters(id, slug, name, district), images:post_images(*)"
    )
    .eq("author_id", userId)
    .order("created_at", { ascending: false })
    .limit(20);

  return hydratePublicPosts(supabase, (data ?? []) as Post[]);
}

export async function getPostById(
  postId: string,
  viewerId?: string | null
): Promise<{
  post: Post;
  comments: CommentItem[];
  isPreview: boolean;
} | null> {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    const { data } = await supabase
      .from("posts")
      .select(
        "*, chapter:chapters(id, slug, name, district), images:post_images(*)"
      )
      .eq("id", postId)
      .maybeSingle();

    if (data) {
      const [hydrated] = await hydratePublicPosts(supabase, [data as Post]);
      const [{ data: reactionsData }, comments] = await Promise.all([
        supabase
          .from("reactions")
          .select("profile_id")
          .eq("post_id", postId),
        getPostComments(postId),
      ]);

      return {
        post: {
          ...hydrated,
          reaction_count: reactionsData?.length ?? 0,
          comment_count: comments.length,
          viewer_has_reacted: Boolean(
            viewerId &&
              (reactionsData ?? []).some((r) => r.profile_id === viewerId)
          ),
        },
        comments,
        isPreview: false,
      };
    }
  }

  if (isDevPreviewEnabled()) {
    const sample = DEV_PREVIEW_POSTS.find((p) => p.id === postId);
    if (sample) {
      return {
        post: sample,
        comments: [],
        isPreview: true,
      };
    }
  }

  return null;
}
