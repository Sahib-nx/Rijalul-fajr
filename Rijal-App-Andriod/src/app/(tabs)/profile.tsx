import React, { useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  ChevronRight,
  ExternalLink,
  LayoutGrid,
  LogOut,
  MapPin,
  Pencil,
  Settings,
  Shield,
  Trash2,
} from "lucide-react-native";
import { AvatarInitials } from "@/components/ui/AvatarInitials";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QuickActionsSheet } from "@/components/ui/QuickActionsSheet";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  AuthRequiredCard,
  EmptyState,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useCancelJoinRequestMutation,
  useDeleteOwnPostMutation,
  useEditPendingPostMutation,
  useLeaveMasjidMutation,
  useMasjidsCount,
  useSalahEntries,
  useUserMemberships,
  useUserOwnPosts,
} from "@/hooks/useSupabaseQueries";
import { MEDIA_QUOTAS } from "@/lib/constants";
import {
  formatBytes,
  formatModerationStatus,
  formatRelativeTime,
  formatRoleLabel,
  getErrorMessage,
} from "@/lib/format";
import { addDaysYmd, computeFajrStreak, getTodayYmd } from "@/lib/salah";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";
import type { Post } from "@/types/database";

type ProfileTab = "posts" | "account" | "tools";

export default function ProfileScreen() {
  const { colors } = useTheme();
  const {
    user,
    profile,
    isAuthenticated,
    signOut,
    refreshProfile,
  } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<ProfileTab>("posts");
  const [quickOpen, setQuickOpen] = useState(false);

  const membershipsQuery = useUserMemberships();
  const ownPostsQuery = useUserOwnPosts();
  const masjidsCountQuery = useMasjidsCount();
  const todayYmd = getTodayYmd();
  const salahQuery = useSalahEntries(
    addDaysYmd(todayYmd, -30),
    addDaysYmd(todayYmd, 1)
  );

  const leaveMasjid = useLeaveMasjidMutation();
  const cancelJoinRequest = useCancelJoinRequestMutation();
  const editPendingPost = useEditPendingPostMutation();
  const deleteOwnPost = useDeleteOwnPostMutation();

  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);

  const fajrStreak = useMemo(
    () =>
      isAuthenticated
        ? computeFajrStreak(salahQuery.data ?? [], todayYmd)
        : 0,
    [isAuthenticated, salahQuery.data, todayYmd]
  );

  if (!isAuthenticated || !profile) {
    return (
      <ScreenWrapper withTabClearance>
        <PageHeader eyebrow="Account" title="Profile" />
        <AuthRequiredCard message="Sign in to view your Masjid membership, storage quota, and post submissions." />
      </ScreenWrapper>
    );
  }

  const isStaffRole =
    profile.status === "active" &&
    (profile.role === "chapter_coordinator" ||
      profile.role === "moderator" ||
      profile.role === "super_admin");

  const membership = membershipsQuery.data?.memberships[0] ?? null;
  const pendingRequest =
    membershipsQuery.data?.joinRequests.find((r) => r.status === "pending") ??
    null;
  const ownPosts = ownPostsQuery.data ?? [];
  const activeMasjidCount = masjidsCountQuery.data ?? 0;

  const quotaPct = Math.min(
    100,
    Math.round(
      (profile.storage_bytes_used / MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA) * 100
    )
  );

  const handleRefresh = () => {
    void refreshProfile();
    void membershipsQuery.refetch();
    void ownPostsQuery.refetch();
    void salahQuery.refetch();
  };

  const confirmLeaveMasjid = (chapterId: string, name: string) => {
    Alert.alert(
      "Leave Masjid",
      `Are you sure you want to leave ${name}? You can request another local Masjid afterward.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Leave Masjid",
          style: "destructive",
          onPress: async () => {
            try {
              await leaveMasjid.mutateAsync(chapterId);
              showToast("You have left the Masjid.", "info");
            } catch (err) {
              showToast(getErrorMessage(err), "error");
            }
          },
        },
      ]
    );
  };

  const confirmDeletePost = (post: Post) => {
    Alert.alert(
      "Delete Post",
      "Delete this post and any uploaded images permanently? Your media quota will be recalculated automatically.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeletingPostId(post.id);
            try {
              await deleteOwnPost.mutateAsync(post.id);
              showToast("Post deleted and storage reclaimed.", "success");
            } catch (err) {
              showToast(getErrorMessage(err), "error");
            } finally {
              setDeletingPostId(null);
            }
          },
        },
      ]
    );
  };

  const handleSaveEdit = async (postId: string) => {
    if (editingDraft.trim().length < 5) {
      showToast("Please write at least 5 characters.", "error");
      return;
    }
    try {
      await editPendingPost.mutateAsync({ postId, content: editingDraft });
      setEditingPostId(null);
      setEditingDraft("");
      showToast("Pending post updated.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <ScreenWrapper
      withTabClearance
      keyboardAvoiding
      onRefresh={handleRefresh}
      refreshing={
        ownPostsQuery.isRefetching ||
        membershipsQuery.isRefetching ||
        salahQuery.isRefetching
      }
    >
      <PageHeader
        title="Profile"
        rightSlot={
          <View style={styles.headerIcons}>
            <Pressable
              onPress={() => setQuickOpen(true)}
              style={[
                styles.iconBtn,
                {
                  backgroundColor: colors.glassBgElevated,
                  borderColor: colors.border,
                },
              ]}
              accessibilityLabel="Open Quick Actions"
            >
              <LayoutGrid size={18} color={colors.primary} />
            </Pressable>
            <Pressable
              onPress={() => router.push("/settings")}
              style={[
                styles.iconBtn,
                {
                  backgroundColor: colors.glassBgElevated,
                  borderColor: colors.border,
                },
              ]}
              accessibilityLabel="Open Settings"
            >
              <Settings size={18} color={colors.primary} />
            </Pressable>
          </View>
        }
      />

      {/* Stitch Centered Liquid Glass Hero Card */}
      <GlassCard variant="glass" padding="lg" style={styles.heroCard}>
        <View style={styles.centeredAvatarWrap}>
          <View
            style={[
              styles.avatarMintRing,
              { borderColor: colors.accentSoft },
            ]}
          >
            <AvatarInitials name={profile.display_name} size={78} />
          </View>
          <Pressable
            onPress={() => router.push("/settings")}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Edit profile"
            style={[
              styles.editCornerBtn,
              { backgroundColor: colors.primary },
            ]}
          >
            <Pencil size={13} color={colors.textInverse} />
          </Pressable>
        </View>

        <View style={styles.centeredMeta}>
          <Text
            style={[
              styles.heroName,
              { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
            ]}
          >
            {profile.display_name}
          </Text>
          <Text
            style={[
              styles.heroHandle,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
            ]}
          >
            {user?.email}
            {profile.district ? ` · ${profile.district} Circle` : ""}
          </Text>

          <View style={styles.badgesRow}>
            <Badge label={formatRoleLabel(profile.role)} tone="primary" />
            <Badge
              label={profile.status === "active" ? "Active" : profile.status}
              tone={profile.status === "active" ? "success" : "warning"}
            />
            {profile.is_minor_managed ? (
              <Badge label="Guardian Managed" tone="amber" />
            ) : null}
          </View>
        </View>

        {profile.bio ? (
          <Text
            style={[
              styles.bioCentered,
              { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
            ]}
          >
            {profile.bio}
          </Text>
        ) : null}

        {/* 3-Column Stats Row */}
        <View style={[styles.statsRow, { borderTopColor: colors.border }]}>
          <Pressable
            onPress={() => router.push("/salah-tracker")}
            accessibilityRole="button"
            accessibilityLabel={`Fajr Streak: ${fajrStreak} days. Open Salah Tracker.`}
            style={styles.statCol}
          >
            <Text
              style={[
                styles.statValue,
                { color: colors.heading, fontFamily: FONT_FAMILIES.monoBold },
              ]}
            >
              {fajrStreak}
            </Text>
            <Text
              style={[
                styles.statLabel,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Fajr Streak
            </Text>
          </Pressable>

          <View style={styles.statCol}>
            <Text
              style={[
                styles.statValue,
                { color: colors.heading, fontFamily: FONT_FAMILIES.monoBold },
              ]}
            >
              {ownPosts.length}
            </Text>
            <Text
              style={[
                styles.statLabel,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Reflections
            </Text>
          </View>

          <Pressable
            onPress={() => router.push("/masjids")}
            accessibilityRole="button"
            accessibilityLabel={`${activeMasjidCount} Masjids. Open Masjid Directory.`}
            style={styles.statCol}
          >
            <Text
              style={[
                styles.statValue,
                { color: colors.heading, fontFamily: FONT_FAMILIES.monoBold },
              ]}
            >
              {activeMasjidCount}
            </Text>
            <Text
              style={[
                styles.statLabel,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Masjids
            </Text>
          </Pressable>
        </View>

        <Button
          title="Edit Profile"
          onPress={() => router.push("/settings")}
          fullWidth
        />
      </GlassCard>

      {/* Role-Gated Admin & Moderation Entry */}
      {isStaffRole ? (
        <GlassCard variant="amber" padding="md" style={styles.card}>
          <View style={styles.masjidHead}>
            <Shield size={19} color={colors.tertiary} />
            <View style={styles.masjidMeta}>
              <Text
                style={[
                  styles.masjidName,
                  {
                    color: colors.onTertiaryContainer,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                Administration &amp; Moderation
              </Text>
              <Text
                style={[
                  styles.masjidLoc,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                ]}
              >
                {profile.role === "chapter_coordinator"
                  ? "Manage your assigned Masjid, members, and announcements."
                  : "Moderate posts, review Masjid requests, reports, and members."}
              </Text>
            </View>
          </View>
          <Button
            title="Open Admin Console"
            size="sm"
            onPress={() => router.push("/admin")}
          />
        </GlassCard>
      ) : null}

      {/* Stitch Pill Tabs */}
      <View style={styles.tabsRow}>
        {(
          [
            { key: "posts", label: `My Posts (${ownPosts.length})` },
            { key: "account", label: "Account & Masjid" },
            { key: "tools", label: "Tools" },
          ] as Array<{ key: ProfileTab; label: string }>
        ).map((tab) => {
          const active = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[
                styles.tabPill,
                {
                  backgroundColor: active ? colors.primary : colors.surfaceLow,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  {
                    color: active ? colors.textInverse : colors.textMuted,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {activeTab === "posts" ? (
        ownPostsQuery.isLoading ? (
          <LoadingBlock label="Loading your posts..." />
        ) : ownPostsQuery.isError ? (
          <ErrorState
            error={ownPostsQuery.error}
            onRetry={() => ownPostsQuery.refetch()}
          />
        ) : ownPosts.length === 0 ? (
          <EmptyState
            title="No posts submitted yet"
            message="Share a Masjid update from the Create tab to see its review status here."
            actionLabel="Create Post"
            onAction={() => router.push("/(tabs)/create")}
          />
        ) : (
          <View style={styles.postsStack}>
            {ownPosts.map((post) => {
              const statusMeta = formatModerationStatus(post.status);
              const isEditing = editingPostId === post.id;

              return (
                <GlassCard key={post.id} variant="surface" padding="md">
                  <View style={styles.postTop}>
                    <Badge label={statusMeta.label} tone={statusMeta.tone} />
                    <Text
                      style={[
                        styles.postDate,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                    >
                      {formatRelativeTime(post.created_at)}
                    </Text>
                  </View>

                  {post.chapter ? (
                    <Text
                      style={[
                        styles.postChapter,
                        {
                          color: colors.secondary,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {post.chapter.name}
                    </Text>
                  ) : null}

                  {isEditing ? (
                    <View style={styles.editBlock}>
                      <Input
                        value={editingDraft}
                        onChangeText={setEditingDraft}
                        multiline
                      />
                      <View style={styles.editBtns}>
                        <Button
                          title="Cancel"
                          variant="ghost"
                          size="sm"
                          onPress={() => setEditingPostId(null)}
                        />
                        <Button
                          title="Save Changes"
                          size="sm"
                          loading={editPendingPost.isPending}
                          onPress={() => void handleSaveEdit(post.id)}
                        />
                      </View>
                    </View>
                  ) : (
                    <Text
                      style={[
                        styles.postBody,
                        {
                          color: colors.textPrimary,
                          fontFamily: FONT_FAMILIES.body,
                        },
                      ]}
                    >
                      {post.content}
                    </Text>
                  )}

                  {post.moderation_reason ? (
                    <Text
                      style={[
                        styles.modNote,
                        {
                          color: colors.warning,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      Moderator note: {post.moderation_reason}
                    </Text>
                  ) : null}

                  <View
                    style={[styles.postActions, { borderTopColor: colors.border }]}
                  >
                    {post.status === "approved" ? (
                      <Pressable
                        onPress={() => router.push(`/post/${post.id}`)}
                        hitSlop={6}
                        accessibilityRole="button"
                        style={styles.inlineAction}
                      >
                        <ExternalLink size={14} color={colors.primary} />
                        <Text
                          style={[
                            styles.inlineActionText,
                            {
                              color: colors.primary,
                              fontFamily: FONT_FAMILIES.bodyBold,
                            },
                          ]}
                        >
                          View Thread
                        </Text>
                      </Pressable>
                    ) : null}

                    {post.status === "pending" ? (
                      <Pressable
                        onPress={() => {
                          setEditingPostId(post.id);
                          setEditingDraft(post.content);
                        }}
                        hitSlop={6}
                        accessibilityRole="button"
                        style={styles.inlineAction}
                      >
                        <Pencil size={14} color={colors.primary} />
                        <Text
                          style={[
                            styles.inlineActionText,
                            {
                              color: colors.primary,
                              fontFamily: FONT_FAMILIES.bodyBold,
                            },
                          ]}
                        >
                          Edit Pending
                        </Text>
                      </Pressable>
                    ) : null}

                    <Pressable
                      onPress={() => confirmDeletePost(post)}
                      disabled={deletingPostId === post.id}
                      hitSlop={6}
                      accessibilityRole="button"
                      style={[
                        styles.inlineAction,
                        deletingPostId === post.id && { opacity: 0.5 },
                      ]}
                    >
                      <Trash2 size={14} color={colors.danger} />
                      <Text
                        style={[
                          styles.inlineActionText,
                          {
                            color: colors.danger,
                            fontFamily: FONT_FAMILIES.bodyBold,
                          },
                        ]}
                      >
                        {deletingPostId === post.id ? "Deleting..." : "Delete"}
                      </Text>
                    </Pressable>
                  </View>
                </GlassCard>
              );
            })}
          </View>
        )
      ) : activeTab === "account" ? (
        <View style={styles.postsStack}>
          {/* Media Quota Bar */}
          <GlassCard variant="surface" padding="md" style={styles.card}>
            <View style={styles.quotaHeader}>
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
              >
                Media Storage Quota
              </Text>
              <Text
                style={[
                  styles.quotaVal,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.mono },
                ]}
              >
                {formatBytes(profile.storage_bytes_used)} /{" "}
                {formatBytes(MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA)}
              </Text>
            </View>
            <View
              style={[
                styles.progressTrack,
                { backgroundColor: colors.surfaceLow },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  { width: `${quotaPct}%`, backgroundColor: colors.primary },
                ]}
              />
            </View>
          </GlassCard>

          {/* Local Masjid Membership */}
          <GlassCard variant="surface" padding="md" style={styles.card}>
            <Text
              style={[
                styles.sectionTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Local Masjid Membership
            </Text>

            {membership?.chapter ? (
              <View style={styles.masjidBox}>
                <Pressable
                  onPress={() =>
                    router.push(`/masjids/${membership.chapter!.slug}`)
                  }
                  style={styles.masjidHead}
                >
                  <MapPin size={18} color={colors.primary} />
                  <View style={styles.masjidMeta}>
                    <Text
                      style={[
                        styles.masjidName,
                        {
                          color: colors.textPrimary,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {membership.chapter.name}
                    </Text>
                    <Text
                      style={[
                        styles.masjidLoc,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                    >
                      {membership.chapter.area}, {membership.chapter.district}
                    </Text>
                  </View>
                  <ChevronRight size={16} color={colors.textMuted} />
                </Pressable>
                <Button
                  title="Leave Masjid"
                  variant="danger"
                  size="sm"
                  loading={leaveMasjid.isPending}
                  onPress={() =>
                    confirmLeaveMasjid(
                      membership.chapter_id,
                      membership.chapter!.name
                    )
                  }
                />
              </View>
            ) : pendingRequest ? (
              <View style={styles.masjidBox}>
                <Badge label="Join Request Pending" tone="amber" />
                <Text
                  style={[
                    styles.masjidLoc,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Submitted for {pendingRequest.area}, {pendingRequest.district}
                  . One-Masjid rule prevents duplicate requests while under
                  review.
                </Text>
                <Button
                  title="Cancel Pending Request"
                  variant="outline"
                  size="sm"
                  loading={cancelJoinRequest.isPending}
                  onPress={() => {
                    Alert.alert(
                      "Cancel Join Request",
                      `Cancel your pending request for ${pendingRequest.area}, ${pendingRequest.district}?`,
                      [
                        { text: "Keep Request", style: "cancel" },
                        {
                          text: "Cancel Request",
                          style: "destructive",
                          onPress: async () => {
                            try {
                              await cancelJoinRequest.mutateAsync(pendingRequest.id);
                              showToast("Pending join request cancelled.", "info");
                            } catch (err) {
                              showToast(getErrorMessage(err), "error");
                            }
                          },
                        },
                      ]
                    );
                  }}
                />
              </View>
            ) : (
              <View style={styles.masjidBox}>
                <Text
                  style={[
                    styles.masjidLoc,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  You have not joined an approved Masjid yet. Members may join
                  one local Masjid.
                </Text>
                <Button
                  title="Find & Request Masjid"
                  variant="secondary"
                  size="sm"
                  onPress={() => router.push("/join")}
                />
              </View>
            )}
          </GlassCard>
        </View>
      ) : (
        <GlassCard variant="surface" padding="md" style={styles.card}>
          <View style={styles.toolsList}>
            {[
              { label: "Daily Salah Tracker", path: "/salah-tracker" },
              { label: "Masjid Directory", path: "/masjids" },
              { label: "Register a New Masjid", path: "/masjids/register" },
              { label: "Curated Guides & PDFs", path: "/resources" },
              { label: "Contact Coordinators", path: "/contact" },
              { label: "About Rijāl al-Fajr", path: "/about" },
              { label: "App Settings & Preferences", path: "/settings" },
            ].map((item) => (
              <Pressable
                key={item.path}
                onPress={() => router.push(item.path as never)}
                style={[styles.toolRow, { borderBottomColor: colors.border }]}
              >
                <Text
                  style={[
                    styles.toolLabel,
                    {
                      color: colors.textPrimary,
                      fontFamily: FONT_FAMILIES.bodyBold,
                    },
                  ]}
                >
                  {item.label}
                </Text>
                <ChevronRight size={16} color={colors.textMuted} />
              </Pressable>
            ))}
          </View>
        </GlassCard>
      )}

      <View style={styles.signOutWrap}>
        <Button
          title="Sign Out"
          variant="outline"
          leftIcon={<LogOut size={17} color={colors.textPrimary} />}
          onPress={async () => {
            await signOut();
            showToast("Signed out safely.", "info");
          }}
          fullWidth
        />
      </View>

      <QuickActionsSheet
        visible={quickOpen}
        onClose={() => setQuickOpen(false)}
      />
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  headerIcons: {
    flexDirection: "row",
    gap: SPACING.xs + 2,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCard: {
    marginBottom: SPACING.md,
    gap: SPACING.md,
    alignItems: "center",
  },
  centeredAvatarWrap: {
    position: "relative",
  },
  avatarMintRing: {
    borderWidth: 4,
    borderRadius: 46,
    padding: 2,
  },
  editCornerBtn: {
    position: "absolute",
    bottom: 0,
    right: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    elevation: 2,
  },
  centeredMeta: {
    alignItems: "center",
    gap: 4,
  },
  heroName: {
    fontSize: 24,
    lineHeight: 28,
    textAlign: "center",
  },
  heroHandle: {
    fontSize: 13,
    textAlign: "center",
  },
  badgesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: SPACING.xs + 2,
    marginTop: 4,
  },
  bioCentered: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: "center",
  },
  statsRow: {
    width: "100%",
    flexDirection: "row",
    borderTopWidth: 1,
    paddingTop: SPACING.md,
  },
  statCol: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  statValue: {
    fontSize: 18,
  },
  statLabel: {
    fontSize: 11,
  },
  card: {
    marginBottom: SPACING.md,
    gap: SPACING.md,
  },
  tabsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  tabPill: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  tabText: {
    fontSize: 13,
  },
  quotaHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  quotaVal: {
    fontSize: 12,
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 4,
  },
  sectionTitle: {
    fontSize: 16,
  },
  masjidBox: {
    gap: SPACING.sm + 2,
  },
  masjidHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
  },
  masjidMeta: {
    flex: 1,
    gap: 2,
  },
  masjidName: {
    fontSize: 15,
  },
  masjidLoc: {
    fontSize: 13,
    lineHeight: 19,
  },
  postsStack: {
    gap: SPACING.md,
  },
  postTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: SPACING.xs + 2,
  },
  postDate: {
    fontSize: 12,
  },
  postChapter: {
    fontSize: 12.5,
    marginBottom: SPACING.xs,
  },
  postBody: {
    fontSize: 14.5,
    lineHeight: 21,
  },
  modNote: {
    fontSize: 12.5,
    marginTop: SPACING.sm,
  },
  editBlock: {
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  editBtns: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: SPACING.sm,
  },
  postActions: {
    flexDirection: "row",
    gap: SPACING.lg,
    marginTop: SPACING.md,
    paddingTop: SPACING.sm + 2,
    borderTopWidth: 1,
  },
  inlineAction: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  inlineActionText: {
    fontSize: 13,
  },
  toolsList: {
    gap: 2,
  },
  toolRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  toolLabel: {
    fontSize: 14,
  },
  signOutWrap: {
    marginTop: SPACING.lg,
  },
});
