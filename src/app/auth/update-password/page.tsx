"use client";

import React, { useActionState } from "react";
import {
  updatePasswordAction,
  type AuthActionResult,
} from "@/app/auth/actions";
import { Button } from "@/components/ui/Button";
import { FieldLabel, TextInput } from "@/components/ui/FormFields";

const initialState: AuthActionResult = {};

export default function UpdatePasswordPage() {
  const [state, action, pending] = useActionState(
    updatePasswordAction,
    initialState
  );

  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
        Account Security
      </p>
      <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
        Set a new password
      </h1>
      <p className="mt-2 text-sm text-[#4D5E57]">
        Choose a strong new password for your member account.
      </p>

      <form action={action} className="mt-6 space-y-5">
        {state.error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {state.error}
          </div>
        )}

        <div>
          <FieldLabel htmlFor="password" required>
            New password
          </FieldLabel>
          <TextInput
            id="password"
            name="password"
            type="password"
            required
            minLength={8}
            placeholder="At least 8 characters"
          />
        </div>

        <div>
          <FieldLabel htmlFor="confirmPassword" required>
            Confirm new password
          </FieldLabel>
          <TextInput
            id="confirmPassword"
            name="confirmPassword"
            type="password"
            required
            minLength={8}
            placeholder="Repeat your new password"
          />
        </div>

        <Button type="submit" loading={pending} className="w-full" size="lg">
          Update Password
        </Button>
      </form>
    </div>
  );
}
