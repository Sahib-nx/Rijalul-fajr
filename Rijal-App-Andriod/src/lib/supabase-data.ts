import * as SecureStore from "expo-secure-store";
import { nudgeBackendPushFlush } from "@/lib/push-notifications";
import { supabase } from "@/lib/supabase";
import type {
  Chapter,
  EventItem,
  JoinRequestItem,
  NotificationItem,
  Post,
  PostCategory,
  PrayerName,
  PublicProfile,
  ReactionType,
  ResourceItem,
  SalahEntry,
  SalahStatus,
} from "@/types/database";

const MASJID_COLUMNS =
  "id, slug, name, district, area, address, landmark, description, approved_contact, coordinator_id, status, created_at, updated_at";
const EVENT_COLUMNS =
  "id, slug, chapter_id, title, summary, description, starts_at, ends_at, location_summary, cover_image_url, registration_required, max_capacity, status, created_by, created_at, updated_at";
const RESOURCE_COLUMNS =
  "id, slug, title, summary, content, resource_type, external_url, document_url, source_attribution, is_published, published_at, created_by, created_at, updated_at";
const PUBLIC_PROFILE_COLUMNS =
  "id, safe_display_name, avatar_url, district, role, is_minor_managed";

async function attachMasjidMemberCounts(masjids: Chapter[]): Promise<Chapter[]> {
  if (masjids.length === 0) return masjids;
  try {
    const { data, error } = await supabase.rpc("get_masjid_member_counts", {
      p_chapter_ids: masjids.map((m) => m.id),
    });
    if (error || !Array.isArray(data)) return masjids;
    const counts = new Map<string, number>();
    for (const row of data as Array<{
      chapter_id: string;
      member_count: number | string;
    }>) {
      counts.set(row.chapter_id, Number(row.member_count) || 0);
    }
    return masjids.map((m) => ({
      ...m,
      member_count: counts.get(m.id) ?? 0,
    }));
  } catch {
    return masjids;
  }
}

export async function fetchActiveMasjidsCountDirect(): Promise<number> {
  const { count, error } = await supabase
    .from("chapters")
    .select("id", { count: "exact", head: true })
    .eq("status", "active");
  if (error) {
    throw new Error(`Unable to count Masjids: ${error.message}`);
  }
  return count ?? 0;
}

export async function fetchActiveMasjidsDirect(filters?: {
  district?: string;
  query?: string;
}): Promise<Chapter[]> {
  let q = supabase
    .from("chapters")
    .select(MASJID_COLUMNS)
    .eq("status", "active")
    .order("district", { ascending: true })
    .order("name", { ascending: true });

  if (filters?.district && filters.district !== "all") {
    q = q.eq("district", filters.district);
  }
  if (filters?.query?.trim()) {
    const clean = filters.query.trim().replace(/[%_,()]/g, "");
    if (clean) {
      q = q.or(
        `name.ilike.%${clean}%,area.ilike.%${clean}%,district.ilike.%${clean}%`
      );
    }
  }

  const { data, error } = await q;
  if (error) {
    throw new Error(`Unable to load Masjids: ${error.message}`);
  }
  return attachMasjidMemberCounts((data ?? []) as Chapter[]);
}

