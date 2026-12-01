import React, { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  Users,
  MapPin,
  FileCheck2,
  Calendar,
  UserPlus,
  Flag,
  Mail,
  HardDrive,
} from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getAdminOverviewMetrics } from "@/lib/data/admin";

export const metadata: Metadata = {
  title: "Administration Overview",
};

const LOG_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

function AdminOverviewSkeleton() {
  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="h-28 animate-pulse rounded-2xl border border-[#183D32]/10 bg-white p-5"
          />
        ))}
      </div>
      <div className="h-28 animate-pulse rounded-2xl border border-[#183D32]/10 bg-white p-6" />
      <div className="h-48 animate-pulse rounded-2xl border border-[#183D32]/10 bg-white p-6" />
    </div>
  );
}

async function AdminOverviewContent() {
  const [{ metrics, recentLogs }, session] = await Promise.all([
    getAdminOverviewMetrics(),
    getSessionContext(),
  ]);
  const canManageContactInbox =
    session?.profile.role === "moderator" ||
    session?.profile.role === "super_admin";

  const usedMb = (metrics.storageBytesUsed / (1024 * 1024)).toFixed(2);
  const capMb = (metrics.storageCapBytes / (1024 * 1024)).toFixed(0);
  const storagePercent =
    metrics.storageCapBytes > 0
      ? Math.min(
          100,
          Math.round((metrics.storageBytesUsed / metrics.storageCapBytes) * 100)
        )
      : 0;

  const cards = [
    {
      label: "Registered Members",
      value: metrics.totalMembers,
      href: "/admin/members",
      icon: <Users className="h-4.5 w-4.5" />,
    },
    {
      label: "Approved / Total Masjids",
      value: `${metrics.activeChapters} / ${metrics.totalChapters}`,
      href: "/admin/masjids",
      icon: <MapPin className="h-4.5 w-4.5" />,
    },
    {
      label: "Pending Masjid Registrations",
      value: metrics.pendingMasjids,
      href: "/admin/masjids#registrations",
      icon: <MapPin className="h-4.5 w-4.5" />,
    },
    {
      label: "Total Masjid Memberships",
      value: metrics.totalMasjidMemberships,
      href: "/admin/masjids#members",
      icon: <Users className="h-4.5 w-4.5" />,
    },
    {
      label: "Pending Posts",
      value: metrics.pendingPosts,
      href: "/admin/posts",
      icon: <FileCheck2 className="h-4.5 w-4.5" />,
    },
    {
      label: "Upcoming Events",
      value: metrics.upcomingEvents,
      href: "/admin/events",
      icon: <Calendar className="h-4.5 w-4.5" />,
    },
    {
      label: "Pending Join Masjid Requests",
      value: metrics.pendingJoinRequests,
      href: "/admin/masjids#requests",
      icon: <UserPlus className="h-4.5 w-4.5" />,
    },
    {
      label: "Open Reports",
      value: metrics.openReports,
      href: "/admin/reports",
      icon: <Flag className="h-4.5 w-4.5" />,
    },
    ...(canManageContactInbox
      ? [
          {
            label: "Unread Contact Messages",
            value: metrics.unreadContactMessages,
            href: "/admin/messages",
            icon: <Mail className="h-4.5 w-4.5" />,
          },
        ]
      : []),
  ];

  return (
    <>
      {/* KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <Link
            key={card.label}
            href={card.href}
            className="rounded-2xl border border-[#183D32]/12 bg-white p-5 transition hover:border-[#C6A66A]/60"
          >
            <div className="flex items-center justify-between text-[#4D5E57]">
              <span className="text-xs font-medium">{card.label}</span>
              <span className="rounded-lg bg-[#DCE6DE]/70 p-2 text-[#183D32]">
                {card.icon}
              </span>
            </div>
            <p className="mt-3 font-serif text-3xl font-semibold text-[#183D32]">
              {card.value}
            </p>
          </Link>
        ))}
      </div>

      {/* Free-Tier Storage Usage */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6">
        <div className="flex items-center justify-between text-sm font-semibold text-[#183D32]">
          <span className="inline-flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-[#C6A66A]" />
            Community Media Storage Usage (Free-Tier Guard)
          </span>
          <span>
            {usedMb} MB / {capMb} MB ({storagePercent}%)
          </span>
        </div>
        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#DCE6DE]">
          <div
            className="h-full rounded-full bg-[#183D32]"
            style={{ width: `${storagePercent}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-[#4D5E57]">
          All images are compressed to WebP (max 1600px + 480px thumbnails) and
          rejected media is automatically purged to preserve storage.
        </p>
      </div>

      {/* Recent Moderation Logs */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Recent Audit Activity
          </h2>
          <Link
            href="/admin/posts?status=history"
            className="text-xs font-semibold text-[#183D32] underline underline-offset-4 hover:text-[#263B35]"
          >
            Full moderation history →
          </Link>
        </div>
        {recentLogs.length === 0 ? (
          <p className="text-sm text-[#4D5E57]">
            No administrative actions logged yet.
          </p>
        ) : (
          <div className="divide-y divide-[#183D32]/10 text-xs">
            {recentLogs.map((log) => (
              <div
                key={log.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <span className="font-semibold text-[#183D32]">
                    {log.actor_name}
                  </span>{" "}
                  performed{" "}
                  <span className="rounded bg-[#F3F1E8] px-1.5 py-0.5 font-mono text-[11px]">
                    {log.action}
                  </span>{" "}
                  on <span className="text-[#4D5E57]">{log.target_table}</span>
                  {log.reason && (
                    <span className="text-[#4D5E57]"> — {log.reason}</span>
                  )}
                </div>
                <span className="text-[#4D5E57]">
                  {LOG_DATE_FORMATTER.format(new Date(log.created_at))}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export default function AdminOverviewPage() {
  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Administration
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Platform Overview
        </h1>
      </div>

      <Suspense fallback={<AdminOverviewSkeleton />}>
        <AdminOverviewContent />
      </Suspense>
    </div>
  );
}
