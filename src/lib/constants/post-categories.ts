import type { PostCategory } from "@/lib/types/database";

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
