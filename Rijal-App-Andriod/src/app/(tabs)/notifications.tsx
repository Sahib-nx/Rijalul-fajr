import React, { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  Bell,
  BookOpen,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Info,
  Megaphone,
  MessageCircle,
  TriangleAlert,
} from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  AuthRequiredCard,
  CardListSkeleton,
  EmptyState,
  ErrorState,
} from "@/components/ui/StateViews";
import {
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotifications,
  useUnreadNotificationCount,
} from "@/hooks/useSupabaseQueries";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, SPACING } from "@/theme/tokens";
import type { NotificationItem } from "@/types/database";

function resolveAppRoute(linkUrl: string | null): string | null {
  if (!linkUrl) return null;
  if (linkUrl.startsWith("/community/post/")) {
    return `/post/${linkUrl.replace("/community/post/", "")}`;
  }
  if (linkUrl.startsWith("/post/")) return linkUrl;
  if (linkUrl.startsWith("/events")) return linkUrl;
  if (linkUrl.startsWith("/masjids")) return linkUrl;
  if (linkUrl.startsWith("/chapters/")) {
    return `/masjids/${linkUrl.replace("/chapters/", "")}`;
  }
  if (linkUrl.startsWith("/community")) return "/(tabs)/community";
  if (linkUrl.startsWith("/profile")) return "/(tabs)/profile";
  if (linkUrl.startsWith("/settings")) return "/settings";
  if (linkUrl.startsWith("/gallery")) return "/gallery";
  if (linkUrl.startsWith("/join")) return "/join";
  if (linkUrl.startsWith("/admin/posts")) return "/admin/posts";
  if (
    linkUrl.startsWith("/admin/masjids") ||
    linkUrl.startsWith("/admin/chapters")
  ) {
    return "/admin/masjids";
  }
  if (linkUrl.startsWith("/admin/events")) return "/admin/events";
  if (linkUrl.startsWith("/admin/resources")) return "/admin/resources";
  if (linkUrl.startsWith("/admin/messages")) return "/admin/messages";
  if (linkUrl.startsWith("/admin/reports")) return "/admin/reports";
  if (linkUrl.startsWith("/admin/members")) return "/admin/members";
  if (linkUrl.startsWith("/admin")) return "/admin";
  if (linkUrl.startsWith("/salah-tracker")) return "/salah-tracker";
  if (linkUrl.startsWith("/contact")) return "/contact";
  if (linkUrl.startsWith("/about")) return "/about";
  if (linkUrl.startsWith("/resources")) return "/resources";
  return null;
}

function isSameLocalDay(iso: string, ref: Date): boolean {
  const dt = new Date(iso);
  return (
    dt.getFullYear() === ref.getFullYear() &&
    dt.getMonth() === ref.getMonth() &&
    dt.getDate() === ref.getDate()
  );
}

