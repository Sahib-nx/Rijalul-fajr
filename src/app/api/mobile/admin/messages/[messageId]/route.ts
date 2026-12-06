import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireActiveMemberFromRequest } from "@/lib/auth/request-auth";
import {
  retryContactAdminEmailService,
  sendContactReplyService,
  toggleContactMessageReadService,
} from "@/lib/contact/contact-service";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ messageId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const { messageId } = await routeContext.params;
    if (!messageId || !UUID_PATTERN.test(messageId)) {
      return NextResponse.json({ error: "Invalid message ID." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as {
      isRead?: unknown;
    } | null;

    if (typeof body?.isRead !== "boolean") {
      return NextResponse.json(
        { error: "isRead boolean is required." },
        { status: 400 }
      );
    }

    const res = await toggleContactMessageReadService(
      { messageId, isRead: body.isRead },
      {
        actorUserId: auth.context.userId,
        actorDisplayName: auth.context.profile.display_name,
        actorRole: auth.context.profile.role,
        actorStatus: auth.context.profile.status,
      },
      { userSupabase: auth.context.supabase }
    );

    if (res.error) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }

    try {
      revalidatePath("/admin/messages");
      revalidatePath("/admin");
      revalidatePath("/notifications");
    } catch {
      // ignore non-fatal revalidation
    }

    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Failed toggling contact read status:", err);
    return NextResponse.json(
      { error: "Unable to update message status." },
      { status: 500 }
    );
  }
}

export async function POST(
  request: Request,
  routeContext: { params: Promise<{ messageId: string }> }
) {
  try {
    const auth = await requireActiveMemberFromRequest(request, {
      allowedRoles: ["moderator", "super_admin"],
    });
    if (!auth.ok) return auth.response;

    const { messageId } = await routeContext.params;
    if (!messageId || !UUID_PATTERN.test(messageId)) {
      return NextResponse.json({ error: "Invalid message ID." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as {
      action?: unknown;
      subject?: unknown;
      body?: unknown;
    } | null;

    const actor = {
      actorUserId: auth.context.userId,
      actorDisplayName: auth.context.profile.display_name,
      actorRole: auth.context.profile.role,
      actorStatus: auth.context.profile.status,
    };

    if (body?.action === "retry_admin_email") {
      const res = await retryContactAdminEmailService(messageId, actor, {
        userSupabase: auth.context.supabase,
        requestHeaders: request.headers,
      });

      try {
        revalidatePath("/admin/messages");
        revalidatePath("/admin");
      } catch {
        // ignore
      }

      if (res.error) {
        return NextResponse.json(
          { error: res.error, status: res.status },
          { status: 400 }
        );
      }

      return NextResponse.json(
        { ok: true, status: res.status },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const res = await sendContactReplyService(
      {
        messageId,
        subject: typeof body?.subject === "string" ? body.subject : "",
        body: typeof body?.body === "string" ? body.body : "",
      },
      actor,
      { userSupabase: auth.context.supabase }
    );

    try {
      revalidatePath("/admin/messages");
      revalidatePath("/admin");
      revalidatePath("/notifications");
    } catch {
      // ignore
    }

    if (res.error) {
      return NextResponse.json(
        { error: res.error, reply: res.reply },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { ok: true, reply: res.reply },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed sending contact reply:", err);
    return NextResponse.json(
      { error: "Unable to process email reply right now." },
      { status: 500 }
    );
  }
}
