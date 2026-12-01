"use client";

import React, { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Inbox,
  Mail,
  MailOpen,
  RefreshCw,
  Search,
  Send,
  XCircle,
} from "lucide-react";
import {
  replyToContactMessageAction,
  retryContactAdminNotificationAction,
  toggleContactMessageReadAction,
} from "@/app/(admin)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FieldLabel, TextareaInput, TextInput } from "@/components/ui/FormFields";
import { formatReplySubject } from "@/lib/email/contact-templates";
import { contactReplySchema } from "@/lib/validations/schemas";
import type { ContactMessage, ContactMessageReply } from "@/lib/types/database";

type FilterTab = "all" | "unread" | "needs_reply" | "replied";

const LIST_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const DETAIL_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function getReplyBadge(status: ContactMessage["reply_status"]) {
  if (status === "replied") {
    return <Badge tone="success">Replied</Badge>;
  }
  if (status === "reply_failed") {
    return <Badge tone="danger">Reply Failed</Badge>;
  }
  return <Badge tone="gold">Pending Reply</Badge>;
}

export function ContactMessagesManager({
  initialMessages,
  initialTotalCount,
  initialSelectedId,
  schemaReady,
  emailConfigured,
  missingEmailVars,
}: {
  initialMessages: ContactMessage[];
  initialTotalCount: number;
  initialSelectedId?: string;
  schemaReady: boolean;
  emailConfigured: boolean;
  missingEmailVars: string[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [prevSource, setPrevSource] = useState(initialMessages);
  const [messages, setMessages] = useState<ContactMessage[]>(initialMessages);

  if (prevSource !== initialMessages) {
    setPrevSource(initialMessages);
    setMessages(initialMessages);
  }

  const defaultSelected =
    (initialSelectedId &&
      initialMessages.find((m) => m.id === initialSelectedId)?.id) ||
    initialMessages[0]?.id ||
    null;

  const [prevSelectedParam, setPrevSelectedParam] = useState(initialSelectedId);
  const [selectedId, setSelectedId] = useState<string | null>(defaultSelected);
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [replySubject, setReplySubject] = useState(() => {
    const initialMsg = initialMessages.find((m) => m.id === defaultSelected);
    return initialMsg ? formatReplySubject(initialMsg.subject) : "";
  });

  if (prevSelectedParam !== initialSelectedId) {
    setPrevSelectedParam(initialSelectedId);
    const matched = initialSelectedId
      ? messages.find((m) => m.id === initialSelectedId)
      : undefined;
    if (matched) {
      setSelectedId(matched.id);
      setReplySubject(formatReplySubject(matched.subject));
    }
  }
  const [replyBody, setReplyBody] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [pendingAction, startTransition] = useTransition();
  const [activeOperation, setActiveOperation] = useState<
    "read" | "reply" | "retry_alert" | null
  >(null);

  const unreadCount = useMemo(
    () => messages.filter((m) => !m.is_read).length,
    [messages]
  );
  const repliedCount = useMemo(
    () => messages.filter((m) => m.reply_status === "replied").length,
    [messages]
  );

  const filteredMessages = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (filterTab === "unread" && m.is_read) return false;
      if (filterTab === "needs_reply" && m.reply_status === "replied") {
        return false;
      }
      if (filterTab === "replied" && m.reply_status !== "replied") return false;
      if (!needle) return true;
      return (
        m.sender_name.toLowerCase().includes(needle) ||
        m.email.toLowerCase().includes(needle) ||
        m.subject.toLowerCase().includes(needle) ||
        (m.district ?? "").toLowerCase().includes(needle)
      );
    });
  }, [messages, filterTab, searchQuery]);

  const selectedMessage = useMemo(() => {
    if (!selectedId) return filteredMessages[0] ?? null;
    return (
      messages.find((m) => m.id === selectedId) ??
      filteredMessages[0] ??
      null
    );
  }, [messages, filteredMessages, selectedId]);

  function handleSelectMessage(msg: ContactMessage) {
    setSelectedId(msg.id);
    setReplySubject(formatReplySubject(msg.subject));
    setReplyBody("");
    setReplyError(null);
  }

  function handleToggleRead(msg: ContactMessage) {
    const targetRead = !msg.is_read;
    const previous = messages;
    setMessages((prev) =>
      prev.map((item) =>
        item.id === msg.id ? { ...item, is_read: targetRead } : item
      )
    );
    setActiveOperation("read");

    startTransition(async () => {
      try {
        const res = await toggleContactMessageReadAction({
          messageId: msg.id,
          isRead: targetRead,
        });
        if (res.error) {
          setMessages(previous);
          toast({
            title: "Could not update status",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({
          title: targetRead ? "Marked as read" : "Marked as unread",
          type: "success",
        });
        router.refresh();
      } catch {
        setMessages(previous);
        toast({
          title: "Connection error",
          description: "Unable to update message status right now.",
          type: "error",
        });
      } finally {
        setActiveOperation(null);
      }
    });
  }

  function handleRetryAdminEmail(msg: ContactMessage) {
    setActiveOperation("retry_alert");
    startTransition(async () => {
      try {
        const res = await retryContactAdminNotificationAction(msg.id);
        if (res.error || res.status !== "sent") {
          toast({
            title: "Notification retry failed",
            description:
              res.error ?? "Email provider could not send the admin alert.",
            type: "error",
          });
          router.refresh();
          return;
        }
        setMessages((prev) =>
          prev.map((item) =>
            item.id === msg.id
              ? {
                  ...item,
                  admin_email_status: "sent",
                  admin_email_error: null,
                  admin_email_sent_at: new Date().toISOString(),
                }
              : item
          )
        );
        toast({
          title: "Admin notification email sent",
          type: "success",
        });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to retry notification email right now.",
          type: "error",
        });
      } finally {
        setActiveOperation(null);
      }
    });
  }

  function handleSendReply(e: React.FormEvent, msg: ContactMessage) {
    e.preventDefault();
    setReplyError(null);

    const effectiveSubject = formatReplySubject(replySubject || msg.subject);
    const parsed = contactReplySchema.safeParse({
      messageId: msg.id,
      subject: effectiveSubject,
      body: replyBody,
    });

    if (!parsed.success) {
      setReplyError(
        parsed.error.issues[0]?.message ?? "Please review your reply fields."
      );
      return;
    }

    setActiveOperation("reply");
    startTransition(async () => {
      try {
        const res = await replyToContactMessageAction({
          messageId: msg.id,
          subject: parsed.data.subject,
          body: parsed.data.body,
        });

        const savedReply: ContactMessageReply | undefined = res.reply;
        if (savedReply) {
          setMessages((prev) =>
            prev.map((item) => {
              if (item.id !== msg.id) return item;
              const nextReplies = [...(item.replies ?? []), savedReply];
              if (res.error) {
                return {
                  ...item,
                  reply_status:
                    item.reply_status === "replied"
                      ? "replied"
                      : "reply_failed",
                  replies: nextReplies,
                };
              }
              return {
                ...item,
                is_read: true,
                is_resolved: true,
                reply_status: "replied",
                reply_count: item.reply_count + 1,
                replied_at: savedReply.sent_at ?? new Date().toISOString(),
                replies: nextReplies,
              };
            })
          );
        }

        if (res.error) {
          setReplyError(res.error);
          toast({
            title: "Reply delivery failed",
            description: res.error,
            type: "error",
          });
          router.refresh();
          return;
        }

        setReplyBody("");
        setReplyError(null);
        toast({
          title: "Reply sent",
          description: `Email delivered to ${msg.email}.`,
          type: "success",
        });
        router.refresh();
      } catch {
        setReplyError("Unable to send reply due to a connection error.");
        toast({
          title: "Connection error",
          description: "Unable to send reply right now.",
          type: "error",
        });
      } finally {
        setActiveOperation(null);
      }
    });
  }

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#4D5E57]">
            <span>Unread Messages</span>
            <Mail className="h-4 w-4 text-[#C6A66A]" />
          </div>
          <p className="mt-2 font-serif text-3xl font-semibold text-[#183D32]">
            {unreadCount}
          </p>
        </div>
        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#4D5E57]">
            <span>Total Messages</span>
            <Inbox className="h-4 w-4 text-[#183D32]" />
          </div>
          <p className="mt-2 font-serif text-3xl font-semibold text-[#183D32]">
            {initialTotalCount}
          </p>
        </div>
        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#4D5E57]">
            <span>Replied</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="mt-2 font-serif text-3xl font-semibold text-[#183D32]">
            {repliedCount}
          </p>
        </div>
      </div>

      {/* System Setup Banners */}
      {!schemaReady && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-xs text-amber-950 flex items-start gap-3"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <div>
            <p className="font-semibold">
              Database migration 0019 is pending execution
            </p>
            <p className="mt-0.5 leading-relaxed">
              Apply{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
                supabase/migrations/0019_contact_system.sql
              </code>{" "}
              in Supabase SQL Editor to enable read/unread tracking, persistent
              reply history, and duplicate notification protection.
            </p>
          </div>
        </div>
      )}

      {!emailConfigured && (
        <div
          role="status"
          className="rounded-2xl border border-[#C6A66A]/45 bg-[#FFF9EC] px-5 py-4 text-xs text-[#5E4720] flex items-start gap-3"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#9A742B] mt-0.5" />
          <div>
            <p className="font-semibold">
              Transactional email delivery (Gmail SMTP or Resend) is not fully configured
            </p>
            <p className="mt-0.5 leading-relaxed">
              Messages submitted on the contact page are saved securely in
              Supabase, but admin email alerts and direct replies require
              configuring:{" "}
              <span className="font-mono font-semibold">
                {missingEmailVars.join(", ")}
              </span>
              .
            </p>
          </div>
        </div>
      )}

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#183D32]/12 bg-white p-4">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "all", label: `All (${messages.length})` },
              { id: "unread", label: `Unread (${unreadCount})` },
              {
                id: "needs_reply",
                label: `Needs Reply (${messages.length - repliedCount})`,
              },
              { id: "replied", label: `Replied (${repliedCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                filterTab === tab.id
                  ? "bg-[#183D32] text-white"
                  : "bg-[#F3F1E8] text-[#263B35] hover:bg-[#DCE6DE]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4D5E57]" />
          <TextInput
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search sender, email, subject..."
            aria-label="Search contact messages"
            className="pl-9 py-2 text-xs"
          />
        </div>
      </div>

      {messages.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title="No contact messages yet"
          description="Submissions sent from the public Contact page will appear here with instant notifications and full reply history."
        />
      ) : filteredMessages.length === 0 ? (
        <div className="space-y-3">
          <EmptyState
            icon={<Search className="h-5 w-5" />}
            title="No matching messages"
            description="Try clearing your search query or switching filters."
          />
          <div className="flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFilterTab("all");
                setSearchQuery("");
              }}
            >
              Reset Filters
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          {/* Left Pane: Message List */}
          <div className="lg:col-span-5 space-y-2.5 max-h-[760px] overflow-y-auto pr-0.5">
            {filteredMessages.map((msg) => {
              const isSelected = selectedMessage?.id === msg.id;
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => handleSelectMessage(msg)}
                  className={`w-full text-left rounded-2xl border p-4 transition ${
                    isSelected
                      ? "border-[#183D32] bg-[#DCE6DE]/40 ring-2 ring-[#C6A66A]/35"
                      : !msg.is_read
                      ? "border-[#C6A66A]/65 bg-white hover:border-[#183D32]/40"
                      : "border-[#183D32]/12 bg-white hover:border-[#183D32]/30"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {!msg.is_read ? (
                        <span
                          title="Unread message"
                          className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#C6A66A]"
                        />
                      ) : (
                        <MailOpen className="h-3.5 w-3.5 shrink-0 text-[#4D5E57]/70" />
                      )}
                      <span
                        className={`truncate text-sm ${
                          !msg.is_read
                            ? "font-semibold text-[#183D32]"
                            : "font-medium text-[#263B35]"
                        }`}
                      >
                        {msg.sender_name}
                      </span>
                    </div>
                    <span className="shrink-0 text-[11px] text-[#4D5E57]">
                      {LIST_DATE_FORMATTER.format(new Date(msg.created_at))}
                    </span>
                  </div>

                  <p className="mt-0.5 truncate text-xs text-[#4D5E57]">
                    {msg.email}
                  </p>

                  <p
                    className={`mt-2 line-clamp-1 text-xs sm:text-sm ${
                      !msg.is_read
                        ? "font-semibold text-[#183D32]"
                        : "font-medium text-[#263B35]"
                    }`}
                  >
                    {msg.subject}
                  </p>

                  <p className="mt-1 line-clamp-2 text-xs text-[#4D5E57]">
                    {msg.message}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {!msg.is_read && <Badge tone="warning">Unread</Badge>}
                    {getReplyBadge(msg.reply_status)}
                    {msg.district && (
                      <Badge tone="neutral">{msg.district}</Badge>
                    )}
                    {msg.admin_email_status === "failed" && (
                      <Badge tone="danger">Alert Email Failed</Badge>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Pane: Message Detail & Reply Workspace */}
          {selectedMessage && (
            <div className="lg:col-span-7 rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-6">
              {/* Message Header */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[#183D32]/10 pb-5">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {!selectedMessage.is_read ? (
                      <Badge tone="warning">Unread</Badge>
                    ) : (
                      <Badge tone="neutral">Read</Badge>
                    )}
                    {getReplyBadge(selectedMessage.reply_status)}
                    {selectedMessage.district && (
                      <Badge tone="sage">{selectedMessage.district}</Badge>
                    )}
                  </div>
                  <h2 className="font-serif text-2xl font-semibold text-[#183D32] break-words">
                    {selectedMessage.subject}
                  </h2>
                  <div className="text-xs text-[#4D5E57] space-y-0.5">
                    <p>
                      From{" "}
                      <strong className="text-[#183D32]">
                        {selectedMessage.sender_name}
                      </strong>{" "}
                      &lt;
                      <a
                        href={`mailto:${selectedMessage.email}`}
                        className="text-[#183D32] underline underline-offset-2"
                      >
                        {selectedMessage.email}
                      </a>
                      &gt;
                    </p>
                    <p>
                      Received{" "}
                      {DETAIL_DATE_FORMATTER.format(
                        new Date(selectedMessage.created_at)
                      )}{" "}
                      · Ref:{" "}
                      <span className="font-mono text-[11px] text-[#7C5F2A]">
                        {selectedMessage.id.slice(0, 8).toUpperCase()}
                      </span>
                      {selectedMessage.is_read && selectedMessage.read_by_name
                        ? ` · Read by ${selectedMessage.read_by_name}`
                        : ""}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={pendingAction && activeOperation === "read"}
                    disabled={pendingAction || !schemaReady}
                    onClick={() => handleToggleRead(selectedMessage)}
                  >
                    {selectedMessage.is_read ? (
                      <>
                        <Mail className="h-3.5 w-3.5" />
                        Mark Unread
                      </>
                    ) : (
                      <>
                        <MailOpen className="h-3.5 w-3.5" />
                        Mark Read
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {/* Admin Email Notification Audit & Recovery */}
              {selectedMessage.admin_email_status === "failed" && (
                <div className="rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-xs text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      Administrator notification email failed to send
                    </p>
                    <p className="text-red-800">
                      {selectedMessage.admin_email_error ??
                        "Email provider failed during submission."}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={pendingAction && activeOperation === "retry_alert"}
                    disabled={pendingAction || !emailConfigured}
                    onClick={() => handleRetryAdminEmail(selectedMessage)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Alert Email
                  </Button>
                </div>
              )}

              {/* Original Visitor Message */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7C5F2A]">
                  Visitor Message
                </p>
                <div className="rounded-xl border border-[#183D32]/12 bg-[#F3F1E8]/55 p-4 text-sm text-[#17221E] leading-relaxed whitespace-pre-wrap break-words">
                  {selectedMessage.message}
                </div>
              </div>

              {/* Previous Reply History */}
              <div className="space-y-3 border-t border-[#183D32]/10 pt-5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7C5F2A]">
                    Reply History ({selectedMessage.replies?.length ?? 0})
                  </p>
                  {selectedMessage.replied_at && (
                    <span className="text-xs text-[#4D5E57]">
                      Last sent{" "}
                      {DETAIL_DATE_FORMATTER.format(
                        new Date(selectedMessage.replied_at)
                      )}
                      {selectedMessage.replied_by_name
                        ? ` by ${selectedMessage.replied_by_name}`
                        : ""}
                    </span>
                  )}
                </div>

                {!selectedMessage.replies ||
                selectedMessage.replies.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#183D32]/15 px-4 py-3 text-xs text-[#4D5E57]">
                    No replies have been recorded for this enquiry yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {selectedMessage.replies.map((rp) => (
                      <div
                        key={rp.id}
                        className={`rounded-xl border p-4 text-xs space-y-2 ${
                          rp.delivery_status === "sent"
                            ? "border-emerald-200 bg-emerald-50/45"
                            : "border-red-200 bg-red-50/55"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {rp.delivery_status === "sent" ? (
                              <Badge tone="success">
                                <CheckCircle2 className="h-3 w-3" />
                                Sent
                              </Badge>
                            ) : (
                              <Badge tone="danger">
                                <XCircle className="h-3 w-3" />
                                Failed
                              </Badge>
                            )}
                            <span className="font-semibold text-[#183D32]">
                              {rp.admin_name ?? "Administrator"}
                            </span>
                            <span className="text-[#4D5E57]">
                              → {rp.recipient_email}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 text-[#4D5E57]">
                            <Clock className="h-3 w-3" />
                            {DETAIL_DATE_FORMATTER.format(
                              new Date(rp.sent_at ?? rp.created_at)
                            )}
                          </span>
                        </div>

                        <p className="font-medium text-[#183D32]">
                          Subject: {rp.subject}
                        </p>

                        <p className="whitespace-pre-wrap break-words text-[#263B35] leading-relaxed">
                          {rp.body}
                        </p>

                        {rp.delivery_status === "failed" && rp.error_message && (
                          <p className="text-red-800 font-medium">
                            Delivery error: {rp.error_message}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Admin Reply Composer */}
              <form
                onSubmit={(e) => handleSendReply(e, selectedMessage)}
                className="space-y-4 border-t border-[#183D32]/10 pt-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-serif text-lg font-semibold text-[#183D32]">
                    Send Email Reply
                  </h3>
                  <span className="text-xs text-[#4D5E57]">
                    To: {selectedMessage.email}
                  </span>
                </div>

                {replyError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                  >
                    {replyError}
                  </div>
                )}

                <div>
                  <FieldLabel htmlFor="reply-subject" required>
                    Subject
                  </FieldLabel>
                  <TextInput
                    id="reply-subject"
                    value={replySubject}
                    onChange={(e) => setReplySubject(e.target.value)}
                    maxLength={200}
                    required
                    disabled={pendingAction}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="reply-body" required>
                      Response Message
                    </FieldLabel>
                    <span className="text-xs text-[#4D5E57] mb-1.5">
                      {replyBody.length} / 5000
                    </span>
                  </div>
                  <TextareaInput
                    id="reply-body"
                    rows={5}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    maxLength={5000}
                    required
                    disabled={pendingAction}
                    placeholder={`Write your response to ${selectedMessage.sender_name}...`}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-[#4D5E57]">
                    Uses verified sender address and saves delivery status to
                    reply history.
                  </p>
                  <Button
                    type="submit"
                    loading={pendingAction && activeOperation === "reply"}
                    disabled={pendingAction || !schemaReady}
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send Reply
                  </Button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
