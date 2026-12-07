import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type AdminEventsResponse,
  type AdminMasjidsResponse,
  type AdminMessagesResponse,
  deleteEventAdminApi,
  deleteEventRegistrationAdminApi,
  deleteOwnPostApi,
  deleteResourceAdminApi,
  fetchAdminEventsApi,
  fetchAdminMasjidsApi,
  fetchAdminMembersApi,
  fetchAdminMessagesApi,
  fetchAdminModerationApi,
  fetchAdminOverviewApi,
  fetchAdminPostsApi,
  fetchAdminReportsApi,
  fetchAdminResourcesApi,
  fetchMediaUploadStatus,
  fetchMobileFeed,
  fetchMobileGallery,
  fetchMobilePostDetail,
  fetchPostCommentsApi,
  moderateCommentAdminApi,
  moderatePostAdminApi,
  postCommentApi,
  publishAnnouncementAdminApi,
  replyContactMessageApi,
  resolveReportAdminApi,
  retryContactAdminEmailApi,
  reviewJoinRequestAdminApi,
  reviewMasjidAdminApi,
  sendEventReminderAdminApi,
  submitJoinRequestApi,
  toggleContactMessageReadApi,
  toggleEventStatusAdminApi,
  toggleMasjidStatusAdminApi,
  toggleResourcePublishAdminApi,
  updateMemberAdminApi,
  upsertEventAdminApi,
  upsertResourceAdminApi,
} from "@/lib/api-client";
import {
  cancelJoinRequestDirect,
  clearSalahEntryDirect,
  deleteCommentDirect,
  editOwnPendingPostDirect,
  fetchActiveMasjidsCountDirect,
  fetchActiveMasjidsDirect,
  fetchEventBySlugDirect,
  fetchEventsDirect,
  fetchMasjidBySlugDirect,
  fetchNotificationsDirect,
  fetchResourcesDirect,
  fetchSalahEntriesDirect,
  fetchUnreadNotificationCountDirect,
  fetchUserMembershipsDirect,
  fetchUserOwnPostsDirect,
  leaveMasjidDirect,
  markAllNotificationsReadDirect,
  markNotificationReadDirect,
  registerForEventDirect,
  submitReportDirect,
  toggleReactionDirect,
  updateCommentDirect,
  updateProfileDirect,
  upsertSalahEntryDirect,
} from "@/lib/supabase-data";
import { useAuth } from "@/providers/AuthProvider";
import type {
  AccountStatus,
  CommentItem,
  FeedFilter,
  ModerationStatus,
  NotificationItem,
  Post,
  PrayerName,
  ReactionType,
  ReportItem,
  ReportStatus,
  SalahEntry,
  SalahStatus,
  UserRole,
} from "@/types/database";

export const queryKeys = {
  masjidsCount: () => ["masjids-count"] as const,
  masjids: (district?: string, query?: string) =>
    ["masjids", district ?? "all", query ?? ""] as const,
  masjidDetail: (slug: string) => ["masjid", slug] as const,
  events: (query?: string, chapterId?: string) =>
    ["events", query ?? "", chapterId ?? "all"] as const,
  eventDetail: (slug: string) => ["event", slug] as const,
  resources: (type?: string, query?: string) =>
    ["resources", type ?? "all", query ?? ""] as const,
  memberships: (userId?: string) => ["memberships", userId ?? "anon"] as const,
  ownPosts: (userId?: string) => ["own-posts", userId ?? "anon"] as const,
  notifications: (userId?: string) =>
    ["notifications", userId ?? "anon"] as const,
  unreadCount: (userId?: string) =>
    ["unread-notifications", userId ?? "anon"] as const,
  mediaUploadStatus: (userId?: string) =>
    ["media-upload-status", userId ?? "anon"] as const,
  communityFeed: (
    tab: FeedFilter,
    chapterSlug?: string,
    category?: string,
    q?: string
  ) => ["community-feed", tab, chapterSlug ?? "", category ?? "", q ?? ""] as const,
  postDetail: (postId: string) => ["post-detail", postId] as const,
  postComments: (postId: string) => ["post-comments", postId] as const,
  gallery: (chapterSlug?: string, category?: string, dateRange?: string) =>
    ["gallery", chapterSlug ?? "", category ?? "", dateRange ?? ""] as const,
  adminOverview: (userId?: string) =>
    ["admin-overview", userId ?? "anon"] as const,
  adminPosts: (status: ModerationStatus) => ["admin-posts", status] as const,
  adminMasjids: (userId?: string) => ["admin-masjids", userId ?? "anon"] as const,
  adminReports: (userId?: string) => ["admin-reports", userId ?? "anon"] as const,
  adminMembers: (search?: string, role?: string, status?: string, page?: number) =>
    ["admin-members", search ?? "", role ?? "", status ?? "", page ?? 1] as const,
  adminEvents: (userId?: string) => ["admin-events", userId ?? "anon"] as const,
  adminResources: () => ["admin-resources"] as const,
  adminMessages: () => ["admin-messages"] as const,
  adminModeration: () => ["admin-moderation"] as const,
  salahEntries: (userId?: string, start?: string, end?: string) =>
    ["salah-entries", userId ?? "anon", start ?? "", end ?? ""] as const,
};

