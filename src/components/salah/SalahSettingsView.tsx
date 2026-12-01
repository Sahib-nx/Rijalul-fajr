"use client";

import React, { useState, useTransition } from "react";
import { Download, Lock, Trash2, Globe } from "lucide-react";
import {
  deleteAllMySalahEntriesAction,
  exportMySalahEntriesAction,
} from "@/app/(member)/salah-tracker/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

export function SalahSettingsView({
  timezoneMode,
  browserTimezone,
  onChangeTimezoneMode,
  onAllDeleted,
}: {
  timezoneMode: "kashmir" | "local";
  browserTimezone: string;
  onChangeTimezoneMode: (mode: "kashmir" | "local") => void;
  onAllDeleted: () => void;
}) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  function downloadFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handleExport(format: "json" | "csv") {
    startTransition(async () => {
      const res = await exportMySalahEntriesAction();
      if (res.error || !res.entries) {
        toast({
          title: "Export failed",
          description: res.error ?? "Unable to export records.",
          type: "error",
        });
        return;
      }

      if (format === "json") {
        downloadFile(
          "salah-tracker-records.json",
          JSON.stringify(res.entries, null, 2),
          "application/json"
        );
      } else {
        const header = "prayer_date,prayer_name,status,updated_at";
        const rows = res.entries.map(
          (e) =>
            `${e.prayer_date},${e.prayer_name},${e.status},${e.updated_at}`
        );
        downloadFile(
          "salah-tracker-records.csv",
          [header, ...rows].join("\n"),
          "text/csv;charset=utf-8"
        );
      }

      toast({
        title: `Exported ${res.entries.length} record(s)`,
        type: "success",
      });
    });
  }

  function executeDeleteAll() {
    startTransition(async () => {
      const res = await deleteAllMySalahEntriesAction();
      if (res.error) {
        toast({
          title: "Deletion failed",
          description: res.error,
          type: "error",
        });
        return;
      }
      setConfirmDeleteOpen(false);
      onAllDeleted();
      toast({
        title: "All Salah records deleted",
        description: "Your tracker history has been cleared permanently.",
        type: "success",
      });
    });
  }

  return (
    <div className="space-y-6">
      {/* Privacy */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#DCE6DE] text-[#183D32]">
            <Lock className="h-4.5 w-4.5" />
          </span>
          <div>
            <h3 className="font-serif text-xl font-semibold text-[#183D32]">
              Private by Design
            </h3>
            <p className="text-xs text-[#4D5E57]">
              Personal worship accountability between you and Allah.
            </p>
          </div>
        </div>
        <ul className="space-y-1.5 text-sm text-[#263B35] list-disc pl-5">
          <li>
            Protected by PostgreSQL Row Level Security: only your authenticated
            account can read, insert, update, or delete your entries.
          </li>
          <li>
            Not visible on public profiles, community feeds, APIs, or
            administration dashboards (moderators and admins cannot view your
            Salah records).
          </li>
          <li>
            No public streaks, points, rankings, or reasons for missed prayers
            are stored.
          </li>
        </ul>
      </div>

      {/* Timezone */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F3F1E8] text-[#183D32]">
            <Globe className="h-4.5 w-4.5" />
          </span>
          <div>
            <h3 className="font-serif text-xl font-semibold text-[#183D32]">
              Date &amp; Timezone Handling
            </h3>
            <p className="text-xs text-[#4D5E57]">
              Dates are stored as exact calendar dates (YYYY-MM-DD) so UTC
              offsets never shift your day.
            </p>
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onChangeTimezoneMode("kashmir")}
            className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
              timezoneMode === "kashmir"
                ? "border-[#183D32] bg-[#DCE6DE]/45"
                : "border-[#183D32]/15 bg-white hover:bg-[#F3F1E8]/50"
            }`}
          >
            <p className="text-sm font-semibold text-[#183D32]">
              Kashmir Time (Asia/Kolkata)
            </p>
            <p className="mt-0.5 text-xs text-[#4D5E57]">
              Recommended default across Jammu &amp; Kashmir.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onChangeTimezoneMode("local")}
            className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
              timezoneMode === "local"
                ? "border-[#183D32] bg-[#DCE6DE]/45"
                : "border-[#183D32]/15 bg-white hover:bg-[#F3F1E8]/50"
            }`}
          >
            <p className="text-sm font-semibold text-[#183D32]">
              Device Local Timezone
            </p>
            <p className="mt-0.5 text-xs text-[#4D5E57]">
              Detected: {browserTimezone || "Browser default"}
            </p>
          </button>
        </div>
      </div>

      {/* Export & Deletion */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="font-serif text-xl font-semibold text-[#183D32]">
            Your Data Controls
          </h3>
          <p className="text-xs text-[#4D5E57] mt-0.5">
            Download a personal copy of your Salah entries or erase your tracker
            history permanently.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={pending}
            onClick={() => handleExport("csv")}
          >
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={pending}
            onClick={() => handleExport("json")}
          >
            <Download className="h-4 w-4" />
            Export JSON
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={pending}
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <Trash2 className="h-4 w-4" />
            Delete All Records
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete all Salah records?"
        description="This permanently removes every Salah entry stored for your account. This action cannot be undone."
        confirmLabel="Delete All Records"
        loading={pending}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={executeDeleteAll}
      />
    </div>
  );
}
