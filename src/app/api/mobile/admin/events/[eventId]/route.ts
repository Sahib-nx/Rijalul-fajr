import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import {
  deleteEventAdminService,
  toggleEventStatusAdminService,
} from "@/lib/admin/curated-admin-services";

export const maxDuration = 60;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ eventId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const { eventId } = await routeContext.params;
    if (!eventId || !UUID_PATTERN.test(eventId)) {
      return NextResponse.json({ error: "Invalid event ID." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as {
      status?: unknown;
    } | null;
    const status = body?.status;
    if (status !== "draft" && status !== "published" && status !== "cancelled") {
      return NextResponse.json({ error: "Invalid status." }, { status: 400 });
    }

    const res = await toggleEventStatusAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      { eventId, status }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/events");
      revalidatePath("/events");
      revalidatePath("/notifications");
      revalidatePath("/");
      revalidateTag("events", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed updating event status:", err);
    return NextResponse.json(
      { error: "Unable to update event status." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  routeContext: { params: Promise<{ eventId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const { eventId } = await routeContext.params;
    if (!eventId || !UUID_PATTERN.test(eventId)) {
      return NextResponse.json({ error: "Invalid event ID." }, { status: 400 });
    }

    const res = await deleteEventAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      eventId
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/events");
      revalidatePath("/events");
      revalidatePath("/");
      revalidateTag("events", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json(
      { ok: true, warning: res.data?.warning ?? null },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed deleting event:", err);
    return NextResponse.json(
      { error: "Unable to delete event right now." },
      { status: 500 }
    );
  }
}
