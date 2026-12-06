import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { dispatchPendingPushOutbox } from "@/lib/push/expo-push-service";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

function timingSafeCompare(aStr: string, bStr: string): boolean {
  const a = Buffer.from(aStr, "utf8");
  const b = Buffer.from(bStr, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function authorizeWebhookRequest(request: Request): {
  ok: boolean;
  configured: boolean;
} {
  const webhookSecret = process.env.PUSH_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return { ok: false, configured: false };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  return {
    ok: timingSafeCompare(authHeader, `Bearer ${webhookSecret}`),
    configured: true,
  };
}

/**
 * Immediate push dispatch webhook endpoint.
 * Invoked by Supabase Database Webhook on `public.push_delivery_outbox` INSERT
 * authenticated via `Authorization: Bearer <PUSH_WEBHOOK_SECRET>`.
 * Deliberately skips Expo receipt polling to keep insert dispatch fast.
 */
export async function POST(request: Request) {
  const auth = authorizeWebhookRequest(request);
  if (!auth.configured) {
    return NextResponse.json(
      { error: "PUSH_WEBHOOK_SECRET is not configured on the server." },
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
    const dispatch = await dispatchPendingPushOutbox({
      maxBatches: 4,
      batchSize: 25,
    });

    if (dispatch.dbErrors.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "Push dispatch failed due to database error.",
          dispatch,
        },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      { ok: true, dispatch },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Internal push dispatch failed:", err);
    return NextResponse.json(
      { ok: false, error: "Push dispatch failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
