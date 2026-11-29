import React from "react";
import { FeedSkeleton, Skeleton } from "@/components/ui/Skeleton";

export default function PostDetailLoading() {
  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 space-y-6">
        <Skeleton className="h-5 w-40" />
        <FeedSkeleton />
      </div>
    </div>
  );
}
