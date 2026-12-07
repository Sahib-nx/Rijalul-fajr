import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";

// Ensure test env variables exist before modules evaluate
process.env.EXPO_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
process.env.EXPO_PUBLIC_API_BASE_URL = "https://rijalalfajr.example.com";

const envMod = await import("@/lib/env");
const mediaMod = await import("@/lib/media-processor");
const apiMod = await import("@/lib/api-client");
const createFlowMod = await import("@/lib/create-post-flow");
const formatMod = await import("@/lib/format");
const salahMod = await import("@/lib/salah");
const validationMod = await import("@/lib/validations");
const prodUrlScript = await import("../scripts/validate-production-api-url.mjs");

const virtualFiles = new Map();

function resetMocks() {
  virtualFiles.clear();
  Object.assign(globalThis.__TEST_MOCKS__.platform, { OS: "android" });
  globalThis.__TEST_MOCKS__.readFileArrayBuffer = async (uri) => {
    const buf = virtualFiles.get(uri);
    if (!buf) {
      throw new Error(`Missing virtual file: ${uri}`);
    }
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  };
  globalThis.__TEST_MOCKS__.digest = async (_algo, data) => {
    const hash = crypto.createHash("sha256").update(data).digest();
    return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength);
  };
  globalThis.__TEST_MOCKS__.manipulate = async (uri, resizeSpec, opts) => {
    const quality = opts?.compress ?? 0.8;
    const width = resizeSpec?.width ?? 1600;
    const height = resizeSpec?.height ?? 1200;
    const outUri = `file:///rendered-${width}x${height}-q${quality}.webp`;
    // Simulate WebP output size proportional to quality & max edge
    const byteCount = Math.max(1024, Math.round(quality * width * 120));
    virtualFiles.set(outUri, Buffer.alloc(byteCount, 0x52));
    return { uri: outUri, width, height };
  };
  Object.assign(globalThis.__TEST_MOCKS__.supabase, {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "token-initial" } },
      }),
      refreshSession: async () => ({
        data: { session: { access_token: "token-refreshed" } },
      }),
    },
    storage: {
      from: () => ({
        uploadToSignedUrl: async () => ({ data: { path: "ok.pdf" }, error: null }),
      }),
    },
  });
}

beforeEach(() => {
  resetMocks();
});

describe("Environment & Server URL validation (env.ts)", () => {
  it("allows emulator/LAN URLs in dev mode but rejects them in production builds", () => {
    assert.equal(
      envMod.resolveApiBaseUrl("http://192.168.1.49:3000/", true),
      "http://192.168.1.49:3000"
    );
    assert.equal(
      envMod.resolveApiBaseUrl(undefined, true),
      "http://10.0.2.2:3000"
    );

    assert.throws(
      () => envMod.resolveApiBaseUrl("http://192.168.1.49:3000", false),
      /Invalid production EXPO_PUBLIC_API_BASE_URL/
    );
    assert.throws(
      () => envMod.resolveApiBaseUrl("http://rijalalfajr.com", false),
      /Invalid production EXPO_PUBLIC_API_BASE_URL/
    );
    assert.throws(
      () => envMod.resolveApiBaseUrl("", false),
      /Server URL is not configured/
    );
    assert.equal(
      envMod.resolveApiBaseUrl("https://rijalalfajr.com/", false),
      "https://rijalalfajr.com"
    );
  });

  it("keeps Supabase env independent from API base URL configuration", () => {
    const supa = envMod.getSupabaseEnv();
    assert.equal(supa.supabaseUrl, "https://example.supabase.co");
    assert.equal(supa.supabaseAnonKey, "anon-test-key");
  });
});

