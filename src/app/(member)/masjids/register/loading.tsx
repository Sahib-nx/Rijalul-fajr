import React from "react";
import { Skeleton } from "@/components/ui/Skeleton";

export default function RegisterMasjidLoading() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8 space-y-6">
      <Skeleton className="h-4 w-36" />
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-5 w-full max-w-xl" />
      <Skeleton className="h-96 w-full rounded-3xl" />
    </div>
  );
}
