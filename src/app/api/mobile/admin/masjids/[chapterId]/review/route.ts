import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import {
  reviewMasjidRegistrationAdminService,
  toggleChapterStatusAdminService,
} from "@/lib/admin/admin-mutations";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  routeContext: { params: Promise<{ chapterId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { chapterId } = await routeContext.params;
    if (!chapterId || !UUID_PATTERN.test(chapterId)) {
      return NextResponse.json(
        { error: "Invalid Masjid identifier." },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      action?: unknown;
      decision?: unknown;
      reviewNote?: unknown;
      assignSubmitterAsCoordinator?: unknown;
      status?: unknown;
    } | null;

    const actor = {
      userId: auth.context.userId,
      role: auth.context.profile.role,
      status: auth.context.profile.status,
      supabase: auth.context.supabase,
    };

    if (body?.action === "toggle_status") {
      const targetStatus = body.status;
      if (targetStatus !== "active" && targetStatus !== "suspended") {
        return NextResponse.json(
          { error: "Invalid target Masjid status." },
          { status: 400 }
        );
      }

      const res = await toggleChapterStatusAdminService(actor, {
        chapterId,
        status: targetStatus,
      });
      if (res.error) {
        return NextResponse.json(
          { error: res.error },
          { status: res.statusCode ?? 400 }
        );
      }
    } else {
      const decision = body?.decision;
      if (decision !== "approved" && decision !== "rejected") {
        return NextResponse.json(
          { error: "Invalid Masjid review decision." },
          { status: 400 }
        );
      }

      const res = await reviewMasjidRegistrationAdminService(actor, {
        chapterId,
        decision,
        reviewNote:
          typeof body?.reviewNote === "string" ? body.reviewNote : undefined,
        assignSubmitterAsCoordinator: Boolean(
          body?.assignSubmitterAsCoordinator
        ),
      });
      if (res.error) {
        return NextResponse.json(
          { error: res.error },
          { status: res.statusCode ?? 400 }
        );
      }
    }

    try {
      revalidatePath("/admin/masjids");
      revalidatePath("/admin/chapters");
      revalidatePath("/admin");
      revalidatePath("/masjids");
      revalidatePath("/chapters");
      revalidatePath("/");
      revalidateTag("chapters", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch (revalErr) {
      console.warn("Non-fatal revalidation warning after Masjid review:", revalErr);
    }

    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed updating Masjid status/review:", err);
    return NextResponse.json(
      { error: "Unable to process Masjid update." },
      { status: 500 }
    );
  }
}
