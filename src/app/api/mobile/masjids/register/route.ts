import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { submitMasjidRegistrationService } from "@/lib/community/member-services";

export async function POST(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      unauthenticatedMessage:
        "Please sign in first before registering a Masjid.",
      restrictedMessage:
        "Your account must be active before registering a Masjid.",
    });
    if (!auth.ok) {
      return auth.response;
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body) {
      return NextResponse.json(
        { error: "Invalid JSON request payload." },
        { status: 400 }
      );
    }

    const res = await submitMasjidRegistrationService(
      {
        userId: auth.context.userId,
        input: {
          masjidName: body.masjidName,
          area: body.area,
          district: body.district,
          address: body.address ?? "",
          landmark: body.landmark ?? "",
          description: body.description ?? "",
          representativeName: body.representativeName,
          representativePhone: body.representativePhone,
          representativeEmail: body.representativeEmail,
          authorizationConfirmed: Boolean(body.authorizationConfirmed),
        },
      },
      { userSupabase: auth.context.supabase }
    );

    if (res.error) {
      return NextResponse.json(
        { error: res.error },
        { status: res.statusCode ?? 400 }
      );
    }

    try {
      revalidatePath("/admin/masjids");
      revalidatePath("/admin");
      revalidatePath("/masjids");
      revalidatePath("/settings");
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json(
      { ok: true, chapterId: res.chapterId },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed submitting mobile Masjid registration:", err);
    return NextResponse.json(
      { error: "Unable to submit Masjid registration right now." },
      { status: 500 }
    );
  }
}
