import React from "react";
import type { Metadata } from "next";
import { requireActiveMember } from "@/lib/auth/session";
import { getActiveChapters } from "@/lib/data/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signOutAction } from "@/app/auth/actions";
import { ProfileSettingsForm } from "@/components/community/ProfileSettingsForm";
import { ChapterJoinButton } from "@/components/community/ChapterJoinButton";
import { Button } from "@/components/ui/Button";

export const metadata: Metadata = {
  title: "Account Settings",
  robots: { index: false, follow: false },
};

export default async function SettingsPage() {
  const session = await requireActiveMember("/settings");
  const { chapters, isPreview } = await getActiveChapters();
  const supabase = await createSupabaseServerClient();

  let joinedSet = new Set<string>();
  if (supabase) {
    const { data } = await supabase
      .from("chapter_members")
      .select("chapter_id")
      .eq("profile_id", session.userId);
    joinedSet = new Set((data ?? []).map((r) => r.chapter_id as string));
  }

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="flex items-center justify-between border-b border-[#183D32]/10 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
              Account
            </p>
            <h1 className="mt-1 font-serif text-3xl font-semibold text-[#183D32]">
              Settings
            </h1>
          </div>

          <form action={signOutAction}>
            <Button type="submit" variant="outline" size="sm">
              Sign Out
            </Button>
          </form>
        </div>

        <section className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32] mb-5">
            Profile Details
          </h2>
          <ProfileSettingsForm profile={session.profile} />
        </section>

        <section className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-8 space-y-4">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            My Followed Chapters
          </h2>
          <p className="text-sm text-[#4D5E57]">
            Choose the local chapters that appear in your &ldquo;My Chapter&rdquo; feed.
          </p>

          {isPreview || chapters.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">
              No active chapters are published yet.
            </p>
          ) : (
            <div className="divide-y divide-[#183D32]/10">
              {chapters.map((chapter) => (
                <div
                  key={chapter.id}
                  className="py-3.5 flex items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#183D32]">
                      {chapter.name}
                    </p>
                    <p className="text-xs text-[#4D5E57]">
                      {chapter.area}, {chapter.district}
                    </p>
                  </div>
                  <ChapterJoinButton
                    chapterId={chapter.id}
                    initialJoined={joinedSet.has(chapter.id)}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
