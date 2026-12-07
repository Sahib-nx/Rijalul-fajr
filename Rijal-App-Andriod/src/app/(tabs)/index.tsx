import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import {
  BookOpen,
  Calendar,
  ChevronRight,
  Compass,
  Flame,
  Images,
  Info,
  LayoutGrid,
  Mail,
  MapPin,
  Moon,
  Sparkles,
  Sun,
  Users,
} from "lucide-react-native";
import { PostCard } from "@/components/community/PostCard";
import { AvatarInitials } from "@/components/ui/AvatarInitials";
import { Badge } from "@/components/ui/Badge";
import { BrandEmblem } from "@/components/ui/BrandEmblem";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { QuickActionsSheet } from "@/components/ui/QuickActionsSheet";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  CardListSkeleton,
  ErrorState,
  FeedSkeleton,
} from "@/components/ui/StateViews";
import {
  useCommunityFeed,
  useEvents,
  useMasjidsCount,
  useResources,
  useSalahEntries,
  useUserMemberships,
} from "@/hooks/useSupabaseQueries";
import { formatEventDate, formatEventTime, getErrorMessage } from "@/lib/format";
import {
  computeKashmirPrayerSummary,
  formatClockWithSeconds,
  formatGregorianShort,
  getHijriDate,
  type KashmirPrayerSummary,
  type PrayerCalcMethodId,
  selectAzkarResourceForPeriod,
} from "@/lib/islamic-time";
import { openPdfDocument } from "@/lib/pdf-opener";
import { addDaysYmd, computeFajrStreak, getTodayYmd } from "@/lib/salah";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { type AppThemeColors, FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

const LiveClockText = memo(function LiveClockText({
  color,
  isFocused,
}: {
  color: string;
  isFocused: boolean;
}) {
  const [label, setLabel] = useState(() => formatClockWithSeconds(new Date()));

  useEffect(() => {
    if (!isFocused) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const sync = () => setLabel(formatClockWithSeconds(new Date()));
    const start = () => {
      sync();
      if (!timer) timer = setInterval(sync, 1000);
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    if (AppState.currentState === "active") start();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") start();
      else stop();
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [isFocused]);

  return (
    <Text style={[styles.clockMono, { color, fontFamily: FONT_FAMILIES.monoBold }]}>
      {label}
    </Text>
  );
});

const PrayerHeroCard = memo(function PrayerHeroCard({
  colors,
  prayerSummary,
}: {
  colors: AppThemeColors;
  prayerSummary: KashmirPrayerSummary;
}) {
  return (
    <View
      style={[
        styles.prayerHeroCard,
        {
          backgroundColor: colors.heroSurface,
          borderColor: colors.heroSurfaceBorder,
          shadowColor: colors.shadowColor,
        },
      ]}
    >
      <View pointerEvents="none" style={styles.heroWatermark}>
        <BrandEmblem
          size={136}
          variant="monochrome"
          color={colors.heroTextSecondary}
        />
      </View>

      <View style={styles.prayerHeroTop}>
        <View
          style={[
            styles.nextAdhanPill,
            {
              backgroundColor: colors.heroPillBg,
              borderColor: colors.heroPillBorder,
            },
          ]}
        >
          <View
            style={[
              styles.amberDot,
              { backgroundColor: colors.amberFlare },
            ]}
          />
          <Text
            style={[
              styles.nextAdhanText,
              {
                color: colors.heroTextSecondary,
                fontFamily: FONT_FAMILIES.bodyBold,
              },
            ]}
          >
            Next Adhan · {prayerSummary.nextPrayer.label}
          </Text>
        </View>
        <Text
          style={[
            styles.countdownMono,
            { color: colors.heroTextSecondary, fontFamily: FONT_FAMILIES.mono },
          ]}
        >
          {prayerSummary.countdownText}
        </Text>
      </View>

      <View style={styles.prayerTimeRow}>
        <View style={styles.prayerLeftCol}>
          <Text
            style={[
              styles.prayerBigTime,
              { color: colors.heroTextPrimary, fontFamily: FONT_FAMILIES.monoBold },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.76}
          >
            {prayerSummary.nextPrayer.formatted12}
          </Text>
          <Text
            style={[
              styles.prayerSubText,
              { color: colors.heroTextMuted, fontFamily: FONT_FAMILIES.body },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Adhan ({prayerSummary.method} · {prayerSummary.district})
          </Text>
        </View>

        <View style={styles.prayerRightCol}>
          <Text
            style={[
              styles.sunriseTime,
              { color: colors.heroTextPrimary, fontFamily: FONT_FAMILIES.monoBold },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
          >
            {prayerSummary.sunriseFormatted}
          </Text>
          <Text
            style={[
              styles.sunriseLabel,
              { color: colors.heroTextMuted, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
          >
            Sunrise · {prayerSummary.district}
          </Text>
        </View>
      </View>

      {/* 5-Prayer Adhan Schedule Strip */}
      <View style={[styles.scheduleStrip, { borderTopColor: colors.heroDivider }]}>
        {prayerSummary.slots.map((slot) => {
          const isNext = slot.key === prayerSummary.nextPrayer.key;
          return (
            <View
              key={slot.key}
              style={[
                styles.slotCell,
                isNext && {
                  backgroundColor: colors.heroActiveSlotBg,
                  borderWidth: 1,
                  borderColor: colors.heroActiveSlotBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.slotName,
                  {
                    color: isNext
                      ? colors.heroTextPrimary
                      : colors.heroTextMuted,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.72}
              >
                {slot.label}
              </Text>
              <Text
                style={[
                  styles.slotTime,
                  {
                    color: colors.heroTextSecondary,
                    fontFamily: FONT_FAMILIES.monoBold,
                  },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
              >
                {slot.formatted12Time}
              </Text>
              <Text
                style={[
                  styles.slotPeriod,
                  { color: colors.heroTextMuted, fontFamily: FONT_FAMILIES.mono },
                ]}
                numberOfLines={1}
              >
                {slot.formatted12Period}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
});

export default function HomeScreen() {
  const { width: screenWidth } = useWindowDimensions();
  const isCompactPhone = screenWidth < 360;
  const {
    colors,
    isDark,
    togglePolarity,
    hijriOffsetDays,
    prayerDistrict,
    prayerMethod,
  } = useTheme();
  const { isAuthenticated, profile } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const [isFocused, setIsFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, [])
  );

  const [minuteTick, setMinuteTick] = useState(() => Math.floor(Date.now() / 60000));
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [openingAzkar, setOpeningAzkar] = useState(false);

  // Minute-level ticker only when focused & foregrounded (replaces 1000ms full-tree ticks)
  useEffect(() => {
    if (!isFocused) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const syncMinute = () => {
      const nextMin = Math.floor(Date.now() / 60000);
      setMinuteTick((prev) => (prev === nextMin ? prev : nextMin));
    };
    const start = () => {
      syncMinute();
      if (!timer) timer = setInterval(syncMinute, 30_000);
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    if (AppState.currentState === "active") start();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") start();
      else stop();
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [isFocused]);

  const masjidsCountQuery = useMasjidsCount();
  const eventsQuery = useEvents();
  const resourcesQuery = useResources();
  const membershipsQuery = useUserMemberships();
  const latestFeedQuery = useCommunityFeed({ tab: "latest" });

  const todayYmd = useMemo(() => {
    void minuteTick;
    return getTodayYmd();
  }, [minuteTick]);
  const salahRangeStart = useMemo(() => addDaysYmd(todayYmd, -30), [todayYmd]);
  const salahRangeEnd = useMemo(() => addDaysYmd(todayYmd, 1), [todayYmd]);
  const salahQuery = useSalahEntries(salahRangeStart, salahRangeEnd);

  const masjidCount = masjidsCountQuery.data ?? 0;
  const upcomingEvents = useMemo(
    () => (eventsQuery.data?.upcoming ?? []).slice(0, 2),
    [eventsQuery.data?.upcoming]
  );
  const latestPosts = useMemo(
    () => (latestFeedQuery.data?.pages[0]?.posts ?? []).slice(0, 2),
    [latestFeedQuery.data]
  );

  const primaryMembership = membershipsQuery.data?.memberships[0] ?? null;
  const pendingJoinRequest =
    membershipsQuery.data?.joinRequests.find((r) => r.status === "pending") ??
    null;

  const activeDistrict =
    primaryMembership?.chapter?.district ??
    profile?.district ??
    prayerDistrict;

  const minuteDate = useMemo(() => new Date(minuteTick * 60000), [minuteTick]);

  const prayerSummary = useMemo(
    () =>
      computeKashmirPrayerSummary(minuteDate, {
        district: activeDistrict,
        method: prayerMethod as PrayerCalcMethodId,
      }),
    [minuteDate, activeDistrict, prayerMethod]
  );

  const dayDate = useMemo(() => new Date(`${todayYmd}T12:00:00`), [todayYmd]);
  const hijri = useMemo(
    () => getHijriDate(dayDate, hijriOffsetDays),
    [dayDate, hijriOffsetDays]
  );
  const gregorianLabel = useMemo(
    () => formatGregorianShort(dayDate),
    [dayDate]
  );

  const fajrStreak = useMemo(
    () =>
      isAuthenticated
        ? computeFajrStreak(salahQuery.data ?? [], todayYmd)
        : 0,
    [isAuthenticated, salahQuery.data, todayYmd]
  );

  const azkarResource = useMemo(
    () =>
      selectAzkarResourceForPeriod(
        resourcesQuery.data ?? [],
        prayerSummary.azkarPeriod
      ),
    [resourcesQuery.data, prayerSummary.azkarPeriod]
  );

  const poeticHeading = (() => {
    const nextKey = prayerSummary.nextPrayer.key;
    if (nextKey === "fajr") return "Dawn approaches";
    if (nextKey === "dhuhr") return "Morning stillness";
    if (nextKey === "asr") return "Afternoon serenity";
    if (nextKey === "maghrib") return "Evening stillness";
    return "Night reflection";
  })();

  const isRefreshing =
    masjidsCountQuery.isRefetching ||
    eventsQuery.isRefetching ||
    latestFeedQuery.isRefetching ||
    resourcesQuery.isRefetching ||
    (isAuthenticated && membershipsQuery.isRefetching);

  const onRefresh = () => {
    void Promise.all([
      masjidsCountQuery.refetch(),
      eventsQuery.refetch(),
      latestFeedQuery.refetch(),
      resourcesQuery.refetch(),
      isAuthenticated ? membershipsQuery.refetch() : Promise.resolve(),
      isAuthenticated ? salahQuery.refetch() : Promise.resolve(),
    ]);
  };

  const handleOpenAzkar = async () => {
    if (!azkarResource?.document_url) {
      router.push("/resources");
      return;
    }
    setOpeningAzkar(true);
    try {
      await openPdfDocument({
        slug: azkarResource.slug,
        title: azkarResource.title,
        url: azkarResource.document_url,
      });
    } catch (err) {
      showToast(getErrorMessage(err, "Unable to open Azkar PDF."), "error");
    } finally {
      setOpeningAzkar(false);
    }
  };

  return (
    <ScreenWrapper withTabClearance onRefresh={onRefresh} refreshing={isRefreshing}>
      {/* Stitch Top App Header */}
      <View style={styles.topHeader}>
        <View style={styles.brandRow}>
          <BrandEmblem size={40} variant="badge" />
          <View style={styles.brandTitles}>
            <Text
              style={[
                styles.eyebrow,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
              numberOfLines={1}
            >
              {prayerSummary.district.toUpperCase()} · KASHMIR
            </Text>
            <Text
              style={[
                styles.brandTitle,
                { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
              ]}
              numberOfLines={1}
            >
              Rijāl al-Fajr
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={() => void togglePolarity()}
            accessibilityLabel={
              isDark ? "Switch to Light Mode" : "Switch to Dark Mode"
            }
            style={[
              styles.glassIconOrb,
              {
                backgroundColor: colors.glassBgElevated,
                borderColor: colors.border,
              },
            ]}
          >
            {isDark ? (
              <Sun size={18} color={colors.primary} />
            ) : (
              <Moon size={18} color={colors.primary} />
            )}
          </Pressable>

          <Pressable
            onPress={() => setQuickActionsOpen(true)}
            accessibilityLabel="Open Quick Actions Drawer"
            style={[
              styles.glassIconOrb,
              {
                backgroundColor: colors.glassBgElevated,
                borderColor: colors.border,
              },
            ]}
          >
            <LayoutGrid size={18} color={colors.primary} />
          </Pressable>

          <Pressable
            onPress={() =>
              router.push(isAuthenticated ? "/(tabs)/profile" : "/(auth)/login")
            }
            accessibilityLabel={isAuthenticated ? "Open Profile" : "Sign In"}
            style={[
              styles.avatarRing,
              { borderColor: colors.amberBorder },
            ]}
          >
            <AvatarInitials
              name={profile?.display_name ?? "RF"}
              size={38}
              variant={isAuthenticated ? "forest" : "gold"}
            />
          </Pressable>
        </View>
      </View>

      {/* Welcome, Live Clock & Hijri Date Banner */}
      <View style={styles.welcomeRow}>
        <View style={styles.welcomeLeft}>
          <Text
            style={[
              styles.greetingSub,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
            ]}
            numberOfLines={1}
          >
            {isAuthenticated && profile
              ? `As-salāmu ʿalaykum, ${profile.display_name.split(" ")[0]}`
              : "As-salāmu ʿalaykum"}
          </Text>
          <Text
            style={[
              styles.heroDisplay,
              {
                color: colors.textPrimary,
                fontFamily: FONT_FAMILIES.headline,
              },
            ]}
          >
            {poeticHeading}
          </Text>
          <View style={styles.clockRow}>
            <View
              style={[
                styles.amberDot,
                { backgroundColor: colors.amberFlare },
              ]}
            />
            <LiveClockText color={colors.primary} isFocused={isFocused} />
            <Text
              style={[
                styles.circleLabel,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
              numberOfLines={1}
            >
              ·{" "}
              {primaryMembership?.chapter?.name ??
                `${prayerSummary.district} Circle`}
            </Text>
          </View>
        </View>

        <View style={styles.hijriRight}>
          <Text
            style={[
              styles.hijriArabic,
              { color: colors.tertiary, fontFamily: FONT_FAMILIES.arabic },
            ]}
          >
            {hijri.arabicLabel}
          </Text>
          <Text
            style={[
              styles.dateMeta,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            {gregorianLabel}
          </Text>
          <Text
            style={[
              styles.dateMeta,
              { color: colors.secondary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            {hijri.statusLabel}
          </Text>
        </View>
      </View>

      {/* Guest / Membership Quick Banner (Preserved Feature) */}
      {!isAuthenticated ? (
        <GlassCard variant="glass" padding="sm" style={styles.statusBannerCard}>
          <View style={styles.guestRow}>
            <Text
              style={[
                styles.guestCopy,
                { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Join your neighbourhood Masjid community across Kashmir.
            </Text>
            <View style={styles.heroActions}>
              <Button
                title="Sign In"
                onPress={() => router.push("/(auth)/login")}
                size="sm"
              />
              <Button
                title="Join"
                onPress={() => router.push("/(auth)/signup")}
                variant="secondary"
                size="sm"
              />
            </View>
          </View>
        </GlassCard>
      ) : primaryMembership?.chapter ? (
        <Pressable
          onPress={() =>
            router.push(`/masjids/${primaryMembership.chapter!.slug}`)
          }
          style={[
            styles.membershipBanner,
            {
              backgroundColor: colors.bannerSurface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <MapPin size={15} color={colors.primary} />
          <Text
            style={[
              styles.membershipTitle,
              { color: colors.heading, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
            numberOfLines={1}
          >
            {primaryMembership.chapter.name} ·{" "}
            {primaryMembership.chapter.area}
          </Text>
          <ChevronRight size={15} color={colors.primary} />
        </Pressable>
      ) : pendingJoinRequest ? (
        <Pressable
          onPress={() => router.push("/settings")}
          style={[
            styles.membershipBanner,
            {
              backgroundColor: colors.warningSoft,
              borderColor: colors.amberBorder,
            },
          ]}
        >
          <Sparkles size={15} color={colors.tertiary} />
          <Text
            style={[
              styles.membershipTitle,
              {
                color: colors.onTertiaryContainer,
                fontFamily: FONT_FAMILIES.bodyBold,
              },
            ]}
            numberOfLines={1}
          >
            Masjid Request Pending · {pendingJoinRequest.area}
          </Text>
          <ChevronRight size={15} color={colors.tertiary} />
        </Pressable>
      ) : (
        <Pressable
          onPress={() => router.push("/join")}
          style={[
            styles.membershipBanner,
            {
              backgroundColor: colors.surfaceLow,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <MapPin size={15} color={colors.primary} />
          <Text
            style={[
              styles.membershipTitle,
              { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Request to Join a Local Masjid
          </Text>
          <ChevronRight size={15} color={colors.primary} />
        </Pressable>
      )}

      {/* Hero Bento Card: Next Arriving Salah + 5-Prayer Adhan Strip */}
      <PrayerHeroCard colors={colors} prayerSummary={prayerSummary} />

      {/* 2-Column Highlight Bento Row: Fajr Streak / Directory + Dynamic Azkar PDF */}
      <View style={styles.bentoRow}>
        <Pressable
          onPress={() =>
            router.push(isAuthenticated ? "/salah-tracker" : "/masjids")
          }
          style={styles.bentoHalf}
        >
          <GlassCard variant="glass" padding="md" style={styles.bentoCardFill}>
            <View style={styles.bentoTop}>
              <View
                style={[
                  styles.bentoIconBox,
                  { backgroundColor: colors.accentSoft },
                ]}
              >
                {isAuthenticated ? (
                  <Flame size={19} color={colors.primary} />
                ) : (
                  <Compass size={19} color={colors.primary} />
                )}
              </View>
              <Text
                style={[
                  styles.bentoMetricMono,
                  { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
                ]}
              >
                {isAuthenticated ? `${fajrStreak}d` : `${masjidCount}`}
              </Text>
            </View>
            <Text
              style={[
                styles.bentoTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              {isAuthenticated ? "Dawn Streak" : "Masjids"}
            </Text>
            <Text
              style={[
                styles.bentoDesc,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              {isAuthenticated
                ? "Tap to log 5 daily prayers"
                : "Approved Kashmir Masājid"}
            </Text>
          </GlassCard>
        </Pressable>

        <Pressable
          onPress={() => void handleOpenAzkar()}
          disabled={openingAzkar}
          style={styles.bentoHalf}
        >
          <GlassCard variant="amber" padding="md" style={styles.bentoCardFill}>
            <View style={styles.bentoTop}>
              <View
                style={[
                  styles.bentoIconBox,
                  {
                    backgroundColor: isDark
                      ? "rgba(242, 140, 94, 0.18)"
                      : "rgba(255, 91, 26, 0.16)",
                  },
                ]}
              >
                <BookOpen size={19} color={colors.tertiary} />
              </View>
              <Text
                style={[
                  styles.bentoBadgeText,
                  { color: colors.tertiary, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
              >
                {prayerSummary.azkarWindowLabel}
              </Text>
            </View>
            <Text
              style={[
                styles.bentoTitle,
                {
                  color: colors.onTertiaryContainer,
                  fontFamily: FONT_FAMILIES.bodyBold,
                },
              ]}
            >
              {prayerSummary.azkarPeriod === "morning"
                ? "Morning Azkar"
                : "Evening Azkar"}
            </Text>
            <Text
              style={[
                styles.bentoDesc,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
              numberOfLines={2}
            >
              {openingAzkar
                ? "Opening PDF..."
                : azkarResource?.document_url
                ? "Admin PDF · Tap to read"
                : "Open Curated Resources"}
            </Text>
          </GlassCard>
        </Pressable>
      </View>

      {/* Preserved Explore Platform Shortcuts Strip */}
      <View style={styles.sectionHeader}>
        <Text
          style={[
            styles.sectionTitle,
            { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
          ]}
        >
          Explore Platform
        </Text>
        <Pressable onPress={() => setQuickActionsOpen(true)}>
          <Text
            style={[
              styles.sectionLink,
              { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            All tools
          </Text>
        </Pressable>
      </View>

      <View style={styles.quickGrid}>
        {[
          {
            label: `${masjidCount} Masjids`,
            sub: "Directory",
            icon: Compass,
            route: "/masjids",
          },
          {
            label: `${eventsQuery.data?.upcoming.length ?? 0} Events`,
            sub: "Gatherings",
            icon: Calendar,
            route: "/events",
          },
          {
            label: "Gallery",
            sub: "Photos",
            icon: Images,
            route: "/gallery",
          },
          {
            label: "Resources",
            sub: "Guides & PDFs",
            icon: BookOpen,
            route: "/resources",
          },
          {
            label: "Salah",
            sub: "Tracker",
            icon: Flame,
            route: "/salah-tracker",
          },
          {
            label: "Contact",
            sub: "Coordinators",
            icon: Mail,
            route: "/contact",
          },
          {
            label: "About",
            sub: "Our values",
            icon: Info,
            route: "/about",
          },
          {
            label: "More",
            sub: "Quick drawer",
            icon: LayoutGrid,
            route: "__drawer__",
          },
        ].map((tile) => {
          const Icon = tile.icon;
          return (
            <Pressable
              key={tile.label}
              onPress={() =>
                tile.route === "__drawer__"
                  ? setQuickActionsOpen(true)
                  : router.push(tile.route as never)
              }
              style={[
                styles.quickTile,
                {
                  width: isCompactPhone ? "48%" : "23%",
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.quickTileIcon,
                  { backgroundColor: colors.accentSoft },
                ]}
              >
                <Icon size={16} color={colors.primary} />
              </View>
              <Text
                style={[
                  styles.quickTileTitle,
                  {
                    color: colors.textPrimary,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
                numberOfLines={1}
              >
                {tile.label}
              </Text>
              <Text
                style={[
                  styles.quickTileSub,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                ]}
                numberOfLines={1}
              >
                {tile.sub}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Upcoming Gatherings */}
      <View style={styles.sectionHeader}>
        <Text
          style={[
            styles.sectionTitle,
            { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
          ]}
        >
          Upcoming Gatherings
        </Text>
        <Pressable onPress={() => router.push("/events")}>
          <Text
            style={[
              styles.sectionLink,
              { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            View all
          </Text>
        </Pressable>
      </View>

      {eventsQuery.isLoading ? (
        <CardListSkeleton count={2} />
      ) : eventsQuery.isError ? (
        <ErrorState
          error={eventsQuery.error}
          onRetry={() => eventsQuery.refetch()}
        />
      ) : upcomingEvents.length === 0 ? (
        <GlassCard variant="surface">
          <Text
            style={[
              styles.mutedBody,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
            ]}
          >
            No upcoming gatherings published yet. Check local Masjids for weekly
            Fajr programmes.
          </Text>
        </GlassCard>
      ) : (
        <View style={styles.stackGap}>
          {upcomingEvents.map((ev) => (
            <Pressable
              key={ev.id}
              onPress={() => router.push(`/events/${ev.slug}`)}
            >
              <GlassCard variant="surface" padding="md">
                <View style={styles.eventRow}>
                  <View style={styles.eventTextCol}>
                    <View style={styles.eventTop}>
                      <Badge label={formatEventDate(ev.starts_at)} tone="primary" />
                      {ev.registration_required ? (
                        <Badge label="RSVP Open" tone="amber" />
                      ) : null}
                    </View>
                    <Text
                      style={[
                        styles.eventTitle,
                        {
                          color: colors.textPrimary,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {ev.title}
                    </Text>
                    <Text
                      style={[
                        styles.mutedBody,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                      numberOfLines={2}
                    >
                      {ev.summary}
                    </Text>
                    <Text
                      style={[
                        styles.eventMeta,
                        {
                          color: colors.secondary,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {formatEventTime(ev.starts_at)} · {ev.location_summary}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.textMuted} />
                </View>
              </GlassCard>
            </Pressable>
          ))}
        </View>
      )}

      {/* Community Highlights */}
      <View style={styles.sectionHeader}>
        <Text
          style={[
            styles.sectionTitle,
            { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
          ]}
        >
          Recent Community Updates
        </Text>
        <Pressable onPress={() => router.push("/(tabs)/community")}>
          <Text
            style={[
              styles.sectionLink,
              { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Open feed
          </Text>
        </Pressable>
      </View>

      {latestFeedQuery.isLoading ? (
        <FeedSkeleton count={2} />
      ) : latestFeedQuery.isError ? (
        <ErrorState
          error={latestFeedQuery.error}
          onRetry={() => latestFeedQuery.refetch()}
        />
      ) : latestPosts.length === 0 ? (
        <GlassCard variant="glass">
          <View style={styles.emptyCommunity}>
            <Users size={22} color={colors.primary} />
            <Text
              style={[
                styles.mutedBody,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Community stories appear here once reviewed and approved by local
              Masjid coordinators.
            </Text>
          </View>
        </GlassCard>
      ) : (
        <View style={styles.stackGap}>
          {latestPosts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </View>
      )}

      <QuickActionsSheet
        visible={quickActionsOpen}
        onClose={() => setQuickActionsOpen(false)}
      />
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  topHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  brandRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
  },
  brandTitles: {
    flex: 1,
  },
  eyebrow: {
    fontSize: 10.5,
    letterSpacing: 1,
  },
  brandTitle: {
    fontSize: 23,
    lineHeight: 26,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs + 2,
  },
  glassIconOrb: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarRing: {
    borderWidth: 2,
    borderRadius: 22,
    padding: 1,
  },
  welcomeRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  welcomeLeft: {
    flex: 1,
    gap: 2,
  },
  greetingSub: {
    fontSize: 13.5,
  },
  heroDisplay: {
    fontSize: 30,
    lineHeight: 35,
    letterSpacing: -0.3,
  },
  clockRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  amberDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  clockMono: {
    fontSize: 11.5,
  },
  circleLabel: {
    fontSize: 11.5,
    flexShrink: 1,
  },
  hijriRight: {
    alignItems: "flex-end",
    flexShrink: 0,
  },
  hijriArabic: {
    fontSize: 16,
    lineHeight: 22,
  },
  dateMeta: {
    fontSize: 11,
    lineHeight: 15,
  },
  statusBannerCard: {
    marginBottom: SPACING.md,
  },
  guestRow: {
    gap: SPACING.sm,
  },
  guestCopy: {
    fontSize: 13,
    lineHeight: 18,
  },
  heroActions: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  membershipBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    borderRadius: RADII.pill,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  membershipTitle: {
    flex: 1,
    fontSize: 12.5,
  },
  prayerHeroCard: {
    borderRadius: RADII.xl,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.md,
    overflow: "hidden",
    marginBottom: SPACING.md,
    elevation: 6,
    shadowOpacity: 0.22,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  heroWatermark: {
    position: "absolute",
    right: -12,
    top: -12,
    width: 136,
    height: 136,
    opacity: 0.08,
  },
  prayerHeroTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  nextAdhanPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 1,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  nextAdhanText: {
    fontSize: 11.5,
  },
  countdownMono: {
    fontSize: 13.5,
  },
  prayerTimeRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  prayerLeftCol: {
    flex: 1,
    minWidth: 0,
  },
  prayerBigTime: {
    fontSize: 25,
    lineHeight: 30,
  },
  prayerSubText: {
    fontSize: 12.5,
    marginTop: 2,
  },
  prayerRightCol: {
    alignItems: "flex-end",
    flexShrink: 0,
    maxWidth: "44%",
  },
  sunriseTime: {
    fontSize: 14.5,
  },
  sunriseLabel: {
    fontSize: 10.5,
    marginTop: 2,
  },
  scheduleStrip: {
    flexDirection: "row",
    gap: 4,
    paddingTop: SPACING.sm + 2,
    borderTopWidth: 1,
  },
  slotCell: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    paddingHorizontal: 2,
    paddingVertical: SPACING.xs + 2,
    borderRadius: RADII.xs,
  },
  slotName: {
    fontSize: 10.5,
  },
  slotTime: {
    fontSize: 11.5,
    marginTop: 3,
  },
  slotPeriod: {
    fontSize: 9,
    marginTop: 1,
  },
  bentoRow: {
    flexDirection: "row",
    gap: SPACING.md,
    marginBottom: SPACING.md,
  },
  bentoHalf: {
    flex: 1,
  },
  bentoCardFill: {
    flex: 1,
  },
  bentoTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: SPACING.md,
  },
  bentoIconBox: {
    width: 36,
    height: 36,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  bentoMetricMono: {
    fontSize: 15,
  },
  bentoBadgeText: {
    fontSize: 11,
  },
  bentoTitle: {
    fontSize: 15.5,
    marginBottom: 2,
  },
  bentoDesc: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm + 2,
  },
  sectionTitle: {
    fontSize: 22,
    lineHeight: 28,
  },
  sectionLink: {
    fontSize: 13,
  },
  quickGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  quickTile: {
    minWidth: 74,
    flexGrow: 1,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.sm + 2,
    alignItems: "flex-start",
    gap: 3,
  },
  quickTileIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  quickTileTitle: {
    fontSize: 12,
  },
  quickTileSub: {
    fontSize: 10.5,
  },
  stackGap: {
    gap: SPACING.md,
    marginBottom: SPACING.md,
  },
  eventRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  eventTextCol: {
    flex: 1,
    gap: SPACING.xs + 2,
  },
  eventTop: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.xs + 2,
  },
  eventTitle: {
    fontSize: 16,
  },
  mutedBody: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  eventMeta: {
    fontSize: 12,
  },
  emptyCommunity: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
});
