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
import {
  isCloudinaryConfigured,
  redactCloudinarySecrets,
} from "@/lib/media/cloudinary-client";
import { buildAuthenticatedGalleryUrls } from "@/lib/media/cloudinary-url";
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
export const MASJID_PUBLIC_COLUMNS =
  "id, slug, name, district, area, address, landmark, description, approved_contact, coordinator_id, status, created_at, updated_at";
export const EVENT_COLUMNS =
  "id, slug, chapter_id, title, summary, description, starts_at, ends_at, location_summary, cover_image_url, registration_required, max_capacity, status, created_by, created_at, updated_at";
export const RESOURCE_COLUMNS =
  "id, slug, title, summary, content, resource_type, external_url, document_url, source_attribution, is_published, published_at, created_by, created_at, updated_at";
export const POST_IMAGE_COLUMNS_LEGACY =
  "id, post_id, uploader_id, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, width, height, sha256_hash, display_order, created_at";
export const POST_IMAGE_COLUMNS =
  "id, post_id, uploader_id, storage_provider, storage_bucket, storage_path, thumbnail_path, mime_type, file_size_bytes, width, height, sha256_hash, display_order, created_at, cloudinary_public_id, cloudinary_delivery_type, cloudinary_version, cloudinary_format, cloudinary_master_bytes, cloudinary_derived_bytes, cloudinary_eager_transform";
export const PUBLIC_PROFILE_COLUMNS =
  "id, safe_display_name, avatar_url, district, role, is_minor_managed";

export function isMissingColumnError(
  error: { message?: string | null } | null | undefined
): boolean {
  return Boolean(
    error?.message &&
      /column .* does not exist|could not find .* column/i.test(error.message)
  );
}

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

export interface PublicMediaResolutionDeps {
  isConfigured?: () => boolean;
  buildCloudinaryUrls?: typeof buildAuthenticatedGalleryUrls;
}

async function attachMasjidMemberCounts(
  supabase: SupabaseClient,
  masjids: Chapter[]
): Promise<Chapter[]> {
  if (masjids.length === 0) return masjids;
  try {
    const { data, error } = await supabase.rpc("get_masjid_member_counts", {
      p_chapter_ids: masjids.map((m) => m.id),
    });
    if (error || !Array.isArray(data)) return masjids;
    const countMap = new Map<string, number>();
    for (const row of data as Array<{
      chapter_id: string;
      member_count: number | string;
    }>) {
      countMap.set(row.chapter_id, Number(row.member_count) || 0);
    }
    return masjids.map((m) => ({
      ...m,
      member_count: countMap.get(m.id) ?? 0,
    }));
  } catch {
    return masjids;
  }
}

async function fetchAllActiveChaptersUncached(): Promise<{
  chapters: Chapter[];
  hasError: boolean;
}> {
  const supabase = createPublicClient();
  if (!supabase) return { chapters: [], hasError: false };

  let { data, error } = await supabase
    .from("chapters")
    .select(MASJID_PUBLIC_COLUMNS)
    .eq("status", "active")
    .order("district", { ascending: true })
    .order("name", { ascending: true });

  if (error && /column .* does not exist/i.test(error.message)) {
    const fallback = await supabase
      .from("chapters")
      .select(CHAPTER_COLUMNS)
      .eq("status", "active")
      .order("district", { ascending: true })
      .order("name", { ascending: true });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(`Error fetching active Masjids: ${error.message}`);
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
      err instanceof Error ? err.message : "Error fetching active Masjids"
    );
    return { chapters: [], hasError: true };
  }
}

export const getCachedAllActiveMasjids = getCachedAllActiveChapters;

