import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Mail, RefreshCw, Send } from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  EmptyState,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useAdminMessages,
  useReplyContactMessageMutation,
  useRetryContactAdminEmailMutation,
  useToggleContactReadMutation,
} from "@/hooks/useSupabaseQueries";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";

export default function AdminMessagesScreen() {
  const { colors } = useTheme();
  const { profile, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const messagesQuery = useAdminMessages();
  const toggleReadMutation = useToggleContactReadMutation();
  const replyMutation = useReplyContactMessageMutation();
  const retryEmailMutation = useRetryContactAdminEmailMutation();

  const [filter, setFilter] = useState<
    "all" | "unread" | "needs_reply" | "replied"
  >("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [replyDrafts, setReplyDrafts] = useState<
    Record<string, { subject: string; body: string }>
  >({});
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim().toLowerCase()), 250);
    return () => clearTimeout(id);
  }, [search]);

  const allMessages = useMemo(
    () => messagesQuery.data?.messages ?? [],
    [messagesQuery.data?.messages]
  );
  const filtered = useMemo(() => {
    return allMessages.filter((m) => {
      if (filter === "unread" && m.is_read) return false;
      if (
        filter === "needs_reply" &&
        m.reply_status === "replied" &&
        m.is_read
      ) {
        return false;
      }
      if (filter === "replied" && m.reply_status !== "replied") return false;
      if (!debouncedSearch) return true;
      const hay = `${m.sender_name} ${m.email} ${m.subject} ${
        m.district ?? ""
      } ${m.message}`.toLowerCase();
      return hay.includes(debouncedSearch);
    });
  }, [allMessages, filter, debouncedSearch]);

  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );

  if (!isMod) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Contact Inbox" />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Moderator or Super Admin privileges required.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const emailConfigured = messagesQuery.data?.emailConfigured ?? false;

  const getDraft = (id: string, defaultSubject: string) =>
    replyDrafts[id] ?? {
      subject: defaultSubject.startsWith("Re:")
        ? defaultSubject
        : `Re: ${defaultSubject}`,
      body: "",
    };

  return (
    <ScreenWrapper
      keyboardAvoiding
      onRefresh={() => messagesQuery.refetch()}
      refreshing={messagesQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title="Contact Inbox"
        subtitle="Review enquiries and send audited Gmail SMTP replies"
        rightSlot={
          <Badge
            label={emailConfigured ? "SMTP Ready" : "SMTP Off"}
            tone={emailConfigured ? "success" : "warning"}
          />
        }
      />

      <Input
        placeholder="Search sender, email, subject, or district..."
        value={search}
        onChangeText={setSearch}
      />

      <View style={[styles.tabRow, { marginTop: SPACING.sm }]}>
        {(
          [
            { key: "all", label: `All (${allMessages.length})` },
            {
              key: "unread",
              label: `Unread (${allMessages.filter((m) => !m.is_read).length})`,
            },
            {
              key: "needs_reply",
              label: `Needs Reply (${
                allMessages.filter(
                  (m) => m.reply_status !== "replied" || !m.is_read
                ).length
              })`,
            },
            {
              key: "replied",
              label: `Replied (${
                allMessages.filter((m) => m.reply_status === "replied").length
              })`,
            },
          ] as const
        ).map((t) => {
          const active = filter === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setFilter(t.key)}
              style={[
                styles.tabChip,
                {
                  backgroundColor: active ? colors.primary : colors.surface,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: active ? colors.textInverse : colors.textPrimary },
                ]}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {messagesQuery.isLoading ? (
        <LoadingBlock label="Loading contact messages..." />
      ) : messagesQuery.isError ? (
        <ErrorState
          error={messagesQuery.error}
          onRetry={() => messagesQuery.refetch()}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No contact messages"
          message="There are no enquiries matching this filter."
        />
      ) : (
        <View style={styles.list}>
          {filtered.map((msg) => {
            const draft = getDraft(msg.id, msg.subject);
            return (
              <GlassCard
                key={msg.id}
                variant={msg.is_read ? "surface" : "elevated"}
                padding="md"
                style={styles.card}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.flexOne}>
                    <Text
                      style={[styles.cardTitle, { color: colors.textPrimary }]}
                    >
                      {msg.subject}
                    </Text>
                    <Text style={[styles.muted, { color: colors.textMuted }]}>
                      {msg.sender_name} · {msg.email}
                      {msg.district ? ` · ${msg.district}` : ""}
                    </Text>
                  </View>
                  <View style={styles.badgeCol}>
                    <Badge
                      label={msg.is_read ? "Read" : "Unread"}
                      tone={msg.is_read ? "neutral" : "gold"}
                    />
                    {msg.reply_status === "replied" ? (
                      <Badge label="Replied" tone="success" />
                    ) : null}
                  </View>
                </View>

                <Text style={[styles.body, { color: colors.textPrimary }]}>
                  {msg.message}
                </Text>

                <Text style={[styles.muted, { color: colors.textMuted }]}>
                  Received {formatRelativeTime(msg.created_at)} · Admin alert:{" "}
                  {msg.admin_email_status ?? "pending"}
                </Text>

                {(msg.replies ?? []).length > 0 ? (
                  <View
                    style={[
                      styles.repliesBox,
                      {
                        backgroundColor: colors.surfaceMuted,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.repliesTitle, { color: colors.primary }]}
                    >
                      Sent Replies ({msg.replies!.length})
                    </Text>
                    {msg.replies!.map((rp) => (
                      <View key={rp.id} style={styles.replyItem}>
                        <Text
                          style={[
                            styles.replyMeta,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {rp.admin_name ?? "Admin"} ·{" "}
                          {formatRelativeTime(rp.created_at)} (
                          {rp.delivery_status}) · {rp.subject}
                        </Text>
                        <Text
                          style={[
                            styles.replyBody,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {rp.body}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                <View style={styles.actionsRow}>
                  <Button
                    title={msg.is_read ? "Mark Unread" : "Mark Read"}
                    size="sm"
                    variant="outline"
                    loading={activeId === `read:${msg.id}`}
                    disabled={activeId !== null}
                    onPress={async () => {
                      setActiveId(`read:${msg.id}`);
                      try {
                        await toggleReadMutation.mutateAsync({
                          messageId: msg.id,
                          isRead: !msg.is_read,
                        });
                        showToast(
                          msg.is_read ? "Marked as unread." : "Marked as read.",
                          "info"
                        );
                      } catch (err) {
                        showToast(getErrorMessage(err), "error");
                      } finally {
                        setActiveId(null);
                      }
                    }}
                  />
                  {msg.admin_email_status === "failed" ? (
                    <Button
                      title="Retry Email Alert"
                      size="sm"
                      variant="secondary"
                      leftIcon={<RefreshCw size={13} color={colors.textPrimary} />}
                      loading={activeId === `retry:${msg.id}`}
                      disabled={activeId !== null}
                      onPress={async () => {
                        setActiveId(`retry:${msg.id}`);
                        try {
                          await retryEmailMutation.mutateAsync(msg.id);
                          showToast("Admin notification email retried.", "success");
                        } catch (err) {
                          showToast(getErrorMessage(err), "error");
                        } finally {
                          setActiveId(null);
                        }
                      }}
                    />
                  ) : null}
                </View>

                <View style={styles.replyComposer}>
                  <Input
                    label="Reply Subject"
                    value={draft.subject}
                    onChangeText={(txt) =>
                      setReplyDrafts((prev) => ({
                        ...prev,
                        [msg.id]: { ...draft, subject: txt },
                      }))
                    }
                  />
                  <Input
                    label="Reply via Gmail SMTP"
                    placeholder={`Write email reply to ${msg.email}...`}
                    value={draft.body}
                    onChangeText={(txt) =>
                      setReplyDrafts((prev) => ({
                        ...prev,
                        [msg.id]: { ...draft, body: txt },
                      }))
                    }
                    multiline
                  />
                  <Button
                    title="Send Email Reply"
                    size="sm"
                    leftIcon={
                      emailConfigured ? (
                        <Send size={14} color={colors.textInverse} />
                      ) : (
                        <Mail size={14} color={colors.textInverse} />
                      )
                    }
                    loading={activeId === `reply:${msg.id}`}
                    disabled={activeId !== null}
                    onPress={async () => {
                      if (draft.body.trim().length < 2) {
                        showToast("Write a reply before sending.", "error");
                        return;
                      }
                      setActiveId(`reply:${msg.id}`);
                      try {
                        await replyMutation.mutateAsync({
                          messageId: msg.id,
                          subject: draft.subject.trim(),
                          body: draft.body.trim(),
                        });
                        setReplyDrafts((prev) => {
                          const next = { ...prev };
                          delete next[msg.id];
                          return next;
                        });
                        showToast("Reply sent via email.", "success");
                      } catch (err) {
                        showToast(getErrorMessage(err), "error");
                      } finally {
                        setActiveId(null);
                      }
                    }}
                  />
                </View>
              </GlassCard>
            );
          })}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  tabRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  tabChip: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  tabText: {
    fontSize: 13,
    fontWeight: "700",
  },
  list: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: SPACING.sm,
  },
  flexOne: {
    flex: 1,
  },
  badgeCol: {
    gap: 4,
    alignItems: "flex-end",
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: "800",
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
  },
  muted: {
    fontSize: 12.5,
  },
  repliesBox: {
    padding: SPACING.sm,
    borderRadius: RADII.md,
    borderWidth: 1,
    gap: 6,
  },
  repliesTitle: {
    fontSize: 12.5,
    fontWeight: "800",
  },
  replyItem: {
    gap: 2,
  },
  replyMeta: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  replyBody: {
    fontSize: 13,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  replyComposer: {
    marginTop: SPACING.xs,
    gap: SPACING.xs,
  },
});
