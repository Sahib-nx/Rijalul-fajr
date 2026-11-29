"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";

export function RouteErrorFallback({
  error,
  reset,
  title = "Something interrupted this page",
  homeHref = "/",
  homeLabel = "Return Home",
}: {
  error: Error & { digest?: string };
  reset: () => void;
  title?: string;
  homeHref?: string;
  homeLabel?: string;
}) {
  useEffect(() => {
    console.error("Route error boundary caught:", error);
  }, [error]);

  return (
    <div className="py-16 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-xl rounded-3xl border border-[#183D32]/15 bg-white p-8 text-center shadow-xs space-y-5">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-[#8B2E2E]">
          <AlertCircle className="h-6 w-6" />
        </div>
        <div className="space-y-2">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            {title}
          </h2>
          <p className="text-sm text-[#4D5E57] leading-relaxed">
            A temporary network or server issue occurred while loading live
            data. Please check your internet connection and try again.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button type="button" onClick={reset} size="md">
            <RefreshCw className="h-4 w-4" />
            Try Again
          </Button>
          <Link
            href={homeHref}
            className="inline-flex items-center justify-center rounded-xl border border-[#183D32]/25 px-5 py-2.5 text-sm font-medium text-[#183D32] hover:bg-[#DCE6DE]/50 transition"
          >
            {homeLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
