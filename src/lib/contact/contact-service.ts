import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import {
  contactMessageSchema,
  contactReplySchema,
  contactToggleReadSchema,
} from "@/lib/validations/schemas";
import {
  buildAdminContactNotificationEmail,
  buildContactReplyEmail,
  formatReplySubject,
  sanitizeHeaderText,
} from "@/lib/email/contact-templates";
import {
  readContactEmailConfig,
  redactEmailSecrets,
  resolveConfiguredFromEmail,
  sendTransactionalEmail,
  type SmtpTransportLike,
} from "@/lib/email/mailer";
import {
  extractRequestOriginHeaders,
  type RequestOriginHeaders,
} from "@/lib/site-url";
import { schedulePushOutboxFlush } from "@/lib/push/expo-push-service";
import type {
  AccountStatus,
  ContactMessage,
  ContactMessageReply,
  UserRole,
} from "@/lib/types/database";

const DUPLICATE_CONTENT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const MAX_SUBMISSIONS_PER_IP = 5;
const MAX_SUBMISSIONS_PER_EMAIL = 4;
const MIN_HUMAN_SUBMIT_MS = 500;

export interface ContactServiceDeps {
  adminSupabase?: SupabaseClient | null;
  userSupabase?: SupabaseClient | null;
  fetchImpl?: typeof fetch;
  smtpCreateTransport?: (options: Record<string, unknown>) => SmtpTransportLike;
  env?: Partial<Record<string, string | undefined>>;
  requestHeaders?: Headers | RequestOriginHeaders | null;
  now?: () => Date;
}

export interface SubmitContactInput {
  senderName: unknown;
  email: unknown;
  district?: unknown;
  subject: unknown;
  message: unknown;
  website?: unknown;
  idempotencyKey?: unknown;
  formStartedAt?: unknown;
  clientIp?: string | null;
}

export interface SubmitContactResult {
  error?: string;
  fieldErrors?: Partial<
    Record<"senderName" | "email" | "district" | "subject" | "message", string>
  >;
  success?: string;
  referenceId?: string;
  submittedAt?: string;
  duplicate?: boolean;
  code?:
    | "VALIDATION_ERROR"
    | "SPAM_DETECTED"
    | "DUPLICATE_SUBMISSION"
    | "RATE_LIMITED"
    | "BACKEND_UNAVAILABLE"
    | "DB_ERROR";
  adminEmailStatus?: "pending" | "sent" | "failed";
}

export interface AdminActor {
  actorUserId: string;
  actorDisplayName: string;
  actorRole: UserRole;
  actorStatus: AccountStatus;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizeForFingerprint(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function computeSubmissionFingerprint(params: {
  email: string;
  subject: string;
  message: string;
}): string {
  return sha256Hex(
    `${normalizeForFingerprint(params.email)}|${normalizeForFingerprint(
      params.subject
    )}|${normalizeForFingerprint(params.message)}`
  );
}

function isMissingColumnOrFunctionError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "42883" || error.code === "PGRST202") {
    return true;
  }
  return Boolean(
    error.message &&
      /column .* does not exist|could not find .* column|function .* does not exist/i.test(
        error.message
      )
  );
}

function isUniqueViolation(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  return Boolean(
    error && (error.code === "23505" || /duplicate key value/i.test(error.message ?? ""))
  );
}

function isAuthorizedAdmin(actor: AdminActor): boolean {
  return (
    actor.actorStatus === "active" &&
    (actor.actorRole === "moderator" || actor.actorRole === "super_admin")
  );
}

function resolveAdminDb(deps?: ContactServiceDeps): SupabaseClient | null {
  if (deps?.adminSupabase !== undefined) {
    return deps.adminSupabase;
  }
  return hasSupabaseServiceRole() ? createSupabaseAdminClient() : null;
}