export function useMasjidsCount() {
  return useQuery({
    queryKey: queryKeys.masjidsCount(),
    queryFn: fetchActiveMasjidsCountDirect,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
}

export function useMasjids(district?: string, query?: string) {
  return useQuery({
    queryKey: queryKeys.masjids(district, query),
    queryFn: () => fetchActiveMasjidsDirect({ district, query }),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
}

export function useMasjidDetail(slug: string) {
  return useQuery({
    queryKey: queryKeys.masjidDetail(slug),
    queryFn: () => fetchMasjidBySlugDirect(slug),
    enabled: Boolean(slug),
    staleTime: 2 * 60_000,
    gcTime: 15 * 60_000,
  });
}

export function useEvents(query?: string, chapterId?: string) {
  return useQuery({
    queryKey: queryKeys.events(query, chapterId),
    queryFn: () => fetchEventsDirect({ query, chapterId }),
    staleTime: 3 * 60_000,
    gcTime: 20 * 60_000,
  });
}

export function useEventDetail(slug: string) {
  return useQuery({
    queryKey: queryKeys.eventDetail(slug),
    queryFn: () => fetchEventBySlugDirect(slug),
    enabled: Boolean(slug),
    staleTime: 2 * 60_000,
    gcTime: 15 * 60_000,
  });
}

export function useResources(resourceType?: string, query?: string) {
  return useQuery({
    queryKey: queryKeys.resources(resourceType, query),
    queryFn: () => fetchResourcesDirect({ resourceType, query }),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
}

export function useUserMemberships() {
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.memberships(user?.id),
    queryFn: () => fetchUserMembershipsDirect(user!.id),
    enabled: Boolean(user?.id),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function useUserOwnPosts() {
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.ownPosts(user?.id),
    queryFn: () => fetchUserOwnPostsDirect(user!.id),
    enabled: Boolean(user?.id),
    staleTime: 45_000,
    gcTime: 10 * 60_000,
  });
}

export function useNotifications() {
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.notifications(user?.id),
    queryFn: () => fetchNotificationsDirect(user!.id),
    enabled: Boolean(user?.id),
    staleTime: 30_000,
    gcTime: 10 * 60_000,
  });
}

export function useUnreadNotificationCount() {
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.unreadCount(user?.id),
    queryFn: fetchUnreadNotificationCountDirect,
    enabled: Boolean(user?.id),
    staleTime: 30_000,
    gcTime: 10 * 60_000,
  });
}

export function useMediaUploadStatus() {
  const { user, isActiveMember } = useAuth();
  return useQuery({
    queryKey: queryKeys.mediaUploadStatus(user?.id),
    queryFn: fetchMediaUploadStatus,
    enabled: Boolean(user?.id && isActiveMember),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function useCommunityFeed(params: {
  tab: FeedFilter;
  chapterSlug?: string;
  category?: string;
  q?: string;
}) {
  return useInfiniteQuery({
    queryKey: queryKeys.communityFeed(
      params.tab,
      params.chapterSlug,
      params.category,
      params.q
    ),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      fetchMobileFeed({
        tab: params.tab,
        chapterSlug: params.chapterSlug,
        category: params.category,
        q: params.q,
        page: pageParam,
      }),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  });
}

export function usePostDetail(postId: string) {
  return useQuery({
    queryKey: queryKeys.postDetail(postId),
    queryFn: () => fetchMobilePostDetail(postId),
    enabled: Boolean(postId),
    staleTime: 45_000,
    gcTime: 10 * 60_000,
  });
}

export function usePostComments(postId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.postComments(postId),
    queryFn: () => fetchPostCommentsApi(postId),
    enabled: Boolean(postId && enabled),
    staleTime: 30_000,
    gcTime: 10 * 60_000,
  });
}

export function useGallery(params: {
  chapterSlug?: string;
  category?: string;
  dateRange?: string;
}) {
  return useInfiniteQuery({
    queryKey: queryKeys.gallery(
      params.chapterSlug,
      params.category,
      params.dateRange
    ),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      fetchMobileGallery({
        chapterSlug: params.chapterSlug,
        category: params.category,
        dateRange: params.dateRange,
        page: pageParam,
      }),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    staleTime: 90_000,
    gcTime: 15 * 60_000,
  });
}

export function useToggleReactionMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({
      postId,
      reactionType,
      viewerReaction,
      currentlyReacted,
    }: {
      postId: string;
      reactionType: ReactionType;
      viewerReaction: ReactionType | null;
      currentlyReacted: boolean;
    }) => {
      if (!user) throw new Error("Please sign in to react.");
      return toggleReactionDirect(user.id, postId, {
        reactionType,
        viewerReaction,
        currentlyReacted,
      });
    },
    onMutate: async (vars) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: ["community-feed"] }),
        qc.cancelQueries({ queryKey: queryKeys.postDetail(vars.postId) }),
      ]);

      const previousFeeds = qc.getQueriesData<{
        pages?: Array<{ posts: Post[]; hasMore: boolean }>;
      }>({ queryKey: ["community-feed"] });
      const previousDetail = qc.getQueryData<{
        post: Post;
        comments: CommentItem[];
      }>(queryKeys.postDetail(vars.postId));

      const isSame =
        vars.currentlyReacted &&
        (vars.viewerReaction === vars.reactionType ||
          vars.viewerReaction === null);
      const nextReacted = !isSame;
      const nextReactionType: ReactionType | null = nextReacted
        ? vars.reactionType
        : null;

      const patchPost = (post: Post): Post => {
        if (post.id !== vars.postId) return post;
        const prevCount = post.reaction_count ?? 0;
        const prevReacted = Boolean(post.viewer_has_reacted);
        const nextCount = nextReacted
          ? prevReacted
            ? prevCount
            : prevCount + 1
          : Math.max(0, prevCount - 1);

        const nextBreakdown = { ...(post.reaction_counts ?? {}) };
        if (prevReacted && vars.viewerReaction) {
          nextBreakdown[vars.viewerReaction] = Math.max(
            0,
            (nextBreakdown[vars.viewerReaction] ?? 1) - 1
          );
        }
        if (nextReacted && nextReactionType) {
          nextBreakdown[nextReactionType] =
            (nextBreakdown[nextReactionType] ?? 0) + 1;
        }

        return {
          ...post,
          reaction_count: nextCount,
          reaction_counts: nextBreakdown,
          viewer_has_reacted: nextReacted,
          viewer_reaction: nextReactionType,
        };
      };

      qc.setQueriesData<{
        pages?: Array<{ posts: Post[]; hasMore: boolean }>;
      }>({ queryKey: ["community-feed"] }, (old) => {
        if (!old?.pages) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            posts: page.posts.map(patchPost),
          })),
        };
      });

      qc.setQueryData<{ post: Post; comments: CommentItem[] }>(
        queryKeys.postDetail(vars.postId),
        (old) => (old ? { ...old, post: patchPost(old.post) } : old)
      );

      return { previousFeeds, previousDetail };
    },
    onError: (_err, vars, ctx) => {
      if (ctx?.previousFeeds) {
        for (const [key, data] of ctx.previousFeeds) {
          qc.setQueryData(key, data);
        }
      }
      if (ctx?.previousDetail !== undefined) {
        qc.setQueryData(queryKeys.postDetail(vars.postId), ctx.previousDetail);
      }
    },
    onSuccess: (res, vars) => {
      qc.setQueryData<{ post: Post; comments: CommentItem[] }>(
        queryKeys.postDetail(vars.postId),
        (old) =>
          old
            ? {
                ...old,
                post: {
                  ...old.post,
                  viewer_has_reacted: res.reacted,
                  viewer_reaction: res.reactionType,
                },
              }
            : old
      );
    },
  });
}

