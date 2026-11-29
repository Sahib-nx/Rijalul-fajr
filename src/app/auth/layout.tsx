import React from "react";
import Link from "next/link";
import { Sunrise, ArrowLeft } from "lucide-react";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col justify-center bg-[#F3F1E8] px-4 py-12 sm:px-6">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32] transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to home
          </Link>
          <Link href="/" className="inline-flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#183D32] text-[#C6A66A]">
              <Sunrise className="h-4 w-4" />
            </span>
            <span className="font-serif text-base font-semibold text-[#183D32]">
              Rijāl al-Fajr Kashmir
            </span>
          </Link>
        </div>

        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6 sm:p-8 shadow-[0_6px_28px_-8px_rgba(24,61,50,0.08)]">
          {children}
        </div>
      </div>
    </div>
  );
}
