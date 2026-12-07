import "server-only";
import crypto from "node:crypto";
import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export class CloudinaryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CloudinaryConfigError";
  }
}

export class CloudinaryConflictError extends Error {
  readonly publicId: string;
  constructor(publicId: string, message: string) {
    super(message);
    this.name = "CloudinaryConflictError";
    this.publicId = publicId;
  }
}

export class CloudinaryApiError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = "CloudinaryApiError";
    this.statusCode = statusCode;
  }
}

export const CLOUDINARY_GALLERY_FOLDER = "rijal-al-fajr/gallery";
export const CLOUDINARY_EVENTS_FOLDER = "rijal-al-fajr/events";
export const CLOUDINARY_MASTER_MAX_DIMENSION = 1600;
export const CLOUDINARY_THUMB_EAGER_TRANSFORM = "c_limit,q_auto:good,w_480";
export const CLOUDINARY_EVENT_INCOMING_TRANSFORM =
  "c_limit,w_1920,h_1920,q_auto:good,f_webp";

function withCloudinaryTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CloudinaryApiError(`${label} timed out after ${timeoutMs}ms.`, 504));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );
}

export function getCloudinaryPublicConfig(): { cloudName: string } | null {
  const cloudName =
    process.env.CLOUDINARY_CLOUD_NAME?.trim() ||
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim();
  return cloudName ? { cloudName } : null;
}

export function getCloudinaryServerConfig(): CloudinaryConfig {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

  if (!cloudName || !apiKey || !apiSecret) {
    throw new CloudinaryConfigError(
      "Cloudinary server credentials are not configured."
    );
  }

  return { cloudName, apiKey, apiSecret };
}

export function getConfiguredCloudinarySdk() {
  const cfg = getCloudinaryServerConfig();
  cloudinary.config({
    cloud_name: cfg.cloudName,
    api_key: cfg.apiKey,
    api_secret: cfg.apiSecret,
    secure: true,
  });
  return { sdk: cloudinary, config: cfg };
}

export function redactCloudinarySecrets(text: string): string {
  const secret = process.env.CLOUDINARY_API_SECRET;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  let out = text;
  if (secret) out = out.split(secret).join("[REDACTED_SECRET]");
  if (apiKey) out = out.split(apiKey).join("[REDACTED_KEY]");
  return out;
}

export interface SignedUploadPayload {
  cloudName: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  uploadUrl: string;
  params: {
    public_id: string;
    asset_folder: string;
    type: "upload";
    overwrite: "false";
    transformation: string;
    context: string;
    timestamp: number;
  };
}

/**
 * Generates server-signed direct upload parameters using Cloudinary's official SDK.
 * Verified on the target Cloudinary account (`folder_mode: "dynamic"`): sending `folder`
 * alongside a path-prefixed `public_id` caused Cloudinary Upload API to double-prefix
 * `public_id` (`rijal-al-fajr/events/rijal-al-fajr/events/<uuid>`). Use `asset_folder`
 * instead so the Media Library folder matches `expectedFolder` while `public_id` remains
 * identical to `expectedPublicId`.
 * Never returns CLOUDINARY_API_SECRET.
 */
export function signCuratedEventCoverUpload(params: {
  intentId: string;
  uploaderId: string;
  expectedPublicId: string;
  expectedFolder: string;
  timestamp?: number;
}): SignedUploadPayload {
  const { sdk, config } = getConfiguredCloudinarySdk();
  const timestamp = params.timestamp ?? Math.floor(Date.now() / 1000);
  const context = `intent_id=${params.intentId}|uploader_id=${params.uploaderId}`;

  const signable = {
    asset_folder: params.expectedFolder,
    context,
    overwrite: "false",
    public_id: params.expectedPublicId,
    timestamp,
    transformation: CLOUDINARY_EVENT_INCOMING_TRANSFORM,
    type: "upload",
  } as const;

  const signature = sdk.utils.api_sign_request(signable, config.apiSecret);

  return {
    cloudName: config.cloudName,
    apiKey: config.apiKey,
    signature,
    timestamp,
    uploadUrl: `https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`,
    params: {
      public_id: params.expectedPublicId,
      asset_folder: params.expectedFolder,
      type: "upload",
      overwrite: "false",
      transformation: CLOUDINARY_EVENT_INCOMING_TRANSFORM,
      context,
      timestamp,
    },
  };
}

/**
 * Verifies Cloudinary's upload response signature in constant time using the official SDK.
 */
