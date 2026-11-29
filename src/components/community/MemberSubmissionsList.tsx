"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { Pencil, Trash2, Check, X } from "lucide-react";
import type { Post } from "@/lib/types/database";
import {
  deleteOwnPostAction,
  editOwnPendingPostAction,
} from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { TextareaInput } from "@/components/ui/FormFields";

export function MemberSubmissionsList({ posts }: { posts: Post[] }) {
  const { toast } = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (posts.length === 0) {
    return (
      <EmptyState
        title="You have not submitted any posts yet"
        description="Reflections and photographs you share appear here along with their moderation status."
        actionLabel="Share an Activity"
        actionHref="/community/create"
      />
    );
  }

  function startEdit(post: Post) {
    setEditingId(post.id);
    setEditContent(post.content);
  }

  function saveEdit(postId: string) {
    if (editContent.trim().length < 5) {
      toast({
        title: "Content too short",
        description: "Please write at least 5 characters before saving.",
        type: "error",
      });
      return;
    }
    startTransition(async () => {
      try {
        const res = await editOwnPendingPostAction(postId, editContent);
        if (res.error) {
          toast({ title: "Update failed", description: res.error, type: "error" });
          return;
        }
        setEditingId(null);
        toast({ title: "Pending post updated", type: "success" });
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to save changes right now.",
          type: "error",
        });
      }
    });
  }

  function executeDelete(postId: string) {
    startTransition(async () => {
      try {
        const res = await deleteOwnPostAction(postId);
        if (res.error) {
          toast({ title: "Delete failed", description: res.error, type: "error" });
          return;
        }
        setConfirmDeleteId(null);
        toast({
          title: "Post deleted",
          description: "Any attached images were removed and storage reclaimed.",
          type: "success",
        });
      } catch {
        setConfirmDeleteId(null);
        toast({
          title: "Connection error",
          description: "Unable to delete this post right now.",
          type: "error",
        });
      }
    });
  }

  return (
    <div className="space-y-4">
      {posts.map((post) => {
        const isEditing = editingId === post.id;
        return (
          <div
            key={post.id}
            className="rounded-2xl border border-[#183D32]/12 bg-white p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge
                  tone={
                    post.status === "approved"
                      ? "success"
                      : post.status === "pending"
                      ? "gold"
                      : "danger"
                  }
                >
                  {post.status.toUpperCase()}
                </Badge>
                {post.chapter && (
                  <Link
                    href={`/community/${post.chapter.slug}`}
                    className="text-xs font-medium text-[#263B35] hover:underline"
                  >
                    {post.chapter.name}
                  </Link>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-[#4D5E57]">
                  {new Intl.DateTimeFormat("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  }).format(new Date(post.created_at))}
                </span>
                {post.status === "pending" && !isEditing && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => startEdit(post)}
                    className="rounded-lg p-1.5 text-[#4D5E57] hover:bg-[#F3F1E8] hover:text-[#183D32] disabled:opacity-40"
                    title="Edit pending post"
                    aria-label="Edit pending post"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirmDeleteId(post.id)}
                  className="rounded-lg p-1.5 text-[#4D5E57] hover:bg-red-50 hover:text-[#8B2E2E] disabled:opacity-40"
                  title="Delete post"
                  aria-label="Delete post"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {isEditing ? (
              <div className="space-y-3">
                <TextareaInput
                  rows={4}
                  maxLength={2500}
                  disabled={pending}
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    loading={pending}
                    onClick={() => saveEdit(post.id)}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Save Changes
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => setEditingId(null)}
                  >
                    <X className="h-3.5 w-3.5" />
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[#17221E] leading-relaxed whitespace-pre-line">
                {post.content}
              </p>
            )}

            {post.moderation_reason && (
              <p className="rounded-xl bg-[#F3F1E8] px-3.5 py-2 text-xs text-[#263B35]">
                <strong>Moderator note:</strong> {post.moderation_reason}
              </p>
            )}
          </div>
        );
      })}

      <ConfirmDialog
        open={Boolean(confirmDeleteId)}
        title="Delete this post?"
        description="This permanently removes your submission and deletes any attached photographs from storage."
        confirmLabel="Delete Post"
        loading={pending}
        onCancel={() => setConfirmDeleteId(null)}
        onConfirm={() => {
          if (confirmDeleteId) executeDelete(confirmDeleteId);
        }}
      />
    </div>
  );
}
