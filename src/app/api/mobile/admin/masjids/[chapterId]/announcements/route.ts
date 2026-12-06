import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { publishChapterAnnouncementAdminService } from "@/lib/admin/admin-mutations";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  routeContext: { params: Promise<{ chapterId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { chapterId } = await routeContext.params;
    if (!chapterId || !UUID_PATTERN.test(chapterId)) {
      return NextResponse.json(
        { error: "Invalid Masjid identifier." },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      content?: unknown;
    } | null;

    const res = await publishChapterAnnouncementAdminService(
      {
        userId: auth.context.userId,
        role: auth.context.profile.role,
        status: auth.context.profile.status,
        supabase: auth.context.supabase,
      },
      {
        chapterId,
        content: typeof body?.content === "string" ? body.content : "",
      }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    revalidatePath("/admin/masjids");
    revalidatePath("/community");
    revalidatePath("/notifications");

    return NextResponse.json(
      { ok: true },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed publishing Masjid announcement:", err);
    return NextResponse.json(
      { error: "Unable to publish Masjid announcement." },
      { status: 500 }
    );
  }
}
