"use client";

import React, { useActionState, useState } from "react";
import { signupAction, type AuthActionResult } from "@/app/auth/actions";
import { Button } from "@/components/ui/Button";
import {
  FieldHint,
  FieldLabel,
  SelectInput,
  TextInput,
} from "@/components/ui/FormFields";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import { ShieldCheck } from "lucide-react";

const initialState: AuthActionResult = {};

export function SignupForm({ redirectTo }: { redirectTo?: string }) {
  const [state, action, pending] = useActionState(signupAction, initialState);
  const [isMinorManaged, setIsMinorManaged] = useState(false);

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="redirectTo" value={redirectTo ?? "/community"} />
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
          className="rounded-xl border border-[#183D32]/20 bg-[#DCE6DE]/65 px-4 py-3 text-sm text-[#183D32]"
        >
          {state.success}
        </div>
      )}

      <div>
        <FieldLabel htmlFor="displayName" required>
          Display name
        </FieldLabel>
        <TextInput
          id="displayName"
          name="displayName"
          type="text"
          required
          maxLength={60}
          placeholder="How your name appears in the community"
        />
        <FieldHint>
          For youth-managed accounts, public views automatically mask full
          names for safeguarding.
        </FieldHint>
      </div>

      <div>
        <FieldLabel htmlFor="district" required>
          District in Kashmir
        </FieldLabel>
        <SelectInput id="district" name="district" required defaultValue="">
          <option value="" disabled>
            Select your district
          </option>
          {KASHMIR_DISTRICTS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </SelectInput>
      </div>

      <div>
        <FieldLabel htmlFor="email" required>
          Email address
        </FieldLabel>
        <TextInput
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
        />
      </div>

      <div>
        <FieldLabel htmlFor="password" required>
          Password
        </FieldLabel>
        <TextInput
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          placeholder="At least 8 characters with letters and numbers"
        />
      </div>

      <div className="rounded-2xl border border-[#183D32]/15 bg-[#F3F1E8]/80 p-4 space-y-3">
        <div className="flex items-start gap-3">
          <input
            id="isMinorManaged"
            name="isMinorManaged"
            type="checkbox"
            checked={isMinorManaged}
            onChange={(e) => setIsMinorManaged(e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-[#183D32]/30 text-[#183D32] focus:ring-[#C6A66A]"
          />
          <label
            htmlFor="isMinorManaged"
            className="text-sm font-medium text-[#183D32] cursor-pointer"
          >
            This account is managed by a parent or guardian for a youth
            participant (under 18)
          </label>
        </div>

        <div className="flex items-start gap-2 text-xs text-[#4D5E57]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#183D32] mt-0.5" />
          <span>
            Rijāl al-Fajr Kashmir protects children and teenagers: private
            contact details and full names are never publicly exposed.
          </span>
        </div>

        {isMinorManaged && (
          <div className="space-y-3 pt-2 border-t border-[#183D32]/10">
            <div>
              <FieldLabel htmlFor="guardianName" required>
                Parent or Guardian Full Name
              </FieldLabel>
              <TextInput
                id="guardianName"
                name="guardianName"
                type="text"
                required={isMinorManaged}
                placeholder="Parent or legal guardian name"
              />
            </div>
            <div className="flex items-start gap-2.5">
              <input
                id="guardianConsentConfirmed"
                name="guardianConsentConfirmed"
                type="checkbox"
                required={isMinorManaged}
                className="mt-1 h-4 w-4 rounded border-[#183D32]/30 text-[#183D32]"
              />
              <label
                htmlFor="guardianConsentConfirmed"
                className="text-xs text-[#263B35] leading-relaxed cursor-pointer"
              >
                I confirm that I am the parent or legal guardian overseeing this
                account and consent to supervised participation.
              </label>
            </div>
          </div>
        )}
      </div>

      <Button type="submit" loading={pending} className="w-full" size="lg">
        Create Member Account
      </Button>
    </form>
  );
}
