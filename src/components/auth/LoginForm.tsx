"use client";

import React, { useActionState } from "react";
import Link from "next/link";
import { loginAction, type AuthActionResult } from "@/app/auth/actions";
import { Button } from "@/components/ui/Button";
import { FieldLabel, TextInput } from "@/components/ui/FormFields";

const initialState: AuthActionResult = {};

export function LoginForm({ redirectTo }: { redirectTo?: string }) {
  const [state, action, pending] = useActionState(loginAction, initialState);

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
        <div className="flex items-center justify-between mb-1.5">
          <label
            htmlFor="password"
            className="block text-sm font-medium text-[#183D32]"
          >
            Password <span className="text-[#8B2E2E]">*</span>
          </label>
          <Link
            href="/auth/forgot-password"
            className="text-xs font-medium text-[#263B35] underline underline-offset-4 hover:text-[#183D32]"
          >
            Forgot password?
          </Link>
        </div>
        <TextInput
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          placeholder="••••••••"
        />
      </div>

      <Button type="submit" loading={pending} className="w-full" size="lg">
        Sign in to Community
      </Button>
    </form>
  );
}
