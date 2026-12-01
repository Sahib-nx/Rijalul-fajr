"use client";

import React, { useActionState, useEffect, useMemo, useRef, useState } from "react";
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
import { Search, ShieldCheck } from "lucide-react";

const initialState: PublicFormState = {};

export function JoinForm({
  chapters: masjids,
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
  const masjidJoinClosed =
    Boolean(existingChapterName) || hasPendingChapterRequest;
  const safeInitialType: JoinRequestType =
    masjidJoinClosed && initialType === "general_member"
      ? "volunteer"
      : initialType === "new_chapter"
      ? "general_member"
      : initialType;

  const [state, action, pending] = useActionState(
    submitJoinRequestAction,
    initialState
  );
  const router = useRouter();
  const [requestType, setRequestType] = useState<JoinRequestType>(safeInitialType);
  const [masjidFilter, setMasjidFilter] = useState("");
  const [selectedMasjidId, setSelectedMasjidId] = useState(initialChapterId);
  const formRef = useRef<HTMLFormElement>(null);
  const { toast } = useToast();

  const filteredMasjids = useMemo(() => {
    const q = masjidFilter.trim().toLowerCase();
    if (!q) return masjids;
    return masjids.filter(
      (m) =>
        m.id === selectedMasjidId ||
        m.name.toLowerCase().includes(q) ||
        m.area.toLowerCase().includes(q) ||
        m.district.toLowerCase().includes(q)
    );
  }, [masjids, masjidFilter, selectedMasjidId]);

  useEffect(() => {
    if (state.success) {
      toast({
        title: "Request submitted",
        description: state.success,
        type: "success",
      });
      formRef.current?.reset();
      router.refresh();
    } else if (state.error) {
      toast({
        title: "Please review your form",
        description: state.error,
        type: "error",
      });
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
            View or manage request status in Settings →
          </Link>
        </div>
      )}

      {masjidJoinClosed && (
        <div className="rounded-xl border border-[#C6A66A]/45 bg-[#F3F1E8] px-4 py-3 text-xs text-[#183D32] leading-relaxed space-y-1.5">
          <p className="font-semibold">
            {existingChapterName
              ? `You are already a member of ${existingChapterName}.`
              : "You already have a pending Masjid membership request."}
          </p>
          <p className="text-[#4D5E57]">
            Members belong to one Masjid at a time, so new general Masjid
            membership requests are currently paused for your account.{" "}
            {existingChapterName ? (
              <>
                To switch Masjids,{" "}
                <Link
                  href="/profile"
                  className="font-semibold text-[#183D32] underline underline-offset-4"
                >
                  leave your current Masjid in Profile
                </Link>{" "}
                first.{" "}
              </>
            ) : (
              <>
                <Link
                  href="/settings#applications"
                  className="font-semibold text-[#183D32] underline underline-offset-4"
                >
                  View or cancel your pending request in Settings
                </Link>
                .{" "}
              </>
            )}
            Volunteer and Parent/Guardian requests remain open below, or you can{" "}
            <Link
              href="/masjids/register"
              className="font-semibold text-[#183D32] underline underline-offset-4"
            >
              register a new Masjid
            </Link>
            .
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
          <option value="general_member" disabled={masjidJoinClosed}>
            {existingChapterName
              ? "Join a Masjid — Unavailable (already in a Masjid)"
              : hasPendingChapterRequest
              ? "Join a Masjid — Unavailable (pending request active)"
              : "Join a Masjid — Connect with an approved local Masjid"}
          </option>
          <option value="volunteer">
            Volunteer Interest — Help organise dawn gatherings
          </option>
          <option value="parent_guardian">
            Parent / Guardian Enquiry — Enrol a child or teenager safely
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
          <SelectInput
            id="district"
            name="district"
            required
            defaultValue={defaultDistrict}
          >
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
            placeholder="Optional contact number"
          />
          <FieldHint>
            Used solely by authorised administrators; never shown publicly.
          </FieldHint>
        </div>

        <div className="space-y-2">
          <FieldLabel htmlFor="chapterId">Select Masjid</FieldLabel>
          {masjids.length > 6 && (
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#4D5E57] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Filter Masjids list by name, area, or district"
                value={masjidFilter}
                onChange={(e) => setMasjidFilter(e.target.value)}
                placeholder="Filter by Masjid, area, or district..."
                className="w-full rounded-xl border border-[#183D32]/15 bg-[#F3F1E8]/50 pl-8 pr-3 py-1.5 text-xs text-[#17221E] focus:border-[#183D32] focus:outline-none"
              />
            </div>
          )}
          <SelectInput
            id="chapterId"
            name="chapterId"
            value={selectedMasjidId}
            onChange={(e) => setSelectedMasjidId(e.target.value)}
          >
            <option value="">Not sure yet / Closest approved Masjid</option>
            {filteredMasjids.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} — {m.area}, {m.district}
              </option>
            ))}
          </SelectInput>
        </div>
      </div>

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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="submit" loading={pending} size="lg" className="w-full sm:w-auto">
          Submit Request
        </Button>
        <Link
          href="/masjids/register"
          className="text-xs font-semibold text-[#183D32] underline underline-offset-4 hover:text-[#263B35]"
        >
          Need to register a new Masjid instead? →
        </Link>
      </div>
    </form>
  );
}
