import { NextResponse } from "next/server";
import { resolveRequestSession } from "@/lib/auth/request-auth";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import { getPostByIdWithClient } from "@/lib/data/community";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: Request,
  routeContext: { params: Promise<{ postId: string }> }
) {
  try {
    const auth = await resolveRequestSession(request);
    if (auth.status === "invalid_bearer") {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const { postId } = await routeContext.params;
    if (!postId || !UUID_PATTERN.test(postId)) {
      return NextResponse.json(
        { error: "Invalid post identifier." },
        { status: 400 }
      );
    }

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

    const viewerId = auth.status === "authenticated" ? auth.context.userId : null;
    const result = await getPostByIdWithClient(supabase, postId, viewerId);

    if (!result) {
      return NextResponse.json({ error: "Post not found." }, { status: 404 });
    }

    return NextResponse.json(
      {
        post: result.post,
        comments: result.comments,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed loading mobile post:", err);
    return NextResponse.json(
      { error: "Unable to load post details." },
      { status: 500 }
    );
  }
}
