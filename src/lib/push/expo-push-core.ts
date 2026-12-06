import type { SupabaseClient } from "@supabase/supabase-js";

export const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_PUSH_RECEIPTS_URL =
  "https://exp.host/--/api/v2/push/getReceipts";
export const EXPO_CHUNK_SIZE = 100;
export const DEFAULT_QUERY_PAGE_SIZE = 500;
export const EXPO_TIMEOUT_MS = 10_000;
export const MAX_SEED_ATTEMPTS = 5;
export const MAX_TARGET_ATTEMPTS = 5;
export const MAX_RECEIPT_ATTEMPTS = 6;
export const RECEIPT_INITIAL_DELAY_MS = 15 * 60 * 1000;
export const RECEIPT_EXPIRY_MS = 24 * 60 * 60 * 1000;

export const EXPO_PUSH_TOKEN_PATTERN =
  /^(Exponent|Expo)PushToken\[[A-Za-z0-9\-_+=./:]+\]$/;

/**
 * Delivery guarantee: at-least-once per active registered device token.
 * Each `(outbox_id, expo_push_token)` target is seeded idempotently and
 * tracked independently so successful devices are not resent when other devices
 * fail, while transient network/HTTP uncertainties after an accepted send can
 * result in a repeat delivery rather than silent loss. Android tap handlers
 * safely tolerate duplicate deliveries via idempotent read-marking.
 */
export interface PushOutboxRow {
  id: string;
  source_table: "notifications" | "broadcast_notifications";
  source_id: string;
  recipient_id: string | null;
  chapter_id: string | null;
  excluded_actor_id: string | null;
  notification_type: string;
  title: string;
  body: string;
  link_url: string | null;
  channel_id: string;
  payload: Record<string, unknown> | null;
  status: string;
  attempts: number;
  seed_attempts?: number;
  targets_seeded?: boolean;
  targets_total?: number;
  targeted_tokens: number;
  sent_count: number;
  failed_count: number;
  expo_ticket_ids: Array<string | { id: string; token: string }>;
  receipts_checked_at: string | null;
  last_error: string | null;
  last_error_code?: string | null;
  next_attempt_at: string;
  processed_at: string | null;
  created_at: string;
}

export interface PushTargetRow {
  id: string;
  outbox_id: string;
  profile_id: string | null;
  push_token_id: string | null;
  expo_push_token: string;
  status:
    | "pending"
    | "processing"
    | "sent"
    | "failed"
    | "exhausted"
    | "cancelled";
  attempts: number;
  expo_ticket_id: string | null;
  ticket_status: string | null;
  receipt_status: "pending" | "ok" | "error" | "unavailable" | "expired";
  receipt_attempts: number;
  receipt_checked_at: string | null;
  next_receipt_check_at: string | null;
  error_code: string | null;
  last_error: string | null;
  next_attempt_at: string;
  sent_at: string | null;
  created_at: string;
}

export interface PushTokenRow {
  id: string;
  profile_id: string;
  expo_push_token: string;
  platform: string;
  failure_count: number;
}

export interface ExpoPushMessage {
  to: string;
  sound: "default";
  title: string;
  body: string;
  data: Record<string, unknown>;
  channelId: string;
  priority: "high";
}

export interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: {
    error?: string;
  };
}

export interface ExpoReceipt {
  status: "ok" | "error";
  message?: string;
  details?: {
    error?: string;
  };
}

export interface PushDispatchResult {
  claimed: number;
  delivered: number;
  partial: number;
  skipped: number;
  failed: number;
  exhausted: number;
  targetsSent: number;
  targetsRetried: number;
  tokensDeactivated: number;
  configErrors: string[];
  dbErrors: string[];
}

export interface PushReceiptPollResult {
  claimed: number;
  okCount: number;
  errorCount: number;
  retriedTargets: number;
  exhaustedCount: number;
  unavailableCount: number;
  expiredCount: number;
  httpErrors: number;
  tokensDeactivated: number;
  configErrors: string[];
  dbErrors: string[];
}

export interface PushCoreDeps {
  admin: SupabaseClient;
  fetchImpl?: typeof fetch;
  pageSize?: number;
  now?: () => number;
  expoAccessToken?: string | null;
}

export interface ErrorClassification {
  kind:
    | "device_not_registered"
    | "invalid_credentials"
    | "transient"
    | "permanent_payload";
  deactivateToken: boolean;
  retryable: boolean;
  configAlert: boolean;
}

export function isValidExpoPushToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.length <= 255 &&
    EXPO_PUSH_TOKEN_PATTERN.test(token.trim())
  );
}

export function sanitizePushPreviewText(
  notificationType: string,
  body: string
): string {
  const raw = body ?? "";
  if (notificationType === "contact_message") {
    return raw.replace(/\s*\([^)]*@[^)]*\)/g, "").trim().slice(0, 240);
  }
  return raw.slice(0, 240);
}

export function computeBackoffSeconds(attemptNumber: number): number {
  const schedule = [30, 120, 600, 1800];
  return (
    schedule[Math.min(Math.max(attemptNumber - 1, 0), schedule.length - 1)] ??
    1800
  );
}

export function computeReceiptBackoffSeconds(receiptAttempts: number): number {
  const schedule = [300, 900, 1800, 3600, 7200];
  return (
    schedule[
      Math.min(Math.max(receiptAttempts - 1, 0), schedule.length - 1)
    ] ?? 7200
  );
}

