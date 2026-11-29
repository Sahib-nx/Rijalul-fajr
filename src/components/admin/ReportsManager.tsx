"use client";

import React, { useState, useTransition } from "react";
import { resolveReportAction } from "@/app/(admin)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { ReportItem } from "@/lib/types/database";

type EnrichedReport = ReportItem & {
  post_excerpt?: string | null;
  comment_excerpt?: string | null;
  reporter_name?: string;
};

export function ReportsManager({ reports }: { reports: EnrichedReport[] }) {
  const { toast } = useToast();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const [confirmRemove, setConfirmRemove] = useState<{
    reportId: string;
    targetType: string;
  } | null>(null);

  if (reports.length === 0) {
    return (
      <EmptyState
        title="No community reports"
        description="Submitted post and comment reports appear here for moderator resolution."
      />
    );
  }

  function handleAction(
    reportId: string,
    status: "resolved" | "dismissed",
    removeTargetContent: boolean
  ) {
    startTransition(async () => {
      try {
        const res = await resolveReportAction({
          reportId,
          status,
          resolutionNote: notes[reportId] ?? "",
          removeTargetContent,
        });
        if (res.error) {
          toast({ title: "Error", description: res.error, type: "error" });
          return;
        }
        setConfirmRemove(null);
        toast({ title: `Report ${status}`, type: "success" });
      } catch {
        setConfirmRemove(null);
        toast({
          title: "Connection error",
          description: "Unable to resolve report right now.",
          type: "error",
        });
      }
    });
  }

  return (
    <div className="space-y-4">
      {reports.map((r) => (
        <div
          key={r.id}
          className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={r.status === "open" ? "danger" : "sage"}>
                {r.status.toUpperCase()}
              </Badge>
              <Badge tone="gold">{r.reason_category.replace("_", " ")}</Badge>
              <span className="text-xs text-[#4D5E57]">
                Target: {r.target_type} · Reported by {r.reporter_name}
              </span>
            </div>
            <span className="text-xs text-[#4D5E57]">
              {new Intl.DateTimeFormat("en-IN", {
                day: "numeric",
                month: "short",
              }).format(new Date(r.created_at))}
            </span>
          </div>

          {(r.post_excerpt || r.comment_excerpt) && (
            <div className="rounded-xl bg-[#F3F1E8] p-3.5 text-xs text-[#263B35]">
              <strong>Reported content:</strong>{" "}
              {r.post_excerpt ?? r.comment_excerpt}
            </div>
          )}

          {r.details && (
            <p className="text-xs text-[#4D5E57]">
              <strong>Reporter note:</strong> {r.details}
            </p>
          )}

          {r.status === "open" || r.status === "under_review" ? (
            <div className="pt-2 space-y-2.5">
              <input
                type="text"
                value={notes[r.id] ?? ""}
                onChange={(e) =>
                  setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                }
                placeholder="Administrative decision note..."
                className="w-full rounded-xl border border-[#183D32]/15 px-3.5 py-2 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  loading={pending}
                  onClick={() =>
                    setConfirmRemove({
                      reportId: r.id,
                      targetType: r.target_type,
                    })
                  }
                >
                  Remove Content &amp; Resolve
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={pending}
                  onClick={() => handleAction(r.id, "resolved", false)}
                >
                  Resolve Without Removing
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  loading={pending}
                  onClick={() => handleAction(r.id, "dismissed", false)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ) : (
            r.resolution_note && (
              <p className="text-xs text-[#4D5E57]">
                <strong>Decision:</strong> {r.resolution_note}
              </p>
            )
          )}
        </div>
      ))}

      <ConfirmDialog
        open={Boolean(confirmRemove)}
        title={`Remove reported ${confirmRemove?.targetType ?? "content"}?`}
        description="This will remove the reported content from public view, purge any associated post media, and record your administrative decision."
        confirmLabel="Remove & Resolve"
        loading={pending}
        onCancel={() => setConfirmRemove(null)}
        onConfirm={() => {
          if (confirmRemove) {
            handleAction(confirmRemove.reportId, "resolved", true);
          }
        }}
      />
    </div>
  );
}
