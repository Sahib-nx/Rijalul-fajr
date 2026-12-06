import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dispatchPendingPushOutboxWithDeps,
  pollPendingExpoReceiptsWithDeps,
  resolveTargetProfileIds,
  sanitizePushPreviewText,
} from "../src/lib/push/expo-push-core.ts";
import { resolveAppRoute } from "../Rijal-App-Andriod/src/lib/notification-routing.ts";

/**
 * In-memory Supabase admin double matching the state machine of migrations
 * 0022_push_notifications.sql + 0023_push_delivery_reliability.sql.
 * Note: Used strictly for mocked unit/state-machine tests; real PostgreSQL
 * row locking (`FOR UPDATE SKIP LOCKED`) requires integration against live DB.
 */
function createMockSupabase(initial = {}) {
  const state = {
    profiles: [...(initial.profiles ?? [])],
    chapter_members: [...(initial.chapter_members ?? [])],
    broadcast_notifications: [...(initial.broadcast_notifications ?? [])],
    push_tokens: [...(initial.push_tokens ?? [])],
    push_delivery_outbox: [...(initial.push_delivery_outbox ?? [])],
    push_delivery_targets: [...(initial.push_delivery_targets ?? [])],
  };

  let failConfig = { ...(initial.failConfig ?? {}) };
  let oneShotFailConfig = { ...(initial.oneShotFailConfig ?? {}) };
  let nowMs = initial.nowMs ?? Date.parse("2026-12-06T06:00:00.000Z");
  let idCounter = 1;

  function setNowMs(nextMs) {
    nowMs = nextMs;
  }

  function setFailConfig(next) {
    failConfig = { ...failConfig, ...next };
  }

  function setOneShotFailConfig(next) {
    oneShotFailConfig = { ...oneShotFailConfig, ...next };
  }

  function consumeFailure(key) {
    if (oneShotFailConfig[key]) {
      const msg = oneShotFailConfig[key];
      delete oneShotFailConfig[key];
      return msg;
    }
    return failConfig[key] ?? null;
  }

  function applyMigration0023Backfill() {
    for (const o of state.push_delivery_outbox) {
      if (!o.targets_seeded && ["sent", "skipped"].includes(o.status)) {
        o.targets_seeded = true;
      } else if (
        !o.targets_seeded &&
        ["pending", "failed", "partial", "processing", "retry_pending"].includes(
          o.status
        )
      ) {
        o.status = "pending";
        o.seed_attempts = 0;
        o.next_attempt_at = new Date(nowMs).toISOString();
        o.processed_at = null;
      }
    }
  }

  function buildQuery(table) {
    const filters = [];
    let orderCol = null;
    let orderAsc = true;
    let limitCount = null;
    let mode = "select";
    let updatePatch = null;
    let upsertRows = null;
    let upsertOpts = null;

    const builder = {
      select() {
        return builder;
      },
      eq(col, val) {
        filters.push((row) => row[col] === val);
        return builder;
      },
      neq(col, val) {
        filters.push((row) => row[col] !== val);
        return builder;
      },
      in(col, vals) {
        const set = new Set(vals);
        filters.push((row) => set.has(row[col]));
        return builder;
      },
      gt(col, val) {
        filters.push((row) => String(row[col]) > String(val));
        return builder;
      },
      lte(col, val) {
        filters.push((row) => String(row[col]) <= String(val));
        return builder;
      },
      order(col, opts = {}) {
        orderCol = col;
        orderAsc = opts.ascending !== false;
        return builder;
      },
      limit(n) {
        limitCount = n;
        return builder;
      },
      update(patch) {
        mode = "update";
        updatePatch = patch;
        return builder;
      },
      upsert(rows, opts = {}) {
        mode = "upsert";
        upsertRows = Array.isArray(rows) ? rows : [rows];
        upsertOpts = opts;
        return builder;
      },
      async maybeSingle() {
        const res = await exec();
        if (res.error) return res;
        return { data: res.data?.[0] ?? null, error: null };
      },
      then(resolve, reject) {
        return exec().then(resolve, reject);
      },
    };

    async function exec() {
      const injectedErr =
        consumeFailure(`${mode}:${table}`) ?? consumeFailure(`any:${table}`);
      if (injectedErr) {
        return { data: null, error: { message: injectedErr } };
      }

      if (mode === "upsert") {
        const inserted = [];
        for (const incoming of upsertRows) {
          const exists = state[table].some(
            (existing) =>
              existing.outbox_id === incoming.outbox_id &&
              existing.expo_push_token === incoming.expo_push_token
          );
          if (exists && upsertOpts?.ignoreDuplicates) {
            continue;
          }
          const created = {
            id: incoming.id ?? `tgt-${String(idCounter++).padStart(4, "0")}`,
            created_at: new Date(nowMs).toISOString(),
            updated_at: new Date(nowMs).toISOString(),
            ...incoming,
          };
          state[table].push(created);
          inserted.push(created);
        }
        return { data: inserted, error: null };
      }

      let matched = state[table].filter((r) => filters.every((fn) => fn(r)));

      if (mode === "update") {
        const updated = matched.map((row) => {
          Object.assign(row, updatePatch, {
            updated_at: new Date(nowMs).toISOString(),
          });
          return { ...row };
        });
        return { data: updated, error: null };
      }

      if (orderCol) {
        matched = [...matched].sort((a, b) => {
          const cmp = String(a[orderCol]).localeCompare(String(b[orderCol]));
          return orderAsc ? cmp : -cmp;
        });
      }
      if (typeof limitCount === "number") {
        matched = matched.slice(0, limitCount);
      }
      return { data: matched.map((r) => ({ ...r })), error: null };
    }

    return builder;
  }

  async function rpc(name, params = {}) {
    const injectedErr = consumeFailure(`rpc:${name}`);
    if (injectedErr) {
      return { data: null, error: { message: injectedErr } };
    }

    if (name === "claim_pending_push_outbox") {
      const batchSize = params.p_batch_size ?? 25;
      const due = state.push_delivery_outbox
        .filter((o) => {
          const dueTime = Date.parse(o.next_attempt_at) <= nowMs;
          const stale =
            o.status === "processing" &&
            nowMs - Date.parse(o.updated_at) > 120_000;

          if (!o.targets_seeded) {
            return (
              (o.seed_attempts ?? 0) < 5 &&
              ((["pending", "retry_pending", "partial", "failed"].includes(
                o.status
              ) &&
                dueTime) ||
                stale)
            );
          }

          const notLocked = o.status !== "processing" || stale;
          if (!notLocked) return false;

          return state.push_delivery_targets.some(
            (t) =>
              t.outbox_id === o.id &&
              t.attempts < 5 &&
              ((["pending", "failed"].includes(t.status) &&
                Date.parse(t.next_attempt_at) <= nowMs) ||
                (t.status === "processing" &&
                  nowMs - Date.parse(t.updated_at) > 120_000))
          );
        })
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(0, batchSize);

      for (const o of due) {
        o.status = "processing";
        if (!o.targets_seeded) {
          o.seed_attempts = (o.seed_attempts ?? 0) + 1;
        }
        o.updated_at = new Date(nowMs).toISOString();
      }
      return { data: due.map((o) => ({ ...o })), error: null };
    }

    if (name === "claim_pending_push_targets") {
      const outboxId = params.p_outbox_id;
      const batchSize = params.p_batch_size ?? 100;
      const due = state.push_delivery_targets
        .filter((t) => {
          if (t.outbox_id !== outboxId || t.attempts >= 5) return false;
          const dueTime = Date.parse(t.next_attempt_at) <= nowMs;
          const stale =
            t.status === "processing" &&
            nowMs - Date.parse(t.updated_at) > 120_000;
          return (["pending", "failed"].includes(t.status) && dueTime) || stale;
        })
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(0, batchSize);

      for (const t of due) {
        t.status = "processing";
        t.attempts += 1;
        t.updated_at = new Date(nowMs).toISOString();
      }
      return { data: due.map((t) => ({ ...t })), error: null };
    }

    if (name === "claim_pending_push_receipt_targets") {
      const limit = params.p_limit ?? 100;
      const due = state.push_delivery_targets
        .filter((t) => {
          if (
            t.status !== "sent" ||
            !t.expo_ticket_id ||
            !["pending", "unavailable"].includes(t.receipt_status)
          ) {
            return false;
          }
          const checkAt = t.next_receipt_check_at
            ? Date.parse(t.next_receipt_check_at)
            : Date.parse(t.sent_at ?? t.created_at) + 15 * 60_000;
          return checkAt <= nowMs;
        })
        .slice(0, limit);

      for (const t of due) {
        t.receipt_attempts += 1;
        t.next_receipt_check_at = new Date(nowMs + 5 * 60_000).toISOString();
        t.updated_at = new Date(nowMs).toISOString();
      }
      return { data: due.map((t) => ({ ...t })), error: null };
    }

    throw new Error(`Unexpected RPC: ${name}`);
  }

  return {
    state,
    setNowMs,
    setFailConfig,
    setOneShotFailConfig,
    applyMigration0023Backfill,
    admin: {
      from: buildQuery,
      rpc,
    },
  };
}

