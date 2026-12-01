import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { getAdminMasjidsAndRequests } from "@/lib/data/admin";
import { MasjidsManager } from "@/components/admin/MasjidsManager";

export const metadata: Metadata = {
  title: "Masjid Management",
};

export default async function AdminMasjidsPage() {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/masjids"
  );
  const {
    chapters: masjids,
    coordinators,
    joinRequests,
    registrationDetailsByChapterId,
    chapterMembers,
    activeMembers,
    announcements,
    totalMembershipCount,
  } = await getAdminMasjidsAndRequests(session.userId, session.profile.role);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Valley Network
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Masjids &amp; Registration Requests
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          {session.profile.role === "chapter_coordinator"
            ? "Manage your assigned Masjid details, announcements, and local members."
            : "Review Masjid registrations, oversee approved Masjid listings, manage members, and approve join requests."}
        </p>
      </div>

      <MasjidsManager
        chapters={masjids}
        coordinators={coordinators}
        joinRequests={joinRequests}
        registrationDetailsByChapterId={registrationDetailsByChapterId}
        chapterMembers={chapterMembers}
        activeMembers={activeMembers}
        announcements={announcements}
        totalMembershipCount={totalMembershipCount}
        isSuperAdmin={session.profile.role === "super_admin"}
        viewerRole={session.profile.role}
      />
    </div>
  );
}
