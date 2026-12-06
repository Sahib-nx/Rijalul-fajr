import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminReports } from "@/lib/data/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const reports = await getAdminReports(auth.context.supabase);
    return NextResponse.json(
      { reports },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed loading mobile admin reports:", err);
    return NextResponse.json(
      { error: "Unable to load community reports." },
      { status: 500 }
    );
  }
}
