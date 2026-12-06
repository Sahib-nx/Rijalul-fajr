"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import type { NotificationItem } from "@/lib/types/database";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";

type SemanticTone = "gold" | "sage" | "forest" | "neutral" | "success" | "danger";

function getNotificationMeta(n: NotificationItem): {
  label: string;
  tone: SemanticTone;
  outcome: "approved" | "rejected" | "default";
} {
  const summaryText = `${n.title} ${n.body}`.toLowerCase();

  if (n.type === "post_approved") {
    return { label: "Approved", tone: "success", outcome: "approved" };
  }

  if (n.type === "post_rejected") {
    const isRemoved =
      summaryText.includes("removed") && !summaryText.includes("rejected");
    return {
      label: isRemoved ? "Removed" : "Rejected",
      tone: "danger",
      outcome: "rejected",
    };
  }

  if (n.type === "system") {
    if (/\brejected\b|\bnot approved\b|\bremoved\b/.test(summaryText)) {
      const isRemoved =
        summaryText.includes("removed") && !summaryText.includes("rejected");
      return {
        label: isRemoved ? "Removed" : "Rejected",
        tone: "danger",
        outcome: "rejected",
      };
    }
    if (/\bapproved\b/.test(summaryText)) {
      return { label: "Approved", tone: "success", outcome: "approved" };
    }
    return { label: "Update", tone: "neutral", outcome: "default" };
  }

  if (n.type === "event_update") {
    return { label: "Event", tone: "gold", outcome: "default" };
  }

  if (n.type === "chapter_announcement") {
    return { label: "Masjid Announcement", tone: "forest", outcome: "default" };
  }

  if (n.type === "new_comment") {
    return { label: "Comment", tone: "sage", outcome: "default" };
  }

  if (n.type === "post_reaction") {
    return { label: "Reaction", tone: "sage", outcome: "default" };
  }

  if (n.type === "contact_message") {
    return { label: "Contact Message", tone: "gold", outcome: "default" };
  }

  return { label: "Update", tone: "neutral", outcome: "default" };
}

function getCardStyles(
  isRead: boolean,
  outcome: "approved" | "rejected" | "default"
): string {
  if (outcome === "approved") {
    return isRead
      ? "border-emerald-200 border-l-4 border-l-emerald-600 bg-white"
      : "border-emerald-300 border-l-4 border-l-emerald-600 bg-emerald-50/55";
  }
  if (outcome === "rejected") {
    return isRead
      ? "border-red-200 border-l-4 border-l-red-600 bg-white"
      : "border-red-300 border-l-4 border-l-red-600 bg-red-50/55";
  }
  return isRead
    ? "border-[#183D32]/10 bg-white"
    : "border-[#C6A66A]/60 bg-[#DCE6DE]/35";
}

export function NotificationsList({
  notifications,
}: {
  notifications: NotificationItem[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [prevSource, setPrevSource] = useState(notifications);
  const [items, setItems] = useState<NotificationItem[]>(notifications);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (prevSource !== notifications) {
    setPrevSource(notifications);
    setItems(notifications);
  }

  const unreadCount = items.filter((n) => !n.is_read).length;

  function handleMarkAllRead() {
    const previous = items;
    setActiveId("__all__");
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));

    startTransition(async () => {
      try {
        const res = await markAllNotificationsReadAction();
        if (res.error) {
          setItems(previous);
          toast({
            title: "Could not mark notifications read",
            description: res.error,
            type: "error",
          });
          return;
        }
        router.refresh();
      } catch {
        setItems(previous);
        toast({
          title: "Connection error",
          description: "Unable to update notifications right now.",
          type: "error",
        });
      } finally {
        setActiveId(null);
      }
    });
  }

  function handleMarkOneRead(id: string) {
    const previous = items;
    setActiveId(id);
    setItems((prev) =>
      prev.map((n) => (n.id === id ? { ...n, is_read: true } : n))
    );

    startTransition(async () => {
      try {
        const res = await markNotificationReadAction(id);
        if (res.error) {
          setItems(previous);
          toast({
            title: "Could not mark notification read",
            description: res.error,
            type: "error",
          });
          return;
        }
        router.refresh();
      } catch {
        setItems(previous);
        toast({
          title: "Connection error",
          description: "Unable to update notification right now.",
          type: "error",
        });
      } finally {
        setActiveId(null);
      }
    });
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<Bell className="h-5 w-5" />}
        title="You are all caught up"
        description="Moderation decisions, comment alerts, Masjid announcements, and event updates appear here."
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
            loading={pending && activeId === "__all__"}
            disabled={pending}
            onClick={handleMarkAllRead}
          >
            <CheckCheck className="h-4 w-4" />
            Mark all as read ({unreadCount})
          </Button>
        </div>
      )}

      <div className="space-y-3">
        {items.map((n) => {
          const meta = getNotificationMeta(n);
          return (
            <div
              key={n.id}
              className={`rounded-2xl border p-5 transition ${getCardStyles(
                n.is_read,
                meta.outcome
              )}`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                    {!n.is_read && <Badge tone="gold">Unread</Badge>}
                  </div>
                  <p
                    className={`text-sm font-semibold ${
                      meta.outcome === "rejected"
                        ? "text-red-900"
                        : meta.outcome === "approved"
                        ? "text-emerald-950"
                        : "text-[#183D32]"
                    }`}
                  >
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
                    onClick={() => handleMarkOneRead(n.id)}
                    className="shrink-0 rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1 text-xs font-medium text-[#183D32] hover:bg-[#F3F1E8] disabled:opacity-50"
                  >
                    {pending && activeId === n.id ? "Saving..." : "Mark read"}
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
          );
        })}
      </div>
    </div>
  );
}
