import { Platform } from "react-native";
import { getApiBaseUrl, isLocalOrInsecureApiUrl } from "@/lib/env";
import {
  processCuratedCoverForUpload,
  readUriArrayBuffer,
  readUriBase64,
} from "@/lib/media-processor";
import { supabase } from "@/lib/supabase";
import type {
  AccountStatus,
  AdminCommentItem,
  AdminModerationLog,
  AdminOverviewMetrics,
  Chapter,
  CommentItem,
  ContactMessageItem,
  ContactMessageReply,
  EventItem,
  EventRegistrationAdminItem,
  EventStatus,
  FeedFilter,
  GalleryPhotoItem,
  JoinRequestItem,
  JoinRequestType,
  ModerationStatus,
  Post,
  Profile,
  ReportItem,
  ReportStatus,
  ResourceItem,
  ResourceType,
  UserRole,
} from "@/types/database";

export type ApiErrorCategory =
  | "config"
  | "auth_refresh"
  | "timeout"
  | "http"
  | "network";

export class ApiHttpError extends Error {
  readonly status: number;
  readonly category: ApiErrorCategory;
  readonly code?: string;
  readonly textOnlyAllowed?: boolean;
  readonly diagnostic?: string;

  constructor(
    status: number,
    message: string,
    opts?: {
      category?: ApiErrorCategory;
      code?: string;
      textOnlyAllowed?: boolean;
      diagnostic?: string;
    }
  ) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
    this.category =
      opts?.category ??
      (status === 408 ? "timeout" : status === 0 ? "network" : "http");
    this.code = opts?.code;
    this.textOnlyAllowed = opts?.textOnlyAllowed;
    this.diagnostic = opts?.diagnostic;
  }
}

export function sanitizeErrorDiagnostic(
  err: unknown,
  contextLabel?: string
): string | undefined {
  const parts: string[] = [];
  if (contextLabel) {
    parts.push(contextLabel.split("?")[0]);
  }
  if (err && typeof err === "object") {
    const record = err as { name?: unknown; code?: unknown; message?: unknown };
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const code =
      typeof record.code === "string" || typeof record.code === "number"
        ? String(record.code).trim()
        : "";
    const rawMsg =
      typeof record.message === "string" ? record.message.trim() : "";
    const scrubbedMsg = rawMsg
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [redacted]")
      .replace(/\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\b/g, "[jwt]")
      .replace(/([?&](?:token|apikey|api_key|secret|password|auth)=)[^&\s]+/gi, "$1[redacted]")
      .replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@/gi, "https://[redacted]@")
      .replace(/\s+/g, " ")
      .slice(0, 120);

    const detail = [name, code ? `code=${code}` : "", scrubbedMsg]
      .filter(Boolean)
      .join(": ");
    if (detail) parts.push(detail);
  } else if (typeof err === "string" && err.trim()) {
    parts.push(err.trim().slice(0, 120));
  }

  const combined = parts.filter(Boolean).join(" | ").slice(0, 180);
  return combined || undefined;
}

async function getAccessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

const RETRYABLE_GET_STATUSES = new Set([408, 502, 503, 504]);
const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildUnreachableServerMessage(apiBaseUrl: string): string {
  const isDev = typeof __DEV__ !== "undefined" ? __DEV__ : false;
  if (isDev && isLocalOrInsecureApiUrl(apiBaseUrl)) {
    try {
      const host = new URL(apiBaseUrl).host;
      return `Unable to reach the Rijāl al-Fajr server at ${host}. Verify the backend server is running and both devices are on the same network.`;
    } catch {
      // fall through
    }
  }
  return "Unable to reach the server. Please check your internet connection and try again.";
}

