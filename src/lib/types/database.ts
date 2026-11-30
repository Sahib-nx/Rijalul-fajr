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
export type ChapterStatus = "pending" | "active" | "inactive";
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
export type ReportStatus = "open" | "under_review" | "resolved" | "dismissed";
export type NotificationType =
  | "post_approved"
  | "post_rejected"
  | "new_comment"
  | "chapter_announcement"
  | "event_update"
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
  description: string;
  approved_contact: string | null;
  coordinator_id: string | null;
  status: ChapterStatus;
  created_at: string;
  updated_at: string;
  coordinator?: PublicProfile | null;
}

export interface PostImage {
  id: string;
  post_id: string;
  uploader_id: string;
  storage_bucket: "community-media-pending" | "community-media-public";
  storage_path: string;
  thumbnail_path: string;
  mime_type: string;
  file_size_bytes: number;
  width: number | null;
  height: number | null;
  sha256_hash: string;
  display_order: number;
  created_at: string;
  resolved_url?: string;
  resolved_thumbnail_url?: string;
}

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
  comment_count?: number;
  viewer_has_reacted?: boolean;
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
  registration_required: boolean;
  max_capacity: number | null;
  status: EventStatus;
  reminder_days_before?: number[];
  reminder_sent_days?: number[];
  last_reminder_sent_at?: string | null;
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
