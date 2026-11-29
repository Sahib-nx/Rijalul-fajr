import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { MapPin, UserCheck, Phone, ArrowLeft, Calendar, Users } from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getChapterBySlug } from "@/lib/data/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { ChapterJoinButton } from "@/components/community/ChapterJoinButton";
import { EventCard } from "@/components/public/EventCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const result = await getChapterBySlug(slug);
  if (!result) return { title: "Chapter Not Found" };
  return {
    title: `${result.chapter.name} (${result.chapter.district})`,
    description: result.chapter.description.slice(0, 155),
  };
}

export default async function ChapterDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await getChapterBySlug(slug);

  if (!result) {
    notFound();
  }

  const { chapter, coordinator, approvedPosts, events, isPreview } = result;
  const session = await getSessionContext();

  let isMember = false;
  let otherChapterName: string | null = null;
  let hasPendingRequest = false;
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
          .eq("chapter_id", chapter.id)
          .eq("status", "pending")
          .maybeSingle(),
      ]);
      const memberIds = (memRows ?? []).map((r) => r.chapter_id as string);
      isMember = memberIds.includes(chapter.id);
      if (!isMember && memberIds.length > 0) {
        const { data: otherCh } = await supabase
          .from("chapters")
          .select("name")
          .eq("id", memberIds[0])
          .maybeSingle();
        otherChapterName = (otherCh?.name as string | undefined) ?? "another chapter";
      }
      hasPendingRequest = Boolean(pendingReq);
    }
  }

  return (
    <div className="py-10 sm:py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 space-y-12">
        {isPreview && <DevPreviewBanner context="this chapter detail page" />}
        <Link
          href="/chapters"
          className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to all chapters
        </Link>

        {/* Chapter Header Card */}
        <div className="rounded-3xl border border-[#183D32]/12 bg-white p-7 sm:p-10 shadow-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge tone="sage">{chapter.district}</Badge>
            <Badge tone="gold">Active Chapter</Badge>
          </div>

          <h1 className="mt-4 font-serif text-3xl sm:text-5xl font-semibold text-[#183D32]">
            {chapter.name}
          </h1>

          <div className="mt-4 flex flex-wrap gap-5 text-sm text-[#4D5E57]">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-[#C6A66A]" />
              {chapter.area}, {chapter.district}
            </span>
            {coordinator && (
              <span className="inline-flex items-center gap-1.5">
                <UserCheck className="h-4 w-4 text-[#C6A66A]" />
                Coordinator: {coordinator.safe_display_name}
              </span>
            )}
            {chapter.approved_contact && (
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-4 w-4 text-[#C6A66A]" />
                {chapter.approved_contact}
              </span>
            )}
          </div>

          <p className="mt-6 text-base leading-relaxed text-[#263B35] whitespace-pre-line">
            {chapter.description}
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            {isMember ? (
              <>
                <Badge tone="sage">You are a member of this chapter ✓</Badge>
                <ChapterJoinButton
                  chapterId={chapter.id}
                  initialJoined={true}
                />
              </>
            ) : otherChapterName ? (
              <ButtonLink href="/profile" variant="secondary">
                Member of {otherChapterName} (Leave in Profile to Switch)
              </ButtonLink>
            ) : hasPendingRequest ? (
              <ButtonLink href="/settings#applications" variant="secondary">
                Application Pending Review
              </ButtonLink>
            ) : !session ? (
              <ButtonLink
                href={`/auth/login?redirectTo=${encodeURIComponent(`/join?chapter=${chapter.id}`)}`}
              >
                Sign in to Join Chapter
              </ButtonLink>
            ) : (
              <ButtonLink href={`/join?chapter=${chapter.id}`}>
                Apply to Join This Chapter
              </ButtonLink>
            )}
            <ButtonLink href={`/community/${chapter.slug}`} variant="outline">
              Open Chapter Community Feed
            </ButtonLink>
          </div>
        </div>

        {/* Approved Activities */}
        <section className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#183D32]">
              Approved Chapter Activities
            </h2>
            <Link
              href={`/community/${chapter.slug}`}
              className="text-xs font-semibold text-[#183D32] underline underline-offset-4"
            >
              View full feed
            </Link>
          </div>

          {approvedPosts.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No approved activities yet"
              description="Approved reflections and photographs from this chapter will appear here."
            />
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {approvedPosts.map((post) => (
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
                  {post.images && post.images[0]?.resolved_thumbnail_url && (
                    <div className="relative aspect-[16/10] overflow-hidden rounded-xl">
                      <Image
                        src={post.images[0].resolved_thumbnail_url}
                        alt="Approved chapter activity"
                        fill
                        sizes="(max-width: 768px) 100vw, 33vw"
                        loading="lazy"
                        unoptimized={post.images[0].resolved_thumbnail_url.startsWith(
                          "http"
                        )}
                        className="object-cover"
                      />
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Chapter Events */}
        <section className="space-y-6">
          <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#183D32]">
            Chapter Events
          </h2>
          {events.length === 0 ? (
            <EmptyState
              icon={<Calendar className="h-5 w-5" />}
              title="No scheduled events for this chapter"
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
