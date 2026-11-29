"use client";

import React, { useState, useTransition } from "react";
import { moderateCommentAction } from "@/app/(admin)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";

export interface AdminCommentRow {
  id: string;
  post_id: string;
  content: string;
  status: string;
  created_at: string;
  author_name: string;
  post_excerpt: string;
}

export interface AdminHistoryRow {
  id: string;
  action: string;
  target_table: string;
  reason: string | null;
  created_at: string;
  actor_name: string;
}

export function AdminCommentsModeration({
  comments,
}: {
  comments: AdminCommentRow[];
}) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  if (comments.length === 0) {
    return (
      <EmptyState
        title="No comments to review"
        description="Member comments on approved posts will appear here for oversight."
      />
    );
  }

  function handleDecision(commentId: string, status: "approved" | "removed") {
    startTransition(async () => {
      try {
        const res = await moderateCommentAction(
          commentId,
          status,
          status === "removed" ? "Removed by moderator review." : undefined
        );
        if (res.error) {
          toast({ title: "Error", description: res.error, type: "error" });
          return;
        }
        setConfirmRemoveId(null);
        toast({ title: `Comment ${status}`, type: "success" });
      } catch {
        setConfirmRemoveId(null);
        toast({
          title: "Connection error",
          description: "Unable to moderate comment right now.",
          type: "error",
        });
      }
    });
  }

  return (
    <>
      <DataTable<AdminCommentRow>
        rows={comments}
        rowKey={(c) => c.id}
        columns={[
          {
            key: "author",
            header: "Author",
            render: (c) => (
              <span className="font-semibold text-[#183D32]">
                {c.author_name}
              </span>
            ),
          },
          {
            key: "comment",
            header: "Comment & Post Context",
            render: (c) => (
              <div className="max-w-md space-y-1">
                <p className="text-xs text-[#17221E]">{c.content}</p>
                <p className="text-[11px] text-[#4D5E57] line-clamp-1">
                  On post: {c.post_excerpt}
                </p>
              </div>
            ),
          },
          {
            key: "status",
            header: "Status",
            render: (c) => (
              <Badge tone={c.status === "approved" ? "sage" : "danger"}>
                {c.status}
              </Badge>
            ),
          },
          {
            key: "actions",
            header: "Actions",
            className: "text-right",
            render: (c) =>
              c.status === "approved" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  loading={pending}
                  onClick={() => setConfirmRemoveId(c.id)}
                >
                  Remove
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={pending}
                  onClick={() => handleDecision(c.id, "approved")}
                >
                  Restore
                </Button>
              ),
          },
        ]}
      />

      <ConfirmDialog
        open={Boolean(confirmRemoveId)}
        title="Remove comment?"
        description="This hides the comment from the community feed and logs the moderation decision."
        confirmLabel="Remove Comment"
        loading={pending}
        onCancel={() => setConfirmRemoveId(null)}
        onConfirm={() => {
          if (confirmRemoveId) handleDecision(confirmRemoveId, "removed");
        }}
      />
    </>
  );
}

export function ModerationHistoryTable({
  history,
}: {
  history: AdminHistoryRow[];
}) {
  return (
    <DataTable<AdminHistoryRow>
      rows={history}
      rowKey={(h) => h.id}
      emptyMessage="No moderation actions have been logged yet."
      columns={[
        {
          key: "actor",
          header: "Moderator / Admin",
          render: (h) => (
            <span className="font-semibold text-[#183D32]">{h.actor_name}</span>
          ),
        },
        {
          key: "action",
          header: "Action",
          render: (h) => (
            <span className="rounded bg-[#F3F1E8] px-2 py-0.5 font-mono text-[11px] text-[#263B35]">
              {h.action}
            </span>
          ),
        },
        {
          key: "target",
          header: "Target",
          render: (h) => (
            <span className="text-xs text-[#4D5E57]">{h.target_table}</span>
          ),
        },
        {
          key: "reason",
          header: "Reason / Note",
          render: (h) => (
            <span className="text-xs text-[#4D5E57]">{h.reason ?? "—"}</span>
          ),
        },
        {
          key: "time",
          header: "Timestamp",
          render: (h) => (
            <span className="text-xs text-[#4D5E57]">
              {new Intl.DateTimeFormat("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
              }).format(new Date(h.created_at))}
            </span>
          ),
        },
      ]}
    />
  );
}
