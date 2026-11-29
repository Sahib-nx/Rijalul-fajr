import React from "react";
import { CardSkeleton, Skeleton } from "@/components/ui/Skeleton";

export default function ChapterDetailLoading() {
  return (
    <div className="py-10 sm:py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 space-y-10">
        <Skeleton className="h-5 w-36" />
        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-7 sm:p-10 space-y-4">
          <div className="flex gap-2">
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-6 w-28 rounded-full" />
          </div>
          <Skeleton className="h-10 w-80" />
          <Skeleton className="h-20 w-full" />
          <div className="flex gap-3 pt-2">
            <Skeleton className="h-10 w-44" />
            <Skeleton className="h-10 w-48" />
          </div>
        </div>
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    </div>
  );
}
