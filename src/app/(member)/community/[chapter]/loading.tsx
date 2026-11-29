import React from "react";
import { FeedSkeleton } from "@/components/ui/Skeleton";

export default function ChapterCommunityLoading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8 space-y-6">
      <div className="h-4 w-40 animate-pulse rounded-lg bg-[#DCE6DE]/60" />
      <div className="h-36 animate-pulse rounded-3xl border border-[#183D32]/10 bg-white" />
      <FeedSkeleton />
    </div>
  );
}