export function verifyCloudinaryUploadSignature(params: {
  publicId: string;
  version: number | string;
  signature: string;
}): boolean {
  const { sdk, config } = getConfiguredCloudinarySdk();
  const expected = sdk.utils.api_sign_request(
    {
      public_id: params.publicId,
      version: params.version,
    },
    config.apiSecret
  );

  const a = Buffer.from(params.signature, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface CloudinaryAdminResource {
  asset_id?: string;
  public_id: string;
  version: number;
  format: string;
  resource_type: string;
  type: string;
  bytes: number;
  width?: number;
  height?: number;
  secure_url: string;
  context?: {
    custom?: Record<string, string>;
  };
  derived?: Array<{
    transformation?: string;
    format?: string;
    bytes?: number;
    secure_url?: string;
  }>;
}

export async function fetchAdminResource(
  publicId: string,
  deliveryType: "authenticated" | "upload"
): Promise<CloudinaryAdminResource | null> {
  const { sdk } = getConfiguredCloudinarySdk();
  try {
    const res = await withCloudinaryTimeout(
      sdk.api.resource(publicId, {
        type: deliveryType,
        resource_type: "image",
        context: true,
        derived: true,
      }),
      8000,
      "Cloudinary admin resource lookup"
    );
    return res as CloudinaryAdminResource;
  } catch (err: unknown) {
    const httpCode =
      (err as { http_code?: number; error?: { http_code?: number } })?.http_code ??
      (err as { error?: { http_code?: number } })?.error?.http_code;
    if (httpCode === 404) {
      return null;
    }
    const msg = err instanceof Error ? err.message : "Admin resource lookup failed.";
    throw new CloudinaryApiError(redactCloudinarySecrets(msg), httpCode ?? 502);
  }
}

export interface AuthenticatedPostImageUploadResult {
  publicId: string;
  version: number;
  format: string;
  masterBytes: number;
  derivedBytes: number;
  width: number | null;
  height: number | null;
  eagerTransform: string;
  eagerSecureUrl: string | null;
  masterSecureUrl: string;
  reusedExisting: boolean;
}

/**
 * Uploads an approved community photo as a permanent `authenticated` Cloudinary asset
 * with concrete WebP master output + eager 480px WebP thumbnail, enforcing `overwrite: false`
 * and SHA-256 + ownership context validation on any `existing: true` response.
 */
export async function uploadAuthenticatedPostImage(params: {
  buffer: Buffer;
  postId: string;
  imageId: string;
  uploaderId: string;
  expectedSha256: string;
}): Promise<AuthenticatedPostImageUploadResult> {
  const { sdk } = getConfiguredCloudinarySdk();
  const publicId = `${CLOUDINARY_GALLERY_FOLDER}/${params.postId}_${params.imageId}`;
  const context = `sha256=${params.expectedSha256}|post_id=${params.postId}|image_id=${params.imageId}|uploader_id=${params.uploaderId}`;

  const uploadRes = await new Promise<UploadApiResponse>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      stream.destroy(new CloudinaryApiError("Cloudinary upload timed out after 20000ms.", 504));
      reject(new CloudinaryApiError("Cloudinary upload timed out after 20000ms.", 504));
    }, 20000);
    const stream = sdk.uploader.upload_stream(
      {
        public_id: publicId,
        type: "authenticated",
        overwrite: false,
        resource_type: "image",
        // Top-level format converts PNG/JPEG masters to optimised WebP cleanly (Phase 0 verified).
        format: "webp",
        transformation: [
          {
            width: CLOUDINARY_MASTER_MAX_DIMENSION,
            height: CLOUDINARY_MASTER_MAX_DIMENSION,
            crop: "limit",
            quality: "auto:good",
          },
        ],
        eager: [
          {
            width: 480,
            crop: "limit",
            quality: "auto:good",
            format: "webp",
          },
        ],
        eager_async: false,
        context,
      },
      (err, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err || !result) {
          reject(err ?? new Error("Empty upload response from Cloudinary."));
          return;
        }
        resolve(result);
      }
    );
    stream.end(params.buffer);
  });

  // Phase 0 proved `overwrite: false` returns HTTP 200 with `existing: true` rather than 409.
  // Verify authoritativeness via returned context or Admin API before reusing.
  const reusedExisting = Boolean(
    (uploadRes as UploadApiResponse & { existing?: boolean }).existing
  );
  let customCtx = (
    uploadRes as UploadApiResponse & {
      context?: { custom?: Record<string, string> };
    }
  ).context?.custom;

  if (reusedExisting && !customCtx) {
    const authoritative = await fetchAdminResource(publicId, "authenticated");
    customCtx = authoritative?.context?.custom;
  }

  if (reusedExisting) {
    const matchesIdentity =
      customCtx?.sha256 === params.expectedSha256 &&
      customCtx?.post_id === params.postId &&
      customCtx?.image_id === params.imageId;

    if (!matchesIdentity) {
      throw new CloudinaryConflictError(
        publicId,
        `Existing Cloudinary asset at ${publicId} failed SHA-256 or ownership context verification.`
      );
    }
  }

  const eagerFirst = uploadRes.eager?.[0];
  const masterBytes = Number(uploadRes.bytes) || 0;
  const derivedBytes = Number(eagerFirst?.bytes) || 0;
  if (masterBytes <= 0) {
    throw new CloudinaryApiError(
      "Cloudinary returned zero master bytes for uploaded image."
    );
  }

  return {
    publicId: uploadRes.public_id,
    version: Number(uploadRes.version),
    format: uploadRes.format || "webp",
    masterBytes,
    derivedBytes,
    width: typeof uploadRes.width === "number" ? uploadRes.width : null,
    height: typeof uploadRes.height === "number" ? uploadRes.height : null,
    eagerTransform: CLOUDINARY_THUMB_EAGER_TRANSFORM,
    eagerSecureUrl: eagerFirst?.secure_url ?? null,
    masterSecureUrl: uploadRes.secure_url,
    reusedExisting,
  };
}

