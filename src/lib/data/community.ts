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
  ReactionType,
} from "@/lib/types/database";
import { POST_CATEGORY_LABELS } from "@/lib/constants/post-categories";
import {
  getCachedAllActiveChapters,
  hydratePublicPosts,
  isMissingColumnError,
  POST_IMAGE_COLUMNS,
  POST_IMAGE_COLUMNS_LEGACY,
  PUBLIC_PROFILE_COLUMNS,
  type PublicMediaResolutionDeps,
} from "@/lib/data/public";
import type { SupabaseClient } from "@supabase/supabase-js";

export type FeedFilter = "for-you" | "latest" | "my-chapter" | "explore";

const PAGE_SIZE = 10;
const buildPostFeedColumns = (imageCols: string) =>
  `id, author_id, chapter_id, content, activity_category, status, contains_minor_imagery, parental_consent_attested, moderation_reason, moderated_by, moderated_at, published_at, created_at, updated_at, chapter:chapters(id, slug, name, district), images:post_images(${imageCols})`;
const POST_FEED_COLUMNS = buildPostFeedColumns(POST_IMAGE_COLUMNS);
const POST_FEED_COLUMNS_LEGACY = buildPostFeedColumns(POST_IMAGE_COLUMNS_LEGACY);

const VALID_REACTION_TYPES = new Set<ReactionType>([
  "heart",
  "dua",
  "mashaallah",
  "subhanallah",
  "ameen",
]);

function normalizeReactionType(val: unknown): ReactionType {
  return typeof val === "string" && VALID_REACTION_TYPES.has(val as ReactionType)
    ? (val as ReactionType)
    : "heart";
}

async function fetchReactionsBreakdown(
  supabase: SupabaseClient,
  postIds: string[],
  viewerId?: string | null
): Promise<{
  counts: Map<string, number>;
  breakdown: Map<string, Partial<Record<ReactionType, number>>>;
  viewerReacted: Set<string>;
  viewerReaction: Map<string, ReactionType>;
}> {
  let rows: Array<{
    post_id: string;
    profile_id: string;
    reaction_type?: string | null;
  }> = [];

  const withTypeRes = await supabase
    .from("reactions")
    .select("post_id, profile_id, reaction_type")
    .in("post_id", postIds);

  if (withTypeRes.error && isMissingColumnError(withTypeRes.error)) {
    const legacyRes = await supabase
      .from("reactions")
      .select("post_id, profile_id")
      .in("post_id", postIds);
    rows = (legacyRes.data ?? []) as typeof rows;
  } else {
    rows = (withTypeRes.data ?? []) as typeof rows;
  }

  const counts = new Map<string, number>();
  const breakdown = new Map<string, Partial<Record<ReactionType, number>>>();
  const viewerReacted = new Set<string>();
  const viewerReaction = new Map<string, ReactionType>();

  for (const r of rows) {
    const kind = normalizeReactionType(r.reaction_type);
    counts.set(r.post_id, (counts.get(r.post_id) ?? 0) + 1);
    const mapForPost = breakdown.get(r.post_id) ?? {};
    mapForPost[kind] = (mapForPost[kind] ?? 0) + 1;
    breakdown.set(r.post_id, mapForPost);
    if (viewerId && r.profile_id === viewerId) {
      viewerReacted.add(r.post_id);
      viewerReaction.set(r.post_id, kind);
    }
  }

  return { counts, breakdown, viewerReacted, viewerReaction };
}

