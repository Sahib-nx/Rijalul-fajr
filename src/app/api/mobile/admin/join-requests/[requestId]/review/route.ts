import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { reviewJoinRequestAdminService } from "@/lib/admin/admin-mutations";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  routeContext: { params: Promise<{ requestId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { requestId } = await routeContext.params;
    if (!requestId || !UUID_PATTERN.test(requestId)) {
      return NextResponse.json(
        { error: "Invalid request identifier." },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      decision?: unknown;
      reviewNote?: unknown;
    } | null;

    const decision = body?.decision;
    if (decision !== "approved" && decision !== "rejected") {
      return NextResponse.json(
        { error: "Invalid review decision." },
        { status: 400 }
      );
    }

    const res = await reviewJoinRequestAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      {
        requestId,
        decision,
        reviewNote:
          typeof body?.reviewNote === "string" ? body.reviewNote : undefined,
      }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    revalidatePath("/admin/masjids");
    revalidatePath("/admin/chapters");
    revalidatePath("/admin");
    revalidatePath("/settings");
    revalidatePath("/notifications");
    revalidatePath("/community");
    revalidatePath("/masjids");
    revalidatePath("/chapters");

    return NextResponse.json(
      { ok: true, autoEnrolled: Boolean(res.autoEnrolled) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed reviewing join request from mobile:", err);
    return NextResponse.json(
      { error: "Unable to review join request." },
      { status: 500 }
    );
  }
}
