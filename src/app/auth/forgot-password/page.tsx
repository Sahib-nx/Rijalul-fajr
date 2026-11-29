"use client";

import React, { useActionState } from "react";
import Link from "next/link";
import {
  requestPasswordResetAction,
  type AuthActionResult,
} from "@/app/auth/actions";
import { Button } from "@/components/ui/Button";
import { FieldLabel, TextInput } from "@/components/ui/FormFields";

const initialState: AuthActionResult = {};

export default function ForgotPasswordPage() {
  const [state, action, pending] = useActionState(
    requestPasswordResetAction,
    initialState
  );

  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
        Account Recovery
      </p>
      <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
        Reset password
      </h1>
      <p className="mt-2 text-sm text-[#4D5E57]">
        Enter your email address and we will send a secure reset link.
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
        {state.success && (
          <div
            role="status"
            className="rounded-xl border border-[#183D32]/20 bg-[#DCE6DE]/65 px-4 py-3 text-sm text-[#183D32]"
          >
            {state.success}
          </div>
        )}

        <div>
          <FieldLabel htmlFor="email" required>
            Email address
          </FieldLabel>
          <TextInput
            id="email"
            name="email"
            type="email"
            required
            placeholder="you@example.com"
          />
        </div>

        <Button type="submit" loading={pending} className="w-full" size="lg">
          Send Reset Link
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-[#4D5E57]">
        Remembered your password?{" "}
        <Link
          href="/auth/login"
          className="font-semibold text-[#183D32] underline underline-offset-4"
        >
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
