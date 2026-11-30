import "server-only";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import {
  DEV_PREVIEW_CHAPTERS,
  DEV_PREVIEW_EVENTS,
  DEV_PREVIEW_POSTS,
  DEV_PREVIEW_RESOURCES,
  isDevPreviewEnabled,
} from "@/lib/data/dev-preview";
import { POST_CATEGORY_LABELS } from "@/lib/constants/post-categories";
import type {
  Chapter,
  EventItem,
  Post,
  PostCategory,
  PostImage,
  PublicProfile,
  ResourceItem,
  ResourceType,
} from "@/lib/types/database";

const VALID_RESOURCE_TYPES: ResourceType[] = [
  "article",
  "beneficial_reminder",
  "preparation_guide",
  "parent_guidance",
  "guide",
  "islamic_resource",
  "document",
  "external_link",
];

export const CHAPTER_COLUMNS =
  "id, slug, name, district, area, description, approved_contact, coordinator_id, status, created_at, updated_at";
export const EVENT_COLUMNS =
  "id, slug, chapter_id, title, summary, description, starts_at, ends_at, location_summary, cover_image_url, registration_required, max_capacity, status, created_by, created_at, updated_at";
export const RESOURCE_COLUMNS =
  "id, slug, title, summary, content, resource_type, external_url, document_url, source_attribution, is_published, published_at, created_by, created_at, updated_at";
export const POST_IMAGE_COLUMNS =
  "id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, width, height, sha256_hash, display_order, created_at";
export const PUBLIC_PROFILE_COLUMNS =
  "id, safe_display_name, avatar_url, district, role, is_minor_managed";

