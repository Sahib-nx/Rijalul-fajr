import assert from "node:assert/strict";
import crypto from "node:crypto";
import { beforeEach, describe, it } from "node:test";

// Ensure test env variables exist before modules evaluate
process.env.EXPO_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
process.env.EXPO_PUBLIC_API_BASE_URL = "https://rijalalfajr.example.com";

const envMod = await import("@/lib/env");
const mediaMod = await import("@/lib/media-processor");
const apiMod = await import("@/lib/api-client");
const formatMod = await import("@/lib/format");
const salahMod = await import("@/lib/salah");
const validationMod = await import("@/lib/validations");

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
  it("constructs multipart/form-data upload payloads on Android instead of JSON base64", async () => {
    const requests = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });
      return new Response(
        JSON.stringify({
          ok: true,
          path: "pending/p1/0.webp",
          fileSizeBytes: 204800,
          sha256Hash: "abc123",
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
        sha256: "a".repeat(64),
        thumbSha256: "b".repeat(64),
        mainUri: "file:///main.webp",
        thumbUri: "file:///thumb.webp",
      });

      assert.equal(res.ok, true);
      assert.equal(requests.length, 1);
      assert.ok(requests[0].init.body instanceof FormData);
      assert.equal(requests[0].init.headers.Authorization, "Bearer token-initial");
      assert.equal(requests[0].init.headers["Content-Type"], undefined);
      assert.equal(
        requests[0].init.body.get("postId"),
        "11111111-1111-4111-8111-111111111111"
      );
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
