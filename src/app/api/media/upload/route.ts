import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { redactCloudinarySecrets } from "@/lib/media/cloudinary-client";
import { MEDIA_QUOTAS } from "@/lib/media/media-service";
import {
  assertCanUploadMemberMedia,
  MemberUploadHttpError,
  uploadMemberPendingImage,
} from "@/lib/media/member-upload-service";

function parseOptionalIntField(raw: FormDataEntryValue | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.toString().trim();
  if (!trimmed) return null;
  return Number(trimmed);
}

export async function POST(request: Request) {
  try {
    const session = await getSessionContext();
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required to upload community photographs." },
        { status: 401 }
      );
    }

    assertCanUploadMemberMedia({
      userId: session.userId,
      role: session.profile.role,
      accountStatus: session.profile.status,
    });

    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json(
        { error: "Storage service is not configured." },
        { status: 503 }
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "Invalid multipart form upload payload." },
        { status: 400 }
      );
    }

    const postId = formData.get("postId")?.toString() ?? "";
    const displayOrderRaw = formData.get("displayOrder")?.toString() ?? "0";
    const displayOrder = Number(displayOrderRaw);
    const width = parseOptionalIntField(formData.get("width"));
    const height = parseOptionalIntField(formData.get("height"));
    const expectedSha256 = formData.get("sha256")?.toString() ?? null;
    const expectedThumbSha256 = formData.get("thumbSha256")?.toString() ?? null;
    const mainFile = formData.get("main") as File | null;
    const thumbFile = formData.get("thumb") as File | null;

    if (!postId || !mainFile || !thumbFile) {
      return NextResponse.json(
        { error: "Missing required post reference or image files." },
        { status: 400 }
      );
    }

    if (mainFile.size <= 0 || thumbFile.size <= 0) {
      return NextResponse.json(
        { error: "Empty or zero-byte image files are not allowed." },
        { status: 400 }
      );
    }

    if (
      mainFile.size > MEDIA_QUOTAS.MAX_FILE_BYTES ||
      thumbFile.size > MEDIA_QUOTAS.MAX_FILE_BYTES
    ) {
      return NextResponse.json(
        { error: "Image exceeds the 5 MB per-file upload limit." },
        { status: 400 }
      );
    }

    const mainBytes = Buffer.from(await mainFile.arrayBuffer());
    const thumbBytes = Buffer.from(await thumbFile.arrayBuffer());

    const result = await uploadMemberPendingImage(
      {
        userId: session.userId,
        role: session.profile.role,
        accountStatus: session.profile.status,
        profileStorageBytesUsed: session.profile.storage_bytes_used,
        postId,
        displayOrder,
        width,
        height,
        mainBytes,
        thumbBytes,
        declaredMainMime: mainFile.type || null,
        declaredThumbMime: thumbFile.type || null,
        expectedSha256,
        expectedThumbSha256,
      },
      { userSupabase: supabase }
    );

    return NextResponse.json({
      ok: true,
      path: result.path,
      fileSizeBytes: result.fileSizeBytes,
      sha256Hash: result.sha256Hash,
      usageWarning: result.usageWarning,
    });
  } catch (err) {
    if (err instanceof MemberUploadHttpError) {
      return NextResponse.json(
        {
          error: redactCloudinarySecrets(err.message),
          ...(err.code ? { code: err.code } : {}),
          ...(err.textOnlyAllowed ? { textOnlyAllowed: true } : {}),
        },
        { status: err.status }
      );
    }
    const rawMsg =
      err instanceof Error ? err.message : "Unexpected upload failure.";
    return NextResponse.json(
      { error: redactCloudinarySecrets(rawMsg) },
      { status: 500 }
    );
  }
}
