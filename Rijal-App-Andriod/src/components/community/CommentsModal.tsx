import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Flag, Pencil, Send, Trash2, X } from "lucide-react-native";
import { ReportModal } from "@/components/community/ReportModal";
import { AvatarInitials } from "@/components/ui/AvatarInitials";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ErrorState } from "@/components/ui/StateViews";
import {
  useAddCommentMutation,
  useDeleteCommentMutation,
  usePostComments,
  useUpdateCommentMutation,
} from "@/hooks/useSupabaseQueries";
import { formatRelativeTime, getErrorMessage } from "@/lib/format";
import { commentSchema } from "@/lib/validations";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";
import type { CommentItem } from "@/types/database";

interface CommentsModalProps {
  visible: boolean;
  postId: string;
  onClose: () => void;
}

export function CommentsModal({
  visible,
  postId,
  onClose,
}: CommentsModalProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user, isActiveMember } = useAuth();
  const { showToast } = useToast();

  const { data, isLoading, isError, error, isRefetching, refetch } = usePostComments(postId, visible);
  const addComment = useAddCommentMutation(postId);
  const updateComment = useUpdateCommentMutation(postId);
  const deleteComment = useDeleteCommentMutation(postId);

  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [reportCommentId, setReportCommentId] = useState<string | null>(null);

  const comments = data?.comments ?? [];

  const handleSend = async () => {
    const parsed = commentSchema.safeParse({ postId, content: draft });
    if (!parsed.success) {
      showToast(
        parsed.error.issues[0]?.message ?? "Please enter a comment.",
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
            showToast("Comment removed.", "success");
          } catch (err) {
            showToast(getErrorMessage(err), "error");
          }
        },
      },
    ]);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.backdrop, { backgroundColor: colors.overlayBackdrop }]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
              paddingBottom: Math.max(insets.bottom, SPACING.md),
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <Text style={[styles.title, { color: colors.heading }]}>
              Comments ({comments.length})
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close comments"
            >
              <X size={20} color={colors.textMuted} />
            </Pressable>
          </View>

          {isLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : isError ? (
            <View style={styles.listContent}>
              <ErrorState error={error} onRetry={() => void refetch()} />
            </View>
          ) : (
            <FlatList
              data={comments}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.listContent}
              ListEmptyComponent={
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                  No comments yet. Share an encouraging reflection below.
                </Text>
              }
              onRefresh={refetch}
              refreshing={isRefetching}
              renderItem={({ item }) => {
                const isOwn = Boolean(user && item.author_id === user.id);
                const isEditing = editingId === item.id;
                const displayName =
                  item.author?.safe_display_name ?? "Community Member";

                return (
                  <View
                    style={[
                      styles.commentCard,
                      {
                        backgroundColor: colors.surfaceMuted,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={styles.commentHead}>
                      <View style={styles.authorRow}>
                        <AvatarInitials name={displayName} size={30} />
                        <View>
                          <Text
                            style={[
                              styles.authorName,
                              { color: colors.textPrimary },
                            ]}
                          >
                            {displayName}
                          </Text>
                          <Text
                            style={[
                              styles.timestamp,
                              { color: colors.textMuted },
                            ]}
                          >
                            {formatRelativeTime(item.created_at)}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.commentActions}>
                        {isOwn ? (
                          <>
                            <Pressable
                              onPress={() => {
                                setEditingId(item.id);
                                setEditingText(item.content);
                              }}
                              hitSlop={10}
                              accessibilityRole="button"
                              accessibilityLabel="Edit comment"
                            >
                              <Pencil size={15} color={colors.textMuted} />
                            </Pressable>
                            <Pressable
                              onPress={() => confirmDelete(item)}
                              hitSlop={10}
                              accessibilityRole="button"
                              accessibilityLabel="Delete comment"
                            >
                              <Trash2 size={15} color={colors.danger} />
                            </Pressable>
                          </>
                        ) : isActiveMember ? (
                          <Pressable
                            onPress={() => setReportCommentId(item.id)}
                            hitSlop={10}
                            accessibilityRole="button"
                            accessibilityLabel="Report comment"
                          >
                            <Flag size={14} color={colors.textMuted} />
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
                            onPress={() => handleSaveEdit(item.id)}
                            loading={updateComment.isPending}
                          />
                        </View>
                      </View>
                    ) : (
                      <Text
                        style={[
                          styles.commentBody,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {item.content}
                      </Text>
                    )}
                  </View>
                );
              }}
            />
          )}

          <View
            style={[styles.composer, { borderTopColor: colors.border }]}
          >
            {isActiveMember ? (
              <View style={styles.inputRow}>
                <View style={styles.flexInput}>
                  <Input
                    placeholder="Write a respectful comment..."
                    value={draft}
                    onChangeText={setDraft}
                    maxLength={1000}
                  />
                </View>
                <Pressable
                  onPress={handleSend}
                  disabled={addComment.isPending || !draft.trim()}
                  style={[
                    styles.sendBtn,
                    {
                      backgroundColor: colors.primary,
                      opacity:
                        addComment.isPending || !draft.trim() ? 0.5 : 1,
                    },
                  ]}
                  accessibilityLabel="Post comment"
                >
                  {addComment.isPending ? (
                    <ActivityIndicator size="small" color={colors.textInverse} />
                  ) : (
                    <Send size={18} color={colors.textInverse} />
                  )}
                </Pressable>
              </View>
            ) : (
              <Text style={[styles.signInNote, { color: colors.textMuted }]}>
                Sign in with an active member account to leave comments.
              </Text>
            )}
          </View>
        </View>

        {reportCommentId ? (
          <ReportModal
            visible
            targetType="comment"
            targetId={reportCommentId}
            onClose={() => setReportCommentId(null)}
          />
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    height: "78%",
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
    borderWidth: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    borderBottomWidth: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: "800",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  emptyText: {
    textAlign: "center",
    fontSize: 14,
    paddingVertical: SPACING.xl,
  },
  commentCard: {
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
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
    fontSize: 13.5,
    fontWeight: "700",
  },
  timestamp: {
    fontSize: 11.5,
  },
  commentActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  commentBody: {
    fontSize: 14,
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
  composer: {
    borderTopWidth: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  flexInput: {
    flex: 1,
  },
  sendBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  signInNote: {
    textAlign: "center",
    fontSize: 13,
    paddingVertical: SPACING.sm,
  },
});
