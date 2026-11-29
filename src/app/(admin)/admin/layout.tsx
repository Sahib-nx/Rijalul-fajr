import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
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

  return (
    <AdminShell
      role={session.profile.role}
      displayName={session.profile.display_name}
    >
      {children}
    </AdminShell>
  );
}