function createPublicClient(): SupabaseClient | null {
  return createSupabasePublicClient();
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

async function fetchAllActiveChaptersUncached(): Promise<{
  chapters: Chapter[];
  hasError: boolean;
}> {
  const supabase = createPublicClient();
  if (!supabase) return { chapters: [], hasError: false };

  const { data, error } = await supabase
    .from("chapters")
    .select(CHAPTER_COLUMNS)
    .eq("status", "active")
    .order("district", { ascending: true })
    .order("name", { ascending: true });

  if (error) {
    throw new Error(`Error fetching active chapters: ${error.message}`);
  }
  return { chapters: (data ?? []) as Chapter[], hasError: false };
}

const getAllActiveChaptersCached = unstable_cache(
  fetchAllActiveChaptersUncached,
  ["all-active-chapters"],
  { revalidate: 60, tags: ["chapters"] }
);

export async function getCachedAllActiveChapters(): Promise<{
  chapters: Chapter[];
  hasError: boolean;
}> {
  try {
    return await getAllActiveChaptersCached();
  } catch (err) {
    console.error(
      err instanceof Error ? err.message : "Error fetching active chapters"
    );
    return { chapters: [], hasError: true };
  }
}

const getActiveChaptersCached = unstable_cache(
  async (
    district: string,
    query: string,
    page: number,
    pageSize: number
  ): Promise<{
    chapters: Chapter[];
    totalCount: number;
    hasMore: boolean;
    isPreview: boolean;
  }> => {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const supabase = createPublicClient();

    if (supabase) {
      let q = supabase
        .from("chapters")
        .select(CHAPTER_COLUMNS, { count: "exact" })
        .eq("status", "active")
        .order("district", { ascending: true })
        .order("name", { ascending: true })
        .range(from, to);

      if (district) {
        q = q.eq("district", district);
      }

      if (query) {
        const clean = query.trim().replace(/[%_]/g, "");
        if (clean) {
          q = q.or(
            `name.ilike.%${clean}%,area.ilike.%${clean}%,district.ilike.%${clean}%`
          );
        }
      }

      const { data, count, error } = await q;
      if (error) {
        throw new Error(`Error querying chapters: ${error.message}`);
      }
      const rows = (data ?? []) as Chapter[];
      const total = count ?? rows.length;
      if (total > 0 || !isDevPreviewEnabled()) {
        return {
          chapters: rows,
          totalCount: total,
          hasMore: from + rows.length < total,
          isPreview: false,
        };
      }
    }

    if (isDevPreviewEnabled()) {
      const filtered = DEV_PREVIEW_CHAPTERS.filter((c) => {
        if (district && c.district !== district) return false;
        if (query) {
          const needle = query.toLowerCase();
          return (
            c.name.toLowerCase().includes(needle) ||
            c.area.toLowerCase().includes(needle) ||
            c.district.toLowerCase().includes(needle)
          );
        }
        return true;
      });
      return {
        chapters: filtered,
        totalCount: filtered.length,
        hasMore: false,
        isPreview: true,
      };
    }

    return { chapters: [], totalCount: 0, hasMore: false, isPreview: false };
  },
  ["active-chapters-paginated"],
  { revalidate: 60, tags: ["chapters"] }
);

export async function getActiveChapters(filters?: {
  district?: string;
  query?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = filters?.pageSize ?? 12;
  return getActiveChaptersCached(
    filters?.district ?? "",
    filters?.query ?? "",
    page,
    pageSize
  );
}

const getChapterBySlugCached = unstable_cache(
  async (
    slug: string
  ): Promise<{
    chapter: Chapter;
    coordinator: PublicProfile | null;
    approvedPosts: Post[];
    events: EventItem[];
    isPreview: boolean;
  } | null> => {
    const supabase = createPublicClient();
    if (supabase) {
      const { data: chapter, error: chapErr } = await supabase
        .from("chapters")
        .select(CHAPTER_COLUMNS)
        .eq("slug", slug)
        .eq("status", "active")
        .maybeSingle();

      if (chapErr) {
        throw new Error(`Error fetching chapter by slug: ${chapErr.message}`);
      }

      if (chapter) {
        const [{ data: coord }, { data: postsData }, { data: eventsData }] =
          await Promise.all([
            chapter.coordinator_id
              ? supabase
                  .from("public_profiles")
                  .select(PUBLIC_PROFILE_COLUMNS)
                  .eq("id", chapter.coordinator_id)
                  .maybeSingle()
              : Promise.resolve({ data: null }),
            supabase
              .from("posts")
              .select(
                `id, author_id, chapter_id, content, activity_category, status, contains_minor_imagery, parental_consent_attested, moderation_reason, moderated_by, moderated_at, published_at, created_at, updated_at, images:post_images(${POST_IMAGE_COLUMNS})`
              )
              .eq("chapter_id", chapter.id)
              .eq("status", "approved")
              .order("published_at", { ascending: false })
              .limit(6),
            supabase
              .from("events")
              .select(EVENT_COLUMNS)
              .eq("chapter_id", chapter.id)
              .eq("status", "published")
              .gte("starts_at", new Date().toISOString())
              .order("starts_at", { ascending: true })
              .limit(6),
          ]);

        const posts = await hydratePublicPosts(
          supabase,
          (postsData ?? []) as unknown as Post[]
        );

        return {
          chapter: chapter as Chapter,
          coordinator: (coord as PublicProfile | null) ?? null,
          approvedPosts: posts,
          events: (eventsData ?? []) as EventItem[],
          isPreview: false,
        };
      }
    }

    if (isDevPreviewEnabled()) {
      const sampleChapter = DEV_PREVIEW_CHAPTERS.find((c) => c.slug === slug);
      if (sampleChapter) {
        return {
          chapter: sampleChapter,
          coordinator: {
            id: "00000000-0000-4000-e000-000000000001",
            safe_display_name: "Tariq A. (Sample Coordinator)",
            avatar_url: null,
            district: sampleChapter.district,
            role: "chapter_coordinator",
            is_minor_managed: false,
          },
          approvedPosts: DEV_PREVIEW_POSTS.filter(
            (p) => p.chapter_id === sampleChapter.id
          ),
          events: DEV_PREVIEW_EVENTS.filter(
            (e) => e.chapter_id === sampleChapter.id
          ),
          isPreview: true,
        };
      }
    }

    return null;
  },
  ["chapter-by-slug"],
  { revalidate: 60, tags: ["chapters", "events", "public-highlights"] }
);

export async function getChapterBySlug(slug: string) {
  return getChapterBySlugCached(slug);
}

const getPublicEventsCached = unstable_cache(
  async (
    query: string,
    chapterSlug: string,
    page: number
  ): Promise<{
    upcoming: EventItem[];
    past: EventItem[];
    chapters: Chapter[];
    hasMorePast: boolean;
    isPreview: boolean;
  }> => {
    const supabase = createPublicClient();
    const pastPageSize = 9;
    const pastFrom = (page - 1) * pastPageSize;
    const pastTo = pastFrom + pastPageSize;

    if (supabase) {
      const nowIso = new Date().toISOString();
      const { chapters } = await getAllActiveChaptersCached();

      const matchedChapter = chapterSlug
        ? chapters.find((c) => c.slug === chapterSlug)
        : undefined;

      if (chapterSlug && !matchedChapter) {
        return {
          upcoming: [],
          past: [],
          chapters,
          hasMorePast: false,
          isPreview: false,
        };
      }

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
        .range(pastFrom, pastTo);

      if (matchedChapter) {
        upQ = upQ.eq("chapter_id", matchedChapter.id);
        pastQ = pastQ.eq("chapter_id", matchedChapter.id);
      }

      if (query) {
        const clean = query.trim().replace(/[%_]/g, "");
        if (clean) {
          upQ = upQ.or(
            `title.ilike.%${clean}%,summary.ilike.%${clean}%,location_summary.ilike.%${clean}%`
          );
          pastQ = pastQ.or(
            `title.ilike.%${clean}%,summary.ilike.%${clean}%,location_summary.ilike.%${clean}%`
          );
        }
      }

      const [{ data: upcoming, error: upErr }, { data: past, error: pastErr }] =
        await Promise.all([upQ, pastQ]);

      if (upErr || pastErr) {
        throw new Error(
          `Error fetching public events: ${upErr?.message ?? pastErr?.message}`
        );
      }
      const pastRows = (past ?? []) as unknown as EventItem[];
      if (
        (upcoming?.length ?? 0) > 0 ||
        pastRows.length > 0 ||
        !isDevPreviewEnabled()
      ) {
        return {
          upcoming: (upcoming ?? []) as unknown as EventItem[],
          past: pastRows.slice(0, pastPageSize),
          chapters,
          hasMorePast: pastRows.length > pastPageSize,
          isPreview: false,
        };
      }
    }

    if (isDevPreviewEnabled()) {
      return {
        upcoming: DEV_PREVIEW_EVENTS,
        past: [],
        chapters: DEV_PREVIEW_CHAPTERS,
        hasMorePast: false,
        isPreview: true,
      };
    }

    return {
      upcoming: [],
      past: [],
      chapters: [],
      hasMorePast: false,
      isPreview: false,
    };
  },
  ["public-events"],
  { revalidate: 60, tags: ["events", "chapters"] }
);

export async function getPublicEvents(filters?: {
  query?: string;
  chapterSlug?: string;
  page?: number;
}) {
  return getPublicEventsCached(
    filters?.query ?? "",
    filters?.chapterSlug ?? "",
    Math.max(1, filters?.page ?? 1)
  );
}

const getEventBySlugCached = unstable_cache(
  async (
    slug: string
  ): Promise<(EventItem & { isPast: boolean; isPreview: boolean }) | null> => {
    const supabase = createPublicClient();
    if (supabase) {
      const { data, error } = await supabase
        .from("events")
        .select(`${EVENT_COLUMNS}, chapter:chapters(id, slug, name, district)`)
        .eq("slug", slug)
        .eq("status", "published")
        .maybeSingle();

      if (error) {
        throw new Error(`Error fetching event by slug: ${error.message}`);
      }

      if (data) {
        const item = data as unknown as EventItem;
        return {
          ...item,
          isPast: new Date(item.starts_at).getTime() < Date.now(),
          isPreview: false,
        };
      }
    }

    if (isDevPreviewEnabled()) {
      const sample = DEV_PREVIEW_EVENTS.find((e) => e.slug === slug);
      if (sample) {
        return {
          ...sample,
          isPast: new Date(sample.starts_at).getTime() < Date.now(),
          isPreview: true,
        };
      }
    }

    return null;
  },
  ["event-by-slug"],
  { revalidate: 60, tags: ["events"] }
);

export async function getEventBySlug(slug: string) {
  return getEventBySlugCached(slug);
}

const getPublishedResourcesCached = unstable_cache(
  async (
    resourceType: string,
    query: string,
    page: number
  ): Promise<{
    resources: ResourceItem[];
    totalCount: number;
    hasMore: boolean;
    isPreview: boolean;
  }> => {
    const pageSize = 9;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const supabase = createPublicClient();
    if (supabase) {
      let q = supabase
        .from("resources")
        .select(RESOURCE_COLUMNS, { count: "exact" })
        .eq("is_published", true)
        .order("published_at", { ascending: false })
        .range(from, to);

      if (
        resourceType &&
        VALID_RESOURCE_TYPES.includes(resourceType as ResourceType)
      ) {
        q = q.eq("resource_type", resourceType);
      }

      if (query) {
        const clean = query.trim().replace(/[%_]/g, "");
        if (clean) {
          q = q.or(
            `title.ilike.%${clean}%,summary.ilike.%${clean}%,source_attribution.ilike.%${clean}%`
          );
        }
      }

      const { data, count, error } = await q;
      if (error) {
        throw new Error(`Error fetching published resources: ${error.message}`);
      }
      const rows = (data ?? []) as ResourceItem[];
      const total = count ?? rows.length;
      if (total > 0 || !isDevPreviewEnabled()) {
        return {
          resources: rows,
          totalCount: total,
          hasMore: from + rows.length < total,
          isPreview: false,
        };
      }
    }

    if (isDevPreviewEnabled()) {
      const filtered = DEV_PREVIEW_RESOURCES.filter((r) => {
        if (resourceType && r.resource_type !== resourceType) return false;
        if (query) {
          const needle = query.toLowerCase();
          return (
            r.title.toLowerCase().includes(needle) ||
            r.summary.toLowerCase().includes(needle)
          );
        }
        return true;
      });
      return {
        resources: filtered,
        totalCount: filtered.length,
        hasMore: false,
        isPreview: true,
      };
    }

    return { resources: [], totalCount: 0, hasMore: false, isPreview: false };
  },
  ["published-resources"],
  { revalidate: 60, tags: ["resources"] }
);

export async function getPublishedResources(filters?: {
  resourceType?: string;
  query?: string;
  page?: number;
}) {
  return getPublishedResourcesCached(
    filters?.resourceType ?? "",
    filters?.query ?? "",
    Math.max(1, filters?.page ?? 1)
  );
}

const getPublicGalleryPhotosCached = unstable_cache(
  async (
    chapterSlug: string,
    category: string,
    dateRange: string,
    page: number
  ): Promise<{
    photos: GalleryPhotoItem[];
    totalCount: number;
    hasMore: boolean;
    chapters: Chapter[];
    isPreview: boolean;
  }> => {
    const pageSize = 12;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const supabase = createPublicClient();
    if (supabase) {
      const { chapters } = await getAllActiveChaptersCached();
      const matchedChapter = chapterSlug
        ? chapters.find((c) => c.slug === chapterSlug)
        : undefined;

      if (chapterSlug && !matchedChapter) {
        return {
          photos: [],
          totalCount: 0,
          hasMore: false,
          chapters,
          isPreview: false,
        };
      }

      const sinceIso =
        dateRange === "7d"
          ? new Date(Date.now() - 7 * 86400 * 1000).toISOString()
          : dateRange === "30d"
          ? new Date(Date.now() - 30 * 86400 * 1000).toISOString()
          : dateRange === "90d"
          ? new Date(Date.now() - 90 * 86400 * 1000).toISOString()
          : null;

      const validCategory =
        category && category in POST_CATEGORY_LABELS ? category : null;

      const galleryRpc = await supabase.rpc("get_public_gallery_page", {
        p_chapter_slug: matchedChapter?.slug ?? null,
        p_category: validCategory,
        p_since: sinceIso,
        p_limit: pageSize,
        p_offset: from,
      });

      if (!galleryRpc.error && Array.isArray(galleryRpc.data)) {
        type GalleryRpcRow = {
          image_id: string;
          post_id: string;
          storage_path: string;
          thumbnail_path: string;
          width: number | null;
          height: number | null;
          published_at: string;
          caption: string;
          activity_category: PostCategory | null;
          chapter_id: string;
          chapter_slug: string;
          chapter_name: string;
          chapter_district: string;
          author_name: string;
          total_count: number | string;
        };

        const rows = galleryRpc.data as GalleryRpcRow[];
        const photos: GalleryPhotoItem[] = rows.map((row) => {
          const { data: fullUrl } = supabase.storage
            .from("community-media-public")
            .getPublicUrl(row.storage_path);
          const { data: thumbUrl } = supabase.storage
            .from("community-media-public")
            .getPublicUrl(row.thumbnail_path);

          return {
            id: row.image_id,
            postId: row.post_id,
            thumbnailUrl: thumbUrl.publicUrl,
            fullUrl: fullUrl.publicUrl,
            width: row.width,
            height: row.height,
            publishedAt: row.published_at,
            caption: row.caption,
            category: row.activity_category ?? null,
            chapter: {
              id: row.chapter_id,
              slug: row.chapter_slug,
              name: row.chapter_name,
              district: row.chapter_district,
            },
            authorName: row.author_name || "Community Member",
          };
        });

        const totalCount =
          rows.length > 0 ? Number(rows[0].total_count) || rows.length : 0;

        if (totalCount > 0 || page > 1 || !isDevPreviewEnabled()) {
          return {
            photos,
            totalCount,
            hasMore: from + photos.length < totalCount,
            chapters,
            isPreview: false,
          };
        }
      }

      // Fallback path when migration 0010 is not yet applied
      let postQ = supabase
        .from("posts")
        .select(
          `id, content, activity_category, published_at, author_id, chapter:chapters(id, slug, name, district), images:post_images!inner(${POST_IMAGE_COLUMNS})`
        )
        .eq("status", "approved")
        .order("published_at", { ascending: false })
        .limit(60);

      if (matchedChapter) {
        postQ = postQ.eq("chapter_id", matchedChapter.id);
      }

      if (validCategory) {
        postQ = postQ.eq("activity_category", validCategory as PostCategory);
      }

      if (sinceIso) {
        postQ = postQ.gte("published_at", sinceIso);
      }

      const { data: postRows, error } = await postQ;
      if (error) {
        throw new Error(`Error fetching gallery photos: ${error.message}`);
      }
      const hydrated = await hydratePublicPosts(
        supabase,
        (postRows ?? []) as unknown as Post[]
      );

      const allPhotos: GalleryPhotoItem[] = [];
      for (const p of hydrated) {
        for (const img of p.images ?? []) {
          if (
            img.storage_bucket === "community-media-public" &&
            img.resolved_thumbnail_url &&
            img.resolved_url
          ) {
            allPhotos.push({
              id: img.id,
              postId: p.id,
              thumbnailUrl: img.resolved_thumbnail_url,
              fullUrl: img.resolved_url,
              width: img.width,
              height: img.height,
              publishedAt: p.published_at ?? p.created_at,
              caption: p.content,
              category: p.activity_category ?? null,
              chapter: p.chapter ?? null,
              authorName: p.author?.safe_display_name ?? "Community Member",
            });
          }
        }
      }

      if (allPhotos.length > 0 || !isDevPreviewEnabled()) {
        const sliced = allPhotos.slice(from, to + 1);
        return {
          photos: sliced,
          totalCount: allPhotos.length,
          hasMore: from + sliced.length < allPhotos.length,
          chapters,
          isPreview: false,
        };
      }
    }

    if (isDevPreviewEnabled()) {
      const previewPhotos: GalleryPhotoItem[] = [];
      for (const p of DEV_PREVIEW_POSTS) {
        if (chapterSlug && p.chapter?.slug !== chapterSlug) continue;
        if (category && p.activity_category !== category) continue;
        for (const img of p.images ?? []) {
          if (img.resolved_thumbnail_url && img.resolved_url) {
            previewPhotos.push({
              id: img.id,
              postId: p.id,
              thumbnailUrl: img.resolved_thumbnail_url,
              fullUrl: img.resolved_url,
              width: img.width,
              height: img.height,
              publishedAt: p.published_at ?? p.created_at,
              caption: p.content,
              category: p.activity_category ?? null,
              chapter: p.chapter ?? null,
              authorName: p.author?.safe_display_name ?? "Member",
            });
          }
        }
      }
      return {
        photos: previewPhotos,
        totalCount: previewPhotos.length,
        hasMore: false,
        chapters: DEV_PREVIEW_CHAPTERS,
        isPreview: true,
      };
    }

    return {
      photos: [],
      totalCount: 0,
      hasMore: false,
      chapters: [],
      isPreview: false,
    };
  },
  ["public-gallery-photos"],
  { revalidate: 60, tags: ["gallery", "chapters"] }
);

export async function getPublicGalleryPhotos(filters?: {
  chapterSlug?: string;
  category?: string;
  dateRange?: string;
  page?: number;
}) {
  return getPublicGalleryPhotosCached(
    filters?.chapterSlug ?? "",
    filters?.category ?? "",
    filters?.dateRange ?? "",
    Math.max(1, filters?.page ?? 1)
  );
}

async function fetchHomepageHighlightsUncached(): Promise<{
  chapters: Chapter[];
  events: EventItem[];
  resources: ResourceItem[];
  posts: Post[];
  isPreview: boolean;
}> {
  const supabase = createPublicClient();
  if (supabase) {
    const nowIso = new Date().toISOString();

    const [chaptersRes, eventsRes, resourcesRes, postsRes] = await Promise.all([
      supabase
        .from("chapters")
        .select(CHAPTER_COLUMNS)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(3),
      supabase
        .from("events")
        .select(`${EVENT_COLUMNS}, chapter:chapters(id, slug, name, district)`)
        .eq("status", "published")
        .gte("starts_at", nowIso)
        .order("starts_at", { ascending: true })
        .limit(3),
      supabase
        .from("resources")
        .select(RESOURCE_COLUMNS)
        .eq("is_published", true)
        .order("published_at", { ascending: false })
        .limit(3),
      supabase
        .from("posts")
        .select(
          `id, author_id, chapter_id, content, activity_category, status, contains_minor_imagery, parental_consent_attested, moderation_reason, moderated_by, moderated_at, published_at, created_at, updated_at, chapter:chapters(id, slug, name, district), images:post_images(${POST_IMAGE_COLUMNS})`
        )
        .eq("status", "approved")
        .order("published_at", { ascending: false })
        .limit(3),
    ]);

    const firstError =
      chaptersRes.error ??
      eventsRes.error ??
      resourcesRes.error ??
      postsRes.error;
    if (firstError) {
      throw new Error(`Error loading homepage highlights: ${firstError.message}`);
    }

    const hasAnyLive =
      (chaptersRes.data?.length ?? 0) > 0 ||
      (eventsRes.data?.length ?? 0) > 0 ||
      (resourcesRes.data?.length ?? 0) > 0 ||
      (postsRes.data?.length ?? 0) > 0;

    if (hasAnyLive || !isDevPreviewEnabled()) {
      const hydratedPosts = await hydratePublicPosts(
        supabase,
        (postsRes.data ?? []) as unknown as Post[]
      );

      return {
        chapters: (chaptersRes.data ?? []) as Chapter[],
        events: (eventsRes.data ?? []) as unknown as EventItem[],
        resources: (resourcesRes.data ?? []) as ResourceItem[],
        posts: hydratedPosts,
        isPreview: false,
      };
    }
  }

  if (isDevPreviewEnabled()) {
    return {
      chapters: DEV_PREVIEW_CHAPTERS,
      events: DEV_PREVIEW_EVENTS,
      resources: DEV_PREVIEW_RESOURCES,
      posts: DEV_PREVIEW_POSTS,
      isPreview: true,
    };
  }

  return {
    chapters: [],
    events: [],
    resources: [],
    posts: [],
    isPreview: false,
  };
}

export const getHomepageHighlights = unstable_cache(
  fetchHomepageHighlightsUncached,
  ["homepage-highlights"],
  { revalidate: 60, tags: ["public-highlights"] }
);

export async function hydratePublicPosts(
  supabase: SupabaseClient,
  posts: Post[]
): Promise<Post[]> {
  if (posts.length === 0) return [];

  const authorIds = [...new Set(posts.map((p) => p.author_id))];
  const { data: authorProfiles, error } = await supabase
    .from("public_profiles")
    .select(PUBLIC_PROFILE_COLUMNS)
    .in("id", authorIds);

  if (error) {
    console.error("Error hydrating post authors:", error.message);
  }

  const authorMap = new Map<string, PublicProfile>();
  for (const profile of (authorProfiles ?? []) as PublicProfile[]) {
    authorMap.set(profile.id, profile);
  }

  return posts.map((post) => {
    const resolvedImages: PostImage[] = (post.images ?? [])
      .slice()
      .sort((a, b) => a.display_order - b.display_order)
      .map((img) => {
        if (img.storage_bucket === "community-media-public") {
          const { data: fullUrl } = supabase.storage
            .from("community-media-public")
            .getPublicUrl(img.storage_path);
          const { data: thumbUrl } = supabase.storage
            .from("community-media-public")
            .getPublicUrl(img.thumbnail_path);
          return {
            ...img,
            resolved_url: fullUrl.publicUrl,
            resolved_thumbnail_url: thumbUrl.publicUrl,
          };
        }
        return img;
      });

    return {
      ...post,
      author: authorMap.get(post.author_id) ?? null,
      images: resolvedImages,
    };
  });
}
