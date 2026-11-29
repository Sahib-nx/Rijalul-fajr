"use client";

import React from "react";
import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function AdminError({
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
      title="Unable to load administration view"
      homeHref="/admin"
      homeLabel="Admin Overview"
    />
  );
}
