import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminCommentsAndHistory } from "@/lib/data/admin";
import { moderateCommentAdminService } from "@/lib/admin/curated-admin-services";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const data = await getAdminCommentsAndHistory("both", auth.context.supabase);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed loading mobile moderation logs:", err);
    return NextResponse.json(
      { error: "Unable to load comment moderation & audit history." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const body = (await request.json().catch(() => null)) as {
      commentId?: unknown;
      status?: unknown;
      reason?: unknown;
    } | null;

    const commentId = typeof body?.commentId === "string" ? body.commentId : "";
    if (!UUID_PATTERN.test(commentId)) {
      return NextResponse.json({ error: "Invalid comment ID." }, { status: 400 });
    }

    const status = body?.status;
    if (status !== "approved" && status !== "removed") {
      return NextResponse.json(
        { error: "Invalid comment moderation decision." },
        { status: 400 }
      );
    }

    const res = await moderateCommentAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      {
        commentId,
        status,
        reason: typeof body?.reason === "string" ? body.reason : undefined,
      }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/posts");
      revalidatePath("/community");
      revalidatePath("/notifications");
    } catch {
      // ignore
    }

    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed moderating comment:", err);
    return NextResponse.json(
      { error: "Unable to moderate comment right now." },
      { status: 500 }
    );
  }
}
