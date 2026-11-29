"use client";

import React, { useEffect, useState, useTransition } from "react";
import { X, Flag } from "lucide-react";
import { submitReportAction } from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import { FieldLabel, SelectInput, TextareaInput } from "@/components/ui/FormFields";

export function ReportModal({
  open,
  onClose,
  targetType,
  targetId,
}: {
  open: boolean;
  onClose: () => void;
  targetType: "post" | "comment";
  targetId: string;
}) {
  const { toast } = useToast();
  const [reasonCategory, setReasonCategory] = useState("child_safeguarding");
  const [details, setDetails] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) {
        setReasonCategory("child_safeguarding");
        setDetails("");
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, pending, onClose]);

  if (!open) return null;

  function handleSafeClose() {
    if (pending) return;
    setReasonCategory("child_safeguarding");
    setDetails("");
    onClose();
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        const res = await submitReportAction({
          targetType,
          targetId,
          reasonCategory,
          details,
        });
        if (res.error) {
          toast({ title: "Report failed", description: res.error, type: "error" });
          return;
        }
        toast({
          title: "Report submitted",
          description: "Moderators will review this item promptly.",
          type: "success",
        });
        setReasonCategory("child_safeguarding");
        setDetails("");
        onClose();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to submit report right now. Please try again.",
          type: "error",
        });
      }
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Report ${targetType}`}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#183D32]/15 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[#183D32]">
            <Flag className="h-4 w-4 text-[#8B2E2E]" />
            <h3 className="font-serif text-xl font-semibold">
              Report {targetType === "post" ? "Post" : "Comment"}
            </h3>
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={handleSafeClose}
            className="rounded-lg p-1.5 text-[#4D5E57] hover:bg-[#F3F1E8] disabled:opacity-40"
            aria-label="Close report dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <FieldLabel htmlFor="reasonCategory" required>
              Reason
            </FieldLabel>
            <SelectInput
              id="reasonCategory"
              value={reasonCategory}
              onChange={(e) => setReasonCategory(e.target.value)}
            >
              <option value="child_safeguarding">
                Child Safeguarding Concern
              </option>
              <option value="minor_privacy">
                Identifying Minor Information / Consent Concern
              </option>
              <option value="inappropriate_content">
                Inappropriate or Disrespectful Content
              </option>
              <option value="misinformation">
                Misinformation / Unverified Religious Claim
              </option>
              <option value="spam_or_commercial">
                Commercial Promotion or Spam
              </option>
              <option value="other">Other Concern</option>
            </SelectInput>
          </div>

          <div>
            <FieldLabel htmlFor="reportDetails">Details (optional)</FieldLabel>
            <TextareaInput
              id="reportDetails"
              rows={3}
              maxLength={800}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Share brief context to help moderators review..."
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={handleSafeClose}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={pending}>
              Submit Report
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