describe("Image compression, format support & base64 encoding (media-processor.ts)", () => {
  it("accepts raw Android camera photos > 5 MB and HEIC images and converts them to WebP under quota", async () => {
    const result = await mediaMod.processPickedImageForUpload({
      uri: "content://media/external/images/media/101",
      fileName: "IMG_2026.heic",
      mimeType: "image/heic",
      fileSize: 9 * 1024 * 1024, // 9 MB raw camera image should NOT fail pre-compression
      width: 4000,
      height: 3000,
    });

    assert.equal(result.width, 1600);
    assert.ok(result.mainBytes + result.thumbBytes <= 3_800_000);
    assert.match(result.sha256, /^[0-9a-f]{64}$/);
    assert.match(result.thumbSha256, /^[0-9a-f]{64}$/);
  });

  it("steps down resolution/quality automatically when initial WebP pair exceeds 3.8 MB", async () => {
    globalThis.__TEST_MOCKS__.manipulate = async (_uri, resizeSpec, opts) => {
      const q = opts?.compress ?? 0.8;
      const w = resizeSpec?.width ?? 1600;
      const h = resizeSpec?.height ?? 1200;
      const outUri = `file:///step-${w}-${q}.webp`;
      // Initial 1600@0.82 => 4.1 MB (exceeds 3.8 MB); step-down 1400@0.72 => 2.1 MB
      const size = w >= 1600 && q >= 0.8 ? 4_100_000 : w <= 480 ? 120_000 : 2_100_000;
      virtualFiles.set(outUri, Buffer.alloc(size, 0x41));
      return { uri: outUri, width: w, height: h };
    };

    const result = await mediaMod.processPickedImageForUpload({
      uri: "file:///dense-photo.jpg",
      mimeType: "image/jpeg",
      fileSize: 12 * 1024 * 1024,
      width: 4000,
      height: 3000,
    });

    assert.equal(result.width, 1400);
    assert.ok(result.mainBytes + result.thumbBytes <= 3_800_000);
  });

  it("rejects videos, unsupported GIFs, and files over 30 MB safely", async () => {
    await assert.rejects(
      () =>
        mediaMod.processPickedImageForUpload({
          uri: "file:///clip.mp4",
          type: "video",
          mimeType: "video/mp4",
        }),
      /Videos are not permitted/
    );

    await assert.rejects(
      () =>
        mediaMod.processPickedImageForUpload({
          uri: "file:///anim.gif",
          mimeType: "image/gif",
        }),
      /Unsupported image format/
    );

    await assert.rejects(
      () =>
        mediaMod.processPickedImageForUpload({
          uri: "file:///panorama.jpg",
          mimeType: "image/jpeg",
          fileSize: 35 * 1024 * 1024,
        }),
      /larger than 30 MB/
    );
  });

  it("encodes bytesToBase64 identically to Node Buffer across large buffers", () => {
    const sample = crypto.randomBytes(25_001);
    assert.equal(mediaMod.bytesToBase64(sample), sample.toString("base64"));
  });

  it("compresses curated event covers to WebP up to 1920px", async () => {
    const cover = await mediaMod.processCuratedCoverForUpload({
      uri: "file:///banner.png",
      mimeType: "image/png",
      fileSize: 7 * 1024 * 1024,
      width: 3840,
      height: 2160,
    });

    assert.equal(cover.mimeType, "image/webp");
    assert.equal(cover.width, 1920);
    assert.ok(cover.byteLength > 0);
  });
});

