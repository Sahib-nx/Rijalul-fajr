import { NextResponse } from "next/server";
import {
  requireActiveMemberFromRequest,
  resolveRequestSession,
} from "@/lib/auth/request-auth";
import { createCommentService } from "@/lib/community/member-services";
import { fetchPostCommentsWithClient } from "@/lib/data/community";
import { createSupabasePublicClient } from "@/lib/supabase/public";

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
      return NextResponse.json({ comments: [] });
    }

    const comments = await fetchPostCommentsWithClient(supabase, postId);
    return NextResponse.json(
      { comments },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed loading post comments:", err);
    return NextResponse.json(
      { error: "Unable to load comments right now." },
      { status: 500 }
    );
  }
}

export async function POST(
  request: Request,
  routeContext: { params: Promise<{ postId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { postId } = await routeContext.params;
    const body = (await request.json().catch(() => null)) as {
      content?: unknown;
    } | null;

    const content = typeof body?.content === "string" ? body.content : "";

    const result = await createCommentService(
      {
        postId,
        content,
        authorId: auth.context.userId,
        authorDisplayName: auth.context.profile.display_name,
      },
      { userSupabase: auth.context.supabase }
    );

    if (result.error || !result.comment) {
      return NextResponse.json(
        { error: result.error ?? "Unable to post comment right now." },
        { status: result.statusCode ?? 400 }
      );
    }

    return NextResponse.json({ ok: true, comment: result.comment }, { status: 201 });
  } catch (err) {
    console.error("Failed creating comment:", err);
    return NextResponse.json(
      { error: "Unable to post comment right now." },
      { status: 500 }
    );
  }
}
