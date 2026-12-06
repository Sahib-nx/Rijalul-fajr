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
export type MasjidStatus = ChapterStatus;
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
  submitted_by?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  legacy_needs_review?: boolean;
  member_count?: number;
  created_at: string;
  updated_at: string;
  coordinator?: PublicProfile | null;
}

export type Masjid = Chapter;

export interface MasjidRegistrationDetails {
  chapter_id: string;
  submitted_by: string;
  representative_name: string;
  representative_phone: string;
  representative_email: string;
  authorization_confirmed: boolean;
  authorization_confirmed_at: string;
  created_at: string;
  updated_at: string;
}

export interface PostImage {
  id: string;
  post_id: string;
  uploader_id: string;
  storage_bucket: "community-media-pending" | "community-media-public" | "cloudinary";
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
  cloudinary_public_id?: string | null;
  cloudinary_delivery_type?: "authenticated" | "upload" | null;
  cloudinary_version?: number | null;
  cloudinary_format?: string | null;
  cloudinary_master_bytes?: number | null;
  cloudinary_derived_bytes?: number | null;
  cloudinary_eager_transform?: string | null;
  resolved_url?: string;
  resolved_thumbnail_url?: string;
}

export interface MediaAsset {
  id: string;
  uploader_id: string;
  purpose: "event_cover" | "curated_image";
  storage_provider: "cloudinary" | "supabase";
  cloudinary_public_id: string | null;
  cloudinary_delivery_type: "upload" | "authenticated";
  cloudinary_version: number | null;
  format: string | null;
  secure_url: string;
  bytes: number;
  derived_bytes: number;
  width: number | null;
  height: number | null;
  sha256_hash: string | null;
  created_at: string;
}

export interface MediaUploadIntent {
  id: string;
  uploader_id: string;
  purpose: "event_cover";
  expected_public_id: string;
  expected_folder: string;
  status:
    | "pending"
    | "confirmed"
    | "expired"
    | "cleaned"
    | "skipped_active_reference";
  expires_at: string;
  confirmed_asset_id: string | null;
  created_at: string;
  updated_at: string;
}

export type MediaCleanupOperationType =
  | "delete_pending_supabase"
  | "delete_public_supabase"
  | "delete_curated_supabase"
  | "delete_cloudinary_asset"
  | "reconcile_post_image_cleanup"
  | "reconcile_curated_asset_delete"
  | "cleanup_abandoned_upload_intent"
  | "reconcile_unattached_curated_asset";

export interface MediaCleanupQueueItem {
  id: string;
  idempotency_key: string;
  operation_type: MediaCleanupOperationType;
  target_table:
    | "post_images"
    | "posts"
    | "media_assets"
    | "media_upload_intents"
    | "events"
    | null;
  target_record_id: string | null;
  storage_provider: "cloudinary" | "supabase";
  asset_identifier: string;
  delivery_type: "authenticated" | "upload" | "supabase_bucket";
  resource_type: string;
  asset_version: number | null;
  expected_sha256: string | null;
  payload: Record<string, unknown>;
  remote_deleted: boolean;
  remote_deleted_at: string | null;
  db_reconciled: boolean;
  db_reconciled_at: string | null;
  status:
    | "pending"
    | "processing"
    | "completed"
    | "skipped_active_reference"
    | "dead_letter";
  cancelled_reason: string | null;
  locked_by: string | null;
  locked_at: string | null;
  lease_expires_at: string | null;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  next_attempt_at: string;
  dead_lettered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CloudinaryUsageSnapshot {
  id: string;
  cloud_name: string;
  plan: string | null;
  fetched_at: string;
  provider_last_updated: string | null;
  provider_date_requested: string | null;
  credits_usage: number | null;
  credits_limit: number | null;
  credits_used_percent: number | null;
  storage_usage_bytes: number | null;
  storage_credits_usage: number | null;
  bandwidth_usage_bytes: number | null;
  bandwidth_credits_usage: number | null;
  transformations_usage: number | null;
  transformations_credits_usage: number | null;
  objects_usage: number | null;
  impressions_usage: number | null;
  resources_count: number | null;
  derived_resources_count: number | null;
  requests_count: number | null;
  media_limits: Record<string, unknown> | null;
  rate_limit_allowed: number | null;
  rate_limit_remaining: number | null;
  rate_limit_reset_at: string | null;
  raw_payload: Record<string, unknown>;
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
  reference_key?: string | null;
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

export type ContactReplyStatus = "pending" | "replied" | "reply_failed";
export type ContactEmailDeliveryStatus = "pending" | "sent" | "failed";

export interface ContactMessageReply {
  id: string;
  contact_message_id: string;
  admin_id: string;
  sender_email: string;
  recipient_email: string;
  subject: string;
  body: string;
  delivery_status: "sent" | "failed";
  provider_message_id: string | null;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
  admin_name?: string;
}

export interface ContactMessage {
  id: string;
  sender_name: string;
  email: string;
  district: string | null;
  subject: string;
  message: string;
  is_resolved: boolean;
  is_read: boolean;
  read_at: string | null;
  read_by: string | null;
  reply_status: ContactReplyStatus;
  replied_at: string | null;
  replied_by: string | null;
  reply_count: number;
  admin_email_status: ContactEmailDeliveryStatus;
  admin_email_sent_at: string | null;
  admin_email_error: string | null;
  admin_email_provider_id: string | null;
  created_at: string;
  updated_at?: string;
  replies?: ContactMessageReply[];
  read_by_name?: string | null;
  replied_by_name?: string | null;
}
