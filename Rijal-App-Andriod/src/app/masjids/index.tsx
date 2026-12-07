import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ChevronRight, MapPin, Plus, SlidersHorizontal, UserPlus, Users } from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { BrandEmblem } from "@/components/ui/BrandEmblem";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { BarButtonGlassLayer } from "@/components/ui/GlassChrome";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  CardListSkeleton,
  EmptyState,
  ErrorState,
} from "@/components/ui/StateViews";
import { useMasjids, useUserMemberships } from "@/hooks/useSupabaseQueries";
import { KASHMIR_DISTRICTS } from "@/lib/constants";
import { computeKashmirPrayerSummary } from "@/lib/islamic-time";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";
import type { Chapter } from "@/types/database";

const MasjidCard = memo(function MasjidCard({
  masjid,
  idx,
  isJoined,
  fajrAdhan,
  colors,
  onPress,
}: {
  masjid: Chapter;
  idx: number;
  isJoined: boolean;
  fajrAdhan?: string;
  colors: ReturnType<typeof useTheme>["colors"];
  onPress: (slug: string) => void;
}) {
  return (
    <Pressable onPress={() => onPress(masjid.slug)}>
      <GlassCard
        variant={idx % 2 === 1 ? "glass" : "elevated"}
        padding="none"
        style={styles.card}
      >
        <View
          style={[
            styles.cardBanner,
            { backgroundColor: colors.heroSurface },
          ]}
        >
          <View style={styles.bannerCrest}>
            <BrandEmblem
              size={66}
              variant="monochrome"
              color={colors.heroTextSecondary}
            />
          </View>
          <View style={styles.bannerBadges}>
            <View
              style={[
                styles.locationPill,
                { backgroundColor: colors.heroPillBg },
              ]}
            >
              <MapPin size={11} color={colors.heroTextSecondary} />
              <Text
                style={[
                  styles.locationPillText,
                  {
                    color: colors.heroTextPrimary,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                {masjid.district} · {masjid.area}
              </Text>
            </View>
            {isJoined ? <Badge label="Your Masjid" tone="amber" /> : null}
          </View>
        </View>

        <View style={styles.cardBody}>
          <View style={styles.cardTop}>
            <View style={styles.titleBlock}>
              <Text
                style={[
                  styles.name,
                  {
                    color: colors.heading,
                    fontFamily: FONT_FAMILIES.headline,
                  },
                ]}
              >
                {masjid.name}
              </Text>
              <View style={styles.locRow}>
                <Users size={13} color={colors.secondary} />
                <Text
                  style={[
                    styles.location,
                    {
                      color: colors.textMuted,
                      fontFamily: FONT_FAMILIES.body,
                    },
                  ]}
                >
                  {masjid.member_count ?? 0} members
                  {masjid.landmark ? ` · Near ${masjid.landmark}` : ""}
                </Text>
              </View>
            </View>
            {fajrAdhan ? (
              <View style={styles.adhanCol}>
                <Text
                  style={[
                    styles.adhanMono,
                    {
                      color: colors.secondary,
                      fontFamily: FONT_FAMILIES.monoBold,
                    },
                  ]}
                >
                  {fajrAdhan}
                </Text>
                <Text
                  style={[
                    styles.adhanCaption,
                    {
                      color: colors.textMuted,
                      fontFamily: FONT_FAMILIES.bodyBold,
                    },
                  ]}
                >
                  Fajr Adhan
                </Text>
              </View>
            ) : null}
          </View>

          {masjid.description ? (
            <Text
              style={[
                styles.desc,
                { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
              ]}
              numberOfLines={2}
            >
              {masjid.description}
            </Text>
          ) : null}

          <View
            style={[styles.footerRow, { borderTopColor: colors.border }]}
          >
            <Text
              style={[
                styles.addressText,
                {
                  color: colors.textMuted,
                  fontFamily: FONT_FAMILIES.body,
                },
              ]}
              numberOfLines={1}
            >
              {masjid.address || `${masjid.area}, ${masjid.district}`}
            </Text>
            <View style={styles.ctaPill}>
              <Text
                style={[
                  styles.ctaText,
                  {
                    color: colors.primary,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                View Details
              </Text>
              <ChevronRight size={14} color={colors.primary} />
            </View>
          </View>
        </View>
      </GlassCard>
    </Pressable>
  );
});

export default function MasjidsDirectoryScreen() {
  const { colors, prayerMethod } = useTheme();
  const { isAuthenticated } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [district, setDistrict] = useState("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 280);
    return () => clearTimeout(id);
  }, [query]);

  const masjidsQuery = useMasjids(district, debouncedQuery);
  const membershipsQuery = useUserMemberships();

  const masjids = useMemo(() => masjidsQuery.data ?? [], [masjidsQuery.data]);
  const joinedIds = useMemo(
    () =>
      new Set(
        (membershipsQuery.data?.memberships ?? []).map((m) => m.chapter_id)
      ),
    [membershipsQuery.data]
  );

  const fajrByDistrict = useMemo(() => {
    const now = new Date();
    const map = new Map<string, string>();
    for (const m of masjids) {
      if (!map.has(m.district)) {
        const fajr = computeKashmirPrayerSummary(now, {
          district: m.district,
          method: prayerMethod,
        }).slots[0]?.formatted12;
        if (fajr) map.set(m.district, fajr);
      }
    }
    return map;
  }, [masjids, prayerMethod]);

  const openMasjid = useCallback(
    (slug: string) => router.push(`/masjids/${slug}`),
    [router]
  );

  const renderMasjidItem = useCallback(
    ({ item, index }: { item: Chapter; index: number }) => (
      <MasjidCard
        masjid={item}
        idx={index}
        isJoined={joinedIds.has(item.id)}
        fajrAdhan={fajrByDistrict.get(item.district)}
        colors={colors}
        onPress={openMasjid}
      />
    ),
    [joinedIds, fajrByDistrict, colors, openMasjid]
  );

  const headerComponent = (
    <View>
      <PageHeader
        showBack
        eyebrow="Kashmir Valley"
        title="Masjids"
        rightSlot={
          <Pressable
            onPress={() => setFilterDrawerOpen((v) => !v)}
            accessibilityLabel="Search & Filter Masjids"
            style={[
              styles.tuneOrb,
              {
                backgroundColor: filterDrawerOpen
                  ? colors.primary
                  : colors.glassBgElevated,
                borderColor: filterDrawerOpen ? colors.primary : colors.glassBorder,
              },
            ]}
          >
            <BarButtonGlassLayer
              tone={filterDrawerOpen ? "primary" : "frost"}
              borderRadius={20}
              specularStrength="strong"
            />
            <SlidersHorizontal
              size={18}
              color={filterDrawerOpen ? colors.textInverse : colors.primary}
            />
          </Pressable>
        }
      />

      {/* Action Pills Bar (Preserved Register & Join without squeezing Header) */}
      <View style={styles.topActionRow}>
        <Button
          title="Register a Masjid"
          size="sm"
          variant="outline"
          leftIcon={<Plus size={14} color={colors.textPrimary} />}
          onPress={() => router.push("/masjids/register")}
        />
        <Button
          title="Join Masjid"
          size="sm"
          variant="secondary"
          leftIcon={<UserPlus size={14} color={colors.primary} />}
          onPress={() => router.push("/join")}
        />
      </View>

      {filterDrawerOpen ? (
        <View style={styles.searchWrap}>
          <Input
            placeholder="Search Masjid name, area, or district..."
            value={query}
            onChangeText={setQuery}
          />
        </View>
      ) : null}

      {/* Horizontal Area/District Filter Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        <Pressable
          onPress={() => setDistrict("all")}
          style={[
            styles.chip,
            {
              backgroundColor:
                district === "all" ? colors.primary : colors.glassBg,
              borderColor:
                district === "all" ? colors.primary : colors.glassBorder,
            },
          ]}
        >
          <BarButtonGlassLayer
            tone={district === "all" ? "primary" : "frost"}
            borderRadius={RADII.pill}
            specularStrength={district === "all" ? "strong" : "subtle"}
          />
          <Text
            style={[
              styles.chipText,
              {
                color: district === "all" ? colors.textInverse : colors.textMuted,
                fontFamily: FONT_FAMILIES.bodyBold,
              },
            ]}
          >
            All Districts
          </Text>
        </Pressable>

        {KASHMIR_DISTRICTS.map((d) => {
          const active = district === d;
          return (
            <Pressable
              key={d}
              onPress={() => setDistrict(d)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.primary : colors.glassBg,
                  borderColor: active ? colors.primary : colors.glassBorder,
                },
              ]}
            >
              <BarButtonGlassLayer
                tone={active ? "primary" : "frost"}
                borderRadius={RADII.pill}
                specularStrength={active ? "strong" : "subtle"}
              />
              <Text
                style={[
                  styles.chipText,
                  {
                    color: active ? colors.textInverse : colors.textMuted,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                {d}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  const emptyComponent = masjidsQuery.isLoading ? (
    <CardListSkeleton count={4} />
  ) : masjidsQuery.isError ? (
    <ErrorState
      error={masjidsQuery.error}
      onRetry={() => masjidsQuery.refetch()}
    />
  ) : (
    <EmptyState
      title="No matching Masjids"
      message="Try clearing your filter or submit a new Masjid registration for review."
      actionLabel="Clear Filters"
      onAction={() => {
        setDistrict("all");
        setQuery("");
      }}
    />
  );

  const renderSeparator = useCallback(
    () => <View style={styles.separator} />,
    []
  );

  return (
    <ScreenWrapper scroll={false}>
      <FlatList
        data={masjidsQuery.isLoading || masjidsQuery.isError ? [] : masjids}
        keyExtractor={(item) => item.id}
        renderItem={renderMasjidItem}
        ListHeaderComponent={headerComponent}
        ListEmptyComponent={emptyComponent}
        ItemSeparatorComponent={renderSeparator}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={7}
        refreshControl={
          <RefreshControl
            refreshing={masjidsQuery.isRefetching}
            onRefresh={() => {
              void masjidsQuery.refetch();
              if (isAuthenticated) void membershipsQuery.refetch();
            }}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        contentContainerStyle={{
          paddingTop: SPACING.sm,
          paddingBottom: Math.max(insets.bottom, SPACING.lg) + SPACING.md,
          flexGrow: 1,
        }}
      />
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  tuneOrb: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  topActionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  searchWrap: {
    marginBottom: SPACING.md,
  },
  chipRow: {
    gap: SPACING.sm,
    paddingBottom: SPACING.lg,
  },
  chip: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.pill,
    borderWidth: 1,
    overflow: "hidden",
  },
  chipText: {
    fontSize: 12.5,
  },
  list: {
    gap: SPACING.md,
  },
  card: {
    overflow: "hidden",
  },
  cardBanner: {
    height: 82,
    padding: SPACING.md,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  bannerCrest: {
    position: "absolute",
    right: -4,
    top: -4,
    opacity: 0.14,
    alignItems: "center",
    justifyContent: "center",
  },
  separator: {
    height: SPACING.md,
  },
  bannerBadges: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  locationPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 1,
    borderRadius: RADII.pill,
  },
  locationPillText: {
    fontSize: 11.5,
  },
  cardBody: {
    padding: SPACING.lg,
    gap: SPACING.sm + 2,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  titleBlock: {
    flex: 1,
    gap: 3,
  },
  name: {
    fontSize: 21,
    lineHeight: 25,
  },
  locRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  location: {
    fontSize: 12.5,
  },
  adhanCol: {
    alignItems: "flex-end",
  },
  adhanMono: {
    fontSize: 15,
  },
  adhanCaption: {
    fontSize: 10.5,
  },
  desc: {
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
  },
  addressText: {
    flex: 1,
    fontSize: 12,
  },
  ctaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  ctaText: {
    fontSize: 12.5,
  },
});
