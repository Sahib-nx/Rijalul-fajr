import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { ChevronLeft, ChevronRight, Flame, RotateCcw } from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  AuthRequiredCard,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useClearSalahMutation,
  useSalahEntries,
  useUpsertSalahMutation,
} from "@/hooks/useSupabaseQueries";
import { getErrorMessage } from "@/lib/format";
import { computeKashmirPrayerSummary } from "@/lib/islamic-time";
import {
  addDaysYmd,
  computeFajrStreak,
  formatDisplayDate,
  getTodayYmd,
  SALAH_PRAYERS,
  SALAH_STATUS_META,
} from "@/lib/salah";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";
import type { PrayerName, SalahEntry, SalahStatus } from "@/types/database";

const EMPTY_SALAH_ENTRIES: SalahEntry[] = [];

const STATUS_CHOICES: SalahStatus[] = [
  "on_time",
  "late",
  "missed",
  "not_applicable",
];

export default function SalahTrackerScreen() {
  const { colors, prayerDistrict, prayerMethod } = useTheme();
  const { isAuthenticated, profile } = useAuth();
  const { showToast } = useToast();

  const todayYmd = getTodayYmd();
  const [selectedDate, setSelectedDate] = useState(todayYmd);
  const [pendingPrayer, setPendingPrayer] = useState<PrayerName | null>(null);

  // Dynamically expand query window when browsing older dates so older logs always load
  const defaultStart = addDaysYmd(todayYmd, -30);
  const selectedMinus7 = addDaysYmd(selectedDate, -7);
  const rangeStart = selectedMinus7 < defaultStart ? selectedMinus7 : defaultStart;
  const rangeEnd = addDaysYmd(todayYmd, 1);

  const entriesQuery = useSalahEntries(rangeStart, rangeEnd);
  const upsertMutation = useUpsertSalahMutation();
  const clearMutation = useClearSalahMutation();

  const entries = entriesQuery.data ?? EMPTY_SALAH_ENTRIES;

  const dayMap = useMemo(() => {
    const map = new Map<PrayerName, SalahStatus>();
    for (const e of entries) {
      if (e.prayer_date === selectedDate) {
        map.set(e.prayer_name, e.status);
      }
    }
    return map;
  }, [entries, selectedDate]);

  const fajrStreak = useMemo(
    () => computeFajrStreak(entries, todayYmd),
    [entries, todayYmd]
  );

  const fajr30Stats = useMemo(() => {
    let onTime = 0;
    let late = 0;
    for (const e of entries) {
      if (e.prayer_date >= defaultStart && e.prayer_name === "fajr") {
        if (e.status === "on_time") onTime++;
        else if (e.status === "late") late++;
      }
    }
    return { onTime, late };
  }, [entries, defaultStart]);

  const selectedPrayerTimes = useMemo(() => {
    const [y, m, d] = selectedDate.split("-").map(Number);
    const refDate = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
    return computeKashmirPrayerSummary(refDate, {
      district: profile?.district ?? prayerDistrict,
      method: prayerMethod,
    });
  }, [selectedDate, profile?.district, prayerDistrict, prayerMethod]);

  if (!isAuthenticated) {
    return (
      <ScreenWrapper>
        <PageHeader showBack eyebrow="Worship Log" title="Salah Tracker" />
        <AuthRequiredCard message="Sign in to track your daily Fajr and five prayers privately." />
      </ScreenWrapper>
    );
  }

  const handleSelectStatus = async (
    prayerName: PrayerName,
    status: SalahStatus
  ) => {
    setPendingPrayer(prayerName);
    try {
      await upsertMutation.mutateAsync({
        prayerDate: selectedDate,
        prayerName,
        status,
      });
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setPendingPrayer(null);
    }
  };

  const handleClear = async (prayerName: PrayerName, label: string) => {
    setPendingPrayer(prayerName);
    try {
      await clearMutation.mutateAsync({
        prayerDate: selectedDate,
        prayerName,
      });
      showToast(`Cleared ${label} log.`, "info");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setPendingPrayer(null);
    }
  };

  return (
    <ScreenWrapper
      onRefresh={() => entriesQuery.refetch()}
      refreshing={entriesQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Private Consistency"
        title="Salah Tracker"
        subtitle={`RLS-private log · ${selectedPrayerTimes.district} (${selectedPrayerTimes.method})`}
      />

      <View style={styles.summaryRow}>
        <GlassCard variant="amber" padding="md" style={styles.summaryTile}>
          <View style={styles.streakHead}>
            <Flame size={18} color={colors.tertiary} />
            <Text
              style={[
                styles.summaryValue,
                {
                  color: colors.onTertiaryContainer,
                  fontFamily: FONT_FAMILIES.monoBold,
                },
              ]}
            >
              {fajrStreak}d
            </Text>
          </View>
          <Text
            style={[
              styles.summaryLabel,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Fajr Streak
          </Text>
        </GlassCard>

        <GlassCard variant="glass" padding="md" style={styles.summaryTile}>
          <Text
            style={[
              styles.summaryValue,
              { color: colors.heading, fontFamily: FONT_FAMILIES.monoBold },
            ]}
          >
            {fajr30Stats.onTime}
          </Text>
          <Text
            style={[
              styles.summaryLabel,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Fajr On Time (30d)
          </Text>
        </GlassCard>
      </View>

      {/* Date Navigation */}
      <GlassCard variant="glass" padding="sm" style={styles.dateBar}>
        <Pressable
          onPress={() => setSelectedDate((d) => addDaysYmd(d, -1))}
          style={styles.dateBtn}
          accessibilityLabel="Previous day"
        >
          <ChevronLeft size={20} color={colors.primary} />
        </Pressable>

        <View style={styles.dateCenter}>
          <Text
            style={[
              styles.dateText,
              { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            {formatDisplayDate(selectedDate)}
          </Text>
          {selectedDate === todayYmd ? (
            <Badge label="Today" tone="primary" />
          ) : (
            <Pressable onPress={() => setSelectedDate(todayYmd)}>
              <Badge label="Jump to Today" tone="amber" />
            </Pressable>
          )}
        </View>

        <Pressable
          onPress={() =>
            setSelectedDate((d) => (d < todayYmd ? addDaysYmd(d, 1) : d))
          }
          disabled={selectedDate >= todayYmd}
          style={[styles.dateBtn, selectedDate >= todayYmd && { opacity: 0.35 }]}
          accessibilityLabel="Next day"
        >
          <ChevronRight size={20} color={colors.primary} />
        </Pressable>
      </GlassCard>

      {entriesQuery.isLoading ? (
        <LoadingBlock label="Loading prayer records..." />
      ) : entriesQuery.isError ? (
        <ErrorState
          error={entriesQuery.error}
          onRetry={() => entriesQuery.refetch()}
        />
      ) : (
        <View style={styles.list}>
          {SALAH_PRAYERS.map((prayer) => {
            const current = dayMap.get(prayer.key);
            const adhanSlot = selectedPrayerTimes.slots.find(
              (s) => s.key === prayer.key
            );
            const isSavingThis = pendingPrayer === prayer.key;
            return (
              <GlassCard
                key={prayer.key}
                variant={prayer.key === "fajr" ? "glass" : "elevated"}
                padding="md"
                style={styles.prayerCard}
              >
                <View style={styles.prayerHead}>
                  <View style={styles.prayerLeft}>
                    <View style={styles.prayerTitleRow}>
                      <Text
                        style={[
                          styles.prayerTitle,
                          {
                            color: colors.heading,
                            fontFamily: FONT_FAMILIES.headline,
                          },
                        ]}
                      >
                        {prayer.label}
                      </Text>
                      {adhanSlot ? (
                        <Text
                          style={[
                            styles.adhanTime,
                            {
                              color: colors.secondary,
                              fontFamily: FONT_FAMILIES.mono,
                            },
                          ]}
                        >
                          · {adhanSlot.formatted12}
                        </Text>
                      ) : null}
                    </View>
                    <Text
                      style={[
                        styles.prayerSub,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                    >
                      {prayer.subtitle}
                    </Text>
                  </View>
                  <View style={styles.prayerRight}>
                    {isSavingThis ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : null}
                    {current ? (
                      <>
                        <Badge
                          label={SALAH_STATUS_META[current].shortLabel}
                          tone={SALAH_STATUS_META[current].tone}
                        />
                        <Pressable
                          onPress={() => void handleClear(prayer.key, prayer.label)}
                          disabled={isSavingThis}
                          hitSlop={10}
                          accessibilityRole="button"
                          accessibilityLabel={`Clear ${prayer.label}`}
                        >
                          <RotateCcw size={15} color={colors.textMuted} />
                        </Pressable>
                      </>
                    ) : (
                      <Badge label="Not logged" tone="neutral" />
                    )}
                  </View>
                </View>

                <View style={styles.statusRow}>
                  {STATUS_CHOICES.map((st) => {
                    const active = current === st;
                    return (
                      <Pressable
                        key={st}
                        disabled={isSavingThis}
                        onPress={() => void handleSelectStatus(prayer.key, st)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active, disabled: isSavingThis }}
                        accessibilityLabel={`${prayer.label}: ${SALAH_STATUS_META[st].shortLabel}`}
                        style={[
                          styles.statusChip,
                          {
                            backgroundColor: active
                              ? colors.primary
                              : colors.surfaceLow,
                            borderColor: active
                              ? colors.primary
                              : colors.border,
                            opacity: isSavingThis ? 0.65 : 1,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusText,
                            {
                              color: active
                                ? colors.textInverse
                                : colors.textPrimary,
                              fontFamily: FONT_FAMILIES.bodyBold,
                            },
                          ]}
                        >
                          {SALAH_STATUS_META[st].shortLabel}
                        </Text>
                      </Pressable>
                    );
                  })}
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
  summaryRow: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  summaryTile: {
    flex: 1,
    gap: 2,
  },
  streakHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  summaryValue: {
    fontSize: 22,
  },
  summaryLabel: {
    fontSize: 12,
  },
  dateBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: SPACING.md,
  },
  dateBtn: {
    minWidth: 42,
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  dateCenter: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "center",
    gap: SPACING.sm,
  },
  dateText: {
    fontSize: 14,
  },
  list: {
    gap: SPACING.sm + 2,
  },
  prayerCard: {
    gap: SPACING.sm,
  },
  prayerHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: SPACING.sm,
  },
  prayerLeft: {
    flex: 1,
    minWidth: 0,
  },
  prayerTitleRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  prayerTitle: {
    fontSize: 20,
    lineHeight: 24,
  },
  adhanTime: {
    fontSize: 12,
  },
  prayerSub: {
    fontSize: 12,
  },
  prayerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  statusRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.xs + 2,
  },
  statusChip: {
    minHeight: 38,
    justifyContent: "center",
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  statusText: {
    fontSize: 12.5,
  },
});
