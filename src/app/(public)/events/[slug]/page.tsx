import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { ArrowLeft, Calendar, Clock, MapPin, Building2 } from "lucide-react";
import { getEventBySlug } from "@/lib/data/public";
import { Badge } from "@/components/ui/Badge";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";
import { EventRegistrationForm } from "@/components/public/EventRegistrationForm";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const event = await getEventBySlug(slug);
  if (!event) return { title: "Event Not Found" };
  return {
    title: event.title,
    description: event.summary,
  };
}

export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const event = await getEventBySlug(slug);

  if (!event) {
    notFound();
  }

  const start = new Date(event.starts_at);
  const end = event.ends_at ? new Date(event.ends_at) : null;
  const isPast = event.isPast;

  const dateText = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(start);

  const timeText = new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  }).format(start);

  const endTimeText = end
    ? new Intl.DateTimeFormat("en-IN", {
        hour: "numeric",
        minute: "2-digit",
      }).format(end)
    : null;

  const eventJsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: event.title,
    description: event.summary,
    startDate: event.starts_at,
    ...(event.ends_at ? { endDate: event.ends_at } : {}),
    location: {
      "@type": "Place",
      name: event.location_summary,
    },
    organizer: event.chapter
      ? {
          "@type": "Organization",
          name: event.chapter.name,
        }
      : {
          "@type": "Organization",
          name: "Rijāl al-Fajr Kashmir",
        },
  };

  return (
    <div className="py-10 sm:py-16">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(eventJsonLd) }}
      />
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-8">
        {event.isPreview && <DevPreviewBanner context="this event page" />}
        <Link
          href="/events"
          className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to all events
        </Link>

        <div className="grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-7 rounded-3xl border border-[#183D32]/12 bg-white overflow-hidden">
            {event.cover_image_url && (
              <div className="relative aspect-[16/9] w-full bg-[#F3F1E8]">
                <Image
                  src={event.cover_image_url}
                  alt={event.title}
                  fill
                  sizes="(max-width: 1024px) 100vw, 600px"
                  unoptimized={event.cover_image_url.startsWith("http")}
                  className="object-cover"
                />
              </div>
            )}
            <div className="p-7 sm:p-9 space-y-6">
              <div className="flex flex-wrap gap-2">
                <Badge tone={isPast ? "neutral" : "gold"}>
                  {isPast ? "Past Event" : "Upcoming Event"}
                </Badge>
                {event.chapter && (
                  <Link href={`/chapters/${event.chapter.slug}`}>
                    <Badge tone="sage">{event.chapter.name}</Badge>
                  </Link>
                )}
              </div>

              <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#183D32]">
                {event.title}
              </h1>

              <div className="space-y-2.5 rounded-2xl bg-[#F3F1E8]/75 p-4 text-sm text-[#263B35]">
                <p className="flex items-center gap-2.5">
                  <Calendar className="h-4 w-4 text-[#C6A66A]" />
                  <span>{dateText}</span>
                </p>
                <p className="flex items-center gap-2.5">
                  <Clock className="h-4 w-4 text-[#C6A66A]" />
                  <span>
                    {timeText}
                    {endTimeText ? ` – ${endTimeText}` : ""}
                  </span>
                </p>
                <p className="flex items-center gap-2.5">
                  <MapPin className="h-4 w-4 text-[#C6A66A]" />
                  <span>{event.location_summary}</span>
                </p>
                {event.chapter && (
                  <p className="flex items-center gap-2.5">
                    <Building2 className="h-4 w-4 text-[#C6A66A]" />
                    <span>
                      Organised by{" "}
                      <Link
                        href={`/chapters/${event.chapter.slug}`}
                        className="font-semibold underline underline-offset-4"
                      >
                        {event.chapter.name}
                      </Link>{" "}
                      ({event.chapter.district})
                    </span>
                  </p>
                )}
              </div>

              <div className="space-y-3 text-sm sm:text-base leading-relaxed text-[#263B35] whitespace-pre-line">
                {event.description}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-7 sticky top-24">
              {event.isPreview ? (
                <div className="space-y-2">
                  <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                    Registration Preview
                  </h2>
                  <p className="text-sm text-[#4D5E57] leading-relaxed">
                    This is a sample preview event. Registration opens on live
                    published events once Supabase migrations are applied.
                  </p>
                </div>
              ) : event.registration_required && !isPast ? (
                <>
                  <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                    Event Registration
                  </h2>
                  <p className="mt-1.5 text-xs text-[#4D5E57] mb-5">
                    Registration helps local coordinators prepare welcoming
                    space responsibly.
                  </p>
                  <EventRegistrationForm eventId={event.id} />
                </>
              ) : (
                <div className="space-y-3">
                  <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                    {isPast ? "Event Concluded" : "Open Attendance"}
                  </h2>
                  <p className="text-sm text-[#4D5E57] leading-relaxed">
                    {isPast
                      ? "This gathering has already taken place. Explore upcoming events or local chapter updates."
                      : "No advance registration is required for this gathering. You are warmly welcome to attend with family."}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
