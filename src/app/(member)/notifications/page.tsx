import React from "react";
import type { Metadata } from "next";
import { requireActiveMember } from "@/lib/auth/session";
import { getUserNotifications } from "@/lib/data/community";
import { NotificationsList } from "@/components/community/NotificationsList";

export const metadata: Metadata = {
  title: "Notifications",
  robots: { index: false, follow: false },
};

export default async function NotificationsPage() {
  const session = await requireActiveMember("/notifications");
  const notifications = await getUserNotifications(session.userId);

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="border-b border-[#183D32]/10 pb-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
            Activity Alerts
          </p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
            Notifications
          </h1>
        </div>

        <NotificationsList notifications={notifications} />
      </div>
    </div>
  );
}
