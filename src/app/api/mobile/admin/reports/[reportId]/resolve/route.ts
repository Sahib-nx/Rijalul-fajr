import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { resolveReportAdminService } from "@/lib/admin/admin-mutations";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  routeContext: { params: Promise<{ reportId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { reportId } = await routeContext.params;
    if (!reportId || !UUID_PATTERN.test(reportId)) {
      return NextResponse.json(
        { error: "Invalid report identifier." },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      status?: unknown;
      resolutionNote?: unknown;
      removeTargetContent?: unknown;
    } | null;

    const status = body?.status;
    if (
      status !== "under_review" &&
      status !== "resolved" &&
      status !== "dismissed"
    ) {
      return NextResponse.json(
        { error: "Invalid report status." },
        { status: 400 }
      );
    }

    const res = await resolveReportAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      {
        reportId,
        status,
        resolutionNote:
          typeof body?.resolutionNote === "string"
            ? body.resolutionNote.trim()
            : "",
        removeTargetContent: Boolean(body?.removeTargetContent),
      }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/reports");
      revalidatePath("/admin");
      revalidatePath("/community");
      revalidatePath("/gallery");
      revalidatePath("/notifications");
      revalidateTag("gallery", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch (revalErr) {
      console.warn("Non-fatal revalidation warning after report resolve:", revalErr);
    }

    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed resolving report from mobile:", err);
    return NextResponse.json(
      { error: "Unable to update report." },
      { status: 500 }
    );
  }
}
