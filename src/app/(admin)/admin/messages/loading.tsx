import React from "react";

export default function AdminMessagesLoading() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="h-3 w-40 animate-pulse rounded bg-[#DCE6DE]" />
        <div className="h-8 w-56 animate-pulse rounded-lg bg-[#DCE6DE]" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div
            key={idx}
            className="h-24 animate-pulse rounded-2xl border border-[#183D32]/10 bg-white p-5"
          />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 h-96 animate-pulse rounded-2xl border border-[#183D32]/10 bg-white" />
        <div className="lg:col-span-7 h-96 animate-pulse rounded-2xl border border-[#183D32]/10 bg-white" />
      </div>
    </div>
  );
}
