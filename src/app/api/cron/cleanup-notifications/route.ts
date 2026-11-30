import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

function isAuthorizedCronRequest(request: Request): {
  ok: boolean;
  configured: boolean;
} {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return { ok: false, configured: false };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return { ok: false, configured: true };
  }

  return {
    ok: crypto.timingSafeEqual(a, b),
    configured: true,
  };
}

/**
 * Daily fallback cron endpoint (for Vercel Cron when Supabase pg_cron is not
 * enabled). Permanently deletes notifications, broadcast notifications, and
 * broadcast read receipts older than 5 days regardless of read status.
 */
export async function GET(request: Request) {
  const auth = isAuthorizedCronRequest(request);
  if (!auth.configured) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on the server." },
      { status: 503 }
    );
  }
  if (!auth.ok) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!hasSupabaseServiceRole()) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY is not configured." },
      { status: 503 }
    );
  }

  const admin = createSupabaseAdminClient();
  const [rpc, remindersRpc] = await Promise.all([
    admin.rpc("prune_old_read_notifications", { p_keep_days: 5 }),
    admin.rpc("dispatch_due_event_reminders"),
  ]);

  if (!rpc.error) {
    return NextResponse.json({
      ok: true,
      retentionDays: 5,
      mode: "rpc",
      result: rpc.data,
      remindersSent:
        !remindersRpc.error && typeof remindersRpc.data === "number"
          ? remindersRpc.data
          : 0,
    });
  }

  // Fallback before migration 0010 is applied: delete >5d individual notifications
  const cutoffIso = new Date(
    Date.now() - 5 * 24 * 60 * 60 * 1000
  ).toISOString();

  const { error: notifErr } = await admin
    .from("notifications")
    .delete()
    .lt("created_at", cutoffIso);

  if (notifErr) {
    return NextResponse.json(
      { error: `Cleanup failed: ${notifErr.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    retentionDays: 5,
    mode: "fallback_notifications_only",
    cutoffIso,
  });
}
