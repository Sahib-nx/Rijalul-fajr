import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  CloudinaryConfigError,
  fetchCloudinaryUsageApi,
  getCloudinaryServerConfig,
  isCloudinaryConfigured,
  type RawCloudinaryUsageResponse,
} from "@/lib/media/cloudinary-client";
import type { CloudinaryUsageSnapshot, UserRole } from "@/lib/types/database";

export const USAGE_SOFT_TTL_SECONDS = 3600; // 60 min normal polling interval
export const USAGE_HARD_STALENESS_MS = 6 * 60 * 60 * 1000; // 6h fail-closed poll age limit
export const USAGE_PROVIDER_ROLLUP_LAG_HOURS = 48; // Provider daily rollup lag notice window
export const USAGE_WARNING_THRESHOLD_PERCENT = 80;
export const USAGE_BLOCK_THRESHOLD_PERCENT = 95;
export const MIN_OVERRIDE_REASON_LENGTH = 10;

export type UsageRefreshDecision =
  | "use_cached"
  | "rate_limit_deferred"
  | "wait_for_peer"
  | "perform_refresh";

interface ClaimRefreshRow {
  decision: UsageRefreshDecision;
  snapshot_id: string | null;
  fetched_at: string | null;
  provider_last_updated: string | null;
  credits_used_percent: number | null;
  credits_usage: number | null;
  credits_limit: number | null;
  rate_limit_remaining: number | null;
  rate_limit_reset_at: string | null;
}

export interface UsageDeps {
  admin?: SupabaseClient;
  fetchUsage?: typeof fetchCloudinaryUsageApi;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  getCloudName?: () => string;
}