export async function queryCommunityFeedPostsWithClient(
  supabase: SupabaseClient,
  params: {
    filter: FeedFilter;
    activeChapter: Chapter | null;
    joinedChapterIds: string[];
    viewerId?: string | null;
    viewerDistrict?: string | null;
    chapters: Chapter[];
    category?: string;
    searchQuery?: string;
    page: number;
    includeReactionBreakdown?: boolean;
  },
  urlDeps?: PublicMediaResolutionDeps
): Promise<{
  posts: Post[];
  hasMore: boolean;
  errorMessage?: string;
}> {
  const offset = Math.max(0, (params.page - 1) * PAGE_SIZE);

  const buildFeedQuery = (selectCols: string) => {
    let query = supabase
      .from("posts")
      .select(selectCols)
      .eq("status", "approved")
      .order("published_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE);

    if (params.activeChapter) {
      query = query.eq("chapter_id", params.activeChapter.id);
    } else if (params.filter === "my-chapter") {
      query = query.in("chapter_id", params.joinedChapterIds);
    } else if (
      params.filter === "for-you" &&
      params.joinedChapterIds.length > 0
    ) {
      query = query.in("chapter_id", params.joinedChapterIds);
    } else if (
      params.filter === "for-you" &&
      params.joinedChapterIds.length === 0 &&
      params.viewerDistrict
    ) {
      const districtChapterIds = params.chapters
        .filter((c) => c.district === params.viewerDistrict)
        .map((c) => c.id);
      if (districtChapterIds.length > 0) {
        query = query.in("chapter_id", districtChapterIds);
      }
    }

    if (params.category && params.category in POST_CATEGORY_LABELS) {
      query = query.eq("activity_category", params.category as PostCategory);
    }

    if (params.searchQuery) {
      const escaped = params.searchQuery
        .trim()
        .slice(0, 80)
        .replace(/[\\%_]/g, (m) => `\\${m}`);
      if (escaped) {
        query = query.ilike("content", `%${escaped}%`);
      }
    }

    return query;
  };

  let { data: rawPosts, error: postErr } = await buildFeedQuery(
    POST_FEED_COLUMNS
  );
  if (isMissingColumnError(postErr)) {
    ({ data: rawPosts, error: postErr } = await buildFeedQuery(
      POST_FEED_COLUMNS_LEGACY
    ));
  }

  if (postErr) {
    return { posts: [], hasMore: false, errorMessage: postErr.message };
  }

  if (!rawPosts || rawPosts.length === 0) {
    return { posts: [], hasMore: false };
  }

  const rows = rawPosts as unknown as Post[];
  const hasMore = rows.length > PAGE_SIZE;
  const pagePosts = rows.slice(0, PAGE_SIZE);
  const postIds = pagePosts.map((p) => p.id);

  if (postIds.length === 0) {
    return { posts: [], hasMore: false };
  }

  const reactionCounts = new Map<string, number>();
  const commentCounts = new Map<string, number>();
  const viewerReacted = new Set<string>();
  let reactionBreakdown: Map<string, Partial<Record<ReactionType, number>>> | undefined;
  let viewerReactionMap: Map<string, ReactionType> | undefined;

  let hydrated: Post[];

  if (params.includeReactionBreakdown) {
    const [hydratedList, summaryRpc] = await Promise.all([
      hydratePublicPosts(supabase, pagePosts, urlDeps),
      supabase.rpc("get_post_engagement_summary", { p_post_ids: postIds }),
    ]);
    hydrated = hydratedList;

    if (!summaryRpc.error && Array.isArray(summaryRpc.data)) {
      reactionBreakdown = new Map();
      viewerReactionMap = new Map();
      for (const row of summaryRpc.data as Array<{
        post_id: string;
        reaction_count: number | string;
        comment_count: number | string;
        viewer_has_reacted: boolean;
        viewer_reaction: string | null;
        reaction_breakdown: Record<string, number | string> | null;
      }>) {
        reactionCounts.set(row.post_id, Number(row.reaction_count) || 0);
        commentCounts.set(row.post_id, Number(row.comment_count) || 0);
        if (row.viewer_has_reacted) {
          viewerReacted.add(row.post_id);
          viewerReactionMap.set(
            row.post_id,
            normalizeReactionType(row.viewer_reaction)
          );
        }
        const parsedBreakdown: Partial<Record<ReactionType, number>> = {};
        if (
          row.reaction_breakdown &&
          typeof row.reaction_breakdown === "object"
        ) {
          for (const [k, v] of Object.entries(row.reaction_breakdown)) {
            const count = Number(v) || 0;
            if (count > 0) {
              const kind = normalizeReactionType(k);
              parsedBreakdown[kind] = (parsedBreakdown[kind] ?? 0) + count;
            }
          }
        }
        reactionBreakdown.set(row.post_id, parsedBreakdown);
      }
    } else {
      const [reactionMeta, commentsRes] = await Promise.all([
        fetchReactionsBreakdown(supabase, postIds, params.viewerId),
        supabase
          .from("comments")
          .select("post_id")
          .in("post_id", postIds)
          .eq("status", "approved"),
      ]);
      reactionBreakdown = reactionMeta.breakdown;
      viewerReactionMap = reactionMeta.viewerReaction;
      for (const [pid, cnt] of reactionMeta.counts.entries()) {
        reactionCounts.set(pid, cnt);
      }
      for (const pid of reactionMeta.viewerReacted) {
        viewerReacted.add(pid);
      }
      for (const c of commentsRes.data ?? []) {
        commentCounts.set(
          c.post_id,
          (commentCounts.get(c.post_id) ?? 0) + 1
        );
      }
    }
  } else {
    const [hydratedList, engagementRpc] = await Promise.all([
      hydratePublicPosts(supabase, pagePosts, urlDeps),
      supabase.rpc("get_post_engagement_counts", { p_post_ids: postIds }),
    ]);
    hydrated = hydratedList;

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
      const [{ data: reactionsData }, { data: commentsData }] = await Promise.all([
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
        reactionCounts.set(r.post_id, (reactionCounts.get(r.post_id) ?? 0) + 1);
        if (params.viewerId && r.profile_id === params.viewerId) {
          viewerReacted.add(r.post_id);
        }
      }
      for (const c of commentsData ?? []) {
        commentCounts.set(c.post_id, (commentCounts.get(c.post_id) ?? 0) + 1);
      }
    }
  }

  return {
    posts: hydrated.map((p) => ({
      ...p,
      reaction_count: reactionCounts.get(p.id) ?? 0,
      ...(reactionBreakdown
        ? { reaction_counts: reactionBreakdown.get(p.id) ?? {} }
        : {}),
      comment_count: commentCounts.get(p.id) ?? 0,
      viewer_has_reacted: viewerReacted.has(p.id),
      ...(viewerReactionMap
        ? { viewer_reaction: viewerReactionMap.get(p.id) ?? null }
        : {}),
    })),
    hasMore,
  };
}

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
      throw new Error("Unable to load community Masjids right now.");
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
      const feedRes = await queryCommunityFeedPostsWithClient(supabase, {
        filter: params.filter,
        activeChapter,
        joinedChapterIds,
        viewerId: params.viewerId,
        viewerDistrict: params.viewerDistrict,
        chapters,
        category: params.category,
        page: params.page,
      });

      if (feedRes.errorMessage) {
        if (!isDevPreviewEnabled()) {
          throw new Error(
            `Unable to load community feed: ${feedRes.errorMessage}`
          );
        }
        console.error("Error loading community feed:", feedRes.errorMessage);
      } else {
        return {
          posts: feedRes.posts,
          hasMore: feedRes.hasMore,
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

export async function fetchPostCommentsWithClient(
  supabase: SupabaseClient,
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

  const runQ = (cols: string) =>
    supabase
      .from("posts")
      .select(cols)
      .eq("author_id", userId)
      .order("created_at", { ascending: false })
      .limit(20);

  let { data, error } = await runQ(POST_FEED_COLUMNS);
  if (isMissingColumnError(error)) {
    ({ data, error } = await runQ(POST_FEED_COLUMNS_LEGACY));
  }

  if (error) {
    throw new Error(`Unable to load your posts: ${error.message}`);
  }

  return (data ?? []) as unknown as Post[];
}

export async function getPostByIdWithClient(
  supabase: SupabaseClient,
  postId: string,
  viewerId?: string | null,
  urlDeps?: PublicMediaResolutionDeps
): Promise<{
  post: Post;
  comments: CommentItem[];
  isPreview: boolean;
} | null> {
  const runQ = (cols: string) =>
    supabase.from("posts").select(cols).eq("id", postId).maybeSingle();

  let { data, error } = await runQ(POST_FEED_COLUMNS);
  if (isMissingColumnError(error)) {
    ({ data, error } = await runQ(POST_FEED_COLUMNS_LEGACY));
  }

  if (error) {
    throw new Error(`Unable to load post: ${error.message}`);
  }

  if (!data) return null;

  const [hydratedList, reactionMeta, comments] = await Promise.all([
    hydratePublicPosts(supabase, [data as unknown as Post], urlDeps),
    fetchReactionsBreakdown(supabase, [postId], viewerId),
    fetchPostCommentsWithClient(supabase, postId),
  ]);

  const post = hydratedList[0];
  if (!post) return null;

  return {
    post: {
      ...post,
      reaction_count: reactionMeta.counts.get(postId) ?? 0,
      reaction_counts: reactionMeta.breakdown.get(postId) ?? {},
      comment_count: comments.length,
      viewer_has_reacted: reactionMeta.viewerReacted.has(postId),
      viewer_reaction: reactionMeta.viewerReaction.get(postId) ?? null,
    },
    comments,
    isPreview: false,
  };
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
    const live = await getPostByIdWithClient(supabase, postId, viewerId);
    if (live) return live;
  }

  if (isDevPreviewEnabled()) {
    const sample = DEV_PREVIEW_POSTS.find((p) => p.id === postId) ?? null;
    if (sample) {
      return { post: sample, comments: [], isPreview: true };
    }
  }

  return null;
}
