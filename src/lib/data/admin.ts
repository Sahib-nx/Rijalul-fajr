import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { mediaService, MEDIA_QUOTAS } from "@/lib/media/media-service";
import { isCloudinaryConfigured } from "@/lib/media/cloudinary-client";
import { buildAuthenticatedGalleryUrls } from "@/lib/media/cloudinary-url";
import { getContactEmailConfigStatus } from "@/lib/email/mailer";
import type {
  Chapter,
  ContactMessage,
  ContactMessageReply,
  EventItem,
  JoinRequestItem,
  MasjidRegistrationDetails,
  Post,
  PostImage,
  Profile,
  PublicProfile,
  ReportItem,
  ResourceItem,
} from "@/lib/types/database";

export interface AdminOverviewMetrics {
  totalMembers: number;
  activeChapters: number;
  totalChapters: number;
  pendingMasjids: number;
  rejectedMasjids: number;
  suspendedMasjids: number;
  totalMasjidMemberships: number;
  pendingPosts: number;
  upcomingEvents: number;
  pendingJoinRequests: number;
  openReports: number;
  unreadContactMessages: number;
  storageBytesUsed: number;
  storageCapBytes: number;
}

export async function getAdminOverviewMetrics(
  providedSupabase?: SupabaseClient
): Promise<{
  metrics: AdminOverviewMetrics;
  recentLogs: Array<{
    id: string;
    action: string;
    target_table: string;
    reason: string | null;
    created_at: string;
    actor_name: string;
  }>;
}> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) {
    return {
      metrics: {
        totalMembers: 0,
        activeChapters: 0,
        totalChapters: 0,
        pendingMasjids: 0,
        rejectedMasjids: 0,
        suspendedMasjids: 0,
        totalMasjidMemberships: 0,
        pendingPosts: 0,
        upcomingEvents: 0,
        pendingJoinRequests: 0,
        openReports: 0,
        unreadContactMessages: 0,
        storageBytesUsed: 0,
        storageCapBytes: MEDIA_QUOTAS.GLOBAL_FREE_TIER_CAP_BYTES,
      },
      recentLogs: [],
    };
  }

  const [statsRpc, logsRows, unreadContactMessages] = await Promise.all([
    supabase.rpc("get_admin_overview_stats").maybeSingle(),
    supabase
      .from("moderation_logs")
      .select("id, actor_id, action, target_table, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(10),
    getAdminUnreadContactCount(supabase),
  ]);

  if (logsRows.error) {
    throw new Error(
      `Unable to load admin overview metrics: ${logsRows.error.message}`
    );
  }

  type OverviewStatsRow = {
    total_members: number | string;
    active_chapters: number | string;
    total_chapters: number | string;
    pending_masjids?: number | string;
    rejected_masjids?: number | string;
    suspended_masjids?: number | string;
    total_masjid_memberships?: number | string;
    pending_posts: number | string;
    upcoming_events: number | string;
    pending_join_requests: number | string;
    open_reports: number | string;
    storage_bytes_used: number | string;
  };

  let metrics: AdminOverviewMetrics;
  const rpcRow = statsRpc.data as OverviewStatsRow | null;

  if (!statsRpc.error && rpcRow && rpcRow.pending_masjids !== undefined) {
    metrics = {
      totalMembers: Number(rpcRow.total_members) || 0,
      activeChapters: Number(rpcRow.active_chapters) || 0,
      totalChapters: Number(rpcRow.total_chapters) || 0,
      pendingMasjids: Number(rpcRow.pending_masjids) || 0,
      rejectedMasjids: Number(rpcRow.rejected_masjids) || 0,
      suspendedMasjids: Number(rpcRow.suspended_masjids) || 0,
      totalMasjidMemberships: Number(rpcRow.total_masjid_memberships) || 0,
      pendingPosts: Number(rpcRow.pending_posts) || 0,
      upcomingEvents: Number(rpcRow.upcoming_events) || 0,
      pendingJoinRequests: Number(rpcRow.pending_join_requests) || 0,
      openReports: Number(rpcRow.open_reports) || 0,
      unreadContactMessages,
      storageBytesUsed: Number(rpcRow.storage_bytes_used) || 0,
      storageCapBytes: MEDIA_QUOTAS.GLOBAL_FREE_TIER_CAP_BYTES,
    };
  } else {
    const nowIso = new Date().toISOString();
    const [
      membersCount,
      totalChaptersCount,
      activeChaptersCount,
      pendingMasjidsCount,
      rejectedMasjidsCount,
      suspendedMasjidsCount,
      membershipsCount,
      pendingPostsCount,
      upcomingEventsCount,
      pendingJoinCount,
      openReportsCount,
      storageRpc,
    ] = await Promise.all([
      supabase.from("profiles").select("id", { count: "exact", head: true }),
      supabase.from("chapters").select("id", { count: "exact", head: true }),
      supabase
        .from("chapters")
        .select("id", { count: "exact", head: true })
        .eq("status", "active"),
      supabase
        .from("chapters")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      supabase
        .from("chapters")
        .select("id", { count: "exact", head: true })
        .eq("status", "rejected"),
      supabase
        .from("chapters")
        .select("id", { count: "exact", head: true })
        .in("status", ["suspended", "inactive"]),
      supabase
        .from("chapter_members")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      supabase
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("status", "published")
        .gte("starts_at", nowIso),
      supabase
        .from("join_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      supabase
        .from("reports")
        .select("id", { count: "exact", head: true })
        .in("status", ["open", "under_review"]),
      supabase.rpc("get_total_media_storage_bytes"),
    ]);

    const totalChapters = totalChaptersCount.count ?? 0;
    const activeChapters = activeChaptersCount.count ?? 0;
    const pendingMasjids = pendingMasjidsCount.count ?? 0;
    const rejectedMasjids = rejectedMasjidsCount.count ?? 0;
    const suspendedMasjids = suspendedMasjidsCount.count ?? 0;

    let storageBytesUsed =
      typeof storageRpc.data === "number" || typeof storageRpc.data === "string"
        ? Number(storageRpc.data) || 0
        : null;

    if (storageRpc.error || storageBytesUsed === null) {
      const { data: storageRows, error: storageRowsErr } = await supabase
        .from("post_images")
        .select("file_size_bytes");
      if (storageRowsErr) {
        throw new Error(
          `Unable to load admin overview metrics: ${storageRowsErr.message}`
        );
      }
      storageBytesUsed = (storageRows ?? []).reduce(
        (sum, r) => sum + (Number(r.file_size_bytes) || 0),
        0
      );
    }

    const primaryError =
      membersCount.error ??
      totalChaptersCount.error ??
      pendingPostsCount.error ??
      upcomingEventsCount.error ??
      pendingJoinCount.error ??
      openReportsCount.error;
    if (primaryError) {
      throw new Error(
        `Unable to load admin overview metrics: ${primaryError.message}`
      );
    }

    metrics = {
      totalMembers: membersCount.count ?? 0,
      activeChapters,
      totalChapters,
      pendingMasjids,
      rejectedMasjids,
      suspendedMasjids,
      totalMasjidMemberships: membershipsCount.count ?? 0,
      pendingPosts: pendingPostsCount.count ?? 0,
      upcomingEvents: upcomingEventsCount.count ?? 0,
      pendingJoinRequests: pendingJoinCount.count ?? 0,
      openReports: openReportsCount.count ?? 0,
      unreadContactMessages,
      storageBytesUsed,
      storageCapBytes: MEDIA_QUOTAS.GLOBAL_FREE_TIER_CAP_BYTES,
    };
  }

  const rawLogs = logsRows.data ?? [];
  const actorIds = [...new Set(rawLogs.map((l) => l.actor_id as string))];
  const actorMap = new Map<string, string>();

  if (actorIds.length > 0) {
    const { data: actorProfiles } = await supabase
      .from("profiles")
      .select("id, display_name")
      .in("id", actorIds);
    for (const p of actorProfiles ?? []) {
      actorMap.set(p.id as string, p.display_name as string);
    }
  }

  return {
    metrics,
    recentLogs: rawLogs.map((l) => ({
      id: l.id as string,
      action: l.action as string,
      target_table: l.target_table as string,
      reason: (l.reason as string | null) ?? null,
      created_at: l.created_at as string,
      actor_name: actorMap.get(l.actor_id as string) ?? "Staff",
    })),
  };
}

export async function getAdminMembersPaginated(
  filters?: {
    search?: string;
    role?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  },
  providedSupabase?: SupabaseClient
): Promise<{
  members: Profile[];
  totalCount: number;
  hasMore: boolean;
}> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) return { members: [], totalCount: 0, hasMore: false };

  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filters?.pageSize ?? 50));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let q = supabase
    .from("profiles")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (filters?.search?.trim()) {
    const clean = filters.search.trim().replace(/[%_,()]/g, "");
    if (clean) {
      q = q.or(`display_name.ilike.%${clean}%,district.ilike.%${clean}%`);
    }
  }

  if (
    filters?.role &&
    ["member", "chapter_coordinator", "moderator", "super_admin"].includes(
      filters.role
    )
  ) {
    q = q.eq("role", filters.role);
  }

  if (
    filters?.status &&
    ["active", "pending", "suspended"].includes(filters.status)
  ) {
    q = q.eq("status", filters.status);
  }

  const { data, count, error } = await q;
  if (error) {
    throw new Error(`Unable to load member records: ${error.message}`);
  }
  const members = (data ?? []) as Profile[];
  const totalCount = count ?? members.length;
  return {
    members,
    totalCount,
    hasMore: from + members.length < totalCount,
  };
}