const getActiveChaptersCached = unstable_cache(
  async (
    district: string,
    area: string,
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
      const buildQuery = (columns: string) => {
        let q = supabase
          .from("chapters")
          .select(columns, { count: "exact" })
          .eq("status", "active")
          .order("district", { ascending: true })
          .order("name", { ascending: true })
          .range(from, to);

        if (district) {
          q = q.eq("district", district);
        }

        if (area) {
          const cleanArea = area.trim().replace(/[%_,()]/g, "");
          if (cleanArea) {
            q = q.ilike("area", `%${cleanArea}%`);
          }
        }

        if (query) {
          const clean = query.trim().replace(/[%_,()]/g, "");
          if (clean) {
            q = q.or(
              `name.ilike.%${clean}%,area.ilike.%${clean}%,district.ilike.%${clean}%`
            );
          }
        }

        return q;
      };

      let { data, count, error } = await buildQuery(MASJID_PUBLIC_COLUMNS);
      if (error && /column .* does not exist/i.test(error.message)) {
        const fallback = await buildQuery(CHAPTER_COLUMNS);
        data = fallback.data as typeof data;
        count = fallback.count;
        error = fallback.error;
      }

      if (error) {
        throw new Error(`Error querying Masjids: ${error.message}`);
      }
      const rows = await attachMasjidMemberCounts(
        supabase,
        (data ?? []) as unknown as Chapter[]
      );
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
        if (area && !c.area.toLowerCase().includes(area.trim().toLowerCase())) {
          return false;
        }
        if (query) {
          const needle = query.trim().toLowerCase();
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
  area?: string;
  query?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = filters?.pageSize ?? 12;
  return getActiveChaptersCached(
    filters?.district ?? "",
    filters?.area ?? "",
    filters?.query ?? "",
    page,
    pageSize
  );
}

export const getActiveMasjids = getActiveChapters;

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
      let { data: chapter, error: chapErr } = await supabase
        .from("chapters")
        .select(MASJID_PUBLIC_COLUMNS)
        .eq("slug", slug)
        .eq("status", "active")
        .maybeSingle();

      if (chapErr && /column .* does not exist/i.test(chapErr.message)) {
        const fallback = await supabase
          .from("chapters")
          .select(CHAPTER_COLUMNS)
          .eq("slug", slug)
          .eq("status", "active")
          .maybeSingle();
        chapter = fallback.data as typeof chapter;
        chapErr = fallback.error;
      }

      if (chapErr) {
        throw new Error(`Error fetching Masjid by slug: ${chapErr.message}`);
      }

      if (chapter) {
        const fetchChapterPosts = async () => {
          const buildQuery = (cols: string) =>
            supabase
              .from("posts")
              .select(
                `id, author_id, chapter_id, content, activity_category, status, contains_minor_imagery, parental_consent_attested, moderation_reason, moderated_by, moderated_at, published_at, created_at, updated_at, images:post_images(${cols})`
              )
              .eq("chapter_id", chapter.id)
              .eq("status", "approved")
              .order("published_at", { ascending: false })
              .limit(6);

          const res = await buildQuery(POST_IMAGE_COLUMNS);
          if (isMissingColumnError(res.error)) {
            return buildQuery(POST_IMAGE_COLUMNS_LEGACY);
          }
          return res;
        };

        const [
          { data: coord },
          { data: postsData, error: postsErr },
          { data: eventsData },
          withCounts,
        ] = await Promise.all([
          chapter.coordinator_id
            ? supabase
                .from("public_profiles")
                .select(PUBLIC_PROFILE_COLUMNS)
                .eq("id", chapter.coordinator_id)
                .maybeSingle()
            : Promise.resolve({ data: null }),
          fetchChapterPosts(),
          supabase
            .from("events")
            .select(EVENT_COLUMNS)
            .eq("chapter_id", chapter.id)
            .eq("status", "published")
            .gte("starts_at", new Date().toISOString())
            .order("starts_at", { ascending: true })
            .limit(6),
          attachMasjidMemberCounts(supabase, [chapter as Chapter]),
        ]);

        if (postsErr) {
          throw new Error(`Error loading Masjid posts: ${postsErr.message}`);
        }

        const posts = await hydratePublicPosts(
          supabase,
          (postsData ?? []) as unknown as Post[]
        );

        return {
          chapter: withCounts[0] ?? (chapter as Chapter),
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
            safe_display_name: "Tariq A. (Sample Representative)",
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

export const getMasjidBySlug = getChapterBySlug;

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
      let chapters = [] as Chapter[];
      let matchedChapter: Chapter | undefined;

      if (chapterSlug) {
        ({ chapters } = await getAllActiveChaptersCached());
        matchedChapter = chapters.find((c) => c.slug === chapterSlug);
        if (!matchedChapter) {
          return {
            upcoming: [],
            past: [],
            chapters,
            hasMorePast: false,
            isPreview: false,
          };
        }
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

      const [
        chapRes,
        { data: upcoming, error: upErr },
        { data: past, error: pastErr },
      ] = await Promise.all([
        chapterSlug
          ? Promise.resolve({ chapters, hasError: false })
          : getAllActiveChaptersCached(),
        upQ,
        pastQ,
      ]);
      if (!chapterSlug) {
        chapters = chapRes.chapters;
      }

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

const GALLERY_PAGE_SIZE = 12;
const MAX_GALLERY_PAGE = 100_000;
const GALLERY_FALLBACK_BATCH_SIZE = 200;

function normalizeGalleryPage(rawPage?: number): number {
  if (typeof rawPage !== "number" || !Number.isFinite(rawPage)) {
    return 1;
  }
  return Math.max(1, Math.min(MAX_GALLERY_PAGE, Math.floor(rawPage)));
}

function isMissingFunctionError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "42883" || error.code === "PGRST202") return true;
  return Boolean(
    error.message &&
      /function .* does not exist|could not find the function/i.test(error.message)
  );
}

function isRenderableGalleryCandidate(
  img: MediaCandidate,
  fromTrustedGalleryRpc = false
): boolean {
  const isCloudinaryRow =
    img.storage_provider === "cloudinary" ||
    img.storage_bucket === "cloudinary";

  if (isCloudinaryRow) {
    const publicId =
      typeof img.cloudinary_public_id === "string"
        ? img.cloudinary_public_id.trim()
        : "";
    const versionNum = Number(img.cloudinary_version);
    const deliveryOk =
      fromTrustedGalleryRpc &&
      (img.cloudinary_delivery_type === undefined ||
        img.cloudinary_delivery_type === null)
        ? true
        : img.cloudinary_delivery_type === "authenticated";

    return (
      img.storage_bucket === "cloudinary" &&
      deliveryOk &&
      Boolean(publicId) &&
      !publicId.includes("..") &&
      !publicId.includes("//") &&
      img.cloudinary_version !== null &&
      img.cloudinary_version !== undefined &&
      Number.isFinite(versionNum) &&
      versionNum > 0
    );
  }

  return Boolean(
    img.storage_bucket === "community-media-public" &&
      img.storage_path &&
      img.thumbnail_path &&
      !img.storage_path.includes("..") &&
      !img.thumbnail_path.includes("..")
  );
}

export async function fetchPublicGalleryPhotosWithClient(
  supabase: SupabaseClient,
  params: {
    chapterSlug: string;
    category: string;
    dateRange: string;
    page: number;
    chapters: Chapter[];
  },
  urlDeps?: PublicMediaResolutionDeps
): Promise<{
  photos: GalleryPhotoItem[];
  totalCount: number;
  hasMore: boolean;
  chapters: Chapter[];
  isPreview: boolean;
} | null> {
  const pageSize = GALLERY_PAGE_SIZE;
  const page = normalizeGalleryPage(params.page);
  const from = (page - 1) * pageSize;

  const matchedChapter = params.chapterSlug
    ? params.chapters.find((c) => c.slug === params.chapterSlug)
    : undefined;

  if (params.chapterSlug && !matchedChapter) {
    return {
      photos: [],
      totalCount: 0,
      hasMore: false,
      chapters: params.chapters,
      isPreview: false,
    };
  }

  const sinceIso =
    params.dateRange === "7d"
      ? new Date(Date.now() - 7 * 86400 * 1000).toISOString()
      : params.dateRange === "30d"
      ? new Date(Date.now() - 30 * 86400 * 1000).toISOString()
      : params.dateRange === "90d"
      ? new Date(Date.now() - 90 * 86400 * 1000).toISOString()
      : null;

  const validCategory =
    params.category && params.category in POST_CATEGORY_LABELS
      ? params.category
      : null;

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
    storage_provider?: string | null;
    storage_bucket?: string | null;
    cloudinary_public_id?: string | null;
    cloudinary_delivery_type?: string | null;
    cloudinary_version?: number | null;
    cloudinary_format?: string | null;
    cloudinary_eager_transform?: string | null;
  };

  // Primary path: PostgreSQL-paginated RPC (supports both 0013+/0018 Cloudinary+legacy
  // rows and 0010 pre-0013 legacy rows, with URL signing limited strictly to this page).
  const galleryRpc = await supabase.rpc("get_public_gallery_page", {
    p_chapter_slug: matchedChapter?.slug ?? null,
    p_category: validCategory,
    p_since: sinceIso,
    p_limit: pageSize,
    p_offset: from,
  });

  if (!galleryRpc.error && Array.isArray(galleryRpc.data)) {
    const rows = galleryRpc.data as GalleryRpcRow[];

    if (rows.length === 0) {
      if (page > 1) {
        const countCheck = await supabase.rpc("get_public_gallery_page", {
          p_chapter_slug: matchedChapter?.slug ?? null,
          p_category: validCategory,
          p_since: sinceIso,
          p_limit: 1,
          p_offset: 0,
        });
        const countRows = Array.isArray(countCheck.data)
          ? (countCheck.data as GalleryRpcRow[])
          : [];
        const actualTotal =
          !countCheck.error && countRows.length > 0
            ? Number(countRows[0].total_count) || 0
            : 0;
        return {
          photos: [],
          totalCount: actualTotal,
          hasMore: false,
          chapters: params.chapters,
          isPreview: false,
        };
      }

      if (!isDevPreviewEnabled()) {
        return {
          photos: [],
          totalCount: 0,
          hasMore: false,
          chapters: params.chapters,
          isPreview: false,
        };
      }
      return null;
    }

    const cloudinaryReady = (urlDeps?.isConfigured ?? isCloudinaryConfigured)();
    const buildUrls =
      urlDeps?.buildCloudinaryUrls ?? buildAuthenticatedGalleryUrls;

    const photos: GalleryPhotoItem[] = [];
    for (const row of rows) {
      const isPre0013LegacyRow =
        row.storage_provider === undefined && row.storage_bucket === undefined;
      const isCloudinaryRow =
        row.storage_provider === "cloudinary" ||
        row.storage_bucket === "cloudinary";

      const resolved = resolveMediaDeliveryUrls(
        supabase,
        {
          storage_provider: row.storage_provider ?? null,
          storage_bucket: isPre0013LegacyRow
            ? "community-media-public"
            : row.storage_bucket ?? null,
          storage_path: row.storage_path,
          thumbnail_path: row.thumbnail_path,
          cloudinary_public_id: row.cloudinary_public_id ?? null,
          cloudinary_delivery_type: isCloudinaryRow
            ? row.cloudinary_delivery_type ?? "authenticated"
            : null,
          cloudinary_version: row.cloudinary_version ?? null,
          cloudinary_format: row.cloudinary_format ?? null,
          cloudinary_eager_transform: row.cloudinary_eager_transform ?? null,
        },
        cloudinaryReady,
        buildUrls
      );

      if (!resolved) continue;

      photos.push({
        id: row.image_id,
        postId: row.post_id,
        thumbnailUrl: resolved.thumbnailUrl,
        fullUrl: resolved.fullUrl,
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
      });
    }

    const totalCount = Number(rows[0].total_count) || rows.length;
    return {
      photos,
      totalCount,
      hasMore: from + rows.length < totalCount,
      chapters: params.chapters,
      isPreview: false,
    };
  }

  if (!isMissingFunctionError(galleryRpc.error)) {
    throw new Error(
      `Error fetching gallery photos: ${galleryRpc.error?.message ?? "Unknown RPC error"}`
    );
  }

  // Fallback path only when get_public_gallery_page RPC does not exist (e.g. pre-0010 DB):
  // scan approved posts in paged batches with no hard post cap, and sign URLs ONLY for
  // images landing on the requested page.
  const buildPostsGalleryQuery = (
    imgColumns: string,
    batchStart: number,
    batchEnd: number
  ) => {
    let q = supabase
      .from("posts")
      .select(
        `id, chapter_id, status, content, activity_category, published_at, created_at, author_id, chapter:chapters(id, slug, name, district), images:post_images!inner(${imgColumns})`
      )
      .eq("status", "approved")
      .order("published_at", { ascending: false })
      .range(batchStart, batchEnd);

    if (matchedChapter) {
      q = q.eq("chapter_id", matchedChapter.id);
    }
    if (validCategory) {
      q = q.eq("activity_category", validCategory as PostCategory);
    }
    if (sinceIso) {
      q = q.gte("published_at", sinceIso);
    }
    return q;
  };

  const activeChapterIds =
    params.chapters.length > 0
      ? new Set(params.chapters.map((c) => c.id))
      : null;

  let useLegacyImgColumns = false;
  let batchStart = 0;
  let totalCount = 0;
  const pageCandidates: Array<{ post: Post; image: PostImage }> = [];

  while (true) {
    const batchEnd = batchStart + GALLERY_FALLBACK_BATCH_SIZE - 1;
    let res = await buildPostsGalleryQuery(
      useLegacyImgColumns ? POST_IMAGE_COLUMNS_LEGACY : POST_IMAGE_COLUMNS,
      batchStart,
      batchEnd
    );

    if (res.error && !useLegacyImgColumns && isMissingColumnError(res.error)) {
      useLegacyImgColumns = true;
      res = await buildPostsGalleryQuery(
        POST_IMAGE_COLUMNS_LEGACY,
        batchStart,
        batchEnd
      );
    }

    if (res.error) {
      throw new Error(`Error fetching gallery photos: ${res.error.message}`);
    }

    const batchPosts = (res.data ?? []) as unknown as Post[];
    if (batchPosts.length === 0) break;

    for (const post of batchPosts) {
      if (post.status !== "approved") continue;
      const postChapterId = post.chapter?.id ?? post.chapter_id;
      if (
        activeChapterIds &&
        (!postChapterId || !activeChapterIds.has(postChapterId))
      ) {
        continue;
      }
      const sortedImages = (post.images ?? [])
        .slice()
        .sort((a, b) => a.display_order - b.display_order);

      for (const img of sortedImages) {
        if (!isRenderableGalleryCandidate(img, false)) continue;
        if (totalCount >= from && pageCandidates.length < pageSize) {
          pageCandidates.push({ post, image: img });
        }
        totalCount += 1;
      }
    }

    if (batchPosts.length < GALLERY_FALLBACK_BATCH_SIZE) break;
    batchStart += GALLERY_FALLBACK_BATCH_SIZE;
  }

  if (totalCount === 0 && page === 1 && isDevPreviewEnabled()) {
    return null;
  }

  const uniquePagePosts: Post[] = [];
  const seenPostIds = new Set<string>();
  const pageImageIds = new Set<string>();
  for (const candidate of pageCandidates) {
    pageImageIds.add(candidate.image.id);
    if (!seenPostIds.has(candidate.post.id)) {
      seenPostIds.add(candidate.post.id);
      uniquePagePosts.push({
        ...candidate.post,
        images: pageCandidates
          .filter((c) => c.post.id === candidate.post.id)
          .map((c) => c.image),
      });
    }
  }

  const hydratedPagePosts = await hydratePublicPosts(
    supabase,
    uniquePagePosts,
    urlDeps
  );
  const photos: GalleryPhotoItem[] = [];
  for (const p of hydratedPagePosts) {
    for (const img of p.images ?? []) {
      if (!pageImageIds.has(img.id)) continue;
      if (img.resolved_thumbnail_url && img.resolved_url) {
        photos.push({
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

  return {
    photos,
    totalCount,
    hasMore: from + pageCandidates.length < totalCount,
    chapters: params.chapters,
    isPreview: false,
  };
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
    const supabase = createPublicClient();
    if (supabase) {
      const { chapters } = await getAllActiveChaptersCached();
      const liveResult = await fetchPublicGalleryPhotosWithClient(supabase, {
        chapterSlug,
        category,
        dateRange,
        page,
        chapters,
      });
      if (liveResult) {
        return liveResult;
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
    normalizeGalleryPage(filters?.page)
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
      (async () => {
        const res = await supabase
          .from("chapters")
          .select(MASJID_PUBLIC_COLUMNS)
          .eq("status", "active")
          .order("created_at", { ascending: false })
          .limit(3);
        if (res.error && /column .* does not exist/i.test(res.error.message)) {
          return supabase
            .from("chapters")
            .select(CHAPTER_COLUMNS)
            .eq("status", "active")
            .order("created_at", { ascending: false })
            .limit(3);
        }
        return res;
      })(),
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
      (async () => {
        const buildPostsQ = (cols: string) =>
          supabase
            .from("posts")
            .select(
              `id, author_id, chapter_id, content, activity_category, status, contains_minor_imagery, parental_consent_attested, moderation_reason, moderated_by, moderated_at, published_at, created_at, updated_at, chapter:chapters(id, slug, name, district), images:post_images(${cols})`
            )
            .eq("status", "approved")
            .order("published_at", { ascending: false })
            .limit(3);

        const res = await buildPostsQ(POST_IMAGE_COLUMNS);
        if (isMissingColumnError(res.error)) {
          return buildPostsQ(POST_IMAGE_COLUMNS_LEGACY);
        }
        return res;
      })(),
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
      const [hydratedPosts, chaptersWithCounts] = await Promise.all([
        hydratePublicPosts(supabase, (postsRes.data ?? []) as unknown as Post[]),
        attachMasjidMemberCounts(supabase, (chaptersRes.data ?? []) as Chapter[]),
      ]);

      return {
        chapters: chaptersWithCounts,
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

interface MediaCandidate {
  storage_provider?: string | null;
  storage_bucket?: string | null;
  storage_path?: string | null;
  thumbnail_path?: string | null;
  cloudinary_public_id?: string | null;
  cloudinary_delivery_type?: string | null;
  cloudinary_version?: number | null;
  cloudinary_format?: string | null;
  cloudinary_eager_transform?: string | null;
}

function resolveMediaDeliveryUrls(
  supabase: SupabaseClient,
  media: MediaCandidate,
  cloudinaryReady: boolean,
  buildUrls: typeof buildAuthenticatedGalleryUrls
): { fullUrl: string; thumbnailUrl: string } | null {
  const isCloudinaryRow =
    media.storage_provider === "cloudinary" ||
    media.storage_bucket === "cloudinary";

  if (isCloudinaryRow) {
    const publicId =
      typeof media.cloudinary_public_id === "string"
        ? media.cloudinary_public_id.trim()
        : "";
    const versionNum = Number(media.cloudinary_version);

    if (
      !cloudinaryReady ||
      media.storage_bucket !== "cloudinary" ||
      media.cloudinary_delivery_type !== "authenticated" ||
      !publicId ||
      publicId.includes("..") ||
      publicId.includes("//") ||
      media.cloudinary_version === null ||
      media.cloudinary_version === undefined ||
      !Number.isFinite(versionNum) ||
      versionNum <= 0
    ) {
      return null;
    }

    try {
      const urls = buildUrls({
        publicId,
        version: versionNum,
        format: media.cloudinary_format,
        eagerTransform: media.cloudinary_eager_transform,
      });

      if (
        !urls.fullUrl.includes("/authenticated/") ||
        !urls.fullUrl.includes("/s--") ||
        !urls.thumbnailUrl.includes("/authenticated/") ||
        !urls.thumbnailUrl.includes("/s--")
      ) {
        return null;
      }

      return {
        fullUrl: urls.fullUrl,
        thumbnailUrl: urls.thumbnailUrl,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "URL signing failed";
      console.error(
        "Failed signing authenticated Cloudinary URL:",
        redactCloudinarySecrets(errMsg)
      );
      return null;
    }
  }

  // Legacy public Supabase Storage compatibility
  if (
    media.storage_bucket === "community-media-public" &&
    media.storage_path &&
    media.thumbnail_path &&
    !media.storage_path.includes("..") &&
    !media.thumbnail_path.includes("..")
  ) {
    const { data: fullUrl } = supabase.storage
      .from("community-media-public")
      .getPublicUrl(media.storage_path);
    const { data: thumbUrl } = supabase.storage
      .from("community-media-public")
      .getPublicUrl(media.thumbnail_path);
    return {
      fullUrl: fullUrl.publicUrl,
      thumbnailUrl: thumbUrl.publicUrl,
    };
  }

  return null;
}

function resolveApprovedPostImage(
  supabase: SupabaseClient,
  postStatus: Post["status"],
  img: PostImage,
  cloudinaryReady: boolean,
  buildUrls: typeof buildAuthenticatedGalleryUrls
): PostImage {
  const sanitizedBase: PostImage = {
    ...img,
    resolved_url: undefined,
    resolved_thumbnail_url: undefined,
  };

  // Security boundary: public delivery URLs must NEVER be generated for
  // pending, rejected, or removed posts.
  if (postStatus !== "approved") {
    return sanitizedBase;
  }

  const resolved = resolveMediaDeliveryUrls(
    supabase,
    img,
    cloudinaryReady,
    buildUrls
  );
  if (!resolved) {
    return sanitizedBase;
  }

  return {
    ...sanitizedBase,
    resolved_url: resolved.fullUrl,
    resolved_thumbnail_url: resolved.thumbnailUrl,
  };
}

export async function hydratePublicPosts(
  supabase: SupabaseClient,
  posts: Post[],
  urlDeps?: PublicMediaResolutionDeps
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

  const cloudinaryReady = (urlDeps?.isConfigured ?? isCloudinaryConfigured)();
  const buildUrls = urlDeps?.buildCloudinaryUrls ?? buildAuthenticatedGalleryUrls;

  return posts.map((post) => {
    const resolvedImages: PostImage[] = (post.images ?? [])
      .slice()
      .sort((a, b) => a.display_order - b.display_order)
      .map((img) =>
        resolveApprovedPostImage(
          supabase,
          post.status,
          img,
          cloudinaryReady,
          buildUrls
        )
      );

    return {
      ...post,
      author: authorMap.get(post.author_id) ?? null,
      images: resolvedImages,
    };
  });
}
