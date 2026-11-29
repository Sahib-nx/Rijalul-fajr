import React from "react";
import { Skeleton } from "@/components/ui/Skeleton";

export default function CreatePostLoading() {
  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 space-y-6">
        <Skeleton className="h-5 w-36" />
        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-9 space-y-5">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-72" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-11 w-40" />
        </div>
      </div>
    </div>
  );
}
