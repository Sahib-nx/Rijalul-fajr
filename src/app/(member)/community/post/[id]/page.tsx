import React from "react";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Community Post",
  robots: { index: false, follow: false },
};
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getSessionContext } from "@/lib/auth/session";
import { getPostById } from "@/lib/data/community";
import { PostCard } from "@/components/community/PostCard";
import { DevPreviewBanner } from "@/components/ui/DevPreviewBanner";
import { Badge } from "@/components/ui/Badge";

export default async function PostDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  const result = await getPostById(id, session?.userId ?? null);

  if (!result) {
    notFound();
  }

  const { post, comments, isPreview } = result;

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 space-y-6">
        {isPreview && <DevPreviewBanner context="this post preview" />}

        <div className="flex items-center justify-between gap-2">
          <Link
            href={post.chapter ? `/community/${post.chapter.slug}` : "/community"}
            className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {post.chapter ? `Back to ${post.chapter.name}` : "Back to community"}
          </Link>

          {post.status !== "approved" && (
            <Badge tone="gold">
              Status: {post.status.toUpperCase()} (Visible only to you &amp; moderators)
            </Badge>
          )}
        </div>

        <PostCard
          post={post}
          currentUserId={session?.userId ?? null}
          currentUserRole={session?.profile.role ?? null}
          initialComments={comments}
          defaultCommentsOpen
        />
      </div>
    </div>
  );
}
