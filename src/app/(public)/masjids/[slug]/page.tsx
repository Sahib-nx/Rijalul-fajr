import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { SafeCommunityImage } from "@/components/community/SafeCommunityImage";
import { notFound } from "next/navigation";
import {
  MapPin,
  UserCheck,
  Phone,
  ArrowLeft,
  Calendar,
  Users,
  Navigation,
} from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getMasjidBySlug } from "@/lib/data/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { ChapterJoinButton } from "@/components/community/ChapterJoinButton";
import { CancelJoinRequestButton } from "@/components/community/CancelJoinRequestButton";
import { EventCard } from "@/components/public/EventCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const result = await getMasjidBySlug(slug);
  if (!result) return { title: "Masjid Not Found" };
  return {
    title: `${result.chapter.name} (${result.chapter.district})`,
    description:
      result.chapter.description?.slice(0, 155) ||
      `${result.chapter.name} in ${result.chapter.area}, ${result.chapter.district} — Rijāl al-Fajr Kashmir.`,
  };
}

export default async function MasjidDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await getMasjidBySlug(slug);

  if (!result) {
    notFound();
  }

  const { chapter: masjid, coordinator, approvedPosts, events, isPreview } =
    result;
  const session = await getSessionContext();

  let isMember = false;
  let otherMasjidName: string | null = null;
  let pendingRequestId: string | null = null;

  if (session && !isPreview) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const [{ data: memRows }, { data: pendingReq }] = await Promise.all([
        supabase
          .from("chapter_members")
          .select("chapter_id")
          .eq("profile_id", session.userId),
        supabase
          .from("join_requests")
          .select("id")
          .eq("applicant_id", session.userId)
          .eq("chapter_id", masjid.id)
          .eq("status", "pending")
          .maybeSingle(),
      ]);
      const memberIds = (memRows ?? []).map((r) => r.chapter_id as string);
      isMember = memberIds.includes(masjid.id);
      if (!isMember && memberIds.length > 0) {
        const { data: otherCh } = await supabase
          .from("chapters")
          .select("name")
          .eq("id", memberIds[0])
          .maybeSingle();
        otherMasjidName =
          (otherCh?.name as string | undefined) ?? "another Masjid";
      }
      pendingRequestId = (pendingReq?.id as string | undefined) ?? null;
    }
  }

  return (
    <div className="py-10 sm:py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 space-y-12">
        {isPreview && <DevPreviewBanner context="this Masjid detail page" />}
        <Link
          href="/masjids"
          className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Explore Masjids
        </Link>

        {/* Masjid Header Card */}
        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-7 sm:p-10 shadow-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge tone="sage">{masjid.district}</Badge>
            <Badge tone="gold">Approved Masjid</Badge>
            {typeof masjid.member_count === "number" && (
              <Badge tone="neutral">
                {masjid.member_count}{" "}
                {masjid.member_count === 1 ? "Member" : "Members"}
              </Badge>
            )}
          </div>

          <h1 className="mt-4 font-serif text-3xl sm:text-5xl font-semibold text-[#183D32]">
            {masjid.name}
          </h1>

          <div className="mt-4 flex flex-wrap gap-5 text-sm text-[#4D5E57]">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-[#C6A66A]" />
              {masjid.area}, {masjid.district}
            </span>
            {masjid.landmark && (
              <span className="inline-flex items-center gap-1.5">
                <Navigation className="h-4 w-4 text-[#C6A66A]" />
                Near {masjid.landmark}
              </span>
            )}
            {coordinator && (
              <span className="inline-flex items-center gap-1.5">
                <UserCheck className="h-4 w-4 text-[#C6A66A]" />
                Representative: {coordinator.safe_display_name}
              </span>
            )}
            {masjid.approved_contact && (
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-4 w-4 text-[#C6A66A]" />
                {masjid.approved_contact}
              </span>
            )}
          </div>

          {masjid.address && (
            <p className="mt-3 text-sm text-[#4D5E57]">
              <span className="font-medium text-[#183D32]">Address:</span>{" "}
              {masjid.address}
            </p>
          )}

          {masjid.description && (
            <p className="mt-6 text-base leading-relaxed text-[#263B35] whitespace-pre-line">
              {masjid.description}
            </p>
          )}

          <div className="mt-8 flex flex-wrap items-center gap-3">
            {isMember ? (
              <>
                <Badge tone="sage">You are a member of this Masjid ✓</Badge>
                <ChapterJoinButton
                  chapterId={masjid.id}
                  initialJoined={true}
                  masjidName={masjid.name}
                />
              </>
            ) : otherMasjidName ? (
              <ButtonLink href="/profile" variant="secondary">
                Member of {otherMasjidName} (Leave in Profile to Switch)
              </ButtonLink>
            ) : pendingRequestId ? (
              <div className="flex flex-wrap items-center gap-2">
                <ButtonLink href="/settings#applications" variant="secondary">
                  Membership Request Pending
                </ButtonLink>
                <CancelJoinRequestButton
                  requestId={pendingRequestId}
                  masjidName={masjid.name}
                />
              </div>
            ) : !session ? (
              <ButtonLink
                href={`/auth/login?redirectTo=${encodeURIComponent(`/join?masjid=${masjid.id}`)}`}
              >
                Sign in to Join Masjid
              </ButtonLink>
            ) : (
              <ButtonLink href={`/join?masjid=${masjid.id}`}>
                Join This Masjid
              </ButtonLink>
            )}
            <ButtonLink href={`/community/${masjid.slug}`} variant="outline">
              Open Masjid Community Feed
            </ButtonLink>
          </div>
        </div>

        {/* Approved Local Activities */}
        <section className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#183D32]">
              Approved Masjid Activities
            </h2>
            <Link
              href={`/community/${masjid.slug}`}
              className="text-xs font-semibold text-[#183D32] underline underline-offset-4"
            >
              View full feed
            </Link>
          </div>

          {approvedPosts.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No approved activities yet"
              description="Approved reflections and photographs from this Masjid will appear here."
            />
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {approvedPosts.map((post) => {
                const previewThumbUrl = post.images?.find((img) =>
                  Boolean(img.resolved_thumbnail_url)
                )?.resolved_thumbnail_url;
                return (
                <article
                  key={post.id}
                  className="rounded-2xl border border-[#183D32]/10 bg-white p-5 space-y-3"
                >
                  <p className="text-xs font-semibold text-[#183D32]">
                    {post.author?.safe_display_name ?? "Member"}
                  </p>
                  <p className="text-sm text-[#263B35] line-clamp-4 leading-relaxed">
                    {post.content}
                  </p>
                  {previewThumbUrl && (
                    <div className="relative aspect-[16/10] overflow-hidden rounded-xl">
                      <SafeCommunityImage
                        src={previewThumbUrl}
                        alt="Approved Masjid community activity"
                        sizes="(max-width: 768px) 100vw, 33vw"
                        loading="lazy"
                        className="object-cover"
                      />
                    </div>
                  )}
                </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Masjid Events */}
        <section className="space-y-6">
          <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#183D32]">
            Masjid Events
          </h2>
          {events.length === 0 ? (
            <EmptyState
              icon={<Calendar className="h-5 w-5" />}
              title="No scheduled events for this Masjid"
              description="Check back soon or browse all Valley events."
              actionLabel="Browse All Events"
              actionHref="/events"
            />
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {events.map((ev) => (
                <EventCard key={ev.id} event={ev} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
