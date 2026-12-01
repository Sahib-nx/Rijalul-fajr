import type {
  Chapter,
  EventItem,
  Post,
  ResourceItem,
} from "@/lib/types/database";

/**
 * Strictly separated sample records for opt-in UI development previews only.
 * Disabled by default so empty database sections show honest empty states.
 */
export function isDevPreviewEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ENABLE_DEV_PREVIEW === "true";
}

export const DEV_PREVIEW_CHAPTERS: Chapter[] = [
  {
    id: "00000000-0000-4000-a000-000000000101",
    slug: "sample-srinagar-central-masjid",
    name: "Sample: Central Mohalla Masjid",
    district: "Srinagar",
    area: "Hazratbal Road (Sample)",
    address: "Sample Courtyard Lane, Hazratbal",
    landmark: "Near Sample Fountain Square",
    description:
      "Sample preview Masjid illustrating how local Masjids introduce their Fajr gathering rhythm, warm hospitality for families, and local coordinator contact guidelines.",
    approved_contact: "masjid-preview@example.org",
    coordinator_id: null,
    status: "active",
    member_count: 24,
    created_at: "2026-11-01T05:00:00.000Z",
    updated_at: "2026-11-01T05:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-a000-000000000102",
    slug: "sample-baramulla-riverside",
    name: "Sample: Jhelum Bank Masjid",
    district: "Baramulla",
    area: "Old Town (Sample)",
    description:
      "Sample preview Masjid demonstrating youth mentorship after Fajr prayer with parent-guided participation and weekend morning reflections.",
    approved_contact: "baramulla-preview@example.org",
    coordinator_id: null,
    status: "active",
    member_count: 18,
    created_at: "2026-11-02T05:00:00.000Z",
    updated_at: "2026-11-02T05:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-a000-000000000103",
    slug: "sample-anantnag-chinar-masjid",
    name: "Sample: Chinar Courtyard Masjid",
    district: "Anantnag",
    area: "Mattan Chowk (Sample)",
    description:
      "Sample preview Masjid showing community tea and quiet Qur'an recitation circles following weekend congregational Fajr.",
    approved_contact: null,
    coordinator_id: null,
    status: "active",
    member_count: 15,
    created_at: "2026-11-03T05:00:00.000Z",
    updated_at: "2026-11-03T05:00:00.000Z",
  },
];

export const DEV_PREVIEW_EVENTS: EventItem[] = [
  {
    id: "00000000-0000-4000-b000-000000000201",
    slug: "sample-dawn-family-welcome-morning",
    chapter_id: DEV_PREVIEW_CHAPTERS[0].id,
    title: "Sample: Dawn Family Welcome & Warm Kahwa Morning",
    summary:
      "A peaceful post-Fajr community introduction for parents, elders, and youth to meet local coordinators.",
    description:
      "This is a sample preview event demonstrating how upcoming chapter gatherings appear.\n\nFamilies gather for congregational Fajr, followed by a brief 15-minute reflection on welcoming young hearts to the Masjid and light Kashmiri Kahwa in the courtyard.",
    starts_at: "2026-12-12T06:15:00.000Z",
    ends_at: "2026-12-12T07:30:00.000Z",
    location_summary: "Sample Mohalla Masjid Courtyard, Srinagar",
    cover_image_url: "/images/about-masjid-courtyard.jpg",
    registration_required: true,
    max_capacity: 60,
    status: "published",
    created_by: null,
    created_at: "2026-11-10T05:00:00.000Z",
    updated_at: "2026-11-10T05:00:00.000Z",
    chapter: {
      id: DEV_PREVIEW_CHAPTERS[0].id,
      slug: DEV_PREVIEW_CHAPTERS[0].slug,
      name: DEV_PREVIEW_CHAPTERS[0].name,
      district: DEV_PREVIEW_CHAPTERS[0].district,
    },
  },
  {
    id: "00000000-0000-4000-b000-000000000202",
    slug: "sample-coordinator-safeguarding-orientation",
    chapter_id: DEV_PREVIEW_CHAPTERS[1].id,
    title: "Sample: Coordinator & Parent Safeguarding Orientation",
    summary:
      "Practical orientation on creating safe, welcoming Masjid mornings for teenagers and younger children.",
    description:
      "Sample preview session covering clear parent communication, photographic consent standards, and respectful mentorship practices for local chapters.",
    starts_at: "2026-12-20T06:30:00.000Z",
    ends_at: "2026-12-20T08:00:00.000Z",
    location_summary: "Sample Town Masjid Hall, Baramulla",
    cover_image_url: "/images/valley-masjid-mist.jpg",
    registration_required: false,
    max_capacity: null,
    status: "published",
    created_by: null,
    created_at: "2026-11-12T05:00:00.000Z",
    updated_at: "2026-11-12T05:00:00.000Z",
    chapter: {
      id: DEV_PREVIEW_CHAPTERS[1].id,
      slug: DEV_PREVIEW_CHAPTERS[1].slug,
      name: DEV_PREVIEW_CHAPTERS[1].name,
      district: DEV_PREVIEW_CHAPTERS[1].district,
    },
  },
];

