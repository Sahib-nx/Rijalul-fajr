"use client";

import React, { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  HeartHandshake,
  MessageCircle,
  Flag,
  Trash2,
  Pencil,
  Check,
  X,
  Send,
  Share2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type { CommentItem, Post } from "@/lib/types/database";
import { POST_CATEGORY_LABELS } from "@/lib/constants/post-categories";
import {
  addCommentAction,
  deleteCommentAction,
  editCommentAction,
  toggleReactionAction,
} from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ReportModal } from "./ReportModal";

const POST_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function PostCard({
  post,
  currentUserId,
  currentUserRole,
  initialComments = [],
  defaultCommentsOpen = false,
}: {
  post: Post;
  currentUserId?: string | null;
  currentUserRole?: string | null;
  initialComments?: CommentItem[];
  defaultCommentsOpen?: boolean;
}) {
  const { toast } = useToast();
  const [reacted, setReacted] = useState(Boolean(post.viewer_has_reacted));
  const [reactionCount, setReactionCount] = useState(post.reaction_count ?? 0);
  const [commentCount, setCommentCount] = useState(post.comment_count ?? 0);
  const [commentsOpen, setCommentsOpen] = useState(defaultCommentsOpen);
  const [comments, setComments] = useState<CommentItem[]>(initialComments);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentInput, setCommentInput] = useState("");
  const [activeSlide, setActiveSlide] = useState(0);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    type: "post" | "comment";
    id: string;
  } | null>(null);
  const [confirmDeleteCommentId, setConfirmDeleteCommentId] = useState<
    string | null
  >(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState("");
  const [pendingAction, startTransition] = useTransition();

  const authorName = post.author?.safe_display_name ?? "Community Member";
  const initials = authorName
    .split(" ")
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? "")
    .join("");

  const isModerator =
    currentUserRole === "moderator" || currentUserRole === "super_admin";

  const publishedDate = post.published_at ?? post.created_at;
  const formattedDate = POST_DATE_FORMATTER.format(new Date(publishedDate));
  const commentsAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      commentsAbortRef.current?.abort();
    };
  }, []);

  async function loadComments() {
    commentsAbortRef.current?.abort();
    const controller = new AbortController();
    commentsAbortRef.current = controller;
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    setLoadingComments(true);
    try {
      const res = await fetch(`/api/posts/${post.id}/comments`, {
        signal: controller.signal,
      });
      const json = (await res.json()) as {
        comments?: CommentItem[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error ?? "Failed to fetch comments");
      }
      if (commentsAbortRef.current === controller) {
        setComments(json.comments ?? []);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      toast({
        title: "Could not load comments",
        description: "Please check your connection and try again.",
        type: "error",
      });
    } finally {
      clearTimeout(timeoutId);
      if (commentsAbortRef.current === controller) {
        setLoadingComments(false);
      }
    }
  }

  function handleToggleComments() {
    const next = !commentsOpen;
    setCommentsOpen(next);
    if (next && comments.length === 0) {
      void loadComments();
    }
  }

  function handleReaction() {
    if (!currentUserId) {
      toast({
        title: "Sign in required",
        description: "Please sign in to share appreciation on posts.",
        type: "info",
      });
      return;
    }

    const prevReacted = reacted;
    const prevCount = reactionCount;
    setReacted(!prevReacted);
    setReactionCount(prevReacted ? Math.max(0, prevCount - 1) : prevCount + 1);

    startTransition(async () => {
      try {
        const res = await toggleReactionAction(post.id);
        if (res.error) {
          setReacted(prevReacted);
          setReactionCount(prevCount);
          toast({ title: res.error, type: "error" });
        }
      } catch {
        setReacted(prevReacted);
        setReactionCount(prevCount);
        toast({
          title: "Connection error",
          description: "Unable to save your reaction right now.",
          type: "error",
        });
      }
    });
  }

  function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = commentInput.trim();
    if (!trimmed) return;
    startTransition(async () => {
      try {
        const res = await addCommentAction(post.id, trimmed);
        if (res.error) {
          toast({ title: res.error, type: "error" });
          return;
        }
        setCommentInput("");
        setCommentCount((c) => c + 1);
        await loadComments();
      } catch {
        toast({
          title: "Could not post comment",
          description: "Please check your connection and retry.",
          type: "error",
        });
      }
    });
  }

  function handleDeleteComment(commentId: string) {
    startTransition(async () => {
      try {
        const res = await deleteCommentAction(commentId);
        if (res.error) {
          toast({ title: res.error, type: "error" });
          return;
        }
        setComments((prev) => prev.filter((c) => c.id !== commentId));
        setCommentCount((c) => Math.max(0, c - 1));
        setConfirmDeleteCommentId(null);
        toast({ title: "Comment removed", type: "success" });
      } catch {
        toast({ title: "Failed to remove comment", type: "error" });
      }
    });
  }

  function handleSaveCommentEdit(commentId: string) {
    const trimmed = editingCommentText.trim();
    if (!trimmed) return;
    startTransition(async () => {
      try {
        const res = await editCommentAction(commentId, trimmed);
        if (res.error) {
          toast({ title: res.error, type: "error" });
          return;
        }
        setComments((prev) =>
          prev.map((c) => (c.id === commentId ? { ...c, content: trimmed } : c))
        );
        setEditingCommentId(null);
        toast({ title: "Comment updated", type: "success" });
      } catch {
        toast({ title: "Failed to update comment", type: "error" });
      }
    });
  }

  async function handleShare() {
    const shareUrl = `${window.location.origin}/community/post/${post.id}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: post.chapter
            ? `${post.chapter.name} — Rijāl al-Fajr Kashmir`
            : "Rijāl al-Fajr Kashmir",
          url: shareUrl,
        });
        return;
      }
    } catch {
      // User cancelled native share; fall back to clipboard copy
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: "Post link copied",
        description: "You can share this approved post URL anywhere.",
        type: "success",
      });
    } catch {
      toast({
        title: "Copy link",
        description: shareUrl,
        type: "info",
      });
    }
  }

  const images = (post.images ?? []).filter((img) =>
    Boolean(img.resolved_thumbnail_url ?? img.resolved_url)
  );
  const safeSlide = Math.min(activeSlide, Math.max(0, images.length - 1));
  const activeLightboxImg =
    lightboxIndex !== null ? images[lightboxIndex] ?? null : null;
  const activeLightboxUrl = activeLightboxImg
    ? activeLightboxImg.resolved_url ?? activeLightboxImg.resolved_thumbnail_url
    : null;

  return (
    <article className="rounded-2xl border border-[#183D32]/12 bg-white p-5 sm:p-6 shadow-[0_2px_16px_-4px_rgba(24,61,50,0.06)]">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#DCE6DE] text-xs font-semibold text-[#183D32]">
            {initials || "RM"}
          </div>
          <div>
            <p className="text-sm font-semibold text-[#183D32]">{authorName}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#4D5E57]">
              <Link
                href={`/community/post/${post.id}`}
                className="hover:underline"
                title="Open post details"
              >
                {formattedDate}
              </Link>
              {post.chapter && (
                <>
                  <span>·</span>
                  <Link
                    href={`/community/${post.chapter.slug}`}
                    className="font-medium text-[#263B35] hover:underline"
                  >
                    {post.chapter.name}
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {post.activity_category && (
            <Badge tone="gold">
              {POST_CATEGORY_LABELS[post.activity_category]}
            </Badge>
          )}
          {post.chapter && (
            <Link href={`/chapters/${post.chapter.slug}`}>
              <Badge tone="sage">{post.chapter.district}</Badge>
            </Link>
          )}
        </div>
      </div>

      {/* Content */}
      <p className="mt-4 break-words [overflow-wrap:anywhere] text-sm sm:text-base leading-relaxed text-[#17221E] whitespace-pre-line">
        {post.content}
      </p>

      {/* Compact Instagram-Style Media Carousel (max 2 photos) */}
      {images.length > 0 && (
        <div className="mt-4 mx-auto w-full max-w-md sm:max-w-lg">
          <div className="relative aspect-[4/3] max-h-[340px] sm:max-h-[380px] w-full overflow-hidden rounded-2xl border border-[#183D32]/12 bg-[#F3F1E8]">
            <div
              className="flex h-full w-full transition-transform duration-300 ease-out"
              style={{ transform: `translateX(-${safeSlide * 100}%)` }}
            >
              {images.map((img, index) => {
                const thumbSrc = img.resolved_thumbnail_url ?? img.resolved_url;
                if (!thumbSrc) return null;

                return (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setLightboxIndex(index)}
                    className="group relative h-full w-full shrink-0 cursor-pointer focus:outline-none"
                    aria-label={`View community activity photograph ${index + 1}`}
                  >
                    <Image
                      src={thumbSrc}
                      alt={`Community activity photograph ${index + 1}`}
                      fill
                      sizes="(max-width: 640px) 100vw, 512px"
                      loading="lazy"
                      unoptimized={thumbSrc.startsWith("http")}
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  </button>
                );
              })}
            </div>

            {images.length > 1 && (
              <>
                <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
                  {safeSlide + 1} / {images.length}
                </span>

                {safeSlide > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveSlide((s) => Math.max(0, s - 1));
                    }}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white shadow-sm backdrop-blur-xs transition hover:bg-black/75 cursor-pointer"
                    aria-label="Previous photograph"
                  >
                    <ChevronLeft className="h-4.5 w-4.5" />
                  </button>
                )}

                {safeSlide < images.length - 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveSlide((s) => Math.min(images.length - 1, s + 1));
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white shadow-sm backdrop-blur-xs transition hover:bg-black/75 cursor-pointer"
                    aria-label="Next photograph"
                  >
                    <ChevronRight className="h-4.5 w-4.5" />
                  </button>
                )}

                <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-full bg-black/40 px-2 py-1 backdrop-blur-xs">
                  {images.map((img, index) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveSlide(index);
                      }}
                      aria-label={`Go to photograph ${index + 1}`}
                      className={`h-1.5 rounded-full transition-all cursor-pointer ${
                        index === safeSlide
                          ? "w-4 bg-white"
                          : "w-1.5 bg-white/60 hover:bg-white/85"
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="mt-5 pt-3.5 border-t border-[#183D32]/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReaction}
            disabled={pendingAction}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              reacted
                ? "bg-[#183D32] text-white"
                : "bg-[#F3F1E8] text-[#263B35] hover:bg-[#DCE6DE]"
            }`}
          >
            <HeartHandshake className="h-3.5 w-3.5" />
            <span>Appreciate</span>
            {reactionCount > 0 && (
              <span className="ml-0.5 opacity-85">({reactionCount})</span>
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleComments}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F3F1E8] px-3 py-1.5 text-xs font-medium text-[#263B35] hover:bg-[#DCE6DE] transition cursor-pointer"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            <span>Comments</span>
            {commentCount > 0 && <span>({commentCount})</span>}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-[#4D5E57] hover:bg-[#F3F1E8] hover:text-[#183D32] transition cursor-pointer"
            title="Share post URL"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>

          {currentUserId && (
            <button
              type="button"
              onClick={() => setReportTarget({ type: "post", id: post.id })}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-[#4D5E57] hover:bg-red-50 hover:text-[#8B2E2E] transition cursor-pointer"
              title="Report post"
            >
              <Flag className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Report</span>
            </button>
          )}
        </div>
      </div>

      {/* Comments Section */}
      {commentsOpen && (
        <div className="mt-4 pt-4 border-t border-[#183D32]/10 space-y-4">
          {loadingComments ? (
            <p className="text-xs text-[#4D5E57]">Loading comments...</p>
          ) : comments.length === 0 ? (
            <p className="text-xs text-[#4D5E57]">
              No comments yet. Offer a kind word of encouragement.
            </p>
          ) : (
            <div className="space-y-3">
              {comments.map((c) => {
                const isOwn = currentUserId === c.author_id;
                const canDelete = isOwn || isModerator;
                const isEditing = editingCommentId === c.id;
                return (
                  <div
                    key={c.id}
                    className="rounded-xl bg-[#F3F1E8]/70 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#183D32]">
                        {c.author?.safe_display_name ?? "Member"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {currentUserId && !isOwn && (
                          <button
                            type="button"
                            onClick={() =>
                              setReportTarget({ type: "comment", id: c.id })
                            }
                            className="p-1 text-[#4D5E57] hover:text-[#8B2E2E]"
                            aria-label="Report comment"
                          >
                            <Flag className="h-3 w-3" />
                          </button>
                        )}
                        {isOwn && !isEditing && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCommentId(c.id);
                              setEditingCommentText(c.content);
                            }}
                            className="p-1 text-[#4D5E57] hover:text-[#183D32]"
                            aria-label="Edit comment"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCommentId(c.id)}
                            className="p-1 text-[#4D5E57] hover:text-[#8B2E2E]"
                            aria-label="Delete comment"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    {isEditing ? (
                      <div className="mt-2 flex gap-1.5">
                        <input
                          type="text"
                          value={editingCommentText}
                          onChange={(e) =>
                            setEditingCommentText(e.target.value)
                          }
                          maxLength={1000}
                          className="flex-1 rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={pendingAction}
                          onClick={() => handleSaveCommentEdit(c.id)}
                          className="rounded-lg bg-[#183D32] px-2.5 py-1 text-white"
                          aria-label="Save comment"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCommentId(null)}
                          className="rounded-lg border border-[#183D32]/20 bg-white px-2 py-1 text-[#4D5E57]"
                          aria-label="Cancel edit"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <p className="mt-1 text-[#263B35] leading-relaxed">
                        {c.content}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {currentUserId ? (
            <form onSubmit={handleAddComment} className="flex gap-2">
              <input
                type="text"
                value={commentInput}
                onChange={(e) => setCommentInput(e.target.value)}
                maxLength={1000}
                placeholder="Write a respectful comment..."
                className="flex-1 rounded-xl border border-[#183D32]/15 bg-white px-3 py-2 text-xs text-[#17221E] focus:border-[#183D32] focus:outline-none"
              />
              <button
                type="submit"
                disabled={pendingAction || !commentInput.trim()}
                className="inline-flex items-center gap-1 rounded-xl bg-[#183D32] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#263B35] disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            </form>
          ) : (
            <p className="text-xs text-[#4D5E57]">
              <Link
                href="/auth/login?redirectTo=/community"
                className="font-semibold text-[#183D32] underline underline-offset-4"
              >
                Sign in
              </Link>{" "}
              to add a comment.
            </p>
          )}
        </div>
      )}

      {/* Lightbox */}
      {activeLightboxUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setLightboxIndex(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Photograph viewer"
        >
          <button
            type="button"
            onClick={() => setLightboxIndex(null)}
            className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
            aria-label="Close photograph"
          >
            <X className="h-5 w-5" />
          </button>

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((prev) =>
                    prev === null
                      ? 0
                      : (prev - 1 + images.length) % images.length
                  );
                }}
                className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25"
                aria-label="Previous photograph"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((prev) =>
                    prev === null ? 0 : (prev + 1) % images.length
                  );
                }}
                className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25"
                aria-label="Next photograph"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          <div
            className="relative max-h-[85vh] max-w-4xl w-full h-[75vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <Image
              src={activeLightboxUrl}
              alt="Full-size community photograph"
              fill
              sizes="(max-width: 1024px) 100vw, 896px"
              unoptimized={activeLightboxUrl.startsWith("http")}
              className="object-contain"
            />
          </div>
        </div>
      )}

      {reportTarget && (
        <ReportModal
          open={Boolean(reportTarget)}
          onClose={() => setReportTarget(null)}
          targetType={reportTarget.type}
          targetId={reportTarget.id}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteCommentId)}
        title="Delete comment?"
        description="This comment will be permanently removed from the conversation."
        confirmLabel="Delete Comment"
        loading={pendingAction}
        onCancel={() => setConfirmDeleteCommentId(null)}
        onConfirm={() => {
          if (confirmDeleteCommentId) {
            handleDeleteComment(confirmDeleteCommentId);
          }
        }}
      />
    </article>
  );
}
