import React, { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileDown,
  FileText,
  Search,
} from "lucide-react-native";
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
import { useResources } from "@/hooks/useSupabaseQueries";
import { RESOURCE_TYPE_LABELS } from "@/lib/constants";
import { getErrorMessage } from "@/lib/format";
import { openPdfDocument } from "@/lib/pdf-opener";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";
import type { ResourceItem } from "@/types/database";

const RESOURCE_FILTERS = [
  { value: "all", label: "All" },
  ...Object.entries(RESOURCE_TYPE_LABELS).map(([value, label]) => ({
    value,
    label,
  })),
];

export default function ResourcesScreen() {
  const { colors } = useTheme();
  const { showToast } = useToast();

  const [resourceType, setResourceType] = useState("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 280);
    return () => clearTimeout(id);
  }, [query]);

  const resourcesQuery = useResources(resourceType, debouncedQuery);
  const items = resourcesQuery.data ?? [];

  const handleDownloadPdf = async (item: ResourceItem) => {
    if (!item.document_url) return;
    setDownloadingId(item.id);
    try {
      await openPdfDocument({
        slug: item.slug,
        title: item.title,
        url: item.document_url,
      });
    } catch (err) {
      showToast(getErrorMessage(err, "Unable to download PDF."), "error");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleOpenExternal = async (url: string) => {
    try {
      const canOpen = await Linking.canOpenURL(url);
      if (!canOpen) {
        showToast("Cannot open external link on this device.", "error");
        return;
      }
      await Linking.openURL(url);
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <ScreenWrapper
      onRefresh={() => resourcesQuery.refetch()}
      refreshing={resourcesQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Library"
        title="Curated Resources"
        subtitle="Fajr preparation, adhkar PDFs & parent guidance"
      />

      {/* Stitch Pill Search */}
      <GlassCard variant="glass" padding="sm" style={styles.searchCard}>
        <View style={styles.searchRow}>
          <Search size={17} color={colors.textMuted} />
          <View style={styles.searchInputWrap}>
            <Input
              placeholder="Search adhkar, guides, PDFs..."
              value={query}
              onChangeText={setQuery}
              style={styles.searchInputInner}
            />
          </View>
        </View>
      </GlassCard>

      {/* Category Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {RESOURCE_FILTERS.map((f) => {
          const active = resourceType === f.value;
          return (
            <Pressable
              key={f.value}
              onPress={() => setResourceType(f.value)}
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
                {f.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {resourcesQuery.isLoading ? (
        <CardListSkeleton count={4} />
      ) : resourcesQuery.isError ? (
        <ErrorState
          error={resourcesQuery.error}
          onRetry={() => resourcesQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No matching resources"
          message="Try another search keyword or category filter."
          actionLabel={
            resourceType !== "all" || query ? "Reset Filters" : undefined
          }
          onAction={() => {
            setResourceType("all");
            setQuery("");
          }}
          icon={<BookOpen size={24} color={colors.primary} />}
        />
      ) : (
        <View style={styles.list}>
          {items.map((item, idx) => {
            const expanded = expandedId === item.id;
            const typeLabel =
              RESOURCE_TYPE_LABELS[item.resource_type] ?? item.resource_type;
            const isPdf = Boolean(item.document_url);
            const useAmberTile = idx % 2 === 1;

            return (
              <GlassCard
                key={item.id}
                variant={useAmberTile ? "glass" : "elevated"}
                padding="md"
                style={styles.card}
              >
                <View style={styles.cardRow}>
                  {/* Stitch Document Type Tile */}
                  <View
                    style={[
                      styles.docBox,
                      {
                        backgroundColor: useAmberTile
                          ? colors.tertiarySoft
                          : colors.primary,
                        borderColor: useAmberTile
                          ? "rgba(196, 154, 69, 0.35)"
                          : colors.primary,
                      },
                    ]}
                  >
                    {isPdf ? (
                      <FileDown
                        size={20}
                        color={
                          useAmberTile ? colors.tertiary : colors.textInverse
                        }
                      />
                    ) : (
                      <FileText
                        size={20}
                        color={
                          useAmberTile ? colors.tertiary : colors.textInverse
                        }
                      />
                    )}
                    <Text
                      style={[
                        styles.docTag,
                        {
                          color: useAmberTile
                            ? colors.tertiary
                            : colors.textInverse,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {isPdf ? "PDF" : "GUIDE"}
                    </Text>
                  </View>

                  <View style={styles.cardMain}>
                    <Text
                      style={[
                        styles.typeMeta,
                        {
                          color: useAmberTile
                            ? colors.tertiary
                            : colors.secondary,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {typeLabel}
                      {item.source_attribution
                        ? ` · ${item.source_attribution}`
                        : ""}
                    </Text>

                    <Text
                      style={[
                        styles.title,
                        {
                          color: colors.heading,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {item.title}
                    </Text>

                    <Text
                      style={[
                        styles.summary,
                        {
                          color: colors.textMuted,
                          fontFamily: FONT_FAMILIES.body,
                        },
                      ]}
                    >
                      {item.summary}
                    </Text>

                    <View style={styles.actionsRow}>
                      {item.document_url ? (
                        <Button
                          title="Open PDF"
                          size="sm"
                          variant={useAmberTile ? "primary" : "secondary"}
                          leftIcon={
                            <FileDown
                              size={14}
                              color={
                                useAmberTile
                                  ? colors.textInverse
                                  : colors.primary
                              }
                            />
                          }
                          loading={downloadingId === item.id}
                          onPress={() => void handleDownloadPdf(item)}
                        />
                      ) : null}

                      {item.content ? (
                        <Pressable
                          onPress={() =>
                            setExpandedId(expanded ? null : item.id)
                          }
                          style={[
                            styles.inlineBtn,
                            {
                              backgroundColor: colors.accentSoft,
                              borderColor: colors.borderStrong,
                            },
                          ]}
                        >
                          {expanded ? (
                            <ChevronUp size={14} color={colors.primary} />
                          ) : (
                            <ChevronDown size={14} color={colors.primary} />
                          )}
                          <Text
                            style={[
                              styles.expandText,
                              {
                                color: colors.primary,
                                fontFamily: FONT_FAMILIES.bodyBold,
                              },
                            ]}
                          >
                            {expanded ? "Collapse" : "Read Guide"}
                          </Text>
                        </Pressable>
                      ) : null}

                      {item.external_url ? (
                        <Button
                          title="Visit Link"
                          size="sm"
                          variant="outline"
                          leftIcon={
                            <ExternalLink size={14} color={colors.textPrimary} />
                          }
                          onPress={() =>
                            void handleOpenExternal(item.external_url!)
                          }
                        />
                      ) : null}
                    </View>
                  </View>
                </View>

                {expanded && item.content ? (
                  <View
                    style={[
                      styles.articleBox,
                      { borderTopColor: colors.border },
                    ]}
                  >
                    <Text
                      style={[
                        styles.articleBody,
                        {
                          color: colors.textPrimary,
                          fontFamily: FONT_FAMILIES.body,
                        },
                      ]}
                    >
                      {item.content}
                    </Text>
                  </View>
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
  searchCard: {
    marginBottom: SPACING.md,
    borderRadius: RADII.pill,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.xs,
  },
  searchInputWrap: {
    flex: 1,
  },
  searchInputInner: {
    borderWidth: 0,
    backgroundColor: "transparent",
    minHeight: 36,
    paddingHorizontal: 0,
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
    gap: SPACING.md,
  },
  cardRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.md,
  },
  docBox: {
    width: 48,
    height: 58,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  docTag: {
    fontSize: 10.5,
  },
  cardMain: {
    flex: 1,
    gap: 4,
  },
  typeMeta: {
    fontSize: 11.5,
  },
  title: {
    fontSize: 16,
    lineHeight: 22,
  },
  summary: {
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  inlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 3,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  expandText: {
    fontSize: 12.5,
  },
  articleBox: {
    borderTopWidth: 1,
    paddingTop: SPACING.md,
  },
  articleBody: {
    fontSize: 14.5,
    lineHeight: 22,
  },
});
