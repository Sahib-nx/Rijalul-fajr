import React from "react";
import { FeedSkeleton } from "@/components/ui/Skeleton";

export default function CommunityLoading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8 space-y-6">
      <div className="h-10 w-64 animate-pulse rounded-xl bg-[#DCE6DE]/60" />
      <FeedSkeleton />
    </div>
  );
}
