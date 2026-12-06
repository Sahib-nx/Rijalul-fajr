import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminContactMessages } from "@/lib/data/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const data = await getAdminContactMessages(auth.context.supabase);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed loading mobile contact messages:", err);
    return NextResponse.json(
      { error: "Unable to load contact messages." },
      { status: 500 }
    );
  }
}
