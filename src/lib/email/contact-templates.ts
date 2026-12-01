import {
  isLoopbackHostname,
  isProductionEnvironment,
} from "@/lib/site-url";

/**
 * Escapes HTML metacharacters so user-submitted content can never inject markup
 * or scripts into transactional HTML emails.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Strips CR, LF, and NUL control characters from header/single-line text.
 */
export function sanitizeHeaderText(input: string): string {
  return input.replace(/[\r\n\0]+/g, " ").replace(/\s+/g, " ").trim();
}

export function formatEmailDate(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  const formattedIst = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
  return `${formattedIst} IST`;
}

export function formatReplySubject(originalSubject: string): string {
  const cleaned = sanitizeHeaderText(originalSubject);
  if (/^re\s*:/i.test(cleaned)) {
    return cleaned.slice(0, 200);
  }
  return `Re: ${cleaned}`.slice(0, 200);
}

function renderMultilineHtml(text: string): string {
  return escapeHtml(text.trim()).replace(/\r?\n/g, "<br />");
}

function resolveSafeSiteOrigin(
  rawSiteUrl?: string | null,
  disallowLoopback = isProductionEnvironment()
): string | null {
  if (!rawSiteUrl) return null;
  try {
    const parsed = new URL(rawSiteUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (disallowLoopback && isLoopbackHostname(parsed.hostname)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildAdminMessageUrl(
  messageId: string,
  siteUrl?: string | null
): string | null {
  const origin = resolveSafeSiteOrigin(siteUrl);
  if (!origin) return null;
  return `${origin}/admin/messages?id=${encodeURIComponent(messageId)}`;
}

function renderEmailShell(params: {
  eyebrow: string;
  heading: string;
  subheading: string;
  bodyHtml: string;
  footerNote: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F3F1E8;color:#17221E;font-family:Georgia,'Times New Roman',serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#F3F1E8;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:620px;background-color:#FFFFFF;border-radius:18px;overflow:hidden;border:1px solid #D5DDD7;">
          <tr>
            <td style="background-color:#183D32;padding:28px 32px;border-bottom:3px solid #C6A66A;">
              <p style="margin:0 0 8px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#C6A66A;">
                ${escapeHtml(params.eyebrow)}
              </p>
              <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.3;font-weight:600;color:#FFFFFF;">
                ${escapeHtml(params.heading)}
              </h1>
              <p style="margin:8px 0 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;line-height:1.5;color:#DCE6DE;">
                ${escapeHtml(params.subheading)}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.65;color:#263B35;">
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#F9F8F3;padding:18px 32px;border-top:1px solid #DCE6DE;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;line-height:1.55;color:#4D5E57;">
              ${escapeHtml(params.footerNote)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildAdminContactNotificationEmail(params: {
  messageId: string;
  senderName: string;
  senderEmail: string;
  district?: string | null;
  subject: string;
  message: string;
  createdAt: string;
  siteUrl?: string | null;
}): { subject: string; html: string; text: string } {
  const safeSender = sanitizeHeaderText(params.senderName);
  const safeEmail = sanitizeHeaderText(params.senderEmail);
  const safeDistrict = params.district
    ? sanitizeHeaderText(params.district)
    : null;
  const safeSubject = sanitizeHeaderText(params.subject);
  const submittedLabel = formatEmailDate(params.createdAt);
  const adminUrl = buildAdminMessageUrl(params.messageId, params.siteUrl);

  const emailSubject = `[Rijāl al-Fajr Contact] ${safeSubject}`.slice(0, 180);

  const ctaHtml = adminUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 6px 0;">
        <tr>
          <td style="border-radius:10px;background-color:#183D32;">
            <a href="${escapeHtml(adminUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              Open Message in Admin Console &rarr;
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:8px 0 0 0;font-size:12px;color:#4D5E57;word-break:break-all;">
        Direct link: <a href="${escapeHtml(adminUrl)}" style="color:#183D32;">${escapeHtml(adminUrl)}</a>
      </p>`
    : `<p style="margin:20px 0 0 0;font-size:12px;color:#4D5E57;">
        Sign in to the Stewardship Console and open <strong>Contact Messages</strong> to review and reply.
      </p>`;

  const bodyHtml = `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#F3F1E8;border:1px solid #DCE6DE;border-radius:12px;margin-bottom:22px;">
      <tr>
        <td style="padding:16px 20px;">
          <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="font-size:13px;line-height:1.55;">
            <tr>
              <td style="padding:4px 12px 4px 0;color:#4D5E57;width:110px;vertical-align:top;"><strong>From</strong></td>
              <td style="padding:4px 0;color:#183D32;">${escapeHtml(safeSender)}</td>
            </tr>
            <tr>
              <td style="padding:4px 12px 4px 0;color:#4D5E57;vertical-align:top;"><strong>Reply-To</strong></td>
              <td style="padding:4px 0;color:#183D32;"><a href="mailto:${escapeHtml(safeEmail)}" style="color:#183D32;">${escapeHtml(safeEmail)}</a></td>
            </tr>
            ${
              safeDistrict
                ? `<tr>
                    <td style="padding:4px 12px 4px 0;color:#4D5E57;vertical-align:top;"><strong>District</strong></td>
                    <td style="padding:4px 0;color:#183D32;">${escapeHtml(safeDistrict)}</td>
                  </tr>`
                : ""
            }
            <tr>
              <td style="padding:4px 12px 4px 0;color:#4D5E57;vertical-align:top;"><strong>Subject</strong></td>
              <td style="padding:4px 0;color:#183D32;">${escapeHtml(safeSubject)}</td>
            </tr>
            <tr>
              <td style="padding:4px 12px 4px 0;color:#4D5E57;vertical-align:top;"><strong>Submitted</strong></td>
              <td style="padding:4px 0;color:#183D32;">${escapeHtml(submittedLabel)}</td>
            </tr>
            <tr>
              <td style="padding:4px 12px 4px 0;color:#4D5E57;vertical-align:top;"><strong>Reference</strong></td>
              <td style="padding:4px 0;color:#7C5F2A;font-family:monospace;font-size:12px;">${escapeHtml(params.messageId)}</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#7C5F2A;">
      Visitor Message
    </p>
    <div style="background-color:#FFFFFF;border:1px solid #DCE6DE;border-left:4px solid #C6A66A;border-radius:10px;padding:16px 18px;color:#17221E;font-size:14px;line-height:1.7;">
      ${renderMultilineHtml(params.message)}
    </div>

    ${ctaHtml}
  `;

  const html = renderEmailShell({
    eyebrow: "Rijāl al-Fajr Kashmir · Contact Intake",
    heading: "New Community Enquiry Received",
    subheading:
      "A visitor submitted a message via the website contact form. Replying directly uses the visitor address via Reply-To, or respond from the Admin Console.",
    bodyHtml,
    footerNote:
      "Rijāl al-Fajr Kashmir Stewardship Console · Stored securely in Supabase. Replying inside /admin/messages records full reply history and audit logs.",
  });

  const textLines = [
    "RIJAL AL-FAJR KASHMIR — NEW CONTACT ENQUIRY",
    "==========================================",
    `From: ${safeSender}`,
    `Email (Reply-To): ${safeEmail}`,
    ...(safeDistrict ? [`District: ${safeDistrict}`] : []),
    `Subject: ${safeSubject}`,
    `Submitted: ${submittedLabel}`,
    `Reference ID: ${params.messageId}`,
    "",
    "Message:",
    "--------",
    params.message.trim(),
    "",
    adminUrl
      ? `Open in Admin Console: ${adminUrl}`
      : "Open /admin/messages in the Stewardship Console to review and reply.",
  ];

  return {
    subject: emailSubject,
    html,
    text: textLines.join("\n"),
  };
}

export function buildContactReplyEmail(params: {
  recipientName: string;
  originalSubject: string;
  originalMessage: string;
  originalCreatedAt: string;
  replyBody: string;
  adminDisplayName: string;
  messageId: string;
  customSubject?: string;
}): { subject: string; html: string; text: string } {
  const safeRecipient = sanitizeHeaderText(params.recipientName);
  const safeAdmin = sanitizeHeaderText(params.adminDisplayName);
  const subject = params.customSubject
    ? formatReplySubject(params.customSubject)
    : formatReplySubject(params.originalSubject);
  const originalDate = formatEmailDate(params.originalCreatedAt);

  const bodyHtml = `
    <p style="margin:0 0 16px 0;color:#183D32;">
      As-salāmu ʿalaykum ${escapeHtml(safeRecipient)},
    </p>
    <div style="margin:0 0 22px 0;color:#17221E;font-size:14px;line-height:1.7;">
      ${renderMultilineHtml(params.replyBody)}
    </div>
    <p style="margin:0 0 22px 0;font-size:13px;color:#4D5E57;">
      Warm regards,<br />
      <strong style="color:#183D32;">${escapeHtml(safeAdmin)}</strong><br />
      Rijāl al-Fajr Kashmir Coordination Team
    </p>

    <div style="border-top:1px solid #DCE6DE;padding-top:18px;margin-top:18px;">
      <p style="margin:0 0 8px 0;font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#7C5F2A;">
        Your Original Message (${escapeHtml(originalDate)})
      </p>
      <div style="background-color:#F3F1E8;border:1px solid #DCE6DE;border-left:3px solid #183D32;border-radius:10px;padding:14px 16px;font-size:13px;line-height:1.6;color:#263B35;">
        <p style="margin:0 0 6px 0;"><strong>Subject:</strong> ${escapeHtml(sanitizeHeaderText(params.originalSubject))}</p>
        <div>${renderMultilineHtml(params.originalMessage)}</div>
      </div>
    </div>
  `;

  const html = renderEmailShell({
    eyebrow: "Rijāl al-Fajr Kashmir · Coordination Response",
    heading: sanitizeHeaderText(params.originalSubject),
    subheading: "Response from the Rijāl al-Fajr Kashmir team",
    bodyHtml,
    footerNote: `Reference ID: ${params.messageId} · Rooted in Fajr, Steadfast in Sunnah across the Kashmir Valley.`,
  });

  const text = [
    `As-salāmu ʿalaykum ${safeRecipient},`,
    "",
    params.replyBody.trim(),
    "",
    "Warm regards,",
    safeAdmin,
    "Rijāl al-Fajr Kashmir Coordination Team",
    "",
    "------------------------------------------",
    `Your Original Message (${originalDate}):`,
    `Subject: ${sanitizeHeaderText(params.originalSubject)}`,
    params.originalMessage.trim(),
    `Reference ID: ${params.messageId}`,
  ].join("\n");

  return {
    subject,
    html,
    text,
  };
}
