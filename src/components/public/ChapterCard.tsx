import React from "react";
import Link from "next/link";
import { MapPin, ArrowUpRight } from "lucide-react";
import type { Chapter } from "@/lib/types/database";
import { Badge } from "@/components/ui/Badge";

export function ChapterCard({
  chapter,
  isJoined = false,
}: {
  chapter: Chapter;
  isJoined?: boolean;
}) {
  return (
    <Link
      href={`/chapters/${chapter.slug}`}
      className="group flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-[#183D32]/10 bg-white p-6 shadow-[0_2px_16px_-4px_rgba(24,61,50,0.06)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#C6A66A]/60 hover:shadow-[0_10px_28px_-8px_rgba(24,61,50,0.12)]"
    >
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="sage">{chapter.district}</Badge>
            {isJoined && <Badge tone="gold">Joined ✓</Badge>}
          </div>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-[#4D5E57] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#183D32]" />
        </div>
        <h3 className="mt-4 break-words font-serif text-2xl font-semibold text-[#183D32] group-hover:text-[#263B35]">
          {chapter.name}
        </h3>
        <p className="mt-1.5 flex items-center gap-1.5 break-words text-xs font-medium text-[#4D5E57]">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-[#C6A66A]" />
          <span className="min-w-0 break-words">{chapter.area}</span>
        </p>
        <p className="mt-3 line-clamp-3 break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-[#4D5E57]">
          {chapter.description}
        </p>
      </div>

      <div className="mt-5 pt-4 border-t border-[#183D32]/8 flex items-center justify-between text-xs font-semibold text-[#183D32]">
        <span>View chapter details</span>
        <span className="text-[#C6A66A]">→</span>
      </div>
    </Link>
  );
}
