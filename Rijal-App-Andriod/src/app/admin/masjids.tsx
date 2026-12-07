import React, { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  EmptyState,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useAdminMasjids,
  usePublishAnnouncementMutation,
  useReviewJoinRequestMutation,
  useReviewMasjidMutation,
  useToggleMasjidStatusMutation,
} from "@/hooks/useSupabaseQueries";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { SPACING } from "@/theme/tokens";

export default function AdminMasjidsScreen() {
  const { colors } = useTheme();
  const { profile, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const masjidsQuery = useAdminMasjids();
  const reviewMasjid = useReviewMasjidMutation();
  const toggleMasjidStatus = useToggleMasjidStatusMutation();
  const reviewJoinRequest = useReviewJoinRequestMutation();
  const publishAnnouncement = usePublishAnnouncementMutation();

  const [selectedChapterId, setSelectedChapterId] = useState("");
  const [announcementDraft, setAnnouncementDraft] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [activeItemId, setActiveItemId] = useState<string | null>(null);

  const isStaff = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "chapter_coordinator" ||
        profile.role === "moderator" ||
        profile.role === "super_admin")
  );
  const isModOrAdmin = Boolean(
    profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );

  if (!isStaff) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Masjid Management" />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Staff authorization required.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const data = masjidsQuery.data;
  const chapters = data?.chapters ?? [];
  const pendingMasjids = chapters.filter((c) => c.status === "pending");
  const managedMasjids = chapters.filter((c) => c.status !== "pending");
  const pendingJoinRequests = (data?.joinRequests ?? []).filter(
    (r) => r.status === "pending"
  );
  const activeMasjidOptions = chapters
    .filter((c) => c.status === "active")
    .map((c) => ({
      value: c.id,
      label: c.name,
      subtitle: `${c.area}, ${c.district}`,
    }));

  const targetChapterId =
    selectedChapterId || activeMasjidOptions[0]?.value || "";

  const handlePublishAnnouncement = async () => {
    if (!targetChapterId) {
      showToast("Select an active Masjid first.", "error");
      return;
    }
    if (announcementDraft.trim().length < 5) {
      showToast("Announcement must be at least 5 characters.", "error");
      return;
    }
    try {
      await publishAnnouncement.mutateAsync({
        chapterId: targetChapterId,
        content: announcementDraft.trim(),
      });
      setAnnouncementDraft("");
      showToast("Masjid announcement published and broadcast.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <ScreenWrapper
      keyboardAvoiding
      onRefresh={() => masjidsQuery.refetch()}
      refreshing={masjidsQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title={isModOrAdmin ? "Masjids & Join Requests" : "My Masjid Admin"}
        subtitle={
          isModOrAdmin
            ? "Approve pending Masjids, review join requests, and broadcast updates."
            : "Publish announcements and manage your assigned Masjid."
        }
      />

      {masjidsQuery.isLoading ? (
        <LoadingBlock label="Loading Masjid administration..." />
      ) : masjidsQuery.isError ? (
        <ErrorState
          error={masjidsQuery.error}
          onRetry={() => masjidsQuery.refetch()}
        />
      ) : (
        <View style={styles.stack}>
          {/* Coordinator / Staff Announcement Publisher */}
          {activeMasjidOptions.length > 0 ? (
            <GlassCard variant="elevated" padding="md" style={styles.card}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Publish Masjid Announcement
              </Text>
              <PickerField
                label="Masjid"
                value={targetChapterId}
                options={activeMasjidOptions}
                onChange={setSelectedChapterId}
              />
              <Input
                label="Announcement"
                placeholder="Share Fajr timetable, Youth circle or Iftar notice..."
                value={announcementDraft}
                onChangeText={setAnnouncementDraft}
                multiline
              />
              <Button
                title="Publish Announcement"
                loading={publishAnnouncement.isPending}
                onPress={handlePublishAnnouncement}
                fullWidth
              />
            </GlassCard>
          ) : null}

          {/* Pending Join Requests (Moderator / Super Admin) */}
          {isModOrAdmin ? (
            <View style={styles.section}>
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Pending Join Requests ({pendingJoinRequests.length})
              </Text>
              {pendingJoinRequests.length === 0 ? (
                <EmptyState
                  title="No pending join requests"
                  message="All Masjid membership requests have been reviewed."
                />
              ) : (
                pendingJoinRequests.map((req) => (
                  <GlassCard
                    key={req.id}
                    variant="elevated"
                    padding="md"
                    style={styles.card}
                  >
                    <View style={styles.rowBetween}>
                      <Text
                        style={[styles.cardTitle, { color: colors.textPrimary }]}
                      >
                        {req.applicant_name}
                      </Text>
                      <Badge
                        label={req.request_type.replace(/_/g, " ")}
                        tone="gold"
                      />
                    </View>
                    <Text style={[styles.muted, { color: colors.textMuted }]}>
                      {req.area}, {req.district} ·{" "}
                      {formatRelativeTime(req.created_at)}
                    </Text>
                    {req.notes ? (
                      <Text
                        style={[styles.body, { color: colors.textSecondary }]}
                      >
                        {req.notes}
                      </Text>
                    ) : null}

                    <Input
                      placeholder="Review note (optional for approve, helpful for reject)"
                      value={reviewNotes[req.id] ?? ""}
                      onChangeText={(txt) =>
                        setReviewNotes((prev) => ({ ...prev, [req.id]: txt }))
                      }
                    />
                    <View style={styles.actionsRow}>
                      <Button
                        title="Approve"
                        size="sm"
                        loading={activeItemId === req.id}
                        disabled={activeItemId !== null}
                        onPress={async () => {
                          setActiveItemId(req.id);
                          try {
                            const res = await reviewJoinRequest.mutateAsync({
                              requestId: req.id,
                              decision: "approved",
                              reviewNote: reviewNotes[req.id],
                            });
                            setReviewNotes((prev) => {
                              const next = { ...prev };
                              delete next[req.id];
                              return next;
                            });
                            showToast(
                              res.autoEnrolled
                                ? "Request approved and member enrolled."
                                : "Join request approved.",
                              "success"
                            );
                          } catch (err) {
                            showToast(getErrorMessage(err), "error");
                          } finally {
                            setActiveItemId(null);
                          }
                        }}
                      />
                      <Button
                        title="Reject"
                        variant="danger"
                        size="sm"
                        loading={activeItemId === req.id}
                        disabled={activeItemId !== null}
                        onPress={() => {
                          Alert.alert(
                            "Reject Join Request",
                            `Reject ${req.applicant_name}'s request for ${req.area}?`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Reject",
                                style: "destructive",
                                onPress: async () => {
                                  setActiveItemId(req.id);
                                  try {
                                    await reviewJoinRequest.mutateAsync({
                                      requestId: req.id,
                                      decision: "rejected",
                                      reviewNote: reviewNotes[req.id],
                                    });
                                    setReviewNotes((prev) => {
                                      const next = { ...prev };
                                      delete next[req.id];
                                      return next;
                                    });
                                    showToast("Join request rejected.", "info");
                                  } catch (err) {
                                    showToast(getErrorMessage(err), "error");
                                  } finally {
                                    setActiveItemId(null);
                                  }
                                },
                              },
                            ]
                          );
                        }}
                      />
                    </View>
                  </GlassCard>
                ))
              )}
            </View>
          ) : null}

          {/* Pending Masjid Registrations (Moderator / Super Admin) */}
          {isModOrAdmin && pendingMasjids.length > 0 ? (
            <View style={styles.section}>
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Pending Masjid Registrations ({pendingMasjids.length})
              </Text>
              {pendingMasjids.map((m) => (
                <GlassCard
                  key={m.id}
                  variant="elevated"
                  padding="md"
                  style={styles.card}
                >
                  <View style={styles.rowBetween}>
                    <Text
                      style={[styles.cardTitle, { color: colors.textPrimary }]}
                    >
                      {m.name}
                    </Text>
                    <Badge label="Pending" tone="warning" />
                  </View>
                  <Text style={[styles.muted, { color: colors.textMuted }]}>
                    {m.area}, {m.district}
                  </Text>
                  <Text style={[styles.body, { color: colors.textPrimary }]}>
                    {m.description}
                  </Text>

                  <Input
                    placeholder="Review note (required to reject)"
                    value={reviewNotes[m.id] ?? ""}
                    onChangeText={(txt) =>
                      setReviewNotes((prev) => ({ ...prev, [m.id]: txt }))
                    }
                  />
                  <View style={styles.actionsRow}>
                    <Button
                      title="Approve Masjid"
                      size="sm"
                      loading={activeItemId === m.id}
                      disabled={activeItemId !== null}
                      onPress={async () => {
                        setActiveItemId(m.id);
                        try {
                          await reviewMasjid.mutateAsync({
                            chapterId: m.id,
                            decision: "approved",
                            reviewNote: reviewNotes[m.id],
                          });
                          setReviewNotes((prev) => {
                            const next = { ...prev };
                            delete next[m.id];
                            return next;
                          });
                          showToast(`${m.name} approved.`, "success");
                        } catch (err) {
                          showToast(getErrorMessage(err), "error");
                        } finally {
                          setActiveItemId(null);
                        }
                      }}
                    />
                    <Button
                      title="Reject"
                      variant="danger"
                      size="sm"
                      loading={activeItemId === m.id}
                      disabled={activeItemId !== null}
                      onPress={() => {
                        Alert.alert(
                          "Reject Masjid Registration",
                          `Reject the registration for ${m.name}?`,
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Reject",
                              style: "destructive",
                              onPress: async () => {
                                setActiveItemId(m.id);
                                try {
                                  await reviewMasjid.mutateAsync({
                                    chapterId: m.id,
                                    decision: "rejected",
                                    reviewNote: reviewNotes[m.id],
                                  });
                                  setReviewNotes((prev) => {
                                    const next = { ...prev };
                                    delete next[m.id];
                                    return next;
                                  });
                                  showToast(`${m.name} rejected.`, "info");
                                } catch (err) {
                                  showToast(getErrorMessage(err), "error");
                                } finally {
                                  setActiveItemId(null);
                                }
                              },
                            },
                          ]
                        );
                      }}
                    />
                  </View>
                </GlassCard>
              ))}
            </View>
          ) : null}

          {/* Existing Managed Masjids */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              {isModOrAdmin
                ? `Masjid Listings (${managedMasjids.length})`
                : `Your Assigned Masjids (${managedMasjids.length})`}
            </Text>
            {(() => {
              const countMap = new Map<string, number>();
              for (const cm of data?.chapterMembers ?? []) {
                countMap.set(cm.chapter_id, (countMap.get(cm.chapter_id) ?? 0) + 1);
              }
              return managedMasjids.map((m) => {
                const memberCount = countMap.get(m.id) ?? 0;

              return (
                <GlassCard key={m.id} padding="md" style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flexOne}>
                      <Text
                        style={[styles.cardTitle, { color: colors.textPrimary }]}
                      >
                        {m.name}
                      </Text>
                      <Text style={[styles.muted, { color: colors.textMuted }]}>
                        {m.area}, {m.district} · {memberCount} member(s) loaded
                      </Text>
                    </View>
                    <Badge
                      label={m.status}
                      tone={m.status === "active" ? "success" : "warning"}
                    />
                  </View>

                  {isModOrAdmin &&
                  (m.status === "active" || m.status === "suspended") ? (
                    <Button
                      title={
                        m.status === "active" ? "Suspend Listing" : "Reactivate"
                      }
                      variant={m.status === "active" ? "outline" : "secondary"}
                      size="sm"
                      loading={activeItemId === `status:${m.id}`}
                      disabled={activeItemId !== null}
                      onPress={() => {
                        const applyToggle = async () => {
                          setActiveItemId(`status:${m.id}`);
                          try {
                            await toggleMasjidStatus.mutateAsync({
                              chapterId: m.id,
                              status:
                                m.status === "active" ? "suspended" : "active",
                            });
                            showToast("Masjid status updated.", "success");
                          } catch (err) {
                            showToast(getErrorMessage(err), "error");
                          } finally {
                            setActiveItemId(null);
                          }
                        };

                        if (m.status === "active") {
                          Alert.alert(
                            "Suspend Masjid Listing",
                            `Suspend ${m.name}? It will be hidden from the public directory until reactivated.`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Suspend",
                                style: "destructive",
                                onPress: () => {
                                  void applyToggle();
                                },
                              },
                            ]
                          );
                        } else {
                          void applyToggle();
                        }
                      }}
                    />
                  ) : null}
                </GlassCard>
              );
            });
            })()}
          </View>
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: SPACING.lg,
  },
  section: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm + 2,
  },
  sectionTitle: {
    fontSize: 16.5,
    fontWeight: "800",
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: "800",
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
  },
  muted: {
    fontSize: 13,
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
});
