import React from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Calendar, MapPin, Phone, UserCheck, Users } from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  ErrorState,
  LoadingBlock,
  NotFoundState,
} from "@/components/ui/StateViews";
import {
  useCancelJoinRequestMutation,
  useLeaveMasjidMutation,
  useMasjidDetail,
  useUserMemberships,
} from "@/hooks/useSupabaseQueries";
import { formatEventDate, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { SPACING } from "@/theme/tokens";

export default function MasjidDetailScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const masjidSlug = typeof slug === "string" ? slug : "";
  const { colors } = useTheme();
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const detailQuery = useMasjidDetail(masjidSlug);
  const membershipsQuery = useUserMemberships();
  const leaveMasjid = useLeaveMasjidMutation();
  const cancelJoinRequest = useCancelJoinRequestMutation();

  const detail = detailQuery.data;
  const currentMembership = membershipsQuery.data?.memberships[0] ?? null;
  const pendingRequest =
    membershipsQuery.data?.joinRequests.find((r) => r.status === "pending") ??
    null;

  const isMemberHere = Boolean(
    detail && currentMembership?.chapter_id === detail.chapter.id
  );
  const isMemberElsewhere = Boolean(
    detail &&
      currentMembership &&
      currentMembership.chapter_id !== detail.chapter.id
  );
  const isPendingHere = Boolean(
    detail && pendingRequest?.chapter_id === detail.chapter.id
  );

  const confirmLeave = () => {
    if (!detail) return;
    Alert.alert(
      "Leave Masjid",
      `Leave ${detail.chapter.name}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Leave",
          style: "destructive",
          onPress: async () => {
            try {
              await leaveMasjid.mutateAsync(detail.chapter.id);
              showToast("Left Masjid membership.", "info");
            } catch (err) {
              showToast(getErrorMessage(err), "error");
            }
          },
        },
      ]
    );
  };

  return (
    <ScreenWrapper
      onRefresh={() => detailQuery.refetch()}
      refreshing={detailQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Masjid Directory"
        title={detail?.chapter.name ?? "Masjid Details"}
        subtitle={
          detail
            ? `${detail.chapter.area}, ${detail.chapter.district}`
            : undefined
        }
      />

      {detailQuery.isLoading ? (
        <LoadingBlock label="Loading Masjid details..." />
      ) : detailQuery.isError ? (
        <ErrorState
          error={detailQuery.error}
          onRetry={() => detailQuery.refetch()}
        />
      ) : !detail ? (
        <NotFoundState
          title="Masjid not found"
          message="This Masjid listing could not be found or is no longer active."
        />
      ) : (
        <View style={styles.stack}>
          <GlassCard variant="glass" padding="lg" style={styles.card}>
            <View style={styles.badgeRow}>
              <Badge label="Approved Masjid" tone="success" />
              <View style={styles.inlineStat}>
                <Users size={14} color={colors.primary} />
                <Text style={[styles.statText, { color: colors.primary }]}>
                  {detail.chapter.member_count ?? 0} members
                </Text>
              </View>
            </View>

            <Text style={[styles.desc, { color: colors.textPrimary }]}>
              {detail.chapter.description}
            </Text>

            {detail.chapter.address || detail.chapter.landmark ? (
              <View style={styles.infoRow}>
                <MapPin size={16} color={colors.primary} />
                <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                  {[detail.chapter.address, detail.chapter.landmark]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            ) : null}

            {detail.chapter.approved_contact ? (
              <View style={styles.infoRow}>
                <Phone size={16} color={colors.primary} />
                <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                  {detail.chapter.approved_contact}
                </Text>
              </View>
            ) : null}

            {detail.coordinator ? (
              <View style={styles.infoRow}>
                <UserCheck size={16} color={colors.gold} />
                <Text style={[styles.infoText, { color: colors.textMuted }]}>
                  Coordinator: {detail.coordinator.safe_display_name}
                </Text>
              </View>
            ) : null}

            <View style={styles.ctaBox}>
              {!isAuthenticated ? (
                <Button
                  title="Sign In to Request Membership"
                  onPress={() => router.push("/(auth)/login")}
                  fullWidth
                />
              ) : membershipsQuery.isLoading ? (
                <LoadingBlock label="Checking membership status..." />
              ) : isMemberHere ? (
                <Button
                  title="Leave This Masjid"
                  variant="danger"
                  loading={leaveMasjid.isPending}
                  onPress={confirmLeave}
                  fullWidth
                />
              ) : isPendingHere && pendingRequest ? (
                <Button
                  title="Cancel Pending Request"
                  variant="outline"
                  loading={cancelJoinRequest.isPending}
                  onPress={() => {
                    Alert.alert(
                      "Cancel Join Request",
                      `Cancel your pending membership request for ${detail.chapter.name}?`,
                      [
                        { text: "Keep Request", style: "cancel" },
                        {
                          text: "Cancel Request",
                          style: "destructive",
                          onPress: async () => {
                            try {
                              await cancelJoinRequest.mutateAsync(pendingRequest.id);
                              showToast("Join request cancelled.", "info");
                            } catch (err) {
                              showToast(getErrorMessage(err), "error");
                            }
                          },
                        },
                      ]
                    );
                  }}
                  fullWidth
                />
              ) : isMemberElsewhere ? (
                <Text style={[styles.ruleNote, { color: colors.textMuted }]}>
                  Members may belong to one Masjid at a time. Leave{" "}
                  {currentMembership?.chapter?.name ?? "your current Masjid"} in
                  Profile or Settings before requesting another Masjid.
                </Text>
              ) : pendingRequest ? (
                <Text style={[styles.ruleNote, { color: colors.warning }]}>
                  You already have a pending Masjid join request under review.
                </Text>
              ) : (
                <Button
                  title="Request to Join This Masjid"
                  onPress={() =>
                    router.push(`/join?chapterId=${detail.chapter.id}`)
                  }
                  fullWidth
                />
              )}
            </View>
          </GlassCard>

          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Upcoming Gatherings ({detail.events.length})
          </Text>

          {detail.events.length === 0 ? (
            <GlassCard>
              <Text style={[styles.muted, { color: colors.textMuted }]}>
                No upcoming gatherings scheduled for this Masjid yet.
              </Text>
            </GlassCard>
          ) : (
            detail.events.map((ev) => (
              <Pressable
                key={ev.id}
                onPress={() => router.push(`/events/${ev.slug}`)}
              >
                <GlassCard style={styles.eventCard}>
                  <View style={styles.infoRow}>
                    <Calendar size={15} color={colors.gold} />
                    <Text style={[styles.evDate, { color: colors.gold }]}>
                      {formatEventDate(ev.starts_at)}
                    </Text>
                  </View>
                  <Text style={[styles.evTitle, { color: colors.textPrimary }]}>
                    {ev.title}
                  </Text>
                  <Text style={[styles.muted, { color: colors.textMuted }]}>
                    {ev.summary}
                  </Text>
                </GlassCard>
              </Pressable>
            ))
          )}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.md,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  inlineStat: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  statText: {
    fontSize: 13,
    fontWeight: "700",
  },
  desc: {
    fontSize: 15,
    lineHeight: 22,
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  infoText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
  },
  ctaBox: {
    marginTop: SPACING.xs,
  },
  ruleNote: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: "800",
    marginTop: SPACING.xs,
  },
  eventCard: {
    gap: SPACING.xs + 2,
  },
  evDate: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  evTitle: {
    fontSize: 15.5,
    fontWeight: "800",
  },
  muted: {
    fontSize: 13.5,
    lineHeight: 19,
  },
});
