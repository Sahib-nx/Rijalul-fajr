import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Flag, Pencil, Send, Trash2 } from "lucide-react-native";
import { PostCard } from "@/components/community/PostCard";
import { ReportModal } from "@/components/community/ReportModal";
import { AvatarInitials } from "@/components/ui/AvatarInitials";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  ErrorState,
  LoadingBlock,
  NotFoundState,
} from "@/components/ui/StateViews";
import {
  useAddCommentMutation,
  useDeleteCommentMutation,
  usePostDetail,
  useUpdateCommentMutation,
} from "@/hooks/useSupabaseQueries";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { commentSchema } from "@/lib/validations";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";
import type { CommentItem } from "@/types/database";

export default function PostDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const postId = typeof id === "string" ? id : "";
  const { colors } = useTheme();
  const { user, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const detailQuery = usePostDetail(postId);
  const addComment = useAddCommentMutation(postId);
  const updateComment = useUpdateCommentMutation(postId);
  const deleteComment = useDeleteCommentMutation(postId);

  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [reportCommentId, setReportCommentId] = useState<string | null>(null);

  const handleAddComment = async () => {
    const parsed = commentSchema.safeParse({ postId, content: draft });
    if (!parsed.success) {
      showToast(
        parsed.error.issues[0]?.message ?? "Comment cannot be empty.",
        "error"
      );
      return;
    }
    try {
      await addComment.mutateAsync(parsed.data.content);
      setDraft("");
      showToast("Comment posted.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const handleSaveEdit = async (commentId: string) => {
    const parsed = commentSchema.safeParse({ postId, content: editingText });
    if (!parsed.success) {
      showToast(
        parsed.error.issues[0]?.message ?? "Comment cannot be empty.",
        "error"
      );
      return;
    }
    try {
      await updateComment.mutateAsync({
        commentId,
        content: parsed.data.content,
      });
      setEditingId(null);
      setEditingText("");
      showToast("Comment updated.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const confirmDelete = (comment: CommentItem) => {
    Alert.alert("Delete comment", "Remove this comment permanently?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteComment.mutateAsync(comment.id);
            showToast("Comment deleted.", "success");
          } catch (err) {
            showToast(getErrorMessage(err), "error");
          }
        },
      },
    ]);
  };

  return (
    <ScreenWrapper
      keyboardAvoiding
      onRefresh={() => detailQuery.refetch()}
      refreshing={detailQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Community Discussion"
        title="Community Post"
      />

      {detailQuery.isLoading ? (
        <LoadingBlock label="Loading post..." />
      ) : detailQuery.isError ? (
        <ErrorState
          error={detailQuery.error}
          onRetry={() => detailQuery.refetch()}
        />
      ) : !detailQuery.data ? (
        <NotFoundState
          title="Post not found"
          message="This community post may have been removed or is not publicly available."
        />
      ) : (
        <View style={styles.stack}>
          <PostCard post={detailQuery.data.post} hideDetailLink />

          <Text style={[styles.commentsTitle, { color: colors.textPrimary }]}>
            Comments ({detailQuery.data.comments.length})
          </Text>

          {isActiveMember ? (
            <GlassCard padding="sm" style={styles.composerCard}>
              <View style={styles.composerRow}>
                <View style={styles.inputWrap}>
                  <Input
                    placeholder="Write a respectful comment..."
                    value={draft}
                    onChangeText={setDraft}
                    maxLength={1000}
                  />
                </View>
                <Pressable
                  onPress={handleAddComment}
                  disabled={addComment.isPending || !draft.trim()}
                  style={[
                    styles.sendBtn,
                    {
                      backgroundColor: colors.primary,
                      opacity: addComment.isPending || !draft.trim() ? 0.5 : 1,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Submit comment"
                >
                  {addComment.isPending ? (
                    <ActivityIndicator size="small" color={colors.textInverse} />
                  ) : (
                    <Send size={18} color={colors.textInverse} />
                  )}
                </Pressable>
              </View>
            </GlassCard>
          ) : (
            <GlassCard padding="sm">
              <Text style={[styles.muted, { color: colors.textMuted }]}>
                Sign in with an active member account to add comments.
              </Text>
            </GlassCard>
          )}

          {detailQuery.data.comments.length === 0 ? (
            <GlassCard>
              <Text style={[styles.muted, { color: colors.textMuted }]}>
                No comments yet.
              </Text>
            </GlassCard>
          ) : (
            detailQuery.data.comments.map((comment) => {
              const isOwn = Boolean(user && comment.author_id === user.id);
              const isEditing = editingId === comment.id;
              const name =
                comment.author?.safe_display_name ?? "Community Member";

              return (
                <GlassCard key={comment.id} padding="md" style={styles.commentCard}>
                  <View style={styles.commentHead}>
                    <View style={styles.authorRow}>
                      <AvatarInitials name={name} size={32} />
                      <View>
                        <Text
                          style={[
                            styles.authorName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {name}
                        </Text>
                        <Text style={[styles.time, { color: colors.textMuted }]}>
                          {formatRelativeTime(comment.created_at)}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.commentActions}>
                      {isOwn ? (
                        <>
                          <Pressable
                            onPress={() => {
                              setEditingId(comment.id);
                              setEditingText(comment.content);
                            }}
                            hitSlop={10}
                            accessibilityRole="button"
                            accessibilityLabel="Edit comment"
                          >
                            <Pencil size={15} color={colors.textMuted} />
                          </Pressable>
                          <Pressable
                            onPress={() => confirmDelete(comment)}
                            hitSlop={10}
                            accessibilityRole="button"
                            accessibilityLabel="Delete comment"
                          >
                            <Trash2 size={15} color={colors.danger} />
                          </Pressable>
                        </>
                      ) : isActiveMember ? (
                        <Pressable
                          onPress={() => setReportCommentId(comment.id)}
                          hitSlop={10}
                          accessibilityRole="button"
                          accessibilityLabel="Report comment"
                        >
                          <Flag size={15} color={colors.textMuted} />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>

                  {isEditing ? (
                    <View style={styles.editWrap}>
                      <Input
                        value={editingText}
                        onChangeText={setEditingText}
                        multiline
                      />
                      <View style={styles.editBtns}>
                        <Button
                          title="Cancel"
                          variant="ghost"
                          size="sm"
                          onPress={() => setEditingId(null)}
                        />
                        <Button
                          title="Save"
                          size="sm"
                          loading={updateComment.isPending}
                          onPress={() => handleSaveEdit(comment.id)}
                        />
                      </View>
                    </View>
                  ) : (
                    <Text
                      style={[
                        styles.commentText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {comment.content}
                    </Text>
                  )}
                </GlassCard>
              );
            })
          )}
        </View>
      )}

      {reportCommentId ? (
        <ReportModal
          visible
          targetType="comment"
          targetId={reportCommentId}
          onClose={() => setReportCommentId(null)}
        />
      ) : null}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: SPACING.md,
  },
  commentsTitle: {
    fontSize: 17,
    fontWeight: "800",
    marginTop: SPACING.xs,
  },
  composerCard: {
    borderRadius: RADII.lg,
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  inputWrap: {
    flex: 1,
  },
  sendBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  muted: {
    fontSize: 13.5,
  },
  commentCard: {
    gap: SPACING.sm,
  },
  commentHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  authorName: {
    fontSize: 14,
    fontWeight: "700",
  },
  time: {
    fontSize: 11.5,
  },
  commentActions: {
    flexDirection: "row",
    gap: SPACING.md,
  },
  commentText: {
    fontSize: 14.5,
    lineHeight: 20,
  },
  editWrap: {
    gap: SPACING.sm,
  },
  editBtns: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: SPACING.sm,
  },
});
