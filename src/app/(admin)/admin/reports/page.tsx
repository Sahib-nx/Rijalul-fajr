import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { getAdminReports } from "@/lib/data/admin";
import { ReportsManager } from "@/components/admin/ReportsManager";

export const metadata: Metadata = {
  title: "Report Management",
};

export default async function AdminReportsPage() {
  await requireRole(["moderator", "super_admin"], "/admin/reports");
  const reports = await getAdminReports();

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Safeguarding &amp; Moderation
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Report Management
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          Review member reports on posts and comments and log administrative
          decisions.
        </p>
      </div>

      <ReportsManager reports={reports} />
    </div>
  );
}
