"use client";

import React from "react";
import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function MemberError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorFallback
      error={error}
      reset={reset}
      title="Unable to load this community page"
      homeHref="/community"
      homeLabel="Back to Community"
    />
  );
}