export async function destroyRemoteCloudinaryAsset(params: {
  publicId: string;
  deliveryType: "authenticated" | "upload";
  resourceType?: "image" | "raw" | "video";
}): Promise<{ deleted: boolean; result: string }> {
  const { sdk } = getConfiguredCloudinarySdk();
  const res = (await withCloudinaryTimeout(
    sdk.uploader.destroy(params.publicId, {
      type: params.deliveryType,
      resource_type: params.resourceType ?? "image",
      invalidate: true,
    }),
    8000,
    "Cloudinary asset destroy"
  )) as { result?: string };

  const result = res?.result ?? "unknown";
  if (result === "ok" || result === "not found") {
    return { deleted: true, result };
  }

  throw new CloudinaryApiError(
    `Unexpected Cloudinary destroy result '${result}' for ${params.publicId}.`
  );
}

export interface RawCloudinaryUsageResponse {
  plan?: string;
  last_updated?: string;
  date_requested?: string;
  credits?: {
    usage?: number;
    limit?: number;
    used_percent?: number;
  };
  storage?: {
    usage?: number;
    credits_usage?: number;
  };
  bandwidth?: {
    usage?: number;
    credits_usage?: number;
  };
  transformations?: {
    usage?: number;
    credits_usage?: number;
  };
  objects?: {
    usage?: number;
  };
  impressions?: {
    usage?: number;
    credits_usage?: number;
  };
  resources?: number;
  derived_resources?: number;
  requests?: number;
  media_limits?: Record<string, unknown>;
}

export async function fetchCloudinaryUsageApi(timeoutMs = 5000): Promise<{
  payload: RawCloudinaryUsageResponse;
  rateLimitAllowed: number | null;
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
}> {
  const cfg = getCloudinaryServerConfig();
  const authHeader = Buffer.from(`${cfg.apiKey}:${cfg.apiSecret}`).toString(
    "base64"
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cfg.cloudName}/usage`,
      {
        method: "GET",
        headers: {
          Authorization: `Basic ${authHeader}`,
        },
        signal: controller.signal,
        cache: "no-store",
      }
    );

    if (!response.ok) {
      const bodyText = redactCloudinarySecrets(
        await response.text().catch(() => "")
      );
      throw new CloudinaryApiError(
        `Cloudinary usage API failed (${response.status}): ${bodyText.slice(0, 200)}`,
        response.status
      );
    }

    const payload = (await response.json()) as RawCloudinaryUsageResponse;
    const limitHdr = response.headers.get("x-featureratelimit-limit");
    const remainingHdr = response.headers.get("x-featureratelimit-remaining");
    const resetHdr = response.headers.get("x-featureratelimit-reset");

    const parsedReset = resetHdr ? Date.parse(resetHdr) : Number.NaN;

    return {
      payload,
      rateLimitAllowed:
        limitHdr !== null && Number.isFinite(Number(limitHdr))
          ? Number(limitHdr)
          : null,
      rateLimitRemaining:
        remainingHdr !== null && Number.isFinite(Number(remainingHdr))
          ? Number(remainingHdr)
          : null,
      rateLimitResetAt: Number.isFinite(parsedReset)
        ? new Date(parsedReset).toISOString()
        : null,
    };
  } catch (err) {
    if (err instanceof CloudinaryApiError || err instanceof CloudinaryConfigError) {
      throw err;
    }
    const message =
      err instanceof Error ? redactCloudinarySecrets(err.message) : "Usage fetch failed.";
    throw new CloudinaryApiError(message, 502);
  } finally {
    clearTimeout(timer);
  }
}
