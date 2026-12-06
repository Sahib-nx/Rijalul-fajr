import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminResources } from "@/lib/data/admin";
import { upsertResourceAdminService } from "@/lib/admin/curated-admin-services";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const resources = await getAdminResources(auth.context.supabase);
    return NextResponse.json(
      { resources },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed loading mobile admin resources:", err);
    return NextResponse.json(
      { error: "Unable to load resources." },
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

    const body = await request.json().catch(() => null);
    if (!body) {
      return NextResponse.json(
        { error: "Invalid JSON request payload." },
        { status: 400 }
      );
    }

    const res = await upsertResourceAdminService(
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
      revalidatePath("/admin/resources");
      revalidatePath("/resources");
      revalidatePath("/notifications");
      revalidatePath("/");
      revalidateTag("resources", { expire: 0 });
      revalidateTag("public-highlights", { expire: 0 });
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json(
      { ok: true, resourceId: res.data?.resourceId },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed saving mobile admin resource:", err);
    return NextResponse.json(
      { error: "Unable to save resource right now." },
      { status: 500 }
    );
  }
}
