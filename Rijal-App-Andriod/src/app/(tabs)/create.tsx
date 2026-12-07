import React, { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ImagePlus,
  MapPin,
  ShieldAlert,
  Tag,
  X,
} from "lucide-react-native";
import { AvatarInitials } from "@/components/ui/AvatarInitials";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { AuthRequiredCard } from "@/components/ui/StateViews";
import {
  queryKeys,
  useDeleteOwnPostMutation,
  useMasjids,
  useMediaUploadStatus,
  useUserMemberships,
} from "@/hooks/useSupabaseQueries";
import {
  uploadPendingPostImageApi,
} from "@/lib/api-client";
import {
  MEDIA_QUOTAS,
  POST_CATEGORY_LABELS,
  POST_CATEGORY_OPTIONS,
} from "@/lib/constants";
import {
  formatCreatePostError,
  resolveUploadPreflightState,
  submitCreatePostFlow,
} from "@/lib/create-post-flow";
import { formatBytes, getErrorMessage } from "@/lib/format";
import {
  type ProcessedMobileImage,
  processPickedImageForUpload,
} from "@/lib/media-processor";
import {
  createPendingPostDirect,
  deleteOwnPendingPostDirect,
} from "@/lib/supabase-data";
import { createPostSchema } from "@/lib/validations";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";
import type { PostCategory } from "@/types/database";

const CATEGORY_PICKER = POST_CATEGORY_OPTIONS.map((c) => ({
  value: c.value,
  label: c.label,
}));