function makeOutboxRow(overrides = {}) {
  return {
    id: "outbox-1",
    source_table: "notifications",
    source_id: "notif-1",
    recipient_id: "user-1",
    chapter_id: null,
    excluded_actor_id: null,
    notification_type: "new_comment",
    title: "New comment on your reflection",
    body: "Ahmad commented on your post.",
    link_url: "/community/post/post-1",
    channel_id: "community",
    payload: {},
    status: "pending",
    attempts: 0,
    seed_attempts: 0,
    targets_seeded: false,
    targets_total: 0,
    targeted_tokens: 0,
    sent_count: 0,
    failed_count: 0,
    expo_ticket_ids: [],
    receipts_checked_at: null,
    last_error: null,
    last_error_code: null,
    next_attempt_at: "2026-12-06T06:00:00.000Z",
    processed_at: null,
    created_at: "2026-12-06T06:00:00.000Z",
    updated_at: "2026-12-06T06:00:00.000Z",
    ...overrides,
  };
}

describe("Push notification core reliability suite (mocked Supabase double)", () => {
  it("1. Delivers a direct notification to one user with one active device", async () => {
    const db = createMockSupabase({
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[user1-phoneA]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [makeOutboxRow()],
    });

    const sentPayloads = [];
    const fetchMock = async (_url, init) => {
      const body = JSON.parse(init.body);
      sentPayloads.push(...body);
      return new Response(
        JSON.stringify({ data: [{ status: "ok", id: "ticket-1" }] }),
        { status: 200 }
      );
    };

    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => Date.parse("2026-12-06T06:00:00.000Z"),
    });

    assert.equal(res.delivered, 1);
    assert.equal(res.targetsSent, 1);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].to, "ExponentPushToken[user1-phoneA]");
    assert.equal(sentPayloads[0].data.recipientId, "user-1");
    assert.equal(db.state.push_delivery_outbox[0].status, "sent");
    assert.equal(db.state.push_delivery_targets[0].expo_ticket_id, "ticket-1");
  });

  it("2. Delivers to one user with multiple registered Android devices", async () => {
    const db = createMockSupabase({
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[phone-A]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
        {
          id: "tok-2",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[phone-B]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [makeOutboxRow()],
    });

    const sentTokens = [];
    const fetchMock = async (_url, init) => {
      const msgs = JSON.parse(init.body);
      for (const m of msgs) sentTokens.push(m.to);
      return new Response(
        JSON.stringify({
          data: msgs.map((_, idx) => ({ status: "ok", id: `tkt-${idx}` })),
        }),
        { status: 200 }
      );
    };

    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => Date.parse("2026-12-06T06:00:00.000Z"),
    });

    assert.equal(res.delivered, 1);
    assert.equal(res.targetsSent, 2);
    assert.deepEqual(sentTokens.sort(), [
      "ExponentPushToken[phone-A]",
      "ExponentPushToken[phone-B]",
    ]);
  });

  it("3 & 5. Paginates global broadcast past page limits and excludes sender, visitors, suspended & late signups", async () => {
    const db = createMockSupabase({
      profiles: [
        { id: "p-01", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "p-02", status: "active", role: "super_admin", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "p-03", status: "active", role: "visitor", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "p-04", status: "suspended", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "p-05", status: "active", role: "member", created_at: "2026-12-06T07:00:00.000Z" },
        { id: "p-06", status: "active", role: "member", created_at: "2026-12-02T00:00:00.000Z" },
        { id: "p-07", status: "active", role: "member", created_at: "2026-12-03T00:00:00.000Z" },
      ],
      broadcast_notifications: [
        { id: "bc-global", created_at: "2026-12-06T06:00:00.000Z" },
      ],
    });

    const recipients = await resolveTargetProfileIds(
      db.admin,
      makeOutboxRow({
        source_table: "broadcast_notifications",
        source_id: "bc-global",
        recipient_id: null,
        chapter_id: null,
        excluded_actor_id: "p-02",
        notification_type: "event_update",
      }),
      { pageSize: 2 }
    );

    assert.deepEqual(recipients.sort(), ["p-01", "p-06", "p-07"]);
  });

  it("4 & 5. Paginates chapter broadcast members across pages and excludes sender", async () => {
    const db = createMockSupabase({
      profiles: [
        { id: "m-1", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "m-2", status: "active", role: "chapter_coordinator", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "m-3", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "m-4", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
      ],
      chapter_members: [
        { id: "cm-1", chapter_id: "chap-a", profile_id: "m-1" },
        { id: "cm-2", chapter_id: "chap-a", profile_id: "m-2" },
        { id: "cm-3", chapter_id: "chap-a", profile_id: "m-3" },
        { id: "cm-4", chapter_id: "chap-a", profile_id: "m-4" },
        { id: "cm-5", chapter_id: "chap-b", profile_id: "m-4" },
      ],
      broadcast_notifications: [
        { id: "bc-chap", created_at: "2026-12-06T06:00:00.000Z" },
      ],
    });

    const recipients = await resolveTargetProfileIds(
      db.admin,
      makeOutboxRow({
        source_table: "broadcast_notifications",
        source_id: "bc-chap",
        recipient_id: null,
        chapter_id: "chap-a",
        excluded_actor_id: "m-2",
        notification_type: "chapter_announcement",
      }),
      { pageSize: 2 }
    );

    assert.deepEqual(recipients.sort(), ["m-1", "m-3", "m-4"]);
  });

  it("6 & 7. Retries partial/transient failures without duplicating already-succeeded devices", async () => {
    const startMs = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: startMs,
      push_tokens: [
        {
          id: "tok-a",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[ok-device]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
        {
          id: "tok-b",
          profile_id: "user-2",
          expo_push_token: "ExponentPushToken[flaky-device]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [
        makeOutboxRow({
          source_table: "broadcast_notifications",
          source_id: "bc-1",
          recipient_id: null,
        }),
      ],
      profiles: [
        { id: "user-1", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "user-2", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
      ],
      broadcast_notifications: [{ id: "bc-1", created_at: "2026-12-06T06:00:00.000Z" }],
    });

    const sendsByToken = {};
    let attemptPhase = 1;
    const fetchMock = async (_url, init) => {
      const msgs = JSON.parse(init.body);
      for (const m of msgs) sendsByToken[m.to] = (sendsByToken[m.to] ?? 0) + 1;
      if (attemptPhase === 1) {
        return new Response(
          JSON.stringify({
            data: [
              { status: "ok", id: "tkt-ok" },
              {
                status: "error",
                message: "Rate limit exceeded",
                details: { error: "MessageRateExceeded" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ data: [{ status: "ok", id: "tkt-retry-ok" }] }),
        { status: 200 }
      );
    };

    const firstPass = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => startMs,
    });
    assert.equal(firstPass.partial, 1);

    attemptPhase = 2;
    const retryMs = startMs + 31_000;
    db.setNowMs(retryMs);
    const retryPass = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => retryMs,
    });

    assert.equal(retryPass.delivered, 1);
    assert.equal(db.state.push_delivery_outbox[0].status, "sent");
    assert.equal(sendsByToken["ExponentPushToken[ok-device]"], 1);
    assert.equal(sendsByToken["ExponentPushToken[flaky-device]"], 2);
  });

  it("8. Deactivates permanently invalid DeviceNotRegistered tokens on ticket response", async () => {
    const db = createMockSupabase({
      push_tokens: [
        {
          id: "tok-dead",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[dead-token]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [makeOutboxRow()],
    });

    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      now: () => Date.parse("2026-12-06T06:00:00.000Z"),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                status: "error",
                message: "Not registered",
                details: { error: "DeviceNotRegistered" },
              },
            ],
          }),
          { status: 200 }
        ),
    });

    assert.equal(res.tokensDeactivated, 1);
    assert.equal(db.state.push_tokens[0].is_active, false);
    assert.equal(db.state.push_delivery_targets[0].status, "cancelled");
  });

  it("9. Does NOT deactivate valid tokens when Expo returns InvalidCredentials", async () => {
    const db = createMockSupabase({
      push_tokens: [
        {
          id: "tok-valid",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[innocent-phone]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [makeOutboxRow()],
    });

    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      now: () => Date.parse("2026-12-06T06:00:00.000Z"),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                status: "error",
                message: "Invalid server FCM credentials",
                details: { error: "InvalidCredentials" },
              },
            ],
          }),
          { status: 200 }
        ),
    });

    assert.equal(res.tokensDeactivated, 0);
    assert.equal(res.configErrors.length, 1);
    assert.equal(db.state.push_tokens[0].is_active, true);
    assert.equal(db.state.push_delivery_targets[0].status, "failed");
    assert.equal(
      db.state.push_delivery_targets[0].error_code,
      "InvalidCredentials"
    );
  });

  it("10. Retries temporarily unavailable receipts and only marks checked when Expo responds", async () => {
    const t0 = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: t0,
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[phone-1]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_targets: [
        {
          id: "tgt-1",
          outbox_id: "outbox-1",
          profile_id: "user-1",
          push_token_id: "tok-1",
          expo_push_token: "ExponentPushToken[phone-1]",
          status: "sent",
          attempts: 1,
          expo_ticket_id: "tkt-pending",
          ticket_status: "ok",
          receipt_status: "pending",
          receipt_attempts: 0,
          receipt_checked_at: null,
          next_receipt_check_at: "2026-12-06T06:00:00.000Z",
          sent_at: "2026-12-06T05:40:00.000Z",
          created_at: "2026-12-06T05:40:00.000Z",
          updated_at: "2026-12-06T05:40:00.000Z",
        },
      ],
    });

    let step = 1;
    const receiptFetch = async () => {
      if (step === 1) {
        return new Response(JSON.stringify({ errors: [{ message: "Busy" }] }), {
          status: 503,
        });
      }
      if (step === 2) {
        return new Response(JSON.stringify({ data: {} }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ data: { "tkt-pending": { status: "ok" } } }),
        { status: 200 }
      );
    };

    const poll1 = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: receiptFetch,
      now: () => t0,
    });
    assert.equal(poll1.httpErrors, 1);
    assert.equal(db.state.push_delivery_targets[0].receipt_checked_at, null);
    assert.equal(db.state.push_delivery_targets[0].receipt_status, "unavailable");

    step = 2;
    const t2 = t0 + 310_000;
    db.setNowMs(t2);
    const poll2 = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: receiptFetch,
      now: () => t2,
    });
    assert.equal(poll2.unavailableCount, 1);
    assert.equal(db.state.push_delivery_targets[0].receipt_checked_at, null);

    step = 3;
    const t3 = t2 + 910_000;
    db.setNowMs(t3);
    const poll3 = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: receiptFetch,
      now: () => t3,
    });
    assert.equal(poll3.okCount, 1);
    assert.equal(db.state.push_delivery_targets[0].receipt_status, "ok");
    assert.ok(db.state.push_delivery_targets[0].receipt_checked_at !== null);
  });

  // ---------------------------------------------------------------------------
  // Regression Tests (1-13)
  // ---------------------------------------------------------------------------
  it("Regression 1 & 2: Recovers historical unseeded 0022 outbox rows with attempts = 5 and attempts > 5", async () => {
    const nowMs = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs,
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[hist-1]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
        {
          id: "tok-2",
          profile_id: "user-2",
          expo_push_token: "ExponentPushToken[hist-2]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [
        makeOutboxRow({
          id: "outbox-attempts-5",
          source_id: "n-5",
          recipient_id: "user-1",
          status: "failed",
          attempts: 5,
          targets_seeded: false,
        }),
        makeOutboxRow({
          id: "outbox-attempts-9",
          source_id: "n-9",
          recipient_id: "user-2",
          status: "partial",
          attempts: 9,
          targets_seeded: false,
        }),
      ],
    });

    db.applyMigration0023Backfill();

    const sentTo = [];
    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: async (_u, init) => {
        const msgs = JSON.parse(init.body);
        for (const m of msgs) sentTo.push(m.to);
        return new Response(
          JSON.stringify({ data: msgs.map(() => ({ status: "ok", id: "t-ok" })) }),
          { status: 200 }
        );
      },
      now: () => nowMs,
    });

    assert.equal(res.delivered, 2);
    assert.deepEqual(sentTo.sort(), [
      "ExponentPushToken[hist-1]",
      "ExponentPushToken[hist-2]",
    ]);
    assert.equal(db.state.push_delivery_outbox[0].status, "sent");
    assert.equal(db.state.push_delivery_outbox[1].status, "sent");
  });

  it("Regression 3: Recovers safely from temporary database failure during target seeding", async () => {
    const t0 = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: t0,
      oneShotFailConfig: { "select:chapter_members": "temporary read timeout" },
      profiles: [
        { id: "m-1", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
      ],
      chapter_members: [{ id: "cm-1", chapter_id: "chap-1", profile_id: "m-1" }],
      broadcast_notifications: [{ id: "bc-1", created_at: "2026-12-06T05:00:00.000Z" }],
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "m-1",
          expo_push_token: "ExponentPushToken[chap-phone]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [
        makeOutboxRow({
          id: "outbox-seed-err",
          source_table: "broadcast_notifications",
          source_id: "bc-1",
          recipient_id: null,
          chapter_id: "chap-1",
        }),
      ],
    });

    let sentCount = 0;
    const fetchMock = async (_u, init) => {
      sentCount += JSON.parse(init.body).length;
      return new Response(
        JSON.stringify({ data: [{ status: "ok", id: "tkt-seed-recovered" }] }),
        { status: 200 }
      );
    };

    const first = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => t0,
    });
    assert.equal(first.failed, 1);
    assert.equal(first.dbErrors.length, 1);
    assert.equal(db.state.push_delivery_outbox[0].status, "retry_pending");
    assert.equal(db.state.push_delivery_outbox[0].seed_attempts, 1);
    assert.equal(db.state.push_delivery_outbox[0].targets_seeded, false);
    assert.equal(sentCount, 0);

    // Advance 31s and retry once DB recovers
    const t1 = t0 + 31_000;
    db.setNowMs(t1);
    const second = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => t1,
    });
    assert.equal(second.delivered, 1);
    assert.equal(sentCount, 1);
    assert.equal(db.state.push_delivery_outbox[0].status, "sent");
  });

  it("Regression 4: Surfaces DB error when catch-block outbox fallback update itself fails", async () => {
    const t0 = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: t0,
      failConfig: {
        "select:push_tokens": "db connection lost",
        "update:push_delivery_outbox": "write connection lost",
      },
      push_delivery_outbox: [makeOutboxRow({ id: "outbox-double-err" })],
    });

    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: async () => new Response("{}", { status: 200 }),
      now: () => t0,
    });

    assert.equal(res.failed, 1);
    assert.equal(res.dbErrors.length, 1);
    assert.match(res.dbErrors[0], /db connection lost/);
    assert.match(res.dbErrors[0], /write connection lost/);
    // Leaves row in processing so stale-lease recovery can rescue it later
    assert.equal(db.state.push_delivery_outbox[0].status, "processing");
  });

  it("Regression 5: Reschedules a new device send on retryable receipt error (MessageRateExceeded)", async () => {
    const t0 = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: t0,
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[ok-device]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
        {
          id: "tok-2",
          profile_id: "user-2",
          expo_push_token: "ExponentPushToken[rate-limited-device]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [
        makeOutboxRow({
          id: "outbox-rcpt-retry",
          source_table: "broadcast_notifications",
          source_id: "bc-rcpt",
          recipient_id: null,
          status: "sent",
          targets_seeded: true,
          targets_total: 2,
          targeted_tokens: 2,
          sent_count: 2,
          processed_at: "2026-12-06T05:40:00.000Z",
        }),
      ],
      push_delivery_targets: [
        {
          id: "tgt-1",
          outbox_id: "outbox-rcpt-retry",
          profile_id: "user-1",
          push_token_id: "tok-1",
          expo_push_token: "ExponentPushToken[ok-device]",
          status: "sent",
          attempts: 1,
          expo_ticket_id: "tkt-1",
          ticket_status: "ok",
          receipt_status: "pending",
          receipt_attempts: 0,
          receipt_checked_at: null,
          next_receipt_check_at: "2026-12-06T06:00:00.000Z",
          sent_at: "2026-12-06T05:40:00.000Z",
          created_at: "2026-12-06T05:40:00.000Z",
          updated_at: "2026-12-06T05:40:00.000Z",
        },
        {
          id: "tgt-2",
          outbox_id: "outbox-rcpt-retry",
          profile_id: "user-2",
          push_token_id: "tok-2",
          expo_push_token: "ExponentPushToken[rate-limited-device]",
          status: "sent",
          attempts: 1,
          expo_ticket_id: "tkt-2-old",
          ticket_status: "ok",
          receipt_status: "pending",
          receipt_attempts: 0,
          receipt_checked_at: null,
          next_receipt_check_at: "2026-12-06T06:00:00.000Z",
          sent_at: "2026-12-06T05:40:00.000Z",
          created_at: "2026-12-06T05:40:00.000Z",
          updated_at: "2026-12-06T05:40:00.000Z",
        },
      ],
    });

    const pollRes = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: {
              "tkt-1": { status: "ok" },
              "tkt-2-old": {
                status: "error",
                message: "Rate limited downstream",
                details: { error: "MessageRateExceeded" },
              },
            },
          }),
          { status: 200 }
        ),
      now: () => t0,
    });

    assert.equal(pollRes.okCount, 1);
    assert.equal(pollRes.retriedTargets, 1);
    assert.equal(db.state.push_delivery_targets[0].status, "sent");
    assert.equal(db.state.push_delivery_targets[0].receipt_status, "ok");

    const tgt2 = db.state.push_delivery_targets[1];
    assert.equal(tgt2.status, "failed");
    assert.equal(tgt2.expo_ticket_id, null);
    assert.equal(tgt2.ticket_status, "receipt_retry");
    assert.equal(tgt2.receipt_status, "pending");
    assert.equal(db.state.push_delivery_outbox[0].status, "partial");

    // Advance 31s past backoff -> only rate-limited-device gets a new send!
    const t1 = t0 + 31_000;
    db.setNowMs(t1);
    const resentTokens = [];
    const dispatchRes = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: async (_u, init) => {
        const msgs = JSON.parse(init.body);
        for (const m of msgs) resentTokens.push(m.to);
        return new Response(
          JSON.stringify({ data: [{ status: "ok", id: "tkt-2-new" }] }),
          { status: 200 }
        );
      },
      now: () => t1,
    });

    assert.equal(dispatchRes.delivered, 1);
    assert.deepEqual(resentTokens, ["ExponentPushToken[rate-limited-device]"]);
    assert.equal(db.state.push_delivery_targets[1].expo_ticket_id, "tkt-2-new");
    assert.equal(db.state.push_delivery_outbox[0].status, "sent");
  });

  it("Regression 6: Marks permanent receipt error (MessageTooBig) exhausted without deactivating valid token", async () => {
    const t0 = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: t0,
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[valid-user]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [
        makeOutboxRow({
          id: "outbox-perm",
          status: "sent",
          targets_seeded: true,
          targets_total: 1,
        }),
      ],
      push_delivery_targets: [
        {
          id: "tgt-perm",
          outbox_id: "outbox-perm",
          profile_id: "user-1",
          push_token_id: "tok-1",
          expo_push_token: "ExponentPushToken[valid-user]",
          status: "sent",
          attempts: 1,
          expo_ticket_id: "tkt-big",
          ticket_status: "ok",
          receipt_status: "pending",
          receipt_attempts: 0,
          receipt_checked_at: null,
          next_receipt_check_at: "2026-12-06T06:00:00.000Z",
          sent_at: "2026-12-06T05:40:00.000Z",
          created_at: "2026-12-06T05:40:00.000Z",
          updated_at: "2026-12-06T05:40:00.000Z",
        },
      ],
    });

    const pollRes = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: {
              "tkt-big": {
                status: "error",
                message: "Payload too large",
                details: { error: "MessageTooBig" },
              },
            },
          }),
          { status: 200 }
        ),
      now: () => t0,
    });

    assert.equal(pollRes.exhaustedCount, 1);
    assert.equal(pollRes.tokensDeactivated, 0);
    assert.equal(db.state.push_tokens[0].is_active, true);
    assert.equal(db.state.push_delivery_targets[0].status, "exhausted");
    assert.equal(db.state.push_delivery_targets[0].receipt_status, "error");
    assert.equal(db.state.push_delivery_outbox[0].status, "exhausted");
  });

  it("Regression 7: Deactivates DeviceNotRegistered token on receipt and preserves recoverability if DB update fails", async () => {
    const t0 = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: t0,
      oneShotFailConfig: { "update:push_tokens": "transient deadlock" },
      push_tokens: [
        {
          id: "tok-unreg",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[unreg-rcpt]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [
        makeOutboxRow({
          id: "outbox-unreg",
          status: "sent",
          targets_seeded: true,
          targets_total: 1,
        }),
      ],
      push_delivery_targets: [
        {
          id: "tgt-unreg",
          outbox_id: "outbox-unreg",
          profile_id: "user-1",
          push_token_id: "tok-unreg",
          expo_push_token: "ExponentPushToken[unreg-rcpt]",
          status: "sent",
          attempts: 1,
          expo_ticket_id: "tkt-unreg",
          ticket_status: "ok",
          receipt_status: "pending",
          receipt_attempts: 0,
          receipt_checked_at: null,
          next_receipt_check_at: "2026-12-06T06:00:00.000Z",
          sent_at: "2026-12-06T05:40:00.000Z",
          created_at: "2026-12-06T05:40:00.000Z",
          updated_at: "2026-12-06T05:40:00.000Z",
        },
      ],
    });

    const receiptFetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            "tkt-unreg": {
              status: "error",
              message: "Unregistered on FCM",
              details: { error: "DeviceNotRegistered" },
            },
          },
        }),
        { status: 200 }
      );

    // First attempt: push_tokens DB update fails -> receipt_checked_at stays null!
    const failPoll = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: receiptFetch,
      now: () => t0,
    });
    assert.equal(failPoll.dbErrors.length, 1);
    assert.equal(db.state.push_delivery_targets[0].receipt_checked_at, null);
    assert.equal(db.state.push_tokens[0].is_active, true);

    // Advance past 5-minute lease -> second attempt succeeds and deactivates token!
    const t1 = t0 + 310_000;
    db.setNowMs(t1);
    const okPoll = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: receiptFetch,
      now: () => t1,
    });
    assert.equal(okPoll.dbErrors.length, 0);
    assert.equal(okPoll.tokensDeactivated, 1);
    assert.equal(db.state.push_tokens[0].is_active, false);
    assert.equal(db.state.push_delivery_targets[0].status, "cancelled");
    assert.ok(db.state.push_delivery_targets[0].receipt_checked_at !== null);
  });

  it("Regression 8: Marks unavailable receipt expired once past 24h expiry window", async () => {
    const sentAt = "2026-12-05T05:00:00.000Z";
    const nowMs = Date.parse("2026-12-06T06:00:00.000Z"); // 25h later
    const db = createMockSupabase({
      nowMs,
      push_delivery_targets: [
        {
          id: "tgt-old",
          outbox_id: "outbox-old",
          profile_id: "user-1",
          push_token_id: "tok-1",
          expo_push_token: "ExponentPushToken[old-phone]",
          status: "sent",
          attempts: 1,
          expo_ticket_id: "tkt-expired",
          ticket_status: "ok",
          receipt_status: "unavailable",
          receipt_attempts: 2,
          receipt_checked_at: null,
          next_receipt_check_at: "2026-12-06T05:50:00.000Z",
          sent_at: sentAt,
          created_at: sentAt,
          updated_at: sentAt,
        },
      ],
    });

    const res = await pollPendingExpoReceiptsWithDeps({
      admin: db.admin,
      fetchImpl: async () => new Response(JSON.stringify({ data: {} }), { status: 200 }),
      now: () => nowMs,
    });

    assert.equal(res.expiredCount, 1);
    assert.equal(db.state.push_delivery_targets[0].receipt_status, "expired");
    assert.ok(db.state.push_delivery_targets[0].receipt_checked_at !== null);
  });

  it("Regression 9: Recovers crashed worker targets left in processing once stale lease expires", async () => {
    const staleIso = "2026-12-06T05:55:00.000Z";
    const nowMs = Date.parse("2026-12-06T06:00:00.000Z"); // 5m stale (>2m)
    const db = createMockSupabase({
      nowMs,
      push_delivery_outbox: [
        makeOutboxRow({
          id: "outbox-crashed",
          status: "processing",
          targets_seeded: true,
          targets_total: 1,
          updated_at: staleIso,
        }),
      ],
      push_delivery_targets: [
        {
          id: "tgt-crashed",
          outbox_id: "outbox-crashed",
          profile_id: "user-1",
          push_token_id: "tok-1",
          expo_push_token: "ExponentPushToken[recovered-phone]",
          status: "processing",
          attempts: 1,
          expo_ticket_id: null,
          ticket_status: null,
          receipt_status: "pending",
          receipt_attempts: 0,
          receipt_checked_at: null,
          next_receipt_check_at: null,
          next_attempt_at: staleIso,
          sent_at: null,
          created_at: staleIso,
          updated_at: staleIso,
        },
      ],
    });

    const sentTo = [];
    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: async (_u, init) => {
        const msgs = JSON.parse(init.body);
        for (const m of msgs) sentTo.push(m.to);
        return new Response(
          JSON.stringify({ data: [{ status: "ok", id: "tkt-rescued" }] }),
          { status: 200 }
        );
      },
      now: () => nowMs,
    });

    assert.equal(res.delivered, 1);
    assert.deepEqual(sentTo, ["ExponentPushToken[recovered-phone]"]);
    assert.equal(db.state.push_delivery_targets[0].status, "sent");
    assert.equal(db.state.push_delivery_outbox[0].status, "sent");
  });

  it("Regression 10, 11 & 13: Enforces backoff timing, stops at max device retry limit (5), and preserves successful devices", async () => {
    let clockMs = Date.parse("2026-12-06T06:00:00.000Z");
    const db = createMockSupabase({
      nowMs: clockMs,
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "u-1",
          expo_push_token: "ExponentPushToken[good-one]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
        {
          id: "tok-2",
          profile_id: "u-2",
          expo_push_token: "ExponentPushToken[always-500]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [
        makeOutboxRow({
          id: "outbox-backoff",
          source_table: "broadcast_notifications",
          source_id: "bc-backoff",
          recipient_id: null,
        }),
      ],
      profiles: [
        { id: "u-1", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
        { id: "u-2", status: "active", role: "member", created_at: "2026-12-01T00:00:00.000Z" },
      ],
      broadcast_notifications: [{ id: "bc-backoff", created_at: "2026-12-06T05:00:00.000Z" }],
    });

    const attemptLogs = {};
    const fetchMock = async (_u, init) => {
      const msgs = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          data: msgs.map((m) => {
            attemptLogs[m.to] = (attemptLogs[m.to] ?? 0) + 1;
            if (m.to === "ExponentPushToken[good-one]") {
              return { status: "ok", id: "tkt-good" };
            }
            return {
              status: "error",
              message: "Upstream 503",
              details: { error: "MessageRateExceeded" },
            };
          }),
        }),
        { status: 200 }
      );
    };

    // Attempt 1
    await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => clockMs,
    });
    assert.equal(attemptLogs["ExponentPushToken[good-one]"], 1);
    assert.equal(attemptLogs["ExponentPushToken[always-500]"], 1);

    // Calling BEFORE 30s backoff must send NOTHING
    clockMs += 10_000;
    db.setNowMs(clockMs);
    const tooEarly = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => clockMs,
    });
    assert.equal(tooEarly.claimed, 0);
    assert.equal(attemptLogs["ExponentPushToken[always-500]"], 1);

    // Run remaining 4 retries cleanly past each backoff window (total 5 attempts)
    for (const waitMs of [25_000, 125_000, 605_000, 1_805_000]) {
      clockMs += waitMs;
      db.setNowMs(clockMs);
      await dispatchPendingPushOutboxWithDeps({
        admin: db.admin,
        fetchImpl: fetchMock,
        now: () => clockMs,
      });
    }

    assert.equal(attemptLogs["ExponentPushToken[good-one]"], 1);
    assert.equal(attemptLogs["ExponentPushToken[always-500]"], 5);
    assert.equal(db.state.push_delivery_targets[0].status, "sent");
    assert.equal(db.state.push_delivery_targets[1].status, "exhausted");
    assert.equal(db.state.push_delivery_outbox[0].status, "partial");

    // Subsequent run claims nothing once exhausted
    clockMs += 3_600_000;
    db.setNowMs(clockMs);
    const afterExhaust = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: fetchMock,
      now: () => clockMs,
    });
    assert.equal(afterExhaust.claimed, 0);
  });

  it("Regression 12: Marks notification with zero registered devices as skipped without HTTP calls", async () => {
    const db = createMockSupabase({
      push_tokens: [],
      push_delivery_outbox: [makeOutboxRow({ id: "outbox-empty" })],
    });

    let httpCalls = 0;
    const res = await dispatchPendingPushOutboxWithDeps({
      admin: db.admin,
      fetchImpl: async () => {
        httpCalls += 1;
        return new Response("{}", { status: 200 });
      },
    });

    assert.equal(res.skipped, 1);
    assert.equal(httpCalls, 0);
    assert.equal(db.state.push_delivery_outbox[0].status, "skipped");
    assert.equal(db.state.push_delivery_outbox[0].targets_seeded, true);
    assert.equal(db.state.push_delivery_outbox[0].targets_total, 0);
  });

  it("Extra: Concurrent claim exclusion, PII sanitization, and Android route resolution", async () => {
    const db = createMockSupabase({
      push_tokens: [
        {
          id: "tok-1",
          profile_id: "user-1",
          expo_push_token: "ExponentPushToken[concurrent-phone]",
          platform: "android",
          is_active: true,
          failure_count: 0,
        },
      ],
      push_delivery_outbox: [makeOutboxRow()],
    });

    let sendCalls = 0;
    const fetchMock = async () => {
      sendCalls += 1;
      return new Response(
        JSON.stringify({ data: [{ status: "ok", id: "tkt-conc" }] }),
        { status: 200 }
      );
    };

    const [workerA, workerB] = await Promise.all([
      dispatchPendingPushOutboxWithDeps({
        admin: db.admin,
        fetchImpl: fetchMock,
        now: () => Date.parse("2026-12-06T06:00:00.000Z"),
      }),
      dispatchPendingPushOutboxWithDeps({
        admin: db.admin,
        fetchImpl: fetchMock,
        now: () => Date.parse("2026-12-06T06:00:00.000Z"),
      }),
    ]);

    assert.equal(workerA.targetsSent + workerB.targetsSent, 1);
    assert.equal(sendCalls, 1);

    assert.equal(
      sanitizePushPreviewText(
        "contact_message",
        "Bilal Ahmad (bilal@example.com) · Srinagar"
      ),
      "Bilal Ahmad · Srinagar"
    );

    assert.equal(resolveAppRoute("/community/post/abc-123"), "/post/abc-123");
    assert.equal(
      resolveAppRoute("/events/fajr-walk?ref=push"),
      "/events/fajr-walk"
    );
    assert.equal(
      resolveAppRoute("/chapters/srinagar-markaz"),
      "/masjids/srinagar-markaz"
    );
    assert.equal(resolveAppRoute("/admin/messages?id=42"), "/admin/messages");
  });
});