async function consumeContactRateLimitSafe(
  adminDb: SupabaseClient,
  scopeKey: string,
  action: string,
  maxAttempts: number,
  windowSeconds: number
): Promise<{ allowed: boolean; skipped?: boolean }> {
  const { data, error } = await adminDb.rpc("consume_contact_rate_limit", {
    p_scope_key: scopeKey,
    p_action: action,
    p_max_attempts: maxAttempts,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    if (isMissingColumnOrFunctionError(error)) {
      return { allowed: true, skipped: true };
    }
    console.error(
      "Contact rate-limit check failed:",
      redactEmailSecrets(error.message)
    );
    return { allowed: true, skipped: true };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof row.allowed === "boolean") {
    return { allowed: row.allowed };
  }
  return { allowed: true };
}

async function dispatchContactAdminNotifications(
  adminDb: SupabaseClient,
  params: {
    messageId: string;
    senderName: string;
    senderEmail: string;
    district: string | null;
    subject: string;
  }
): Promise<{ createdCount: number }> {
  const { data: admins, error: adminsErr } = await adminDb
    .from("profiles")
    .select("id")
    .eq("status", "active")
    .in("role", ["moderator", "super_admin"]);

  if (adminsErr || !admins || admins.length === 0) {
    return { createdCount: 0 };
  }

  const adminIds = [...new Set(admins.map((a) => String(a.id)).filter(Boolean))];
  if (adminIds.length === 0) return { createdCount: 0 };

  const referenceKey = `contact_message:${params.messageId}`;
  const title = `New contact: ${params.subject}`.slice(0, 140);
  const body = `${params.senderName} (${params.senderEmail})${
    params.district ? ` · ${params.district}` : ""
  }`.slice(0, 280);
  const linkUrl = `/admin/messages?id=${params.messageId}`;

  const rows = adminIds.map((recipientId) => ({
    recipient_id: recipientId,
    type: "contact_message" as const,
    title,
    body,
    link_url: linkUrl,
    reference_key: referenceKey,
  }));

  const { error: upsertErr } = await adminDb.from("notifications").upsert(rows, {
    onConflict: "recipient_id,reference_key",
    ignoreDuplicates: true,
  });

  if (!upsertErr) {
    schedulePushOutboxFlush();
    return { createdCount: rows.length };
  }

  // Compatibility fallback if migration 0019 is not yet applied (missing reference_key/enum value)
  if (
    isMissingColumnOrFunctionError(upsertErr) ||
    /invalid input value for enum notification_type/i.test(upsertErr.message ?? "")
  ) {
    const existing = await adminDb
      .from("notifications")
      .select("recipient_id")
      .eq("link_url", linkUrl)
      .in("recipient_id", adminIds);
    const alreadyNotified = new Set(
      (existing.data ?? []).map((r) => String(r.recipient_id))
    );
    const pendingRows = adminIds
      .filter((id) => !alreadyNotified.has(id))
      .map((recipientId) => ({
        recipient_id: recipientId,
        type: "system" as const,
        title,
        body,
        link_url: linkUrl,
      }));
    if (pendingRows.length > 0) {
      await adminDb.from("notifications").insert(pendingRows);
      schedulePushOutboxFlush();
    }
    return { createdCount: pendingRows.length };
  }

  console.error(
    "Failed creating admin contact notifications:",
    redactEmailSecrets(upsertErr.message)
  );
  return { createdCount: 0 };
}

async function deliverAdminNotificationEmail(
  adminDb: SupabaseClient | null,
  params: {
    messageId: string;
    senderName: string;
    senderEmail: string;
    district: string | null;
    subject: string;
    message: string;
    createdAt: string;
  },
  deps?: ContactServiceDeps
): Promise<{ status: "sent" | "failed"; error?: string; messageId?: string }> {
  const env = deps?.env ?? process.env;
  const reqHeaders = extractRequestOriginHeaders(deps?.requestHeaders);
  const cfg = readContactEmailConfig(env, reqHeaders);
  const nowIso = (deps?.now?.() ?? new Date()).toISOString();

  if (!cfg) {
    const safeErr =
      "Email delivery is not configured (RESEND_API_KEY, CONTACT_FROM_EMAIL, and CONTACT_ADMIN_EMAIL are required).";
    if (adminDb) {
      await adminDb
        .from("contact_messages")
        .update({
          admin_email_status: "failed",
          admin_email_error: safeErr,
        })
        .eq("id", params.messageId);
    }
    console.warn("Contact notification email skipped: provider not configured.");
    return { status: "failed", error: safeErr };
  }

  const rendered = buildAdminContactNotificationEmail({
    messageId: params.messageId,
    senderName: params.senderName,
    senderEmail: params.senderEmail,
    district: params.district,
    subject: params.subject,
    message: params.message,
    createdAt: params.createdAt,
    siteUrl: cfg.siteUrl,
  });

  const sendRes = await sendTransactionalEmail(
    {
      fromEmail: cfg.fromEmail,
      to: cfg.adminEmails,
      replyTo: params.senderEmail,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    },
    {
      fetchImpl: deps?.fetchImpl,
      smtpCreateTransport: deps?.smtpCreateTransport,
      env,
    }
  );

  if (sendRes.ok) {
    if (adminDb) {
      await adminDb
        .from("contact_messages")
        .update({
          admin_email_status: "sent",
          admin_email_sent_at: nowIso,
          admin_email_provider_id: sendRes.messageId ?? null,
          admin_email_error: null,
        })
        .eq("id", params.messageId);
    }
    return { status: "sent", messageId: sendRes.messageId };
  }

  const safeError = redactEmailSecrets(
    sendRes.error ?? "Failed to deliver admin notification email.",
    env
  );
  if (adminDb) {
    await adminDb
      .from("contact_messages")
      .update({
        admin_email_status: "failed",
        admin_email_error: safeError,
      })
      .eq("id", params.messageId);
  }
  console.error("Admin contact email delivery failed:", safeError);
  return { status: "failed", error: safeError };
}

export async function submitContactMessageService(
  input: SubmitContactInput,
  deps?: ContactServiceDeps
): Promise<SubmitContactResult> {
  const nowDate = deps?.now?.() ?? new Date();

  // 1. Bot & honeypot protection
  if (typeof input.website === "string" && input.website.trim().length > 0) {
    return {
      error: "Unable to process your submission. Please verify the form and try again.",
      code: "SPAM_DETECTED",
    };
  }

  if (
    typeof input.formStartedAt === "string" &&
    /^\d{10,16}$/.test(input.formStartedAt.trim())
  ) {
    const startedMs = Number(input.formStartedAt.trim());
    if (
      Number.isFinite(startedMs) &&
      nowDate.getTime() - startedMs < MIN_HUMAN_SUBMIT_MS &&
      nowDate.getTime() >= startedMs
    ) {
      return {
        error: "Please take a moment to review your message before submitting.",
        code: "SPAM_DETECTED",
      };
    }
  }

  // 2. Strict Zod validation
  const rawDistrict =
    typeof input.district === "string" ? input.district.trim() : "";
  const parsed = contactMessageSchema.safeParse({
    senderName: input.senderName,
    email: input.email,
    district: rawDistrict,
    subject: input.subject,
    message: input.message,
    idempotencyKey:
      typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "",
  });

  if (!parsed.success) {
    const fieldErrors: SubmitContactResult["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (
        (key === "senderName" ||
          key === "email" ||
          key === "district" ||
          key === "subject" ||
          key === "message") &&
        !fieldErrors[key]
      ) {
        fieldErrors[key] = issue.message;
      }
    }
    return {
      error:
        parsed.error.issues[0]?.message ??
        "Please complete all required fields accurately.",
      fieldErrors,
      code: "VALIDATION_ERROR",
    };
  }

  if (
    parsed.data.district &&
    !KASHMIR_DISTRICTS.includes(
      parsed.data.district as (typeof KASHMIR_DISTRICTS)[number]
    )
  ) {
    return {
      error: "Please select a valid district from the list or leave it blank.",
      fieldErrors: {
        district: "Please select a valid district from the list.",
      },
      code: "VALIDATION_ERROR",
    };
  }

  const adminDb = resolveAdminDb(deps);
  const writeDb = adminDb ?? deps?.userSupabase ?? null;
  if (!writeDb) {
    return {
      error:
        "Backend connection is not configured yet. Please configure Supabase environment variables.",
      code: "BACKEND_UNAVAILABLE",
    };
  }

  const idempotencyKey = parsed.data.idempotencyKey || null;
  const fingerprint = computeSubmissionFingerprint({
    email: parsed.data.email,
    subject: parsed.data.subject,
    message: parsed.data.message,
  });

  // 3. Idempotency + duplicate-content + rate-limit checks via service_role DB client
  if (adminDb) {
    if (idempotencyKey) {
      const { data: existingByKey, error: keyErr } = await adminDb
        .from("contact_messages")
        .select("id, created_at, admin_email_status")
        .eq("submit_idempotency_key", idempotencyKey)
        .maybeSingle();

      if (!keyErr && existingByKey) {
        return {
          success:
            "Thank you for reaching out. Your message has already been received and our coordinators will respond to your email.",
          referenceId: String(existingByKey.id),
          submittedAt: String(existingByKey.created_at),
          duplicate: true,
          adminEmailStatus:
            (existingByKey.admin_email_status as "pending" | "sent" | "failed") ??
            "pending",
        };
      }
    }

    const cutoffIso = new Date(
      nowDate.getTime() - DUPLICATE_CONTENT_WINDOW_MS
    ).toISOString();
    const { data: recentDuplicate, error: dupErr } = await adminDb
      .from("contact_messages")
      .select("id, created_at")
      .eq("submission_fingerprint", fingerprint)
      .gte("created_at", cutoffIso)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!dupErr && recentDuplicate) {
      return {
        error:
          "This message was already submitted recently. Please wait before sending the same enquiry again.",
        code: "DUPLICATE_SUBMISSION",
        referenceId: String(recentDuplicate.id),
      };
    }

    const emailScope = `email:${sha256Hex(parsed.data.email)}`;
    const emailLimit = await consumeContactRateLimitSafe(
      adminDb,
      emailScope,
      "contact_submit",
      MAX_SUBMISSIONS_PER_EMAIL,
      RATE_LIMIT_WINDOW_SECONDS
    );
    if (!emailLimit.allowed) {
      return {
        error:
          "You have sent several messages recently. Please wait a few minutes before submitting another enquiry.",
        code: "RATE_LIMITED",
      };
    }

    if (input.clientIp && input.clientIp.trim()) {
      const ipScope = `ip:${sha256Hex(input.clientIp.trim())}`;
      const ipLimit = await consumeContactRateLimitSafe(
        adminDb,
        ipScope,
        "contact_submit",
        MAX_SUBMISSIONS_PER_IP,
        RATE_LIMIT_WINDOW_SECONDS
      );
      if (!ipLimit.allowed) {
        return {
          error:
            "Too many contact requests from this connection right now. Please try again in a few minutes.",
          code: "RATE_LIMITED",
        };
      }
    }
  }

  // 4. Persist contact submission
  const baseRow = {
    sender_name: parsed.data.senderName,
    email: parsed.data.email,
    district: parsed.data.district || null,
    subject: parsed.data.subject,
    message: parsed.data.message,
    is_resolved: false,
  };

  let savedId: string | undefined;
  let savedCreatedAt: string = nowDate.toISOString();
  let usedFullSchema = true;

  if (adminDb) {
    const insertRes = await adminDb
      .from("contact_messages")
      .insert({
        ...baseRow,
        is_read: false,
        reply_status: "pending",
        reply_count: 0,
        admin_email_status: "pending",
        submission_fingerprint: fingerprint,
        submit_idempotency_key: idempotencyKey,
      })
      .select("id, created_at")
      .single();

    if (insertRes.error) {
      if (isUniqueViolation(insertRes.error) && idempotencyKey) {
        const { data: existingRow } = await adminDb
          .from("contact_messages")
          .select("id, created_at, admin_email_status")
          .eq("submit_idempotency_key", idempotencyKey)
          .maybeSingle();
        if (existingRow) {
          return {
            success:
              "Thank you for reaching out. Your message has already been received and our coordinators will respond to your email.",
            referenceId: String(existingRow.id),
            submittedAt: String(existingRow.created_at),
            duplicate: true,
            adminEmailStatus:
              (existingRow.admin_email_status as
                | "pending"
                | "sent"
                | "failed") ?? "pending",
          };
        }
      }

      if (isMissingColumnOrFunctionError(insertRes.error)) {
        usedFullSchema = false;
        const fallbackRes = await adminDb
          .from("contact_messages")
          .insert(baseRow)
          .select("id, created_at")
          .single();
        if (fallbackRes.error || !fallbackRes.data) {
          return {
            error: "Could not send message right now. Please try again.",
            code: "DB_ERROR",
          };
        }
        savedId = String(fallbackRes.data.id);
        savedCreatedAt = String(fallbackRes.data.created_at);
      } else {
        console.error(
          "Failed saving contact message:",
          redactEmailSecrets(insertRes.error.message)
        );
        return {
          error: "Could not send message right now. Please try again.",
          code: "DB_ERROR",
        };
      }
    } else if (insertRes.data) {
      savedId = String(insertRes.data.id);
      savedCreatedAt = String(insertRes.data.created_at);
    }
  } else {
    // Public anon fallback when SUPABASE_SERVICE_ROLE_KEY is absent (anon cannot SELECT inserted rows under RLS)
    usedFullSchema = false;
    const { error: anonInsertErr } = await writeDb
      .from("contact_messages")
      .insert(baseRow);
    if (anonInsertErr) {
      return {
        error: "Could not send message right now. Please try again.",
        code: "DB_ERROR",
      };
    }
  }

  // 5. Persistent in-dashboard notification & admin email delivery (best-effort after save)
  let emailStatus: "pending" | "sent" | "failed" = "pending";
  if (adminDb && savedId) {
    await dispatchContactAdminNotifications(adminDb, {
      messageId: savedId,
      senderName: parsed.data.senderName,
      senderEmail: parsed.data.email,
      district: parsed.data.district || null,
      subject: parsed.data.subject,
    });

    const emailRes = await deliverAdminNotificationEmail(
      usedFullSchema ? adminDb : null,
      {
        messageId: savedId,
        senderName: parsed.data.senderName,
        senderEmail: parsed.data.email,
        district: parsed.data.district || null,
        subject: parsed.data.subject,
        message: parsed.data.message,
        createdAt: savedCreatedAt,
      },
      deps
    );
    emailStatus = emailRes.status;
  }

  return {
    success:
      "JazākAllāhu Khayran for reaching out. Your message has been received and forwarded to our coordination team.",
    referenceId: savedId,
    submittedAt: savedCreatedAt,
    adminEmailStatus: emailStatus,
  };
}

