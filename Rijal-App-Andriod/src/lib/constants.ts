import type { PostCategory, ReactionType, ResourceType } from "@/types/database";

export const KASHMIR_DISTRICTS = [
  "Anantnag",
  "Bandipora",
  "Baramulla",
  "Budgam",
  "Ganderbal",
  "Kulgam",
  "Kupwara",
  "Pulwama",
  "Shopian",
  "Srinagar",
] as const;

export const POST_CATEGORY_OPTIONS: Array<{
  value: PostCategory;
  label: string;
}> = [
  { value: "fajr_gathering", label: "Fajr Gathering" },
  { value: "community_activity", label: "Community Activity" },
  { value: "educational_session", label: "Educational Session" },
  { value: "community_announcement", label: "Community Announcement" },
  { value: "general_update", label: "General Update" },
];

export const POST_CATEGORY_LABELS: Record<PostCategory, string> = {
  fajr_gathering: "Fajr Gathering",
  community_activity: "Community Activity",
  educational_session: "Educational Session",
  community_announcement: "Community Announcement",
  general_update: "General Update",
};

export const RESOURCE_TYPE_LABELS: Record<ResourceType, string> = {
  article: "Article",
  beneficial_reminder: "Beneficial Reminder",
  preparation_guide: "Preparation Guide",
  parent_guidance: "Parent Guidance",
  guide: "Practical Guide",
  islamic_resource: "Islamic Resource",
  document: "Document",
  external_link: "Verified Link",
};

export const REPORT_REASON_OPTIONS = [
  { value: "child_safeguarding", label: "Child Safeguarding Concern" },
  { value: "minor_privacy", label: "Minor Privacy / Unconsented Image" },
  { value: "inappropriate_content", label: "Inappropriate Content" },
  { value: "misinformation", label: "Misinformation" },
  { value: "spam_or_commercial", label: "Spam or Commercial Solicitation" },
  { value: "other", label: "Other Concern" },
] as const;

export const REACTION_OPTIONS: Array<{
  type: ReactionType;
  emoji: string;
  label: string;
}> = [
  { type: "heart", emoji: "❤️", label: "Appreciate" },
  { type: "dua", emoji: "🤲", label: "Duʿāʾ" },
  { type: "mashaallah", emoji: "✨", label: "Mā shāʾ Allāh" },
  { type: "subhanallah", emoji: "🌿", label: "SubḥānAllāh" },
  { type: "ameen", emoji: "🕌", label: "Āmīn" },
];

export const MEDIA_QUOTAS = {
  MAX_IMAGES_PER_POST: 2,
  MAX_FILE_BYTES: 5 * 1024 * 1024,
  USER_TOTAL_BYTES_QUOTA: 50 * 1024 * 1024,
} as const;
