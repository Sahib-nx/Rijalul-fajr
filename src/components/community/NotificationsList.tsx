"use client";

import React, { useTransition } from "react";
import Link from "next/link";
import { Bell, CheckCheck } from "lucide-react";
import type { NotificationItem } from "@/lib/types/database";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/app/(member)/actions";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";

const TYPE_LABELS: Record<
  NotificationItem["type"],
  { label: string; tone: "gold" | "sage" | "forest" | "neutral" }
> = {
  event_update: { label: "Event", tone: "gold" },
  chapter_announcement: { label: "Chapter Announcement", tone: "forest" },
  post_approved: { label: "Post Approved", tone: "sage" },
  post_rejected: { label: "Moderation Update", tone: "neutral" },
  new_comment: { label: "Comment", tone: "sage" },
  system: { label: "Update", tone: "neutral" },
};

export function NotificationsList({
  notifications,
}: {
  notifications: NotificationItem[];
}) {
  const [pending, startTransition] = useTransition();
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  if (notifications.length === 0) {
    return (
      <EmptyState
        icon={<Bell className="h-5 w-5" />}
        title="You are all caught up"
        description="Moderation decisions, comment alerts, chapter announcements, and event updates appear here."
      />
    );
  }

  return (
    <div className="space-y-4">
      {unreadCount > 0 && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={pending}
            onClick={() =>
              startTransition(async () => {
                await markAllNotificationsReadAction();
              })
            }
          >
            <CheckCheck className="h-4 w-4" />
            Mark all as read ({unreadCount})
          </Button>
        </div>
      )}

      <div className="space-y-3">
        {notifications.map((n) => (
          <div
            key={n.id}
            className={`rounded-2xl border p-5 transition ${
              n.is_read
                ? "border-[#183D32]/10 bg-white"
                : "border-[#C6A66A]/60 bg-[#DCE6DE]/35"
            }`}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <Badge tone={TYPE_LABELS[n.type]?.tone ?? "neutral"}>
                    {TYPE_LABELS[n.type]?.label ?? "Update"}
                  </Badge>
                  {!n.is_read && <Badge tone="gold">Unread</Badge>}
                </div>
                <p className="text-sm font-semibold text-[#183D32]">
                  {n.title}
                </p>
                <p className="mt-1 text-sm text-[#4D5E57] leading-relaxed">
                  {n.body}
                </p>
                <p className="mt-2 text-xs text-[#4D5E57]">
                  {new Intl.DateTimeFormat("en-IN", {
                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit",
                  }).format(new Date(n.created_at))}
                </p>
              </div>
              {!n.is_read && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      await markNotificationReadAction(n.id);
                    })
                  }
                  className="shrink-0 rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1 text-xs font-medium text-[#183D32] hover:bg-[#F3F1E8]"
                >
                  Mark read
                </button>
              )}
            </div>
            {n.link_url && (
              <div className="mt-3">
                <Link
                  href={n.link_url}
                  className="text-xs font-semibold text-[#183D32] underline underline-offset-4"
                >
                  View details →
                </Link>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
