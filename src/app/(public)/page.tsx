import React from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Sunrise,
  Users,
  ShieldCheck,
  BookOpen,
  Calendar,
  MapPin,
  HeartHandshake,
  Compass,
} from "lucide-react";
import { getHomepageHighlights } from "@/lib/data/public";
import { ButtonLink } from "@/components/ui/Button";
import { SectionHeading } from "@/components/ui/Card";
import {
  GeometricDivider,
  SubtleLatticeBackdrop,
} from "@/components/ui/GeometricPattern";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";
import { ChapterCard } from "@/components/public/ChapterCard";
import { EventCard } from "@/components/public/EventCard";
import { ResourceCard } from "@/components/public/ResourceCard";
import { FadeIn } from "@/components/providers/MotionProvider";
import { Badge } from "@/components/ui/Badge";

export const revalidate = 60;

const HOME_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export default async function HomePage() {
  const { chapters, events, resources, posts, isPreview } =
    await getHomepageHighlights();

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const orgJsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Rijāl al-Fajr Kashmir",
    url: siteUrl,
    description:
      "A community-driven initiative across the Kashmir Valley encouraging children, youth, and adults to strengthen their connection with the Masjid and congregational Fajr prayer.",
    areaServed: "Kashmir Valley",
  };

  return (
    <div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(orgJsonLd) }}
      />
      {/* 1 & 2. Hero Section */}
      <section className="relative overflow-hidden bg-[#183D32] text-white">
        <div className="absolute inset-0">
          <Image
            src="/images/hero-kashmir-dawn.jpg"
            alt="A traditional Kashmiri wooden Masjid beside calm mountain waters at Fajr dawn"
            fill
            sizes="100vw"
            priority
            className="object-cover object-center opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#183D32]/82 via-[#183D32]/65 to-[#183D32]" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 py-20 sm:px-6 sm:py-28 lg:px-8 lg:py-36">
          <div className="max-w-3xl">
            <p
              className="font-arabic text-xl sm:text-2xl text-[#C6A66A] mb-3"
              dir="rtl"
            >
              رجال الفجر — كشمير
            </p>
            <p className="inline-flex items-center gap-2 rounded-full border border-[#C6A66A]/35 bg-[#263B35]/85 px-3.5 py-1 text-xs font-medium tracking-wide text-[#F3F1E8]">
              <Sunrise className="h-3.5 w-3.5 text-[#C6A66A]" />
              Across the Kashmir Valley
            </p>
            <h1 className="mt-5 font-serif text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-white leading-[1.1]">
              Returning hearts to the Masjid at dawn.
            </h1>
            <p className="mt-6 text-base sm:text-lg leading-relaxed text-[#DCE6DE] max-w-2xl">
              Rijāl al-Fajr Kashmir is a community-led initiative inspired by
              the Fajr revival movement of Algeria—encouraging children,
              teenagers, and adults across Kashmir to begin their mornings in
              peaceful congregation and purposeful brotherhood.
            </p>
            <div className="mt-8 flex flex-wrap gap-3.5">
              <Link
                href="/join"
                className="inline-flex items-center gap-2 rounded-xl bg-[#C6A66A] px-6 py-3.5 text-sm font-semibold text-[#17221E] shadow-sm transition hover:bg-[#d3b67d]"
              >
                Join the Initiative
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/chapters"
                className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-6 py-3.5 text-sm font-medium text-white backdrop-blur-xs transition hover:bg-white/20"
              >
                Explore Local Chapters
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Core Principles Ribbon (No fabricated statistics) */}
      <section className="border-b border-[#183D32]/10 bg-white/85">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: <MapPin className="h-4 w-4 text-[#C6A66A]" />,
                title: "Neighbourhood Chapters",
                sub: "Rooted in local Kashmiri Masājid",
              },
              {
                icon: <ShieldCheck className="h-4 w-4 text-[#C6A66A]" />,
                title: "Child Safeguarding",
                sub: "Parent-guided youth participation",
              },
              {
                icon: <Users className="h-4 w-4 text-[#C6A66A]" />,
                title: "Human Moderation",
                sub: "Every post & photo reviewed first",
              },
              {
                icon: <Compass className="h-4 w-4 text-[#C6A66A]" />,
                title: "Sincere & Non-Commercial",
                sub: "Focused solely on dawn fellowship",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="flex items-start gap-3 rounded-xl px-2 py-1"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#DCE6DE]/75">
                  {item.icon}
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#183D32]">
                    {item.title}
                  </p>
                  <p className="text-xs text-[#4D5E57]">{item.sub}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3 & 4. About the Initiative */}
      <section className="py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {isPreview && <DevPreviewBanner context="preview sections below" />}

          <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
            <FadeIn className="lg:col-span-6">
              <div className="relative aspect-[4/3] overflow-hidden rounded-3xl border border-[#183D32]/12 shadow-lg">
                <Image
                  src="/images/about-masjid-courtyard.jpg"
                  alt="Warm lantern glow in a carved cedar Kashmiri mosque courtyard before dawn"
                  fill
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  loading="lazy"
                  className="object-cover"
                />
              </div>
            </FadeIn>

            <FadeIn delay={0.1} className="lg:col-span-6 space-y-6">
              <SectionHeading
                eyebrow="About the Initiative"
                title="A quiet dawn rhythm rooted in the Masjid"
                description="Inspired by the Rijāl al-Fajr movement that began in Algeria, this Valley-wide community effort nurtures consistency in congregational Fajr prayer through warmth, mentorship, and local neighbourhood Masājid."
              />
              <p className="text-sm sm:text-base leading-relaxed text-[#4D5E57]">
                Rather than grand campaigns or fleeting events, the strength of
                Rijāl al-Fajr Kashmir lies in local stewardship: elders
                welcoming youth at the Masjid door, families encouraging young
                ones gently, and neighbouring districts supporting one another
                in sincerity.
              </p>
              <div className="pt-2 flex flex-wrap gap-3">
                <ButtonLink href="/about" variant="outline">
                  Read our story &amp; values
                </ButtonLink>
                <ButtonLink href="/resources" variant="ghost">
                  Beneficial resources →
                </ButtonLink>
              </div>
            </FadeIn>
          </div>
        </div>
      </section>

      <GeometricDivider className="mx-auto max-w-4xl px-4" />

      {/* 5. Mission and Vision */}
      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-6 md:grid-cols-2">
            <FadeIn className="rounded-3xl border border-[#183D32]/12 bg-white p-8 sm:p-10 shadow-xs">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
                Our Mission
              </p>
              <h3 className="mt-3 font-serif text-3xl font-semibold text-[#183D32]">
                Reviving congregational Fajr in every mohalla
              </h3>
              <p className="mt-4 text-sm sm:text-base leading-relaxed text-[#4D5E57]">
                To help children, teenagers, and adults build a steady, loving
                attachment to the Masjid at dawn through supportive local
                chapters, wholesome gatherings, and parent-guided participation.
              </p>
            </FadeIn>

            <FadeIn
              delay={0.08}
              className="rounded-3xl border border-[#183D32]/12 bg-[#183D32] p-8 sm:p-10 text-white shadow-xs relative overflow-hidden"
            >
              <SubtleLatticeBackdrop className="absolute inset-0 text-[#C6A66A] opacity-[0.06]" />
              <div className="relative">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
                  Our Vision
                </p>
                <h3 className="mt-3 font-serif text-3xl font-semibold text-white">
                  A generation anchored in dawn light and character
                </h3>
                <p className="mt-4 text-sm sm:text-base leading-relaxed text-[#DCE6DE]">
                  A connected Kashmir Valley where Masājid serve once again as
                  serene centres of spiritual growth, intergenerational care,
                  and community resilience from the earliest hour of the day.
                </p>
              </div>
            </FadeIn>
          </div>
        </div>
      </section>

      {/* 6. How the Initiative Works */}
      <section className="py-16 sm:py-24 bg-[#DCE6DE]/38 border-y border-[#183D32]/10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            align="center"
            eyebrow="How It Works"
            title="Simple, sincere, and grounded locally"
            description="Every chapter operates around a real neighbourhood Masjid with clear adult coordination and safeguarding."
          />

          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: <MapPin className="h-5 w-5" />,
                title: "1. Local Masjid Chapter",
                body: "Communities establish an approved chapter led by a trusted local coordinator in their district.",
              },
              {
                icon: <Sunrise className="h-5 w-5" />,
                title: "2. Dawn Gatherings",
                body: "Members attend Fajr in congregation, followed occasionally by brief reminders, tea, or study circles.",
              },
              {
                icon: <ShieldCheck className="h-5 w-5" />,
                title: "3. Parent-Guided Care",
                body: "Youth participate with parent/guardian oversight; privacy and photo consent are strictly protected.",
              },
              {
                icon: <HeartHandshake className="h-5 w-5" />,
                title: "4. Shared Encouragement",
                body: "Moderated reflections and chapter activities inspire neighbouring districts across Kashmir.",
              },
            ].map((step, idx) => (
              <FadeIn
                key={step.title}
                delay={idx * 0.06}
                className="rounded-2xl border border-[#183D32]/10 bg-white p-6"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#DCE6DE] text-[#183D32]">
                  {step.icon}
                </div>
                <h3 className="mt-4 font-serif text-xl font-semibold text-[#183D32]">
                  {step.title}
                </h3>
                <p className="mt-2 text-sm text-[#4D5E57] leading-relaxed">
                  {step.body}
                </p>
              </FadeIn>
            ))}
          </div>
        </div>
      </section>

      {/* 7. Community Activity Previews */}
      <section className="py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <SectionHeading
              eyebrow="Community Reflections"
              title="Recent moderated activities"
              description="Approved glimpses shared by members across local chapters."
            />
            <ButtonLink href="/community" variant="outline" size="sm">
              Open Community Feed
            </ButtonLink>
          </div>

          <div className="mt-10">
            {posts.length === 0 ? (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="Community reflections will appear here"
                description="Approved chapter posts and photographs appear once members submit reflections and moderators approve them."
                actionLabel="Visit Community"
                actionHref="/community"
              />
            ) : (
              <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {posts.map((post) => (
                  <Link
                    key={post.id}
                    href={
                      post.chapter
                        ? `/community/${post.chapter.slug}`
                        : "/community"
                    }
                    className="group flex flex-col justify-between rounded-2xl border border-[#183D32]/10 bg-white p-6 shadow-xs transition hover:-translate-y-0.5 hover:border-[#C6A66A]/60"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#183D32]">
                          {post.author?.safe_display_name ?? "Community Member"}
                        </span>
                        {post.chapter && (
                          <Badge tone="sage">{post.chapter.district}</Badge>
                        )}
                      </div>
                      <p className="mt-3 line-clamp-4 text-sm text-[#263B35] leading-relaxed">
                        {post.content}
                      </p>
                      {post.images &&
                        post.images[0]?.resolved_thumbnail_url && (
                          <div className="relative mt-4 aspect-[16/10] overflow-hidden rounded-xl border border-[#183D32]/10">
                            <Image
                              src={post.images[0].resolved_thumbnail_url}
                              alt="Approved community gathering"
                              fill
                              sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
                              loading="lazy"
                              unoptimized={post.images[0].resolved_thumbnail_url.startsWith(
                                "http"
                              )}
                              className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                          </div>
                        )}
                    </div>
                    <div className="mt-4 pt-3 border-t border-[#183D32]/8 flex items-center justify-between text-xs text-[#4D5E57]">
                      <span>
                        {post.published_at
                          ? HOME_DATE_FORMATTER.format(
                              new Date(post.published_at)
                            )
                          : "Approved"}
                      </span>
                      <span className="font-medium text-[#183D32]">
                        Read in feed →
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 8. Explore Kashmir Chapters */}
      <section className="py-16 sm:py-24 bg-white border-y border-[#183D32]/10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <SectionHeading
              eyebrow="Valley Directory"
              title="Explore Kashmir chapters"
              description="Find an active local Masjid chapter in your district or apply to initiate one."
            />
            <ButtonLink href="/chapters" variant="outline" size="sm">
              All Chapters
            </ButtonLink>
          </div>

          <div className="mt-10">
            {chapters.length === 0 ? (
              <EmptyState
                icon={<MapPin className="h-5 w-5" />}
                title="No active chapters published yet"
                description="Verified local chapters across Srinagar, Baramulla, Anantnag, Budgam, and other districts will be listed here once approved by administrators."
                actionLabel="Propose a Local Chapter"
                actionHref="/join?type=new_chapter"
              />
            ) : (
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {chapters.map((chapter) => (
                  <ChapterCard key={chapter.id} chapter={chapter} />
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 9. Upcoming Events */}
      <section className="py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <SectionHeading
              eyebrow="Gatherings"
              title="Upcoming events"
              description="Dawn lectures, youth circles, and inter-chapter gatherings across the Valley."
            />
            <ButtonLink href="/events" variant="outline" size="sm">
              View All Events
            </ButtonLink>
          </div>

          <div className="mt-10">
            {events.length === 0 ? (
              <EmptyState
                icon={<Calendar className="h-5 w-5" />}
                title="No upcoming events scheduled yet"
                description="Published dawn gatherings and chapter programmes will appear here as coordinators schedule them."
                actionLabel="Browse Past & Upcoming Events"
                actionHref="/events"
              />
            ) : (
              <div className="grid gap-6 md:grid-cols-2">
                {events.map((event) => (
                  <EventCard key={event.id} event={event} />
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 10. Beneficial Resources */}
      <section className="py-16 sm:py-24 bg-[#DCE6DE]/30 border-t border-[#183D32]/10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <SectionHeading
              eyebrow="Knowledge & Guidance"
              title="Beneficial resources"
              description="Curated guides, reflections, and verified reading published by coordinators and administrators."
            />
            <ButtonLink href="/resources" variant="outline" size="sm">
              Explore Library
            </ButtonLink>
          </div>

          <div className="mt-10">
            {resources.length === 0 ? (
              <EmptyState
                icon={<BookOpen className="h-5 w-5" />}
                title="Resource library is being curated"
                description="Administrators publish verified guides and articles here for families, youth, and chapter volunteers."
                actionLabel="Visit Resource Library"
                actionHref="/resources"
              />
            ) : (
              <div className="grid gap-6 md:grid-cols-2">
                {resources.map((resource) => (
                  <ResourceCard key={resource.id} resource={resource} />
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 11. Join CTA */}
      <section className="relative overflow-hidden bg-[#263B35] text-white">
        <div className="absolute inset-0">
          <Image
            src="/images/valley-masjid-mist.jpg"
            alt="Kashmir Valley mosque surrounded by chinar and cedar trees in dawn mist"
            fill
            sizes="100vw"
            loading="lazy"
            className="object-cover opacity-35"
          />
          <div className="absolute inset-0 bg-[#183D32]/75" />
        </div>

        <div className="relative mx-auto max-w-5xl px-4 py-20 text-center sm:px-6 lg:px-8">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#C6A66A]">
            Become Part of the Dawn Revival
          </p>
          <h2 className="mt-3 font-serif text-3xl sm:text-5xl font-semibold text-white">
            Bring Rijāl al-Fajr to your local Masjid
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm sm:text-base leading-relaxed text-[#DCE6DE]">
            Whether you want to join an existing chapter, volunteer, enquire as
            a parent or guardian, or establish a chapter in your locality, we
            welcome your sincere participation.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3.5">
            <Link
              href="/join"
              className="inline-flex items-center gap-2 rounded-xl bg-[#C6A66A] px-6 py-3.5 text-sm font-semibold text-[#17221E] transition hover:bg-[#d3b67d]"
            >
              Apply to Join or Start a Chapter
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/contact"
              className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-6 py-3.5 text-sm font-medium text-white transition hover:bg-white/20"
            >
              Contact Us
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