export async function fetchMasjidBySlugDirect(slug: string): Promise<{
  chapter: Chapter;
  coordinator: PublicProfile | null;
  events: EventItem[];
} | null> {
  const { data: chapter, error } = await supabase
    .from("chapters")
    .select(MASJID_COLUMNS)
    .eq("slug", slug)
    .eq("status", "active")
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to load Masjid details: ${error.message}`);
  }
  if (!chapter) return null;

  const [withCounts, coordRes, eventsRes] = await Promise.all([
    attachMasjidMemberCounts([chapter as Chapter]),
    chapter.coordinator_id
      ? supabase
          .from("public_profiles")
          .select(PUBLIC_PROFILE_COLUMNS)
          .eq("id", chapter.coordinator_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("events")
      .select(EVENT_COLUMNS)
      .eq("chapter_id", chapter.id)
      .eq("status", "published")
      .gte("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(10),
  ]);

  return {
    chapter: withCounts[0] ?? (chapter as Chapter),
    coordinator: (coordRes.data as PublicProfile | null) ?? null,
    events: (eventsRes.data ?? []) as EventItem[],
  };
}

export async function fetchEventsDirect(filters?: {
  query?: string;
  chapterId?: string;
}): Promise<{ upcoming: EventItem[]; past: EventItem[] }> {
  const nowIso = new Date().toISOString();

  let upQ = supabase
    .from("events")
    .select(`${EVENT_COLUMNS}, chapter:chapters(id, slug, name, district)`)
    .eq("status", "published")
    .gte("starts_at", nowIso)
    .order("starts_at", { ascending: true })
    .limit(24);

  let pastQ = supabase
    .from("events")
    .select(`${EVENT_COLUMNS}, chapter:chapters(id, slug, name, district)`)
    .eq("status", "published")
    .lt("starts_at", nowIso)
    .order("starts_at", { ascending: false })
    .limit(20);

  if (filters?.chapterId) {
    upQ = upQ.eq("chapter_id", filters.chapterId);
    pastQ = pastQ.eq("chapter_id", filters.chapterId);
  }
  if (filters?.query?.trim()) {
    const clean = filters.query.trim().replace(/[%_,()]/g, "");
    if (clean) {
      const orFilter = `title.ilike.%${clean}%,summary.ilike.%${clean}%,location_summary.ilike.%${clean}%`;
      upQ = upQ.or(orFilter);
      pastQ = pastQ.or(orFilter);
    }
  }

  const [upRes, pastRes] = await Promise.all([upQ, pastQ]);
  if (upRes.error) {
    throw new Error(`Unable to load upcoming events: ${upRes.error.message}`);
  }
  if (pastRes.error) {
    throw new Error(`Unable to load past events: ${pastRes.error.message}`);
  }

  return {
    upcoming: (upRes.data ?? []) as unknown as EventItem[],
    past: (pastRes.data ?? []) as unknown as EventItem[],
  };
}

export async function fetchEventBySlugDirect(
  slug: string
): Promise<EventItem | null> {
  const { data, error } = await supabase
    .from("events")
    .select(`${EVENT_COLUMNS}, chapter:chapters(id, slug, name, district)`)
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to load event: ${error.message}`);
  }
  return (data as unknown as EventItem | null) ?? null;
}

export async function registerForEventDirect(input: {
  eventId: string;
  profileId?: string | null;
  registrantName: string;
  registrantEmail: string;
  participantType: "adult" | "parent_for_minor";
  guardianConfirmed: boolean;
  notes?: string;
}): Promise<void> {
  const { error } = await supabase.from("event_registrations").insert({
    event_id: input.eventId,
    profile_id: input.profileId ?? null,
    registrant_name: input.registrantName.trim(),
    registrant_email: input.registrantEmail.trim(),
    participant_type: input.participantType,
    guardian_confirmed: input.guardianConfirmed,
    notes: input.notes?.trim() || null,
  });

  if (error) {
    throw new Error(
      "Registration could not be completed. Ensure this event is open for registration."
    );
  }
}

export async function fetchResourcesDirect(filters?: {
  resourceType?: string;
  query?: string;
}): Promise<ResourceItem[]> {
  let q = supabase
    .from("resources")
    .select(RESOURCE_COLUMNS)
    .eq("is_published", true)
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(40);

  if (filters?.resourceType && filters.resourceType !== "all") {
    q = q.eq("resource_type", filters.resourceType);
  }
  if (filters?.query?.trim()) {
    const clean = filters.query.trim().replace(/[%_,()]/g, "");
    if (clean) {
      q = q.or(`title.ilike.%${clean}%,summary.ilike.%${clean}%`);
    }
  }

  const { data, error } = await q;
  if (error) {
    throw new Error(`Unable to load resources: ${error.message}`);
  }
  return (data ?? []) as ResourceItem[];
}

