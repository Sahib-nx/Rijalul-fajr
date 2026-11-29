import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getSessionContext } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { detectImageMimeFromBytes } from "@/lib/media/media-service";

const MAX_CURATED_BYTES = 10 * 1024 * 1024; // 10 MB

function isPdfBytes(buffer: Buffer): boolean {
  return (
    buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-"
  );
}

export async function POST(request: Request) {
  try {
    const session = await getSessionContext();
    if (
      !session ||
      session.profile.status !== "active" ||
      !["chapter_coordinator", "moderator", "super_admin"].includes(
        session.profile.role
      )
    ) {
      return NextResponse.json(
        { error: "Authorized coordinator or admin access required." },
        { status: 403 }
      );
    }

    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json(
        { error: "Storage backend not configured." },
        { status: 503 }
      );
    }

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