export function classifyExpoTicketError(
  errorCode: string | undefined,
  httpStatus?: number
): ErrorClassification {
  if (errorCode === "DeviceNotRegistered") {
    return {
      kind: "device_not_registered",
      deactivateToken: true,
      retryable: false,
      configAlert: false,
    };
  }

  if (
    errorCode === "InvalidCredentials" ||
    errorCode === "MismatchSenderId"
  ) {
    return {
      kind: "invalid_credentials",
      deactivateToken: false,
      retryable: errorCode === "InvalidCredentials",
      configAlert: true,
    };
  }

  if (
    errorCode === "MessageRateExceeded" ||
    httpStatus === 429 ||
    (httpStatus !== undefined && httpStatus >= 500) ||
    errorCode === "NetworkError" ||
    errorCode === "MissingTicket"
  ) {
    return {
      kind: "transient",
      deactivateToken: false,
      retryable: true,
      configAlert: false,
    };
  }

  if (
    errorCode === "MessageTooBig" ||
    (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500)
  ) {
    return {
      kind: "permanent_payload",
      deactivateToken: false,
      retryable: false,
      configAlert: false,
    };
  }

  return {
    kind: "transient",
    deactivateToken: false,
    retryable: true,
    configAlert: false,
  };
}

function getExpoHeaders(explicitToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const accessToken =
    explicitToken !== undefined
      ? explicitToken?.trim()
      : process.env.EXPO_ACCESS_TOKEN?.trim();
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

/**
 * Resolves all eligible recipient profile IDs for an outbox entry using
 * keyset-paginated queries and explicit Supabase error handling.
 * Throws on any Supabase query error so failed lookups retry safely.
 */
export async function resolveTargetProfileIds(
  admin: SupabaseClient,
  row: PushOutboxRow,
  options?: { pageSize?: number }
): Promise<string[]> {
  const pageSize = Math.max(
    1,
    Math.min(options?.pageSize ?? DEFAULT_QUERY_PAGE_SIZE, 1000)
  );

  if (row.source_table === "notifications") {
    return row.recipient_id ? [row.recipient_id] : [];
  }

  const { data: broadcastMeta, error: broadcastErr } = await admin
    .from("broadcast_notifications")
    .select("created_at")
    .eq("id", row.source_id)
    .maybeSingle();

  if (broadcastErr) {
    throw new Error(
      `Failed reading broadcast metadata: ${broadcastErr.message}`
    );
  }

  const broadcastCreatedAt =
    (broadcastMeta?.created_at as string | undefined) ?? row.created_at;

  const eligibleSet = new Set<string>();

  if (row.chapter_id) {
    const memberIds: string[] = [];
    const seenMembers = new Set<string>();
    let memberCursor: string | null = null;

    while (true) {
      let query = admin
        .from("chapter_members")
        .select("id, profile_id")
        .eq("chapter_id", row.chapter_id)
        .order("id", { ascending: true })
        .limit(pageSize);

      if (memberCursor) {
        query = query.gt("id", memberCursor);
      }

      const { data: memberPage, error: memberErr } = await query;
      if (memberErr) {
        throw new Error(
          `Failed paginating chapter_members: ${memberErr.message}`
        );
      }

      const rows = (memberPage ?? []) as Array<{
        id: string;
        profile_id: string;
      }>;
      if (rows.length === 0) break;

      for (const m of rows) {
        if (
          m.profile_id &&
          m.profile_id !== row.excluded_actor_id &&
          !seenMembers.has(m.profile_id)
        ) {
          seenMembers.add(m.profile_id);
          memberIds.push(m.profile_id);
        }
      }

      if (rows.length < pageSize) break;
      memberCursor = rows[rows.length - 1]!.id;
    }

    if (memberIds.length === 0) {
      return [];
    }

    const chunkSize = Math.min(pageSize, 100);
    for (let i = 0; i < memberIds.length; i += chunkSize) {
      const idChunk = memberIds.slice(i, i + chunkSize);
      const { data: profileRows, error: profileErr } = await admin
        .from("profiles")
        .select("id")
        .in("id", idChunk)
        .eq("status", "active")
        .neq("role", "visitor")
        .lte("created_at", broadcastCreatedAt);

      if (profileErr) {
        throw new Error(
          `Failed verifying chapter recipient profiles: ${profileErr.message}`
        );
      }

      for (const p of (profileRows ?? []) as Array<{ id: string }>) {
        if (p.id && p.id !== row.excluded_actor_id) {
          eligibleSet.add(p.id);
        }
      }
    }

    return [...eligibleSet];
  }

  let profileCursor: string | null = null;
  while (true) {
    let query = admin
      .from("profiles")
      .select("id")
      .eq("status", "active")
      .neq("role", "visitor")
      .lte("created_at", broadcastCreatedAt)
      .order("id", { ascending: true })
      .limit(pageSize);

    if (profileCursor) {
      query = query.gt("id", profileCursor);
    }

    const { data: profilePage, error: profileErr } = await query;
    if (profileErr) {
      throw new Error(
        `Failed paginating global recipient profiles: ${profileErr.message}`
      );
    }

    const rows = (profilePage ?? []) as Array<{ id: string }>;
    if (rows.length === 0) break;

    for (const p of rows) {
      if (p.id && p.id !== row.excluded_actor_id) {
        eligibleSet.add(p.id);
      }
    }

    if (rows.length < pageSize) break;
    profileCursor = rows[rows.length - 1]!.id;
  }

  return [...eligibleSet];
}

/**
 * Fetches all active valid Expo push tokens across all devices owned by the
 * given profile IDs, using chunked keyset pagination and explicit error checks.
 */
export async function fetchActiveTokensForProfiles(
  admin: SupabaseClient,
  profileIds: string[],
  options?: { pageSize?: number }
): Promise<PushTokenRow[]> {
  if (profileIds.length === 0) return [];

  const pageSize = Math.max(
    1,
    Math.min(options?.pageSize ?? DEFAULT_QUERY_PAGE_SIZE, 1000)
  );
  const uniqueIds = [...new Set(profileIds)];
  const tokens: PushTokenRow[] = [];
  const seenTokenStrings = new Set<string>();

  const profileChunkSize = Math.min(pageSize, 100);
  for (let i = 0; i < uniqueIds.length; i += profileChunkSize) {
    const profileChunk = uniqueIds.slice(i, i + profileChunkSize);
    let tokenCursor: string | null = null;

    while (true) {
      let query = admin
        .from("push_tokens")
        .select("id, profile_id, expo_push_token, platform, failure_count")
        .in("profile_id", profileChunk)
        .eq("is_active", true)
        .order("id", { ascending: true })
        .limit(pageSize);

      if (tokenCursor) {
        query = query.gt("id", tokenCursor);
      }

      const { data, error } = await query;
      if (error) {
        throw new Error(`Failed querying push_tokens: ${error.message}`);
      }

      const rows = (data ?? []) as PushTokenRow[];
      if (rows.length === 0) break;

      for (const row of rows) {
        if (
          isValidExpoPushToken(row.expo_push_token) &&
          !seenTokenStrings.has(row.expo_push_token)
        ) {
          seenTokenStrings.add(row.expo_push_token);
          tokens.push(row);
        }
      }

      if (rows.length < pageSize) break;
      tokenCursor = rows[rows.length - 1]!.id;
    }
  }

  return tokens;
}

async function deactivatePushTokens(
  admin: SupabaseClient,
  tokenStrings: string[],
  reason: string
): Promise<number> {
  const unique = [...new Set(tokenStrings.filter(Boolean))];
  if (unique.length === 0) return 0;

  const { data, error } = await admin
    .from("push_tokens")
    .update({
      is_active: false,
      last_error: reason.slice(0, 200),
    })
    .in("expo_push_token", unique)
    .eq("is_active", true)
    .select("id");

  if (error) {
    throw new Error(`Failed deactivating push tokens: ${error.message}`);
  }

  return Array.isArray(data) ? data.length : 0;
}

async function sendExpoPushMessages(
  messages: ExpoPushMessage[],
  fetchImpl: typeof fetch,
  expoAccessToken?: string | null
): Promise<{
  tickets: Array<ExpoTicket | undefined>;
  httpStatus?: number;
  httpError?: string;
  httpErrorCode?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXPO_TIMEOUT_MS);

  try {
    const response = await fetchImpl(EXPO_PUSH_SEND_URL, {
      method: "POST",
      headers: getExpoHeaders(expoAccessToken),
      body: JSON.stringify(messages),
      signal: controller.signal,
    });

    const json = (await response.json().catch(() => null)) as {
      data?: ExpoTicket[];
      errors?: Array<{ code?: string; message?: string }>;
    } | null;

    if (!response.ok) {
      const apiCode = json?.errors?.[0]?.code;
      const apiMsg =
        json?.errors?.[0]?.message ??
        `Expo Push API returned HTTP ${response.status}`;
      return {
        tickets: [],
        httpStatus: response.status,
        httpError: apiMsg,
        httpErrorCode: apiCode ?? `Http${response.status}`,
      };
    }

    if (!Array.isArray(json?.data)) {
      return {
        tickets: [],
        httpStatus: response.status,
        httpError: "Expo Push API returned malformed ticket response.",
        httpErrorCode: "MalformedResponse",
      };
    }

    return {
      tickets: json.data,
      httpStatus: response.status,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Network error calling Expo Push API";
    return {
      tickets: [],
      httpError: message,
      httpErrorCode: "NetworkError",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function seedTargetsIfNeeded(
  admin: SupabaseClient,
  row: PushOutboxRow,
  pageSize: number,
  nowMs: number
): Promise<{ totalSeeded: number }> {
  if (row.targets_seeded) {
    return { totalSeeded: row.targets_total ?? row.targeted_tokens ?? 0 };
  }

  const profileIds = await resolveTargetProfileIds(admin, row, { pageSize });
  const tokens = await fetchActiveTokensForProfiles(admin, profileIds, {
    pageSize,
  });

  if (tokens.length === 0) {
    const nowIso = new Date(nowMs).toISOString();
    const { error: skipErr } = await admin
      .from("push_delivery_outbox")
      .update({
        status: "skipped",
        targets_seeded: true,
        targets_total: 0,
        targeted_tokens: 0,
        sent_count: 0,
        failed_count: 0,
        last_error: null,
        last_error_code: null,
        processed_at: nowIso,
      })
      .eq("id", row.id);

    if (skipErr) {
      throw new Error(`Failed marking unseeded outbox skipped: ${skipErr.message}`);
    }
    return { totalSeeded: 0 };
  }

  const targetRows = tokens.map((tokenRow) => ({
    outbox_id: row.id,
    profile_id: tokenRow.profile_id,
    push_token_id: tokenRow.id,
    expo_push_token: tokenRow.expo_push_token,
    status: "pending",
    attempts: 0,
    receipt_status: "pending",
    next_attempt_at: new Date(nowMs).toISOString(),
  }));

  const insertChunkSize = 200;
  for (let i = 0; i < targetRows.length; i += insertChunkSize) {
    const { error: upsertErr } = await admin
      .from("push_delivery_targets")
      .upsert(targetRows.slice(i, i + insertChunkSize), {
        onConflict: "outbox_id,expo_push_token",
        ignoreDuplicates: true,
      });

    if (upsertErr) {
      throw new Error(
        `Failed seeding push_delivery_targets: ${upsertErr.message}`
      );
    }
  }

  const { error: markErr } = await admin
    .from("push_delivery_outbox")
    .update({
      targets_seeded: true,
      targets_total: tokens.length,
      targeted_tokens: tokens.length,
    })
    .eq("id", row.id);

  if (markErr) {
    throw new Error(`Failed updating outbox seeded state: ${markErr.message}`);
  }

  return { totalSeeded: tokens.length };
}

export async function summarizeOutboxRowFromTargets(
  admin: SupabaseClient,
  outboxId: string,
  nowMs: number,
  pageSize: number
): Promise<{
  status: "sent" | "partial" | "skipped" | "failed" | "exhausted" | "retry_pending";
  total: number;
  sent: number;
  failedOrExhausted: number;
  retryable: number;
  exhausted: number;
}> {
  let total = 0;
  let sent = 0;
  let retryable = 0;
  let exhausted = 0;
  let cancelled = 0;
  let earliestNextAttemptMs: number | null = null;
  let lastError: string | null = null;
  let lastErrorCode: string | null = null;
  const ticketRefs: Array<{ id: string; token: string }> = [];

  let cursor: string | null = null;
  while (true) {
    let query = admin
      .from("push_delivery_targets")
      .select(
        "id, expo_push_token, status, expo_ticket_id, error_code, last_error, next_attempt_at"
      )
      .eq("outbox_id", outboxId)
      .order("id", { ascending: true })
      .limit(pageSize);

    if (cursor) {
      query = query.gt("id", cursor);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`Failed reading push_delivery_targets: ${error.message}`);
    }

    const rows = (data ?? []) as Array<{
      id: string;
      expo_push_token: string;
      status: PushTargetRow["status"];
      expo_ticket_id: string | null;
      error_code: string | null;
      last_error: string | null;
      next_attempt_at: string;
    }>;
    if (rows.length === 0) break;

    for (const t of rows) {
      total += 1;
      if (t.status === "sent") {
        sent += 1;
        if (t.expo_ticket_id) {
          ticketRefs.push({ id: t.expo_ticket_id, token: t.expo_push_token });
        }
      } else if (
        t.status === "pending" ||
        t.status === "processing" ||
        t.status === "failed"
      ) {
        retryable += 1;
        const ts = Date.parse(t.next_attempt_at);
        if (Number.isFinite(ts)) {
          earliestNextAttemptMs =
            earliestNextAttemptMs === null
              ? ts
              : Math.min(earliestNextAttemptMs, ts);
        }
        if (t.last_error) lastError = t.last_error;
        if (t.error_code) lastErrorCode = t.error_code;
      } else if (t.status === "exhausted") {
        exhausted += 1;
        if (t.last_error) lastError = t.last_error;
        if (t.error_code) lastErrorCode = t.error_code;
      } else if (t.status === "cancelled") {
        cancelled += 1;
        if (t.last_error) lastError = t.last_error;
        if (t.error_code) lastErrorCode = t.error_code;
      }
    }

    if (rows.length < pageSize) break;
    cursor = rows[rows.length - 1]!.id;
  }

  const nowIso = new Date(nowMs).toISOString();
  const failedOrExhausted = retryable + exhausted + cancelled;

  let outboxStatus:
    | "sent"
    | "partial"
    | "skipped"
    | "failed"
    | "exhausted"
    | "retry_pending";

  if (total === 0) {
    outboxStatus = "skipped";
  } else if (sent === total) {
    outboxStatus = "sent";
  } else if (sent > 0) {
    outboxStatus = "partial";
  } else if (retryable > 0) {
    outboxStatus = "retry_pending";
  } else if (exhausted > 0) {
    outboxStatus = "exhausted";
  } else {
    // All remaining targets were unregistered (`cancelled`)
    outboxStatus = "skipped";
  }

  const { error: updateErr } = await admin
    .from("push_delivery_outbox")
    .update({
      status: outboxStatus,
      targeted_tokens: total,
      targets_total: total,
      sent_count: sent,
      failed_count: failedOrExhausted,
      expo_ticket_ids: ticketRefs.slice(0, 500),
      last_error:
        outboxStatus === "sent" ? null : lastError?.slice(0, 240) ?? null,
      last_error_code: outboxStatus === "sent" ? null : lastErrorCode,
      next_attempt_at:
        retryable > 0 && earliestNextAttemptMs !== null
          ? new Date(earliestNextAttemptMs).toISOString()
          : nowIso,
      processed_at: retryable === 0 ? nowIso : null,
    })
    .eq("id", outboxId);

  if (updateErr) {
    throw new Error(`Failed updating push_delivery_outbox: ${updateErr.message}`);
  }

  return {
    status: outboxStatus,
    total,
    sent,
    failedOrExhausted,
    retryable,
    exhausted,
  };
}

async function updateTargetOutcome(
  admin: SupabaseClient,
  targetId: string,
  fields: Record<string, unknown>
): Promise<void> {
  const { error } = await admin
    .from("push_delivery_targets")
    .update(fields)
    .eq("id", targetId);

  if (error) {
    throw new Error(`Failed updating push_delivery_targets: ${error.message}`);
  }
}

async function persistTargetOutcomeSafely(
  admin: SupabaseClient,
  targetId: string,
  fields: Record<string, unknown>,
  dbErrors: string[]
): Promise<boolean> {
  try {
    await updateTargetOutcome(admin, targetId, fields);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[PUSH DB ERROR] ${msg}`);
    dbErrors.push(msg);
    return false;
  }
}

async function processOutboxRowWithDeps(
  deps: PushCoreDeps,
  row: PushOutboxRow
): Promise<{
  outcome: "delivered" | "partial" | "skipped" | "failed" | "exhausted";
  targetsSent: number;
  targetsRetried: number;
  tokensDeactivated: number;
  configErrors: string[];
  dbErrors: string[];
}> {
  const admin = deps.admin;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const pageSize = deps.pageSize ?? DEFAULT_QUERY_PAGE_SIZE;
  const nowMs = deps.now ? deps.now() : Date.now();
  const configErrors: string[] = [];
  const dbErrors: string[] = [];
  let targetsSent = 0;
  let targetsRetried = 0;
  let tokensDeactivated = 0;
  let seededCompleted = Boolean(row.targets_seeded);

  try {
    const { totalSeeded } = await seedTargetsIfNeeded(
      admin,
      row,
      pageSize,
      nowMs
    );
    seededCompleted = true;

    if (totalSeeded === 0) {
      return {
        outcome: "skipped",
        targetsSent: 0,
        targetsRetried: 0,
        tokensDeactivated: 0,
        configErrors,
        dbErrors,
      };
    }

    const basePayload =
      row.payload && typeof row.payload === "object" ? row.payload : {};
    const sanitizedBody = sanitizePushPreviewText(
      row.notification_type,
      row.body
    );

    while (true) {
      const { data: claimedTargets, error: claimTargetsErr } = await admin.rpc(
        "claim_pending_push_targets",
        { p_outbox_id: row.id, p_batch_size: EXPO_CHUNK_SIZE }
      );

      if (claimTargetsErr) {
        throw new Error(
          `Failed claiming push targets: ${claimTargetsErr.message}`
        );
      }

      const targets = (claimedTargets ?? []) as PushTargetRow[];
      if (targets.length === 0) break;

      const messages: ExpoPushMessage[] = targets.map((target) => ({
        to: target.expo_push_token,
        sound: "default",
        title: row.title,
        body: sanitizedBody,
        channelId: row.channel_id || "default",
        priority: "high",
        data: {
          ...basePayload,
          notificationId: row.source_id,
          sourceTable: row.source_table,
          type: row.notification_type,
          linkUrl: row.link_url,
          channelId: row.channel_id || "default",
          ...(row.source_table === "notifications" && row.recipient_id
            ? { recipientId: row.recipient_id }
            : {}),
        },
      }));

      const res = await sendExpoPushMessages(
        messages,
        fetchImpl,
        deps.expoAccessToken
      );

      if (res.httpError) {
        const classification = classifyExpoTicketError(
          res.httpErrorCode,
          res.httpStatus
        );
        if (classification.configAlert) {
          const alertMsg = `[PUSH CONFIG ERROR] Expo Push HTTP error (${res.httpErrorCode ?? "unknown"}): ${res.httpError}`;
          console.error(alertMsg);
          configErrors.push(alertMsg);
        }

        for (const target of targets) {
          const canRetry =
            classification.retryable && target.attempts < MAX_TARGET_ATTEMPTS;
          const nextAttemptIso = new Date(
            nowMs + computeBackoffSeconds(target.attempts) * 1000
          ).toISOString();

          const updated = await persistTargetOutcomeSafely(
            admin,
            target.id,
            {
              status: canRetry ? "failed" : "exhausted",
              error_code: res.httpErrorCode ?? "HttpError",
              last_error: res.httpError.slice(0, 240),
              next_attempt_at: nextAttemptIso,
            },
            dbErrors
          );
          if (updated && canRetry) {
            targetsRetried += 1;
          }
        }
        continue;
      }

      const pendingDeactivations: Array<{
        target: PushTargetRow;
        errCode: string;
        errMessage: string;
      }> = [];

      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i]!;
        const ticket = res.tickets[i];

        if (!ticket) {
          const canRetry = target.attempts < MAX_TARGET_ATTEMPTS;
          const updated = await persistTargetOutcomeSafely(
            admin,
            target.id,
            {
              status: canRetry ? "failed" : "exhausted",
              ticket_status: "missing",
              error_code: "MissingTicket",
              last_error: "Expo returned fewer tickets than messages sent.",
              next_attempt_at: new Date(
                nowMs + computeBackoffSeconds(target.attempts) * 1000
              ).toISOString(),
            },
            dbErrors
          );
          if (updated && canRetry) targetsRetried += 1;
          continue;
        }

        if (ticket.status === "ok") {
          const sentIso = new Date(nowMs).toISOString();
          const updated = await persistTargetOutcomeSafely(
            admin,
            target.id,
            {
              status: "sent",
              expo_ticket_id: ticket.id ?? null,
              ticket_status: "ok",
              receipt_status: ticket.id ? "pending" : "ok",
              receipt_checked_at: ticket.id ? null : sentIso,
              next_receipt_check_at: ticket.id
                ? new Date(nowMs + RECEIPT_INITIAL_DELAY_MS).toISOString()
                : null,
              error_code: null,
              last_error: null,
              sent_at: sentIso,
            },
            dbErrors
          );
          if (updated) {
            targetsSent += 1;
          }
          continue;
        }

        const errCode = ticket.details?.error ?? "ExpoTicketError";
        const errMessage = ticket.message ?? errCode;
        const classification = classifyExpoTicketError(errCode);

        if (classification.configAlert) {
          const alertMsg = `[PUSH CONFIG ERROR] Expo ticket returned ${errCode}: ${errMessage}. Verify FCM V1 credentials in EAS.`;
          console.error(alertMsg);
          configErrors.push(alertMsg);
        }

        if (classification.deactivateToken) {
          // Defer marking target terminal until token deactivation commits.
          pendingDeactivations.push({ target, errCode, errMessage });
          continue;
        }

        const canRetry =
          classification.retryable && target.attempts < MAX_TARGET_ATTEMPTS;
        const updated = await persistTargetOutcomeSafely(
          admin,
          target.id,
          {
            status: canRetry ? "failed" : "exhausted",
            ticket_status: "error",
            error_code: errCode,
            last_error: errMessage.slice(0, 240),
            next_attempt_at: new Date(
              nowMs + computeBackoffSeconds(target.attempts) * 1000
            ).toISOString(),
          },
          dbErrors
        );
        if (updated && canRetry) {
          targetsRetried += 1;
        }
      }

      if (pendingDeactivations.length > 0) {
        try {
          tokensDeactivated += await deactivatePushTokens(
            admin,
            pendingDeactivations.map((d) => d.target.expo_push_token),
            "DeviceNotRegistered"
          );

          for (const item of pendingDeactivations) {
            await persistTargetOutcomeSafely(
              admin,
              item.target.id,
              {
                status: "cancelled",
                ticket_status: "error",
                error_code: item.errCode,
                last_error: item.errMessage.slice(0, 240),
              },
              dbErrors
            );
          }
        } catch (deactErr) {
          const msg =
            deactErr instanceof Error ? deactErr.message : String(deactErr);
          console.error(`[PUSH DB ERROR] ${msg}`);
          dbErrors.push(msg);
          // Targets remain in `processing` and recover on stale lease so
          // token deactivation is never silently dropped.
        }
      }

      if (targets.length < EXPO_CHUNK_SIZE) break;
    }

    const summary = await summarizeOutboxRowFromTargets(
      admin,
      row.id,
      nowMs,
      pageSize
    );

    const mappedOutcome =
      summary.status === "sent"
        ? "delivered"
        : summary.status === "partial"
        ? "partial"
        : summary.status === "exhausted"
        ? "exhausted"
        : summary.status === "skipped"
        ? "skipped"
        : "failed";

    return {
      outcome: mappedOutcome,
      targetsSent,
      targetsRetried,
      tokensDeactivated,
      configErrors,
      dbErrors,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Push processing error";
    const errList = [errMsg];

    if (!seededCompleted) {
      // Only seeding failures use `seed_attempts` to bound parent outbox retries.
      const seedAttempts = row.seed_attempts ?? 1;
      const canRetrySeed = seedAttempts < MAX_SEED_ATTEMPTS;
      const { error: catchUpdateErr } = await admin
        .from("push_delivery_outbox")
        .update({
          status: canRetrySeed ? "retry_pending" : "exhausted",
          last_error: errMsg.slice(0, 240),
          last_error_code: "SeedError",
          next_attempt_at: new Date(
            nowMs + computeBackoffSeconds(Math.max(1, seedAttempts)) * 1000
          ).toISOString(),
          processed_at: canRetrySeed ? null : new Date(nowMs).toISOString(),
        })
        .eq("id", row.id);

      if (catchUpdateErr) {
        const updateMsg = `Failed persisting seed fallback state on outbox ${row.id}: ${catchUpdateErr.message}`;
        console.error(`[PUSH DB ERROR] ${updateMsg}`);
        errList.push(updateMsg);
      }
    } else {
      // Seeded rows NEVER get exhausted wholesale on a transient DB error;
      // defer to summary or `retry_pending` so remaining targets keep retrying.
      try {
        await summarizeOutboxRowFromTargets(admin, row.id, nowMs, pageSize);
      } catch (sumErr) {
        const sumMsg =
          sumErr instanceof Error ? sumErr.message : String(sumErr);
        errList.push(sumMsg);

        const { error: fallbackErr } = await admin
          .from("push_delivery_outbox")
          .update({
            status: "retry_pending",
            last_error: errMsg.slice(0, 240),
            next_attempt_at: new Date(nowMs + 30_000).toISOString(),
            processed_at: null,
          })
          .eq("id", row.id);

        if (fallbackErr) {
          const fbMsg = `Failed setting retry_pending on outbox ${row.id}: ${fallbackErr.message}`;
          console.error(`[PUSH DB ERROR] ${fbMsg}`);
          errList.push(fbMsg);
        }
      }
    }

    throw new Error(errList.join("; "));
  }
}

export async function dispatchPendingPushOutboxWithDeps(
  deps: PushCoreDeps,
  options?: { maxBatches?: number; batchSize?: number }
): Promise<PushDispatchResult> {
  const maxBatches = Math.min(Math.max(options?.maxBatches ?? 4, 1), 10);
  const batchSize = Math.min(Math.max(options?.batchSize ?? 25, 1), 100);

  const result: PushDispatchResult = {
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
    dbErrors: [],
  };

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const { data: claimedRows, error } = await deps.admin.rpc(
      "claim_pending_push_outbox",
      { p_batch_size: batchSize }
    );

    if (error) {
      result.dbErrors.push(`claim_pending_push_outbox: ${error.message}`);
      break;
    }

    const rows = (claimedRows ?? []) as PushOutboxRow[];
    if (rows.length === 0) break;

    result.claimed += rows.length;

    const outcomes = await Promise.allSettled(
      rows.map((row) => processOutboxRowWithDeps(deps, row))
    );

    for (const entry of outcomes) {
      if (entry.status === "rejected") {
        result.failed += 1;
        const msg =
          entry.reason instanceof Error
            ? entry.reason.message
            : String(entry.reason);
        result.dbErrors.push(msg);
        continue;
      }

      const value = entry.value;
      result.targetsSent += value.targetsSent;
      result.targetsRetried += value.targetsRetried;
      result.tokensDeactivated += value.tokensDeactivated;
      result.configErrors.push(...value.configErrors);
      result.dbErrors.push(...value.dbErrors);

      if (value.outcome === "delivered") result.delivered += 1;
      else if (value.outcome === "partial") result.partial += 1;
      else if (value.outcome === "skipped") result.skipped += 1;
      else if (value.outcome === "exhausted") result.exhausted += 1;
      else result.failed += 1;
    }

    if (rows.length < batchSize) break;
  }

  return result;
}

export async function pollPendingExpoReceiptsWithDeps(
  deps: PushCoreDeps,
  options?: { limit?: number }
): Promise<PushReceiptPollResult> {
  const admin = deps.admin;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const pageSize = deps.pageSize ?? DEFAULT_QUERY_PAGE_SIZE;
  const nowMs = deps.now ? deps.now() : Date.now();
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 300);

  const result: PushReceiptPollResult = {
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
    dbErrors: [],
  };

  const { data: claimed, error: claimErr } = await admin.rpc(
    "claim_pending_push_receipt_targets",
    { p_limit: limit }
  );

  if (claimErr) {
    result.dbErrors.push(
      `claim_pending_push_receipt_targets: ${claimErr.message}`
    );
    return result;
  }

  const targets = (claimed ?? []) as PushTargetRow[];
  if (targets.length === 0) return result;

  result.claimed = targets.length;
  const affectedOutboxIds = new Set<string>();

  for (let i = 0; i < targets.length; i += 300) {
    const chunk = targets.slice(i, i + 300);
    const ticketIds = chunk
      .map((t) => t.expo_ticket_id)
      .filter((id): id is string => Boolean(id));

    if (ticketIds.length === 0) continue;

    let receiptsMap: Record<string, ExpoReceipt> | null = null;
    let httpFailureReason: string | null = null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), EXPO_TIMEOUT_MS);

    try {
      const res = await fetchImpl(EXPO_PUSH_RECEIPTS_URL, {
        method: "POST",
        headers: getExpoHeaders(deps.expoAccessToken),
        body: JSON.stringify({ ids: ticketIds }),
        signal: controller.signal,
      });

      const json = (await res.json().catch(() => null)) as {
        data?: Record<string, ExpoReceipt>;
        errors?: Array<{ code?: string; message?: string }>;
      } | null;

      if (!res.ok) {
        httpFailureReason =
          json?.errors?.[0]?.message ??
          `Expo getReceipts returned HTTP ${res.status}`;
      } else if (!json || typeof json.data !== "object" || json.data === null) {
        httpFailureReason = "Expo getReceipts returned malformed JSON payload.";
      } else {
        receiptsMap = json.data;
      }
    } catch (err) {
      httpFailureReason =
        err instanceof Error
          ? err.message
          : "Network error polling Expo receipts.";
    } finally {
      clearTimeout(timer);
    }

    if (httpFailureReason || !receiptsMap) {
      result.httpErrors += 1;
      for (const target of chunk) {
        const sentMs = Date.parse(target.sent_at ?? target.created_at);
        const expired =
          (Number.isFinite(sentMs) && nowMs - sentMs >= RECEIPT_EXPIRY_MS) ||
          target.receipt_attempts >= MAX_RECEIPT_ATTEMPTS;

        try {
          if (expired) {
            result.expiredCount += 1;
            await updateTargetOutcome(admin, target.id, {
              receipt_status: "expired",
              receipt_checked_at: new Date(nowMs).toISOString(),
              next_receipt_check_at: null,
              last_error: (httpFailureReason ?? "Receipt check expired").slice(
                0,
                240
              ),
            });
          } else {
            result.unavailableCount += 1;
            await updateTargetOutcome(admin, target.id, {
              receipt_status: "unavailable",
              next_receipt_check_at: new Date(
                nowMs +
                  computeReceiptBackoffSeconds(target.receipt_attempts) * 1000
              ).toISOString(),
              last_error: (httpFailureReason ?? "Receipt retry scheduled").slice(
                0,
                240
              ),
            });
          }
        } catch (dbErr) {
          result.dbErrors.push(
            dbErr instanceof Error ? dbErr.message : String(dbErr)
          );
        }
      }
      continue;
    }

    for (const target of chunk) {
      const ticketId = target.expo_ticket_id;
      const receipt = ticketId ? receiptsMap[ticketId] : undefined;

      try {
        if (!receipt) {
          const sentMs = Date.parse(target.sent_at ?? target.created_at);
          const expired =
            (Number.isFinite(sentMs) && nowMs - sentMs >= RECEIPT_EXPIRY_MS) ||
            target.receipt_attempts >= MAX_RECEIPT_ATTEMPTS;

          if (expired) {
            result.expiredCount += 1;
            await updateTargetOutcome(admin, target.id, {
              receipt_status: "expired",
              receipt_checked_at: new Date(nowMs).toISOString(),
              next_receipt_check_at: null,
            });
          } else {
            result.unavailableCount += 1;
            await updateTargetOutcome(admin, target.id, {
              receipt_status: "unavailable",
              next_receipt_check_at: new Date(
                nowMs +
                  computeReceiptBackoffSeconds(target.receipt_attempts) * 1000
              ).toISOString(),
            });
          }
          continue;
        }

        if (receipt.status === "ok") {
          result.okCount += 1;
          await updateTargetOutcome(admin, target.id, {
            receipt_status: "ok",
            receipt_checked_at: new Date(nowMs).toISOString(),
            next_receipt_check_at: null,
            error_code: null,
            last_error: null,
          });
          continue;
        }

        // Receipt definitively reported an error
        result.errorCount += 1;
        const errCode = receipt.details?.error ?? "ReceiptError";
        const errMsg = receipt.message ?? errCode;
        const classification = classifyExpoTicketError(errCode);

        if (classification.configAlert) {
          const alertMsg = `[PUSH CONFIG ERROR] Expo receipt returned ${errCode}: ${errMsg}. Verify FCM V1 credentials in EAS.`;
          console.error(alertMsg);
          result.configErrors.push(alertMsg);
        }

        if (classification.deactivateToken) {
          // Deactivate token BEFORE stamping terminal target state so a DB
          // failure leaves the receipt lease recoverable rather than losing cleanup.
          result.tokensDeactivated += await deactivatePushTokens(
            admin,
            [target.expo_push_token],
            "DeviceNotRegistered (Receipt)"
          );

          await updateTargetOutcome(admin, target.id, {
            status: "cancelled",
            receipt_status: "error",
            error_code: errCode,
            last_error: errMsg.slice(0, 240),
            receipt_checked_at: new Date(nowMs).toISOString(),
            next_receipt_check_at: null,
          });
          affectedOutboxIds.add(target.outbox_id);
          continue;
        }

        if (classification.retryable && target.attempts < MAX_TARGET_ATTEMPTS) {
          result.retriedTargets += 1;
          await updateTargetOutcome(admin, target.id, {
            status: "failed",
            expo_ticket_id: null,
            ticket_status: "receipt_retry",
            receipt_status: "pending",
            receipt_attempts: 0,
            receipt_checked_at: null,
            next_receipt_check_at: null,
            error_code: errCode,
            last_error: errMsg.slice(0, 240),
            next_attempt_at: new Date(
              nowMs + computeBackoffSeconds(target.attempts) * 1000
            ).toISOString(),
          });
          affectedOutboxIds.add(target.outbox_id);
          continue;
        }

        // Permanent receipt failure or device retries exhausted
        result.exhaustedCount += 1;
        await updateTargetOutcome(admin, target.id, {
          status: "exhausted",
          receipt_status: "error",
          error_code: errCode,
          last_error: errMsg.slice(0, 240),
          receipt_checked_at: new Date(nowMs).toISOString(),
          next_receipt_check_at: null,
        });
        affectedOutboxIds.add(target.outbox_id);
      } catch (dbErr) {
        const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
        console.error(`[PUSH DB ERROR] ${msg}`);
        result.dbErrors.push(msg);
      }
    }
  }

  for (const outboxId of affectedOutboxIds) {
    try {
      await summarizeOutboxRowFromTargets(admin, outboxId, nowMs, pageSize);
    } catch (sumErr) {
      const msg = sumErr instanceof Error ? sumErr.message : String(sumErr);
      console.error(`[PUSH DB ERROR] ${msg}`);
      result.dbErrors.push(msg);
    }
  }

  return result;
}