export function useAddCommentMutation(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (content: string) => postCommentApi(postId, content),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.postComments(postId) });
      qc.invalidateQueries({ queryKey: queryKeys.postDetail(postId) });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
    },
  });
}

export function useUpdateCommentMutation(postId: string) {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      commentId,
      content,
    }: {
      commentId: string;
      content: string;
    }) => {
      if (!user) throw new Error("Sign in required.");
      return updateCommentDirect(user.id, commentId, content);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.postComments(postId) });
      qc.invalidateQueries({ queryKey: queryKeys.postDetail(postId) });
    },
  });
}

export function useDeleteCommentMutation(postId: string) {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (commentId: string) => {
      if (!user) throw new Error("Sign in required.");
      return deleteCommentDirect(user.id, commentId);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.postComments(postId) });
      qc.invalidateQueries({ queryKey: queryKeys.postDetail(postId) });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
    },
  });
}

export function useDeleteOwnPostMutation() {
  const { user, refreshProfile } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) => deleteOwnPostApi(postId),
    onSuccess: async () => {
      await refreshProfile();
      qc.invalidateQueries({ queryKey: queryKeys.ownPosts(user?.id) });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
      qc.invalidateQueries({ queryKey: queryKeys.mediaUploadStatus(user?.id) });
    },
  });
}

