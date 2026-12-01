import nodemailer, { type TransportOptions } from "nodemailer";
import { sanitizeHeaderText } from "@/lib/email/contact-templates";
import {
  resolveSiteOrigin,
  type RequestOriginHeaders,
} from "@/lib/site-url";

export type EmailProviderKind = "gmail_smtp" | "smtp" | "resend";

export interface EmailEnvConfig {
  provider: EmailProviderKind;
  apiKey?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPass?: string;
  fromEmail: string;
  adminEmails: string[];
  siteUrl: string | null;
}

export interface EmailConfigStatus {
  configured: boolean;
  provider: EmailProviderKind | null;
  missingVars: string[];
  hasCredentials: boolean;
  hasFromEmail: boolean;
  hasAdminEmail: boolean;
  fromEmail: string | null;
  adminEmailCount: number;
  configurationError?: string;
}

export interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  fromEmail?: string;
}

export interface SendEmailResult {
  ok: boolean;
  provider: EmailProviderKind;
  messageId?: string;
  code?:
    | "EMAIL_NOT_CONFIGURED"
    | "INVALID_EMAIL_INPUT"
    | "EMAIL_PROVIDER_ERROR"
    | "EMAIL_TIMEOUT";
  error?: string;
}

export interface SmtpTransportLike {
  sendMail(mailOptions: {
    from: string;
    to: string[];
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
  }): Promise<{ messageId?: string }>;
}

export interface MailerDeps {
  fetchImpl?: typeof fetch;
  smtpCreateTransport?: (options: Record<string, unknown>) => SmtpTransportLike;
  env?: Partial<Record<string, string | undefined>>;
}

const FREE_WEBMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.in",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "aol.com",
  "icloud.com",
]);

function extractEmailAddress(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed) || trimmed.length > 320) {
    return null;
  }
  const angleMatch =
    /^[^<>]{1,120}<\s*([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)\s*>$/.exec(trimmed);
  if (angleMatch) {
    return angleMatch[1].length <= 254 ? angleMatch[1].toLowerCase() : null;
  }
  if (
    /^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(trimmed) &&
    trimmed.length <= 254
  ) {
    return trimmed.toLowerCase();
  }
  return null;
}

function isValidEmailOrDisplayAddress(value: string): boolean {
  return extractEmailAddress(value) !== null;
}

function isFreeWebmailAddress(value: string): boolean {
  const email = extractEmailAddress(value);
  if (!email) return false;
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return FREE_WEBMAIL_DOMAINS.has(domain);
}

function parseAddressList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((entry) => sanitizeHeaderText(entry))
    .filter((entry) => isValidEmailOrDisplayAddress(entry));
}

function normalizeAppPassword(raw?: string): string {
  return (raw ?? "").replace(/\s+/g, "").trim();
}

export function resolveConfiguredFromEmail(
  envOverride?: Partial<Record<string, string | undefined>>
): string | null {
  const env = envOverride ?? process.env;
  const explicit = env.CONTACT_FROM_EMAIL?.trim() ?? "";
  if (explicit && isValidEmailOrDisplayAddress(explicit)) {
    return sanitizeHeaderText(explicit);
  }
  const gmailUser = env.GMAIL_USER?.trim() ?? "";
  if (gmailUser && isValidEmailOrDisplayAddress(gmailUser)) {
    return `Rijāl al-Fajr Kashmir <${sanitizeHeaderText(gmailUser)}>`;
  }
  const smtpUser = env.SMTP_USER?.trim() ?? "";
  if (smtpUser && isValidEmailOrDisplayAddress(smtpUser)) {
    return `Rijāl al-Fajr Kashmir <${sanitizeHeaderText(smtpUser)}>`;
  }
  return null;
}

function resolveConfiguredAdminEmails(
  envOverride?: Partial<Record<string, string | undefined>>
): string[] {
  const env = envOverride ?? process.env;
  const explicitList = parseAddressList(env.CONTACT_ADMIN_EMAIL);
  if (explicitList.length > 0) return explicitList;

  const gmailUser = env.GMAIL_USER?.trim() ?? "";
  if (gmailUser && isValidEmailOrDisplayAddress(gmailUser)) {
    return [sanitizeHeaderText(gmailUser)];
  }
  return [];
}