export async function getAdminMembers(filters?: {
  search?: string;
  role?: string;
  status?: string;
}): Promise<Profile[]> {
  const { members } = await getAdminMembersPaginated({
    ...filters,
    page: 1,
    pageSize: 60,
  });
  return members;
}

export async function getAdminChaptersAndRequests(
  viewerId: string,
  viewerRole: string,
  providedSupabase?: SupabaseClient
): Promise<{
  chapters: Chapter[];
  coordinators: Profile[];
  joinRequests: JoinRequestItem[];
  registrationDetailsByChapterId: Record<string, MasjidRegistrationDetails>;
  chapterMembers: Array<{
    id: string;
    chapter_id: string;
    profile_id: string;
    joined_at: string;
    display_name: string;
    district: string | null;
  }>;
  activeMembers: Array<{
    id: string;
    display_name: string;
    district: string | null;
  }>;
  announcements: Array<{
    id: string;
    chapter_id: string;
    content: string;
    status: string;
    created_at: string;
  }>;
  totalMembershipCount: number;
}> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) {
    return {
      chapters: [],
      coordinators: [],
      joinRequests: [],
      registrationDetailsByChapterId: {},
      chapterMembers: [],
      activeMembers: [],
      announcements: [],
      totalMembershipCount: 0,
    };
  }

  let chaptersQuery = supabase
    .from("chapters")
    .select("*")
    .order("created_at", { ascending: false });

  if (viewerRole === "chapter_coordinator") {
    chaptersQuery = chaptersQuery.eq("coordinator_id", viewerId);
  }

  const isModOrAdmin = viewerRole === "moderator" || viewerRole === "super_admin";

  const [
    { data: chapters, error: chaptersErr },
    { data: coordinators, error: coordErr },
    { data: joinRequests, error: joinReqErr },
    { data: activeMemberRows, error: activeMembersErr },
    regDetailsRes,
    membershipTotalRes,
  ] = await Promise.all([
    chaptersQuery,
    isModOrAdmin
      ? supabase
          .from("profiles")
          .select("*")
          .in("role", ["chapter_coordinator", "moderator", "super_admin"])
          .eq("status", "active")
          .order("display_name", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    isModOrAdmin
      ? supabase
          .from("join_requests")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [], error: null }),
    viewerRole === "super_admin"
      ? supabase
          .from("profiles")
          .select("id, display_name, district")
          .eq("status", "active")
          .order("display_name", { ascending: true })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
    isModOrAdmin
      ? supabase
          .from("masjid_registration_details")
          .select("*")
          .limit(500)
      : Promise.resolve({ data: [], error: null }),
    isModOrAdmin
      ? supabase
          .from("chapter_members")
          .select("id", { count: "exact", head: true })
      : Promise.resolve({ count: 0, error: null }),
  ]);

  const firstErr = chaptersErr ?? coordErr ?? joinReqErr ?? activeMembersErr;
  if (firstErr) {
    throw new Error(
      `Unable to load Masjids and requests: ${firstErr.message}`
    );
  }

  const registrationDetailsByChapterId: Record<
    string,
    MasjidRegistrationDetails
  > = {};
  if (!regDetailsRes.error && Array.isArray(regDetailsRes.data)) {
    for (const row of regDetailsRes.data as MasjidRegistrationDetails[]) {
      registrationDetailsByChapterId[row.chapter_id] = row;
    }
  }

  const chapterRows = (chapters ?? []) as Chapter[];
  const chapterIds = chapterRows.map((c) => c.id);
  const activeMembers = (activeMemberRows ?? []) as Array<{
    id: string;
    display_name: string;
    district: string | null;
  }>;

  let chapterMembers: Array<{
    id: string;
    chapter_id: string;
    profile_id: string;
    joined_at: string;
    display_name: string;
    district: string | null;
  }> = [];

  let announcements: Array<{
    id: string;
    chapter_id: string;
    content: string;
    status: string;
    created_at: string;
  }> = [];

  if (chapterIds.length > 0) {
    const [{ data: cmRows }, { data: annRows }] = await Promise.all([
      supabase
        .from("chapter_members")
        .select("id, chapter_id, profile_id, joined_at")
        .in("chapter_id", chapterIds)
        .order("joined_at", { ascending: false })
        .limit(100),
      supabase
        .from("posts")
        .select("id, chapter_id, content, status, created_at")
        .in("chapter_id", chapterIds)
        .eq("activity_category", "community_announcement")
        .order("created_at", { ascending: false })
        .limit(30),
    ]);

    announcements = (annRows ?? []) as typeof announcements;

    const rawCm = cmRows ?? [];
    const memberIds = [...new Set(rawCm.map((r) => r.profile_id as string))];
    const profileMap = new Map<
      string,
      { display_name: string; district: string | null }
    >();

    if (memberIds.length > 0) {
      const db = hasSupabaseServiceRole()
        ? createSupabaseAdminClient()
        : supabase;
      const { data: profs } = await db
        .from("profiles")
        .select("id, display_name, district")
        .in("id", memberIds);
      for (const p of profs ?? []) {
        profileMap.set(p.id as string, {
          display_name: p.display_name as string,
          district: (p.district as string | null) ?? null,
        });
      }
    }

    chapterMembers = rawCm.map((r) => ({
      id: r.id as string,
      chapter_id: r.chapter_id as string,
      profile_id: r.profile_id as string,
      joined_at: r.joined_at as string,
      display_name:
        profileMap.get(r.profile_id as string)?.display_name ?? "Member",
      district: profileMap.get(r.profile_id as string)?.district ?? null,
    }));
  }

  return {
    chapters: chapterRows,
    coordinators: (coordinators ?? []) as Profile[],
    joinRequests: (joinRequests ?? []) as JoinRequestItem[],
    registrationDetailsByChapterId,
    chapterMembers,
    activeMembers,
    announcements,
    totalMembershipCount: isModOrAdmin
      ? (membershipTotalRes.count ?? chapterMembers.length)
      : chapterMembers.length,
  };
}

