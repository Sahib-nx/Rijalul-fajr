import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { redactCloudinarySecrets } from "@/lib/media/cloudinary-client";
import { MEDIA_QUOTAS } from "@/lib/media/media-service";
import {
  assertCanUploadMemberMedia,
  confirmSignedPendingPostImageUpload,
  MemberUploadHttpError,
  prepareSignedPendingPostImageUpload,
  uploadMemberPendingImage,
} from "@/lib/media/member-upload-service";

export const maxDuration = 60;

function parseOptionalIntValue(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function decodeBase64Payload(raw: unknown): Buffer | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^data:[^;]+;base64,/, "");
  if (!cleaned) return null;
  // Reject oversized base64 payloads before decoding (~5 MB binary => ~6.8M chars)
  if (cleaned.length > Math.ceil((MEDIA_QUOTAS.MAX_FILE_BYTES * 4) / 3) + 64) {
    return null;
  }
  return Buffer.from(cleaned, "base64");
}

export async function POST(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      unauthenticatedMessage:
        "Authentication required to upload community photographs.",
      restrictedMessage:
        "Active member account status is required to upload photographs.",
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { context } = auth;
    const supabase = context.supabase;

    assertCanUploadMemberMedia({
      userId: context.userId,
      role: context.profile.role,
      accountStatus: context.profile.status,
    });

    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();

    let postId = "";
    let displayOrder = 0;
    let width: number | null = null;
    let height: number | null = null;
    let expectedSha256: string | null = null;
    let expectedThumbSha256: string | null = null;
    let mainBytes: Buffer;
    let thumbBytes: Buffer;
    let declaredMainMime: string | null = null;
    let declaredThumbMime: string | null = null;

    if (contentType.includes("application/json")) {
      let jsonBody: Record<string, unknown>;
      try {
        jsonBody = (await request.json()) as Record<string, unknown>;
      } catch {
        return NextResponse.json(
          { error: "Invalid JSON upload payload." },
          { status: 400 }
        );
      }

      if (jsonBody.action === "sign") {
        const signed = await prepareSignedPendingPostImageUpload(
          {
            userId: context.userId,
            role: context.profile.role,
            accountStatus: context.profile.status,
            profileStorageBytesUsed: context.profile.storage_bytes_used,
            postId: typeof jsonBody.postId === "string" ? jsonBody.postId : "",
            displayOrder: Number(jsonBody.displayOrder ?? 0),
            mainSizeBytes: Number(jsonBody.mainSizeBytes ?? 0),
            thumbSizeBytes: Number(jsonBody.thumbSizeBytes ?? 0),
            declaredMainMime:
              typeof jsonBody.mainMime === "string" ? jsonBody.mainMime : null,
            declaredThumbMime:
              typeof jsonBody.thumbMime === "string" ? jsonBody.thumbMime : null,
            sha256: typeof jsonBody.sha256 === "string" ? jsonBody.sha256 : "",
            thumbSha256:
              typeof jsonBody.thumbSha256 === "string" ? jsonBody.thumbSha256 : "",
          },
          { userSupabase: supabase }
        );

        return NextResponse.json({
          ok: true,
          ...signed,
        });
      }

      if (jsonBody.action === "confirm") {
        const confirmed = await confirmSignedPendingPostImageUpload(
          {
            userId: context.userId,
            role: context.profile.role,
            accountStatus: context.profile.status,
            profileStorageBytesUsed: context.profile.storage_bytes_used,
            postId: typeof jsonBody.postId === "string" ? jsonBody.postId : "",
            displayOrder: Number(jsonBody.displayOrder ?? 0),
            width: parseOptionalIntValue(jsonBody.width),
            height: parseOptionalIntValue(jsonBody.height),
            storagePath:
              typeof jsonBody.storagePath === "string"
                ? jsonBody.storagePath.trim()
                : "",
            thumbnailPath:
              typeof jsonBody.thumbnailPath === "string"
                ? jsonBody.thumbnailPath.trim()
                : "",
            sha256: typeof jsonBody.sha256 === "string" ? jsonBody.sha256 : "",
            thumbSha256:
              typeof jsonBody.thumbSha256 === "string" ? jsonBody.thumbSha256 : "",
          },
          { userSupabase: supabase }
        );

        return NextResponse.json({
          ok: true,
          path: confirmed.path,
          fileSizeBytes: confirmed.fileSizeBytes,
          sha256Hash: confirmed.sha256Hash,
          usageWarning: confirmed.usageWarning,
        });
      }

      postId = typeof jsonBody.postId === "string" ? jsonBody.postId : "";
      displayOrder = Number(jsonBody.displayOrder ?? 0);
      width = parseOptionalIntValue(jsonBody.width);
      height = parseOptionalIntValue(jsonBody.height);
      expectedSha256 =
        typeof jsonBody.sha256 === "string" ? jsonBody.sha256 : null;
      expectedThumbSha256 =
        typeof jsonBody.thumbSha256 === "string" ? jsonBody.thumbSha256 : null;
      declaredMainMime =
        typeof jsonBody.mainMime === "string" ? jsonBody.mainMime : null;
      declaredThumbMime =
        typeof jsonBody.thumbMime === "string" ? jsonBody.thumbMime : null;

      const decodedMain = decodeBase64Payload(jsonBody.mainBase64);
      const decodedThumb = decodeBase64Payload(jsonBody.thumbBase64);

      if (!postId || !decodedMain || !decodedThumb) {
        return NextResponse.json(
          { error: "Missing required post reference or image payload." },
          { status: 400 }
        );
      }

      if (decodedMain.length <= 0 || decodedThumb.length <= 0) {
        return NextResponse.json(
          { error: "Empty or zero-byte image files are not allowed." },
          { status: 400 }
        );
      }

      if (
        decodedMain.length > MEDIA_QUOTAS.MAX_FILE_BYTES ||
        decodedThumb.length > MEDIA_QUOTAS.MAX_FILE_BYTES
      ) {
        return NextResponse.json(
          { error: "Image exceeds the 5 MB per-file upload limit." },
          { status: 400 }
        );
      }

      mainBytes = decodedMain;
      thumbBytes = decodedThumb;
    } else {
      let formData: FormData;
      try {
        formData = await request.formData();
      } catch {
        return NextResponse.json(
          { error: "Invalid multipart form upload payload." },
          { status: 400 }
        );
      }

      postId = formData.get("postId")?.toString() ?? "";
      const displayOrderRaw = formData.get("displayOrder")?.toString() ?? "0";
      displayOrder = Number(displayOrderRaw);
      width = parseOptionalIntValue(formData.get("width"));
      height = parseOptionalIntValue(formData.get("height"));
      expectedSha256 = formData.get("sha256")?.toString() ?? null;
      expectedThumbSha256 = formData.get("thumbSha256")?.toString() ?? null;
      const rawMain = formData.get("main");
      const rawThumb = formData.get("thumb");

      if (!postId || !rawMain || !rawThumb) {
        return NextResponse.json(
          { error: "Missing required post reference or image files." },
          { status: 400 }
        );
      }

      if (
        typeof rawMain === "string" ||
        typeof rawThumb === "string" ||
        typeof rawMain.arrayBuffer !== "function" ||
        typeof rawThumb.arrayBuffer !== "function"
      ) {
        return NextResponse.json(
          { error: "Invalid image file payload in multipart upload." },
          { status: 400 }
        );
      }

      const mainFile = rawMain;
      const thumbFile = rawThumb;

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

      mainBytes = Buffer.from(await mainFile.arrayBuffer());
      thumbBytes = Buffer.from(await thumbFile.arrayBuffer());
      declaredMainMime = mainFile.type || null;
      declaredThumbMime = thumbFile.type || null;
    }

    const result = await uploadMemberPendingImage(
      {
        userId: context.userId,
        role: context.profile.role,
        accountStatus: context.profile.status,
        profileStorageBytesUsed: context.profile.storage_bytes_used,
        postId,
        displayOrder,
        width,
        height,
        mainBytes,
        thumbBytes,
        declaredMainMime,
        declaredThumbMime,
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
    const safeMsg = redactCloudinarySecrets(rawMsg);
    console.error("[/api/media/upload] Unexpected upload failure:", safeMsg);
    return NextResponse.json(
      { error: safeMsg },
      { status: 500 }
    );
  }
}
