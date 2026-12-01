import React from "react";
import { Skeleton } from "@/components/ui/Skeleton";

export default function MasjidDetailLoading() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8 space-y-8">
      <Skeleton className="h-4 w-36" />
      <Skeleton className="h-64 w-full rounded-3xl" />
    </div>
  );
}