export const getAdminMasjidsAndRequests = getAdminChaptersAndRequests;

export async function getAdminCommentsAndHistory(
  mode: "comments" | "history" | "both" = "both",
  providedSupabase?: SupabaseClient
): Promise<{
  comments: Array<{
    id: string;
    post_id: string;
    content: string;
    status: string;
    created_at: string;
    author_name: string;
    post_excerpt: string;
  }>;
  history: Array<{
    id: string;
    action: string;
    target_table: string;
    reason: string | null;
    created_at: string;
    actor_name: string;
  }>;
}> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) return { comments: [], history: [] };

  const includeComments = mode === "comments" || mode === "both";
  const includeHistory = mode === "history" || mode === "both";

  const [
    { data: commentsRaw, error: commentsErr },
    { data: logsRaw, error: logsErr },
  ] = await Promise.all([
    includeComments
      ? supabase
          .from("comments")
          .select("id, post_id, author_id, content, status, created_at")
          .order("created_at", { ascending: false })
          .limit(40)
      : Promise.resolve({ data: [], error: null }),
    includeHistory
      ? supabase
          .from("moderation_logs")
          .select("id, actor_id, action, target_table, reason, created_at")
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (commentsErr || logsErr) {
    throw new Error(
      `Unable to load moderation data: ${commentsErr?.message ?? logsErr?.message}`
    );
  }

  const rawComments = commentsRaw ?? [];
  const rawLogs = logsRaw ?? [];

  const profileIds = [
    ...new Set([
      ...rawComments.map((c) => c.author_id as string),
      ...rawLogs.map((l) => l.actor_id as string),
    ]),
  ];
  const postIds = [...new Set(rawComments.map((c) => c.post_id as string))];

  const db = hasSupabaseServiceRole() ? createSupabaseAdminClient() : supabase;

  const [profilesRes, postsRes] = await Promise.all([
    profileIds.length > 0
      ? db.from("profiles").select("id, display_name").in("id", profileIds)
      : Promise.resolve({ data: [] }),
    postIds.length > 0
      ? db.from("posts").select("id, content").in("id", postIds)
      : Promise.resolve({ data: [] }),
  ]);

  const nameMap = new Map<string, string>(
    (profilesRes.data ?? []).map((p) => [
      p.id as string,
      p.display_name as string,
    ])
  );
  const postMap = new Map<string, string>(
    (postsRes.data ?? []).map((p) => [p.id as string, p.content as string])
  );

  return {
    comments: rawComments.map((c) => ({
      id: c.id as string,
      post_id: c.post_id as string,
      content: c.content as string,
      status: c.status as string,
      created_at: c.created_at as string,
      author_name: nameMap.get(c.author_id as string) ?? "Member",
      post_excerpt: postMap.get(c.post_id as string) ?? "Post",
    })),
    history: rawLogs.map((l) => ({
      id: l.id as string,
      action: l.action as string,
      target_table: l.target_table as string,
      reason: (l.reason as string | null) ?? null,
      created_at: l.created_at as string,
      actor_name: nameMap.get(l.actor_id as string) ?? "Staff",
    })),
  };
}

export async function getAdminPostsForModeration(
  statusFilter: "pending" | "approved" | "rejected" | "removed",
  providedSupabase?: SupabaseClient
): Promise<Post[]> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("posts")
    .select(
      "*, chapter:chapters(id, slug, name, district), images:post_images(*)"
    )
    .eq("status", statusFilter)
    .order("created_at", { ascending: statusFilter === "pending" })
    .limit(30);

  if (error) {
    throw new Error(`Unable to load moderation queue: ${error.message}`);
  }

  const posts = (data ?? []) as Post[];
  if (posts.length === 0) return [];

  const authorIds = [...new Set(posts.map((p) => p.author_id))];
  const pendingPaths: string[] = [];
  for (const post of posts) {
    for (const img of post.images ?? []) {
      if (
        img.storage_bucket === "community-media-pending" &&
        img.storage_path &&
        img.thumbnail_path
      ) {
        pendingPaths.push(img.storage_path, img.thumbnail_path);
      }
    }
  }

  const [{ data: profiles }, signedUrlMap] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, display_name, avatar_url, district, role, is_minor_managed")
      .in("id", authorIds),
    pendingPaths.length > 0 && hasSupabaseServiceRole()
      ? mediaService.getSignedPreviewUrls(pendingPaths)
      : Promise.resolve({} as Record<string, string>),
  ]);

  const authorMap = new Map<string, PublicProfile>();
  for (const p of profiles ?? []) {
    authorMap.set(p.id as string, {
      id: p.id as string,
      safe_display_name: p.display_name as string,
      avatar_url: (p.avatar_url as string | null) ?? null,
      district: (p.district as string | null) ?? null,
      role: p.role as PublicProfile["role"],
      is_minor_managed: Boolean(p.is_minor_managed),
    });
  }

  const cloudinaryReady = isCloudinaryConfigured();
  return posts.map((post) => {
    const resolvedImages: PostImage[] = (post.images ?? [])
      .slice()
      .sort((a, b) => a.display_order - b.display_order)
      .map((img) => {
        let resolvedUrl: string | undefined;
        let resolvedThumb: string | undefined;

        if (
          post.status === "approved" &&
          (img.storage_provider === "cloudinary" || img.storage_bucket === "cloudinary") &&
          img.cloudinary_public_id &&
          img.cloudinary_version &&
          cloudinaryReady
        ) {
          const urls = buildAuthenticatedGalleryUrls({
            publicId: img.cloudinary_public_id,
            version: img.cloudinary_version,
            format: img.cloudinary_format,
            eagerTransform: img.cloudinary_eager_transform,
          });
          resolvedUrl = urls.fullUrl;
          resolvedThumb = urls.thumbnailUrl;
        } else if (
          img.storage_bucket === "community-media-pending" &&
          img.storage_path &&
          img.thumbnail_path
        ) {
          resolvedUrl = signedUrlMap[img.storage_path];
          resolvedThumb = signedUrlMap[img.thumbnail_path];
        } else if (
          img.storage_bucket === "community-media-public" &&
          img.storage_path &&
          img.thumbnail_path
        ) {
          resolvedUrl = supabase.storage
            .from("community-media-public")
            .getPublicUrl(img.storage_path).data.publicUrl;
          resolvedThumb = supabase.storage
            .from("community-media-public")
            .getPublicUrl(img.thumbnail_path).data.publicUrl;
        }

        return {
          ...img,
          resolved_url: resolvedUrl,
          resolved_thumbnail_url: resolvedThumb,
        };
      });

    return {
      ...post,
      author: authorMap.get(post.author_id) ?? null,
      images: resolvedImages,
    };
  });
}

