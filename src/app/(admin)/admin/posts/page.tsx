import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import {
  getAdminCommentsAndHistory,
  getAdminPostsForModeration,
} from "@/lib/data/admin";
import { PostModerationQueue } from "@/components/admin/PostModerationQueue";
import {
  AdminCommentsModeration,
  ModerationHistoryTable,
} from "@/components/admin/ModerationCommentsAndHistory";

export const metadata: Metadata = {
  title: "Moderation Queue",
};

const TABS = [
  { key: "pending", label: "Pending Posts" },
  { key: "approved", label: "Approved Posts" },
  { key: "rejected", label: "Rejected Posts" },
  { key: "removed", label: "Removed Posts" },
  { key: "comments", label: "Comments Review" },
  { key: "history", label: "Moderation History" },
] as const;

export default async function AdminPostsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  await requireRole(["moderator", "super_admin"], "/admin/posts");
  const sp = await searchParams;
  const activeTab = TABS.some((t) => t.key === sp.status)
    ? (sp.status as (typeof TABS)[number]["key"])
    : "pending";

  const isPostTab =
    activeTab === "pending" ||
    activeTab === "approved" ||
    activeTab === "rejected" ||
    activeTab === "removed";

  const posts = isPostTab
    ? await getAdminPostsForModeration(activeTab)
    : [];
  const { comments, history } = !isPostTab
    ? await getAdminCommentsAndHistory()
    : { comments: [], history: [] };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Content &amp; Safeguarding
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Moderation Queue
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          Review pending submissions, inspect uploaded photographs, moderate
          comments, and audit moderation history.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/admin/posts?status=${t.key}`}
            className={`rounded-full px-4 py-2 text-xs font-medium transition ${
              activeTab === t.key
                ? "bg-[#183D32] text-white"
                : "bg-white border border-[#183D32]/15 text-[#263B35] hover:bg-[#DCE6DE]/40"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {isPostTab && (
        <PostModerationQueue posts={posts} activeStatus={activeTab} />
      )}
      {activeTab === "comments" && (
        <AdminCommentsModeration comments={comments} />
      )}
      {activeTab === "history" && (
        <ModerationHistoryTable history={history} />
      )}
    </div>
  );
}
