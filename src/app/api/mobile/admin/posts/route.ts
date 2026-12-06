import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminPostsForModeration } from "@/lib/data/admin";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set([
  "pending",
  "approved",
  "rejected",
  "removed",
] as const);

export async function GET(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { searchParams } = new URL(request.url);
    const rawStatus = searchParams.get("status") ?? "pending";
    const status = VALID_STATUSES.has(
      rawStatus as "pending" | "approved" | "rejected" | "removed"
    )
      ? (rawStatus as "pending" | "approved" | "rejected" | "removed")
      : "pending";

    const posts = await getAdminPostsForModeration(status, auth.context.supabase);
    return NextResponse.json(
      { posts, status },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed loading mobile moderation queue:", err);
    return NextResponse.json(
      { error: "Unable to load moderation queue." },
      { status: 500 }
    );
  }
}