describe("API Client reliability, uploads & error handling (api-client.ts)", () => {
  it("uploads member pending post images directly to Supabase via signed URLs (sign -> storage PUT -> confirm) and keeps FormData helper intact", async () => {
    const mainUri = "file:///main.webp";
    const thumbUri = "file:///thumb.webp";
    const mainData = Buffer.from("WEBP_MAIN_TEST_DATA", "utf8");
    const thumbData = Buffer.from("WEBP_THUMB_TEST", "utf8");
    virtualFiles.set(mainUri, mainData);
    virtualFiles.set(thumbUri, thumbData);

    const mainSha = crypto.createHash("sha256").update(mainData).digest("hex");
    const thumbSha = crypto.createHash("sha256").update(thumbData).digest("hex");

    const requests = [];
    const storageUploads = [];
    const originalFetch = globalThis.fetch;

    globalThis.__TEST_MOCKS__.supabase.storage = {
      from: (bucket) => ({
        uploadToSignedUrl: async (path, token, buf, opts) => {
          storageUploads.push({ bucket, path, token, byteLength: buf.byteLength, opts });
          return { data: { path }, error: null };
        },
      }),
    };

    globalThis.fetch = async (url, init) => {
      const payload = JSON.parse(init.body);
      requests.push({ url: String(url), payload, headers: init.headers });
      if (payload.action === "sign") {
        return new Response(
          JSON.stringify({
            ok: true,
            storagePath: "u1/p1/asset.webp",
            thumbnailPath: "u1/p1/asset_thumb.webp",
            mainSignedUrl: "https://storage.example/main",
            mainToken: "tok-main",
            thumbSignedUrl: "https://storage.example/thumb",
            thumbToken: "tok-thumb",
            usageWarning: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          path: "u1/p1/asset.webp",
          fileSizeBytes: mainData.byteLength,
          sha256Hash: mainSha,
          usageWarning: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    try {
      const res = await apiMod.uploadPendingPostImageApi({
        postId: "11111111-1111-4111-8111-111111111111",
        displayOrder: 0,
        width: 1600,
        height: 1200,
        sha256: mainSha,
        thumbSha256: thumbSha,
        mainUri,
        thumbUri,
      });

      assert.equal(res.ok, true);
      assert.equal(res.path, "u1/p1/asset.webp");
      assert.equal(requests.length, 2);
      assert.equal(requests[0].payload.action, "sign");
      assert.equal(requests[0].payload.mainSizeBytes, mainData.byteLength);
      assert.equal(requests[1].payload.action, "confirm");
      assert.equal(requests[1].payload.storagePath, "u1/p1/asset.webp");
      assert.equal(requests[0].headers.Authorization, "Bearer token-initial");
      assert.equal(storageUploads.length, 2);
      assert.equal(storageUploads[0].bucket, "community-media-pending");
      assert.equal(storageUploads[0].token, "tok-main");
      assert.equal(storageUploads[1].token, "tok-thumb");

      // Legacy FormData helper remains valid for older/compatibility callers
      const legacyFd = apiMod.buildPendingPostImageFormData({
        postId: "11111111-1111-4111-8111-111111111111",
        displayOrder: 0,
        width: 1600,
        height: 1200,
        sha256: mainSha,
        thumbSha256: thumbSha,
        mainUri,
        thumbUri,
      });
      assert.ok(legacyFd instanceof FormData);
      assert.equal(legacyFd.get("postId"), "11111111-1111-4111-8111-111111111111");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("encodes server-side search query q= on fetchMobileFeed", async () => {
    let requestedUrl = "";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      requestedUrl = String(url);
      return new Response(
        JSON.stringify({
          posts: [],
          hasMore: false,
          chapters: [],
          activeChapter: null,
          joinedChapterIds: [],
        }),
        { status: 200 }
      );
    };
    try {
      await apiMod.fetchMobileFeed({ tab: "latest", q: "fajr srinagar" });
      assert.match(requestedUrl, /\/api\/mobile\/feed\?/);
      assert.match(requestedUrl, /tab=latest/);
      assert.match(requestedUrl, /q=fajr\+srinagar|q=fajr%20srinagar/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("retries transient 503 ONCE on idempotent GET but NEVER retries POST", async () => {
    let getCalls = 0;
    let postCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/api/mobile/feed")) {
        getCalls++;
        if (getCalls === 1) {
          return new Response("gateway unavailable", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            posts: [],
            hasMore: false,
            chapters: [],
            activeChapter: null,
            joinedChapterIds: [],
          }),
          { status: 200 }
        );
      }
      postCalls++;
      return new Response(
        JSON.stringify({
          error: "Media usage guard paused.",
          code: "CLOUDINARY_TELEMETRY_UNAVAILABLE",
          textOnlyAllowed: true,
        }),
        { status: 503 }
      );
    };

    try {
      const feed = await apiMod.fetchMobileFeed({ tab: "all" });
      assert.equal(getCalls, 2);
      assert.deepEqual(feed.posts, []);

      await assert.rejects(
        () =>
          apiMod.postCommentApi(
            "11111111-1111-4111-8111-111111111111",
            "JazakAllah khayr"
          ),
        (err) => {
          assert.equal(err.status, 503);
          assert.equal(err.code, "CLOUDINARY_TELEMETRY_UNAVAILABLE");
          assert.equal(err.textOnlyAllowed, true);
          return true;
        }
      );
      assert.equal(postCalls, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("refreshes expired JWT token once on 401 and retries the request", async () => {
    const authHeaders = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      authHeaders.push(init.headers.Authorization);
      if (authHeaders.length === 1) {
        return new Response(JSON.stringify({ error: "Expired" }), { status: 401 });
      }
      return new Response(
        JSON.stringify({
          uploadAllowed: true,
          blockedReason: null,
          warningMessage: null,
          quotaUsedBytes: 0,
          quotaLimitBytes: 52428800,
          maxImagesPerPost: 2,
          maxFileBytes: 5242880,
        }),
        { status: 200 }
      );
    };

    try {
      const status = await apiMod.fetchMediaUploadStatus();
      assert.equal(status.uploadAllowed, true);
      assert.deepEqual(authHeaders, [
        "Bearer token-initial",
        "Bearer token-refreshed",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("validates PDF magic header before signing curated PDF upload", async () => {
    const fakeTxtUri = "file:///not-a-pdf.pdf";
    virtualFiles.set(fakeTxtUri, Buffer.from("NOT_PDF_CONTENT", "utf8"));

    await assert.rejects(
      () => apiMod.uploadResourcePdfMobileApi({ uri: fakeTxtUri }),
      /not a valid PDF document/
    );

    const validPdfUri = "file:///guide.pdf";
    virtualFiles.set(validPdfUri, Buffer.from("%PDF-1.7\n1 0 obj\n", "utf8"));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      const payload = JSON.parse(init.body);
      if (payload.action === "sign") {
        return new Response(
          JSON.stringify({
            signedUrl: "https://storage.example/upload",
            token: "signed-tok",
            objectPath: "resource_document/u1/doc.pdf",
            publicUrl: "https://cdn.example/doc.pdf",
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ publicUrl: "https://cdn.example/doc.pdf" }),
        { status: 200 }
      );
    };

    try {
      const uploaded = await apiMod.uploadResourcePdfMobileApi({ uri: validPdfUri });
      assert.equal(uploaded.publicUrl, "https://cdn.example/doc.pdf");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("compresses curated event cover to WebP BEFORE calling sign-upload and sends binary upload to Cloudinary", async () => {
    const calls = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/api/media/sign-upload")) {
        return new Response(
          JSON.stringify({
            intentId: "intent-1",
            usageWarning: null,
            signedUpload: {
              apiKey: "cloud-key",
              signature: "sig-123",
              uploadUrl: "https://api.cloudinary.com/v1_1/demo/image/upload",
              params: { timestamp: 1700000000, folder: "rijal-al-fajr/events" },
            },
          }),
          { status: 200 }
        );
      }
      if (String(url).startsWith("https://api.cloudinary.com/")) {
        return new Response(
          JSON.stringify({ version: 42, signature: "cloud-sig" }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          asset: {
            id: "asset-99",
            secure_url: "https://res.cloudinary.com/demo/image/upload/v42/cover.webp",
          },
        }),
        { status: 200 }
      );
    };

    try {
      // Unsupported GIF must abort BEFORE hitting /api/media/sign-upload
      await assert.rejects(
        () =>
          apiMod.uploadCuratedEventCoverMobileApi({
            uri: "file:///bad.gif",
            mimeType: "image/gif",
          }),
        /Unsupported image format/
      );
      assert.equal(calls.length, 0);

      const res = await apiMod.uploadCuratedEventCoverMobileApi({
        uri: "file:///cover.jpg",
        mimeType: "image/jpeg",
        fileSize: 8 * 1024 * 1024,
        width: 3000,
        height: 2000,
      });

      assert.equal(res.assetId, "asset-99");
      assert.equal(calls.length, 3);
      assert.ok(calls[0].url.endsWith("/api/media/sign-upload"));
      assert.ok(calls[1].url.startsWith("https://api.cloudinary.com/"));
      assert.ok(calls[1].init.body instanceof FormData);
      assert.ok(calls[2].url.endsWith("/api/media/confirm-upload"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Error classification, Salah streak & validation schemas", () => {
  it("classifies offline, timeout, and 404/PGRST116 errors clearly", () => {
    assert.equal(
      formatMod.classifyAppError(new apiMod.ApiHttpError(0, "Network error")).kind,
      "offline"
    );
    assert.equal(
      formatMod.classifyAppError(new apiMod.ApiHttpError(408, "Timed out")).kind,
      "timeout"
    );
    assert.equal(
      formatMod.classifyAppError({ code: "PGRST116", message: "0 rows" }).kind,
      "not_found"
    );
  });

  it("computes consecutive Fajr prayer streak accurately", () => {
    const entries = [
      { prayer_date: "2026-12-06", prayer_name: "fajr", status: "on_time" },
      { prayer_date: "2026-12-05", prayer_name: "fajr", status: "late" },
      { prayer_date: "2026-12-04", prayer_name: "fajr", status: "missed" },
    ];
    assert.equal(salahMod.computeFajrStreak(entries, "2026-12-07"), 2);
  });

  it("enforces parental consent when minor imagery is attested", () => {
    const missingConsent = validationMod.createPostSchema.safeParse({
      chapterId: "11111111-1111-4111-8111-111111111111",
      content: "Fajr circle reflection with youth attendees.",
      containsMinorImagery: true,
      parentalConsentAttested: false,
    });
    assert.equal(missingConsent.success, false);

    const valid = validationMod.createPostSchema.safeParse({
      chapterId: "11111111-1111-4111-8111-111111111111",
      content: "Fajr circle reflection with youth attendees.",
      containsMinorImagery: true,
      parentalConsentAttested: true,
    });
    assert.equal(valid.success, true);
  });
});

describe("Error separation & safe diagnostics (api-client.ts + format.ts)", () => {
  it("separates config, auth_refresh, timeout, http, and genuine network errors cleanly", async () => {
    const originalFetch = globalThis.fetch;
    try {
      // 1. Timeout (AbortError)
      globalThis.fetch = async () => {
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        throw err;
      };
      await assert.rejects(
        () => apiMod.postCommentApi("11111111-1111-4111-8111-111111111111", "Assalamu alaikum"),
        (err) => {
          assert.equal(err.status, 408);
          assert.equal(err.category, "timeout");
          assert.equal(err.code, "REQUEST_TIMEOUT");
          assert.equal(formatMod.classifyAppError(err).kind, "timeout");
          return true;
        }
      );

      // 2. Genuine fetch network failure + redacted diagnostic
      globalThis.fetch = async () => {
        throw new TypeError("Network request failed with Bearer secret_token_123");
      };
      await assert.rejects(
        () => apiMod.postCommentApi("11111111-1111-4111-8111-111111111111", "Assalamu alaikum"),
        (err) => {
          assert.equal(err.status, 0);
          assert.equal(err.category, "network");
          assert.equal(err.code, "NETWORK_ERROR");
          assert.ok(err.diagnostic?.includes("POST /api/posts/"));
          assert.ok(!err.diagnostic?.includes("secret_token_123"));
          assert.equal(formatMod.classifyAppError(err).kind, "offline");
          return true;
        }
      );

      // 3. HTTP error
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: "Rate limited" }), { status: 429 });
      await assert.rejects(
        () => apiMod.postCommentApi("11111111-1111-4111-8111-111111111111", "Assalamu alaikum"),
        (err) => {
          assert.equal(err.status, 429);
          assert.equal(err.category, "http");
          return true;
        }
      );

      // 4. Config error classification (never disguised as offline)
      const configErr = new apiMod.ApiHttpError(
        0,
        "Invalid production EXPO_PUBLIC_API_BASE_URL.",
        { category: "config", code: "API_CONFIG_ERROR" }
      );
      const classifiedConfig = formatMod.classifyAppError(configErr);
      assert.equal(classifiedConfig.kind, "unknown");
      assert.equal(classifiedConfig.canRetry, false);
      assert.match(classifiedConfig.message, /EXPO_PUBLIC_API_BASE_URL/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("keeps supabase.auth.refreshSession() failures separate from fetch network errors", async () => {
    const originalFetch = globalThis.fetch;
    try {
      // Case A: refreshSession() rejects with an exception
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: "Expired JWT" }), { status: 401 });
      globalThis.__TEST_MOCKS__.supabase.auth.refreshSession = async () => {
        throw new Error("SecureStore failure with eyJhbGciOi.payload.sig");
      };

      await assert.rejects(
        () => apiMod.fetchMediaUploadStatus(),
        (err) => {
          assert.equal(err.status, 401);
          assert.equal(err.category, "auth_refresh");
          assert.equal(err.code, "AUTH_REFRESH_FAILED");
          assert.ok(!err.message.includes("Unable to reach the server"));
          assert.ok(!err.diagnostic?.includes("eyJhbGciOi"));
          assert.equal(formatMod.classifyAppError(err).kind, "auth");
          return true;
        }
      );

      // Case B: refreshSession() returns { error }
      globalThis.__TEST_MOCKS__.supabase.auth.refreshSession = async () => ({
        data: { session: null },
        error: { message: "Invalid Refresh Token" },
      });

      await assert.rejects(
        () => apiMod.fetchMediaUploadStatus(),
        (err) => {
          assert.equal(err.status, 401);
          assert.equal(err.category, "auth_refresh");
          assert.equal(err.code, "AUTH_REFRESH_FAILED");
          assert.equal(formatMod.classifyAppError(err).kind, "auth");
          return true;
        }
      );

      // Case C: refreshSession() succeeds, but retry fetch fails -> genuine network error
      globalThis.__TEST_MOCKS__.supabase.auth.refreshSession = async () => ({
        data: { session: { access_token: "token-refreshed" } },
        error: null,
      });
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        if (calls === 1) {
          return new Response(JSON.stringify({ error: "Expired" }), { status: 401 });
        }
        throw new TypeError("Network request failed");
      };

      await assert.rejects(
        () => apiMod.fetchMediaUploadStatus(),
        (err) => {
          assert.equal(err.status, 0);
          assert.equal(err.category, "network");
          assert.equal(err.code, "NETWORK_ERROR");
          return true;
        }
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("CreatePost pre-flight & rollback flow (create-post-flow.ts)", () => {
  it("refuses photo uploads on pre-flight error or loading instead of assuming allowed", () => {
    const errState = createFlowMod.resolveUploadPreflightState({
      isLoading: false,
      isError: true,
      error: new apiMod.ApiHttpError(0, "Unable to reach the server.", {
        category: "network",
        code: "NETWORK_ERROR",
      }),
      data: undefined,
    });
    assert.equal(errState.status, "error");
    assert.equal(errState.canPickPhotos, false);
    assert.equal(errState.canSubmitPhotos, false);
    assert.equal(errState.shouldShowRetry, true);

    const loadingState = createFlowMod.resolveUploadPreflightState({
      isLoading: true,
      isError: false,
      data: undefined,
    });
    assert.equal(loadingState.status, "checking");
    assert.equal(loadingState.canPickPhotos, false);

    const blockedState = createFlowMod.resolveUploadPreflightState({
      isLoading: false,
      isError: false,
      data: {
        uploadAllowed: false,
        blockedReason: "Cloudinary cap reached.",
        warningMessage: null,
      },
    });
    assert.equal(blockedState.status, "blocked");
    assert.equal(blockedState.canPickPhotos, false);
    assert.match(blockedState.reason ?? "", /Cloudinary cap reached/);
  });

  it("preserves text-only submission even when upload pre-flight errored or blocked", async () => {
    const created = [];
    const errorPreflight = createFlowMod.resolveUploadPreflightState({
      isLoading: false,
      isError: true,
      error: new Error("Network offline"),
      data: undefined,
    });

    const textRes = await createFlowMod.submitCreatePostFlow({
      images: [],
      preflight: errorPreflight,
      existingFailedPostId: null,
      existingFailedUploadIndex: 0,
      createPendingPost: async () => {
        created.push("post-text-1");
        return { id: "post-text-1" };
      },
      uploadImage: async () => {
        throw new Error("Should not upload");
      },
      rollbackEmptyPendingPost: async () => {
        throw new Error("Should not rollback");
      },
    });

    assert.equal(textRes.outcome, "published");
    assert.equal(textRes.postId, "post-text-1");
    assert.equal(textRes.uploadedCount, 0);
    assert.deepEqual(created, ["post-text-1"]);
  });

  it("prevents orphaned pending posts on pre-flight block or first-image upload failure", async () => {
    let createCount = 0;
    const rolledBack = [];

    // Pre-flight error stops before creating DB post when images are attached
    const errPreflight = createFlowMod.resolveUploadPreflightState({
      isLoading: false,
      isError: true,
      error: new apiMod.ApiHttpError(401, "Refresh failed", {
        category: "auth_refresh",
        code: "AUTH_REFRESH_FAILED",
      }),
      data: undefined,
    });
    const blockedResult = await createFlowMod.submitCreatePostFlow({
      images: [{ id: "img-1" }],
      preflight: errPreflight,
      existingFailedPostId: null,
      existingFailedUploadIndex: 0,
      createPendingPost: async () => {
        createCount++;
        return { id: "should-not-exist" };
      },
      uploadImage: async () => {},
      rollbackEmptyPendingPost: async () => {},
    });
    assert.equal(blockedResult.outcome, "preflight_blocked");
    assert.equal(createCount, 0);

    // Ready preflight + first image failure -> rolls back empty pending post
    const readyPreflight = createFlowMod.resolveUploadPreflightState({
      isLoading: false,
      isError: false,
      data: { uploadAllowed: true, blockedReason: null, warningMessage: null },
    });
    const rollbackRes = await createFlowMod.submitCreatePostFlow({
      images: [{ id: "img-1" }],
      preflight: readyPreflight,
      existingFailedPostId: null,
      existingFailedUploadIndex: 0,
      createPendingPost: async () => ({ id: "post-temp-1" }),
      uploadImage: async () => {
        throw new apiMod.ApiHttpError(0, "Unable to reach the server.", {
          category: "network",
          code: "NETWORK_ERROR",
        });
      },
      rollbackEmptyPendingPost: async (postId) => {
        rolledBack.push(postId);
      },
    });
    assert.equal(rollbackRes.outcome, "upload_failed_rolled_back");
    assert.deepEqual(rolledBack, ["post-temp-1"]);

    // Second image failure keeps draft explicitly with failedIndex = 1
    let attempt = 0;
    const partialRes = await createFlowMod.submitCreatePostFlow({
      images: [{ id: "img-1" }, { id: "img-2" }],
      preflight: readyPreflight,
      existingFailedPostId: null,
      existingFailedUploadIndex: 0,
      createPendingPost: async () => ({ id: "post-partial-1" }),
      uploadImage: async () => {
        attempt++;
        if (attempt === 2) {
          throw new apiMod.ApiHttpError(503, "Storage paused", { category: "http" });
        }
      },
      rollbackEmptyPendingPost: async () => {
        throw new Error("Should not rollback partial upload");
      },
    });
    assert.equal(partialRes.outcome, "upload_failed_draft_kept");
    assert.equal(partialRes.postId, "post-partial-1");
    assert.equal(partialRes.failedIndex, 1);
    assert.deepEqual(partialRes.uploadedIndices, [0]);

    // Retrying with existingUploadedIndices=[0] must ONLY upload index 1
    const retriedIndices = [];
    const retryRes = await createFlowMod.submitCreatePostFlow({
      images: [{ id: "img-1" }, { id: "img-2" }],
      preflight: readyPreflight,
      existingFailedPostId: partialRes.postId,
      existingFailedUploadIndex: partialRes.failedIndex,
      existingUploadedIndices: partialRes.uploadedIndices,
      createPendingPost: async () => {
        throw new Error("Should not create a second post on retry");
      },
      uploadImage: async (_postId, _img, idx) => {
        retriedIndices.push(idx);
      },
      rollbackEmptyPendingPost: async () => {},
    });
    assert.equal(retryRes.outcome, "published");
    assert.deepEqual(retriedIndices, [1]);
  });
});

describe("Production API URL & local env leak validation (validate-production-api-url.mjs)", () => {
  it("rejects localhost, private LAN IPs, non-HTTPS, and missing URLs without printing them", () => {
    const invalidUrls = [
      undefined,
      "",
      "   ",
      "not-a-url",
      "http://rijalul-fajr-tau.vercel.app",
      "https://localhost:3000",
      "https://api.localhost:3000",
      "https://0.0.0.0:3000",
      "https://127.0.0.1:3000",
      "https://127.0.1.1:3000",
      "https://10.0.2.2:3000",
      "https://192.168.1.49:3000",
      "https://10.20.30.40",
      "https://172.16.0.10",
      "https://172.31.255.1",
      "https://169.254.1.1",
      "https://mybox.local",
      "https://[::1]:3000",
    ];

    for (const candidate of invalidUrls) {
      assert.throws(
        () => prodUrlScript.validateProductionApiUrl(candidate),
        (err) => {
          if (typeof candidate === "string" && candidate.trim()) {
            assert.ok(
              !err.message.includes(candidate.trim()),
              `Error leaked raw URL ${candidate}`
            );
          }
          return true;
        }
      );
      assert.equal(envMod.isLocalOrInsecureApiUrl(candidate ?? ""), true);
    }

    assert.equal(
      prodUrlScript.validateProductionApiUrl("https://rijalul-fajr-tau.vercel.app"),
      true
    );
    assert.equal(
      envMod.isLocalOrInsecureApiUrl("https://rijalul-fajr-tau.vercel.app"),
      false
    );
  });

  it("rejects all root-level .env files and variants while allowing .env.example and .env.sample", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rijal-env-check-"));
    try {
      // Template files and nested directory files must not be flagged
      fs.writeFileSync(path.join(tmpDir, ".env.example"), "EXPO_PUBLIC_API_BASE_URL=\n");
      fs.writeFileSync(path.join(tmpDir, ".env.sample"), "EXPO_PUBLIC_API_BASE_URL=\n");
      fs.mkdirSync(path.join(tmpDir, "nested"));
      fs.writeFileSync(path.join(tmpDir, "nested", ".env.local"), "IGNORED=1\n");
      assert.equal(prodUrlScript.ensureNoLocalEnvFiles(tmpDir), true);

      const disallowedVariants = [
        ".env",
        ".env.local",
        ".env.development",
        ".env.development.local",
        ".env.production",
        ".env.production.local",
        ".env.test",
        ".env.test.local",
        ".env.staging",
        ".env.staging.local",
      ];

      for (const variant of disallowedVariants) {
        const target = path.join(tmpDir, variant);
        fs.writeFileSync(
          target,
          "EXPO_PUBLIC_API_BASE_URL=http://192.168.1.49:3000\n"
        );
        assert.equal(prodUrlScript.isDisallowedEnvFileName(variant), true);
        assert.throws(
          () => prodUrlScript.ensureNoLocalEnvFiles(tmpDir),
          (err) => {
            assert.match(err.message, /Disallowed local env file/);
            assert.ok(err.message.includes(variant));
            assert.ok(!err.message.includes("192.168.1.49"));
            return true;
          }
        );
        fs.unlinkSync(target);
      }

      assert.equal(prodUrlScript.isDisallowedEnvFileName(".env.example"), false);
      assert.equal(prodUrlScript.isDisallowedEnvFileName(".env.sample"), false);
      assert.equal(prodUrlScript.ensureNoLocalEnvFiles(tmpDir), true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
