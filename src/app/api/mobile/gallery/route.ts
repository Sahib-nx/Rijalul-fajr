import { NextResponse } from "next/server";
import { resolveRequestSession } from "@/lib/auth/request-auth";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import {
  fetchPublicGalleryPhotosWithClient,
  getCachedAllActiveChapters,
} from "@/lib/data/public";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const startedAt = performance.now();
  try {
    const auth = await resolveRequestSession(request);
    if (auth.status === "invalid_bearer") {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const chapterSlug = searchParams.get("chapterSlug")?.trim() ?? "";
    const category = searchParams.get("category")?.trim() ?? "";
    const dateRange = searchParams.get("dateRange")?.trim() ?? "";
    const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);

    const supabase =
      auth.status === "authenticated"
        ? auth.context.supabase
        : createSupabasePublicClient();

    if (!supabase) {
      return NextResponse.json(
        { error: "Backend is not configured." },
        { status: 503 }
      );
    }

    let chapters = [] as Awaited<ReturnType<typeof getCachedAllActiveChapters>>["chapters"];
    let galleryResult: Awaited<ReturnType<typeof fetchPublicGalleryPhotosWithClient>>;

    if (chapterSlug) {
      ({ chapters } = await getCachedAllActiveChapters());
      galleryResult = await fetchPublicGalleryPhotosWithClient(supabase, {
        chapterSlug,
        category,
        dateRange,
        page,
        chapters,
      });
    } else {
      const [chapRes, galRes] = await Promise.all([
        page === 1
          ? getCachedAllActiveChapters()
          : Promise.resolve({ chapters: [] as typeof chapters, hasError: false }),
        fetchPublicGalleryPhotosWithClient(supabase, {
          chapterSlug: "",
          category,
          dateRange,
          page,
          chapters: [],
        }),
      ]);
      chapters = chapRes.chapters;
      galleryResult = galRes;
    }

    const durMs = Math.round(performance.now() - startedAt);
    return NextResponse.json(
      galleryResult
        ? {
            ...galleryResult,
            chapters: page === 1 ? chapters : [],
          }
        : {
            photos: [],
            totalCount: 0,
            hasMore: false,
            chapters: page === 1 ? chapters : [],
          },
      {
        headers: {
          "Cache-Control": "no-store",
          "Server-Timing": `total;dur=${durMs}`,
        },
      }
    );
  } catch (err) {
    console.error("Failed loading mobile gallery:", err);
    return NextResponse.json(
      { error: "Unable to load community gallery." },
      { status: 500 }
    );
  }
}