async function apiFetch<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    formData?: FormData;
    requireAuth?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  let apiBaseUrl: string;
  try {
    apiBaseUrl = getApiBaseUrl();
  } catch (err) {
    throw new ApiHttpError(
      0,
      err instanceof Error ? err.message : "Invalid server configuration.",
      {
        category: "config",
        code: "API_CONFIG_ERROR",
        diagnostic: sanitizeErrorDiagnostic(err, "EXPO_PUBLIC_API_BASE_URL"),
      }
    );
  }

  const method = options.method ?? "GET";
  const isSafeRetryableGet = method === "GET" && !options.formData;
  const pathOnly = path.split("?")[0] || "/";
  const url = `${apiBaseUrl}${path}`;
  const timeoutMs = options.timeoutMs ?? 15000;

  const mapFetchRejection = (err: unknown): ApiHttpError => {
    const diagnostic = sanitizeErrorDiagnostic(err, `${method} ${pathOnly}`);
    if (err instanceof Error && err.name === "AbortError") {
      return new ApiHttpError(
        408,
        "Request timed out. Please check your connection.",
        {
          category: "timeout",
          code: "REQUEST_TIMEOUT",
          diagnostic,
        }
      );
    }
    return new ApiHttpError(0, buildUnreachableServerMessage(apiBaseUrl), {
      category: "network",
      code: "NETWORK_ERROR",
      diagnostic,
    });
  };

  const perform = async (token: string | null): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.body !== undefined && !options.formData) {
      headers["Content-Type"] = "application/json";
    }

    try {
      return await fetch(url, {
        method,
        headers,
        body: options.formData
          ? options.formData
          : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let token = await getAccessToken();
  if (options.requireAuth && !token) {
    throw new ApiHttpError(401, "Please sign in to continue.", {
      category: "http",
      code: "AUTH_REQUIRED",
      diagnostic: `${method} ${pathOnly}`,
    });
  }

  let response: Response;
  const maxAttempts = isSafeRetryableGet ? 2 : 1;
  let lastNetworkError: ApiHttpError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      response = await perform(token);
      if (
        isSafeRetryableGet &&
        attempt < maxAttempts &&
        RETRYABLE_GET_STATUSES.has(response.status)
      ) {
        await sleep(450);
        continue;
      }
      lastNetworkError = null;
      break;
    } catch (err) {
      const apiErr = mapFetchRejection(err);
      lastNetworkError = apiErr;
      if (isSafeRetryableGet && attempt < maxAttempts) {
        await sleep(450);
        continue;
      }
      throw apiErr;
    }
  }

  if (lastNetworkError) {
    throw lastNetworkError;
  }

  // Refresh expired access token once on 401 and retry; keep auth refresh errors separate from network fetch errors
  if (response!.status === 401 && token) {
    let nextToken: string | null = null;
    try {
      const { data: refreshed, error: refreshErr } =
        await supabase.auth.refreshSession();
      if (refreshErr) {
        throw new ApiHttpError(
          401,
          "Your session expired and could not be refreshed. Please sign in again.",
          {
            category: "auth_refresh",
            code: "AUTH_REFRESH_FAILED",
            diagnostic: sanitizeErrorDiagnostic(refreshErr, `${method} ${pathOnly}`),
          }
        );
      }
      nextToken = refreshed?.session?.access_token ?? null;
    } catch (err) {
      if (err instanceof ApiHttpError) {
        throw err;
      }
      throw new ApiHttpError(
        401,
        "Your session expired and could not be refreshed. Please sign in again.",
        {
          category: "auth_refresh",
          code: "AUTH_REFRESH_FAILED",
          diagnostic: sanitizeErrorDiagnostic(err, `${method} ${pathOnly}`),
        }
      );
    }

    if (nextToken && nextToken !== token) {
      token = nextToken;
      try {
        response = await perform(token);
      } catch (err) {
        throw mapFetchRejection(err);
      }
    }
  }

  const finalResponse = response!;
  const rawText = await finalResponse.text().catch(() => "");
  let parsed: Record<string, unknown> = {};
  if (rawText) {
    try {
      const json = JSON.parse(rawText);
      if (json && typeof json === "object" && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
  }

  if (!finalResponse.ok) {
    const trimmed = rawText.trim();
    const isHtml =
      trimmed.startsWith("<!DOCTYPE") ||
      trimmed.startsWith("<html") ||
      trimmed.startsWith("<");
    const fallbackMsg =
      finalResponse.status === 413
        ? "The selected file is too large to upload. Please choose a smaller file."
        : !isHtml &&
          trimmed.length > 0 &&
          trimmed.length <= 160 &&
          finalResponse.status < 500
        ? trimmed
        : finalResponse.status >= 500
        ? "Our servers are temporarily unavailable. Please try again shortly."
        : "Unable to complete this request. Please try again.";

    throw new ApiHttpError(
      finalResponse.status,
      typeof parsed.error === "string" ? parsed.error : fallbackMsg,
      {
        category: "http",
        code: typeof parsed.code === "string" ? parsed.code : undefined,
        textOnlyAllowed:
          typeof parsed.textOnlyAllowed === "boolean"
            ? parsed.textOnlyAllowed
            : undefined,
        diagnostic: `HTTP ${finalResponse.status} (${method} ${pathOnly})`,
      }
    );
  }

  return parsed as T;
}

export async function fetchMobileFeed(params: {
  tab: FeedFilter;
  chapterSlug?: string;
  category?: string;
  q?: string;
  page?: number;
}): Promise<{
  posts: Post[];
  hasMore: boolean;
  chapters: Chapter[];
  activeChapter: Chapter | null;
  joinedChapterIds: string[];
}> {
  const qs = new URLSearchParams();
  qs.set("tab", params.tab);
  if (params.chapterSlug) qs.set("chapterSlug", params.chapterSlug);
  if (params.category) qs.set("category", params.category);
  if (params.q) qs.set("q", params.q);
  if (params.page && params.page > 1) qs.set("page", String(params.page));

  return apiFetch(`/api/mobile/feed?${qs.toString()}`);
}

export async function fetchMobilePostDetail(postId: string): Promise<{
  post: Post;
  comments: CommentItem[];
}> {
  return apiFetch(`/api/mobile/posts/${encodeURIComponent(postId)}`);
}

export async function fetchMobileGallery(params: {
  chapterSlug?: string;
  category?: string;
  dateRange?: string;
  page?: number;
}): Promise<{
  photos: GalleryPhotoItem[];
  totalCount: number;
  hasMore: boolean;
  chapters: Chapter[];
}> {
  const qs = new URLSearchParams();
  if (params.chapterSlug) qs.set("chapterSlug", params.chapterSlug);
  if (params.category) qs.set("category", params.category);
  if (params.dateRange) qs.set("dateRange", params.dateRange);
  if (params.page && params.page > 1) qs.set("page", String(params.page));

  return apiFetch(`/api/mobile/gallery?${qs.toString()}`);
}

export async function fetchPostCommentsApi(
  postId: string
): Promise<{ comments: CommentItem[] }> {
  return apiFetch(`/api/posts/${encodeURIComponent(postId)}/comments`);
}

export async function postCommentApi(
  postId: string,
  content: string
): Promise<{ ok: true; comment: CommentItem }> {
  return apiFetch(`/api/posts/${encodeURIComponent(postId)}/comments`, {
    method: "POST",
    body: { content },
    requireAuth: true,
  });
}

export async function deleteOwnPostApi(postId: string): Promise<{
  ok: true;
  deletedImmediatelyCount: number;
  queuedCleanupCount: number;
}> {
  return apiFetch(`/api/posts/${encodeURIComponent(postId)}`, {
    method: "DELETE",
    requireAuth: true,
    timeoutMs: 25000,
  });
}

export interface MediaUploadStatus {
  uploadAllowed: boolean;
  blockedReason: string | null;
  warningMessage: string | null;
  quotaUsedBytes: number;
  quotaLimitBytes: number;
  maxImagesPerPost: number;
  maxFileBytes: number;
}

export async function fetchMediaUploadStatus(): Promise<MediaUploadStatus> {
  return apiFetch("/api/media/upload-status", { requireAuth: true });
}

export function buildPendingPostImageFormData(params: {
  postId: string;
  displayOrder: number;
  width: number;
  height: number;
  sha256: string;
  thumbSha256: string;
  mainUri: string;
  thumbUri: string;
}): FormData {
  const fd = new FormData();
  fd.append("postId", params.postId);
  fd.append("displayOrder", String(params.displayOrder));
  if (Number.isFinite(params.width) && params.width > 0) {
    fd.append("width", String(Math.round(params.width)));
  }
  if (Number.isFinite(params.height) && params.height > 0) {
    fd.append("height", String(Math.round(params.height)));
  }
  fd.append("sha256", params.sha256);
  fd.append("thumbSha256", params.thumbSha256);
  fd.append("main", {
    uri: params.mainUri,
    name: "main.webp",
    type: "image/webp",
  } as unknown as Blob);
  fd.append("thumb", {
    uri: params.thumbUri,
    name: "thumb.webp",
    type: "image/webp",
  } as unknown as Blob);
  return fd;
}

export async function uploadPendingPostImageApi(params: {
  postId: string;
  displayOrder: number;
  width: number;
  height: number;
  sha256: string;
  thumbSha256: string;
  mainUri: string;
  thumbUri: string;
}): Promise<{
  ok: true;
  path: string;
  fileSizeBytes: number;
  sha256Hash: string;
  usageWarning: string | null;
}> {
  const [mainBuf, thumbBuf] = await Promise.all([
    readUriArrayBuffer(params.mainUri),
    readUriArrayBuffer(params.thumbUri),
  ]);

  const signRes = await apiFetch<{
    ok: true;
    storagePath: string;
    thumbnailPath: string;
    mainSignedUrl: string;
    mainToken: string;
    thumbSignedUrl: string;
    thumbToken: string;
    usageWarning: string | null;
  }>("/api/media/upload", {
    method: "POST",
    body: {
      action: "sign",
      postId: params.postId,
      displayOrder: params.displayOrder,
      mainSizeBytes: mainBuf.byteLength,
      thumbSizeBytes: thumbBuf.byteLength,
      mainMime: "image/webp",
      thumbMime: "image/webp",
      sha256: params.sha256,
      thumbSha256: params.thumbSha256,
    },
    requireAuth: true,
    timeoutMs: 25000,
  });

  const [mainUpload, thumbUpload] = await Promise.all([
    supabase.storage
      .from("community-media-pending")
      .uploadToSignedUrl(signRes.storagePath, signRes.mainToken, mainBuf, {
        contentType: "image/webp",
        upsert: false,
      }),
    supabase.storage
      .from("community-media-pending")
      .uploadToSignedUrl(signRes.thumbnailPath, signRes.thumbToken, thumbBuf, {
        contentType: "image/webp",
        upsert: false,
      }),
  ]);

  const storageErr = mainUpload.error ?? thumbUpload.error;
  if (storageErr) {
    const diagnostic = sanitizeErrorDiagnostic(
      storageErr,
      "PUT storage/community-media-pending"
    );
    const errName = (storageErr as { name?: string }).name ?? "";
    const rawMsg = (storageErr.message ?? "").toLowerCase();
    if (errName === "AbortError" || rawMsg.includes("abort") || rawMsg.includes("timeout")) {
      throw new ApiHttpError(
        408,
        "Photo storage upload timed out. Please check your connection and try again.",
        { category: "timeout", code: "REQUEST_TIMEOUT", diagnostic }
      );
    }
    if (
      rawMsg.includes("network request failed") ||
      rawMsg.includes("failed to fetch")
    ) {
      throw new ApiHttpError(
        0,
        "Unable to reach media storage. Please check your internet connection and try again.",
        { category: "network", code: "STORAGE_NETWORK_ERROR", diagnostic }
      );
    }
    throw new ApiHttpError(
      502,
      storageErr.message || "Direct photo storage upload failed. Please retry.",
      { category: "http", code: "STORAGE_UPLOAD_FAILED", diagnostic }
    );
  }

  const confirmed = await apiFetch<{
    ok: true;
    path: string;
    fileSizeBytes: number;
    sha256Hash: string;
    usageWarning: string | null;
  }>("/api/media/upload", {
    method: "POST",
    body: {
      action: "confirm",
      postId: params.postId,
      displayOrder: params.displayOrder,
      ...(Number.isFinite(params.width) && params.width > 0
        ? { width: Math.round(params.width) }
        : {}),
      ...(Number.isFinite(params.height) && params.height > 0
        ? { height: Math.round(params.height) }
        : {}),
      storagePath: signRes.storagePath,
      thumbnailPath: signRes.thumbnailPath,
      sha256: params.sha256,
      thumbSha256: params.thumbSha256,
    },
    requireAuth: true,
    timeoutMs: 25000,
  });

  return {
    ...confirmed,
    usageWarning: confirmed.usageWarning ?? signRes.usageWarning ?? null,
  };
}

export async function submitJoinRequestApi(input: {
  requestType: JoinRequestType;
  applicantName: string;
  email: string;
  phone?: string;
  district: string;
  area: string;
  chapterId?: string;
  guardianRelationship?: string;
  guardianConsent?: boolean;
  notes?: string;
}): Promise<{ ok: true; message: string }> {
  return apiFetch("/api/masjids/join-request", {
    method: "POST",
    body: input,
    requireAuth: true,
  });
}

// -----------------------------------------------------------------------------
// Role-Based Admin Endpoints (Server-Side Verified)
// -----------------------------------------------------------------------------

export interface AdminOverviewResponse {
  role: UserRole;
  metrics?: AdminOverviewMetrics;
  recentLogs?: AdminModerationLog[];
  azkarResources?: ResourceItem[];
  coordinatorSummary?: {
    masjidCount: number;
    memberCount: number;
    announcementCount: number;
    masjids: Chapter[];
  };
}

export async function fetchAdminOverviewApi(): Promise<AdminOverviewResponse> {
  return apiFetch("/api/mobile/admin/overview", { requireAuth: true });
}

export async function fetchAdminPostsApi(
  status: ModerationStatus
): Promise<{ posts: Post[]; status: ModerationStatus }> {
  return apiFetch(`/api/mobile/admin/posts?status=${encodeURIComponent(status)}`, {
    requireAuth: true,
  });
}

export async function moderatePostAdminApi(params: {
  postId: string;
  decision: "approved" | "rejected" | "removed";
  reason?: string;
}): Promise<{ ok: true; warning: string | null }> {
  return apiFetch(
    `/api/mobile/admin/posts/${encodeURIComponent(params.postId)}/moderate`,
    {
      method: "POST",
      body: { decision: params.decision, reason: params.reason },
      requireAuth: true,
      timeoutMs: 45000,
    }
  );
}

export interface AdminMasjidsResponse {
  chapters: Chapter[];
  coordinators: Profile[];
  joinRequests: JoinRequestItem[];
  chapterMembers: Array<{
    id: string;
    chapter_id: string;
    profile_id: string;
    joined_at: string;
    display_name: string;
    district: string | null;
  }>;
  announcements: Array<{
    id: string;
    chapter_id: string;
    content: string;
    status: string;
    created_at: string;
  }>;
  totalMembershipCount: number;
}

export async function fetchAdminMasjidsApi(): Promise<AdminMasjidsResponse> {
  return apiFetch("/api/mobile/admin/masjids", { requireAuth: true });
}

export async function reviewMasjidAdminApi(params: {
  chapterId: string;
  decision: "approved" | "rejected";
  reviewNote?: string;
  assignSubmitterAsCoordinator?: boolean;
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/masjids/${encodeURIComponent(params.chapterId)}/review`,
    {
      method: "POST",
      body: {
        decision: params.decision,
        reviewNote: params.reviewNote,
        assignSubmitterAsCoordinator: params.assignSubmitterAsCoordinator,
      },
      requireAuth: true,
    }
  );
}

export async function toggleMasjidStatusAdminApi(params: {
  chapterId: string;
  status: "active" | "suspended";
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/masjids/${encodeURIComponent(params.chapterId)}/review`,
    {
      method: "POST",
      body: { action: "toggle_status", status: params.status },
      requireAuth: true,
    }
  );
}

export async function publishAnnouncementAdminApi(params: {
  chapterId: string;
  content: string;
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/masjids/${encodeURIComponent(params.chapterId)}/announcements`,
    {
      method: "POST",
      body: { content: params.content },
      requireAuth: true,
    }
  );
}

export async function reviewJoinRequestAdminApi(params: {
  requestId: string;
  decision: "approved" | "rejected";
  reviewNote?: string;
}): Promise<{ ok: true; autoEnrolled: boolean }> {
  return apiFetch(
    `/api/mobile/admin/join-requests/${encodeURIComponent(params.requestId)}/review`,
    {
      method: "POST",
      body: { decision: params.decision, reviewNote: params.reviewNote },
      requireAuth: true,
    }
  );
}

export async function fetchAdminReportsApi(): Promise<{
  reports: ReportItem[];
}> {
  return apiFetch("/api/mobile/admin/reports", { requireAuth: true });
}

export async function resolveReportAdminApi(params: {
  reportId: string;
  status: "under_review" | "resolved" | "dismissed" | ReportStatus;
  resolutionNote?: string;
  removeTargetContent?: boolean;
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/reports/${encodeURIComponent(params.reportId)}/resolve`,
    {
      method: "POST",
      body: {
        status: params.status,
        resolutionNote: params.resolutionNote ?? "",
        removeTargetContent: params.removeTargetContent,
      },
      requireAuth: true,
      timeoutMs: 25000,
    }
  );
}

export async function fetchAdminMembersApi(params?: {
  search?: string;
  role?: string;
  status?: string;
  page?: number;
}): Promise<{
  members: Profile[];
  totalCount: number;
  hasMore: boolean;
}> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set("search", params.search);
  if (params?.role) qs.set("role", params.role);
  if (params?.status) qs.set("status", params.status);
  if (params?.page && params.page > 1) qs.set("page", String(params.page));
  const query = qs.toString();
  return apiFetch(`/api/mobile/admin/members${query ? `?${query}` : ""}`, {
    requireAuth: true,
  });
}

export async function updateMemberAdminApi(params: {
  memberId: string;
  role?: UserRole;
  status?: AccountStatus;
  reason?: string;
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/members/${encodeURIComponent(params.memberId)}`,
    {
      method: "PATCH",
      body: {
        ...(params.role !== undefined ? { role: params.role } : {}),
        ...(params.status !== undefined ? { status: params.status } : {}),
        ...(params.reason !== undefined ? { reason: params.reason } : {}),
      },
      requireAuth: true,
    }
  );
}

// -----------------------------------------------------------------------------
// Contact, Masjid Registration, Events, Resources, Inbox & Moderation APIs
// -----------------------------------------------------------------------------

export async function submitContactMessageApi(input: {
  senderName: string;
  email: string;
  district?: string;
  subject: string;
  message: string;
  idempotencyKey?: string;
  formStartedAt?: number;
}): Promise<{
  ok: true;
  success: string;
  referenceId?: string;
  submittedAt?: string;
  duplicate?: boolean;
}> {
  return apiFetch("/api/mobile/contact", {
    method: "POST",
    body: {
      ...input,
      website: "",
    },
    timeoutMs: 25000,
  });
}

export async function submitMasjidRegistrationApi(input: {
  masjidName: string;
  area: string;
  district: string;
  address?: string;
  landmark?: string;
  description?: string;
  representativeName: string;
  representativePhone: string;
  representativeEmail: string;
  authorizationConfirmed: boolean;
}): Promise<{ ok: true; chapterId: string }> {
  return apiFetch("/api/mobile/masjids/register", {
    method: "POST",
    body: input,
    requireAuth: true,
    timeoutMs: 20000,
  });
}

export async function uploadCuratedEventCoverMobileApi(params: {
  uri: string;
  mimeType?: string | null;
  fileSize?: number | null;
  width?: number;
  height?: number;
  overrideUsageGuard?: boolean;
  overrideReason?: string;
}): Promise<{ url: string; assetId: string; warning: string | null }> {
  // Compress & normalize to WebP BEFORE creating a server upload intent
  const processed = await processCuratedCoverForUpload({
    uri: params.uri,
    mimeType: params.mimeType,
    fileSize: params.fileSize,
    width: params.width,
    height: params.height,
  });

  const signRes = await apiFetch<{
    intentId: string;
    usageWarning?: string | null;
    signedUpload: {
      apiKey: string;
      signature: string;
      uploadUrl: string;
      params: Record<string, string | number>;
    };
  }>("/api/media/sign-upload", {
    method: "POST",
    body: {
      purpose: "event_cover",
      overrideUsageGuard: Boolean(params.overrideUsageGuard),
      overrideReason: params.overrideReason,
    },
    requireAuth: true,
    timeoutMs: 25000,
  });

  const { signedUpload } = signRes;
  const cloudFd = new FormData();
  if (Platform.OS !== "web") {
    cloudFd.append("file", {
      uri: processed.uri,
      name: "event-cover.webp",
      type: "image/webp",
    } as unknown as Blob);
  } else {
    const base64 = await readUriBase64(processed.uri);
    cloudFd.append("file", `data:image/webp;base64,${base64}`);
  }
  cloudFd.append("api_key", signedUpload.apiKey);
  cloudFd.append("signature", signedUpload.signature);
  for (const [k, v] of Object.entries(signedUpload.params)) {
    cloudFd.append(k, String(v));
  }

  const cloudController = new AbortController();
  const cloudTimer = setTimeout(() => cloudController.abort(), 35_000);
  let cloudRes: Response;
  try {
    cloudRes = await fetch(signedUpload.uploadUrl, {
      method: "POST",
      body: cloudFd,
      signal: cloudController.signal,
    });
  } catch (err) {
    const diagnostic = sanitizeErrorDiagnostic(err, "POST cloudinary/image/upload");
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiHttpError(408, "Event cover upload timed out.", {
        category: "timeout",
        code: "REQUEST_TIMEOUT",
        diagnostic,
      });
    }
    throw new ApiHttpError(
      0,
      "Unable to reach media CDN for cover upload. Please check your connection and retry.",
      {
        category: "network",
        code: "CDN_NETWORK_ERROR",
        diagnostic,
      }
    );
  } finally {
    clearTimeout(cloudTimer);
  }
  const cloudJson = (await cloudRes.json().catch(() => ({}))) as {
    version?: number;
    signature?: string;
    error?: { message?: string };
  };
  if (!cloudRes.ok || !cloudJson.version || !cloudJson.signature) {
    throw new ApiHttpError(
      cloudRes.status || 502,
      cloudJson.error?.message ?? "Direct Cloudinary upload failed.",
      {
        category: "http",
        code: "CDN_UPLOAD_FAILED",
        diagnostic: `HTTP ${cloudRes.status || 502} (POST cloudinary/image/upload)`,
      }
    );
  }

  const confirmRes = await apiFetch<{
    asset: { id: string; secure_url: string };
  }>("/api/media/confirm-upload", {
    method: "POST",
    body: {
      intentId: signRes.intentId,
      version: cloudJson.version,
      signature: cloudJson.signature,
    },
    requireAuth: true,
    timeoutMs: 25000,
  });

  return {
    url: confirmRes.asset.secure_url,
    assetId: confirmRes.asset.id,
    warning: signRes.usageWarning ?? null,
  };
}

export async function uploadResourcePdfMobileApi(params: {
  uri: string;
}): Promise<{ publicUrl: string }> {
  const buffer = await readUriArrayBuffer(params.uri);
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_PDF_UPLOAD_BYTES) {
    throw new ApiHttpError(
      400,
      "PDF document must be between 1 byte and 10 MB."
    );
  }
  // Verify %PDF- header before requesting a signed upload URL
  if (
    bytes.byteLength < 5 ||
    bytes[0] !== 0x25 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x46 ||
    bytes[4] !== 0x2d
  ) {
    throw new ApiHttpError(400, "Selected file is not a valid PDF document.");
  }

  const signRes = await apiFetch<{
    signedUrl: string;
    token: string;
    objectPath: string;
    publicUrl: string;
  }>("/api/admin/curated-upload", {
    method: "POST",
    body: {
      action: "sign",
      kind: "resource_document",
      fileSize: bytes.byteLength,
      mimeType: "application/pdf",
    },
    requireAuth: true,
  });

  const { error: directErr } = await supabase.storage
    .from("curated-assets")
    .uploadToSignedUrl(signRes.objectPath, signRes.token, buffer, {
      contentType: "application/pdf",
      cacheControl: "31536000",
    });

  if (directErr) {
    throw new ApiHttpError(
      502,
      directErr.message || "Direct PDF upload failed. Please retry."
    );
  }

  return apiFetch("/api/admin/curated-upload", {
    method: "POST",
    body: {
      action: "confirm",
      kind: "resource_document",
      objectPath: signRes.objectPath,
    },
    requireAuth: true,
    timeoutMs: 25000,
  });
}

export interface AdminEventsResponse {
  events: EventItem[];
  chapters: Chapter[];
  registrations: EventRegistrationAdminItem[];
}

export async function fetchAdminEventsApi(): Promise<AdminEventsResponse> {
  return apiFetch("/api/mobile/admin/events", { requireAuth: true });
}

export async function upsertEventAdminApi(input: {
  id?: string;
  title: string;
  slug: string;
  chapterId?: string;
  summary: string;
  description: string;
  startsAt: string;
  endsAt?: string;
  locationSummary: string;
  coverImageUrl?: string;
  coverMediaAssetId?: string | null;
  registrationRequired: boolean;
  maxCapacity?: number;
  status: EventStatus;
  reminderDaysBefore?: number[];
}): Promise<{ ok: true; eventId?: string; warning: string | null }> {
  return apiFetch("/api/mobile/admin/events", {
    method: "POST",
    body: input,
    requireAuth: true,
    timeoutMs: 25000,
  });
}

export async function toggleEventStatusAdminApi(params: {
  eventId: string;
  status: EventStatus;
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/events/${encodeURIComponent(params.eventId)}`,
    {
      method: "PATCH",
      body: { status: params.status },
      requireAuth: true,
    }
  );
}

export async function deleteEventAdminApi(
  eventId: string
): Promise<{ ok: true; warning: string | null }> {
  return apiFetch(
    `/api/mobile/admin/events/${encodeURIComponent(eventId)}`,
    {
      method: "DELETE",
      requireAuth: true,
    }
  );
}

export async function sendEventReminderAdminApi(params: {
  eventId: string;
  audience: "all_members" | "registered_only";
  customNote?: string;
}): Promise<{ ok: true; sentCount: number }> {
  return apiFetch(
    `/api/mobile/admin/events/${encodeURIComponent(params.eventId)}/reminder`,
    {
      method: "POST",
      body: { audience: params.audience, customNote: params.customNote },
      requireAuth: true,
      timeoutMs: 25000,
    }
  );
}

export async function deleteEventRegistrationAdminApi(
  registrationId: string
): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/events/registrations/${encodeURIComponent(registrationId)}`,
    {
      method: "DELETE",
      requireAuth: true,
    }
  );
}

export async function fetchAdminResourcesApi(): Promise<{
  resources: ResourceItem[];
}> {
  return apiFetch("/api/mobile/admin/resources", { requireAuth: true });
}

export async function upsertResourceAdminApi(input: {
  id?: string;
  title: string;
  slug: string;
  summary: string;
  content?: string;
  resourceType: ResourceType;
  externalUrl?: string;
  documentUrl?: string;
  sourceAttribution?: string;
  isPublished: boolean;
}): Promise<{ ok: true; resourceId?: string }> {
  return apiFetch("/api/mobile/admin/resources", {
    method: "POST",
    body: input,
    requireAuth: true,
  });
}

export async function toggleResourcePublishAdminApi(params: {
  resourceId: string;
  isPublished: boolean;
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/resources/${encodeURIComponent(params.resourceId)}`,
    {
      method: "PATCH",
      body: { isPublished: params.isPublished },
      requireAuth: true,
    }
  );
}

