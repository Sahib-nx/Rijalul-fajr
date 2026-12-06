import "server-only";
import { after } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  dispatchPendingPushOutboxWithDeps,
  pollPendingExpoReceiptsWithDeps,
  type PushDispatchResult,
  type PushReceiptPollResult,
} from "@/lib/push/expo-push-core";

export {
  EXPO_PUSH_TOKEN_PATTERN,
  isValidExpoPushToken,
  sanitizePushPreviewText,
  type PushDispatchResult,
  type PushOutboxRow,
  type PushReceiptPollResult,
} from "@/lib/push/expo-push-core";

export async function dispatchPendingPushOutbox(options?: {
  maxBatches?: number;
  batchSize?: number;
}): Promise<PushDispatchResult> {
  if (!hasSupabaseServiceRole()) {
    return {
      claimed: 0,
      delivered: 0,
      partial: 0,
      skipped: 0,
      failed: 0,
      exhausted: 0,
      targetsSent: 0,
      targetsRetried: 0,
      tokensDeactivated: 0,
      configErrors: [],
      dbErrors: ["SUPABASE_SERVICE_ROLE_KEY is not configured."],
    };
  }

  const admin = createSupabaseAdminClient();
  return dispatchPendingPushOutboxWithDeps({ admin }, options);
}

export async function pollPendingExpoReceipts(options?: {
  limit?: number;
}): Promise<PushReceiptPollResult> {
  if (!hasSupabaseServiceRole()) {
    return {
      claimed: 0,
      okCount: 0,
      errorCount: 0,
      retriedTargets: 0,
      exhaustedCount: 0,
      unavailableCount: 0,
      expiredCount: 0,
      httpErrors: 0,
      tokensDeactivated: 0,
      configErrors: [],
      dbErrors: ["SUPABASE_SERVICE_ROLE_KEY is not configured."],
    };
  }

  const admin = createSupabaseAdminClient();
  return pollPendingExpoReceiptsWithDeps({ admin }, options);
}

/**
 * Schedules a non-blocking flush of due push notifications ONLY when running
 * inside an active Next.js request/Server Action lifecycle (`after()`).
 * Outside an active request lifecycle, unawaited promises are NOT spawned;
 * delivery is reliably handled by the Supabase INSERT webhook and scheduled
 * recovery endpoint.
 */
export function schedulePushOutboxFlush(): void {
  if (!hasSupabaseServiceRole()) return;

  try {
    after(async () => {
      try {
        const res = await dispatchPendingPushOutbox({
          maxBatches: 4,
          batchSize: 25,
        });
        if (res.dbErrors.length > 0) {
          console.error(
            "Background push dispatch encountered DB errors:",
            res.dbErrors
          );
        }
      } catch (err) {
        console.error("Background push dispatch error:", err);
      }
    });
  } catch {
    // Outside an active Next.js request context: rely on the Supabase
    // push_delivery_outbox INSERT webhook and scheduled recovery.
  }
}
