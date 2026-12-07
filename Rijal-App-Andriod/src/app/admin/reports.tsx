import React, { useState } from "react";
import { Alert, Pressable, StyleSheet, Switch, Text, View } from "react-native";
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
  useAdminReports,
  useResolveReportMutation,
} from "@/hooks/useSupabaseQueries";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

export default function AdminReportsScreen() {
  const { colors } = useTheme();
  const { profile, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const reportsQuery = useAdminReports();
  const resolveMutation = useResolveReportMutation();

  const [notes, setNotes] = useState<Record<string, string>>({});
  const [removeTarget, setRemoveTarget] = useState<Record<string, boolean>>({});
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "resolved">(
    "all"
  );
  const [activeReportId, setActiveReportId] = useState<string | null>(null);

  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );

  if (!isMod) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Reports Management" />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Moderator or Super Admin privileges are required.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const reports = reportsQuery.data?.reports ?? [];
  const filteredReports = reports.filter((rep) => {
    const isOpen = rep.status === "open" || rep.status === "under_review";
    if (statusFilter === "open") return isOpen;
    if (statusFilter === "resolved") return !isOpen;
    return true;
  });

  return (
    <ScreenWrapper
      keyboardAvoiding
      onRefresh={() => reportsQuery.refetch()}
      refreshing={reportsQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title="Reports & Safeguarding"
        subtitle="Review community flags and log moderation decisions"
      />

      <View style={styles.filterRow}>
        {(
          [
            { key: "all", label: "All" },
            { key: "open", label: "Open" },
            { key: "resolved", label: "Resolved" },
          ] as const
        ).map((tab) => {
          const active = statusFilter === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setStatusFilter(tab.key)}
              style={[
                styles.filterPill,
                {
                  backgroundColor: active
                    ? colors.primary
                    : colors.surfaceContainer,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.filterText,
                  { color: active ? colors.textInverse : colors.textSecondary },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {reportsQuery.isLoading ? (
        <LoadingBlock label="Loading reports..." />
      ) : reportsQuery.isError ? (
        <ErrorState
          error={reportsQuery.error}
          onRetry={() => reportsQuery.refetch()}
        />
      ) : filteredReports.length === 0 ? (
        <EmptyState
          title="No community reports"
          message="There are currently no matching reports for this filter."
        />
      ) : (
        <View style={styles.list}>
          {filteredReports.map((rep) => {
            const excerpt = rep.post_excerpt ?? rep.comment_excerpt;
            const isOpen =
              rep.status === "open" || rep.status === "under_review";

            return (
              <GlassCard
                key={rep.id}
                variant="elevated"
                padding="md"
                style={styles.card}
              >
                <View style={styles.rowBetween}>
                  <Badge
                    label={rep.reason_category.replace(/_/g, " ")}
                    tone="danger"
                  />
                  <Badge
                    label={rep.status.replace(/_/g, " ")}
                    tone={isOpen ? "warning" : "success"}
                  />
                </View>

                <Text style={[styles.muted, { color: colors.textMuted }]}>
                  Target: {rep.target_type} · Reported by{" "}
                  {rep.reporter_name ?? "Member"} ·{" "}
                  {formatRelativeTime(rep.created_at)}
                </Text>

                {excerpt ? (
                  <View
                    style={[
                      styles.excerptBox,
                      {
                        backgroundColor: colors.surfaceMuted,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.excerptText, { color: colors.textPrimary }]}
                      numberOfLines={4}
                    >
                      &ldquo;{excerpt}&rdquo;
                    </Text>
                  </View>
                ) : null}

                {rep.details ? (
                  <Text style={[styles.body, { color: colors.textSecondary }]}>
                    Details: {rep.details}
                  </Text>
                ) : null}

                {isOpen ? (
                  <>
                    <Input
                      placeholder="Resolution note..."
                      value={notes[rep.id] ?? ""}
                      onChangeText={(txt) =>
                        setNotes((prev) => ({ ...prev, [rep.id]: txt }))
                      }
                    />

                    <Pressable
                      onPress={() =>
                        setRemoveTarget((prev) => ({
                          ...prev,
                          [rep.id]: !prev[rep.id],
                        }))
                      }
                      accessibilityRole="switch"
                      accessibilityState={{ checked: Boolean(removeTarget[rep.id]) }}
                      accessibilityLabel={`Remove reported ${rep.target_type}`}
                      style={styles.switchRow}
                    >
                      <Text
                        style={[styles.switchLabel, { color: colors.textPrimary }]}
                      >
                        Remove reported {rep.target_type}
                      </Text>
                      <Switch
                        value={Boolean(removeTarget[rep.id])}
                        onValueChange={(val) =>
                          setRemoveTarget((prev) => ({ ...prev, [rep.id]: val }))
                        }
                        trackColor={{
                          false: colors.borderStrong,
                          true: colors.danger,
                        }}
                        thumbColor={colors.switchThumb}
                      />
                    </Pressable>

                    <View style={styles.actionsRow}>
                      <Button
                        title="Resolve"
                        size="sm"
                        loading={activeReportId === rep.id}
                        disabled={activeReportId !== null}
                        onPress={() => {
                          const executeResolve = async () => {
                            setActiveReportId(rep.id);
                            try {
                              await resolveMutation.mutateAsync({
                                reportId: rep.id,
                                status: "resolved",
                                resolutionNote: notes[rep.id] ?? "",
                                removeTargetContent: Boolean(
                                  removeTarget[rep.id]
                                ),
                              });
                              setNotes((prev) => {
                                const next = { ...prev };
                                delete next[rep.id];
                                return next;
                              });
                              showToast("Report marked resolved.", "success");
                            } catch (err) {
                              showToast(getErrorMessage(err), "error");
                            } finally {
                              setActiveReportId(null);
                            }
                          };

                          if (removeTarget[rep.id]) {
                            Alert.alert(
                              "Resolve & Remove Content",
                              "Removing the flagged post or comment will hide it from the community feed. Continue?",
                              [
                                { text: "Cancel", style: "cancel" },
                                {
                                  text: "Resolve & Remove",
                                  style: "destructive",
                                  onPress: () => {
                                    void executeResolve();
                                  },
                                },
                              ]
                            );
                          } else {
                            void executeResolve();
                          }
                        }}
                      />
                      <Button
                        title="Dismiss"
                        variant="outline"
                        size="sm"
                        loading={activeReportId === rep.id}
                        disabled={activeReportId !== null}
                        onPress={async () => {
                          setActiveReportId(rep.id);
                          try {
                            await resolveMutation.mutateAsync({
                              reportId: rep.id,
                              status: "dismissed",
                              resolutionNote: notes[rep.id] ?? "",
                              removeTargetContent: false,
                            });
                            setNotes((prev) => {
                              const next = { ...prev };
                              delete next[rep.id];
                              return next;
                            });
                            showToast("Report dismissed.", "info");
                          } catch (err) {
                            showToast(getErrorMessage(err), "error");
                          } finally {
                            setActiveReportId(null);
                          }
                        }}
                      />
                    </View>
                  </>
                ) : rep.resolution_note ? (
                  <Text style={[styles.muted, { color: colors.textSecondary }]}>
                    Resolution: {rep.resolution_note}
                  </Text>
                ) : null}
              </GlassCard>
            );
          })}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm + 2,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: SPACING.sm,
  },
  excerptBox: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
  },
  excerptText: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  body: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  muted: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  switchLabel: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  actionsRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  filterPill: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 2,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  filterText: {
    fontSize: 12.5,
    fontFamily: FONT_FAMILIES.bodyBold,
  },
});