export async function toggleContactMessageReadService(
  input: { messageId: string; isRead: boolean },
  actor: AdminActor,
  deps?: ContactServiceDeps
): Promise<{ error?: string; message?: ContactMessage }> {
  if (!isAuthorizedAdmin(actor)) {
    return {
      error: "Only active platform moderators and super admins can update contact messages.",
    };
  }

  const parsed = contactToggleReadSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid request." };
  }

  const db = resolveAdminDb(deps) ?? deps?.userSupabase ?? null;
  if (!db) return { error: "Backend not configured." };

  const nowIso = (deps?.now?.() ?? new Date()).toISOString();
  const updatePayload = parsed.data.isRead
    ? { is_read: true, read_at: nowIso, read_by: actor.actorUserId }
    : { is_read: false, read_at: null, read_by: null };

  const { data, error } = await db
    .from("contact_messages")
    .update(updatePayload)
    .eq("id", parsed.data.messageId)
    .select("*")
    .maybeSingle();

  if (error) {
    if (isMissingColumnOrFunctionError(error)) {
      return {
        error:
          "Contact management columns are not applied yet. Please run migration 0019_contact_system.sql.",
      };
    }
    return { error: "Unable to update message read status." };
  }
  if (!data) return { error: "Contact message not found." };

  await db.from("moderation_logs").insert({
    actor_id: actor.actorUserId,
    action: parsed.data.isRead
      ? "contact_message_marked_read"
      : "contact_message_marked_unread",
    target_table: "contact_messages",
    target_id: parsed.data.messageId,
    metadata: {},
  });

  return { message: data as ContactMessage };
}