export function useEditPendingPostMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, content }: { postId: string; content: string }) => {
      if (!user) throw new Error("Sign in required.");
      return editOwnPendingPostDirect(user.id, postId, content);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.ownPosts(user?.id) });
    },
  });
}

export function useLeaveMasjidMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (chapterId: string) => {
      if (!user) throw new Error("Sign in required.");
      return leaveMasjidDirect(user.id, chapterId);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.memberships(user?.id) });
      qc.invalidateQueries({ queryKey: ["masjids"] });
      qc.invalidateQueries({ queryKey: ["masjid"] });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
    },
  });
}

export function useCancelJoinRequestMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (requestId: string) => {
      if (!user) throw new Error("Sign in required.");
      return cancelJoinRequestDirect(user.id, requestId);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.memberships(user?.id) });
    },
  });
}

export function useSubmitJoinRequestMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: submitJoinRequestApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.memberships(user?.id) });
    },
  });
}

export function useRegisterEventMutation() {
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: {
      eventId: string;
      registrantName: string;
      registrantEmail: string;
      participantType: "adult" | "parent_for_minor";
      guardianConfirmed: boolean;
      notes?: string;
    }) => registerForEventDirect({ ...input, profileId: user?.id ?? null }),
  });
}

export function useSubmitReportMutation() {
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: {
      targetType: "post" | "comment";
      targetId: string;
      reasonCategory: string;
      details?: string;
    }) => {
      if (!user) throw new Error("Sign in required.");
      return submitReportDirect({
        reporterId: user.id,
        ...input,
      });
    },
  });
}

export function useUpdateProfileMutation() {
  const { user, refreshProfile } = useAuth();
  return useMutation({
    mutationFn: (input: {
      displayName: string;
      district?: string;
      area?: string;
      bio?: string;
    }) => {
      if (!user) throw new Error("Sign in required.");
      return updateProfileDirect(user.id, input);
    },
    onSuccess: async () => {
      await refreshProfile();
    },
  });
}

export function useMarkNotificationReadMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => {
      if (!user) throw new Error("Sign in required.");
      return markNotificationReadDirect(user.id, notificationId);
    },
    onMutate: async (notificationId) => {
      const notifKey = queryKeys.notifications(user?.id);
      const countKey = queryKeys.unreadCount(user?.id);
      await Promise.all([
        qc.cancelQueries({ queryKey: notifKey }),
        qc.cancelQueries({ queryKey: countKey }),
      ]);
      const prevList = qc.getQueryData<NotificationItem[]>(notifKey);
      const prevCount = qc.getQueryData<number>(countKey);

      const wasUnread = prevList?.some(
        (n) => n.id === notificationId && !n.is_read
      );
      if (prevList) {
        qc.setQueryData<NotificationItem[]>(notifKey, (old) =>
          old?.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n))
        );
      }
      if (wasUnread && typeof prevCount === "number") {
        qc.setQueryData<number>(countKey, Math.max(0, prevCount - 1));
      }
      return { prevList, prevCount };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prevList !== undefined) {
        qc.setQueryData(queryKeys.notifications(user?.id), ctx.prevList);
      }
      if (ctx?.prevCount !== undefined) {
        qc.setQueryData(queryKeys.unreadCount(user?.id), ctx.prevCount);
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: queryKeys.notifications(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.unreadCount(user?.id) });
    },
  });
}

export function useMarkAllNotificationsReadMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => {
      if (!user) throw new Error("Sign in required.");
      return markAllNotificationsReadDirect(user.id);
    },
    onMutate: async () => {
      const notifKey = queryKeys.notifications(user?.id);
      const countKey = queryKeys.unreadCount(user?.id);
      await Promise.all([
        qc.cancelQueries({ queryKey: notifKey }),
        qc.cancelQueries({ queryKey: countKey }),
      ]);
      const prevList = qc.getQueryData<NotificationItem[]>(notifKey);
      const prevCount = qc.getQueryData<number>(countKey);

      qc.setQueryData<NotificationItem[]>(notifKey, (old) =>
        old?.map((n) => (n.is_read ? n : { ...n, is_read: true }))
      );
      qc.setQueryData<number>(countKey, 0);
      return { prevList, prevCount };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prevList !== undefined) {
        qc.setQueryData(queryKeys.notifications(user?.id), ctx.prevList);
      }
      if (ctx?.prevCount !== undefined) {
        qc.setQueryData(queryKeys.unreadCount(user?.id), ctx.prevCount);
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: queryKeys.notifications(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.unreadCount(user?.id) });
    },
  });
}

// -----------------------------------------------------------------------------
// Role-Gated Admin Hooks
// -----------------------------------------------------------------------------

export function useAdminOverview() {
  const { user, profile, isActiveMember } = useAuth();
  const isStaff = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "chapter_coordinator" ||
        profile.role === "moderator" ||
        profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminOverview(user?.id),
    queryFn: fetchAdminOverviewApi,
    enabled: isStaff,
    staleTime: 15_000,
  });
}

export function useAdminPosts(status: ModerationStatus) {
  const { profile, isActiveMember } = useAuth();
  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminPosts(status),
    queryFn: () => fetchAdminPostsApi(status),
    enabled: isMod,
    staleTime: 10_000,
  });
}

export function useModeratePostMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: moderatePostAdminApi,
    onSuccess: (_res, vars) => {
      qc.setQueriesData<{ posts: Post[]; status: ModerationStatus }>(
        { queryKey: ["admin-posts"] },
        (old) => {
          if (!old || old.status === vars.decision) return old;
          return {
            ...old,
            posts: old.posts.filter((p) => p.id !== vars.postId),
          };
        }
      );
      qc.invalidateQueries({ queryKey: ["admin-posts"] });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
      qc.invalidateQueries({ queryKey: ["gallery"] });
    },
  });
}

export function useAdminMasjids() {
  const { user, profile, isActiveMember } = useAuth();
  const isStaff = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "chapter_coordinator" ||
        profile.role === "moderator" ||
        profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminMasjids(user?.id),
    queryFn: fetchAdminMasjidsApi,
    enabled: isStaff,
    staleTime: 15_000,
  });
}

export function useReviewMasjidMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: reviewMasjidAdminApi,
    onSuccess: (_res, vars) => {
      qc.setQueryData<AdminMasjidsResponse>(
        queryKeys.adminMasjids(user?.id),
        (old) => {
          if (!old) return old;
          return {
            ...old,
            chapters: old.chapters.map((c) =>
              c.id === vars.chapterId
                ? {
                    ...c,
                    status: vars.decision === "approved" ? "active" : "rejected",
                  }
                : c
            ),
          };
        }
      );
      qc.invalidateQueries({ queryKey: queryKeys.adminMasjids(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["masjids"] });
    },
  });
}

export function useToggleMasjidStatusMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: toggleMasjidStatusAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminMasjids(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["masjids"] });
    },
  });
}

export function usePublishAnnouncementMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: publishAnnouncementAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminMasjids(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
    },
  });
}