export function redactEmailSecrets(
  input: string,
  env?: Partial<Record<string, string | undefined>>
): string {
  const sourceEnv = env ?? process.env;
  let out = input;
  const rawAppPassword = sourceEnv.GMAIL_APP_PASSWORD?.trim();
  const normalizedAppPassword = normalizeAppPassword(
    sourceEnv.GMAIL_APP_PASSWORD
  );
  const candidateSecrets = [
    sourceEnv.RESEND_API_KEY,
    rawAppPassword,
    normalizedAppPassword,
    sourceEnv.SMTP_PASS,
    sourceEnv.SUPABASE_SERVICE_ROLE_KEY,
    sourceEnv.CLOUDINARY_API_SECRET,
  ].filter((v): v is string => Boolean(v && v.trim().length >= 6));

  for (const secret of candidateSecrets) {
    out = out.split(secret).join("[REDACTED]");
  }
  out = out.replace(/\bre_[A-Za-z0-9_]{8,}\b/g, "re_[REDACTED]");
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
  return out.slice(0, 500);
}

export function getContactEmailConfigStatus(
  envOverride?: Partial<Record<string, string | undefined>>
): EmailConfigStatus {
  const env = envOverride ?? process.env;
  const gmailUser = env.GMAIL_USER?.trim() ?? "";
  const gmailPass = normalizeAppPassword(env.GMAIL_APP_PASSWORD);
  const smtpHost = env.SMTP_HOST?.trim() ?? "";
  const smtpUser = env.SMTP_USER?.trim() ?? "";
  const smtpPass = env.SMTP_PASS?.trim() ?? "";
  const resendKey = env.RESEND_API_KEY?.trim() ?? "";

  const fromEmail = resolveConfiguredFromEmail(env);
  const adminEmails = resolveConfiguredAdminEmails(env);
  const hasFromEmail = Boolean(fromEmail);
  const hasAdminEmail = adminEmails.length > 0;

  // 1. Prefer Gmail SMTP when GMAIL_USER or GMAIL_APP_PASSWORD is set
  if (gmailUser || gmailPass) {
    const missing: string[] = [];
    if (!isValidEmailOrDisplayAddress(gmailUser)) missing.push("GMAIL_USER");
    if (gmailPass.length < 8) missing.push("GMAIL_APP_PASSWORD");
    if (!hasFromEmail) missing.push("CONTACT_FROM_EMAIL");
    if (!hasAdminEmail) missing.push("CONTACT_ADMIN_EMAIL");
    return {
      configured: missing.length === 0,
      provider: "gmail_smtp",
      missingVars: missing,
      hasCredentials:
        isValidEmailOrDisplayAddress(gmailUser) && gmailPass.length >= 8,
      hasFromEmail,
      hasAdminEmail,
      fromEmail,
      adminEmailCount: adminEmails.length,
    };
  }

  // 2. Generic SMTP if configured
  if (smtpHost || smtpUser || smtpPass) {
    const missing: string[] = [];
    if (!smtpHost) missing.push("SMTP_HOST");
    if (!smtpUser) missing.push("SMTP_USER");
    if (!smtpPass) missing.push("SMTP_PASS");
    if (!hasFromEmail) missing.push("CONTACT_FROM_EMAIL");
    if (!hasAdminEmail) missing.push("CONTACT_ADMIN_EMAIL");
    return {
      configured: missing.length === 0,
      provider: "smtp",
      missingVars: missing,
      hasCredentials: Boolean(smtpHost && smtpUser && smtpPass),
      hasFromEmail,
      hasAdminEmail,
      fromEmail,
      adminEmailCount: adminEmails.length,
    };
  }

  // 3. Resend custom-domain API if configured
  if (resendKey) {
    const missing: string[] = [];
    if (resendKey.length < 8) missing.push("RESEND_API_KEY");
    if (!hasFromEmail) missing.push("CONTACT_FROM_EMAIL");
    if (!hasAdminEmail) missing.push("CONTACT_ADMIN_EMAIL");

    if (fromEmail && isFreeWebmailAddress(fromEmail)) {
      return {
        configured: false,
        provider: "resend",
        missingVars: ["GMAIL_USER", "GMAIL_APP_PASSWORD"],
        hasCredentials: resendKey.length >= 8,
        hasFromEmail,
        hasAdminEmail,
        fromEmail,
        adminEmailCount: adminEmails.length,
        configurationError:
          "Resend cannot send from @gmail.com or other free webmail addresses. Configure GMAIL_USER and GMAIL_APP_PASSWORD for Gmail SMTP, or verify a custom domain in Resend.",
      };
    }

    return {
      configured: missing.length === 0,
      provider: "resend",
      missingVars: missing,
      hasCredentials: resendKey.length >= 8,
      hasFromEmail,
      hasAdminEmail,
      fromEmail,
      adminEmailCount: adminEmails.length,
    };
  }

  // Default unconfigured guidance recommends Gmail SMTP
  return {
    configured: false,
    provider: null,
    missingVars: ["GMAIL_USER", "GMAIL_APP_PASSWORD", "CONTACT_ADMIN_EMAIL"],
    hasCredentials: false,
    hasFromEmail,
    hasAdminEmail,
    fromEmail,
    adminEmailCount: adminEmails.length,
  };
}

