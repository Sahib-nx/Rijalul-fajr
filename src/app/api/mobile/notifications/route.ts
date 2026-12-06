import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveRequestSession } from "@/lib/auth/request-auth";
import {
  dispatchPendingPushOutbox,
  schedulePushOutboxFlush,
} from "@/lib/push/expo-push-service";

export const dynamic = "force-dynamic";

const notificationActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("flush_push"),
  }),
  z.object({
    action: z.literal("mark_read"),
    notificationId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("mark_all_read"),
  }),
]);

export async function GET(request: Request) {
  try {
    const auth = await resolveRequestSession(request);
    if (auth.status === "invalid_bearer") {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }
    if (auth.status !== "authenticated") {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const { supabase, userId, profile } = auth.context;
    const fiveDaysAgoIso = new Date(
      Date.now() - 5 * 24 * 60 * 60 * 1000
    ).toISOString();

    const [personalRes, broadcastRes, readsRes, unreadRes] = await Promise.all([
      supabase
        .from("notifications")
        .select("id, recipient_id, type, title, body, link_url, is_read, created_at")
        .eq("recipient_id", userId)
        .gte("created_at", fiveDaysAgoIso)
        .order("created_at", { ascending: false })
        .limit(40),
      supabase
        .from("broadcast_notifications")
        .select("id, chapter_id, type, title, body, link_url, created_by, created_at")
        .gte("created_at", fiveDaysAgoIso)
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("broadcast_notification_reads")
        .select("broadcast_id")
        .eq("profile_id", userId),
      supabase.rpc("get_user_unread_notification_count"),
    ]);

    const readIds = new Set(
      (readsRes.data ?? []).map((row) => row.broadcast_id as string)
    );

    const personal = personalRes.data ?? [];
    const broadcasts = (broadcastRes.data ?? [])
      .filter(
        (row) =>
          row.created_by !== userId &&
          new Date(row.created_at as string) >= new Date(profile.created_at)
      )
      .map((row) => ({
        id: row.id as string,
        recipient_id: userId,
        type: row.type,
        title: row.title as string,
        body: row.body as string,
        link_url: row.link_url as string | null,
        is_read: readIds.has(row.id as string),
        created_at: row.created_at as string,
      }));

    const notifications = [...personal, ...broadcasts]
      .sort(
        (a, b) =>
          new Date(b.created_at as string).getTime() -
          new Date(a.created_at as string).getTime()
      )
      .slice(0, 50);

    const unreadCount = !unreadRes.error
      ? Number(unreadRes.data) || 0
      : notifications.filter((item) => !item.is_read).length;

    return NextResponse.json(
      { notifications, unreadCount },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Failed loading mobile notifications:", err);
    return NextResponse.json(
      { error: "Unable to load notifications right now." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await resolveRequestSession(request);
    if (auth.status === "invalid_bearer") {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }
    if (auth.status !== "authenticated") {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON payload." },
        { status: 400 }
      );
    }

    const parsed = notificationActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid notification action.",
        },
        { status: 400 }
      );
    }

    if (parsed.data.action === "flush_push") {
      // Client cannot specify recipient or payload: this strictly flushes
      // already DB-queued outbox items (e.g. post_reaction SQL trigger).
      schedulePushOutboxFlush();
      return NextResponse.json(
        { ok: true },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (parsed.data.action === "mark_read") {
      const { supabase, userId } = auth.context;
      const { data: updatedPersonal } = await supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("id", parsed.data.notificationId)
        .eq("recipient_id", userId)
        .select("id");

      if (!updatedPersonal || updatedPersonal.length === 0) {
        await supabase.from("broadcast_notification_reads").upsert(
          {
            broadcast_id: parsed.data.notificationId,
            profile_id: userId,
          },
          { onConflict: "broadcast_id,profile_id", ignoreDuplicates: true }
        );
      }

      return NextResponse.json(
        { ok: true },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // mark_all_read
    const { supabase, userId } = auth.context;
    const rpcRes = await supabase.rpc("mark_all_notifications_read");
    if (rpcRes.error) {
      await supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("recipient_id", userId)
        .eq("is_read", false);
    }

    // Also flush any pending outbox rows safely in case webhook is not enabled
    void dispatchPendingPushOutbox({ maxBatches: 1, batchSize: 10 }).catch(
      () => undefined
    );

    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Mobile notification action failed:", err);
    return NextResponse.json(
      { error: "Unable to process notification action right now." },
      { status: 500 }
    );
  }
}
