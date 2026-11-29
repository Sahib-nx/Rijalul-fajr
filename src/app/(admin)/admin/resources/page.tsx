import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { getAdminResources } from "@/lib/data/admin";
import { ResourcesManager } from "@/components/admin/ResourcesManager";

export const metadata: Metadata = {
  title: "Resource Management",
};

export default async function AdminResourcesPage() {
  await requireRole(["moderator", "super_admin"], "/admin/resources");
  const resources = await getAdminResources();

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Knowledge Library
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Resource Management
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          Publish verified guides, articles, and educational links. Always
          verify religious citations prior to publication.
        </p>
      </div>

      <ResourcesManager resources={resources} />
    </div>
  );
}
