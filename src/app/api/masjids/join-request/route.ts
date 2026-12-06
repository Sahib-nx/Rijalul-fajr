import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { submitJoinRequestService } from "@/lib/community/member-services";

export async function POST(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      unauthenticatedMessage:
        "Please sign in first before submitting a Masjid membership application.",
      restrictedMessage:
        "Your account must be active to submit a Masjid application.",
    });
    if (!auth.ok) {
      return auth.response;
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid request payload." },
        { status: 400 }
      );
    }

    const result = await submitJoinRequestService(
      {
        userId: auth.context.userId,
        input: {
          requestType: body.requestType,
          applicantName: body.applicantName,
          email: body.email,
          phone: body.phone,
          district: body.district,
          area: body.area,
          chapterId: body.chapterId,
          proposedChapterName: body.proposedChapterName,
          guardianRelationship: body.guardianRelationship,
          guardianConsent: body.guardianConsent,
          notes: body.notes,
        },
      },
      { userSupabase: auth.context.supabase }
    );

    if (result.error) {
      return NextResponse.json(
        { error: result.error },
        { status: result.statusCode ?? 400 }
      );
    }

    return NextResponse.json(
      { ok: true, message: result.success },
      { status: 201 }
    );
  } catch (err) {
    console.error("Failed submitting Masjid join request:", err);
    return NextResponse.json(
      { error: "Unable to submit your request right now. Please try again." },
      { status: 500 }
    );
  }
}
