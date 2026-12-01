import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { curatedConfirmUploadSchema } from "@/lib/validations/schemas";
import {
  assertCanManageCuratedMedia,
  confirmCuratedUploadIntent,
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

    // Route-level enforcement before body parsing (mirrored inside confirmCuratedUploadIntent)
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

    const parsed = curatedConfirmUploadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid confirmation request.",
        },
        { status: 400 }
      );
    }

    const result = await confirmCuratedUploadIntent({
      userId: session.userId,
      role: session.profile.role,
      accountStatus: session.profile.status,
      intentId: parsed.data.intentId,
      version: parsed.data.version,
      signature: parsed.data.signature,
    });

    return NextResponse.json({
      asset: result.asset,
      intentId: result.intent.id,
      status: result.intent.status,
      alreadyConfirmed: result.alreadyConfirmed,
    });
  } catch (err) {
    if (err instanceof MediaServiceHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const message =
      err instanceof Error ? err.message : "Unable to confirm upload.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
