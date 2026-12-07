import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { deleteMemberPostWithMedia } from "@/lib/media/post-moderation-service";

export const maxDuration = 60;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  request: Request,
  routeContext: { params: Promise<{ postId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { postId } = await routeContext.params;
    if (!postId || !UUID_PATTERN.test(postId)) {
      return NextResponse.json(
        { error: "Invalid post identifier." },
        { status: 400 }
      );
    }

    const res = await deleteMemberPostWithMedia(
      {
        postId,
        actorUserId: auth.context.userId,
        actorRole: auth.context.profile.role,
        actorStatus: auth.context.profile.status,
      },
      { userSupabase: auth.context.supabase }
    );

    if (res.error) {
      const lower = res.error.toLowerCase();
      const status = lower.includes("not found")
        ? 404
        : lower.includes("authorized")
        ? 403
        : 400;
      return NextResponse.json({ error: res.error }, { status });
    }

    return NextResponse.json(
      {
        ok: true,
        deletedImmediatelyCount: res.deletedImmediatelyCount ?? 0,
        queuedCleanupCount: res.queuedCleanupCount ?? 0,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed deleting post:", err);
    return NextResponse.json(
      { error: "Unable to delete post right now." },
      { status: 500 }
    );
  }
}
