import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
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
import { Images, Plus, Search, X } from "lucide-react-native";
import { PostCard } from "@/components/community/PostCard";
import { BarButtonGlassLayer } from "@/components/ui/GlassChrome";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  EmptyState,
  ErrorState,
  FeedSkeleton,
} from "@/components/ui/StateViews";
import { useCommunityFeed } from "@/hooks/useSupabaseQueries";
import { POST_CATEGORY_OPTIONS } from "@/lib/constants";
import { loadLocalReactionChoices } from "@/lib/supabase-data";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";
import type { FeedFilter, Post } from "@/types/database";

const FEED_TABS: Array<{ key: FeedFilter; label: string }> = [
  { key: "for-you", label: "For You" },
  { key: "latest", label: "All Posts" },
  { key: "my-chapter", label: "My Masjid" },
  { key: "explore", label: "Explore Masjids" },
];

export default function CommunityScreen() {
  const { colors } = useTheme();
  const { isAuthenticated } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<FeedFilter>("for-you");
  const [chapterSlug, setChapterSlug] = useState<string>("");
  const [category, setCategory] = useState<string>("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  useEffect(() => {
    void loadLocalReactionChoices();
  }, []);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(searchText.trim().toLowerCase()), 250);
    return () => clearTimeout(id);
  }, [searchText]);

  const feedQuery = useCommunityFeed({
    tab,
    chapterSlug: tab === "explore" && chapterSlug ? chapterSlug : undefined,
    category: category || undefined,
    q: debouncedQuery || undefined,
  });

  const firstPage = feedQuery.data?.pages[0];
  const joinedIds = firstPage?.joinedChapterIds ?? [];

  const posts = useMemo(
    () => (feedQuery.data?.pages ?? []).flatMap((p) => p.posts),
    [feedQuery.data]
  );

  const chapterList = firstPage?.chapters;
  const chapters = useMemo(() => chapterList ?? [], [chapterList]);

  const chapterOptions = useMemo(
    () => [
      { value: "", label: "All Active Masjids" },
      ...chapters.map((c) => ({
        value: c.slug,
        label: c.name,
        subtitle: `${c.area}, ${c.district}`,
      })),
    ],
    [chapters]
  );

  const renderPostItem = useCallback(
    ({ item, index }: { item: Post; index: number }) => (
      <PostCard post={item} variant={index % 2 === 1 ? "glass" : "elevated"} />
    ),
    []
  );

  const headerComponent = (
    <View>
      <PageHeader
        eyebrow="Ummah Feed"
        title="Community"
        rightSlot={
          <View style={styles.headerRight}>
            <Pressable
              onPress={() => {
                setSearchOpen((v) => !v);
                if (searchOpen) setSearchText("");
              }}
              accessibilityLabel="Search community feed"
              style={[
                styles.iconOrb,
                {
                  backgroundColor: colors.glassBgElevated,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <BarButtonGlassLayer tone="frost" borderRadius={19} specularStrength="strong" />
              {searchOpen ? (
                <X size={17} color={colors.primary} />
              ) : (
                <Search size={17} color={colors.primary} />
              )}
            </Pressable>

            <Pressable
              onPress={() => router.push("/gallery")}
              style={[
                styles.galleryPill,
                {
                  backgroundColor: colors.accentSoft,
                  borderColor: colors.borderStrong,
                },
              ]}
            >
              <BarButtonGlassLayer tone="mint" borderRadius={RADII.pill} specularStrength="medium" />
              <Images size={14} color={colors.primary} />
              <Text
                style={[
                  styles.galleryText,
                  { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
              >
                Gallery
              </Text>
            </Pressable>

            <Pressable
              onPress={() => router.push("/(tabs)/create")}
              accessibilityLabel="Create new post"
              style={[
                styles.iconOrb,
                {
                  backgroundColor: colors.primary,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <BarButtonGlassLayer tone="primary" borderRadius={19} specularStrength="strong" />
              <Plus size={18} color={colors.textInverse} />
            </Pressable>
          </View>
        }
      />

      {searchOpen ? (
        <View style={styles.searchWrap}>
          <Input
            placeholder="Filter loaded reflections, authors, or Masjids..."
            value={searchText}
            onChangeText={setSearchText}
          />
        </View>
      ) : null}

      {/* Stitch Segmented Pill Tabs */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.segmentedTrack}
      >
        {FEED_TABS.map((item) => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                setTab(item.key);
                if (item.key !== "explore") {
                  setChapterSlug("");
                }
              }}
              style={[
                styles.tabChip,
                {
                  backgroundColor: active ? colors.primary : colors.glassBg,
                  borderColor: active ? colors.primary : colors.glassBorder,
                },
              ]}
            >
              <BarButtonGlassLayer
                tone={active ? "primary" : "frost"}
                borderRadius={RADII.pill}
                specularStrength={active ? "strong" : "medium"}
              />
              <Text
                style={[
                  styles.chipLabel,
                  {
                    color: active ? colors.textInverse : colors.textMuted,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Masjid Picker in Explore mode */}
      {tab === "explore" && chapters.length > 0 ? (
        <View style={styles.masjidPickerWrap}>
          <PickerField
            value={chapterSlug}
            options={chapterOptions}
            onChange={setChapterSlug}
            placeholder="Select a Masjid to view its feed"
            modalTitle="Explore Masjid Feed"
          />
        </View>
      ) : null}

      {/* Category Filter Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.catRow}
      >
        <Pressable
          onPress={() => setCategory("")}
          style={[
            styles.catChip,
            {
              backgroundColor:
                category === "" ? colors.accentSoft : colors.glassBg,
              borderColor:
                category === "" ? colors.primary : colors.glassBorder,
            },
          ]}
        >
          <BarButtonGlassLayer
            tone={category === "" ? "mint" : "clear"}
            borderRadius={RADII.pill}
            specularStrength="subtle"
          />
          <Text
            style={[
              styles.catText,
              {
                color: category === "" ? colors.primary : colors.textMuted,
                fontFamily: FONT_FAMILIES.bodyBold,
              },
            ]}
          >
            All Categories
          </Text>
        </Pressable>
        {POST_CATEGORY_OPTIONS.map((opt) => {
          const active = category === opt.value;
          return (
            <Pressable
              key={opt.value}
              onPress={() => setCategory(opt.value)}
              style={[
                styles.catChip,
                {
                  backgroundColor: active
                    ? colors.accentSoft
                    : colors.glassBg,
                  borderColor: active ? colors.primary : colors.glassBorder,
                },
              ]}
            >
              <BarButtonGlassLayer
                tone={active ? "mint" : "clear"}
                borderRadius={RADII.pill}
                specularStrength="subtle"
              />
              <Text
                style={[
                  styles.catText,
                  {
                    color: active ? colors.primary : colors.textMuted,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  const emptyComponent = feedQuery.isLoading ? (
    <FeedSkeleton count={3} />
  ) : feedQuery.isError ? (
    <ErrorState
      error={feedQuery.error}
      onRetry={() => feedQuery.refetch()}
    />
  ) : tab === "my-chapter" && !isAuthenticated ? (
    <EmptyState
      title="Sign in to view your Masjid feed"
      message="Your primary Masjid community updates appear here once signed in."
      actionLabel="Sign In"
      onAction={() => router.push("/(auth)/login")}
    />
  ) : tab === "my-chapter" && joinedIds.length === 0 ? (
    <EmptyState
      title="No Masjid membership yet"
      message="Request to join an approved local Masjid to unlock your Masjid circle feed."
      actionLabel="Browse Masjids"
      onAction={() => router.push("/masjids")}
    />
  ) : (
    <EmptyState
      title="No approved updates found"
      message="Try clearing filters or sharing a post from your local Masjid."
      actionLabel={searchText ? "Clear Search" : "Share an Update"}
      onAction={() =>
        searchText ? setSearchText("") : router.push("/(tabs)/create")
      }
    />
  );

  const renderSeparator = useCallback(
    () => <View style={styles.separator} />,
    []
  );

  return (
    <ScreenWrapper scroll={false} withTabClearance>
      <FlatList
        data={
          feedQuery.isLoading ||
          feedQuery.isError ||
          (tab === "my-chapter" && (!isAuthenticated || joinedIds.length === 0))
            ? []
            : posts
        }
        keyExtractor={(item) => item.id}
        renderItem={renderPostItem}
        ListHeaderComponent={headerComponent}
        ListEmptyComponent={emptyComponent}
        ListFooterComponent={
          feedQuery.isFetchingNextPage ? (
            <View style={styles.loadMoreWrap}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : undefined
        }
        ItemSeparatorComponent={renderSeparator}
        onEndReached={() => {
          if (
            feedQuery.hasNextPage &&
            !feedQuery.isFetchingNextPage &&
            !debouncedQuery
          ) {
            void feedQuery.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.45}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        initialNumToRender={5}
        maxToRenderPerBatch={6}
        windowSize={7}
        refreshControl={
          <RefreshControl
            refreshing={feedQuery.isRefetching && !feedQuery.isFetchingNextPage}
            onRefresh={() => {
              void feedQuery.refetch();
            }}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        contentContainerStyle={{
          paddingTop: SPACING.sm,
          paddingBottom: Math.max(insets.bottom, SPACING.md) + 96,
          flexGrow: 1,
        }}
      />
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs + 2,
  },
  iconOrb: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  galleryPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.pill,
    borderWidth: 1,
    overflow: "hidden",
  },
  galleryText: {
    fontSize: 12.5,
  },
  separator: {
    height: SPACING.md,
  },
  searchWrap: {
    marginBottom: SPACING.md,
  },
  segmentedTrack: {
    gap: SPACING.sm,
    paddingBottom: SPACING.md,
  },
  tabChip: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm + 1,
    borderRadius: RADII.pill,
    borderWidth: 1,
    overflow: "hidden",
  },
  chipLabel: {
    fontSize: 13.5,
  },
  masjidPickerWrap: {
    marginBottom: SPACING.md,
  },
  catRow: {
    gap: SPACING.sm,
    paddingBottom: SPACING.lg,
  },
  catChip: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 3,
    borderRadius: RADII.pill,
    borderWidth: 1,
    overflow: "hidden",
  },
  catText: {
    fontSize: 12,
  },
  feedStack: {
    gap: SPACING.md,
  },
  loadMoreWrap: {
    alignItems: "center",
    paddingVertical: SPACING.md,
  },
});
