import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminMembersPaginated } from "@/lib/data/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim() || undefined;
    const role = searchParams.get("role")?.trim() || undefined;
    const status = searchParams.get("status")?.trim() || undefined;
    const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);

    const data = await getAdminMembersPaginated(
      {
        search,
        role,
        status,
        page,
        pageSize: 30,
      },
      auth.context.supabase
    );

    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("Failed loading mobile admin members:", err);
    return NextResponse.json(
      { error: "Unable to load member records." },
      { status: 500 }
    );
  }
}
