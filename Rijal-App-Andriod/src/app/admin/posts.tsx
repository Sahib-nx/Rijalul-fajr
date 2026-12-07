import React, { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import {
  type LightboxImageItem,
  LightboxModal,
} from "@/components/community/LightboxModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  EmptyState,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useAdminPosts,
  useModeratePostMutation,
} from "@/hooks/useSupabaseQueries";
import { POST_CATEGORY_LABELS } from "@/lib/constants";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";
import type { ModerationStatus, Post } from "@/types/database";

const STATUS_TABS: Array<{ key: ModerationStatus; label: string }> = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "removed", label: "Removed" },
];

export default function AdminPostsScreen() {
  const { colors } = useTheme();
  const { profile, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const [statusFilter, setStatusFilter] = useState<ModerationStatus>("pending");
  const [reasonByPostId, setReasonByPostId] = useState<Record<string, string>>(
    {}
  );
  const [activePostId, setActivePostId] = useState<string | null>(null);
  const [lightboxImages, setLightboxImages] = useState<LightboxImageItem[]>([]);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const postsQuery = useAdminPosts(statusFilter);
  const moderateMutation = useModeratePostMutation();

  const isMod = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );

  if (!isMod) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Post Moderation" />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Moderator or Super Admin privileges are required to moderate posts.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const posts = postsQuery.data?.posts ?? [];

  const handleModerate = async (
    post: Post,
    decision: "approved" | "rejected" | "removed"
  ) => {
    const reason = reasonByPostId[post.id]?.trim() || undefined;
    if ((decision === "rejected" || decision === "removed") && !reason) {
      showToast(
        "Please enter a brief moderation reason before rejecting or removing.",
        "error"
      );
      return;
    }

    const perform = async () => {
      setActivePostId(post.id);
      try {
        const res = await moderateMutation.mutateAsync({
          postId: post.id,
          decision,
          reason,
        });
        setReasonByPostId((prev) => {
          const next = { ...prev };
          delete next[post.id];
          return next;
        });
        showToast(
          res.warning
            ? res.warning
            : decision === "approved"
            ? "Post approved and media promoted."
            : `Post marked as ${decision}.`,
          res.warning ? "info" : "success"
        );
      } catch (err) {
        showToast(getErrorMessage(err), "error");
      } finally {
        setActivePostId(null);
      }
    };

    if (decision === "removed") {
      Alert.alert(
        "Remove Post",
        "Remove this post and clean up its media assets?",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => { void perform(); } },
        ]
      );
      return;
    }

    await perform();
  };

  return (
    <ScreenWrapper
      keyboardAvoiding
      onRefresh={() => postsQuery.refetch()}
      refreshing={postsQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title="Post Moderation"
        subtitle="Review member submissions and safeguarding checks"
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabRow}
      >
        {STATUS_TABS.map((t) => {
          const active = statusFilter === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setStatusFilter(t.key)}
              style={[
                styles.tabChip,
                {
                  backgroundColor: active ? colors.primary : colors.surface,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: active ? colors.textInverse : colors.textPrimary },
                ]}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {postsQuery.isLoading ? (
        <LoadingBlock label="Loading moderation queue..." />
      ) : postsQuery.isError ? (
        <ErrorState
          error={postsQuery.error}
          onRetry={() => postsQuery.refetch()}
        />
      ) : posts.length === 0 ? (
        <EmptyState
          title={`No ${statusFilter} posts`}
          message="There are currently no posts in this queue."
        />
      ) : (
        <View style={styles.list}>
          {posts.map((post) => {
            const images = (post.images ?? []).filter(
              (img) => img.resolved_url || img.resolved_thumbnail_url
            );

            return (
              <GlassCard
                key={post.id}
                variant="elevated"
                padding="md"
                style={styles.card}
              >
                <View style={styles.rowBetween}>
                  <Text
                    style={[styles.authorName, { color: colors.textPrimary }]}
                  >
                    {post.author?.safe_display_name ?? "Member"}
                  </Text>
                  <Text style={[styles.muted, { color: colors.textMuted }]}>
                    {formatRelativeTime(post.created_at)}
                  </Text>
                </View>

                <View style={styles.badges}>
                  {post.chapter ? (
                    <Badge label={post.chapter.name} tone="primary" />
                  ) : null}
                  {post.activity_category ? (
                    <Badge
                      label={POST_CATEGORY_LABELS[post.activity_category]}
                      tone="neutral"
                    />
                  ) : null}
                  {post.contains_minor_imagery ? (
                    <Badge
                      label={
                        post.parental_consent_attested
                          ? "Minor Photo · Consent Attested"
                          : "Minor Photo · Check Consent"
                      }
                      tone={post.parental_consent_attested ? "gold" : "danger"}
                    />
                  ) : null}
                </View>

                <Text style={[styles.body, { color: colors.textPrimary }]}>
                  {post.content}
                </Text>

                {images.length > 0 ? (
                  <View style={styles.mediaRow}>
                    {images.map((img, idx) => (
                      <Pressable
                        key={img.id}
                        onPress={() => {
                          setLightboxImages(
                            images.map((item) => ({
                              uri:
                                item.resolved_url ??
                                item.resolved_thumbnail_url ??
                                "",
                              caption: post.content,
                            }))
                          );
                          setLightboxOpen(true);
                        }}
                        style={styles.mediaTile}
                      >
                        <Image
                          source={{
                            uri:
                              img.resolved_thumbnail_url ?? img.resolved_url,
                          }}
                          style={styles.mediaImg}
                          contentFit="cover"
                        />
                        <View style={styles.photoLabel}>
                          <Text style={styles.photoLabelText}>#{idx + 1}</Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                {post.moderation_reason ? (
                  <Text style={[styles.noteText, { color: colors.warning }]}>
                    Prior note: {post.moderation_reason}
                  </Text>
                ) : null}

                <Input
                  placeholder="Moderation reason (required to reject or remove)"
                  value={reasonByPostId[post.id] ?? ""}
                  onChangeText={(txt) =>
                    setReasonByPostId((prev) => ({ ...prev, [post.id]: txt }))
                  }
                />

                <View style={styles.actionsRow}>
                  {statusFilter !== "approved" ? (
                    <Button
                      title="Approve"
                      size="sm"
                      loading={activePostId === post.id}
                      disabled={activePostId !== null}
                      onPress={() => handleModerate(post, "approved")}
                    />
                  ) : null}
                  {statusFilter === "pending" ? (
                    <Button
                      title="Reject"
                      variant="outline"
                      size="sm"
                      loading={activePostId === post.id}
                      disabled={activePostId !== null}
                      onPress={() => handleModerate(post, "rejected")}
                    />
                  ) : null}
                  {statusFilter !== "removed" ? (
                    <Button
                      title="Remove"
                      variant="danger"
                      size="sm"
                      loading={activePostId === post.id}
                      disabled={activePostId !== null}
                      onPress={() => handleModerate(post, "removed")}
                    />
                  ) : null}
                </View>
              </GlassCard>
            );
          })}
        </View>
      )}

      <LightboxModal
        visible={lightboxOpen}
        images={lightboxImages}
        onClose={() => setLightboxOpen(false)}
      />
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  tabRow: {
    gap: SPACING.sm,
    paddingBottom: SPACING.lg,
  },
  tabChip: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  tabText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  list: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.sm + 2,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: SPACING.sm,
  },
  authorName: {
    fontSize: 15,
    fontWeight: "800",
  },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.xs + 2,
  },
  body: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  mediaRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  mediaTile: {
    width: 112,
    height: 112,
    borderRadius: RADII.md,
    overflow: "hidden",
  },
  mediaImg: {
    width: "100%",
    height: "100%",
  },
  photoLabel: {
    position: "absolute",
    bottom: 6,
    left: 6,
    backgroundColor: "rgba(6, 11, 22, 0.75)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADII.sm,
  },
  photoLabelText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  noteText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  muted: {
    fontSize: 13,
  },
});
