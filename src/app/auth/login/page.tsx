import React from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = {
  title: "Sign In",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ redirectTo?: string; error?: string }>;
}) {
  const params = await searchParams;

  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
        Member Access
      </p>
      <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
        Welcome back
      </h1>
      <p className="mt-2 text-sm text-[#4D5E57]">
        Sign in to connect with your local Masjid chapter and community.
      </p>

      {params.error === "auth_callback_failed" && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Your verification or reset link could not be completed. Please try
          again.
        </div>
      )}

      {params.redirectTo && (
        <div className="mt-4 rounded-xl border border-[#C6A66A]/40 bg-[#F3F1E8] px-4 py-3 text-sm text-[#183D32]">
          Please sign in (or create an account) first to continue.
        </div>
      )}

      <div className="mt-6">
        <LoginForm redirectTo={params.redirectTo} />
      </div>

      <p className="mt-6 text-center text-sm text-[#4D5E57]">
        New to the initiative?{" "}
        <Link
          href={
            params.redirectTo
              ? `/auth/signup?redirectTo=${encodeURIComponent(params.redirectTo)}`
              : "/auth/signup"
          }
          className="font-semibold text-[#183D32] underline underline-offset-4 hover:text-[#263B35]"
        >
          Create a member account
        </Link>
      </p>
    </div>
  );
}