export async function fetchUserMembershipsDirect(userId: string): Promise<{
  memberships: Array<{
    chapter_id: string;
    joined_at: string;
    chapter: Pick<Chapter, "id" | "slug" | "name" | "district" | "area"> | null;
  }>;
  joinRequests: JoinRequestItem[];
}> {
  const [memRes, reqRes] = await Promise.all([
    supabase
      .from("chapter_members")
      .select(
        "chapter_id, joined_at, chapter:chapters(id, slug, name, district, area)"
      )
      .eq("profile_id", userId)
      .order("joined_at", { ascending: false }),
    supabase
      .from("join_requests")
      .select(
        "id, applicant_id, request_type, applicant_name, email, phone, district, area, chapter_id, proposed_chapter_name, guardian_relationship, guardian_consent, notes, status, reviewed_by, review_note, reviewed_at, created_at"
      )
      .eq("applicant_id", userId)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  if (memRes.error) {
    throw new Error(`Unable to load Masjid membership: ${memRes.error.message}`);
  }
  if (reqRes.error) {
    throw new Error(`Unable to load join requests: ${reqRes.error.message}`);
  }

  return {
    memberships: (memRes.data ?? []) as unknown as Array<{
      chapter_id: string;
      joined_at: string;
      chapter: Pick<
        Chapter,
        "id" | "slug" | "name" | "district" | "area"
      > | null;
    }>,
    joinRequests: (reqRes.data ?? []) as JoinRequestItem[],
  };
}

export async function leaveMasjidDirect(
  userId: string,
  chapterId: string
): Promise<void> {
  const { error } = await supabase
    .from("chapter_members")
    .delete()
    .eq("profile_id", userId)
    .eq("chapter_id", chapterId);

  if (error) {
    throw new Error(`Unable to leave Masjid: ${error.message}`);
  }
}

export async function cancelJoinRequestDirect(
  userId: string,
  requestId: string
): Promise<void> {
  const { error } = await supabase
    .from("join_requests")
    .delete()
    .eq("id", requestId)
    .eq("applicant_id", userId)
    .eq("status", "pending");

  if (error) {
    throw new Error(`Unable to cancel request: ${error.message}`);
  }
}

export async function fetchUserOwnPostsDirect(userId: string): Promise<Post[]> {
  const { data, error } = await supabase
    .from("posts")
    .select(
      "id, author_id, chapter_id, content, activity_category, status, contains_minor_imagery, parental_consent_attested, moderation_reason, moderated_by, moderated_at, published_at, created_at, updated_at, chapter:chapters(id, slug, name, district)"
    )
    .eq("author_id", userId)
    .order("created_at", { ascending: false })
    .limit(25);

  if (error) {
    throw new Error(`Unable to load your submissions: ${error.message}`);
  }
  return (data ?? []) as unknown as Post[];
}

export async function createPendingPostDirect(input: {
  authorId: string;
  chapterId: string;
  content: string;
  activityCategory?: PostCategory | null;
  containsMinorImagery: boolean;
  parentalConsentAttested: boolean;
}): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("posts")
    .insert({
      author_id: input.authorId,
      chapter_id: input.chapterId,
      content: input.content.trim(),
      activity_category: input.activityCategory ?? null,
      status: "pending",
      contains_minor_imagery: input.containsMinorImagery,
      parental_consent_attested: input.containsMinorImagery
        ? input.parentalConsentAttested
        : false,
    })
    .select("id")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Could not create pending post.");
  }
  return { id: data.id as string };
}

export async function deleteOwnPendingPostDirect(
  userId: string,
  postId: string
): Promise<void> {
  const { error } = await supabase
    .from("posts")
    .delete()
    .eq("id", postId)
    .eq("author_id", userId)
    .eq("status", "pending");

  if (error) {
    throw new Error(`Unable to remove pending post draft: ${error.message}`);
  }
}

export async function editOwnPendingPostDirect(
  userId: string,
  postId: string,
  content: string
): Promise<void> {
  const { error } = await supabase
    .from("posts")
    .update({ content: content.trim() })
    .eq("id", postId)
    .eq("author_id", userId)
    .eq("status", "pending");

  if (error) {
    throw new Error(`Unable to update pending post: ${error.message}`);
  }
}

const LOCAL_REACTIONS_KEY = "rijal_local_reaction_choices_v1";
let localReactionCache: Record<string, ReactionType> | null = null;
let localReactionPromise: Promise<Record<string, ReactionType>> | null = null;