export async function getAdminEventsAndRegistrations(
  viewerId: string,
  viewerRole: string,
  providedSupabase?: SupabaseClient
): Promise<{
  events: EventItem[];
  chapters: Chapter[];
  registrations: Array<{
    id: string;
    event_id: string;
    registrant_name: string;
    registrant_email: string;
    participant_type: string;
    guardian_confirmed: boolean;
    notes: string | null;
    created_at: string;
  }>;
}> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) return { events: [], chapters: [], registrations: [] };

  let chapters: Chapter[] = [];
  let events: EventItem[] = [];

  if (viewerRole === "chapter_coordinator") {
    const { data: chaptersData, error: chapErr } = await supabase
      .from("chapters")
      .select("*")
      .eq("coordinator_id", viewerId)
      .order("name", { ascending: true });
    if (chapErr) {
      throw new Error(`Unable to load coordinator chapters: ${chapErr.message}`);
    }
    chapters = (chaptersData ?? []) as Chapter[];
    const ownedIds = chapters.map((c) => c.id);
    if (ownedIds.length === 0) {
      return { events: [], chapters: [], registrations: [] };
    }
    const { data: eventsData, error: evErr } = await supabase
      .from("events")
      .select("*, chapter:chapters(id, slug, name, district)")
      .in("chapter_id", ownedIds)
      .order("starts_at", { ascending: false })
      .limit(40);
    if (evErr) {
      throw new Error(`Unable to load chapter events: ${evErr.message}`);
    }
    events = (eventsData ?? []) as EventItem[];
  } else {
    const [
      { data: chaptersData, error: chapErr },
      { data: eventsData, error: evErr },
    ] = await Promise.all([
      supabase.from("chapters").select("*").order("name", { ascending: true }),
      supabase
        .from("events")
        .select("*, chapter:chapters(id, slug, name, district)")
        .order("starts_at", { ascending: false })
        .limit(40),
    ]);
    if (chapErr || evErr) {
      throw new Error(
        `Unable to load events management data: ${chapErr?.message ?? evErr?.message}`
      );
    }
    chapters = (chaptersData ?? []) as Chapter[];
    events = (eventsData ?? []) as EventItem[];
  }
  const eventIds = events.map((e) => e.id);

  let registrations: Array<{
    id: string;
    event_id: string;
    registrant_name: string;
    registrant_email: string;
    participant_type: string;
    guardian_confirmed: boolean;
    notes: string | null;
    created_at: string;
  }> = [];

  if (eventIds.length > 0) {
    const { data: regData } = await supabase
      .from("event_registrations")
      .select("*")
      .in("event_id", eventIds)
      .order("created_at", { ascending: false })
      .limit(100);
    registrations = (regData ?? []) as typeof registrations;
  }

  return { events, chapters, registrations };
}