export async function sendContactReplyService(
  input: { messageId: string; subject?: string; body: string },
  actor: AdminActor,
  deps?: ContactServiceDeps
): Promise<{
  error?: string;
  reply?: ContactMessageReply;
  message?: ContactMessage;
}> {
  if (!isAuthorizedAdmin(actor)) {
    return {
      error: "Only active platform moderators and super admins can reply to contact messages.",
    };
  }

  const db = resolveAdminDb(deps) ?? deps?.userSupabase ?? null;
  if (!db) return { error: "Backend not configured." };

  const { data: msgRow, error: fetchErr } = await db
    .from("contact_messages")
    .select("*")
    .eq("id", input.messageId)
    .maybeSingle();

  if (fetchErr) {
    if (isMissingColumnOrFunctionError(fetchErr)) {
      return {
        error:
          "Contact management tables are not applied yet. Please run migration 0019_contact_system.sql.",
      };
    }
    return { error: "Unable to load contact message." };
  }
  if (!msgRow) return { error: "Contact message not found." };

  const msg = msgRow as ContactMessage;
  const resolvedSubject = formatReplySubject(
    input.subject && input.subject.trim() ? input.subject : msg.subject
  );

  const parsed = contactReplySchema.safeParse({
    messageId: input.messageId,
    subject: resolvedSubject,
    body: input.body,
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Please review your reply fields.",
    };
  }

  const env = deps?.env ?? process.env;
  const rawFrom = resolveConfiguredFromEmail(env) ?? "(unconfigured)";
  const nowIso = (deps?.now?.() ?? new Date()).toISOString();

  const emailContent = buildContactReplyEmail({
    recipientName: msg.sender_name,
    originalSubject: msg.subject,
    originalMessage: msg.message,
    originalCreatedAt: msg.created_at,
    replyBody: parsed.data.body,
    adminDisplayName: actor.actorDisplayName,
    messageId: msg.id,
    customSubject: parsed.data.subject,
  });

  const sendRes = await sendTransactionalEmail(
    {
      to: msg.email,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    },
    {
      fetchImpl: deps?.fetchImpl,
      smtpCreateTransport: deps?.smtpCreateTransport,
      env,
    }
  );

  const replyInsert = {
    contact_message_id: msg.id,
    admin_id: actor.actorUserId,
    sender_email: sanitizeHeaderText(rawFrom),
    recipient_email: msg.email,
    subject: emailContent.subject,
    body: parsed.data.body,
    delivery_status: sendRes.ok ? ("sent" as const) : ("failed" as const),
    provider_message_id: sendRes.ok ? sendRes.messageId ?? null : null,
    error_message: sendRes.ok
      ? null
      : redactEmailSecrets(sendRes.error ?? "Email delivery failed.", env),
    sent_at: sendRes.ok ? nowIso : null,
  };

  const { data: savedReply, error: replyInsertErr } = await db
    .from("contact_message_replies")
    .insert(replyInsert)
    .select("*")
    .single();

  if (replyInsertErr) {
    console.error(
      "Failed persisting contact reply audit row:",
      redactEmailSecrets(replyInsertErr.message, env)
    );
  }

  if (!sendRes.ok) {
    // Never mark a message as replied when email delivery failed
    if (msg.reply_status !== "replied") {
      await db
        .from("contact_messages")
        .update({ reply_status: "reply_failed" })
        .eq("id", msg.id);
    }

    await db.from("moderation_logs").insert({
      actor_id: actor.actorUserId,
      action: "contact_message_reply_failed",
      target_table: "contact_messages",
      target_id: msg.id,
      metadata: {
        error: replyInsert.error_message,
      },
    });

    return {
      error:
        replyInsert.error_message ??
        "Email delivery failed. The reply was not sent and the message was not marked as replied.",
      reply: (savedReply as ContactMessageReply | undefined) ?? undefined,
    };
  }

  const nextReplyCount = (Number(msg.reply_count) || 0) + 1;
  const messageUpdates: Record<string, unknown> = {
    reply_status: "replied",
    replied_at: nowIso,
    replied_by: actor.actorUserId,
    reply_count: nextReplyCount,
    is_resolved: true,
    is_read: true,
  };
  if (!msg.is_read) {
    messageUpdates.read_at = nowIso;
    messageUpdates.read_by = actor.actorUserId;
  }

  const { data: updatedMsg } = await db
    .from("contact_messages")
    .update(messageUpdates)
    .eq("id", msg.id)
    .select("*")
    .maybeSingle();

  await db.from("moderation_logs").insert({
    actor_id: actor.actorUserId,
    action: "contact_message_replied",
    target_table: "contact_messages",
    target_id: msg.id,
    metadata: {
      replyId: savedReply?.id ?? null,
      subject: emailContent.subject,
      providerMessageId: sendRes.messageId ?? null,
    },
  });

  return {
    reply: (savedReply as ContactMessageReply | undefined) ?? undefined,
    message: (updatedMsg as ContactMessage | undefined) ?? msg,
  };
}