export function getCachedLocalReactionChoice(
  postId: string
): ReactionType | null {
  return localReactionCache?.[postId] ?? null;
}

export async function loadLocalReactionChoices(): Promise<
  Record<string, ReactionType>
> {
  if (localReactionCache) return localReactionCache;
  if (localReactionPromise) return localReactionPromise;

  localReactionPromise = (async () => {
    try {
      const raw = await SecureStore.getItemAsync(LOCAL_REACTIONS_KEY);
      if (raw) {
        localReactionCache = JSON.parse(raw) as Record<string, ReactionType>;
        return localReactionCache;
      }
    } catch {
      // Ignore storage read errors
    }
    localReactionCache = {};
    return localReactionCache;
  })();

  try {
    return await localReactionPromise;
  } finally {
    localReactionPromise = null;
  }
}

async function setLocalReactionChoice(
  postId: string,
  reactionType: ReactionType | null
) {
  const current = await loadLocalReactionChoices();
  if (reactionType) {
    current[postId] = reactionType;
  } else {
    delete current[postId];
  }
  localReactionCache = { ...current };
  try {
    await SecureStore.setItemAsync(
      LOCAL_REACTIONS_KEY,
      JSON.stringify(localReactionCache)
    );
  } catch {
    // Ignore storage write errors
  }
}

export async function toggleReactionDirect(
  userId: string,
  postId: string,
  params: {
    reactionType: ReactionType;
    viewerReaction: ReactionType | null;
    currentlyReacted: boolean;
  }
): Promise<{ reacted: boolean; reactionType: ReactionType | null }> {
  const isSameReaction =
    params.currentlyReacted &&
    (params.viewerReaction === params.reactionType ||
      params.viewerReaction === null);

  if (isSameReaction) {
    const { error } = await supabase
      .from("reactions")
      .delete()
      .eq("post_id", postId)
      .eq("profile_id", userId);
    if (error) {
      throw new Error(`Unable to update reaction: ${error.message}`);
    }
    await setLocalReactionChoice(postId, null);
    return { reacted: false, reactionType: null };
  }

  // Delete any existing reaction first because reactions RLS permits INSERT/DELETE (no UPDATE policy)
  if (params.currentlyReacted) {
    await supabase
      .from("reactions")
      .delete()
      .eq("post_id", postId)
      .eq("profile_id", userId);
  }

  let { error } = await supabase.from("reactions").insert({
    post_id: postId,
    profile_id: userId,
    reaction_type: params.reactionType,
  });

  if (
    error &&
    (error.message?.toLowerCase().includes("reaction_type") ||
      error.code === "PGRST204" ||
      error.code === "42703")
  ) {
    // Gracefully fall back if migration 0020_reaction_types.sql has not been applied yet
    ({ error } = await supabase.from("reactions").insert({
      post_id: postId,
      profile_id: userId,
    }));
  }

  if (error) {
    throw new Error(`Unable to save reaction: ${error.message}`);
  }

  await setLocalReactionChoice(postId, params.reactionType);
  void nudgeBackendPushFlush();
  return { reacted: true, reactionType: params.reactionType };
}

export async function updateCommentDirect(
  userId: string,
  commentId: string,
  content: string
): Promise<void> {
  const { error } = await supabase
    .from("comments")
    .update({ content: content.trim() })
    .eq("id", commentId)
    .eq("author_id", userId);

  if (error) {
    throw new Error(`Unable to update comment: ${error.message}`);
  }
}

export async function deleteCommentDirect(
  userId: string,
  commentId: string
): Promise<void> {
  const { error } = await supabase
    .from("comments")
    .delete()
    .eq("id", commentId)
    .eq("author_id", userId);

  if (error) {
    throw new Error(`Unable to delete comment: ${error.message}`);
  }
}

export async function submitReportDirect(input: {
  reporterId: string;
  targetType: "post" | "comment";
  targetId: string;
  reasonCategory: string;
  details?: string;
}): Promise<void> {
  const { error } = await supabase.from("reports").insert({
    reporter_id: input.reporterId,
    target_type: input.targetType,
    target_id: input.targetId,
    reason_category: input.reasonCategory,
    details: input.details?.trim() || null,
  });

  if (error) {
    throw new Error(`Unable to submit report: ${error.message}`);
  }
}

