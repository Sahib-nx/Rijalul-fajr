import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { getAdminUnreadContactCount } from "@/lib/data/admin";
import { AdminShell } from "@/components/admin/AdminShell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin"
  );

  const canManageContact =
    session.profile.role === "moderator" ||
    session.profile.role === "super_admin";
  const unreadContactMessages = canManageContact
    ? await getAdminUnreadContactCount().catch(() => 0)
    : 0;

  return (
    <AdminShell
      role={session.profile.role}
      displayName={session.profile.display_name}
      unreadContactMessages={unreadContactMessages}
    >
      {children}
    </AdminShell>
  );
}
