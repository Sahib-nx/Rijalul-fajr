"use client";

import React, { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  submitJoinRequestAction,
  type PublicFormState,
} from "@/app/(public)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import {
  FieldHint,
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import type { Chapter, JoinRequestType } from "@/lib/types/database";
import { ShieldCheck } from "lucide-react";

const initialState: PublicFormState = {};

export function JoinForm({
  chapters,
  initialType = "general_member",
  initialChapterId = "",
  defaultName = "",
  defaultEmail = "",
  defaultDistrict = "",
  existingChapterName = null,
  hasPendingChapterRequest = false,
}: {
  chapters: Chapter[];
  initialType?: JoinRequestType;
  initialChapterId?: string;
  defaultName?: string;
  defaultEmail?: string;
  defaultDistrict?: string;
  existingChapterName?: string | null;
  hasPendingChapterRequest?: boolean;
}) {
  const chapterJoinClosed = Boolean(existingChapterName) || hasPendingChapterRequest;
  const safeInitialType =
    chapterJoinClosed && initialType === "general_member"
      ? "volunteer"
      : initialType;

  const [state, action, pending] = useActionState(
    submitJoinRequestAction,
    initialState
  );
  const router = useRouter();
  const [requestType, setRequestType] = useState<JoinRequestType>(safeInitialType);
  const formRef = useRef<HTMLFormElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (state.success) {
      toast({ title: "Application submitted", description: state.success, type: "success" });
      formRef.current?.reset();
      router.refresh();
    } else if (state.error) {
      toast({ title: "Please review your form", description: state.error, type: "error" });
    }
  }, [state, toast, router]);

  return (
    <form ref={formRef} action={action} className="space-y-6">
      {state.error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {state.error}
        </div>
      )}
      {state.success && (
        <div
          role="status"
          className="rounded-xl border border-[#183D32]/20 bg-[#DCE6DE]/75 px-4 py-4 text-sm font-medium text-[#183D32] space-y-2"
        >
          <p>{state.success}</p>
          <Link
            href="/settings#applications"
            className="inline-block text-xs font-semibold underline underline-offset-4 hover:text-[#263B35]"
          >
            View application status in Settings →
          </Link>
        </div>
      )}

      {chapterJoinClosed && (
        <div className="rounded-xl border border-[#C6A66A]/45 bg-[#F3F1E8] px-4 py-3 text-xs text-[#183D32] leading-relaxed space-y-1.5">
          <p className="font-semibold">
            {existingChapterName
              ? `You are already a member of ${existingChapterName}.`
              : "You already have a pending chapter membership request."}
          </p>
          <p className="text-[#4D5E57]">
            Members can belong to only one chapter at a time, so local chapter
            membership applications are currently closed for your account.{" "}
            {existingChapterName ? (
              <>
                To switch chapters,{" "}
                <Link
                  href="/profile"
                  className="font-semibold text-[#183D32] underline underline-offset-4"
                >
                  leave your current chapter in Profile
                </Link>{" "}
                first.{" "}
              </>
            ) : (
              <>
                <Link
                  href="/settings#applications"
                  className="font-semibold text-[#183D32] underline underline-offset-4"
                >
                  View your request status in Settings
                </Link>
                .{" "}
              </>
            )}
            Volunteer, Parent/Guardian, and New Chapter requests remain open below.
          </p>
        </div>
      )}

      <div>
        <FieldLabel htmlFor="requestType" required>
          How would you like to participate?
        </FieldLabel>
        <SelectInput
          id="requestType"
          name="requestType"
          value={requestType}
          onChange={(e) => setRequestType(e.target.value as JoinRequestType)}
        >
          <option value="general_member" disabled={chapterJoinClosed}>
            {existingChapterName
              ? "General Membership — Unavailable (already in a chapter)"
              : hasPendingChapterRequest
              ? "General Membership — Unavailable (pending application active)"
              : "General Membership — Connect with a local chapter"}
          </option>
          <option value="volunteer">
            Volunteer Interest — Help organise dawn gatherings
          </option>
          <option value="parent_guardian">
            Parent / Guardian Enquiry — Enrol a child or teenager safely
          </option>
          <option value="new_chapter">
            Establish a New Local Chapter — Propose a Masjid chapter
          </option>
        </SelectInput>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="applicantName" required>
            Your full name
          </FieldLabel>
          <TextInput
            id="applicantName"
            name="applicantName"
            required
            defaultValue={defaultName}
            placeholder="Full name"
          />
        </div>
        <div>
          <FieldLabel htmlFor="email" required>
            Email address
          </FieldLabel>
          <TextInput
            id="email"
            name="email"
            type="email"
            required
            defaultValue={defaultEmail}
            placeholder="you@example.com"
          />
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="district" required>
            District in Kashmir
          </FieldLabel>
          <SelectInput id="district" name="district" required defaultValue={defaultDistrict}>
            <option value="" disabled>
              Select district
            </option>
            {KASHMIR_DISTRICTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </SelectInput>
        </div>

        <div>
          <FieldLabel htmlFor="area" required>
            Locality / Town / Mohalla
          </FieldLabel>
          <TextInput
            id="area"
            name="area"
            required
            placeholder="e.g., Soura, Sopore, Pampore"
          />
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="phone">Phone (optional)</FieldLabel>
          <TextInput
            id="phone"
            name="phone"
            type="tel"
            placeholder="Optional coordinator contact number"
          />
          <FieldHint>
            Used solely by authorised coordinators; never shown publicly.
          </FieldHint>
        </div>

        {requestType !== "new_chapter" && (
          <div>
            <FieldLabel htmlFor="chapterId">Preferred Chapter</FieldLabel>
            <SelectInput
              id="chapterId"
              name="chapterId"
              defaultValue={initialChapterId}
            >
              <option value="">Not sure yet / Closest Masjid</option>
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.district})
                </option>
              ))}
            </SelectInput>
          </div>
        )}
      </div>

      {requestType === "new_chapter" && (
        <div>
          <FieldLabel htmlFor="proposedChapterName" required>
            Proposed Chapter / Masjid Name
          </FieldLabel>
          <TextInput
            id="proposedChapterName"
            name="proposedChapterName"
            required
            placeholder="e.g., Masjid Ibrahim — Baramulla Chapter"
          />
        </div>
      )}

      {requestType === "parent_guardian" && (
        <div className="rounded-2xl border border-[#183D32]/15 bg-[#F3F1E8] p-4 space-y-4">
          <div className="flex items-start gap-2.5 text-xs text-[#263B35]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#183D32] mt-0.5" />
            <span>
              Do not enter children&apos;s personal contact information or
              sensitive details below. A coordinator will contact you directly
              as the parent or guardian.
            </span>
          </div>
          <div>
            <FieldLabel htmlFor="guardianRelationship">
              Relationship to youth participant
            </FieldLabel>
            <TextInput
              id="guardianRelationship"
              name="guardianRelationship"
              placeholder="e.g., Father, Mother, Legal Guardian"
            />
          </div>
          <label className="flex items-start gap-2.5 text-xs text-[#183D32] cursor-pointer">
            <input
              type="checkbox"
              name="guardianConsent"
              required
              className="mt-0.5 h-4 w-4 rounded border-[#183D32]/30 text-[#183D32]"
            />
            <span>
              I confirm that I am the parent or legal guardian making this
              enquiry and oversee the child&apos;s participation.
            </span>
          </label>
        </div>
      )}

      <div>
        <FieldLabel htmlFor="notes">Additional context or questions</FieldLabel>
        <TextareaInput
          id="notes"
          name="notes"
          rows={4}
          placeholder="Tell us about your local Masjid community, availability, or questions..."
        />
      </div>

      <Button type="submit" loading={pending} size="lg" className="w-full sm:w-auto">
        Submit Application
      </Button>
    </form>
  );
}