export async function updateProfileDirect(
  userId: string,
  input: {
    displayName: string;
    district?: string;
    area?: string;
    bio?: string;
  }
): Promise<void> {
  const { error } = await supabase
    .from("profiles")
    .update({
      display_name: input.displayName.trim(),
      district: input.district?.trim() || null,
      area: input.area?.trim() || null,
      bio: input.bio?.trim().slice(0, 400) || null,
    })
    .eq("id", userId);

  if (error) {
    throw new Error(`Unable to update profile: ${error.message}`);
  }
}

export async function fetchNotificationsDirect(
  userId: string
): Promise<NotificationItem[]> {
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
    throw new Error(
      `Unable to load notifications: ${personalRes.error.message}`
    );
  }

  const personal = (personalRes.data ?? []) as NotificationItem[];
  if (broadcastRes.error) {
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

export async function fetchUnreadNotificationCountDirect(): Promise<number> {
  const { data, error } = await supabase.rpc(
    "get_user_unread_notification_count"
  );
  if (error) return 0;
  return Number(data) || 0;
}

export async function markNotificationReadDirect(
  userId: string,
  notificationId: string
): Promise<void> {
  const { data: updatedPersonal, error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("recipient_id", userId)
    .select("id");

  if (error) {
    throw new Error(`Unable to mark notification read: ${error.message}`);
  }

  if (!updatedPersonal || updatedPersonal.length === 0) {
    const { error: readErr } = await supabase
      .from("broadcast_notification_reads")
      .upsert(
        {
          broadcast_id: notificationId,
          profile_id: userId,
        },
        { onConflict: "broadcast_id,profile_id", ignoreDuplicates: true }
      );
    if (readErr && !readErr.message.includes("broadcast_notification_reads")) {
      throw new Error(`Unable to mark notification read: ${readErr.message}`);
    }
  }
}

export async function markAllNotificationsReadDirect(
  userId: string
): Promise<void> {
  const rpcRes = await supabase.rpc("mark_all_notifications_read");
  if (rpcRes.error) {
    const { error } = await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("recipient_id", userId)
      .eq("is_read", false);
    if (error) {
      throw new Error(`Unable to mark all read: ${error.message}`);
    }
  }
}

export async function fetchSalahEntriesDirect(
  userId: string,
  startDate: string,
  endDate: string
): Promise<SalahEntry[]> {
  const { data, error } = await supabase
    .from("salah_entries")
    .select(
      "id, user_id, prayer_date, prayer_name, status, created_at, updated_at"
    )
    .eq("user_id", userId)
    .gte("prayer_date", startDate)
    .lte("prayer_date", endDate)
    .order("prayer_date", { ascending: false });

  if (error) {
    throw new Error(`Unable to load Salah entries: ${error.message}`);
  }
  return (data ?? []) as SalahEntry[];
}

export async function upsertSalahEntryDirect(input: {
  userId: string;
  prayerDate: string;
  prayerName: PrayerName;
  status: SalahStatus;
}): Promise<SalahEntry> {
  const { data, error } = await supabase
    .from("salah_entries")
    .upsert(
      {
        user_id: input.userId,
        prayer_date: input.prayerDate,
        prayer_name: input.prayerName,
        status: input.status,
      },
      { onConflict: "user_id,prayer_date,prayer_name" }
    )
    .select(
      "id, user_id, prayer_date, prayer_name, status, created_at, updated_at"
    )
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Unable to save Salah entry.");
  }
  return data as SalahEntry;
}

export async function clearSalahEntryDirect(input: {
  userId: string;
  prayerDate: string;
  prayerName: PrayerName;
}): Promise<void> {
  const { error } = await supabase
    .from("salah_entries")
    .delete()
    .eq("user_id", input.userId)
    .eq("prayer_date", input.prayerDate)
    .eq("prayer_name", input.prayerName);

  if (error) {
    throw new Error(`Unable to clear Salah entry: ${error.message}`);
  }
}
