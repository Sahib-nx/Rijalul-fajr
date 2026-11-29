import "server-only";
import { unstable_cache } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasSupabasePublicEnv } from "@/lib/supabase/env";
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

export async function getActiveChapters(filters?: {
  district?: string;
  query?: string;
  page?: number;
  pageSize?: number;
}): Promise<{
  chapters: Chapter[];
  totalCount: number;
  hasMore: boolean;
  isPreview: boolean;
}> {
  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = filters?.pageSize ?? 12;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const supabase = await createSupabaseServerClient();

  if (supabase) {
    let q = supabase
      .from("chapters")
      .select("*", { count: "exact" })
      .eq("status", "active")
      .order("district", { ascending: true })
      .order("name", { ascending: true })
      .range(from, to);

    if (filters?.district) {
      q = q.eq("district", filters.district);
    }

    if (filters?.query) {
      const clean = filters.query.trim().replace(/[%_]/g, "");
      if (clean) {
        q = q.or(
          `name.ilike.%${clean}%,area.ilike.%${clean}%,district.ilike.%${clean}%`
        );
      }
    }

    const { data, count, error } = await q;
    if (!error) {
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
  }

  if (isDevPreviewEnabled()) {
    const filtered = DEV_PREVIEW_CHAPTERS.filter((c) => {
      if (filters?.district && c.district !== filters.district) return false;
      if (filters?.query) {
        const needle = filters.query.toLowerCase();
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
}

export async function getChapterBySlug(slug: string): Promise<{
  chapter: Chapter;
  coordinator: PublicProfile | null;
  approvedPosts: Post[];
  events: EventItem[];
  isPreview: boolean;
} | null> {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    const { data: chapter } = await supabase
      .from("chapters")
      .select("*")
      .eq("slug", slug)
      .eq("status", "active")
      .single();

    if (chapter) {
      let coordinator: PublicProfile | null = null;
      if (chapter.coordinator_id) {
        const { data: coord } = await supabase
          .from("public_profiles")
          .select("*")
          .eq("id", chapter.coordinator_id)
          .single();
        coordinator = (coord as PublicProfile | null) ?? null;
      }

      const [{ data: postsData }, { data: eventsData }] = await Promise.all([
        supabase
          .from("posts")
          .select("*, images:post_images(*)")
          .eq("chapter_id", chapter.id)
          .eq("status", "approved")
          .order("published_at", { ascending: false })
          .limit(6),
        supabase
          .from("events")
          .select("*")
          .eq("chapter_id", chapter.id)
          .eq("status", "published")
          .gte("starts_at", new Date().toISOString())
          .order("starts_at", { ascending: true })
          .limit(6),
      ]);

      const posts = await hydratePublicPosts(
        supabase,
        (postsData ?? []) as Post[]
      );

      return {
        chapter: chapter as Chapter,
        coordinator,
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
}

export async function getPublicEvents(filters?: {
  query?: string;
  chapterSlug?: string;
  page?: number;
}): Promise<{
  upcoming: EventItem[];
  past: EventItem[];
  chapters: Chapter[];
  hasMorePast: boolean;
  isPreview: boolean;
}> {
  const supabase = await createSupabaseServerClient();
  const page = Math.max(1, filters?.page ?? 1);
  const pastPageSize = 9;
  const pastFrom = (page - 1) * pastPageSize;
  const pastTo = pastFrom + pastPageSize;

  if (supabase) {
    const nowIso = new Date().toISOString();
    const { data: chapRows } = await supabase
      .from("chapters")
      .select("*")
      .eq("status", "active")
      .order("name", { ascending: true });
    const chapters = (chapRows ?? []) as Chapter[];

    const matchedChapter = filters?.chapterSlug
      ? chapters.find((c) => c.slug === filters.chapterSlug)
      : undefined;

    let upQ = supabase
      .from("events")
      .select("*, chapter:chapters(id, slug, name, district)")
      .eq("status", "published")
      .gte("starts_at", nowIso)
      .order("starts_at", { ascending: true })
      .limit(24);

    let pastQ = supabase
      .from("events")
      .select("*, chapter:chapters(id, slug, name, district)")
      .eq("status", "published")
      .lt("starts_at", nowIso)
      .order("starts_at", { ascending: false })
      .range(pastFrom, pastTo);

    if (matchedChapter) {
      upQ = upQ.eq("chapter_id", matchedChapter.id);
      pastQ = pastQ.eq("chapter_id", matchedChapter.id);
    }

    if (filters?.query) {
      const clean = filters.query.trim().replace(/[%_]/g, "");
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

    if (!upErr && !pastErr) {
      const pastRows = (past ?? []) as EventItem[];
      if (
        (upcoming?.length ?? 0) > 0 ||
        pastRows.length > 0 ||
        !isDevPreviewEnabled()
      ) {
        return {
          upcoming: (upcoming ?? []) as EventItem[],
          past: pastRows.slice(0, pastPageSize),
          chapters,
          hasMorePast: pastRows.length > pastPageSize,
          isPreview: false,
        };
      }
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
}

export async function getEventBySlug(
  slug: string
): Promise<(EventItem & { isPast: boolean; isPreview: boolean }) | null> {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    const { data } = await supabase
      .from("events")
      .select("*, chapter:chapters(id, slug, name, district)")
      .eq("slug", slug)
      .eq("status", "published")
      .single();

    if (data) {
      const item = data as EventItem;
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
}

export async function getPublishedResources(filters?: {
  resourceType?: string;
  query?: string;
  page?: number;
}): Promise<{
  resources: ResourceItem[];
  totalCount: number;
  hasMore: boolean;
  isPreview: boolean;
}> {
  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = 9;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const supabase = await createSupabaseServerClient();
  if (supabase) {
    let q = supabase
      .from("resources")
      .select("*", { count: "exact" })
      .eq("is_published", true)
      .order("published_at", { ascending: false })
      .range(from, to);

    if (
      filters?.resourceType &&
      VALID_RESOURCE_TYPES.includes(filters.resourceType as ResourceType)
    ) {
      q = q.eq("resource_type", filters.resourceType);
    }

    if (filters?.query) {
      const clean = filters.query.trim().replace(/[%_]/g, "");
      if (clean) {
        q = q.or(
          `title.ilike.%${clean}%,summary.ilike.%${clean}%,source_attribution.ilike.%${clean}%`
        );
      }
    }

    const { data, count, error } = await q;
    if (!error) {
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
  }

  if (isDevPreviewEnabled()) {
    const filtered = DEV_PREVIEW_RESOURCES.filter((r) => {
      if (filters?.resourceType && r.resource_type !== filters.resourceType)
        return false;
      if (filters?.query) {
        const needle = filters.query.toLowerCase();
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
}

export async function getPublicGalleryPhotos(filters?: {
  chapterSlug?: string;
  category?: string;
  dateRange?: string;
  page?: number;
}): Promise<{
  photos: GalleryPhotoItem[];
  totalCount: number;
  hasMore: boolean;
  chapters: Chapter[];
  isPreview: boolean;
}> {
  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = 12;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const supabase = await createSupabaseServerClient();
  if (supabase) {
    const { data: chapRows } = await supabase
      .from("chapters")
      .select("*")
      .eq("status", "active")
      .order("name", { ascending: true });
    const chapters = (chapRows ?? []) as Chapter[];

    const matchedChapter = filters?.chapterSlug
      ? chapters.find((c) => c.slug === filters.chapterSlug)
      : undefined;

    let postQ = supabase
      .from("posts")
      .select(
        "id, content, activity_category, published_at, author_id, chapter:chapters(id, slug, name, district), images:post_images(*)"
      )
      .eq("status", "approved")
      .order("published_at", { ascending: false })
      .limit(80);

    if (matchedChapter) {
      postQ = postQ.eq("chapter_id", matchedChapter.id);
    }

    if (filters?.category && filters.category in POST_CATEGORY_LABELS) {
      postQ = postQ.eq("activity_category", filters.category as PostCategory);
    }

    if (filters?.dateRange === "7d") {
      postQ = postQ.gte(
        "published_at",
        new Date(Date.now() - 7 * 86400 * 1000).toISOString()
      );
    } else if (filters?.dateRange === "30d") {
      postQ = postQ.gte(
        "published_at",
        new Date(Date.now() - 30 * 86400 * 1000).toISOString()
      );
    } else if (filters?.dateRange === "90d") {
      postQ = postQ.gte(
        "published_at",
        new Date(Date.now() - 90 * 86400 * 1000).toISOString()
      );
    }

    const { data: postRows, error } = await postQ;
    if (!error) {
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
  }

  if (isDevPreviewEnabled()) {
    const previewPhotos: GalleryPhotoItem[] = [];
    for (const p of DEV_PREVIEW_POSTS) {
      if (filters?.chapterSlug && p.chapter?.slug !== filters.chapterSlug)
        continue;
      if (filters?.category && p.activity_category !== filters.category)
        continue;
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
}

async function fetchHomepageHighlightsUncached(): Promise<{
  chapters: Chapter[];
  events: EventItem[];
  resources: ResourceItem[];
  posts: Post[];
  isPreview: boolean;
}> {
  if (hasSupabasePublicEnv()) {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );
    const nowIso = new Date().toISOString();

    const [chaptersRes, eventsRes, resourcesRes, postsRes] = await Promise.all([
      supabase
        .from("chapters")
        .select("*")
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(4),
      supabase
        .from("events")
        .select("*, chapter:chapters(id, slug, name, district)")
        .eq("status", "published")
        .gte("starts_at", nowIso)
        .order("starts_at", { ascending: true })
        .limit(3),
      supabase
        .from("resources")
        .select("*")
        .eq("is_published", true)
        .order("published_at", { ascending: false })
        .limit(3),
      supabase
        .from("posts")
        .select(
          "*, chapter:chapters(id, slug, name, district), images:post_images(*)"
        )
        .eq("status", "approved")
        .order("published_at", { ascending: false })
        .limit(3),
    ]);

    const hasAnyLive =
      (chaptersRes.data?.length ?? 0) > 0 ||
      (eventsRes.data?.length ?? 0) > 0 ||
      (resourcesRes.data?.length ?? 0) > 0 ||
      (postsRes.data?.length ?? 0) > 0;

    if (hasAnyLive) {
      const authorIds = [
        ...new Set(((postsRes.data ?? []) as Post[]).map((p) => p.author_id)),
      ];
      const authorMap = new Map<string, PublicProfile>();
      if (authorIds.length > 0) {
        const { data: authorProfiles } = await supabase
          .from("public_profiles")
          .select("*")
          .in("id", authorIds);
        for (const profile of (authorProfiles ?? []) as PublicProfile[]) {
          authorMap.set(profile.id, profile);
        }
      }

      const hydratedPosts = ((postsRes.data ?? []) as Post[]).map((post) => {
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

      return {
        chapters: (chaptersRes.data ?? []) as Chapter[],
        events: (eventsRes.data ?? []) as EventItem[],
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
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  posts: Post[]
): Promise<Post[]> {
  if (posts.length === 0) return [];

  const authorIds = [...new Set(posts.map((p) => p.author_id))];
  const { data: authorProfiles } = await supabase
    .from("public_profiles")
    .select("*")
    .in("id", authorIds);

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
