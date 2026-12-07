import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { moderatePostAdminService } from "@/lib/admin/admin-mutations";

export const maxDuration = 60;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  routeContext: { params: Promise<{ postId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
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

    const body = (await request.json().catch(() => null)) as {
      decision?: unknown;
      reason?: unknown;
    } | null;

    const decision = body?.decision;
    if (
      decision !== "approved" &&
      decision !== "rejected" &&
      decision !== "removed"
    ) {
      return NextResponse.json(
        { error: "Invalid moderation decision." },
        { status: 400 }
      );
    }

    const reason =
      typeof body?.reason === "string" ? body.reason.trim() : undefined;

    const res = await moderatePostAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      { postId, decision, reason }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/posts");
      revalidatePath("/admin");
      revalidatePath("/community");
      revalidatePath("/gallery");
      revalidatePath("/");
      revalidateTag("gallery", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch (revalErr) {
      console.warn("Non-fatal revalidation warning after post moderation:", revalErr);
    }

    return NextResponse.json(
      { ok: true, warning: res.data?.warning ?? null },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed moderating post from mobile:", err);
    return NextResponse.json(
      { error: "Unable to moderate post right now." },
      { status: 500 }
    );
  }
}
