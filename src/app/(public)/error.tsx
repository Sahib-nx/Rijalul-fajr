"use client";

import React from "react";
import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function PublicError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteErrorFallback error={error} reset={reset} />;
}