export const DEV_PREVIEW_RESOURCES: ResourceItem[] = [
  {
    id: "00000000-0000-4000-c000-000000000301",
    slug: "sample-preparing-the-home-for-fajr",
    title: "Sample Guide: Establishing a Calm Fajr Routine at Home",
    summary:
      "Practical household habits—early sleep rhythms, gentle waking, and warm encouragement—for families.",
    content:
      "Sample preview resource text: Helping children and teenagers love the dawn begins the evening before—with unhurried preparation, screen-free wind-down, and walking together without harshness.",
    resource_type: "guide",
    external_url: null,
    document_url: null,
    source_attribution: "Sample Coordination Guide",
    is_published: true,
    published_at: "2026-11-05T06:00:00.000Z",
    created_by: null,
    created_at: "2026-11-05T06:00:00.000Z",
    updated_at: "2026-11-05T06:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-c000-000000000302",
    slug: "sample-welcoming-youth-in-the-masjid",
    title: "Sample Article: Hospitality & Patience in Local Masājid",
    summary:
      "Reflections for elders and volunteers on greeting young attendees with warmth and dignity.",
    content:
      "Sample preview article text: A sincere smile at the Masjid doorway before sunrise leaves a lifelong impression on a young person's heart.",
    resource_type: "article",
    external_url: null,
    document_url: null,
    source_attribution: "Sample Editorial Note",
    is_published: true,
    published_at: "2026-11-08T06:00:00.000Z",
    created_by: null,
    created_at: "2026-11-08T06:00:00.000Z",
    updated_at: "2026-11-08T06:00:00.000Z",
  },
];

export const DEV_PREVIEW_POSTS: Post[] = [
  {
    id: "00000000-0000-4000-d000-000000000401",
    author_id: "00000000-0000-4000-e000-000000000001",
    chapter_id: DEV_PREVIEW_CHAPTERS[0].id,
    content:
      "Sample Preview Reflection: Crisp autumn morning mist over the courtyard before Fajr today. Several fathers walked in with their sons and stayed for a quiet ten-minute reminder and warm kahwa.",
    activity_category: "fajr_gathering",
    status: "approved",
    contains_minor_imagery: false,
    parental_consent_attested: false,
    moderation_reason: null,
    moderated_by: null,
    moderated_at: "2026-11-15T06:30:00.000Z",
    published_at: "2026-11-15T06:30:00.000Z",
    created_at: "2026-11-15T06:10:00.000Z",
    updated_at: "2026-11-15T06:30:00.000Z",
    author: {
      id: "00000000-0000-4000-e000-000000000001",
      safe_display_name: "Tariq A. (Sample)",
      avatar_url: null,
      district: "Srinagar",
      role: "chapter_coordinator",
      is_minor_managed: false,
    },
    chapter: {
      id: DEV_PREVIEW_CHAPTERS[0].id,
      slug: DEV_PREVIEW_CHAPTERS[0].slug,
      name: DEV_PREVIEW_CHAPTERS[0].name,
      district: DEV_PREVIEW_CHAPTERS[0].district,
    },
    images: [
      {
        id: "00000000-0000-4000-f000-000000000501",
        post_id: "00000000-0000-4000-d000-000000000401",
        uploader_id: "00000000-0000-4000-e000-000000000001",
        storage_bucket: "community-media-public",
        storage_path: "sample/courtyard",
        thumbnail_path: "sample/courtyard",
        mime_type: "image/jpeg",
        file_size_bytes: 120000,
        width: 1200,
        height: 900,
        sha256_hash: "sample-hash-1",
        display_order: 0,
        created_at: "2026-11-15T06:10:00.000Z",
        resolved_url: "/images/about-masjid-courtyard.jpg",
        resolved_thumbnail_url: "/images/about-masjid-courtyard.jpg",
      },
    ],
    reaction_count: 0,
    comment_count: 0,
    viewer_has_reacted: false,
  },
  {
    id: "00000000-0000-4000-d000-000000000402",
    author_id: "00000000-0000-4000-e000-000000000002",
    chapter_id: DEV_PREVIEW_CHAPTERS[1].id,
    content:
      "Sample Preview Reflection: Quiet dawn walk past the chinar trees in Old Town. Grateful to the elders who keep the heaters warm and greet everyone gently at the doorway.",
    activity_category: "community_activity",
    status: "approved",
    contains_minor_imagery: false,
    parental_consent_attested: false,
    moderation_reason: null,
    moderated_by: null,
    moderated_at: "2026-11-18T06:40:00.000Z",
    published_at: "2026-11-18T06:40:00.000Z",
    created_at: "2026-11-18T06:15:00.000Z",
    updated_at: "2026-11-18T06:40:00.000Z",
    author: {
      id: "00000000-0000-4000-e000-000000000002",
      safe_display_name: "Bilal K. (Sample)",
      avatar_url: null,
      district: "Baramulla",
      role: "member",
      is_minor_managed: false,
    },
    chapter: {
      id: DEV_PREVIEW_CHAPTERS[1].id,
      slug: DEV_PREVIEW_CHAPTERS[1].slug,
      name: DEV_PREVIEW_CHAPTERS[1].name,
      district: DEV_PREVIEW_CHAPTERS[1].district,
    },
    images: [
      {
        id: "00000000-0000-4000-f000-000000000502",
        post_id: "00000000-0000-4000-d000-000000000402",
        uploader_id: "00000000-0000-4000-e000-000000000002",
        storage_bucket: "community-media-public",
        storage_path: "sample/valley",
        thumbnail_path: "sample/valley",
        mime_type: "image/jpeg",
        file_size_bytes: 135000,
        width: 1600,
        height: 900,
        sha256_hash: "sample-hash-2",
        display_order: 0,
        created_at: "2026-11-18T06:15:00.000Z",
        resolved_url: "/images/valley-masjid-mist.jpg",
        resolved_thumbnail_url: "/images/valley-masjid-mist.jpg",
      },
    ],
    reaction_count: 0,
    comment_count: 0,
    viewer_has_reacted: false,
  },
];
