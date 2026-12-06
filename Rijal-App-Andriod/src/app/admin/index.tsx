import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import {
  BadgeCheck,
  BookOpen,
  CalendarPlus,
  ChevronRight,
  FileUp,
  Gavel,
  History,
  Landmark,
  Mail,
  MessageSquareWarning,
  ShieldAlert,
  Users,
} from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  AuthRequiredCard,
  ErrorState,
  LoadingBlock,
} from "@/components/ui/StateViews";
import {
  useAdminOverview,
  useAdminResources,
  useUpsertResourceMutation,
} from "@/hooks/useSupabaseQueries";
import { uploadResourcePdfMobileApi } from "@/lib/api-client";
import {
  formatBytes,
  formatRelativeTime,
  formatRoleLabel,
  getErrorMessage,
} from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

export default function AdminOverviewScreen() {
  const { colors } = useTheme();
  const { isAuthenticated, profile, isActiveMember } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const overviewQuery = useAdminOverview();
  const resourcesQuery = useAdminResources();
  const upsertResource = useUpsertResourceMutation();
  const [uploadingAzkar, setUploadingAzkar] = useState<
    "morning" | "evening" | null
  >(null);

  const isStaff = Boolean(
    isActiveMember &&
      profile &&
      (profile.role === "chapter_coordinator" ||
        profile.role === "moderator" ||
        profile.role === "super_admin")
  );
  const isModOrAdmin = Boolean(
    isStaff &&
      profile &&
      (profile.role === "moderator" || profile.role === "super_admin")
  );

  const azkarSlots = useMemo(() => {
    const items = resourcesQuery.data?.resources ?? [];
    const morning =
      items.find((r) => r.slug === "morning-azkar-pdf") ??
      items.find(
        (r) =>
          Boolean(r.document_url) &&
          r.title.toLowerCase().includes("morning") &&
          (r.title.toLowerCase().includes("azkar") ||
            r.title.toLowerCase().includes("adhkar"))
      ) ??
      null;
    const evening =
      items.find((r) => r.slug === "evening-azkar-pdf") ??
      items.find(
        (r) =>
          Boolean(r.document_url) &&
          r.title.toLowerCase().includes("evening") &&
          (r.title.toLowerCase().includes("azkar") ||
            r.title.toLowerCase().includes("adhkar"))
      ) ??
      null;
    return { morning, evening };
  }, [resourcesQuery.data]);

  const handleUploadAzkarPdf = async (period: "morning" | "evening") => {
    const existing =
      period === "morning" ? azkarSlots.morning : azkarSlots.evening;
    const slug =
      existing?.slug ??
      (period === "morning" ? "morning-azkar-pdf" : "evening-azkar-pdf");
    const title =
      existing?.title ??
      (period === "morning" ? "Morning Azkar PDF" : "Evening Azkar PDF");
    const summary =
      existing?.summary ??
      (period === "morning"
        ? "Curated morning adhkar PDF displayed between Fajr and Asr."
        : "Curated evening adhkar PDF displayed between Asr and Fajr.");

    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: "application/pdf",
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets?.[0]) return;

      setUploadingAzkar(period);
      const uploaded = await uploadResourcePdfMobileApi({
        uri: picked.assets[0].uri,
      });
      await upsertResource.mutateAsync({
        ...(existing ? { id: existing.id } : {}),
        title,
        slug,
        resourceType: "document",
        summary,
        content: existing?.content ?? undefined,
        externalUrl: existing?.external_url ?? undefined,
        documentUrl: uploaded.publicUrl,
        sourceAttribution: existing?.source_attribution ?? "Rijāl al-Fajr Kashmir",
        isPublished: true,
      });
      showToast(`${title} uploaded and published.`, "success");
    } catch (err) {
      showToast(getErrorMessage(err, "Unable to upload Azkar PDF."), "error");
    } finally {
      setUploadingAzkar(null);
    }
  };

  if (!isAuthenticated || !profile) {
    return (
      <ScreenWrapper>
        <PageHeader showBack eyebrow="Stewardship" title="Admin Console" />
        <AuthRequiredCard message="Sign in with a Coordinator, Moderator, or Super Admin account." />
      </ScreenWrapper>
    );
  }

  if (!isStaff) {
    return (
      <ScreenWrapper>
        <PageHeader showBack eyebrow="Stewardship" title="Admin Console" />
        <GlassCard variant="glass">
          <View style={styles.deniedBox}>
            <ShieldAlert size={28} color={colors.danger} />
            <Text
              style={[
                styles.deniedTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.headline },
              ]}
            >
              Access Restricted
            </Text>
            <Text
              style={[
                styles.muted,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Administrative tools are available only to active Masjid
              Coordinators, Moderators, and Super Admins.
            </Text>
          </View>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const metrics = overviewQuery.data?.metrics;
  const recentLogs = overviewQuery.data?.recentLogs ?? [];
  const coord = overviewQuery.data?.coordinatorSummary;
  const totalPendingActions = metrics
    ? metrics.pendingPosts + metrics.pendingMasjids + metrics.pendingJoinRequests
    : 0;

  return (
    <ScreenWrapper
      onRefresh={() => {
        void overviewQuery.refetch();
        if (isModOrAdmin) void resourcesQuery.refetch();
      }}
      refreshing={overviewQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Stewardship"
        eyebrowTone="amber"
        title="Admin Console"
        rightSlot={
          <View
            style={[
              styles.rolePill,
              { backgroundColor: colors.primary },
            ]}
          >
            <BadgeCheck size={14} color={colors.textInverse} />
            <Text
              style={[
                styles.rolePillText,
                {
                  color: colors.textInverse,
                  fontFamily: FONT_FAMILIES.bodyBold,
                },
              ]}
            >
              {formatRoleLabel(profile.role)}
            </Text>
          </View>
        }
      />

      {overviewQuery.isLoading ? (
        <LoadingBlock label="Loading admin console..." />
      ) : overviewQuery.isError ? (
        <ErrorState
          message={getErrorMessage(overviewQuery.error)}
          onRetry={() => overviewQuery.refetch()}
        />
      ) : (
        <View style={styles.stack}>
          {isModOrAdmin && metrics ? (
            <>
              {/* 3-Column Stitch Statistics Bento Row */}
              <View style={styles.kpiRow3}>
                <Pressable
                  onPress={() => router.push("/admin/members")}
                  style={styles.kpiThird}
                >
                  <GlassCard variant="glass" padding="sm" style={styles.kpiCard}>
                    <Text
                      style={[
                        styles.kpiLabel,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
                      ]}
                    >
                      Members
                    </Text>
                    <Text
                      style={[
                        styles.kpiVal,
                        { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
                      ]}
                    >
                      {metrics.totalMembers}
                    </Text>
                    <Text
                      style={[
                        styles.kpiSub,
                        { color: colors.secondary, fontFamily: FONT_FAMILIES.bodyBold },
                      ]}
                      numberOfLines={1}
                    >
                      {metrics.totalMasjidMemberships} joined
                    </Text>
                  </GlassCard>
                </Pressable>

                <Pressable
                  onPress={() => router.push("/admin/masjids")}
                  style={styles.kpiThird}
                >
                  <GlassCard variant="glass" padding="sm" style={styles.kpiCard}>
                    <Text
                      style={[
                        styles.kpiLabel,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
                      ]}
                    >
                      Masjids
                    </Text>
                    <Text
                      style={[
                        styles.kpiVal,
                        { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
                      ]}
                    >
                      {metrics.activeChapters}
                    </Text>
                    <Text
                      style={[
                        styles.kpiSub,
                        { color: colors.secondary, fontFamily: FONT_FAMILIES.bodyBold },
                      ]}
                      numberOfLines={1}
                    >
                      {metrics.upcomingEvents} events
                    </Text>
                  </GlassCard>
                </Pressable>

                <Pressable
                  onPress={() => router.push("/admin/posts")}
                  style={styles.kpiThird}
                >
                  <GlassCard variant="amber" padding="sm" style={styles.kpiCard}>
                    <Text
                      style={[
                        styles.kpiLabel,
                        {
                          color: colors.onTertiaryContainer,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      Pending
                    </Text>
                    <Text
                      style={[
                        styles.kpiVal,
                        { color: colors.tertiary, fontFamily: FONT_FAMILIES.monoBold },
                      ]}
                    >
                      {totalPendingActions}
                    </Text>
                    <Text
                      style={[
                        styles.kpiSub,
                        {
                          color: colors.onTertiaryContainer,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {totalPendingActions > 0 ? "Action req" : "Clear"}
                    </Text>
                  </GlassCard>
                </Pressable>
              </View>

              {/* Priority Review Section */}
              <View style={styles.rowBetween}>
                <Text
                  style={[
                    styles.sectionTitle,
                    { color: colors.primary, fontFamily: FONT_FAMILIES.headline },
                  ]}
                >
                  Priority Review
                </Text>
                <Text
                  style={[
                    styles.muted,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
                  ]}
                >
                  Live queues
                </Text>
              </View>

              <GlassCard variant="glass" padding="md" style={styles.priorityCard}>
                <View style={styles.rowBetween}>
                  <View style={styles.flexOne}>
                    <Text
                      style={[
                        styles.cardTitle,
                        { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                      ]}
                    >
                      Masjid &amp; Join Approvals
                    </Text>
                    <Text
                      style={[
                        styles.muted,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                    >
                      {metrics.pendingMasjids} new Masjid registration(s) ·{" "}
                      {metrics.pendingJoinRequests} member join request(s)
                    </Text>
                  </View>
                  <Badge
                    label={`${
                      metrics.pendingMasjids + metrics.pendingJoinRequests
                    } pending`}
                    tone={
                      metrics.pendingMasjids + metrics.pendingJoinRequests > 0
                        ? "amber"
                        : "neutral"
                    }
                  />
                </View>

                <View style={styles.priorityBtns}>
                  <Button
                    title="Review Masjids & Joins"
                    size="sm"
                    onPress={() => router.push("/admin/masjids")}
                    style={styles.flexOne}
                  />
                  <Button
                    title={`Posts (${metrics.pendingPosts})`}
                    size="sm"
                    variant="outline"
                    onPress={() => router.push("/admin/posts")}
                  />
                </View>
              </GlassCard>

              {/* Reports & Safeguarding Alert Card */}
              <Pressable onPress={() => router.push("/admin/reports")}>
                <View
                  style={[
                    styles.alertBox,
                    {
                      backgroundColor: colors.dangerSoft,
                      borderColor: "rgba(186, 26, 26, 0.28)",
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.alertIcon,
                      { backgroundColor: colors.danger },
                    ]}
                  >
                    <ShieldAlert size={19} color="#FFFFFF" />
                  </View>
                  <View style={styles.flexOne}>
                    <View style={styles.rowBetween}>
                      <Text
                        style={[
                          styles.cardTitle,
                          {
                            color: colors.onDangerContainer,
                            fontFamily: FONT_FAMILIES.bodyBold,
                          },
                        ]}
                      >
                        Safeguarding &amp; Reports
                      </Text>
                      <Text
                        style={[
                          styles.alertCount,
                          {
                            color: colors.onDangerContainer,
                            fontFamily: FONT_FAMILIES.monoBold,
                          },
                        ]}
                      >
                        {metrics.openReports} open
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.muted,
                        {
                          color: colors.onDangerContainer,
                          fontFamily: FONT_FAMILIES.body,
                        },
                      ]}
                    >
                      Inspect flagged posts, comment reports, and safeguarding
                      escalations.
                    </Text>
                  </View>
                  <ChevronRight size={17} color={colors.onDangerContainer} />
                </View>
              </Pressable>
            </>
          ) : coord ? (
            <GlassCard variant="glass" padding="md" style={styles.storageCard}>
              <Text
                style={[
                  styles.cardTitle,
                  { color: colors.primary, fontFamily: FONT_FAMILIES.headline },
                ]}
              >
                Assigned Masjid Overview
              </Text>
              <Text
                style={[
                  styles.muted,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                ]}
              >
                Assigned Masjids: {coord.masjidCount} · Members:{" "}
                {coord.memberCount} · Announcements: {coord.announcementCount}
              </Text>
            </GlassCard>
          ) : null}

          {/* Operations & Governance 2x2 Bento Grid */}
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.primary, fontFamily: FONT_FAMILIES.headline },
            ]}
          >
            Operations &amp; Governance
          </Text>

          <View style={styles.bentoGrid}>
            {isModOrAdmin ? (
              <Pressable
                onPress={() => router.push("/admin/posts")}
                style={styles.bentoHalf}
              >
                <GlassCard variant="glass" padding="md" style={styles.bentoCard}>
                  <View style={styles.rowBetween}>
                    <Gavel size={19} color={colors.primary} />
                    <Text
                      style={[
                        styles.bentoNum,
                        { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
                      ]}
                    >
                      {String(metrics?.pendingPosts ?? 0).padStart(2, "0")}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.bentoTitle,
                      { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                    ]}
                  >
                    Moderation
                  </Text>
                  <Text
                    style={[
                      styles.muted,
                      { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                    ]}
                  >
                    Posts &amp; Cloudinary queue
                  </Text>
                </GlassCard>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => router.push("/admin/masjids")}
              style={styles.bentoHalf}
            >
              <GlassCard variant="glass" padding="md" style={styles.bentoCard}>
                <View style={styles.rowBetween}>
                  <Landmark size={19} color={colors.primary} />
                  <Text
                    style={[
                      styles.bentoNum,
                      { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
                    ]}
                  >
                    {String(
                      isModOrAdmin
                        ? metrics?.activeChapters ?? 0
                        : coord?.masjidCount ?? 0
                    ).padStart(2, "0")}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.bentoTitle,
                    { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                  ]}
                >
                  Masjids
                </Text>
                <Text
                  style={[
                    styles.muted,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  {isModOrAdmin
                    ? "Approvals & announcements"
                    : "Members & announcements"}
                </Text>
              </GlassCard>
            </Pressable>

            {isModOrAdmin ? (
              <Pressable
                onPress={() => router.push("/admin/members")}
                style={styles.bentoHalf}
              >
                <GlassCard
                  variant="surface"
                  padding="md"
                  style={styles.bentoCard}
                >
                  <View style={styles.rowBetween}>
                    <Users size={19} color={colors.primary} />
                    <Text
                      style={[
                        styles.bentoMeta,
                        {
                          color: colors.secondary,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {metrics?.totalMembers ?? 0} total
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.bentoTitle,
                      { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                    ]}
                  >
                    Directory &amp; Roles
                  </Text>
                  <Text
                    style={[
                      styles.muted,
                      { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                    ]}
                  >
                    Roles &amp; account status
                  </Text>
                </GlassCard>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => router.push("/admin/events")}
              style={styles.bentoHalf}
            >
              <GlassCard
                variant="surface"
                padding="md"
                style={styles.bentoCard}
              >
                <View style={styles.rowBetween}>
                  <CalendarPlus size={19} color={colors.primary} />
                  <Text
                    style={[
                      styles.bentoMeta,
                      {
                        color: colors.secondary,
                        fontFamily: FONT_FAMILIES.bodyBold,
                      },
                    ]}
                  >
                    {metrics?.upcomingEvents ?? 0} active
                  </Text>
                </View>
                <Text
                  style={[
                    styles.bentoTitle,
                    { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                  ]}
                >
                  Events &amp; RSVPs
                </Text>
                <Text
                  style={[
                    styles.muted,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Covers, reminders &amp; lists
                </Text>
              </GlassCard>
            </Pressable>
          </View>

          {/* Admin-Controlled Azkar PDF Publishing (Stitch #10 -> Real Supabase Resources) */}
          {isModOrAdmin ? (
            <GlassCard variant="glass" padding="md" style={styles.azkarCard}>
              <View style={styles.rowBetween}>
                <View style={styles.flexOne}>
                  <Text
                    style={[
                      styles.cardTitle,
                      { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                    ]}
                  >
                    Azkar PDF Publishing
                  </Text>
                  <Text
                    style={[
                      styles.muted,
                      { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                    ]}
                  >
                    Supabase Curated PDFs · Shown automatically by Salah window
                  </Text>
                </View>
                <View
                  style={[
                    styles.amberDot,
                    { backgroundColor: colors.amberFlare },
                  ]}
                />
              </View>

              <View
                style={[
                  styles.azkarRow,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.flexOne}>
                  <Text
                    style={[
                      styles.azkarName,
                      { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                    ]}
                  >
                    Morning Azkar PDF
                  </Text>
                  <Text
                    style={[
                      styles.azkarStatus,
                      {
                        color: azkarSlots.morning?.is_published
                          ? colors.secondary
                          : colors.tertiary,
                        fontFamily: FONT_FAMILIES.bodyBold,
                      },
                    ]}
                  >
                    {azkarSlots.morning?.document_url
                      ? `${
                          azkarSlots.morning.is_published ? "Published" : "Draft"
                        } · Fajr → Asr`
                      : "Not uploaded · Fajr → Asr"}
                  </Text>
                </View>
                <Button
                  title={azkarSlots.morning?.document_url ? "Replace" : "Upload PDF"}
                  size="sm"
                  variant={azkarSlots.morning?.document_url ? "secondary" : "primary"}
                  loading={uploadingAzkar === "morning"}
                  leftIcon={
                    <FileUp
                      size={13}
                      color={
                        azkarSlots.morning?.document_url
                          ? colors.primary
                          : colors.textInverse
                      }
                    />
                  }
                  onPress={() => void handleUploadAzkarPdf("morning")}
                />
              </View>

              <View
                style={[
                  styles.azkarRow,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.flexOne}>
                  <Text
                    style={[
                      styles.azkarName,
                      { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                    ]}
                  >
                    Evening Azkar PDF
                  </Text>
                  <Text
                    style={[
                      styles.azkarStatus,
                      {
                        color: azkarSlots.evening?.is_published
                          ? colors.secondary
                          : colors.tertiary,
                        fontFamily: FONT_FAMILIES.bodyBold,
                      },
                    ]}
                  >
                    {azkarSlots.evening?.document_url
                      ? `${
                          azkarSlots.evening.is_published ? "Published" : "Draft"
                        } · Asr → Fajr`
                      : "Not uploaded · Asr → Fajr"}
                  </Text>
                </View>
                <Button
                  title={azkarSlots.evening?.document_url ? "Replace" : "Upload PDF"}
                  size="sm"
                  variant={azkarSlots.evening?.document_url ? "secondary" : "primary"}
                  loading={uploadingAzkar === "evening"}
                  leftIcon={
                    <FileUp
                      size={13}
                      color={
                        azkarSlots.evening?.document_url
                          ? colors.primary
                          : colors.textInverse
                      }
                    />
                  }
                  onPress={() => void handleUploadAzkarPdf("evening")}
                />
              </View>

              <Button
                title="Manage All Curated Resources"
                size="sm"
                variant="outline"
                leftIcon={<BookOpen size={14} color={colors.primary} />}
                onPress={() => router.push("/admin/resources")}
                fullWidth
              />
            </GlassCard>
          ) : null}

          {/* Contact Messages, Media Quota & Comments/Logs Rows */}
          {isModOrAdmin ? (
            <>
              <Pressable onPress={() => router.push("/admin/messages")}>
                <GlassCard variant="surface" style={styles.navCard}>
                  <View
                    style={[
                      styles.navIcon,
                      { backgroundColor: colors.tertiarySoft },
                    ]}
                  >
                    <Mail size={19} color={colors.tertiary} />
                  </View>
                  <View style={styles.navCopy}>
                    <Text
                      style={[
                        styles.navTitle,
                        { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                      ]}
                    >
                      Contact Enquiries
                    </Text>
                    <Text
                      style={[
                        styles.muted,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                    >
                      {metrics?.unreadContactMessages ?? 0} unread · Media:{" "}
                      {formatBytes(metrics?.storageBytesUsed ?? 0)} tracked
                    </Text>
                  </View>
                  {metrics && metrics.unreadContactMessages > 0 ? (
                    <Badge
                      label={String(metrics.unreadContactMessages)}
                      tone="amber"
                    />
                  ) : null}
                  <ChevronRight size={18} color={colors.textMuted} />
                </GlassCard>
              </Pressable>

              <Pressable onPress={() => router.push("/admin/moderation")}>
                <GlassCard variant="surface" style={styles.navCard}>
                  <View
                    style={[
                      styles.navIcon,
                      { backgroundColor: colors.accentSoft },
                    ]}
                  >
                    <MessageSquareWarning size={19} color={colors.primary} />
                  </View>
                  <View style={styles.navCopy}>
                    <Text
                      style={[
                        styles.navTitle,
                        { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                      ]}
                    >
                      Comments &amp; Moderation Logs
                    </Text>
                    <Text
                      style={[
                        styles.muted,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                    >
                      {recentLogs[0]
                        ? `Last: ${recentLogs[0].action.replace(/_/g, " ")} by ${
                            recentLogs[0].actor_name
                          }`
                        : "Moderate comments and inspect audit logs"}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.textMuted} />
                </GlassCard>
              </Pressable>
            </>
          ) : null}

          {recentLogs.length > 0 ? (
            <>
              <View style={styles.rowBetween}>
                <Text
                  style={[
                    styles.sectionTitle,
                    { color: colors.primary, fontFamily: FONT_FAMILIES.headline },
                  ]}
                >
                  Recent Audit Activity
                </Text>
                {isModOrAdmin ? (
                  <Pressable onPress={() => router.push("/admin/moderation")}>
                    <View style={styles.historyLink}>
                      <History size={14} color={colors.primary} />
                      <Text
                        style={[
                          styles.historyText,
                          {
                            color: colors.primary,
                            fontFamily: FONT_FAMILIES.bodyBold,
                          },
                        ]}
                      >
                        Full log
                      </Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.logsStack}>
                {recentLogs.slice(0, 5).map((log) => (
                  <GlassCard key={log.id} padding="sm" style={styles.logCard}>
                    <View style={styles.rowBetween}>
                      <Text
                        style={[
                          styles.logAction,
                          {
                            color: colors.textPrimary,
                            fontFamily: FONT_FAMILIES.bodyBold,
                          },
                        ]}
                      >
                        {log.action.replace(/_/g, " ")}
                      </Text>
                      <Text
                        style={[
                          styles.logTime,
                          { color: colors.textMuted, fontFamily: FONT_FAMILIES.mono },
                        ]}
                      >
                        {formatRelativeTime(log.created_at)}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.logMeta,
                        { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                      ]}
                    >
                      By {log.actor_name} on {log.target_table}
                      {log.reason ? ` · ${log.reason}` : ""}
                    </Text>
                  </GlassCard>
                ))}
              </View>
            </>
          ) : null}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: SPACING.md,
  },
  flexOne: {
    flex: 1,
  },
  rolePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 2,
    borderRadius: RADII.pill,
  },
  rolePillText: {
    fontSize: 11.5,
  },
  deniedBox: {
    alignItems: "center",
    gap: SPACING.sm,
    paddingVertical: SPACING.lg,
  },
  deniedTitle: {
    fontSize: 20,
  },
  kpiRow3: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  kpiThird: {
    flex: 1,
  },
  kpiCard: {
    gap: 2,
  },
  kpiLabel: {
    fontSize: 11,
  },
  kpiVal: {
    fontSize: 20,
  },
  kpiSub: {
    fontSize: 11,
  },
  storageCard: {
    gap: SPACING.xs + 2,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  sectionTitle: {
    fontSize: 21,
    lineHeight: 26,
    marginTop: SPACING.xs,
  },
  priorityCard: {
    gap: SPACING.md,
  },
  priorityBtns: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  cardTitle: {
    fontSize: 15.5,
  },
  alertBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    borderRadius: RADII.xl,
    borderWidth: 1,
    padding: SPACING.lg,
  },
  alertIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  alertCount: {
    fontSize: 12,
  },
  bentoGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm + 2,
  },
  bentoHalf: {
    width: "48.3%",
    flexGrow: 1,
  },
  bentoCard: {
    gap: 6,
  },
  bentoNum: {
    fontSize: 16,
  },
  bentoMeta: {
    fontSize: 11.5,
  },
  bentoTitle: {
    fontSize: 15.5,
    marginTop: 2,
  },
  azkarCard: {
    gap: SPACING.sm + 2,
  },
  amberDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  azkarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  azkarName: {
    fontSize: 14,
  },
  azkarStatus: {
    fontSize: 11.5,
    marginTop: 2,
  },
  navCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  navIcon: {
    width: 42,
    height: 42,
    borderRadius: RADII.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  navCopy: {
    flex: 1,
    gap: 2,
  },
  navTitle: {
    fontSize: 15,
  },
  muted: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  historyLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  historyText: {
    fontSize: 12.5,
  },
  logsStack: {
    gap: SPACING.sm,
  },
  logCard: {
    gap: 3,
  },
  logAction: {
    fontSize: 13.5,
    textTransform: "capitalize",
  },
  logTime: {
    fontSize: 11,
  },
  logMeta: {
    fontSize: 12,
  },
});
