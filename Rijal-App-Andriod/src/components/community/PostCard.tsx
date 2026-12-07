import React, { memo, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  ChevronRight,
  Flag,
  Heart,
  MapPin,
  MessageCircle,
  SmilePlus,
} from "lucide-react-native";
import { CommentsModal } from "@/components/community/CommentsModal";
import {
  type LightboxImageItem,
  LightboxModal,
} from "@/components/community/LightboxModal";
import { ReportModal } from "@/components/community/ReportModal";
import { AvatarInitials } from "@/components/ui/AvatarInitials";
import { Badge } from "@/components/ui/Badge";
import { GlassCard } from "@/components/ui/GlassCard";
import { useToggleReactionMutation } from "@/hooks/useSupabaseQueries";
import {
  POST_CATEGORY_LABELS,
  REACTION_OPTIONS,
} from "@/lib/constants";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { loadLocalReactionChoices } from "@/lib/supabase-data";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";
import type { Post, ReactionType } from "@/types/database";

interface PostCardProps {
  post: Post;
  hideDetailLink?: boolean;
  variant?: "elevated" | "glass";
}

export const PostCard = memo(function PostCard({
  post,
  hideDetailLink = false,
  variant = "elevated",
}: PostCardProps) {
  const { colors } = useTheme();
  const { isActiveMember } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const toggleReaction = useToggleReactionMutation();

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [localChoice, setLocalChoice] = useState<ReactionType | null>(null);

  useEffect(() => {
    let active = true;
    loadLocalReactionChoices()
      .then((map) => {
        if (!active) return;
        setLocalChoice(map[post.id] ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [post.id, post.viewer_has_reacted]);

  const effectiveViewerReaction: ReactionType | null = post.viewer_has_reacted
    ? post.viewer_reaction ?? localChoice ?? "heart"
    : null;

  const activeReactionMeta = effectiveViewerReaction
    ? REACTION_OPTIONS.find((r) => r.type === effectiveViewerReaction) ??
      REACTION_OPTIONS[0]
    : null;

  const activeBreakdown = REACTION_OPTIONS.filter(
    (opt) => (post.reaction_counts?.[opt.type] ?? 0) > 0
  );

  const authorName = post.author?.safe_display_name ?? "Community Member";
  const categoryLabel = post.activity_category
    ? POST_CATEGORY_LABELS[post.activity_category]
    : null;

  const images = (post.images ?? [])
    .slice()
    .sort((a, b) => a.display_order - b.display_order)
    .filter((img) => Boolean(img.resolved_url || img.resolved_thumbnail_url));

  const lightboxItems: LightboxImageItem[] = images.map((img) => ({
    uri: img.resolved_url ?? img.resolved_thumbnail_url ?? "",
    caption: post.content,
  }));

  const handleToggleReaction = async (reactionType: ReactionType = "heart") => {
    if (!isActiveMember) {
      showToast("Sign in with a member account to encourage posts.", "info");
      return;
    }
    setPickerOpen(false);
    try {
      const res = await toggleReaction.mutateAsync({
        postId: post.id,
        reactionType,
        viewerReaction: effectiveViewerReaction,
        currentlyReacted: Boolean(post.viewer_has_reacted),
      });
      setLocalChoice(res.reacted ? res.reactionType : null);
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <GlassCard variant={variant} padding="md" style={styles.card}>
      <View style={styles.header}>
        <View style={styles.authorBlock}>
          <AvatarInitials name={authorName} size={40} />
          <View style={styles.authorMeta}>
            <View style={styles.nameRow}>
              <Text
                style={[
                  styles.authorName,
                  {
                    color: colors.heading,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
                numberOfLines={1}
              >
                {authorName}
              </Text>
              {post.author?.is_minor_managed ? (
                <Badge label="Youth" tone="amber" />
              ) : null}
            </View>
            <Text
              style={[
                styles.timestamp,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
              numberOfLines={1}
            >
              {post.chapter ? `${post.chapter.name} · ` : ""}
              {formatRelativeTime(post.published_at ?? post.created_at)}
            </Text>
          </View>
        </View>

        {categoryLabel ? (
          <Badge label={categoryLabel} tone="primary" />
        ) : null}
      </View>

      {post.chapter ? (
        <Pressable
          onPress={() => router.push(`/masjids/${post.chapter!.slug}`)}
          style={[
            styles.masjidChip,
            {
              backgroundColor: colors.accentSoft,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <MapPin size={12} color={colors.primary} />
          <Text
            style={[
              styles.masjidText,
              { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
            numberOfLines={1}
          >
            {post.chapter.name} · {post.chapter.district}
          </Text>
        </Pressable>
      ) : null}

      <Pressable
        disabled={hideDetailLink}
        onPress={() => router.push(`/post/${post.id}`)}
      >
        <Text
          style={[
            styles.content,
            { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
          ]}
        >
          {post.content}
        </Text>
      </Pressable>

      {images.length > 0 ? (
        <View
          style={[
            styles.mediaRow,
            images.length > 2 && styles.mediaWrap,
          ]}
        >
          {images.map((img, idx) => {
            const thumb = img.resolved_thumbnail_url ?? img.resolved_url ?? "";
            return (
              <Pressable
                key={img.id}
                onPress={() => setLightboxIndex(idx)}
                accessibilityRole="button"
                accessibilityLabel={`Open post photo ${idx + 1} of ${images.length}`}
                style={[
                  styles.mediaTile,
                  images.length === 1
                    ? styles.mediaSingle
                    : images.length === 2
                    ? styles.mediaHalf
                    : styles.mediaThird,
                  { backgroundColor: colors.surfaceLow },
                ]}
              >
                <Image
                  source={{ uri: thumb }}
                  recyclingKey={img.id}
                  cachePolicy="memory-disk"
                  style={styles.mediaImage}
                  contentFit="cover"
                  transition={140}
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {pickerOpen ? (
        <View
          style={[
            styles.reactionTray,
            {
              backgroundColor: colors.glassBgElevated,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          {REACTION_OPTIONS.map((opt) => {
            const isSelected = effectiveViewerReaction === opt.type;
            const typeCount = post.reaction_counts?.[opt.type] ?? 0;
            return (
              <Pressable
                key={opt.type}
                onPress={() => handleToggleReaction(opt.type)}
                disabled={toggleReaction.isPending}
                style={({ pressed }) => [
                  styles.reactionOptionPill,
                  {
                    backgroundColor: isSelected
                      ? colors.accentSoft
                      : colors.surfaceLow,
                    borderColor: isSelected ? colors.accent : colors.border,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
                accessibilityLabel={opt.label}
              >
                <Text style={styles.reactionEmoji}>{opt.emoji}</Text>
                <Text
                  style={[
                    styles.reactionOptionLabel,
                    {
                      color: isSelected ? colors.primary : colors.textSecondary,
                      fontFamily: FONT_FAMILIES.bodyBold,
                    },
                  ]}
                >
                  {opt.label}
                </Text>
                {typeCount > 0 ? (
                  <Text
                    style={[
                      styles.reactionOptionCount,
                      {
                        color: isSelected ? colors.accent : colors.textMuted,
                        fontFamily: FONT_FAMILIES.mono,
                      },
                    ]}
                  >
                    {typeCount}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        <View style={styles.footerLeft}>
          <Pressable
            onPress={() =>
              handleToggleReaction(effectiveViewerReaction ?? "heart")
            }
            onLongPress={() => setPickerOpen((prev) => !prev)}
            disabled={toggleReaction.isPending}
            style={[
              styles.actionPill,
              post.viewer_has_reacted
                ? {
                    backgroundColor: colors.accentSoft,
                    borderColor: colors.borderStrong,
                  }
                : null,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: Boolean(post.viewer_has_reacted) }}
            accessibilityLabel={
              post.viewer_has_reacted
                ? `Encouraged post (${post.reaction_count ?? 0})`
                : `Encourage post (${post.reaction_count ?? 0})`
            }
          >
            {activeReactionMeta ? (
              <Text style={styles.activeEmoji}>{activeReactionMeta.emoji}</Text>
            ) : (
              <Heart size={17} color={colors.textMuted} />
            )}
            <Text
              style={[
                styles.actionCount,
                {
                  color: post.viewer_has_reacted
                    ? colors.primary
                    : colors.textMuted,
                  fontFamily: FONT_FAMILIES.mono,
                },
              ]}
            >
              {post.reaction_count ?? 0}
            </Text>
            {activeBreakdown.length > 1 ? (
              <Text style={styles.miniEmojis}>
                {activeBreakdown
                  .filter((b) => b.type !== effectiveViewerReaction)
                  .slice(0, 2)
                  .map((b) => b.emoji)
                  .join("")}
              </Text>
            ) : null}
          </Pressable>

          <Pressable
            onPress={() => setPickerOpen((prev) => !prev)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Choose reaction"
            style={[
              styles.pickerTrigger,
              {
                backgroundColor: pickerOpen
                  ? colors.accentSoft
                  : colors.surfaceLow,
                borderColor: pickerOpen ? colors.accent : colors.border,
              },
            ]}
          >
            <SmilePlus
              size={15}
              color={pickerOpen ? colors.primary : colors.textMuted}
            />
          </Pressable>

          <Pressable
            onPress={() => {
              if (!hideDetailLink) setCommentsOpen(true);
            }}
            style={styles.actionPill}
            accessibilityRole="button"
            accessibilityLabel={`Open comments (${post.comment_count ?? 0})`}
          >
            <MessageCircle size={18} color={colors.textMuted} />
            <Text
              style={[
                styles.actionCount,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.mono },
              ]}
            >
              {post.comment_count ?? 0}
            </Text>
          </Pressable>

          {isActiveMember ? (
            <Pressable
              onPress={() => setReportOpen(true)}
              hitSlop={10}
              accessibilityLabel="Report post"
              style={styles.actionPill}
            >
              <Flag size={15} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        {!hideDetailLink ? (
          <Pressable
            onPress={() => router.push(`/post/${post.id}`)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Read full thread"
            style={styles.detailBtn}
          >
            <Text
              style={[
                styles.detailLink,
                { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Read Thread
            </Text>
            <ChevronRight size={14} color={colors.primary} />
          </Pressable>
        ) : null}
      </View>

      {!hideDetailLink && commentsOpen ? (
        <CommentsModal
          visible={commentsOpen}
          postId={post.id}
          onClose={() => setCommentsOpen(false)}
        />
      ) : null}

      {reportOpen ? (
        <ReportModal
          visible={reportOpen}
          targetType="post"
          targetId={post.id}
          onClose={() => setReportOpen(false)}
        />
      ) : null}

      {lightboxIndex !== null ? (
        <LightboxModal
          visible={lightboxIndex !== null}
          images={lightboxItems}
          initialIndex={lightboxIndex ?? 0}
          onClose={() => setLightboxIndex(null)}
        />
      ) : null}
    </GlassCard>
  );
});

const styles = StyleSheet.create({
  card: {
    gap: SPACING.md,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  authorBlock: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
  },
  authorMeta: {
    flex: 1,
    gap: 2,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs + 2,
  },
  authorName: {
    fontSize: 15.5,
    flexShrink: 1,
  },
  timestamp: {
    fontSize: 11.5,
  },
  masjidChip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: SPACING.xs,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  masjidText: {
    fontSize: 11.5,
  },
  content: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  mediaRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  mediaWrap: {
    flexWrap: "wrap",
  },
  mediaTile: {
    borderRadius: RADII.md,
    overflow: "hidden",
    height: 152,
  },
  mediaSingle: {
    flex: 1,
    height: undefined,
    minHeight: 180,
    aspectRatio: 16 / 10,
  },
  mediaHalf: {
    flex: 1,
  },
  mediaThird: {
    width: "48%",
    flexGrow: 1,
  },
  mediaImage: {
    width: "100%",
    height: "100%",
  },
  footer: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    rowGap: SPACING.xs,
    columnGap: SPACING.sm,
    paddingTop: SPACING.sm + 2,
    borderTopWidth: 1,
  },
  footerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
  },
  actionPill: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: "transparent",
  },
  pickerTrigger: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  reactionTray: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.xs + 2,
    padding: SPACING.sm,
    borderRadius: RADII.lg,
    borderWidth: 1,
  },
  reactionOptionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: SPACING.xs + 1,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  reactionEmoji: {
    fontSize: 15,
  },
  activeEmoji: {
    fontSize: 16,
  },
  miniEmojis: {
    fontSize: 11,
    marginLeft: 1,
  },
  reactionOptionLabel: {
    fontSize: 11.5,
  },
  reactionOptionCount: {
    fontSize: 11,
  },
  actionCount: {
    fontSize: 12.5,
  },
  detailBtn: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  detailLink: {
    fontSize: 12,
  },
});
