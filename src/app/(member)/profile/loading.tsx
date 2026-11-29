import React from "react";
import { CardSkeleton, FeedSkeleton, Skeleton } from "@/components/ui/Skeleton";

export default function ProfileLoading() {
  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 space-y-4">
          <div className="flex gap-2">
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-6 w-28 rounded-full" />
          </div>
          <Skeleton className="h-9 w-56" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <Skeleton className="h-20 w-full rounded-2xl" />
        <FeedSkeleton />
      </div>
    </div>
  );
}