export function useReviewJoinRequestMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: reviewJoinRequestAdminApi,
    onSuccess: (_res, vars) => {
      qc.setQueryData<AdminMasjidsResponse>(
        queryKeys.adminMasjids(user?.id),
        (old) => {
          if (!old) return old;
          return {
            ...old,
            joinRequests: old.joinRequests.map((r) =>
              r.id === vars.requestId ? { ...r, status: vars.decision } : r
            ),
          };
        }
      );
      qc.invalidateQueries({ queryKey: queryKeys.adminMasjids(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["masjids"] });
    },
  });
}

export function useAdminReports() {
  const { user, profile, isActiveMember } = useAuth();
  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminReports(user?.id),
    queryFn: fetchAdminReportsApi,
    enabled: isMod,
    staleTime: 15_000,
  });
}

export function useResolveReportMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      reportId: string;
      status: ReportStatus;
      resolutionNote?: string;
      removeTargetContent?: boolean;
    }) => resolveReportAdminApi(params),
    onSuccess: (_res, vars) => {
      qc.setQueryData<{ reports: ReportItem[] }>(
        queryKeys.adminReports(user?.id),
        (old) => {
          if (!old) return old;
          return {
            ...old,
            reports: old.reports.map((r) =>
              r.id === vars.reportId ? { ...r, status: vars.status } : r
            ),
          };
        }
      );
      qc.invalidateQueries({ queryKey: queryKeys.adminReports(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
    },
  });
}

export function useAdminMembers(filters?: {
  search?: string;
  role?: string;
  status?: string;
  page?: number;
}) {
  const { profile, isActiveMember } = useAuth();
  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminMembers(
      filters?.search,
      filters?.role,
      filters?.status,
      filters?.page
    ),
    queryFn: () => fetchAdminMembersApi(filters),
    enabled: isMod,
    staleTime: 15_000,
  });
}

export function useUpdateMemberMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      memberId: string;
      role?: UserRole;
      status?: AccountStatus;
      reason?: string;
    }) => updateMemberAdminApi(params),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-members"] });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
    },
  });
}

// -----------------------------------------------------------------------------
// Salah Tracker + New Admin Hooks (Events, Resources, Messages, Moderation)
// -----------------------------------------------------------------------------

export function useSalahEntries(startDate: string, endDate: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.salahEntries(user?.id, startDate, endDate),
    queryFn: () => fetchSalahEntriesDirect(user!.id, startDate, endDate),
    enabled: Boolean(user?.id && startDate && endDate),
    staleTime: 30_000,
    gcTime: 10 * 60_000,
  });
}

export function useUpsertSalahMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      prayerDate: string;
      prayerName: PrayerName;
      status: SalahStatus;
    }) => upsertSalahEntryDirect({ userId: user!.id, ...params }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ["salah-entries"] });
      const prev = qc.getQueriesData<SalahEntry[]>({
        queryKey: ["salah-entries"],
      });
      const nowIso = new Date().toISOString();
      qc.setQueriesData<SalahEntry[]>(
        { queryKey: ["salah-entries"] },
        (old) => {
          if (!old) return old;
          const idx = old.findIndex(
            (e) =>
              e.prayer_date === vars.prayerDate &&
              e.prayer_name === vars.prayerName
          );
          if (idx >= 0) {
            return old.map((e, i) =>
              i === idx ? { ...e, status: vars.status, updated_at: nowIso } : e
            );
          }
          return [
            {
              id: `opt-${vars.prayerDate}-${vars.prayerName}`,
              user_id: user?.id ?? "",
              prayer_date: vars.prayerDate,
              prayer_name: vars.prayerName,
              status: vars.status,
              created_at: nowIso,
              updated_at: nowIso,
            },
            ...old,
          ];
        }
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) {
        for (const [key, data] of ctx.prev) {
          qc.setQueryData(key, data);
        }
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["salah-entries"] });
    },
  });
}

export function useClearSalahMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { prayerDate: string; prayerName: PrayerName }) =>
      clearSalahEntryDirect({ userId: user!.id, ...params }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ["salah-entries"] });
      const prev = qc.getQueriesData<SalahEntry[]>({
        queryKey: ["salah-entries"],
      });
      qc.setQueriesData<SalahEntry[]>(
        { queryKey: ["salah-entries"] },
        (old) =>
          old?.filter(
            (e) =>
              !(
                e.prayer_date === vars.prayerDate &&
                e.prayer_name === vars.prayerName
              )
          )
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) {
        for (const [key, data] of ctx.prev) {
          qc.setQueryData(key, data);
        }
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["salah-entries"] });
    },
  });
}

