import React from "react";
import { CardSkeleton, Skeleton } from "@/components/ui/Skeleton";

export default function EventDetailLoading() {
  return (
    <div className="py-10 sm:py-16">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-8">
        <Skeleton className="h-5 w-32" />
        <div className="grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-4">
            <Skeleton className="aspect-[16/9] w-full rounded-3xl" />
            <Skeleton className="h-10 w-3/4" />
            <Skeleton className="h-32 w-full" />
          </div>
          <div className="lg:col-span-5">
            <CardSkeleton />
          </div>
        </div>
      </div>
    </div>
  );
}
