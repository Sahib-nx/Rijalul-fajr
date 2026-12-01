import "server-only";
import {
  CLOUDINARY_THUMB_EAGER_TRANSFORM,
  getConfiguredCloudinarySdk,
} from "@/lib/media/cloudinary-client";

export interface AuthenticatedGalleryUrls {
  thumbnailUrl: string;
  fullUrl: string;
}

/**
 * Generates server-signed CDN delivery URLs for permanently `authenticated`
 * community gallery assets using the official Cloudinary Node SDK.
 *
 * Security semantics (Phase 0 verified):
 * 1. Signed `/s--<SIGNATURE>--/` URLs are bearer links, NOT per-user authorization
 *    tokens, and do NOT automatically expire on a timer.
 * 2. Callers MUST verify publication status (`post.status === 'approved'`) or
 *    explicit staff moderation privileges BEFORE invoking this helper.
 * 3. `analytics: false` and concrete output `format` preserve exact signature parity
 *    with Cloudinary's pre-generated `eager[0].secure_url`.
 * 4. Deleting a post triggers `destroy(..., { invalidate: true })`, whose CDN edge
 *    propagation is eventual (observed cached ~1.5s, evicted by ~60s in Phase 0),
 *    not guaranteed instantaneous.
 */
export function buildAuthenticatedGalleryUrls(params: {
  publicId: string;
  version: number | string;
  format?: string | null;
  eagerTransform?: string | null;
}): AuthenticatedGalleryUrls {
  const { sdk } = getConfiguredCloudinarySdk();
  const masterFormat = params.format?.trim() || "webp";
  const versionNum = Number(params.version);

  const fullUrl = sdk.url(params.publicId, {
    type: "authenticated",
    resource_type: "image",
    sign_url: true,
    secure: true,
    analytics: false,
    version: Number.isFinite(versionNum) ? versionNum : params.version,
    format: masterFormat,
  });

  // Default thumbnail matches exact Phase 0 verified eager recipe:
  // width: 480, crop: "limit", quality: "auto:good", format: "webp".
  const eagerRaw = params.eagerTransform?.trim();
  const thumbnailUrl =
    !eagerRaw || eagerRaw === CLOUDINARY_THUMB_EAGER_TRANSFORM
      ? sdk.url(params.publicId, {
          type: "authenticated",
          resource_type: "image",
          sign_url: true,
          secure: true,
          analytics: false,
          version: Number.isFinite(versionNum) ? versionNum : params.version,
          format: "webp",
          transformation: [
            { width: 480, crop: "limit", quality: "auto:good" },
          ],
        })
      : sdk.url(params.publicId, {
          type: "authenticated",
          resource_type: "image",
          sign_url: true,
          secure: true,
          analytics: false,
          version: Number.isFinite(versionNum) ? versionNum : params.version,
          format: "webp",
          raw_transformation: eagerRaw.replace(/\/webp$/i, ""),
        });

  return { thumbnailUrl, fullUrl };
}

/**
 * Generates an unsigned public delivery URL for curated public `type: 'upload'`
 * assets such as published event covers.
 */
export function buildCuratedPublicUrl(params: {
  publicId: string;
  version?: number | string | null;
  format?: string | null;
  maxWidth?: number;
}): string {
  const { sdk } = getConfiguredCloudinarySdk();
  return sdk.url(params.publicId, {
    type: "upload",
    resource_type: "image",
    secure: true,
    analytics: false,
    ...(params.version ? { version: params.version } : {}),
    format: params.format?.trim() || "webp",
    ...(params.maxWidth
      ? {
          transformation: [
            { width: params.maxWidth, crop: "limit", quality: "auto:good" },
          ],
        }
      : {}),
  });
}
