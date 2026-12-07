import React, { memo, useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  type LightboxImageItem,
  LightboxModal,
} from "@/components/community/LightboxModal";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  EmptyState,
  ErrorState,
  GallerySkeleton,
} from "@/components/ui/StateViews";
import { useGallery } from "@/hooks/useSupabaseQueries";
import { POST_CATEGORY_OPTIONS } from "@/lib/constants";
import { useTheme } from "@/providers/ThemeProvider";
import { RADII, SPACING } from "@/theme/tokens";
import type { GalleryPhotoItem } from "@/types/database";

const CATEGORY_FILTER_OPTIONS = [
  { value: "", label: "All Categories" },
  ...POST_CATEGORY_OPTIONS.map((c) => ({ value: c.value, label: c.label })),
];

const DATE_RANGE_OPTIONS = [
  { value: "all", label: "All Time" },
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
];

const GalleryTile = memo(function GalleryTile({
  photo,
  index,
  onPress,
  onLongPress,
  surfaceMuted,
  border,
}: {
  photo: GalleryPhotoItem;
  index: number;
  onPress: (index: number) => void;
  onLongPress: (postId: string) => void;
  surfaceMuted: string;
  border: string;
}) {
  return (
    <Pressable
      onPress={() => onPress(index)}
      onLongPress={() => onLongPress(photo.postId)}
      accessibilityRole="button"
      accessibilityLabel={`View photo from ${photo.chapter?.name ?? "Community"}. Long press to open post.`}
      style={[
        styles.tile,
        {
          backgroundColor: surfaceMuted,
          borderColor: border,
        },
      ]}
    >
      <Image
        source={{ uri: photo.thumbnailUrl }}
        recyclingKey={photo.id}
        cachePolicy="memory-disk"
        style={styles.img}
        contentFit="cover"
        transition={140}
      />
      {photo.chapter ? (
        <View style={styles.overlayLabel}>
          <Text style={styles.overlayText} numberOfLines={1}>
            {photo.chapter.name}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
});

export default function GalleryScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [chapterSlug, setChapterSlug] = useState("");
  const [category, setCategory] = useState("");
  const [dateRange, setDateRange] = useState("all");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const galleryQuery = useGallery({
    chapterSlug: chapterSlug || undefined,
    category: category || undefined,
    dateRange: dateRange !== "all" ? dateRange : undefined,
  });

  const firstPageChapters = galleryQuery.data?.pages[0]?.chapters;
  const chapters = useMemo(
    () => firstPageChapters ?? [],
    [firstPageChapters]
  );
  const totalCount = galleryQuery.data?.pages[0]?.totalCount ?? 0;

  const photos = useMemo(
    () => (galleryQuery.data?.pages ?? []).flatMap((p) => p.photos),
    [galleryQuery.data]
  );

  const chapterOptions = useMemo(
    () => [
      { value: "", label: "All Masjids" },
      ...chapters.map((c) => ({
        value: c.slug,
        label: c.name,
        subtitle: `${c.area}, ${c.district}`,
      })),
    ],
    [chapters]
  );

  const lightboxItems: LightboxImageItem[] = useMemo(
    () =>
      photos.map((p) => ({
        uri: p.fullUrl,
        caption: `${p.chapter?.name ?? "Community"} · ${p.caption}`,
      })),
    [photos]
  );

  const handleOpenPost = useCallback(
    (postId: string) => router.push(`/post/${postId}`),
    [router]
  );

  const renderTile = useCallback(
    ({ item, index }: { item: GalleryPhotoItem; index: number }) => (
      <GalleryTile
        photo={item}
        index={index}
        onPress={setLightboxIndex}
        onLongPress={handleOpenPost}
        surfaceMuted={colors.surfaceMuted}
        border={colors.border}
      />
    ),
    [handleOpenPost, colors.surfaceMuted, colors.border]
  );

  const headerComponent = (
    <View>
      <PageHeader
        showBack
        eyebrow="Approved Moments"
        title="Community Gallery"
        subtitle={
          totalCount > 0
            ? `${totalCount} moderated community photos`
            : "Approved Fajr & community moments"
        }
      />

      <View style={styles.filters}>
        <PickerField
          value={chapterSlug}
          options={chapterOptions}
          onChange={setChapterSlug}
          modalTitle="Filter by Masjid"
        />
        <View style={styles.filterRow}>
          <View style={styles.half}>
            <PickerField
              value={category}
              options={CATEGORY_FILTER_OPTIONS}
              onChange={setCategory}
              modalTitle="Category"
            />
          </View>
          <View style={styles.half}>
            <PickerField
              value={dateRange}
              options={DATE_RANGE_OPTIONS}
              onChange={setDateRange}
              modalTitle="Date Range"
            />
          </View>
        </View>
      </View>
    </View>
  );

  const emptyComponent = galleryQuery.isLoading ? (
    <GallerySkeleton count={6} />
  ) : galleryQuery.isError ? (
    <ErrorState
      error={galleryQuery.error}
      onRetry={() => galleryQuery.refetch()}
    />
  ) : (
    <EmptyState
      title="No gallery photos yet"
      message="Approved community posts with photos appear here."
      actionLabel="Open Community"
      onAction={() => router.replace("/(tabs)/community")}
    />
  );

  return (
    <ScreenWrapper scroll={false}>
      <FlatList
        data={galleryQuery.isLoading || galleryQuery.isError ? [] : photos}
        keyExtractor={(item) => item.id}
        renderItem={renderTile}
        numColumns={2}
        columnWrapperStyle={styles.columnRow}
        ListHeaderComponent={headerComponent}
        ListEmptyComponent={emptyComponent}
        ListFooterComponent={
          galleryQuery.isFetchingNextPage ? (
            <View style={styles.loadMore}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : undefined
        }
        onEndReached={() => {
          if (galleryQuery.hasNextPage && !galleryQuery.isFetchingNextPage) {
            void galleryQuery.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.45}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        refreshControl={
          <RefreshControl
            refreshing={
              galleryQuery.isRefetching && !galleryQuery.isFetchingNextPage
            }
            onRefresh={() => {
              void galleryQuery.refetch();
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

      {lightboxIndex !== null ? (
        <LightboxModal
          visible={lightboxIndex !== null}
          images={lightboxItems}
          initialIndex={lightboxIndex ?? 0}
          onClose={() => setLightboxIndex(null)}
        />
      ) : null}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  filters: {
    gap: SPACING.sm + 2,
    marginBottom: SPACING.lg,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm + 2,
  },
  half: {
    flex: 1,
    minWidth: 135,
  },
  columnRow: {
    gap: SPACING.sm + 2,
    marginBottom: SPACING.sm + 2,
  },
  tile: {
    flex: 1,
    maxWidth: "49%",
    height: 175,
    borderRadius: RADII.md,
    borderWidth: 1,
    overflow: "hidden",
  },
  img: {
    width: "100%",
    height: "100%",
  },
  overlayLabel: {
    position: "absolute",
    left: 6,
    right: 6,
    bottom: 6,
    backgroundColor: "rgba(6, 11, 22, 0.74)",
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    borderRadius: RADII.sm,
  },
  overlayText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  loadMore: {
    alignItems: "center",
    paddingBottom: SPACING.md,
  },
});
