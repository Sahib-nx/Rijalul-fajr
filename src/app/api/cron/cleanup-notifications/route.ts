import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  dispatchPendingPushOutbox,
  pollPendingExpoReceipts,
} from "@/lib/push/expo-push-service";

export const dynamic = "force-dynamic";

function isAuthorizedCronRequest(request: Request): {
  ok: boolean;
  configured: boolean;
} {
  const secret = process.env.CRON_SECRET?.trim();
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
 * Scheduled maintenance & push recovery cron endpoint.
 * Executes notification 5-day retention cleanup, due event reminder dispatch,
 * pending/failed push delivery retries, Expo receipt polling, and outbox pruning.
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

  const [pushDispatch, pushReceipts, outboxPrune] = await Promise.all([
    dispatchPendingPushOutbox({ maxBatches: 5, batchSize: 25 }),
    pollPendingExpoReceipts({ limit: 150 }),
    admin.rpc("prune_push_delivery_outbox", { p_keep_days: 14 }),
  ]);

  const errors: string[] = [];
  if (rpc.error) {
    errors.push(`prune_old_read_notifications: ${rpc.error.message}`);
  }
  if (remindersRpc.error) {
    errors.push(`dispatch_due_event_reminders: ${remindersRpc.error.message}`);
  }
  if (pushDispatch.dbErrors.length > 0) {
    errors.push(...pushDispatch.dbErrors);
  }
  if (pushReceipts.dbErrors.length > 0) {
    errors.push(...pushReceipts.dbErrors);
  }
  if (outboxPrune.error) {
    errors.push(`prune_push_delivery_outbox: ${outboxPrune.error.message}`);
  }

  if (errors.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        retentionDays: 5,
        errors,
        result: rpc.data ?? null,
        remindersSent:
          !remindersRpc.error && typeof remindersRpc.data === "number"
            ? remindersRpc.data
            : 0,
        pushDispatch,
        pushReceipts,
        outboxPruned:
          !outboxPrune.error && typeof outboxPrune.data === "number"
            ? outboxPrune.data
            : 0,
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      retentionDays: 5,
      mode: "rpc",
      result: rpc.data,
      remindersSent:
        typeof remindersRpc.data === "number" ? remindersRpc.data : 0,
      pushDispatch,
      pushReceipts,
      outboxPruned:
        typeof outboxPrune.data === "number" ? outboxPrune.data : 0,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
