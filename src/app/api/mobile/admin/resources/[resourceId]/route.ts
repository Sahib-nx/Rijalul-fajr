import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import {
  deleteResourceAdminService,
  toggleResourcePublishAdminService,
} from "@/lib/admin/curated-admin-services";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ resourceId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const { resourceId } = await routeContext.params;
    if (!resourceId || !UUID_PATTERN.test(resourceId)) {
      return NextResponse.json({ error: "Invalid resource ID." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as {
      isPublished?: unknown;
    } | null;

    if (typeof body?.isPublished !== "boolean") {
      return NextResponse.json(
        { error: "isPublished boolean is required." },
        { status: 400 }
      );
    }

    const res = await toggleResourcePublishAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      { resourceId, isPublished: body.isPublished }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/resources");
      revalidatePath("/resources");
      revalidatePath("/notifications");
      revalidatePath("/");
      revalidateTag("resources", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed toggling resource publish:", err);
    return NextResponse.json(
      { error: "Unable to update resource status." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  routeContext: { params: Promise<{ resourceId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const { resourceId } = await routeContext.params;
    if (!resourceId || !UUID_PATTERN.test(resourceId)) {
      return NextResponse.json({ error: "Invalid resource ID." }, { status: 400 });
    }

    const res = await deleteResourceAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      resourceId
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/resources");
      revalidatePath("/resources");
      revalidatePath("/");
      revalidateTag("resources", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed deleting resource:", err);
    return NextResponse.json(
      { error: "Unable to delete resource right now." },
      { status: 500 }
    );
  }
}