export function readContactEmailConfig(
  envOverride?: Partial<Record<string, string | undefined>>,
  requestHeaders?: Headers | RequestOriginHeaders | null
): EmailEnvConfig | null {
  const env = envOverride ?? process.env;
  const status = getContactEmailConfigStatus(env);
  if (!status.configured || !status.provider || !status.fromEmail) {
    return null;
  }

  const adminEmails = resolveConfiguredAdminEmails(env);
  const siteUrl = resolveSiteOrigin({ env, requestHeaders });

  if (status.provider === "gmail_smtp") {
    return {
      provider: "gmail_smtp",
      smtpHost: "smtp.gmail.com",
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: env.GMAIL_USER!.trim(),
      smtpPass: normalizeAppPassword(env.GMAIL_APP_PASSWORD),
      fromEmail: status.fromEmail,
      adminEmails,
      siteUrl,
    };
  }

  if (status.provider === "smtp") {
    const portNum = Number(env.SMTP_PORT ?? 465);
    const port = Number.isFinite(portNum) && portNum > 0 ? portNum : 465;
    return {
      provider: "smtp",
      smtpHost: env.SMTP_HOST!.trim(),
      smtpPort: port,
      smtpSecure: port === 465,
      smtpUser: env.SMTP_USER!.trim(),
      smtpPass: env.SMTP_PASS!.trim(),
      fromEmail: status.fromEmail,
      adminEmails,
      siteUrl,
    };
  }

  return {
    provider: "resend",
    apiKey: env.RESEND_API_KEY!.trim(),
    fromEmail: status.fromEmail,
    adminEmails,
    siteUrl,
  };
}

