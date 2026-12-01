"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ImagePlus,
  X,
  ShieldCheck,
  Info,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import type { Chapter, PostCategory } from "@/lib/types/database";
import { POST_CATEGORY_OPTIONS } from "@/lib/constants/post-categories";
import {
  processImageForUpload,
  type ProcessedUploadImage,
} from "@/lib/media/client-image-processor";
import {
  createPendingPostAction,
  rollbackFailedPostAction,
} from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import {
  FieldHint,
  FieldLabel,
  SelectInput,
  TextareaInput,
} from "@/components/ui/FormFields";

interface UploadableImage extends ProcessedUploadImage {
  uploadStatus: "idle" | "uploading" | "uploaded" | "failed";
  uploadError?: string;
}

const DEFAULT_MEMBER_QUOTA_BYTES = 50 * 1024 * 1024;

export function PostComposer({
  chapters,
  defaultChapterId = "",
  mediaUploadBlockedReason = null,
  mediaUsageWarning = null,
  memberQuotaUsedBytes,
  memberQuotaLimitBytes = DEFAULT_MEMBER_QUOTA_BYTES,
}: {
  chapters: Chapter[];
  defaultChapterId?: string;
  mediaUploadBlockedReason?: string | null;
  mediaUsageWarning?: string | null;
  memberQuotaUsedBytes?: number;
  memberQuotaLimitBytes?: number;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [chapterId, setChapterId] = useState(
    defaultChapterId || chapters[0]?.id || ""
  );
  const [activityCategory, setActivityCategory] = useState<string>("");
  const [content, setContent] = useState("");
  const [images, setImages] = useState<UploadableImage[]>([]);
  const [containsMinorImagery, setContainsMinorImagery] = useState(false);
  const [parentalConsentAttested, setParentalConsentAttested] = useState(false);
  const [processingImages, setProcessingImages] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [draftPostId, setDraftPostId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    percent: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function uploadFormWithProgress(
    formData: FormData,
    onProgress: (percent: number) => void
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/media/upload");
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100);
          resolve();
        } else {
          try {
            const parsed = JSON.parse(xhr.responseText) as {
              error?: string;
              code?: string;
              textOnlyAllowed?: boolean;
            };
            const err = new Error(
              parsed.error ?? "Image upload failed during submission."
            ) as Error & {
              retryable?: boolean;
              code?: string;
              textOnlyAllowed?: boolean;
            };
            const policyBlock =
              parsed.code === "CLOUDINARY_USAGE_LIMIT_REACHED" ||
              parsed.code === "CLOUDINARY_TELEMETRY_UNAVAILABLE";
            err.retryable = !policyBlock && xhr.status >= 500;
            err.code = parsed.code;
            err.textOnlyAllowed = parsed.textOnlyAllowed;
            reject(err);
          } catch {
            const err = new Error("Image upload failed during submission.") as Error & {
              retryable?: boolean;
            };
            err.retryable = xhr.status >= 500;
            reject(err);
          }
        }
      };
      xhr.onerror = () => {
        const err = new Error("Network error while uploading image.") as Error & {
          retryable?: boolean;
        };
        err.retryable = true;
        reject(err);
      };
      xhr.send(formData);
    });
  }

  async function uploadSingleWithAutoRetry(
    formData: FormData,
    onProgress: (percent: number) => void
  ): Promise<void> {
    try {
      await uploadFormWithProgress(formData, onProgress);
    } catch (err) {
      const retryable = Boolean((err as { retryable?: boolean })?.retryable);
      if (!retryable) throw err;
      await new Promise((r) => setTimeout(r, 700));
      await uploadFormWithProgress(formData, onProgress);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    if (images.length + files.length > 2) {
      setError("You may attach up to 2 photographs per post.");
      return;
    }

    setError(null);
    setProcessingImages(true);
    try {
      const processed: UploadableImage[] = [];
      for (const file of files) {
        const item = await processImageForUpload(file);
        processed.push({ ...item, uploadStatus: "idle" });
      }
      setImages((prev) => [...prev, ...processed]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not process image."
      );
    } finally {
      setProcessingImages(false);
    }
  }

  function removeImage(id: string) {
    setImages((prev) => {
      const found = prev.find((i) => i.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  }

  async function runUploadQueue(postId: string, onlyRetryFailed = false) {
    const targets = images
      .map((img, index) => ({ img, index }))
      .filter(({ img }) =>
        onlyRetryFailed
          ? img.uploadStatus === "failed" || img.uploadStatus === "idle"
          : img.uploadStatus !== "uploaded"
      );

    let failedCount = 0;

    for (let step = 0; step < targets.length; step++) {
      const { img, index } = targets[step];
      setImages((prev) =>
        prev.map((item) =>
          item.id === img.id
            ? { ...item, uploadStatus: "uploading", uploadError: undefined }
            : item
        )
      );
      setUploadProgress({
        current: step + 1,
        total: targets.length,
        percent: 0,
      });

      const fd = new FormData();
      fd.append("postId", postId);
      fd.append("displayOrder", String(index));
      fd.append("width", String(img.width));
      fd.append("height", String(img.height));
      if (img.sha256) fd.append("sha256", img.sha256);
      if (img.thumbSha256) fd.append("thumbSha256", img.thumbSha256);
      fd.append("main", img.mainBlob, `${index}.webp`);
      fd.append("thumb", img.thumbBlob, `${index}_thumb.webp`);

      try {
        await uploadSingleWithAutoRetry(fd, (pct) => {
          setUploadProgress({
            current: step + 1,
            total: targets.length,
            percent: pct,
          });
        });
        setImages((prev) =>
          prev.map((item) =>
            item.id === img.id ? { ...item, uploadStatus: "uploaded" } : item
          )
        );
      } catch (err) {
        failedCount++;
        const msg =
          err instanceof Error ? err.message : "Image upload failed.";
        setImages((prev) =>
          prev.map((item) =>
            item.id === img.id
              ? { ...item, uploadStatus: "failed", uploadError: msg }
              : item
          )
        );
      }
    }

    setUploadProgress(null);
    return failedCount === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!chapterId) {
      setError("Please select an approved Masjid.");
      return;
    }
    if (content.trim().length < 5) {
      setError("Please share at least a few words about the activity.");
      return;
    }
    if (containsMinorImagery && !parentalConsentAttested) {
      setError(
        "Parental/guardian consent confirmation is mandatory when photographs include minors."
      );
      return;
    }

    setSubmitting(true);

    try {
      let postId = draftPostId;
      if (!postId) {
        const postRes = await createPendingPostAction({
          chapterId,
          content,
          activityCategory: (activityCategory || null) as PostCategory | null,
          containsMinorImagery,
          parentalConsentAttested,
        });

        if (postRes.error || !postRes.postId) {
          setError(postRes.error ?? "Failed to create post.");
          setSubmitting(false);
          return;
        }
        postId = postRes.postId;
        setDraftPostId(postId);
      }

      const allUploaded = await runUploadQueue(postId, Boolean(draftPostId));

      if (!allUploaded) {
        setError(
          "One or more photographs failed to upload. You can retry failed uploads, remove the failed photo, or discard this draft cleanly."
        );
        setSubmitting(false);
        return;
      }

      toast({
        title: "Submitted for moderation",
        description:
          "Your post and photographs are held privately until approved by a moderator.",
        type: "success",
      });
      router.push("/profile");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed.");
      setSubmitting(false);
    }
  }

  async function handleDiscardDraft() {
    if (!draftPostId) return;
    setSubmitting(true);
    await rollbackFailedPostAction(draftPostId);
    setDraftPostId(null);
    setError(null);
    setImages((prev) =>
      prev.map((img) => ({
        ...img,
        uploadStatus: "idle",
        uploadError: undefined,
      }))
    );
    setSubmitting(false);
    toast({
      title: "Draft cleaned up",
      description: "Pending post and uploaded files were removed.",
      type: "info",
    });
  }

  function handleContinueTextOnly() {
    if (!draftPostId) return;
    setImages((prev) => {
      prev.forEach((img) => {
        if (img.uploadStatus !== "uploaded") {
          URL.revokeObjectURL(img.previewUrl);
        }
      });
      return prev.filter((img) => img.uploadStatus === "uploaded");
    });
    setError(null);
    toast({
      title: "Submitted for moderation",
      description:
        "Your post text has been submitted privately until approved by a moderator.",
      type: "success",
    });
    router.push("/profile");
    router.refresh();
  }

  const hasFailedUploads = images.some((i) => i.uploadStatus === "failed");
  const hasUploadedPhotos = images.some((i) => i.uploadStatus === "uploaded");
  const photoUploadPaused = Boolean(mediaUploadBlockedReason);
  const formattedQuotaUsedMb =
    typeof memberQuotaUsedBytes === "number"
      ? (memberQuotaUsedBytes / (1024 * 1024)).toFixed(1)
      : null;
  const formattedQuotaLimitMb = (memberQuotaLimitBytes / (1024 * 1024)).toFixed(0);

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="rounded-2xl border border-[#183D32]/15 bg-[#DCE6DE]/45 p-4 flex items-start gap-3 text-xs text-[#263B35]">
        <Info className="h-4 w-4 shrink-0 text-[#183D32] mt-0.5" />
        <p className="leading-relaxed">
          All member posts and uploaded photographs enter{" "}
          <strong>Pending Moderation</strong> and remain private until approved
          by a moderator.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 space-y-2"
        >
          <p>{error}</p>
          {draftPostId && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="submit"
                size="sm"
                loading={submitting}
                variant="primary"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Failed Uploads
              </Button>
              {!hasUploadedPhotos && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={submitting}
                  onClick={handleContinueTextOnly}
                >
                  Continue as Text-Only Post
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={submitting}
                onClick={handleDiscardDraft}
              >
                Discard &amp; Clean Up
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="chapterId" required>
            Local Masjid
          </FieldLabel>
          <SelectInput
            id="chapterId"
            value={chapterId}
            disabled={Boolean(draftPostId)}
            onChange={(e) => setChapterId(e.target.value)}
            required
          >
            {chapters.length === 0 ? (
              <option value="">No approved Masjids available yet</option>
            ) : (
              chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.area}, {c.district}
                </option>
              ))
            )}
          </SelectInput>
        </div>

        <div>
          <FieldLabel htmlFor="activityCategory">
            Activity Category (optional)
          </FieldLabel>
          <SelectInput
            id="activityCategory"
            value={activityCategory}
            disabled={Boolean(draftPostId)}
            onChange={(e) => setActivityCategory(e.target.value)}
          >
            <option value="">Optional — Select category</option>
            {POST_CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </SelectInput>
        </div>
      </div>

      <div>
        <FieldLabel htmlFor="content" required>
          Reflection or Activity Update
        </FieldLabel>
        <TextareaInput
          id="content"
          rows={5}
          value={content}
          disabled={Boolean(draftPostId)}
          onChange={(e) => setContent(e.target.value)}
          maxLength={2500}
          required
          placeholder="Share a reflection from Fajr gathering, a community initiative, or words of encouragement..."
        />
        <FieldHint>{content.length} / 2500 characters</FieldHint>
      </div>

      {/* Image Uploader */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor="photo-upload">
            Approved Photographs (optional, max 2)
          </FieldLabel>
          <span className="text-xs text-[#4D5E57]">
            {images.length} / 2 selected
            {formattedQuotaUsedMb !== null
              ? ` · ${formattedQuotaUsedMb} / ${formattedQuotaLimitMb} MB used`
              : ""}
          </span>
        </div>

        {photoUploadPaused ? (
          <div
            role="status"
            className="rounded-2xl border border-[#C6A66A]/45 bg-[#FFF9EC] px-4 py-3.5 text-xs text-[#5E4720] space-y-1"
          >
            <p className="font-semibold">
              Photograph uploads are temporarily paused
            </p>
            <p className="leading-relaxed">
              {mediaUploadBlockedReason} You can still write and submit a
              text-only reflection or update for moderation below.
            </p>
          </div>
        ) : (
          <>
            {mediaUsageWarning && (
              <div
                role="status"
                className="rounded-xl border border-[#C6A66A]/35 bg-[#FFFDF6] px-3.5 py-2 text-xs text-[#5E4720]"
              >
                {mediaUsageWarning}
              </div>
            )}
            <label
              htmlFor="photo-upload"
              className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#183D32]/20 bg-[#F3F1E8]/55 px-4 py-7 text-center cursor-pointer transition hover:border-[#183D32]/45 hover:bg-[#DCE6DE]/30"
            >
              <ImagePlus className="h-6 w-6 text-[#183D32]" />
              <span className="mt-2 text-sm font-medium text-[#183D32]">
                {processingImages
                  ? "Compressing & optimizing to WebP..."
                  : "Click to select up to 2 photographs"}
              </span>
              <span className="mt-1 text-xs text-[#4D5E57]">
                JPEG, PNG, or WebP · Max 5 MB per image · Resized to 1600px WebP
                automatically · No videos
              </span>
              <input
                id="photo-upload"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={
                  processingImages ||
                  images.length >= 2 ||
                  submitting ||
                  photoUploadPaused
                }
                onChange={handleFileSelect}
                className="sr-only"
              />
            </label>
          </>
        )}

        {images.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {images.map((img) => (
              <div
                key={img.id}
                className={`relative overflow-hidden rounded-xl border bg-white ${
                  img.uploadStatus === "failed"
                    ? "border-red-300"
                    : img.uploadStatus === "uploaded"
                    ? "border-[#183D32]/40"
                    : "border-[#183D32]/15"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.previewUrl}
                  alt={img.originalName}
                  className="h-32 w-full object-cover"
                />
                {img.uploadStatus !== "uploaded" && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => removeImage(img.id)}
                    className="absolute right-1.5 top-1.5 rounded-full bg-black/65 p-1 text-white hover:bg-black"
                    aria-label="Remove photograph"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <div className="px-2 py-1.5 text-[10px] text-[#4D5E57] flex items-center justify-between gap-1">
                  <span className="truncate">
                    WebP · {Math.round(img.mainBlob.size / 1024)} KB
                  </span>
                  {img.uploadStatus === "uploaded" && (
                    <CheckCircle2
                      className="h-3.5 w-3.5 shrink-0 text-[#183D32]"
                      aria-label="Uploaded"
                    />
                  )}
                  {img.uploadStatus === "failed" && (
                    <AlertCircle
                      className="h-3.5 w-3.5 shrink-0 text-[#8B2E2E]"
                      aria-label={img.uploadError ?? "Failed"}
                    />
                  )}
                </div>
                {img.uploadStatus === "failed" && img.uploadError && (
                  <p className="px-2 pb-2 text-[10px] text-[#8B2E2E] leading-snug">
                    {img.uploadError}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Safeguarding Check */}
      <div className="rounded-2xl border border-[#183D32]/15 bg-[#F3F1E8] p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-[#183D32] mt-0.5" />
          <div className="space-y-2 flex-1">
            <label className="flex items-start gap-2.5 text-sm font-medium text-[#183D32] cursor-pointer">
              <input
                type="checkbox"
                checked={containsMinorImagery}
                disabled={Boolean(draftPostId)}
                onChange={(e) => {
                  setContainsMinorImagery(e.target.checked);
                  if (!e.target.checked) setParentalConsentAttested(false);
                }}
                className="mt-1 h-4 w-4 rounded border-[#183D32]/30"
              />
              <span>
                My photographs include identifiable children or teenagers (under
                18)
              </span>
            </label>

            {containsMinorImagery && (
              <label className="flex items-start gap-2.5 rounded-xl border border-[#C6A66A]/45 bg-white p-3 text-xs text-[#263B35] cursor-pointer">
                <input
                  type="checkbox"
                  checked={parentalConsentAttested}
                  disabled={Boolean(draftPostId)}
                  onChange={(e) => setParentalConsentAttested(e.target.checked)}
                  required
                  className="mt-0.5 h-4 w-4 rounded border-[#183D32]/30"
                />
                <span className="leading-relaxed">
                  <strong>Mandatory Safeguarding Attestation:</strong> I confirm
                  that explicit parent or legal guardian consent has been
                  obtained for every minor pictured, and no private names or
                  identifying details are disclosed.
                </span>
              </label>
            )}
          </div>
        </div>
      </div>

      {uploadProgress && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-[#183D32]/15 bg-[#DCE6DE]/50 p-3.5 space-y-2"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#183D32]">
            <span>
              Uploading photograph {uploadProgress.current} of{" "}
              {uploadProgress.total}...
            </span>
            <span>{uploadProgress.percent}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white">
            <div
              className="h-full rounded-full bg-[#183D32] transition-all duration-150"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          loading={submitting}
          disabled={processingImages || chapters.length === 0}
          size="lg"
        >
          {hasFailedUploads
            ? "Retry Failed Uploads"
            : "Submit Post for Moderation"}
        </Button>

        {draftPostId && !submitting && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={handleDiscardDraft}
          >
            Discard Draft
          </Button>
        )}
      </div>
    </form>
  );
}
