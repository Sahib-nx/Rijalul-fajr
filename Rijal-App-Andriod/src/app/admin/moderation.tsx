import React, { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  EmptyState,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useAdminModeration,
  useModerateCommentMutation,
} from "@/hooks/useSupabaseQueries";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";

export default function AdminModerationScreen() {
  const { colors } = useTheme();
  const { profile, isActiveMember } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const modQuery = useAdminModeration();
  const moderateComment = useModerateCommentMutation();

  const [tab, setTab] = useState<"comments" | "history">("comments");
  const [activeId, setActiveId] = useState<string | null>(null);

  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );

  if (!isMod) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Comments & Audit Log" />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Moderator or Super Admin privileges required.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const comments = modQuery.data?.comments ?? [];
  const history = modQuery.data?.history ?? [];

  return (
    <ScreenWrapper
      onRefresh={() => modQuery.refetch()}
      refreshing={modQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title="Comments & Audit Log"
        subtitle="Moderate discussions and inspect administrative history"
      />

      <View style={styles.tabRow}>
        <Pressable
          onPress={() => setTab("comments")}
          style={[
            styles.tabChip,
            {
              backgroundColor:
                tab === "comments" ? colors.primary : colors.surface,
              borderColor: tab === "comments" ? colors.primary : colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.tabText,
              {
                color:
                  tab === "comments" ? colors.textInverse : colors.textPrimary,
              },
            ]}
          >
            Comments ({comments.length})
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab("history")}
          style={[
            styles.tabChip,
            {
              backgroundColor:
                tab === "history" ? colors.primary : colors.surface,
              borderColor: tab === "history" ? colors.primary : colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.tabText,
              {
                color:
                  tab === "history" ? colors.textInverse : colors.textPrimary,
              },
            ]}
          >
            Audit Logs ({history.length})
          </Text>
        </Pressable>
      </View>

      {modQuery.isLoading ? (
        <LoadingBlock label="Loading moderation records..." />
      ) : modQuery.isError ? (
        <ErrorState
          message={getErrorMessage(modQuery.error)}
          onRetry={() => modQuery.refetch()}
        />
      ) : tab === "comments" ? (
        comments.length === 0 ? (
          <EmptyState
            title="No recent comments"
            message="Member comments will appear here for oversight."
          />
        ) : (
          <View style={styles.list}>
            {comments.map((c) => (
              <GlassCard
                key={c.id}
                variant="elevated"
                padding="md"
                style={styles.card}
              >
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                    {c.author_name}
                  </Text>
                  <Badge
                    label={c.status}
                    tone={c.status === "approved" ? "success" : "danger"}
                  />
                </View>
                <Text style={[styles.muted, { color: colors.textMuted }]}>
                  On post: &ldquo;{c.post_excerpt.slice(0, 70)}&rdquo; ·{" "}
                  {formatRelativeTime(c.created_at)}
                </Text>
                <Text style={[styles.body, { color: colors.textPrimary }]}>
                  {c.content}
                </Text>
                <View style={styles.actionsRow}>
                  <Button
                    title="View Post"
                    size="sm"
                    variant="outline"
                    onPress={() => router.push(`/post/${c.post_id}`)}
                  />
                  {c.status !== "removed" ? (
                    <Button
                      title="Remove"
                      size="sm"
                      variant="danger"
                      loading={activeId === c.id}
                      disabled={activeId !== null}
                      onPress={() => {
                        Alert.alert(
                          "Remove Comment",
                          "Are you sure you want to remove this comment? This action will be recorded in the audit log.",
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Remove",
                              style: "destructive",
                              onPress: async () => {
                                setActiveId(c.id);
                                try {
                                  await moderateComment.mutateAsync({
                                    commentId: c.id,
                                    status: "removed",
                                    reason: "Removed by moderator.",
                                  });
                                  showToast("Comment removed.", "info");
                                } catch (err) {
                                  showToast(getErrorMessage(err), "error");
                                } finally {
                                  setActiveId(null);
                                }
                              },
                            },
                          ]
                        );
                      }}
                    />
                  ) : (
                    <Button
                      title="Restore"
                      size="sm"
                      loading={activeId === c.id}
                      disabled={activeId !== null}
                      onPress={async () => {
                        setActiveId(c.id);
                        try {
                          await moderateComment.mutateAsync({
                            commentId: c.id,
                            status: "approved",
                          });
                          showToast("Comment restored.", "success");
                        } catch (err) {
                          showToast(getErrorMessage(err), "error");
                        } finally {
                          setActiveId(null);
                        }
                      }}
                    />
                  )}
                </View>
              </GlassCard>
            ))}
          </View>
        )
      ) : history.length === 0 ? (
        <EmptyState
          title="No audit history"
          message="Administrative actions will be recorded here."
        />
      ) : (
        <View style={styles.list}>
          {history.map((h) => (
            <GlassCard key={h.id} padding="md" style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  {h.action.replace(/_/g, " ")}
                </Text>
                <Text style={[styles.muted, { color: colors.textMuted }]}>
                  {formatRelativeTime(h.created_at)}
                </Text>
              </View>
              <Text style={[styles.muted, { color: colors.textSecondary }]}>
                By {h.actor_name} · Table: {h.target_table}
              </Text>
              {h.reason ? (
                <Text style={[styles.body, { color: colors.textMuted }]}>
                  Note: {h.reason}
                </Text>
              ) : null}
            </GlassCard>
          ))}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  tabRow: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  tabChip: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  tabText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  list: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.xs + 2,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: SPACING.sm,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: "800",
    textTransform: "capitalize",
  },
  body: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  muted: {
    fontSize: 12.5,
  },
  actionsRow: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
});