export default function CreatePostScreen() {
  const { colors } = useTheme();
  const { user, profile, isAuthenticated, isActiveMember, refreshProfile } =
    useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();

  const masjidsQuery = useMasjids();
  const membershipsQuery = useUserMemberships();
  const uploadStatusQuery = useMediaUploadStatus();
  const deletePostMutation = useDeleteOwnPostMutation();

  const [chapterId, setChapterId] = useState("");
  const [activityCategory, setActivityCategory] =
    useState<PostCategory>("fajr_gathering");
  const [content, setContent] = useState("");
  const [containsMinorImagery, setContainsMinorImagery] = useState(false);
  const [parentalConsentAttested, setParentalConsentAttested] = useState(false);
  const [images, setImages] = useState<ProcessedMobileImage[]>([]);
  const [processingImages, setProcessingImages] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Recovery state if post row succeeded but media upload failed partway
  const [failedPostId, setFailedPostId] = useState<string | null>(null);
  const [failedUploadIndex, setFailedUploadIndex] = useState<number>(0);
  const [uploadedIndices, setUploadedIndices] = useState<number[]>([]);
  const [uploadRollbackError, setUploadRollbackError] = useState<string | null>(
    null
  );
  const [rollbackFailedNotice, setRollbackFailedNotice] = useState(false);

  const primaryChapterId = membershipsQuery.data?.memberships[0]?.chapter_id;
  const selectedChapterId = chapterId || primaryChapterId || "";

  const masjidOptions = useMemo(
    () =>
      (masjidsQuery.data ?? []).map((m) => ({
        value: m.id,
        label: m.name,
        subtitle: `${m.area}, ${m.district}`,
      })),
    [masjidsQuery.data]
  );

  const selectedMasjid = useMemo(
    () => (masjidsQuery.data ?? []).find((m) => m.id === selectedChapterId),
    [masjidsQuery.data, selectedChapterId]
  );

  const quotaUsed =
    uploadStatusQuery.data?.quotaUsedBytes ?? profile?.storage_bytes_used ?? 0;
  const quotaLimit =
    uploadStatusQuery.data?.quotaLimitBytes ??
    MEDIA_QUOTAS.USER_TOTAL_BYTES_QUOTA;
  const quotaPct = Math.min(100, Math.round((quotaUsed / quotaLimit) * 100));
  const uploadPreflight = resolveUploadPreflightState({
    isLoading: uploadStatusQuery.isLoading,
    isError: uploadStatusQuery.isError,
    error: uploadStatusQuery.error,
    data: uploadStatusQuery.data,
  });

  const resetComposer = () => {
    setContent("");
    setContainsMinorImagery(false);
    setParentalConsentAttested(false);
    setImages([]);
    setFailedPostId(null);
    setFailedUploadIndex(0);
    setUploadedIndices([]);
    setUploadRollbackError(null);
    setRollbackFailedNotice(false);
    setErrors({});
  };

  const handlePickPhotos = async () => {
    if (failedPostId) return;
    if (!uploadPreflight.canPickPhotos) {
      showToast(
        uploadPreflight.reason ?? "Photo uploads are currently unavailable.",
        uploadPreflight.status === "checking" ? "info" : "error"
      );
      if (uploadPreflight.shouldShowRetry && !uploadStatusQuery.isFetching) {
        void uploadStatusQuery.refetch();
      }
      return;
    }

    const remaining = MEDIA_QUOTAS.MAX_IMAGES_PER_POST - images.length;
    if (remaining <= 0) {
      showToast(
        `Maximum ${MEDIA_QUOTAS.MAX_IMAGES_PER_POST} photos per post.`,
        "info"
      );
      return;
    }

    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showToast("Photo library permission is needed to attach images.", "error");
      return;
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: remaining > 1,
      selectionLimit: remaining,
      quality: 1,
    });

    if (picked.canceled || !picked.assets.length) return;

    setProcessingImages(true);
    try {
      const processed: ProcessedMobileImage[] = [];
      let firstError: string | null = null;
      for (const asset of picked.assets.slice(0, remaining)) {
        try {
          const next = await processPickedImageForUpload(asset);
          processed.push(next);
        } catch (err) {
          if (!firstError) {
            firstError = getErrorMessage(err);
          }
        }
      }
      if (processed.length > 0) {
        setImages((prev) =>
          [...prev, ...processed].slice(0, MEDIA_QUOTAS.MAX_IMAGES_PER_POST)
        );
      }
      if (firstError) {
        showToast(
          processed.length > 0
            ? `Added ${processed.length} photo(s); skipped 1: ${firstError}`
            : firstError,
          "error"
        );
      }
    } finally {
      setProcessingImages(false);
    }
  };

  const handleSubmit = async () => {
    if (!user || !isActiveMember) return;
    if (submittingRef.current || processingImages) return;

    const parsed = createPostSchema.safeParse({
      chapterId: selectedChapterId,
      content,
      activityCategory,
      containsMinorImagery,
      parentalConsentAttested: containsMinorImagery
        ? parentalConsentAttested
        : false,
    });

    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }

    setErrors({});
    setUploadRollbackError(null);
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const flowResult = await submitCreatePostFlow({
        images,
        preflight: uploadPreflight,
        existingFailedPostId: failedPostId,
        existingFailedUploadIndex: failedUploadIndex,
        existingUploadedIndices: uploadedIndices,
        createPendingPost: () =>
          createPendingPostDirect({
            authorId: user.id,
            chapterId: parsed.data.chapterId,
            content: parsed.data.content,
            activityCategory: parsed.data.activityCategory,
            containsMinorImagery: parsed.data.containsMinorImagery,
            parentalConsentAttested: parsed.data.parentalConsentAttested,
          }),
        uploadImage: async (targetPostId, item, index) => {
          await uploadPendingPostImageApi({
            postId: targetPostId,
            displayOrder: index,
            width: item.width,
            height: item.height,
            sha256: item.sha256,
            thumbSha256: item.thumbSha256,
            mainUri: item.mainUri,
            thumbUri: item.thumbUri,
          });
        },
        rollbackEmptyPendingPost: (targetPostId) =>
          deleteOwnPendingPostDirect(user.id, targetPostId),
        onUploadProgress: (current, total) => {
          setUploadProgress({ current, total });
        },
      });

      setUploadProgress(null);

      if (flowResult.outcome === "preflight_blocked") {
        showToast(flowResult.message, "error");
        if (uploadPreflight.shouldShowRetry && !uploadStatusQuery.isFetching) {
          void uploadStatusQuery.refetch();
        }
        return;
      }

      if (flowResult.outcome === "upload_failed_rolled_back") {
        if (__DEV__) {
          console.warn("[CreatePost] Image upload rolled back:", flowResult.error);
        }
        setUploadRollbackError(flowResult.message);
        showToast(flowResult.message, "error");
        return;
      }

      if (flowResult.outcome === "upload_failed_draft_kept") {
        if (__DEV__) {
          console.warn("[CreatePost] Image upload failed:", flowResult.error);
        }
        setFailedPostId(flowResult.postId);
        setFailedUploadIndex(flowResult.failedIndex);
        setUploadedIndices(flowResult.uploadedIndices);
        setRollbackFailedNotice(flowResult.rollbackFailed);
        showToast(flowResult.message, "error");
        return;
      }

      await refreshProfile();
      queryClient.invalidateQueries({ queryKey: queryKeys.ownPosts(user.id) });
      queryClient.invalidateQueries({
        queryKey: queryKeys.mediaUploadStatus(user.id),
      });
      resetComposer();
      showToast(
        "Post submitted for Masjid moderator review. Track it in your Profile.",
        "success"
      );
      router.push("/(tabs)/profile");
    } catch (err) {
      setUploadProgress(null);
      showToast(formatCreatePostError(err), "error");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleContinueSavedPost = async () => {
    if (!user) return;
    await refreshProfile();
    queryClient.invalidateQueries({ queryKey: queryKeys.ownPosts(user.id) });
    const keptPhotosCount = uploadedIndices.length;
    resetComposer();
    showToast(
      keptPhotosCount > 0
        ? `Post saved with ${keptPhotosCount} uploaded photo(s) for moderator review.`
        : "Saved as a text post and sent for moderator review.",
      "success"
    );
    router.push("/(tabs)/profile");
  };

  const handleDiscardDraft = () => {
    if (!failedPostId || !user) return;
    Alert.alert(
      "Discard Saved Draft",
      "Remove this pending post draft and any uploaded photos permanently?",
      [
        { text: "Keep Draft", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: async () => {
            try {
              if (uploadedIndices.length === 0) {
                await deleteOwnPendingPostDirect(user.id, failedPostId);
              } else {
                await deletePostMutation.mutateAsync(failedPostId);
              }
              resetComposer();
              showToast("Draft discarded cleanly.", "info");
            } catch (err) {
              showToast(formatCreatePostError(err), "error");
            }
          },
        },
      ]
    );
  };

  if (!isAuthenticated) {
    return (
      <ScreenWrapper withTabClearance>
        <PageHeader
          eyebrow="Share Reflection"
          title="New Reflection"
          subtitle="Post Fajr highlights & Masjid announcements"
        />
        <AuthRequiredCard message="Sign in with an active member account to submit community posts for review." />
      </ScreenWrapper>
    );
  }

  if (!isActiveMember) {
    return (
      <ScreenWrapper withTabClearance>
        <PageHeader eyebrow="Share Reflection" title="New Reflection" />
        <GlassCard variant="glass">
          <View style={styles.restrictedBox}>
            <Text
              style={[
                styles.noticeText,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Your account must be active before submitting community posts.
              Check your profile or settings for account status.
            </Text>
            <Button
              title="Check Profile & Settings"
              size="sm"
              variant="secondary"
              onPress={() => router.push("/settings")}
            />
          </View>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const isLockedForRetry = Boolean(failedPostId);

  return (
    <ScreenWrapper withTabClearance keyboardAvoiding>
      {/* Stitch Composer Header */}
      <View style={styles.composerBar}>
        <Pressable
          onPress={() => {
            if (isLockedForRetry) {
              Alert.alert(
                "Pending Draft Saved",
                failedUploadIndex > 0 || uploadedIndices.length > 0
                  ? `Your reflection is saved in pending review with ${uploadedIndices.length} uploaded photo(s). Keep it or discard it?`
                  : "Your reflection text is saved in pending review without photos. Keep it or discard it?",
                [
                  { text: "Keep Editing", style: "cancel" },
                  {
                    text: "Keep Pending Post",
                    onPress: () => {
                      void handleContinueSavedPost();
                    },
                  },
                  {
                    text: "Discard Draft",
                    style: "destructive",
                    onPress: () => {
                      handleDiscardDraft();
                    },
                  },
                ]
              );
              return;
            }
            if (content.trim().length > 0 || images.length > 0) {
              Alert.alert(
                "Discard Reflection",
                "Clear your unsaved reflection and go back?",
                [
                  { text: "Keep Editing", style: "cancel" },
                  {
                    text: "Discard",
                    style: "destructive",
                    onPress: () => {
                      resetComposer();
                      router.back();
                    },
                  },
                ]
              );
              return;
            }
            resetComposer();
            router.back();
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Cancel reflection"
          style={styles.cancelBtn}
        >
          <Text
            style={[
              styles.cancelText,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Cancel
          </Text>
        </Pressable>

        <Text
          style={[
            styles.composerTitle,
            { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
          ]}
        >
          New Reflection
        </Text>

        <Button
          title={isLockedForRetry ? "Retry" : "Publish"}
          size="sm"
          loading={submitting}
          disabled={processingImages}
          onPress={handleSubmit}
        />
      </View>

      {/* Media Quota Strip */}
      <GlassCard variant="surface" padding="sm" style={styles.quotaCard}>
        <View style={styles.quotaTop}>
          <Text
            style={[
              styles.quotaLabel,
              { color: colors.textSecondary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Media Quota
          </Text>
          <Text
            style={[
              styles.quotaValue,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.mono },
            ]}
          >
            {formatBytes(quotaUsed)} / {formatBytes(quotaLimit)}
          </Text>
        </View>
        <View
          style={[styles.progressTrack, { backgroundColor: colors.surfaceLow }]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${quotaPct}%`,
                backgroundColor:
                  quotaPct >= 85 ? colors.amberFlare : colors.primary,
              },
            ]}
          />
        </View>
        {uploadPreflight.status === "ready" && uploadPreflight.reason ? (
          <Text
            style={[
              styles.warnText,
              { color: colors.warning, fontFamily: FONT_FAMILIES.body },
            ]}
          >
            {uploadPreflight.reason}
          </Text>
        ) : null}
        {uploadPreflight.status !== "ready" ? (
          <View style={styles.preflightNoticeRow}>
            <Text
              style={[
                styles.warnText,
                styles.preflightNoticeText,
                {
                  color:
                    uploadPreflight.status === "checking"
                      ? colors.textMuted
                      : colors.danger,
                  fontFamily: FONT_FAMILIES.body,
                },
              ]}
            >
              {uploadPreflight.reason}
              {uploadPreflight.status !== "checking"
                ? " Text-only posts can still be submitted below."
                : ""}
            </Text>
            {uploadPreflight.shouldShowRetry ? (
              <Button
                title="Retry Check"
                size="sm"
                variant="secondary"
                loading={uploadStatusQuery.isFetching}
                onPress={() => void uploadStatusQuery.refetch()}
              />
            ) : null}
          </View>
        ) : null}
      </GlassCard>

      {uploadRollbackError && !failedPostId ? (
        <GlassCard variant="amber" style={styles.recoveryCard}>
          <View style={styles.recoveryHead}>
            <ShieldAlert size={20} color={colors.danger} />
            <Text
              style={[
                styles.recoveryTitle,
                {
                  color: colors.onTertiaryContainer,
                  fontFamily: FONT_FAMILIES.bodyBold,
                },
              ]}
            >
              Photo upload failed
            </Text>
          </View>
          <Text
            style={[
              styles.recoveryBody,
              { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
            ]}
          >
            {uploadRollbackError} Your draft was kept here without leaving an
            incomplete post in the moderation queue.
          </Text>
          <View style={styles.recoveryActions}>
            <Button
              title="Retry with Photos"
              onPress={handleSubmit}
              loading={submitting}
              size="sm"
            />
            <Button
              title="Remove Photos"
              onPress={() => {
                setImages([]);
                setUploadRollbackError(null);
              }}
              variant="secondary"
              size="sm"
            />
          </View>
        </GlassCard>
      ) : null}

      {failedPostId ? (
        <GlassCard variant="amber" style={styles.recoveryCard}>
          <View style={styles.recoveryHead}>
            <ShieldAlert size={20} color={colors.danger} />
            <Text
              style={[
                styles.recoveryTitle,
                {
                  color: colors.onTertiaryContainer,
                  fontFamily: FONT_FAMILIES.bodyBold,
                },
              ]}
            >
              Image upload interrupted
            </Text>
          </View>
          <Text
            style={[
              styles.recoveryBody,
              { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
            ]}
          >
            {rollbackFailedNotice
              ? "Photo upload failed and the temporary draft could not be automatically removed. "
              : "Your reflection text was saved in pending review, "}
            {rollbackFailedNotice
              ? "Retry uploading, continue text-only, or discard the draft."
              : `but image ${failedUploadIndex + 1} could not finish uploading. Retry uploading, keep it as saved, or discard the draft.`}
          </Text>
          <View style={styles.recoveryActions}>
            <Button
              title="Retry Image Upload"
              onPress={handleSubmit}
              loading={submitting}
              size="sm"
            />
            <Button
              title={
                uploadedIndices.length > 0
                  ? `Keep Post (${uploadedIndices.length} Photo)`
                  : "Continue Text-Only"
              }
              onPress={handleContinueSavedPost}
              variant="secondary"
              size="sm"
            />
            <Button
              title="Discard Draft"
              onPress={handleDiscardDraft}
              variant="danger"
              size="sm"
              loading={deletePostMutation.isPending}
            />
          </View>
        </GlassCard>
      ) : null}

      {/* Main Liquid Glass Composer Card */}
      <GlassCard variant="glass" padding="lg" style={styles.formCard}>
        <View style={styles.authorHeader}>
          <View style={styles.authorLeft}>
            <AvatarInitials name={profile?.display_name ?? "RF"} size={40} />
            <View style={styles.authorMeta}>
              <Text
                style={[
                  styles.authorName,
                  { color: colors.heading, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
                numberOfLines={1}
              >
                {profile?.display_name}
              </Text>
              <Text
                style={[
                  styles.authorCircle,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
                numberOfLines={1}
              >
                {selectedMasjid
                  ? `Posting to ${selectedMasjid.name}`
                  : "Select an approved Masjid"}
              </Text>
            </View>
          </View>
          <Badge
            label={POST_CATEGORY_LABELS[activityCategory] ?? "Reflection"}
            tone="primary"
          />
        </View>

        <Input
          placeholder="Share a morning reflection, Masjid update, or invitation..."
          value={content}
          onChangeText={setContent}
          multiline
          maxLength={2500}
          editable={!isLockedForRetry}
          error={errors.content}
          helperText={`${content.trim().length}/2500 characters · Enters moderator review before publishing`}
        />

        {/* Photo Previews */}
        {images.length > 0 ? (
          <View style={styles.previewStack}>
            {images.map((img, idx) => {
              const alreadyUploaded =
                isLockedForRetry && uploadedIndices.includes(idx);
              return (
                <View
                  key={img.id}
                  style={[
                    styles.previewBanner,
                    { borderColor: colors.borderStrong },
                  ]}
                >
                  <Image
                    source={{ uri: img.thumbUri }}
                    style={styles.previewImg}
                    contentFit="cover"
                  />
                  {!isLockedForRetry ? (
                    <Pressable
                      onPress={() =>
                        setImages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      style={styles.removeImgBtn}
                      accessibilityLabel="Remove photo"
                    >
                      <X size={16} color="#F5F2E9" />
                    </Pressable>
                  ) : null}
                  <View
                    style={[
                      styles.previewStatusBar,
                      { backgroundColor: colors.glassBgElevated },
                    ]}
                  >
                    <Text
                      style={[
                        styles.sizeText,
                        {
                          color: colors.success,
                          fontFamily: FONT_FAMILIES.bodyBold,
                        },
                      ]}
                    >
                      {alreadyUploaded ? "Uploaded" : "Ready (WebP)"} ·{" "}
                      {formatBytes(img.mainBytes)}
                    </Text>
                    <CheckCircle2 size={15} color={colors.success} />
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {/* Pickers */}
        <View pointerEvents={isLockedForRetry ? "none" : "auto"}>
          <PickerField
            label="Masjid"
            placeholder="Select an approved Masjid"
            value={selectedChapterId}
            options={masjidOptions}
            onChange={setChapterId}
            error={errors.chapterId}
            modalTitle="Choose Masjid"
          />
        </View>

        <View pointerEvents={isLockedForRetry ? "none" : "auto"}>
          <PickerField
            label="Activity Category"
            value={activityCategory}
            options={CATEGORY_PICKER}
            onChange={(val) => setActivityCategory(val as PostCategory)}
            modalTitle="Select Category"
          />
        </View>

        {/* Child Safeguarding Box */}
        <View
          style={[
            styles.safeguardBox,
            {
              backgroundColor: colors.surfaceLow,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <Pressable
            disabled={isLockedForRetry}
            onPress={() => {
              const next = !containsMinorImagery;
              setContainsMinorImagery(next);
              if (!next) setParentalConsentAttested(false);
            }}
            accessibilityRole="switch"
            accessibilityState={{ checked: containsMinorImagery, disabled: isLockedForRetry }}
            accessibilityLabel="Includes identifiable youth or minors"
            style={styles.switchRow}
          >
            <View style={styles.switchCopy}>
              <Text
                style={[
                  styles.switchTitle,
                  { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
                ]}
              >
                Includes identifiable youth / minors?
              </Text>
              <Text
                style={[
                  styles.switchSub,
                  { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                ]}
              >
                Required check for child-safeguarding review.
              </Text>
            </View>
            <Switch
              disabled={isLockedForRetry}
              value={containsMinorImagery}
              onValueChange={(next) => {
                setContainsMinorImagery(next);
                if (!next) setParentalConsentAttested(false);
              }}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor={colors.switchThumb}
            />
          </Pressable>

          {containsMinorImagery ? (
            <Pressable
              disabled={isLockedForRetry}
              onPress={() => setParentalConsentAttested((v) => !v)}
              accessibilityRole="switch"
              accessibilityState={{ checked: parentalConsentAttested, disabled: isLockedForRetry }}
              accessibilityLabel="Confirm parent or guardian consent for minors"
              style={styles.consentRow}
            >
              <Switch
                disabled={isLockedForRetry}
                value={parentalConsentAttested}
                onValueChange={setParentalConsentAttested}
                trackColor={{
                  false: colors.borderStrong,
                  true: colors.primary,
                }}
                thumbColor={colors.switchThumb}
              />
              <Text
                style={[
                  styles.consentText,
                  { color: colors.textPrimary, fontFamily: FONT_FAMILIES.body },
                ]}
              >
                I confirm explicit parent or legal guardian consent has been
                obtained for any identifiable minors shown.
              </Text>
            </Pressable>
          ) : null}
          {errors.parentalConsentAttested ? (
            <Text style={[styles.errText, { color: colors.danger }]}>
              {errors.parentalConsentAttested}
            </Text>
          ) : null}
        </View>
      </GlassCard>

      {/* Stitch Bottom Attachment Bar ("Add to post") */}
      <GlassCard variant="surface" padding="sm" style={styles.attachmentBar}>
        <View style={styles.attachmentRow}>
          <Text
            style={[
              styles.attachmentTitle,
              { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Add to post ({images.length}/{MEDIA_QUOTAS.MAX_IMAGES_PER_POST})
          </Text>

          <View style={styles.attachmentIcons}>
            <Pressable
              onPress={() => void handlePickPhotos()}
              disabled={
                !uploadPreflight.canPickPhotos ||
                processingImages ||
                images.length >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST ||
                isLockedForRetry
              }
              accessibilityLabel="Add photo"
              style={[
                styles.attachOrb,
                {
                  backgroundColor: colors.accentSoft,
                  opacity:
                    !uploadPreflight.canPickPhotos ||
                    images.length >= MEDIA_QUOTAS.MAX_IMAGES_PER_POST ||
                    isLockedForRetry
                      ? 0.5
                      : 1,
                },
              ]}
            >
              {processingImages ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <ImagePlus size={18} color={colors.primary} />
              )}
            </Pressable>

            <View
              style={[
                styles.attachOrb,
                {
                  backgroundColor: colors.surfaceLow,
                  borderColor: colors.border,
                  borderWidth: 1,
                },
              ]}
            >
              <MapPin size={17} color={colors.primary} />
            </View>

            <View
              style={[
                styles.attachOrb,
                {
                  backgroundColor: colors.surfaceLow,
                  borderColor: colors.border,
                  borderWidth: 1,
                },
              ]}
            >
              <Tag size={17} color={colors.primary} />
            </View>
          </View>
        </View>
      </GlassCard>

      <Button
        title={
          failedPostId ? "Retry Image Upload" : "Submit Reflection for Review"
        }
        onPress={handleSubmit}
        loading={submitting}
        disabled={processingImages}
        loadingLabel={
          uploadProgress
            ? `Uploading photo ${uploadProgress.current} of ${uploadProgress.total}...`
            : "Submitting reflection..."
        }
        fullWidth
      />
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  composerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: SPACING.md,
  },
  cancelBtn: {
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.xs,
  },
  cancelText: {
    fontSize: 14,
  },
  composerTitle: {
    fontSize: 22,
    lineHeight: 28,
  },
  restrictedBox: {
    gap: SPACING.md,
  },
  noticeText: {
    fontSize: 14,
    lineHeight: 20,
  },
  quotaCard: {
    gap: SPACING.xs + 2,
    marginBottom: SPACING.md,
  },
  quotaTop: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  quotaLabel: {
    fontSize: 12.5,
  },
  quotaValue: {
    fontSize: 12,
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 4,
  },
  warnText: {
    fontSize: 12,
    lineHeight: 16,
  },
  preflightNoticeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  preflightNoticeText: {
    flex: 1,
  },
  recoveryCard: {
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  recoveryHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  recoveryTitle: {
    fontSize: 15,
  },
  recoveryBody: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  recoveryActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  formCard: {
    gap: SPACING.md,
    marginBottom: SPACING.md,
  },
  authorHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  authorLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
  },
  authorMeta: {
    flex: 1,
    gap: 1,
  },
  authorName: {
    fontSize: 15.5,
  },
  authorCircle: {
    fontSize: 11.5,
  },
  previewStack: {
    gap: SPACING.sm,
  },
  previewBanner: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    overflow: "hidden",
  },
  previewImg: {
    width: "100%",
    height: 176,
  },
  removeImgBtn: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(6, 11, 22, 0.74)",
    alignItems: "center",
    justifyContent: "center",
  },
  previewStatusBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 3,
  },
  sizeText: {
    fontSize: 11.5,
  },
  safeguardBox: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    fontSize: 13.5,
  },
  switchSub: {
    fontSize: 12,
  },
  consentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
  },
  consentText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
  errText: {
    fontSize: 12,
    fontWeight: "600",
  },
  attachmentBar: {
    marginBottom: SPACING.md,
  },
  attachmentRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  attachmentTitle: {
    fontSize: 13.5,
  },
  attachmentIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  attachOrb: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
});
