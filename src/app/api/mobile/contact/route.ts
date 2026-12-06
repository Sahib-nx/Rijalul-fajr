import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { resolveRequestSession } from "@/lib/auth/request-auth";
import { submitContactMessageService } from "@/lib/contact/contact-service";

export async function POST(request: Request) {
  try {
    const auth = await resolveRequestSession(request);
    if (auth.status === "invalid_bearer") {
      return NextResponse.json({ error: auth.error }, { status: 401 });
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

    const forwardedFor = request.headers.get("x-forwarded-for");
    const realIp = request.headers.get("x-real-ip");
    const clientIp =
      forwardedFor?.split(",")[0]?.trim() || realIp?.trim() || null;

    const result = await submitContactMessageService(
      {
        senderName: body.senderName,
        email: body.email,
        district: body.district ?? "",
        subject: body.subject,
        message: body.message,
        website: body.website ?? "",
        idempotencyKey: body.idempotencyKey ?? "",
        formStartedAt: body.formStartedAt ?? "",
        clientIp,
      },
      {
        userSupabase:
          auth.status === "authenticated" ? auth.context.supabase : null,
        requestHeaders: request.headers,
      }
    );

    if (result.error) {
      const status =
        result.code === "RATE_LIMITED"
          ? 429
          : result.code === "BACKEND_UNAVAILABLE"
          ? 503
          : 400;
      return NextResponse.json(
        { error: result.error, fieldErrors: result.fieldErrors },
        { status }
      );
    }

    try {
      revalidatePath("/admin/messages");
      revalidatePath("/admin");
      revalidatePath("/notifications");
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json(
      {
        ok: true,
        success: result.success,
        referenceId: result.referenceId,
        submittedAt: result.submittedAt,
        duplicate: Boolean(result.duplicate),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed submitting mobile contact message:", err);
    return NextResponse.json(
      { error: "Unable to send your message right now." },
      { status: 500 }
    );
  }
}
