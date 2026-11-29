import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { getAdminMembers } from "@/lib/data/admin";
import { MembersManager } from "@/components/admin/MembersManager";
import { EmptyState } from "@/components/ui/EmptyState";

export const metadata: Metadata = {
  title: "Member Management",
};

export default async function AdminMembersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; role?: string; status?: string }>;
}) {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/members"
  );
  const sp = await searchParams;
  const members = await getAdminMembers({
    search: sp.q,
    role: sp.role,
    status: sp.status,
  });

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
          Access &amp; Roles
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
          Member Management
        </h1>
        <p className="mt-1 text-sm text-[#4D5E57]">
          Search and filter community members. Only Super Admins may assign
          roles or suspend accounts.
        </p>
      </div>

      <form
        method="get"
        className="grid gap-3 sm:grid-cols-12 rounded-2xl border border-[#183D32]/12 bg-white p-4"
      >
        <input
          type="text"
          name="q"
          defaultValue={sp.q ?? ""}
          placeholder="Search by display name or district..."
          className="sm:col-span-5 rounded-xl border border-[#183D32]/15 px-3.5 py-2 text-sm"
        />
        <select
          name="role"
          defaultValue={sp.role ?? ""}
          aria-label="Filter by role"
          className="sm:col-span-3 rounded-xl border border-[#183D32]/15 bg-white px-3 py-2 text-sm"
        >
          <option value="">All Roles</option>
          <option value="member">Member</option>
          <option value="chapter_coordinator">Chapter Coordinator</option>
          <option value="moderator">Moderator</option>
          <option value="super_admin">Super Admin</option>
        </select>
        <select
          name="status"
          defaultValue={sp.status ?? ""}
          aria-label="Filter by status"
          className="sm:col-span-2 rounded-xl border border-[#183D32]/15 bg-white px-3 py-2 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="active">Active</option>
          <option value="pending">Pending</option>
          <option value="suspended">Suspended</option>
        </select>
        <div className="sm:col-span-2 flex gap-2">
          <button
            type="submit"
            className="flex-1 rounded-xl bg-[#183D32] px-4 py-2 text-sm font-medium text-white cursor-pointer"
          >
            Filter
          </button>
          {(sp.q || sp.role || sp.status) && (
            <Link
              href="/admin/members"
              className="rounded-xl border border-[#183D32]/20 px-3 py-2 text-xs font-medium text-[#183D32] flex items-center"
            >
              Reset
            </Link>
          )}
        </div>
      </form>

      {members.length === 0 ? (
        <EmptyState
          title="No members found"
          description="Registered members matching your filters will appear here."
        />
      ) : (
        <MembersManager
          members={members}
          isSuperAdmin={session.profile.role === "super_admin"}
          currentUserId={session.userId}
        />
      )}
    </div>
  );
}