export async function deleteResourceAdminApi(
  resourceId: string
): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/resources/${encodeURIComponent(resourceId)}`,
    {
      method: "DELETE",
      requireAuth: true,
    }
  );
}

export interface AdminMessagesResponse {
  messages: ContactMessageItem[];
  unreadCount: number;
  totalCount: number;
  schemaReady: boolean;
  emailConfigured: boolean;
  missingEmailVars: string[];
}

export async function fetchAdminMessagesApi(): Promise<AdminMessagesResponse> {
  return apiFetch("/api/mobile/admin/messages", { requireAuth: true });
}

export async function toggleContactMessageReadApi(params: {
  messageId: string;
  isRead: boolean;
}): Promise<{ ok: true }> {
  return apiFetch(
    `/api/mobile/admin/messages/${encodeURIComponent(params.messageId)}`,
    {
      method: "PATCH",
      body: { isRead: params.isRead },
      requireAuth: true,
    }
  );
}

export async function replyContactMessageApi(params: {
  messageId: string;
  subject: string;
  body: string;
}): Promise<{ ok: true; reply?: ContactMessageReply }> {
  return apiFetch(
    `/api/mobile/admin/messages/${encodeURIComponent(params.messageId)}`,
    {
      method: "POST",
      body: { action: "reply", subject: params.subject, body: params.body },
      requireAuth: true,
      timeoutMs: 25000,
    }
  );
}

export async function retryContactAdminEmailApi(
  messageId: string
): Promise<{ ok: true; status?: "sent" | "failed" }> {
  return apiFetch(
    `/api/mobile/admin/messages/${encodeURIComponent(messageId)}`,
    {
      method: "POST",
      body: { action: "retry_admin_email" },
      requireAuth: true,
      timeoutMs: 25000,
    }
  );
}

export async function fetchAdminModerationApi(): Promise<{
  comments: AdminCommentItem[];
  history: AdminModerationLog[];
}> {
  return apiFetch("/api/mobile/admin/moderation", { requireAuth: true });
}

export async function moderateCommentAdminApi(params: {
  commentId: string;
  status: "approved" | "removed";
  reason?: string;
}): Promise<{ ok: true }> {
  return apiFetch("/api/mobile/admin/moderation", {
    method: "POST",
    body: params,
    requireAuth: true,
  });
}
