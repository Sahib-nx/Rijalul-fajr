import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveRequestSession } from "@/lib/auth/request-auth";
import {
  EXPO_PUSH_TOKEN_PATTERN,
} from "@/lib/push/expo-push-service";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

const registerPushTokenSchema = z.object({
  expoPushToken: z
    .string()
    .trim()
    .max(255)
    .regex(EXPO_PUSH_TOKEN_PATTERN, "Invalid Expo push token format."),
  platform: z.enum(["android", "ios", "web"]).optional().default("android"),
  deviceId: z.string().trim().max(128).optional().nullable(),
  appVersion: z.string().trim().max(40).optional().nullable(),
});

const unregisterPushTokenSchema = z.object({
  expoPushToken: z
    .string()
    .trim()
    .max(255)
    .regex(EXPO_PUSH_TOKEN_PATTERN)
    .optional(),
});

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

    if (auth.context.profile.status === "suspended") {
      return NextResponse.json(
        { error: "Account is not eligible for push registration." },
        { status: 403 }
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

    const parsed = registerPushTokenSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid push token payload.",
        },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const record = {
      profile_id: auth.context.userId,
      expo_push_token: parsed.data.expoPushToken,
      platform: parsed.data.platform,
      device_id: parsed.data.deviceId ?? null,
      app_version: parsed.data.appVersion ?? null,
      is_active: true,
      failure_count: 0,
      last_error: null,
      last_seen_at: nowIso,
    };

    if (hasSupabaseServiceRole()) {
      // Service role safely reassigns device token ownership if a different
      // member signs in on the same physical phone, strictly scoped to auth.uid.
      const admin = createSupabaseAdminClient();
      const { error } = await admin
        .from("push_tokens")
        .upsert(record, { onConflict: "expo_push_token" });

      if (error) {
        return NextResponse.json(
          { error: `Failed to register push token: ${error.message}` },
          { status: 500 }
        );
      }
    } else {
      const { error } = await auth.context.supabase
        .from("push_tokens")
        .upsert(record, { onConflict: "expo_push_token" });

      if (error) {
        return NextResponse.json(
          { error: `Failed to register push token: ${error.message}` },
          { status: 500 }
        );
      }
    }

    return NextResponse.json(
      { ok: true, registeredAt: nowIso },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Push token registration failed:", err);
    return NextResponse.json(
      { error: "Unable to register push token right now." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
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

    let token: string | undefined;
    try {
      const text = await request.text();
      if (text.trim()) {
        const parsed = unregisterPushTokenSchema.safeParse(JSON.parse(text));
        if (parsed.success) {
          token = parsed.data.expoPushToken;
        }
      }
    } catch {
      // Optional JSON body — treat empty/invalid delete body as deactivating by user
    }

    const db = hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : auth.context.supabase;

    let query = db
      .from("push_tokens")
      .update({ is_active: false })
      .eq("profile_id", auth.context.userId);

    if (token) {
      query = query.eq("expo_push_token", token);
    }

    const { error } = await query;
    if (error) {
      return NextResponse.json(
        { error: `Failed to deactivate push token: ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Push token deactivation failed:", err);
    return NextResponse.json(
      { error: "Unable to deactivate push token right now." },
      { status: 500 }
    );
  }
}
