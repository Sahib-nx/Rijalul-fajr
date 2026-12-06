import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { sendEventReminderAdminService } from "@/lib/admin/curated-admin-services";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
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
      audience?: unknown;
      customNote?: unknown;
    } | null;

    const res = await sendEventReminderAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      {
        eventId,
        audience: body?.audience ?? "all_members",
        customNote: typeof body?.customNote === "string" ? body.customNote : "",
      }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/events");
      revalidatePath("/notifications");
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json(
      { ok: true, sentCount: res.data?.sentCount ?? 1 },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed sending event reminder:", err);
    return NextResponse.json(
      { error: "Unable to send event reminder right now." },
      { status: 500 }
    );
  }
}
