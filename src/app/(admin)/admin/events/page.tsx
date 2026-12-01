import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { getAdminEventsAndRegistrations } from "@/lib/data/admin";
import { EventsManager } from "@/components/admin/EventsManager";

export const metadata: Metadata = {
  title: "Event Management",
};

export default async function AdminEventsPage() {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/events"
  );

  const { events, chapters, registrations } =
    await getAdminEventsAndRegistrations(session.userId, session.profile.role);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Gatherings
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Event Management
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          Schedule, publish, and view private registrations for authorised
          Masjid events.
        </p>
      </div>

      <EventsManager
        events={events}
        chapters={chapters}
        registrations={registrations}
        currentUserRole={session.profile.role}
      />
    </div>
  );
}