export function useAdminEvents() {
  const { user, profile, isActiveMember } = useAuth();
  const isStaff = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "chapter_coordinator" ||
        profile.role === "moderator" ||
        profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminEvents(user?.id),
    queryFn: fetchAdminEventsApi,
    enabled: isStaff,
    staleTime: 15_000,
  });
}

export function useUpsertEventMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: upsertEventAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminEvents(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useToggleEventStatusMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: toggleEventStatusAdminApi,
    onSuccess: (_res, vars) => {
      qc.setQueryData<AdminEventsResponse>(
        queryKeys.adminEvents(user?.id),
        (old) =>
          old
            ? {
                ...old,
                events: old.events.map((e) =>
                  e.id === vars.eventId ? { ...e, status: vars.status } : e
                ),
              }
            : old
      );
      qc.invalidateQueries({ queryKey: queryKeys.adminEvents(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useDeleteEventMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteEventAdminApi,
    onSuccess: (_res, eventId) => {
      qc.setQueryData<AdminEventsResponse>(
        queryKeys.adminEvents(user?.id),
        (old) =>
          old
            ? {
                ...old,
                events: old.events.filter((e) => e.id !== eventId),
              }
            : old
      );
      qc.invalidateQueries({ queryKey: queryKeys.adminEvents(user?.id) });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
      qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useSendEventReminderMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: sendEventReminderAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminEvents(user?.id) });
    },
  });
}

export function useDeleteEventRegistrationMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteEventRegistrationAdminApi,
    onSuccess: (_res, registrationId) => {
      qc.setQueryData<AdminEventsResponse>(
        queryKeys.adminEvents(user?.id),
        (old) =>
          old
            ? {
                ...old,
                registrations: old.registrations.filter(
                  (r) => r.id !== registrationId
                ),
              }
            : old
      );
      qc.invalidateQueries({ queryKey: queryKeys.adminEvents(user?.id) });
    },
  });
}

export function useAdminResources() {
  const { profile, isActiveMember } = useAuth();
  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminResources(),
    queryFn: fetchAdminResourcesApi,
    enabled: isMod,
    staleTime: 15_000,
  });
}

export function useUpsertResourceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: upsertResourceAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminResources() });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      qc.invalidateQueries({ queryKey: ["resources"] });
    },
  });
}

export function useToggleResourcePublishMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: toggleResourcePublishAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminResources() });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      qc.invalidateQueries({ queryKey: ["resources"] });
    },
  });
}

export function useDeleteResourceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteResourceAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminResources() });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      qc.invalidateQueries({ queryKey: ["resources"] });
    },
  });
}

export function useAdminMessages() {
  const { profile, isActiveMember } = useAuth();
  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminMessages(),
    queryFn: fetchAdminMessagesApi,
    enabled: isMod,
    staleTime: 10_000,
  });
}

export function useToggleContactReadMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: toggleContactMessageReadApi,
    onSuccess: (_res, vars) => {
      qc.setQueryData<AdminMessagesResponse>(
        queryKeys.adminMessages(),
        (old) =>
          old
            ? {
                ...old,
                messages: old.messages.map((m) =>
                  m.id === vars.messageId ? { ...m, is_read: vars.isRead } : m
                ),
              }
            : old
      );
      qc.invalidateQueries({ queryKey: queryKeys.adminMessages() });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
    },
  });
}

export function useReplyContactMessageMutation() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: replyContactMessageApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminMessages() });
      qc.invalidateQueries({ queryKey: queryKeys.adminOverview(user?.id) });
    },
  });
}

export function useRetryContactAdminEmailMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: retryContactAdminEmailApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminMessages() });
    },
  });
}

export function useAdminModeration() {
  const { profile, isActiveMember } = useAuth();
  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );
  return useQuery({
    queryKey: queryKeys.adminModeration(),
    queryFn: fetchAdminModerationApi,
    enabled: isMod,
    staleTime: 10_000,
  });
}

export function useModerateCommentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: moderateCommentAdminApi,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminModeration() });
      qc.invalidateQueries({ queryKey: ["community-feed"] });
    },
  });
}
