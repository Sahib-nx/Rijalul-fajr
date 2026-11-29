import React from "react";
import { CardSkeleton, Skeleton } from "@/components/ui/Skeleton";

export default function NotificationsLoading() {
  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="border-b border-[#183D32]/10 pb-5 space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-44" />
        </div>
        <div className="space-y-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    </div>
  );
}
