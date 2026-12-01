import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col justify-center bg-[#F3F1E8] px-4 py-10 sm:px-6">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-4 flex items-center justify-start">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32] transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to home
          </Link>
        </div>

        <div className="mb-6 flex flex-col items-center text-center">
          <Link
            href="/"
            className="group flex flex-col items-center gap-2"
            aria-label="Rijāl al-Fajr Kashmir Home"
          >
            <BrandLogo
              size="auth"
              priority
              className="transition-transform duration-200 group-hover:scale-105"
            />
            <span className="font-serif text-lg font-semibold text-[#183D32]">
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
