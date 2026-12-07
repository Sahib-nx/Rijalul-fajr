import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import { detectImageMimeFromBytes } from "@/lib/media/media-service";

export const maxDuration = 60;

const MAX_CURATED_BYTES = 10 * 1024 * 1024; // 10 MB (matches curated-assets bucket)
const PDF_PATH_PREFIX = "resource_document/";

function isPdfBytes(buffer: Buffer | Uint8Array): boolean {
  return (
    buffer.length >= 5 &&
    Buffer.from(buffer.subarray(0, 5)).toString("ascii") === "%PDF-"
  );
}

async function readLeadingBytes(
  response: Response,
  limit = 5
): Promise<Uint8Array> {
  if (!response.body) {
    const arr = new Uint8Array(await response.arrayBuffer());
    return arr.subarray(0, limit);
  }
  const reader = response.body.getReader();
  const collected = new Uint8Array(limit);
  let offset = 0;
  try {
    while (offset < limit) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = Math.min(limit - offset, value.length);
      collected.set(value.subarray(0, take), offset);
      offset += take;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return collected.subarray(0, offset);
}

function isOwnedPdfObjectPath(objectPath: string, userId: string): boolean {
  const expectedPrefix = `${PDF_PATH_PREFIX}${userId}/`;
  if (!objectPath.startsWith(expectedPrefix)) return false;
  if (!objectPath.endsWith(".pdf")) return false;
  if (objectPath.includes("..") || objectPath.includes("//")) return false;
  const remainder = objectPath.slice(expectedPrefix.length);
  return /^[0-9a-f-]{36}\.pdf$/i.test(remainder);
}

export async function POST(request: Request) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["chapter_coordinator", "moderator", "super_admin"],
      restrictedMessage: "Authorized coordinator or admin access required.",
    });
    if (!auth.ok) {
      return auth.response;
    }

    const session = auth.context;
    const supabase = session.supabase;

    const contentTypeHeader =
      request.headers.get("content-type")?.toLowerCase() ?? "";

    // JSON flow: signed direct-to-Supabase upload OR base64 PDF upload
    if (contentTypeHeader.includes("application/json")) {
      const body = (await request.json().catch(() => null)) as {
        action?: unknown;
        kind?: unknown;
        fileSize?: unknown;
        mimeType?: unknown;
        objectPath?: unknown;
        fileBase64?: unknown;
      } | null;

      if (!body || body.kind !== "resource_document") {
        return NextResponse.json(
          { error: "Invalid curated upload request." },
          { status: 400 }
        );
      }

      if (body.action === "upload_pdf_base64") {
        const rawB64 = typeof body.fileBase64 === "string" ? body.fileBase64.trim() : "";
        const cleaned = rawB64.replace(/^data:[^;]+;base64,/, "");
        if (!cleaned || cleaned.length > Math.ceil((MAX_CURATED_BYTES * 4) / 3) + 64) {
          return NextResponse.json(
            { error: "PDF document must be between 1 byte and 10 MB." },
            { status: 400 }
          );
        }
        const bytes = Buffer.from(cleaned, "base64");
        if (bytes.length === 0 || bytes.length > MAX_CURATED_BYTES) {
          return NextResponse.json(
            { error: "PDF document must be between 1 byte and 10 MB." },
            { status: 400 }
          );
        }
        if (!isPdfBytes(bytes)) {
          return NextResponse.json(
            { error: "Resource documents must be valid PDF files." },
            { status: 400 }
          );
        }
        const objectPath = `${PDF_PATH_PREFIX}${session.userId}/${crypto.randomUUID()}.pdf`;
        const { error: upErr } = await supabase.storage
          .from("curated-assets")
          .upload(objectPath, bytes, {
            contentType: "application/pdf",
            cacheControl: "31536000",
            upsert: false,
          });
        if (upErr) {
          return NextResponse.json(
            { error: `Upload failed: ${upErr.message}` },
            { status: 400 }
          );
        }
        const { data: pubData } = supabase.storage
          .from("curated-assets")
          .getPublicUrl(objectPath);
        return NextResponse.json({ publicUrl: pubData.publicUrl });
      }

      if (body.action === "sign") {
        const size = Number(body.fileSize);
        if (
          !Number.isFinite(size) ||
          size <= 0 ||
          size > MAX_CURATED_BYTES
        ) {
          return NextResponse.json(
            { error: "PDF document must be between 1 byte and 10 MB." },
            { status: 400 }
          );
        }
        if (body.mimeType !== "application/pdf") {
          return NextResponse.json(
            { error: "Only application/pdf documents are accepted." },
            { status: 400 }
          );
        }

        const objectPath = `${PDF_PATH_PREFIX}${session.userId}/${crypto.randomUUID()}.pdf`;
        const { data: signedData, error: signErr } = await supabase.storage
          .from("curated-assets")
          .createSignedUploadUrl(objectPath);

        if (signErr || !signedData?.signedUrl || !signedData?.token) {
          return NextResponse.json(
            {
              error: signErr?.message
                ? `Unable to prepare upload: ${signErr.message}`
                : "Unable to prepare PDF upload.",
            },
            { status: 400 }
          );
        }

        const { data: pubData } = supabase.storage
          .from("curated-assets")
          .getPublicUrl(objectPath);

        return NextResponse.json({
          signedUrl: signedData.signedUrl,
          token: signedData.token,
          objectPath,
          publicUrl: pubData.publicUrl,
        });
      }

      if (body.action === "confirm") {
        const objectPath =
          typeof body.objectPath === "string" ? body.objectPath.trim() : "";
        if (!isOwnedPdfObjectPath(objectPath, session.userId)) {
          return NextResponse.json(
            { error: "Invalid PDF upload path." },
            { status: 400 }
          );
        }

        const { data: pubData } = supabase.storage
          .from("curated-assets")
          .getPublicUrl(objectPath);

        // Verify uploaded object starts with %PDF- using a 5-byte range read
        try {
          const probeRes = await fetch(pubData.publicUrl, {
            method: "GET",
            headers: { Range: "bytes=0-4" },
            signal: AbortSignal.timeout(10_000),
          });
          if (!probeRes.ok) {
            await supabase.storage.from("curated-assets").remove([objectPath]);
            return NextResponse.json(
              { error: "Uploaded PDF could not be verified in storage." },
              { status: 400 }
            );
          }

          const contentRange = probeRes.headers.get("content-range");
          const totalMatch = contentRange?.match(/\/(\d+)$/);
          if (totalMatch) {
            const totalSize = Number(totalMatch[1]);
            if (!Number.isFinite(totalSize) || totalSize > MAX_CURATED_BYTES) {
              await supabase.storage
                .from("curated-assets")
                .remove([objectPath]);
              return NextResponse.json(
                { error: "PDF file exceeds the 10 MB limit." },
                { status: 400 }
              );
            }
          }

          const head = await readLeadingBytes(probeRes, 5);
          if (!isPdfBytes(head)) {
            await supabase.storage.from("curated-assets").remove([objectPath]);
            return NextResponse.json(
              { error: "Resource documents must be valid PDF files." },
              { status: 400 }
            );
          }
        } catch {
          return NextResponse.json(
            { error: "Timed out verifying uploaded PDF document." },
            { status: 502 }
          );
        }

        return NextResponse.json({ publicUrl: pubData.publicUrl });
      }

      return NextResponse.json(
        { error: "Unsupported upload action." },
        { status: 400 }
      );
    }

    // Legacy small multipart fallback (kept for files <= 4 MB / local callers)
    const fd = await request.formData();
    const kind = fd.get("kind")?.toString() ?? "";
    const file = fd.get("file") as File | null;

    if (!file || (kind !== "event_cover" && kind !== "resource_document")) {
      return NextResponse.json(
        { error: "Invalid upload kind or missing file." },
        { status: 400 }
      );
    }

    if (file.size === 0 || file.size > MAX_CURATED_BYTES) {
      return NextResponse.json(
        { error: "File must be between 1 byte and 10 MB." },
        { status: 400 }
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    let contentType: string | null = null;
    let ext = "";

    if (kind === "event_cover") {
      const mime = detectImageMimeFromBytes(bytes);
      if (!mime) {
        return NextResponse.json(
          { error: "Event covers must be valid WebP, JPEG, or PNG images." },
          { status: 400 }
        );
      }
      contentType = mime;
      ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "webp";
    } else {
      if (!isPdfBytes(bytes)) {
        return NextResponse.json(
          { error: "Resource documents must be valid PDF files." },
          { status: 400 }
        );
      }
      contentType = "application/pdf";
      ext = "pdf";
    }

    const objectPath = `${kind}/${session.userId}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from("curated-assets")
      .upload(objectPath, bytes, {
        contentType,
        cacheControl: "31536000",
        upsert: false,
      });

    if (upErr) {
      return NextResponse.json(
        { error: `Upload failed: ${upErr.message}` },
        { status: 400 }
      );
    }

    const { data } = supabase.storage
      .from("curated-assets")
      .getPublicUrl(objectPath);

    return NextResponse.json({ publicUrl: data.publicUrl });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
