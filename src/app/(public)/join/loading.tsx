import React from "react";
import { CardSkeleton, Skeleton } from "@/components/ui/Skeleton";

export default function JoinLoading() {
  return (
    <div className="py-12 sm:py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-72" />
            <Skeleton className="h-16 w-full" />
            <CardSkeleton />
            <CardSkeleton />
          </div>
          <div className="lg:col-span-7">
            <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-9 space-y-5">
              <Skeleton className="h-11 w-full" />
              <div className="grid gap-4 sm:grid-cols-2">
                <Skeleton className="h-11 w-full" />
                <Skeleton className="h-11 w-full" />
              </div>
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-11 w-44" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
