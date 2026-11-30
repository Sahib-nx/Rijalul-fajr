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
import {
  getCachedAllActiveChapters,
  hydratePublicPosts,
  POST_IMAGE_COLUMNS,
  PUBLIC_PROFILE_COLUMNS,
} from "@/lib/data/public";

export type FeedFilter = "for-you" | "latest" | "my-chapter" | "explore";

const PAGE_SIZE = 10;
const POST_FEED_COLUMNS = `id, author_id, chapter_id, content, activity_category, status, contains_minor_imagery, parental_consent_attested, moderation_reason, moderated_by, moderated_at, published_at, created_at, updated_at, chapter:chapters(id, slug, name, district), images:post_images(${POST_IMAGE_COLUMNS})`;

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
    const [{ chapters, hasError: chapErr }, membershipsRes] = await Promise.all([
      getCachedAllActiveChapters(),
      params.viewerId
        ? supabase
            .from("chapter_members")
            .select("chapter_id")
            .eq("profile_id", params.viewerId)
        : Promise.resolve({ data: [] as { chapter_id: string }[] }),
    ]);

    if (chapErr && !isDevPreviewEnabled()) {
      throw new Error("Unable to load community chapters right now.");
    }

    const joinedChapterIds = (membershipsRes.data ?? []).map(
      (m) => m.chapter_id as string
    );

    const activeChapter = params.chapterSlug
      ? chapters.find((c) => c.slug === params.chapterSlug) ?? null
      : null;

    if (params.chapterSlug && !activeChapter) {
      if (isDevPreviewEnabled() && chapErr) {
        // allow fallback below
      } else {
        return {
          posts: [],
          hasMore: false,
          chapters,
          activeChapter: null,
          joinedChapterIds,
          isPreview: false,
        };
      }
    }

    // Explore tab only renders the chapter directory — skip post/reaction/comment queries
    if (params.filter === "explore" && !activeChapter) {
      return {
        posts: [],
        hasMore: false,
        chapters,
        activeChapter: null,
        joinedChapterIds,
        isPreview: false,
      };
    }

    // My Chapter requires joined chapters — short-circuit when viewer has none
    if (
      params.filter === "my-chapter" &&
      !activeChapter &&
      joinedChapterIds.length === 0
    ) {
      return {
        posts: [],
        hasMore: false,
        chapters,
        activeChapter: null,
        joinedChapterIds,
        isPreview: false,
      };
    }

    if (chapters.length > 0 || (!chapErr && !params.chapterSlug)) {
      const offset = Math.max(0, (params.page - 1) * PAGE_SIZE);

      let query = supabase
        .from("posts")
        .select(POST_FEED_COLUMNS)
        .eq("status", "approved")
        .order("published_at", { ascending: false })
        .range(offset, offset + PAGE_SIZE);

      if (activeChapter) {
        query = query.eq("chapter_id", activeChapter.id);
      } else if (params.filter === "my-chapter") {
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

      if (params.category && params.category in POST_CATEGORY_LABELS) {
        query = query.eq("activity_category", params.category as PostCategory);
      }

      const { data: rawPosts, error: postErr } = await query;
      if (postErr) {
        if (!isDevPreviewEnabled()) {
          throw new Error(`Unable to load community feed: ${postErr.message}`);
        }
        console.error("Error loading community feed:", postErr.message);
      }

      if (!postErr && rawPosts && rawPosts.length > 0) {
        const rows = rawPosts as unknown as Post[];
        const hasMore = rows.length > PAGE_SIZE;
        const pagePosts = rows.slice(0, PAGE_SIZE);
        const postIds = pagePosts.map((p) => p.id);

        const [hydrated, engagementRpc] = await Promise.all([
          hydratePublicPosts(supabase, pagePosts),
          supabase.rpc("get_post_engagement_counts", { p_post_ids: postIds }),
        ]);

        const reactionCounts = new Map<string, number>();
        const commentCounts = new Map<string, number>();
        const viewerReacted = new Set<string>();

        if (!engagementRpc.error && Array.isArray(engagementRpc.data)) {
          for (const row of engagementRpc.data as Array<{
            post_id: string;
            reaction_count: number | string;
            comment_count: number | string;
            viewer_has_reacted: boolean;
          }>) {
            reactionCounts.set(row.post_id, Number(row.reaction_count) || 0);
            commentCounts.set(row.post_id, Number(row.comment_count) || 0);
            if (row.viewer_has_reacted) {
              viewerReacted.add(row.post_id);
            }
          }
        } else {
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

          for (const r of reactionsData ?? []) {
            reactionCounts.set(
              r.post_id,
              (reactionCounts.get(r.post_id) ?? 0) + 1
            );
            if (params.viewerId && r.profile_id === params.viewerId) {
              viewerReacted.add(r.post_id);
            }
          }

          for (const c of commentsData ?? []) {
            commentCounts.set(
              c.post_id,
              (commentCounts.get(c.post_id) ?? 0) + 1
            );
          }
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

      if (!postErr) {
        return {
          posts: [],
          hasMore: false,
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
      : params.filter === "my-chapter" || params.filter === "explore"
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

async function fetchPostCommentsWithClient(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  postId: string
): Promise<CommentItem[]> {
  const { data, error } = await supabase
    .from("comments")
    .select("id, post_id, author_id, content, status, created_at, updated_at")
    .eq("post_id", postId)
    .eq("status", "approved")
    .order("created_at", { ascending: true })
    .limit(50);

  if (error) {
    console.error("Error fetching post comments:", error.message);
    return [];
  }

  const items = (data ?? []) as CommentItem[];
  if (items.length === 0) return [];

  const authorIds = [...new Set(items.map((c) => c.author_id))];
  const { data: profiles } = await supabase
    .from("public_profiles")
    .select(PUBLIC_PROFILE_COLUMNS)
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

export async function getPostComments(postId: string): Promise<CommentItem[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];
  return fetchPostCommentsWithClient(supabase, postId);
}

export async function getUserNotifications(
  userId: string
): Promise<NotificationItem[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const fiveDaysAgo = new Date(
    Date.now() - 5 * 24 * 60 * 60 * 1000
  ).toISOString();

  const [personalRes, broadcastRes, readsRes] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, recipient_id, type, title, body, link_url, is_read, created_at")
      .eq("recipient_id", userId)
      .gte("created_at", fiveDaysAgo)
      .order("created_at", { ascending: false })
      .limit(40),
    supabase
      .from("broadcast_notifications")
      .select("id, type, title, body, link_url, created_at")
      .gte("created_at", fiveDaysAgo)
      .order("created_at", { ascending: false })
      .limit(40),
    supabase
      .from("broadcast_notification_reads")
      .select("broadcast_id")
      .eq("profile_id", userId),
  ]);

  if (personalRes.error) {
    throw new Error(`Unable to load notifications: ${personalRes.error.message}`);
  }

  const personal = (personalRes.data ?? []) as NotificationItem[];

  if (broadcastRes.error) {
    // Graceful fallback before migration 0010 is applied
    return personal;
  }

  const readSet = new Set(
    (readsRes.data ?? []).map((r) => r.broadcast_id as string)
  );

  const broadcasts: NotificationItem[] = (broadcastRes.data ?? []).map((b) => ({
    id: b.id as string,
    recipient_id: userId,
    type: b.type as NotificationItem["type"],
    title: b.title as string,
    body: b.body as string,
    link_url: (b.link_url as string | null) ?? null,
    is_read: readSet.has(b.id as string),
    created_at: b.created_at as string,
  }));

  return [...personal, ...broadcasts]
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )
    .slice(0, 40);
}

export async function getUserOwnPosts(userId: string): Promise<Post[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("posts")
    .select(POST_FEED_COLUMNS)
    .eq("author_id", userId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    throw new Error(`Unable to load your posts: ${error.message}`);
  }

  return (data ?? []) as unknown as Post[];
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
    const { data, error } = await supabase
      .from("posts")
      .select(POST_FEED_COLUMNS)
      .eq("id", postId)
      .maybeSingle();

    if (error) {
      throw new Error(`Unable to load post: ${error.message}`);
    }

    if (data) {
      const [hydratedList, { data: reactionsData }, comments] =
        await Promise.all([
          hydratePublicPosts(supabase, [data as unknown as Post]),
          supabase
            .from("reactions")
            .select("profile_id")
            .eq("post_id", postId),
          fetchPostCommentsWithClient(supabase, postId),
        ]);

      const post = hydratedList[0];
      if (post) {
        return {
          post: {
            ...post,
            reaction_count: (reactionsData ?? []).length,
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
  }

  if (isDevPreviewEnabled()) {
    const sample = DEV_PREVIEW_POSTS.find((p) => p.id === postId) ?? null;
    if (sample) {
      return { post: sample, comments: [], isPreview: true };
    }
  }

  return null;
}
