"use client";

import React, { useActionState, useEffect, useState } from "react";
import {
  registerForEventAction,
  type PublicFormState,
} from "@/app/(public)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import {
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";
import { ShieldCheck } from "lucide-react";

const initialState: PublicFormState = {};

export function EventRegistrationForm({ eventId }: { eventId: string }) {
  const [state, action, pending] = useActionState(
    registerForEventAction,
    initialState
  );
  const [participantType, setParticipantType] = useState<
    "adult" | "parent_for_minor"
  >("adult");
  const { toast } = useToast();

  useEffect(() => {
    if (state.success) {
      toast({ title: "Registration confirmed", description: state.success, type: "success" });
    } else if (state.error) {
      toast({ title: "Registration issue", description: state.error, type: "error" });
    }
  }, [state, toast]);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="eventId" value={eventId} />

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
          className="rounded-xl border border-[#183D32]/20 bg-[#DCE6DE]/75 px-4 py-3 text-sm font-medium text-[#183D32]"
        >
          {state.success}
        </div>
      )}

      <div>
        <FieldLabel htmlFor="participantType" required>
          Registration type
        </FieldLabel>
        <SelectInput
          id="participantType"
          name="participantType"
          value={participantType}
          onChange={(e) =>
            setParticipantType(e.target.value as "adult" | "parent_for_minor")
          }
        >
          <option value="adult">Adult participant</option>
          <option value="parent_for_minor">
            Parent / Guardian registering for a youth participant
          </option>
        </SelectInput>
      </div>

      <div>
        <FieldLabel htmlFor="registrantName" required>
          {participantType === "parent_for_minor"
            ? "Parent / Guardian name"
            : "Full name"}
        </FieldLabel>
        <TextInput
          id="registrantName"
          name="registrantName"
          required
          placeholder="Your full name"
        />
      </div>

      <div>
        <FieldLabel htmlFor="registrantEmail" required>
          Email address
        </FieldLabel>
        <TextInput
          id="registrantEmail"
          name="registrantEmail"
          type="email"
          required
          placeholder="you@example.com"
        />
      </div>

      {participantType === "parent_for_minor" && (
        <div className="rounded-xl border border-[#183D32]/15 bg-[#F3F1E8] p-3.5 space-y-2.5">
          <div className="flex items-start gap-2 text-xs text-[#263B35]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#183D32] mt-0.5" />
            <span>
              Child safeguarding: attendance lists are private to authorised
              coordinators only.
            </span>
          </div>
          <label className="flex items-start gap-2 text-xs text-[#183D32] cursor-pointer">
            <input
              type="checkbox"
              name="guardianConfirmed"
              required
              className="mt-0.5 h-4 w-4 rounded border-[#183D32]/30"
            />
            <span>
              I confirm I am the parent or legal guardian consenting to this
              supervised gathering registration.
            </span>
          </label>
        </div>
      )}

      <div>
        <FieldLabel htmlFor="notes">Notes (optional)</FieldLabel>
        <TextareaInput
          id="notes"
          name="notes"
          rows={2}
          placeholder="Optional note for event coordinators"
        />
      </div>

      <Button type="submit" loading={pending} className="w-full">
        Confirm Registration
      </Button>
    </form>
  );
}