async function sendViaSmtp(
  params: {
    provider: "gmail_smtp" | "smtp";
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
    to: string[];
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
  },
  deps?: MailerDeps
): Promise<SendEmailResult> {
  const env = deps?.env ?? process.env;
  const createTransport =
    deps?.smtpCreateTransport ??
    ((opts: Record<string, unknown>) =>
      nodemailer.createTransport(opts as unknown as TransportOptions));

  try {
    const transport = createTransport({
      host: params.host,
      port: params.port,
      secure: params.secure,
      auth: {
        user: params.user,
        pass: params.pass,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    const info = await transport.sendMail({
      from: params.from,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
    });

    return {
      ok: true,
      provider: params.provider,
      messageId: info.messageId || undefined,
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "SMTP email delivery failed.";
    const isTimeout = /timeout|ETIMEDOUT|ESOCKET/i.test(rawMsg);
    return {
      ok: false,
      provider: params.provider,
      code: isTimeout ? "EMAIL_TIMEOUT" : "EMAIL_PROVIDER_ERROR",
      error: redactEmailSecrets(rawMsg, env),
    };
  }
}

export async function sendTransactionalEmail(
  input: SendEmailInput,
  deps?: MailerDeps
): Promise<SendEmailResult> {
  const env = deps?.env ?? process.env;
  const status = getContactEmailConfigStatus(env);

  if (status.configurationError) {
    return {
      ok: false,
      provider: status.provider ?? "gmail_smtp",
      code: "EMAIL_NOT_CONFIGURED",
      error: status.configurationError,
    };
  }

  const fromRaw = (
    input.fromEmail ??
    resolveConfiguredFromEmail(env) ??
    ""
  ).trim();
  const gmailUser = env.GMAIL_USER?.trim() ?? "";
  const gmailPass = normalizeAppPassword(env.GMAIL_APP_PASSWORD);
  const smtpHost = env.SMTP_HOST?.trim() ?? "";
  const smtpUser = env.SMTP_USER?.trim() ?? "";
  const smtpPass = env.SMTP_PASS?.trim() ?? "";
  const resendKey = env.RESEND_API_KEY?.trim() ?? "";

  const activeProvider: EmailProviderKind =
    gmailUser && gmailPass.length >= 8
      ? "gmail_smtp"
      : smtpHost && smtpUser && smtpPass
      ? "smtp"
      : resendKey.length >= 8
      ? "resend"
      : "gmail_smtp";

  const hasSenderCreds =
    (gmailUser && gmailPass.length >= 8) ||
    (smtpHost && smtpUser && smtpPass) ||
    resendKey.length >= 8;

  if (!hasSenderCreds || !isValidEmailOrDisplayAddress(fromRaw)) {
    const missing = status.missingVars.filter(
      (v) => v !== "CONTACT_ADMIN_EMAIL"
    );
    return {
      ok: false,
      provider: activeProvider,
      code: "EMAIL_NOT_CONFIGURED",
      error: `Email delivery is not configured (${
        missing.length > 0
          ? missing.join(", ")
          : "GMAIL_USER, GMAIL_APP_PASSWORD, CONTACT_FROM_EMAIL"
      } required).`,
    };
  }

  const recipients = (Array.isArray(input.to) ? input.to : [input.to])
    .map((addr) => sanitizeHeaderText(addr))
    .filter((addr) => isValidEmailOrDisplayAddress(addr));

  if (recipients.length === 0) {
    return {
      ok: false,
      provider: activeProvider,
      code: "INVALID_EMAIL_INPUT",
      error: "No valid recipient email address provided.",
    };
  }

  const subject = sanitizeHeaderText(input.subject);
  if (!subject || subject.length > 200) {
    return {
      ok: false,
      provider: activeProvider,
      code: "INVALID_EMAIL_INPUT",
      error: "Email subject is missing or exceeds maximum length.",
    };
  }

  let replyTo: string | undefined;
  if (input.replyTo) {
    const cleanedReplyTo = sanitizeHeaderText(input.replyTo);
    if (!isValidEmailOrDisplayAddress(cleanedReplyTo)) {
      return {
        ok: false,
        provider: activeProvider,
        code: "INVALID_EMAIL_INPUT",
        error: "Invalid Reply-To email address.",
      };
    }
    replyTo = cleanedReplyTo;
  }

  const cleanFrom = sanitizeHeaderText(fromRaw);

  if (activeProvider === "gmail_smtp") {
    return sendViaSmtp(
      {
        provider: "gmail_smtp",
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        user: gmailUser,
        pass: gmailPass,
        from: cleanFrom,
        to: recipients,
        subject,
        html: input.html,
        text: input.text,
        replyTo,
      },
      deps
    );
  }

  if (activeProvider === "smtp") {
    const portNum = Number(env.SMTP_PORT ?? 465);
    const port = Number.isFinite(portNum) && portNum > 0 ? portNum : 465;
    return sendViaSmtp(
      {
        provider: "smtp",
        host: smtpHost,
        port,
        secure: port === 465,
        user: smtpUser,
        pass: smtpPass,
        from: cleanFrom,
        to: recipients,
        subject,
        html: input.html,
        text: input.text,
        replyTo,
      },
      deps
    );
  }

  if (isFreeWebmailAddress(cleanFrom)) {
    return {
      ok: false,
      provider: "resend",
      code: "EMAIL_NOT_CONFIGURED",
      error:
        "Resend cannot send from @gmail.com or free webmail addresses. Configure GMAIL_USER and GMAIL_APP_PASSWORD for Gmail SMTP.",
    };
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cleanFrom,
        to: recipients,
        subject,
        html: input.html,
        text: input.text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      error?: { message?: string };
      name?: string;
    };

    if (!response.ok || !payload.id) {
      const rawProviderMsg =
        payload.message ||
        payload.error?.message ||
        `Email provider rejected request (HTTP ${response.status}).`;
      return {
        ok: false,
        provider: "resend",
        code: "EMAIL_PROVIDER_ERROR",
        error: redactEmailSecrets(rawProviderMsg, env),
      };
    }

    return {
      ok: true,
      provider: "resend",
      messageId: payload.id,
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    const rawMsg = err instanceof Error ? err.message : "Email request failed.";
    return {
      ok: false,
      provider: "resend",
      code: isTimeout ? "EMAIL_TIMEOUT" : "EMAIL_PROVIDER_ERROR",
      error: isTimeout
        ? "Email provider timed out while sending message."
        : redactEmailSecrets(rawMsg, env),
    };
  }
}
