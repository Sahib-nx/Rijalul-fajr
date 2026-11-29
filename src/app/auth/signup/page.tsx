import React from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { SignupForm } from "@/components/auth/SignupForm";

export const metadata: Metadata = {
  title: "Create Account",
};

export default function SignupPage() {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
        Community Registration
      </p>
      <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
        Join Rijāl al-Fajr Kashmir
      </h1>
      <p className="mt-2 text-sm text-[#4D5E57]">
        Register as a community member or parent/guardian overseeing youth
        participation.
      </p>

      <div className="mt-6">
        <SignupForm />
      </div>

      <p className="mt-6 text-center text-sm text-[#4D5E57]">
        Already have an account?{" "}
        <Link
          href="/auth/login"
          className="font-semibold text-[#183D32] underline underline-offset-4 hover:text-[#263B35]"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
