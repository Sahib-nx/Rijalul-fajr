import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  dispatchPendingPushOutbox,
  pollPendingExpoReceipts,
} from "@/lib/push/expo-push-service";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

function timingSafeCompare(aStr: string, bStr: string): boolean {
  const a = Buffer.from(aStr, "utf8");
  const b = Buffer.from(bStr, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function authorizeRecoveryRequest(request: Request): {
  ok: boolean;
  configured: boolean;
} {
  const secrets = [
    process.env.CRON_SECRET?.trim(),
    process.env.PUSH_WEBHOOK_SECRET?.trim(),
  ].filter((s): s is string => Boolean(s));

  if (secrets.length === 0) {
    return { ok: false, configured: false };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  for (const secret of secrets) {
    if (timingSafeCompare(authHeader, `Bearer ${secret}`)) {
      return { ok: true, configured: true };
    }
  }

  return { ok: false, configured: true };
}

async function handleRecovery(request: Request) {
  const auth = authorizeRecoveryRequest(request);
  if (!auth.configured) {
    return NextResponse.json(
      { error: "CRON_SECRET or PUSH_WEBHOOK_SECRET must be configured." },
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

  try {
    const admin = createSupabaseAdminClient();
    const [dispatch, receipts, remindersRpc] = await Promise.all([
      dispatchPendingPushOutbox({ maxBatches: 5, batchSize: 25 }),
      pollPendingExpoReceipts({ limit: 150 }),
      admin.rpc("dispatch_due_event_reminders"),
    ]);

    const errors: string[] = [
      ...dispatch.dbErrors,
      ...receipts.dbErrors,
      ...(remindersRpc.error
        ? [`dispatch_due_event_reminders: ${remindersRpc.error.message}`]
        : []),
    ];

    if (errors.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          errors,
          dispatch,
          receipts,
        },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        remindersSent:
          typeof remindersRpc.data === "number" ? remindersRpc.data : 0,
        dispatch,
        receipts,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Push recovery worker failed:", err);
    return NextResponse.json(
      { ok: false, error: "Push recovery execution failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function GET(request: Request) {
  return handleRecovery(request);
}

export async function POST(request: Request) {
  return handleRecovery(request);
}