export async function retryContactAdminEmailService(
  messageId: string,
  actor: AdminActor,
  deps?: ContactServiceDeps
): Promise<{ error?: string; status?: "sent" | "failed" }> {
  if (!isAuthorizedAdmin(actor)) {
    return {
      error: "Only active platform moderators and super admins can retry contact email delivery.",
    };
  }
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) {
    return { error: "Invalid contact message identifier." };
  }

  const db = resolveAdminDb(deps) ?? deps?.userSupabase ?? null;
  if (!db) return { error: "Backend not configured." };

  const { data: msgRow, error: fetchErr } = await db
    .from("contact_messages")
    .select("*")
    .eq("id", messageId)
    .maybeSingle();

  if (fetchErr || !msgRow) {
    return { error: "Contact message not found." };
  }
  const msg = msgRow as ContactMessage;

  const emailRes = await deliverAdminNotificationEmail(
    db,
    {
      messageId: msg.id,
      senderName: msg.sender_name,
      senderEmail: msg.email,
      district: msg.district,
      subject: msg.subject,
      message: msg.message,
      createdAt: msg.created_at,
    },
    deps
  );

  await db.from("moderation_logs").insert({
    actor_id: actor.actorUserId,
    action:
      emailRes.status === "sent"
        ? "contact_admin_email_retried_sent"
        : "contact_admin_email_retried_failed",
    target_table: "contact_messages",
    target_id: msg.id,
    metadata: emailRes.error ? { error: emailRes.error } : {},
  });

  if (emailRes.status !== "sent") {
    return {
      error: emailRes.error ?? "Unable to deliver administrator notification email.",
      status: "failed",
    };
  }
  return { status: "sent" };
}