export default function NotificationsScreen() {
  const { colors } = useTheme();
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const notificationsQuery = useNotifications();
  const unreadCountQuery = useUnreadNotificationCount();
  const unreadCount = unreadCountQuery.data ?? 0;
  const markOneRead = useMarkNotificationReadMutation();
  const markAllRead = useMarkAllNotificationsReadMutation();

  const items = useMemo(
    () => notificationsQuery.data ?? [],
    [notificationsQuery.data]
  );

  const grouped = useMemo(() => {
    const now = new Date();
    const today: NotificationItem[] = [];
    const earlier: NotificationItem[] = [];
    for (const item of items) {
      if (isSameLocalDay(item.created_at, now)) {
        today.push(item);
      } else {
        earlier.push(item);
      }
    }
    return { today, earlier };
  }, [items]);

  if (!isAuthenticated) {
    return (
      <ScreenWrapper withTabClearance>
        <PageHeader eyebrow="Activity" title="Notifications" />
        <AuthRequiredCard message="Sign in to view your 5-day feed of Masjid announcements, moderation updates, and comments." />
      </ScreenWrapper>
    );
  }

  const handleOpenNotification = (item: NotificationItem) => {
    if (!item.is_read) {
      markOneRead.mutate(item.id);
    }
    const route = resolveAppRoute(item.link_url);
    if (route) {
      router.push(route as never);
    }
  };

  const renderIcon = (type: NotificationItem["type"], isUnread: boolean) => {
    const color = isUnread ? colors.textInverse : colors.primary;
    switch (type) {
      case "post_approved":
        return <CheckCircle2 size={18} color={isUnread ? colors.textInverse : colors.success} />;
      case "post_rejected":
        return <TriangleAlert size={18} color={isUnread ? colors.textInverse : colors.danger} />;
      case "new_comment":
        return <MessageCircle size={18} color={color} />;
      case "chapter_announcement":
        return <Megaphone size={18} color={color} />;
      case "event_update":
        return <Calendar size={18} color={isUnread ? colors.textInverse : colors.tertiary} />;
      case "contact_message":
        return <BookOpen size={18} color={color} />;
      default:
        return <Info size={18} color={color} />;
    }
  };

  const renderCard = (item: NotificationItem) => {
    const unread = !item.is_read;
    return (
      <Pressable
        key={item.id}
        onPress={() => handleOpenNotification(item)}
      >
        <GlassCard
          variant={unread ? "glass" : "surface"}
          padding="md"
          style={unread ? { borderColor: colors.borderStrong } : undefined}
        >
          <View style={styles.row}>
            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor: unread
                    ? colors.primary
                    : item.type === "event_update"
                    ? colors.tertiarySoft
                    : colors.accentSoft,
                },
              ]}
            >
              {renderIcon(item.type, unread)}
            </View>

            <View style={styles.content}>
              <View style={styles.titleRow}>
                <Text
                  style={[
                    styles.title,
                    {
                      color: unread ? colors.primary : colors.textPrimary,
                      fontFamily: FONT_FAMILIES.bodyBold,
                    },
                  ]}
                  numberOfLines={2}
                >
                  {item.title}
                </Text>
                {unread ? (
                  <View
                    style={[
                      styles.unreadDot,
                      { backgroundColor: colors.accent },
                    ]}
                  />
                ) : null}
              </View>
              <Text
                style={[
                  styles.body,
                  {
                    color: unread ? colors.textPrimary : colors.textMuted,
                    fontFamily: FONT_FAMILIES.body,
                  },
                ]}
              >
                {item.body}
              </Text>
              <Text
                style={[
                  styles.time,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
              >
                {formatRelativeTime(item.created_at)}
              </Text>
            </View>
          </View>
        </GlassCard>
      </Pressable>
    );
  };

  return (
    <ScreenWrapper
      withTabClearance
      onRefresh={() => {
        void Promise.all([
          notificationsQuery.refetch(),
          unreadCountQuery.refetch(),
        ]);
      }}
      refreshing={notificationsQuery.isRefetching}
    >
      <PageHeader
        eyebrow="Activity"
        title="Notifications"
        subtitle="Showing updates from the last 5 days"
        rightSlot={
          unreadCount > 0 ? (
            <Button
              title={`Mark all read (${unreadCount})`}
              variant="secondary"
              size="sm"
              leftIcon={<CheckCheck size={14} color={colors.primary} />}
              loading={markAllRead.isPending}
              onPress={async () => {
                try {
                  await markAllRead.mutateAsync();
                  showToast("All notifications marked as read.", "success");
                } catch (err) {
                  showToast(getErrorMessage(err), "error");
                }
              }}
            />
          ) : (
            <Badge label="All read" tone="neutral" />
          )
        }
      />

      {notificationsQuery.isLoading ? (
        <CardListSkeleton count={4} />
      ) : notificationsQuery.isError ? (
        <ErrorState
          message={getErrorMessage(notificationsQuery.error)}
          onRetry={() => notificationsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="All caught up"
          message="No notifications in the past 5 days. Activity from your Masjid and posts will appear here."
          icon={<Bell size={24} color={colors.primary} />}
        />
      ) : (
        <View style={styles.listStack}>
          {grouped.today.length > 0 ? (
            <>
              <Text
                style={[
                  styles.groupLabel,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
              >
                TODAY
              </Text>
              {grouped.today.map(renderCard)}
            </>
          ) : null}

          {grouped.earlier.length > 0 ? (
            <>
              <Text
                style={[
                  styles.groupLabel,
                  {
                    color: colors.textMuted,
                    fontFamily: FONT_FAMILIES.bodyBold,
                    marginTop: grouped.today.length > 0 ? SPACING.sm : 0,
                  },
                ]}
              >
                EARLIER
              </Text>
              {grouped.earlier.map(renderCard)}
            </>
          ) : null}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  listStack: {
    gap: SPACING.md,
  },
  groupLabel: {
    fontSize: 11,
    letterSpacing: 0.9,
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.md,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    flex: 1,
    gap: 4,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  title: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  unreadDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  body: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  time: {
    fontSize: 11,
    marginTop: 2,
  },
});
