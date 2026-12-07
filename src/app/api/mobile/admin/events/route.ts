import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminEventsAndRegistrations } from "@/lib/data/admin";
import { upsertEventAdminService } from "@/lib/admin/curated-admin-services";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const data = await getAdminEventsAndRegistrations(
      auth.context.userId,
      auth.context.profile.role,
      auth.context.supabase
    );

    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed loading mobile admin events:", err);
    return NextResponse.json(
      { error: "Unable to load events management data." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const body = await request.json().catch(() => null);
    if (!body) {
      return NextResponse.json(
        { error: "Invalid JSON request payload." },
        { status: 400 }
      );
    }

    const res = await upsertEventAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      body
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

    return NextResponse.json(
      {
        ok: true,
        eventId: res.data?.eventId,
        warning: res.data?.warning ?? null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed saving event from mobile:", err);
    return NextResponse.json(
      { error: "Unable to save event right now." },
      { status: 500 }
    );
  }
}
