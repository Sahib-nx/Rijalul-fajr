import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminChaptersAndRequests } from "@/lib/data/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { context } = auth;
    const data = await getAdminChaptersAndRequests(
      context.userId,
      context.profile.role,
      context.supabase
    );

    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("Failed loading mobile admin masjids:", err);
    return NextResponse.json(
      { error: "Unable to load Masjid management data." },
      { status: 500 }
    );
  }
}