export async function getAdminResources(
  providedSupabase?: SupabaseClient
): Promise<ResourceItem[]> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("resources")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(`Unable to load admin resources: ${error.message}`);
  }

  return (data ?? []) as ResourceItem[];
}

export async function getAdminReports(
  providedSupabase?: SupabaseClient
): Promise<
  Array<
    ReportItem & {
      post_excerpt?: string | null;
      comment_excerpt?: string | null;
      reporter_name?: string;
    }
  >
> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("reports")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(`Unable to load reports: ${error.message}`);
  }

  const reports = (data ?? []) as ReportItem[];
  if (reports.length === 0) return [];

  const postIds = reports
    .map((r) => r.post_id)
    .filter((id): id is string => Boolean(id));
  const commentIds = reports
    .map((r) => r.comment_id)
    .filter((id): id is string => Boolean(id));
  const reporterIds = [...new Set(reports.map((r) => r.reporter_id))];

  const db = hasSupabaseServiceRole() ? createSupabaseAdminClient() : supabase;

  const [postsRes, commentsRes, reportersRes] = await Promise.all([
    postIds.length > 0
      ? db.from("posts").select("id, content").in("id", postIds)
      : Promise.resolve({ data: [] }),
    commentIds.length > 0
      ? db.from("comments").select("id, content").in("id", commentIds)
      : Promise.resolve({ data: [] }),
    db.from("profiles").select("id, display_name").in("id", reporterIds),
  ]);

  const postMap = new Map<string, string>(
    (postsRes.data ?? []).map((p) => [p.id as string, p.content as string])
  );
  const commentMap = new Map<string, string>(
    (commentsRes.data ?? []).map((c) => [c.id as string, c.content as string])
  );
  const reporterMap = new Map<string, string>(
    (reportersRes.data ?? []).map((r) => [
      r.id as string,
      r.display_name as string,
    ])
  );

  return reports.map((r) => ({
    ...r,
    post_excerpt: r.post_id ? postMap.get(r.post_id) ?? null : null,
    comment_excerpt: r.comment_id ? commentMap.get(r.comment_id) ?? null : null,
    reporter_name: reporterMap.get(r.reporter_id) ?? "Member",
  }));
}

