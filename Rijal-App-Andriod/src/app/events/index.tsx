import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Calendar, ChevronRight, MapPin } from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  CardListSkeleton,
  EmptyState,
  ErrorState,
} from "@/components/ui/StateViews";
import { useEvents } from "@/hooks/useSupabaseQueries";
import {
  formatEventDate,
  formatEventTime,
  getErrorMessage,
} from "@/lib/format";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, SPACING } from "@/theme/tokens";
import type { EventItem } from "@/types/database";

export default function EventsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 280);
    return () => clearTimeout(id);
  }, [query]);

  const eventsQuery = useEvents(debouncedQuery);
  const upcoming = eventsQuery.data?.upcoming ?? [];
  const past = eventsQuery.data?.past ?? [];

  const renderEventCard = (ev: EventItem, isPast: boolean) => (
    <Pressable key={ev.id} onPress={() => router.push(`/events/${ev.slug}`)}>
      <GlassCard variant="elevated" padding="md" style={styles.card}>
        <View style={styles.topRow}>
          <Badge
            label={formatEventDate(ev.starts_at)}
            tone={isPast ? "neutral" : "gold"}
          />
          {!isPast && ev.registration_required ? (
            <Badge label="Registration Open" tone="success" />
          ) : null}
        </View>

        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            {ev.title}
          </Text>
          <ChevronRight size={18} color={colors.textMuted} />
        </View>

        <Text
          style={[styles.summary, { color: colors.textMuted }]}
          numberOfLines={2}
        >
          {ev.summary}
        </Text>

        <View style={styles.metaRow}>
          <Calendar size={14} color={colors.primary} />
          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
            {formatEventTime(ev.starts_at)}
          </Text>
          <MapPin size={14} color={colors.primary} />
          <Text
            style={[styles.metaText, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {ev.location_summary}
          </Text>
        </View>
      </GlassCard>
    </Pressable>
  );

  return (
    <ScreenWrapper
      onRefresh={() => eventsQuery.refetch()}
      refreshing={eventsQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Gatherings"
        title="Events & Programmes"
        subtitle="Fajr circles, Seerah halaqahs & community workshops"
      />

      <View style={styles.searchWrap}>
        <Input
          placeholder="Search events or locations..."
          value={query}
          onChangeText={setQuery}
        />
      </View>

      {eventsQuery.isLoading ? (
        <CardListSkeleton count={3} />
      ) : eventsQuery.isError ? (
        <ErrorState
          message={getErrorMessage(eventsQuery.error)}
          onRetry={() => eventsQuery.refetch()}
        />
      ) : upcoming.length === 0 && past.length === 0 ? (
        <EmptyState
          title="No matching events"
          message="Check back soon or explore approved Masjids for weekly Fajr timings."
        />
      ) : (
        <View style={styles.sections}>
          {upcoming.length > 0 ? (
            <View style={styles.section}>
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Upcoming ({upcoming.length})
              </Text>
              <View style={styles.list}>
                {upcoming.map((ev) => renderEventCard(ev, false))}
              </View>
            </View>
          ) : null}

          {past.length > 0 ? (
            <View style={styles.section}>
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Recent & Past ({past.length})
              </Text>
              <View style={styles.list}>
                {past.map((ev) => renderEventCard(ev, true))}
              </View>
            </View>
          ) : null}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  searchWrap: {
    marginBottom: SPACING.lg,
  },
  sections: {
    gap: SPACING.xl,
  },
  section: {
    gap: SPACING.sm + 2,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  list: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm,
  },
  topRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.xs + 2,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  title: {
    flex: 1,
    fontSize: 16.5,
    fontWeight: "800",
  },
  summary: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  metaText: {
    fontSize: 12.5,
    fontWeight: "600",
    flexShrink: 1,
  },
});
