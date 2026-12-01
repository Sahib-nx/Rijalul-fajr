import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { curatedSignUploadSchema } from "@/lib/validations/schemas";
import {
  assertCanManageCuratedMedia,
  createCuratedUploadIntent,
  MediaServiceHttpError,
} from "@/lib/media/curated-media-service";

export async function POST(request: Request) {
  try {
    const session = await getSessionContext();
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    // Route-level enforcement before body parsing (mirrored inside createCuratedUploadIntent)
    assertCanManageCuratedMedia({
      userId: session.userId,
      role: session.profile.role,
      accountStatus: session.profile.status,
    });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request payload." },
        { status: 400 }
      );
    }

    const parsed = curatedSignUploadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid sign-upload request.",
        },
        { status: 400 }
      );
    }

    const result = await createCuratedUploadIntent({
      userId: session.userId,
      role: session.profile.role,
      accountStatus: session.profile.status,
      purpose: parsed.data.purpose,
      overrideUsageGuard: parsed.data.overrideUsageGuard,
      overrideReason: parsed.data.overrideReason,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof MediaServiceHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const message =
      err instanceof Error ? err.message : "Unable to sign curated upload.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
