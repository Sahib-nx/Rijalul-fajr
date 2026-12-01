"use client";

import React, { useState, useTransition } from "react";
import { Check, X, Trash2, ShieldAlert, ZoomIn } from "lucide-react";
import type { Post, PostImage } from "@/lib/types/database";
import { moderatePostAction } from "@/app/(admin)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

export function PostModerationQueue({
  posts,
  activeStatus,
}: {
  posts: Post[];
  activeStatus: "pending" | "approved" | "rejected" | "removed";
}) {
  const { toast } = useToast();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const [inspectImage, setInspectImage] = useState<{
    post: Post;
    image: PostImage;
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    postId: string;
    decision: "rejected" | "removed";
  } | null>(null);

  function requestConfirm(postId: string, decision: "rejected" | "removed") {
    const reason = reasons[postId]?.trim() ?? "";
    if (!reason) {
      toast({
        title: "Moderation reason required",
        description: "Please record a brief reason before rejecting or removing.",
        type: "info",
      });
      return;
    }
    setConfirmAction({ postId, decision });
  }

  function executeDecision(
    postId: string,
    decision: "approved" | "rejected" | "removed"
  ) {
    const reason = reasons[postId]?.trim() ?? "";
    if ((decision === "rejected" || decision === "removed") && !reason) {
      toast({
        title: "Moderation reason required",
        description: "Please record a brief reason before rejecting or removing.",
        type: "info",
      });
      setConfirmAction(null);
      return;
    }

    startTransition(async () => {
      try {
        const res = await moderatePostAction(postId, decision, reason);
        if (res.error) {
          toast({ title: "Action failed", description: res.error, type: "error" });
          return;
        }
        setConfirmAction(null);
        toast({ title: `Post ${decision}`, type: "success" });
      } catch {
        setConfirmAction(null);
        toast({
          title: "Connection error",
          description: "Unable to complete moderation decision right now.",
          type: "error",
        });
      }
    });
  }

  if (posts.length === 0) {
    return (
      <EmptyState
        title={`No ${activeStatus} posts`}
        description="Moderation items matching this status will appear here."
      />
    );
  }

  return (
    <div className="space-y-5">
      {posts.map((post) => (
        <article
          key={post.id}
          className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[#183D32]">
                {post.author?.safe_display_name ?? "Member"}
              </span>
              {post.chapter && (
                <Badge tone="sage">{post.chapter.name}</Badge>
              )}
              {post.contains_minor_imagery && (
                <Badge tone="gold">
                  <ShieldAlert className="h-3 w-3" />
                  Minor Imagery · Consent Attested:{" "}
                  {post.parental_consent_attested ? "Yes" : "No"}
                </Badge>
              )}
            </div>
            <span className="text-xs text-[#4D5E57]">
              {new Intl.DateTimeFormat("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
              }).format(new Date(post.created_at))}
            </span>
          </div>

          <p className="text-sm text-[#17221E] leading-relaxed whitespace-pre-line">
            {post.content}
          </p>

          {/* Image Review Grid */}
          {post.images && post.images.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {post.images.map((img) => {
                const src = img.resolved_thumbnail_url ?? img.resolved_url;
                return (
                  <div
                    key={img.id}
                    className="group relative rounded-xl border border-[#183D32]/15 bg-[#F3F1E8] overflow-hidden"
                  >
                    {src ? (
                      <button
                        type="button"
                        onClick={() => setInspectImage({ post, image: img })}
                        className="relative block w-full text-left cursor-pointer"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={src}
                          alt="Submitted moderation preview"
                          className="h-32 w-full object-cover transition group-hover:opacity-90"
                        />
                        <span className="absolute right-2 top-2 rounded-lg bg-black/60 p-1.5 text-white opacity-0 transition group-hover:opacity-100">
                          <ZoomIn className="h-3.5 w-3.5" />
                        </span>
                      </button>
                    ) : (
                      <div className="h-32 flex items-center justify-center p-2 text-center text-[11px] text-[#4D5E57]">
                        Signed URL unavailable (set Service Role Key)
                      </div>
                    )}
                    <div className="px-2 py-1 text-[10px] text-[#4D5E57]">
                      {Math.round(img.file_size_bytes / 1024)} KB ·{" "}
                      {img.storage_bucket === "community-media-pending"
                        ? "Private Pending"
                        : img.storage_provider === "cloudinary" ||
                          img.storage_bucket === "cloudinary"
                        ? "Cloudinary Authenticated"
                        : "Public"}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-3 border-t border-[#183D32]/10 space-y-3">
            <input
              type="text"
              value={reasons[post.id] ?? ""}
              onChange={(e) =>
                setReasons((prev) => ({ ...prev, [post.id]: e.target.value }))
              }
              placeholder="Moderation note / reason (required when rejecting or removing)..."
              className="w-full rounded-xl border border-[#183D32]/15 px-3.5 py-2 text-xs text-[#17221E] focus:border-[#183D32] focus:outline-none"
            />

            <div className="flex flex-wrap gap-2">
              {activeStatus === "pending" && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    loading={pending}
                    onClick={() => executeDecision(post.id, "approved")}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Approve &amp; Publish
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    loading={pending}
                    onClick={() => requestConfirm(post.id, "rejected")}
                  >
                    <X className="h-3.5 w-3.5" />
                    Reject &amp; Purge Media
                  </Button>
                </>
              )}

              {activeStatus === "approved" && (
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  loading={pending}
                  onClick={() => requestConfirm(post.id, "removed")}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove Published Post
                </Button>
              )}
            </div>
          </div>
        </article>
      ))}

      {/* Inline Image Review Inspector */}
      {inspectImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Image review inspector"
          onClick={() => setInspectImage(null)}
        >
          <div
            className="w-full max-w-3xl rounded-2xl bg-white overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#183D32]/10 px-5 py-3.5">
              <div>
                <p className="text-sm font-semibold text-[#183D32]">
                  Photograph Safeguarding Inspection
                </p>
                <p className="text-xs text-[#4D5E57]">
                  {inspectImage.image.mime_type} ·{" "}
                  {inspectImage.image.width ?? "?"}×
                  {inspectImage.image.height ?? "?"} px ·{" "}
                  {Math.round(inspectImage.image.file_size_bytes / 1024)} KB
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectImage(null)}
                className="rounded-lg p-1.5 text-[#4D5E57] hover:bg-[#F3F1E8]"
                aria-label="Close inspector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="bg-[#17221E] flex items-center justify-center max-h-[65vh] overflow-hidden p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={
                  inspectImage.image.resolved_url ??
                  inspectImage.image.resolved_thumbnail_url
                }
                alt="Full inspection preview"
                className="max-h-[60vh] w-auto object-contain rounded-lg"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-[#F3F1E8]/60 text-xs">
              <span>
                Minor imagery declared:{" "}
                <strong>
                  {inspectImage.post.contains_minor_imagery ? "Yes" : "No"}
                </strong>{" "}
                · Parental consent:{" "}
                <strong>
                  {inspectImage.post.parental_consent_attested
                    ? "Attested"
                    : "Not attested"}
                </strong>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setInspectImage(null)}
              >
                Done Inspecting
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.decision === "rejected"
            ? "Reject post & purge pending media?"
            : "Remove published post?"
        }
        description="Any photographs attached to this post will be permanently deleted from storage to safeguard privacy and reclaim storage quota. Make sure you entered a moderation reason above."
        confirmLabel={
          confirmAction?.decision === "rejected"
            ? "Reject & Purge"
            : "Remove Post"
        }
        loading={pending}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) {
            executeDecision(confirmAction.postId, confirmAction.decision);
          }
        }}
      />
    </div>
  );
}
