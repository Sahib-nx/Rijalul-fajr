import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { getAdminChaptersAndRequests } from "@/lib/data/admin";
import { ChaptersManager } from "@/components/admin/ChaptersManager";

export const metadata: Metadata = {
  title: "Chapter Management",
};

export default async function AdminChaptersPage() {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/chapters"
  );
  const {
    chapters,
    coordinators,
    joinRequests,
    chapterMembers,
    activeMembers,
    announcements,
  } = await getAdminChaptersAndRequests(session.userId, session.profile.role);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Valley Network
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Chapters &amp; Applications
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          {session.profile.role === "chapter_coordinator"
            ? "Manage your assigned chapter details, announcements, and local membership."
            : "Manage local Masjid chapters, assign coordinators, oversee membership, and review applications."}
        </p>
      </div>

      <ChaptersManager
        chapters={chapters}
        coordinators={coordinators}
        joinRequests={joinRequests}
        chapterMembers={chapterMembers}
        activeMembers={activeMembers}
        announcements={announcements}
        isSuperAdmin={session.profile.role === "super_admin"}
        viewerRole={session.profile.role}
      />
    </div>
  );
}
