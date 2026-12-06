export type UserRole =
  | "visitor"
  | "member"
  | "chapter_coordinator"
  | "moderator"
  | "super_admin";

export type AccountStatus = "pending" | "active" | "suspended";
export type ModerationStatus = "pending" | "approved" | "rejected" | "removed";
export type PostCategory =
  | "fajr_gathering"
  | "community_activity"
  | "educational_session"
  | "community_announcement"
  | "general_update";
export type ChapterStatus =
  | "pending"
  | "active"
  | "rejected"
  | "suspended"
  | "inactive";
export type EventStatus = "draft" | "published" | "cancelled";
export type ResourceType =
  | "article"
  | "guide"
  | "islamic_resource"
  | "beneficial_reminder"
  | "preparation_guide"
  | "parent_guidance"
  | "document"
  | "external_link";
export type JoinRequestType =
  | "general_member"
  | "volunteer"
  | "parent_guardian"
  | "new_chapter";
export type JoinRequestStatus = "pending" | "approved" | "rejected";
export type NotificationType =
  | "post_approved"
  | "post_rejected"
  | "new_comment"
  | "post_reaction"
  | "chapter_announcement"
  | "event_update"
  | "contact_message"
  | "system";

export interface Profile {
  id: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  district: string | null;
  area: string | null;
  role: UserRole;
  status: AccountStatus;
  is_minor_managed: boolean;
  guardian_name: string | null;
  guardian_consent_confirmed: boolean;
  storage_bytes_used: number;
  created_at: string;
  updated_at: string;
}

export interface PublicProfile {
  id: string;
  safe_display_name: string;
  avatar_url: string | null;
  district: string | null;
  role: UserRole;
  is_minor_managed: boolean;
}

export interface Chapter {
  id: string;
  slug: string;
  name: string;
  district: string;
  area: string;
  address?: string | null;
  landmark?: string | null;
  description: string;
  approved_contact: string | null;
  coordinator_id: string | null;
  status: ChapterStatus;
  member_count?: number;
  created_at: string;
  updated_at: string;
  coordinator?: PublicProfile | null;
}

export interface PostImage {
  id: string;
  post_id: string;
  uploader_id: string;
  storage_bucket:
    | "community-media-pending"
    | "community-media-public"
    | "cloudinary";
  storage_path: string | null;
  thumbnail_path: string | null;
  mime_type: string;
  file_size_bytes: number;
  width: number | null;
  height: number | null;
  sha256_hash: string;
  display_order: number;
  created_at: string;
  storage_provider?: "supabase" | "cloudinary";
  resolved_url?: string;
  resolved_thumbnail_url?: string;
}

export type ReactionType =
  | "heart"
  | "dua"
  | "mashaallah"
  | "subhanallah"
  | "ameen";

export interface Post {
  id: string;
  author_id: string;
  chapter_id: string;
  content: string;
  activity_category: PostCategory | null;
  status: ModerationStatus;
  contains_minor_imagery: boolean;
  parental_consent_attested: boolean;
  moderation_reason: string | null;
  moderated_by: string | null;
  moderated_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  author?: PublicProfile | null;
  chapter?: Pick<Chapter, "id" | "slug" | "name" | "district"> | null;
  images?: PostImage[];
  reaction_count?: number;
  reaction_counts?: Partial<Record<ReactionType, number>>;
  comment_count?: number;
  viewer_has_reacted?: boolean;
  viewer_reaction?: ReactionType | null;
}

export interface CommentItem {
  id: string;
  post_id: string;
  author_id: string;
  content: string;
  status: ModerationStatus;
  created_at: string;
  updated_at: string;
  author?: PublicProfile | null;
}

export interface EventItem {
  id: string;
  slug: string;
  chapter_id: string | null;
  title: string;
  summary: string;
  description: string;
  starts_at: string;
  ends_at: string | null;
  location_summary: string;
  cover_image_url: string | null;
  cover_media_asset_id?: string | null;
  registration_required: boolean;
  max_capacity: number | null;
  reminder_days_before?: number[] | null;
  last_reminder_sent_at?: string | null;
  status: EventStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  chapter?: Pick<Chapter, "id" | "slug" | "name" | "district"> | null;
}

export interface ResourceItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  content: string | null;
  resource_type: ResourceType;
  external_url: string | null;
  document_url: string | null;
  source_attribution: string | null;
  is_published: boolean;
  published_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  recipient_id: string;
  type: NotificationType;
  title: string;
  body: string;
  link_url: string | null;
  is_read: boolean;
  created_at: string;
}

export interface JoinRequestItem {
  id: string;
  applicant_id?: string | null;
  request_type: JoinRequestType;
  applicant_name: string;
  email: string;
  phone: string | null;
  district: string;
  area: string;
  chapter_id: string | null;
  proposed_chapter_name: string | null;
  guardian_relationship: string | null;
  guardian_consent: boolean;
  notes: string | null;
  status: JoinRequestStatus;
  reviewed_by: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface GalleryPhotoItem {
  id: string;
  postId: string;
  thumbnailUrl: string;
  fullUrl: string;
  width: number | null;
  height: number | null;
  publishedAt: string;
  caption: string;
  category: PostCategory | null;
  chapter: Pick<Chapter, "id" | "slug" | "name" | "district"> | null;
  authorName: string;
}

export type FeedFilter = "for-you" | "latest" | "my-chapter" | "explore";

export type ReportStatus = "open" | "under_review" | "resolved" | "dismissed";

export interface ReportItem {
  id: string;
  reporter_id: string;
  target_type: "post" | "comment";
  post_id: string | null;
  comment_id: string | null;
  reason_category: string;
  details: string | null;
  status: ReportStatus;
  resolved_by: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
  post_excerpt?: string | null;
  comment_excerpt?: string | null;
  reporter_name?: string;
}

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

export interface AdminModerationLog {
  id: string;
  action: string;
  target_table: string;
  reason: string | null;
  created_at: string;
  actor_name: string;
}

export type PrayerName = "fajr" | "dhuhr" | "asr" | "maghrib" | "isha";
export type SalahStatus = "on_time" | "late" | "missed" | "not_applicable";

export interface SalahEntry {
  id: string;
  user_id: string;
  prayer_date: string;
  prayer_name: PrayerName;
  status: SalahStatus;
  created_at: string;
  updated_at: string;
}

export interface ContactMessageReply {
  id: string;
  contact_message_id: string;
  admin_id: string;
  admin_name?: string;
  recipient_email: string;
  subject: string;
  body: string;
  delivery_status: "pending" | "sent" | "failed";
  provider_message_id: string | null;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface ContactMessageItem {
  id: string;
  sender_name: string;
  email: string;
  district: string | null;
  subject: string;
  message: string;
  is_resolved: boolean;
  is_read?: boolean;
  read_at?: string | null;
  read_by_name?: string | null;
  reply_status?: "pending" | "replied" | "reply_failed";
  replied_at?: string | null;
  replied_by_name?: string | null;
  reply_count?: number;
  admin_email_status?: "pending" | "sent" | "failed";
  admin_email_sent_at?: string | null;
  admin_email_error?: string | null;
  created_at: string;
  replies?: ContactMessageReply[];
}

export interface EventRegistrationAdminItem {
  id: string;
  event_id: string;
  registrant_name: string;
  registrant_email: string;
  participant_type: string;
  guardian_confirmed: boolean;
  notes: string | null;
  created_at: string;
}

export interface AdminCommentItem {
  id: string;
  post_id: string;
  content: string;
  status: string;
  created_at: string;
  author_name: string;
  post_excerpt: string;
}
