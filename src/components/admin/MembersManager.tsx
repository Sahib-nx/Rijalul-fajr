"use client";

import React, { useState, useTransition } from "react";
import { X, ShieldCheck, User } from "lucide-react";
import type { AccountStatus, Profile, UserRole } from "@/lib/types/database";
import {
  updateMemberRoleAction,
  updateMemberStatusAction,
} from "@/app/(admin)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

export function MembersManager({
  members,
  isSuperAdmin,
  currentUserId,
}: {
  members: Profile[];
  isSuperAdmin: boolean;
  currentUserId: string;
}) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [inspectMember, setInspectMember] = useState<Profile | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState<{
    memberId: string;
    displayName: string;
  } | null>(null);

  function handleRoleChange(memberId: string, role: UserRole) {
    startTransition(async () => {
      try {
        const res = await updateMemberRoleAction(memberId, role);
        if (res.error) {
          toast({
            title: "Role update failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({ title: "Member role updated", type: "success" });
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to update member role right now.",
          type: "error",
        });
      }
    });
  }

  function executeStatusChange(memberId: string, status: AccountStatus) {
    startTransition(async () => {
      try {
        const res = await updateMemberStatusAction(memberId, status);
        if (res.error) {
          toast({
            title: "Status update failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        setConfirmSuspend(null);
        toast({ title: `Account marked ${status}`, type: "success" });
      } catch {
        setConfirmSuspend(null);
        toast({
          title: "Connection error",
          description: "Unable to update account status right now.",
          type: "error",
        });
      }
    });
  }

  const columns: DataTableColumn<Profile>[] = [
    {
      key: "member",
      header: "Member",
      render: (m) => (
        <div>
          <p className="font-semibold text-[#183D32]">{m.display_name}</p>
          <p className="text-[11px] text-[#4D5E57]">
            {(m.storage_bytes_used / (1024 * 1024)).toFixed(2)} MB used
          </p>
        </div>
      ),
    },
    {
      key: "district",
      header: "District",
      render: (m) => <span className="text-[#4D5E57]">{m.district ?? "—"}</span>,
    },
    {
      key: "safeguarding",
      header: "Safeguarding",
      render: (m) =>
        m.is_minor_managed ? (
          <Badge tone="gold">Youth Managed</Badge>
        ) : (
          <span className="text-xs text-[#4D5E57]">Adult</span>
        ),
    },
    {
      key: "role",
      header: "Role",
      render: (m) => {
        const isSelf = m.id === currentUserId;
        return isSuperAdmin ? (
          <select
            aria-label={`Role for ${m.display_name}`}
            disabled={pending || isSelf}
            value={m.role}
            onChange={(e) =>
              handleRoleChange(m.id, e.target.value as UserRole)
            }
            className="rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="member">Member</option>
            <option value="chapter_coordinator">Masjid Coordinator</option>
            <option value="moderator">Moderator</option>
            <option value="super_admin">Super Admin</option>
          </select>
        ) : (
          <Badge tone="sage">
            {m.role === "chapter_coordinator"
              ? "Masjid coordinator"
              : m.role.replace("_", " ")}
          </Badge>
        );
      },
    },
    {
      key: "status",
      header: "Status",
      render: (m) => {
        const isSelf = m.id === currentUserId;
        return isSuperAdmin ? (
          <select
            aria-label={`Status for ${m.display_name}`}
            disabled={pending || isSelf}
            value={m.status}
            onChange={(e) => {
              const nextStatus = e.target.value as AccountStatus;
              if (nextStatus === "suspended") {
                setConfirmSuspend({
                  memberId: m.id,
                  displayName: m.display_name,
                });
              } else {
                executeStatusChange(m.id, nextStatus);
              }
            }}
            className="rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="active">Active</option>
            <option value="pending">Pending</option>
            <option value="suspended">Suspended</option>
          </select>
        ) : (
          <Badge tone={m.status === "active" ? "sage" : "danger"}>
            {m.status}
          </Badge>
        );
      },
    },
    {
      key: "details",
      header: "Details",
      className: "text-right",
      render: (m) => (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setInspectMember(m)}
        >
          View
        </Button>
      ),
    },
  ];

  return (
    <>
      <DataTable
        columns={columns}
        rows={members}
        rowKey={(m) => m.id}
        emptyMessage="No registered members match your search or filters."
      />

      {/* Member Details Modal */}
      {inspectMember && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Member details"
          onClick={() => setInspectMember(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[#183D32]/15 bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#183D32]/10 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#DCE6DE] text-[#183D32]">
                  <User className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h3 className="font-serif text-xl font-semibold text-[#183D32]">
                    {inspectMember.display_name}
                  </h3>
                  <p className="text-xs text-[#4D5E57]">
                    Joined{" "}
                    {new Intl.DateTimeFormat("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    }).format(new Date(inspectMember.created_at))}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectMember(null)}
                className="rounded-lg p-1 text-[#4D5E57] hover:bg-[#F3F1E8]"
                aria-label="Close member details"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-[#F3F1E8]/70 p-3">
                <p className="text-[#4D5E57]">Role</p>
                <p className="mt-0.5 font-semibold text-[#183D32] capitalize">
                  {inspectMember.role.replace("_", " ")}
                </p>
              </div>
              <div className="rounded-xl bg-[#F3F1E8]/70 p-3">
                <p className="text-[#4D5E57]">Account Status</p>
                <p className="mt-0.5 font-semibold text-[#183D32] capitalize">
                  {inspectMember.status}
                </p>
              </div>
              <div className="rounded-xl bg-[#F3F1E8]/70 p-3">
                <p className="text-[#4D5E57]">District &amp; Area</p>
                <p className="mt-0.5 font-semibold text-[#183D32]">
                  {[inspectMember.area, inspectMember.district]
                    .filter(Boolean)
                    .join(", ") || "Not specified"}
                </p>
              </div>
              <div className="rounded-xl bg-[#F3F1E8]/70 p-3">
                <p className="text-[#4D5E57]">Media Storage Used</p>
                <p className="mt-0.5 font-semibold text-[#183D32]">
                  {(inspectMember.storage_bytes_used / (1024 * 1024)).toFixed(2)}{" "}
                  MB
                </p>
              </div>
            </div>

            {inspectMember.is_minor_managed && (
              <div className="rounded-xl border border-[#C6A66A]/45 bg-[#C6A66A]/10 p-3.5 text-xs text-[#263B35] flex items-start gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#7C5F2A] mt-0.5" />
                <div>
                  <p className="font-semibold text-[#183D32]">
                    Guardian-Managed Youth Account
                  </p>
                  <p className="mt-0.5">
                    Guardian on record:{" "}
                    {inspectMember.guardian_name ?? "Confirmed"}
                  </p>
                </div>
              </div>
            )}

            {inspectMember.bio && (
              <div className="text-xs text-[#263B35]">
                <p className="font-semibold text-[#183D32] mb-1">Bio</p>
                <p className="leading-relaxed">{inspectMember.bio}</p>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmSuspend)}
        title="Suspend member account?"
        description={`Suspending ${confirmSuspend?.displayName ?? "this member"} will block them from posting, commenting, or accessing protected member routes. This action is logged.`}
        confirmLabel="Suspend Account"
        loading={pending}
        onCancel={() => setConfirmSuspend(null)}
        onConfirm={() => {
          if (confirmSuspend) {
            executeStatusChange(confirmSuspend.memberId, "suspended");
          }
        }}
      />
    </>
  );
}