export interface ParsedUsageSnapshotInput {
  cloud_name: string;
  plan: string | null;
  fetched_at: string;
  provider_last_updated: string | null;
  provider_date_requested: string | null;
  credits_usage: number | null;
  credits_limit: number | null;
  credits_used_percent: number | null;
  storage_usage_bytes: number | null;
  storage_credits_usage: number | null;
  bandwidth_usage_bytes: number | null;
  bandwidth_credits_usage: number | null;
  transformations_usage: number | null;
  transformations_credits_usage: number | null;
  objects_usage: number | null;
  impressions_usage: number | null;
  resources_count: number | null;
  derived_resources_count: number | null;
  requests_count: number | null;
  media_limits: Record<string, unknown> | null;
  rate_limit_allowed: number | null;
  rate_limit_remaining: number | null;
  rate_limit_reset_at: string | null;
  raw_payload: Record<string, unknown>;
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toIntOrNull(val: unknown): number | null {
  const n = toFiniteNumber(val);
  return n === null ? null : Math.trunc(n);
}

/**
 * Parses Cloudinary Usage API JSON verified in Phase 0:
 * - Only `credits` reports `limit` and `used_percent` on the Free plan.
 * - Sub-metrics (`storage`, `bandwidth`, `transformations`) return `usage` + `credits_usage`.
 * - `last_updated` reflects Cloudinary's daily rollup date, NOT real-time counters.
 */
export function parseCloudinaryUsagePayload(params: {
  cloudName: string;
  payload: RawCloudinaryUsageResponse;
  fetchedAtIso: string;
  rateLimitAllowed: number | null;
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
}): ParsedUsageSnapshotInput {
  const p = params.payload;
  const creditsUsage = toFiniteNumber(p.credits?.usage);
  const creditsLimit = toFiniteNumber(p.credits?.limit);
  let creditsUsedPercent = toFiniteNumber(p.credits?.used_percent);
  if (
    creditsUsedPercent === null &&
    creditsUsage !== null &&
    creditsLimit !== null &&
    creditsLimit > 0
  ) {
    creditsUsedPercent = Number(((creditsUsage / creditsLimit) * 100).toFixed(2));
  }

  const rawDate =
    typeof p.last_updated === "string" && /^\d{4}-\d{2}-\d{2}/.test(p.last_updated)
      ? p.last_updated.slice(0, 10)
      : null;

  return {
    cloud_name: params.cloudName,
    plan: typeof p.plan === "string" ? p.plan : null,
    fetched_at: params.fetchedAtIso,
    provider_last_updated: rawDate,
    provider_date_requested:
      typeof p.date_requested === "string" ? p.date_requested : null,
    credits_usage: creditsUsage,
    credits_limit: creditsLimit,
    credits_used_percent: creditsUsedPercent,
    storage_usage_bytes: toIntOrNull(p.storage?.usage),
    storage_credits_usage: toFiniteNumber(p.storage?.credits_usage),
    bandwidth_usage_bytes: toIntOrNull(p.bandwidth?.usage),
    bandwidth_credits_usage: toFiniteNumber(p.bandwidth?.credits_usage),
    transformations_usage: toIntOrNull(p.transformations?.usage),
    transformations_credits_usage: toFiniteNumber(
      p.transformations?.credits_usage
    ),
    objects_usage: toIntOrNull(p.objects?.usage),
    impressions_usage: toIntOrNull(p.impressions?.usage),
    resources_count: toIntOrNull(p.resources),
    derived_resources_count: toIntOrNull(p.derived_resources),
    requests_count: toIntOrNull(p.requests),
    media_limits:
      p.media_limits && typeof p.media_limits === "object"
        ? p.media_limits
        : null,
    rate_limit_allowed: params.rateLimitAllowed,
    rate_limit_remaining: params.rateLimitRemaining,
    rate_limit_reset_at: params.rateLimitResetAt,
    raw_payload: p as Record<string, unknown>,
  };
}

export interface VerifiedUsageResult {
  snapshot: CloudinaryUsageSnapshot | null;
  refreshed: boolean;
  source: "fresh_api" | "cached" | "stale_fallback" | "unavailable";
  errorMessage: string | null;
}

async function fetchSnapshotById(
  admin: SupabaseClient,
  snapshotId: string
): Promise<CloudinaryUsageSnapshot | null> {
  const { data, error } = await admin
    .from("cloudinary_usage_snapshots")
    .select("*")
    .eq("id", snapshotId)
    .maybeSingle();
  if (error || !data) return null;
  return data as CloudinaryUsageSnapshot;
}

async function fetchLatestSnapshot(
  admin: SupabaseClient,
  cloudName: string
): Promise<CloudinaryUsageSnapshot | null> {
  const { data, error } = await admin
    .from("cloudinary_usage_snapshots")
    .select("*")
    .eq("cloud_name", cloudName)
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data as CloudinaryUsageSnapshot;
}

/**
 * Coordinates cached & live Cloudinary `/usage` polling via transaction-scoped
 * PostgreSQL advisory lock leases (`claim_cloudinary_usage_refresh`). External HTTP
 * calls execute strictly outside DB transactions.
 */
export async function getVerifiedCloudinaryUsage(
  options?: { forceRefresh?: boolean; softTtlSeconds?: number },
  deps?: UsageDeps
): Promise<VerifiedUsageResult> {
  if (!deps?.getCloudName && !isCloudinaryConfigured()) {
    return {
      snapshot: null,
      refreshed: false,
      source: "unavailable",
      errorMessage: "Cloudinary server credentials are not configured.",
    };
  }
  if (!deps?.admin && !hasSupabaseServiceRole()) {
    return {
      snapshot: null,
      refreshed: false,
      source: "unavailable",
      errorMessage: "SUPABASE_SERVICE_ROLE_KEY is required for usage checks.",
    };
  }

  const cloudName = deps?.getCloudName
    ? deps.getCloudName()
    : getCloudinaryServerConfig().cloudName;
  const admin = deps?.admin ?? createSupabaseAdminClient();
  const fetchUsage = deps?.fetchUsage ?? fetchCloudinaryUsageApi;
  const nowFn = deps?.now ?? (() => new Date());
  const sleep =
    deps?.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const softTtl = options?.forceRefresh
    ? 0
    : (options?.softTtlSeconds ?? USAGE_SOFT_TTL_SECONDS);

  let claim: ClaimRefreshRow | null = null;
  if (!options?.forceRefresh) {
    const { data: claimRows, error: claimErr } = await admin.rpc(
      "claim_cloudinary_usage_refresh",
      {
        p_cloud_name: cloudName,
        p_soft_ttl_seconds: softTtl,
        p_lease_seconds: 15,
      }
    );

    if (claimErr) {
      const missingSchema =
        claimErr.code === "PGRST202" ||
        claimErr.code === "42883" ||
        /could not find the function|does not exist/i.test(
          claimErr.message ?? ""
        );
      if (missingSchema) {
        return {
          snapshot: null,
          refreshed: false,
          source: "unavailable",
          errorMessage:
            "Cloudinary usage telemetry tables are not installed yet; failing closed for nonessential image uploads.",
        };
      }
    } else if (Array.isArray(claimRows) && claimRows.length > 0) {
      claim = claimRows[0] as ClaimRefreshRow;
    }
  } else {
    // Explicit manual/promotion force check still honors rate-limit deferral if <50 remaining.
    const { data: claimRows } = await admin.rpc("claim_cloudinary_usage_refresh", {
      p_cloud_name: cloudName,
      p_soft_ttl_seconds: 60,
      p_lease_seconds: 15,
    });
    if (Array.isArray(claimRows) && claimRows.length > 0) {
      claim = claimRows[0] as ClaimRefreshRow;
    }
  }

  if (claim?.decision === "use_cached" && claim.snapshot_id) {
    const snap = await fetchSnapshotById(admin, claim.snapshot_id);
    if (snap) {
      return { snapshot: snap, refreshed: false, source: "cached", errorMessage: null };
    }
  }

  if (claim?.decision === "wait_for_peer") {
    for (let attempt = 0; attempt < 2; attempt++) {
      await sleep(350);
      const latest = await fetchLatestSnapshot(admin, cloudName);
      if (latest) {
        const ageMs = nowFn().getTime() - Date.parse(latest.fetched_at);
        if (ageMs <= USAGE_HARD_STALENESS_MS) {
          return {
            snapshot: latest,
            refreshed: false,
            source: "cached",
            errorMessage: null,
          };
        }
      }
    }
  }

  if (claim?.decision === "rate_limit_deferred") {
    const cached = claim.snapshot_id
      ? await fetchSnapshotById(admin, claim.snapshot_id)
      : await fetchLatestSnapshot(admin, cloudName);
    return {
      snapshot: cached,
      refreshed: false,
      source: cached ? "stale_fallback" : "unavailable",
      errorMessage: "Cloudinary Admin API rate-limit headroom reached; refresh deferred.",
    };
  }

  // Either claim === "perform_refresh", wait timed out, or RPC skipped.
  // Execute Cloudinary HTTP fetch strictly OUTSIDE DB locks/transactions.
  let rateRemaining: number | null = null;
  let rateResetAt: string | null = null;

  try {
    const usageRes = await fetchUsage(5000);
    rateRemaining = usageRes.rateLimitRemaining;
    rateResetAt = usageRes.rateLimitResetAt;

    const nowIso = nowFn().toISOString();
    const row = parseCloudinaryUsagePayload({
      cloudName,
      payload: usageRes.payload,
      fetchedAtIso: nowIso,
      rateLimitAllowed: usageRes.rateLimitAllowed,
      rateLimitRemaining: usageRes.rateLimitRemaining,
      rateLimitResetAt: usageRes.rateLimitResetAt,
    });

    const { data: inserted, error: insErr } = await admin
      .from("cloudinary_usage_snapshots")
      .insert(row)
      .select("*")
      .single();

    if (insErr || !inserted) {
      throw new Error(
        `Failed saving Cloudinary usage snapshot: ${insErr?.message ?? "unknown"}`
      );
    }

    return {
      snapshot: inserted as CloudinaryUsageSnapshot,
      refreshed: true,
      source: "fresh_api",
      errorMessage: null,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unable to query Cloudinary usage.";
    const fallback = claim?.snapshot_id
      ? await fetchSnapshotById(admin, claim.snapshot_id)
      : await fetchLatestSnapshot(admin, cloudName);

    return {
      snapshot: fallback,
      refreshed: false,
      source: fallback ? "stale_fallback" : "unavailable",
      errorMessage: message,
    };
  } finally {
    await admin.rpc("complete_cloudinary_usage_refresh", {
      p_cloud_name: cloudName,
      p_rate_limit_remaining: rateRemaining,
      p_rate_limit_reset_at: rateResetAt,
    });
  }
}

export type GuardedUploadOperation =
  | "member_pending_upload"
  | "member_post_promotion"
  | "curated_event_cover";

export interface UsageGuardDecision {
  allowed: boolean;
  blockedReason: string | null;
  warningMessage: string | null;
  usedOverride: boolean;
  snapshotId: string | null;
  creditsUsedPercent: number | null;
  fetchedAt: string | null;
  providerLastUpdated: string | null;
  telemetryStale: boolean;
  providerRollupDelayed: boolean;
}

/**
 * Evaluates whether a Cloudinary-backed upload/promotion is permitted under the
 * verified telemetry policy:
 * - Fail closed whenever telemetry is missing, `fetched_at` is older than 6 hours,
 *   or `credits_used_percent >= 95%` (or null).
 * - Separates server `fetched_at` from Cloudinary's daily `provider_last_updated`
 *   aggregation date (`fetched_at` freshness never implies real-time Cloudinary counters).
 * - Only `super_admin` on `curated_event_cover` may explicitly override with a valid
 *   `overrideReason` (audit-logged by the caller).
 */
export function evaluateCloudinaryUploadGuard(params: {
  usageResult: VerifiedUsageResult;
  operation: GuardedUploadOperation;
  actorRole?: UserRole;
  overrideUsageGuard?: boolean;
  overrideReason?: string;
  now?: Date;
}): UsageGuardDecision {
  const nowMs = (params.now ?? new Date()).getTime();
  const snap = params.usageResult.snapshot;

  if (!snap) {
    const reason =
      params.usageResult.errorMessage ||
      "Cloudinary usage telemetry is unavailable. Nonessential media uploads are temporarily paused.";

    if (canApplySuperAdminOverride(params)) {
      return {
        allowed: true,
        blockedReason: null,
        warningMessage: `Super-admin override active without fresh telemetry: ${reason}`,
        usedOverride: true,
        snapshotId: null,
        creditsUsedPercent: null,
        fetchedAt: null,
        providerLastUpdated: null,
        telemetryStale: true,
        providerRollupDelayed: true,
      };
    }

    return {
      allowed: false,
      blockedReason: reason,
      warningMessage: null,
      usedOverride: false,
      snapshotId: null,
      creditsUsedPercent: null,
      fetchedAt: null,
      providerLastUpdated: null,
      telemetryStale: true,
      providerRollupDelayed: true,
    };
  }

  const fetchedMs = Date.parse(snap.fetched_at);
  const pollAgeMs = Number.isFinite(fetchedMs)
    ? nowMs - fetchedMs
    : Number.POSITIVE_INFINITY;
  const telemetryStale = pollAgeMs > USAGE_HARD_STALENESS_MS;

  const providerMs = snap.provider_last_updated
    ? Date.parse(`${snap.provider_last_updated}T23:59:59Z`)
    : Number.NaN;
  const providerRollupDelayed =
    !Number.isFinite(providerMs) ||
    nowMs - providerMs > USAGE_PROVIDER_ROLLUP_LAG_HOURS * 60 * 60 * 1000;

  const creditsPct =
    snap.credits_used_percent !== null && Number.isFinite(Number(snap.credits_used_percent))
      ? Number(snap.credits_used_percent)
      : null;

  let warningMessage: string | null = null;
  if (providerRollupDelayed) {
    warningMessage =
      "Provider usage figures reflect Cloudinary's delayed daily aggregation rollup rather than real-time usage.";
  }

  const blockConditions: string[] = [];
  if (telemetryStale) {
    blockConditions.push(
      `Cloudinary usage snapshot is stale (last fetched ${snap.fetched_at}).`
    );
  }
  if (creditsPct === null) {
    blockConditions.push("Cloudinary credits_used_percent metric was missing.");
  } else if (creditsPct >= USAGE_BLOCK_THRESHOLD_PERCENT) {
    blockConditions.push(
      `Cloudinary credit usage reached ${creditsPct.toFixed(1)}% (limit ${USAGE_BLOCK_THRESHOLD_PERCENT}% safety threshold).`
    );
  }

  if (blockConditions.length > 0) {
    const blockedReason = blockConditions.join(" ");
    if (canApplySuperAdminOverride(params)) {
      return {
        allowed: true,
        blockedReason: null,
        warningMessage: `Super-admin override active: ${blockedReason}`,
        usedOverride: true,
        snapshotId: snap.id,
        creditsUsedPercent: creditsPct,
        fetchedAt: snap.fetched_at,
        providerLastUpdated: snap.provider_last_updated,
        telemetryStale,
        providerRollupDelayed,
      };
    }

    return {
      allowed: false,
      blockedReason,
      warningMessage: null,
      usedOverride: false,
      snapshotId: snap.id,
      creditsUsedPercent: creditsPct,
      fetchedAt: snap.fetched_at,
      providerLastUpdated: snap.provider_last_updated,
      telemetryStale,
      providerRollupDelayed,
    };
  }

  if (creditsPct !== null && creditsPct >= USAGE_WARNING_THRESHOLD_PERCENT) {
    warningMessage = `Cloudinary credit usage is at ${creditsPct.toFixed(1)}%.`;
  }

  return {
    allowed: true,
    blockedReason: null,
    warningMessage,
    usedOverride: false,
    snapshotId: snap.id,
    creditsUsedPercent: creditsPct,
    fetchedAt: snap.fetched_at,
    providerLastUpdated: snap.provider_last_updated,
    telemetryStale: false,
    providerRollupDelayed,
  };
}

function canApplySuperAdminOverride(params: {
  operation: GuardedUploadOperation;
  actorRole?: UserRole;
  overrideUsageGuard?: boolean;
  overrideReason?: string;
}): boolean {
  if (params.operation !== "curated_event_cover") return false;
  if (!params.overrideUsageGuard) return false;
  if (params.actorRole !== "super_admin") return false;
  if (!params.overrideReason || params.overrideReason.trim().length < MIN_OVERRIDE_REASON_LENGTH) {
    return false;
  }
  if (!isCloudinaryConfigured() && !hasSupabaseServiceRole()) {
    return false;
  }
  return true;
}

export function throwIfInvalidConfigError(err: unknown): boolean {
  return err instanceof CloudinaryConfigError;
}
