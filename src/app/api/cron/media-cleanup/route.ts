import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { redactCloudinarySecrets } from "@/lib/media/cloudinary-client";
import {
  getMediaCleanupHealthSnapshot,
  processMediaCleanupBatch,
  reconcileExpiredIntentsAndUnattachedCovers,
  type ReconcileAbandonedSummary,
} from "@/lib/media/media-cleanup";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_CLEANUP_BATCH_LIMIT = 25;
const DEFAULT_CLEANUP_BATCH_LIMIT = 15;
const DEFAULT_CLEANUP_MAX_RUNTIME_MS = 25_000;
const MAX_CLEANUP_MAX_RUNTIME_MS = 45_000;
const MIN_CLEANUP_MAX_RUNTIME_MS = 1_000;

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

function parseBoundedInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number
): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function noStoreJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function handleMediaCleanupRequest(request: Request) {
  const auth = isAuthorizedCronRequest(request);
  if (!auth.configured) {
    return noStoreJson(
      { error: "CRON_SECRET is not configured on the server." },
      503
    );
  }
  if (!auth.ok) {
    return noStoreJson({ error: "Unauthorized." }, 401);
  }
  if (!hasSupabaseServiceRole()) {
    return noStoreJson(
      { error: "SUPABASE_SERVICE_ROLE_KEY is not configured." },
      503
    );
  }

  const startedAt = Date.now();
  const url = new URL(request.url);
  const limit = parseBoundedInt(
    url.searchParams.get("limit"),
    DEFAULT_CLEANUP_BATCH_LIMIT,
    1,
    MAX_CLEANUP_BATCH_LIMIT
  );
  const maxRuntimeMs = parseBoundedInt(
    url.searchParams.get("maxRuntimeMs"),
    DEFAULT_CLEANUP_MAX_RUNTIME_MS,
    MIN_CLEANUP_MAX_RUNTIME_MS,
    MAX_CLEANUP_MAX_RUNTIME_MS
  );
  const reconcileParam = url.searchParams.get("reconcile");
  const shouldReconcile = reconcileParam !== "0" && reconcileParam !== "false";
  const includeDeadLetters = url.searchParams.get("inspect") === "dead_letter";
  const workerId = `media-cleanup-${crypto.randomUUID().slice(0, 8)}`;

  try {
    const admin = createSupabaseAdminClient();

    let intentReconciliation: ReconcileAbandonedSummary | null = null;
    if (shouldReconcile) {
      intentReconciliation = await reconcileExpiredIntentsAndUnattachedCovers(
        { intentGraceMinutes: 15, assetGraceHours: 24, limit },
        { admin }
      );
      if (!intentReconciliation.schemaReady) {
        return noStoreJson({
          ok: true,
          schemaReady: false,
          workerId,
          batchLimit: limit,
          maxRuntimeMs,
          intentReconciliation,
          batch: null,
          queueHealth: null,
          totalDurationMs: Math.max(0, Date.now() - startedAt),
        });
      }
    }

    const elapsedBeforeBatch = Date.now() - startedAt;
    const remainingBudgetMs = Math.max(
      MIN_CLEANUP_MAX_RUNTIME_MS,
      maxRuntimeMs - elapsedBeforeBatch
    );

    const batch = await processMediaCleanupBatch(
      {
        workerId,
        limit,
        leaseSeconds: 120,
        maxRuntimeMs: remainingBudgetMs,
      },
      { admin }
    );

    const queueHealth = await getMediaCleanupHealthSnapshot(admin, {
      includeDeadLetters,
    });

    return noStoreJson({
      ok: true,
      schemaReady: batch.schemaReady,
      workerId,
      batchLimit: limit,
      maxRuntimeMs,
      intentReconciliation,
      batch,
      queueHealth,
      totalDurationMs: Math.max(0, Date.now() - startedAt),
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Media cleanup worker failed.";
    return noStoreJson(
      { error: redactCloudinarySecrets(rawMsg).slice(0, 400) },
      500
    );
  }
}

/**
 * Protected internal cleanup worker endpoint invoked by an authenticated
 * scheduler (never exposed publicly or called from browser code).
 */
export async function GET(request: Request) {
  return handleMediaCleanupRequest(request);
}

export async function POST(request: Request) {
  return handleMediaCleanupRequest(request);
}