async function fetchAdminUnreadContactCount(
  providedSupabase?: SupabaseClient
): Promise<number> {
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) return 0;

  const { count, error } = await supabase
    .from("contact_messages")
    .select("id", { count: "exact", head: true })
    .eq("is_read", false);

  if (error) {
    // Graceful fallback if migration 0019 is not yet applied
    if (/column .* does not exist|could not find/i.test(error.message)) {
      const fallback = await supabase
        .from("contact_messages")
        .select("id", { count: "exact", head: true })
        .eq("is_resolved", false);
      return fallback.count ?? 0;
    }
    return 0;
  }

  return count ?? 0;
}

const getCachedSsrUnreadContactCount = cache(() =>
  fetchAdminUnreadContactCount()
);

export async function getAdminUnreadContactCount(
  providedSupabase?: SupabaseClient
): Promise<number> {
  if (!providedSupabase) {
    return getCachedSsrUnreadContactCount();
  }
  return fetchAdminUnreadContactCount(providedSupabase);
}

export async function getAdminContactMessages(
  providedSupabase?: SupabaseClient
): Promise<{
  messages: ContactMessage[];
  unreadCount: number;
  totalCount: number;
  schemaReady: boolean;
  emailConfigured: boolean;
  missingEmailVars: string[];
}> {
  const emailStatus = getContactEmailConfigStatus();
  const supabase = providedSupabase ?? (await createSupabaseServerClient());
  if (!supabase) {
    return {
      messages: [],
      unreadCount: 0,
      totalCount: 0,
      schemaReady: true,
      emailConfigured: emailStatus.configured,
      missingEmailVars: emailStatus.missingVars,
    };
  }

  const { data: rawMessages, count, error: msgErr } = await supabase
    .from("contact_messages")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .limit(200);

  if (msgErr) {
    throw new Error(`Unable to load contact messages: ${msgErr.message}`);
  }

  const rows = (rawMessages ?? []) as Array<
    Partial<ContactMessage> & {
      id: string;
      sender_name: string;
      email: string;
      district: string | null;
      subject: string;
      message: string;
      is_resolved: boolean;
      created_at: string;
    }
  >;

  const messageIds = rows.map((r) => r.id);
  const { data: rawReplies, error: repliesErr } =
    messageIds.length > 0
      ? await supabase
          .from("contact_message_replies")
          .select("*")
          .in("contact_message_id", messageIds)
          .order("created_at", { ascending: true })
      : { data: [], error: null };

  const repliesSchemaMissing = Boolean(
    repliesErr &&
      /relation .* does not exist|could not find the table/i.test(
        repliesErr.message
      )
  );
  if (repliesErr && !repliesSchemaMissing) {
    throw new Error(`Unable to load message replies: ${repliesErr.message}`);
  }

  const hasExtendedCols =
    rows.length === 0 ? !repliesSchemaMissing : rows[0].is_read !== undefined;
  const schemaReady = !repliesSchemaMissing && hasExtendedCols;

  const replies = repliesSchemaMissing
    ? []
    : ((rawReplies ?? []) as ContactMessageReply[]);

  const adminIds = [
    ...new Set(
      [
        ...rows.map((r) => r.read_by),
        ...rows.map((r) => r.replied_by),
        ...replies.map((rp) => rp.admin_id),
      ].filter((id): id is string => Boolean(id))
    ),
  ];

  const adminMap = new Map<string, string>();
  if (adminIds.length > 0) {
    const db = hasSupabaseServiceRole() ? createSupabaseAdminClient() : supabase;
    const { data: profiles } = await db
      .from("profiles")
      .select("id, display_name")
      .in("id", adminIds);
    for (const p of profiles ?? []) {
      adminMap.set(p.id as string, p.display_name as string);
    }
  }

  const repliesByMessageId = new Map<string, ContactMessageReply[]>();
  for (const rp of replies) {
    const list = repliesByMessageId.get(rp.contact_message_id) ?? [];
    list.push({
      ...rp,
      admin_name: adminMap.get(rp.admin_id) ?? "Administrator",
    });
    repliesByMessageId.set(rp.contact_message_id, list);
  }

  const normalizedMessages: ContactMessage[] = rows.map((row) => ({
    id: row.id,
    sender_name: row.sender_name,
    email: row.email,
    district: row.district,
    subject: row.subject,
    message: row.message,
    is_resolved: Boolean(row.is_resolved),
    is_read: row.is_read ?? Boolean(row.is_resolved),
    read_at: row.read_at ?? null,
    read_by: row.read_by ?? null,
    read_by_name: row.read_by ? adminMap.get(row.read_by) ?? "Administrator" : null,
    reply_status:
      row.reply_status ?? (row.is_resolved ? "replied" : "pending"),
    replied_at: row.replied_at ?? null,
    replied_by: row.replied_by ?? null,
    replied_by_name: row.replied_by
      ? adminMap.get(row.replied_by) ?? "Administrator"
      : null,
    reply_count: Number(row.reply_count ?? 0),
    admin_email_status: row.admin_email_status ?? "pending",
    admin_email_sent_at: row.admin_email_sent_at ?? null,
    admin_email_error: row.admin_email_error ?? null,
    admin_email_provider_id: row.admin_email_provider_id ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    replies: repliesByMessageId.get(row.id) ?? [],
  }));

  const unreadCount = normalizedMessages.filter((m) => !m.is_read).length;

  return {
    messages: normalizedMessages,
    unreadCount,
    totalCount: count ?? normalizedMessages.length,
    schemaReady,
    emailConfigured: emailStatus.configured,
    missingEmailVars: emailStatus.missingVars,
  };
}
