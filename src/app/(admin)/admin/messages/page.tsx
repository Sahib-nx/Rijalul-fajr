import React from "react";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/session";
import { getAdminContactMessages } from "@/lib/data/admin";
import { ContactMessagesManager } from "@/components/admin/ContactMessagesManager";

export const metadata: Metadata = {
  title: "Contact Messages",
};

export default async function AdminMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  await requireRole(["moderator", "super_admin"], "/admin/messages");
  const [params, data] = await Promise.all([
    searchParams,
    getAdminContactMessages(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Communications &amp; Safeguarding
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Contact Messages
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          Review visitor enquiries, manage unread status, and send audited email
          replies from the Stewardship Console.
        </p>
      </div>

      <ContactMessagesManager
        initialMessages={data.messages}
        initialTotalCount={data.totalCount}
        initialSelectedId={params.id}
        schemaReady={data.schemaReady}
        emailConfigured={data.emailConfigured}
        missingEmailVars={data.missingEmailVars}
      />
    </div>
  );
}
