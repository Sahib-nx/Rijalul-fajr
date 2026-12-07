import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { getAdminOverviewMetrics } from "@/lib/data/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const startedAt = performance.now();
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { context } = auth;
    const isModOrAdmin =
      context.profile.role === "moderator" ||
      context.profile.role === "super_admin";

    if (isModOrAdmin) {
      const [overview, azkarRes] = await Promise.all([
        getAdminOverviewMetrics(context.supabase),
        context.supabase
          .from("resources")
          .select("*")
          .or("slug.in.(morning-azkar-pdf,evening-azkar-pdf),resource_type.eq.document")
          .order("updated_at", { ascending: false })
          .limit(20),
      ]);
      const durMs = Math.round(performance.now() - startedAt);
      return NextResponse.json(
        {
          role: context.profile.role,
          metrics: overview.metrics,
          recentLogs: overview.recentLogs,
          azkarResources: azkarRes.data ?? [],
        },
        {
          headers: {
            "Cache-Control": "no-store",
            "Server-Timing": `total;dur=${durMs}`,
          },
        }
      );
    }

    const { data: coordChapters, error: chapErr } = await context.supabase
      .from("chapters")
      .select(
        "id, slug, name, district, area, address, landmark, description, approved_contact, coordinator_id, status, created_at, updated_at"
      )
      .eq("coordinator_id", context.userId)
      .order("created_at", { ascending: false });

    if (chapErr) {
      throw new Error(`Unable to load assigned Masjids: ${chapErr.message}`);
    }

    const masjids = coordChapters ?? [];
    const chapterIds = masjids.map((c) => c.id as string);

    const [membersCountRes, announcementsCountRes] =
      chapterIds.length > 0
        ? await Promise.all([
            context.supabase
              .from("chapter_members")
              .select("id", { count: "exact", head: true })
              .in("chapter_id", chapterIds),
            context.supabase
              .from("posts")
              .select("id", { count: "exact", head: true })
              .in("chapter_id", chapterIds)
              .eq("activity_category", "community_announcement"),
          ])
        : [{ count: 0 }, { count: 0 }];

    const durMs = Math.round(performance.now() - startedAt);
    return NextResponse.json(
      {
        role: context.profile.role,
        coordinatorSummary: {
          masjidCount: masjids.length,
          memberCount: membersCountRes.count ?? 0,
          announcementCount: announcementsCountRes.count ?? 0,
          masjids,
        },
      },
      {
        headers: {
          "Cache-Control": "no-store",
          "Server-Timing": `total;dur=${durMs}`,
        },
      }
    );
  } catch (err) {
    console.error("Failed loading mobile admin overview:", err);
    return NextResponse.json(
      { error: "Unable to load admin overview right now." },
      { status: 500 }
    );
  }
}
