import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { deleteEventRegistrationAdminService } from "@/lib/admin/curated-admin-services";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  request: Request,
  routeContext: { params: Promise<{ registrationId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const { registrationId } = await routeContext.params;
    if (!registrationId || !UUID_PATTERN.test(registrationId)) {
      return NextResponse.json(
        { error: "Invalid registration ID." },
        { status: 400 }
      );
    }

    const res = await deleteEventRegistrationAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      registrationId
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

    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed removing registration:", err);
    return NextResponse.json(
      { error: "Unable to remove event registration." },
      { status: 500 }
    );
  }
}
