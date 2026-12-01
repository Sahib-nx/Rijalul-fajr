import React from "react";
import Link from "next/link";
import { Calendar, MapPin, ArrowRight } from "lucide-react";
import type { EventItem } from "@/lib/types/database";
import { Badge } from "@/components/ui/Badge";
import { SafeCommunityImage } from "@/components/community/SafeCommunityImage";

export function EventCard({
  event,
  isPast = false,
}: {
  event: EventItem;
  isPast?: boolean;
}) {
  const start = new Date(event.starts_at);
  const formattedDate = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(start);
  const formattedTime = new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  }).format(start);

  return (
    <Link
      href={`/events/${event.slug}`}
      className="group flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-[#183D32]/10 bg-white shadow-[0_2px_16px_-4px_rgba(24,61,50,0.06)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#C6A66A]/60 hover:shadow-[0_10px_28px_-8px_rgba(24,61,50,0.12)]"
    >
      <div className="min-w-0">
        {event.cover_image_url && (
          <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#F3F1E8]">
            <SafeCommunityImage
              src={event.cover_image_url}
              alt={event.title}
              sizes="(max-width: 768px) 100vw, 33vw"
              loading="lazy"
              className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          </div>
        )}

        <div className="p-6 pb-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={isPast ? "neutral" : "gold"}>
              {isPast ? "Past Gathering" : formattedDate}
            </Badge>
            {event.chapter && (
              <Badge tone="sage">{event.chapter.name}</Badge>
            )}
          </div>

          <h3 className="mt-4 break-words font-serif text-2xl font-semibold text-[#183D32]">
            {event.title}
          </h3>
          <p className="mt-2 line-clamp-2 break-words [overflow-wrap:anywhere] text-sm text-[#4D5E57] leading-relaxed">
            {event.summary}
          </p>

          <div className="mt-4 space-y-1.5 text-xs text-[#4D5E57]">
            <p className="flex items-center gap-2">
              <Calendar className="h-3.5 w-3.5 text-[#C6A66A]" />
              <span>
                {formattedDate} at {formattedTime}
              </span>
            </p>
            <p className="flex items-center gap-2">
              <MapPin className="h-3.5 w-3.5 text-[#C6A66A]" />
              <span>{event.location_summary}</span>
            </p>
          </div>
        </div>
      </div>

      <div className="m-6 mt-5 pt-4 border-t border-[#183D32]/8 flex items-center justify-between text-xs font-semibold text-[#183D32]">
        <span>
          {event.registration_required ? "Details & registration" : "View event"}
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-[#C6A66A] transition-transform group-hover:translate-x-1" />
      </div>
    </Link>
  );
}
