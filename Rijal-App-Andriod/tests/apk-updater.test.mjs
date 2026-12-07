import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";

const apkUpdater = await import("@/lib/apk-updater");

const TEST_APK_BYTES = Buffer.from("PK\x03\x04mock-android-apk-binary-payload-v5");
const TEST_APK_SHA256 = crypto
  .createHash("sha256")
  .update(TEST_APK_BYTES)
  .digest("hex");

function makeValidManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    packageId: "org.rijalalfajr.kashmir",
    version: "1.0.2",
    versionCode: 5,
    fingerprint: "abc123fingerprint",
    apkUrl:
      "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/android-vc5/rijal-al-fajr-vc5.apk",
    sha256: TEST_APK_SHA256,
    sizeBytes: TEST_APK_BYTES.length,
    releaseNotes: "- Automated updater and performance fixes",
    publishedAt: "2026-12-07T14:00:00.000Z",
    ...overrides,
  };
}

let secureStoreMap;
let mockCacheFiles;
let openedUrls;
let previewCalls;
let downloadCallCount;
const originalFetch = globalThis.fetch;

function setInstalledMock({
  os = "android",
  applicationId = "org.rijalalfajr.kashmir",
  nativeApplicationVersion = "1.0.0",
  nativeBuildVersion = "3",
} = {}) {
  globalThis.__TEST_MOCKS__.platform.OS = os;
  globalThis.__TEST_MOCKS__.application.applicationId = applicationId;
  globalThis.__TEST_MOCKS__.application.nativeApplicationVersion =
    nativeApplicationVersion;
  globalThis.__TEST_MOCKS__.application.nativeBuildVersion = nativeBuildVersion;
  globalThis.__TEST_MOCKS__.__syncApplication();
}

beforeEach(() => {
  secureStoreMap = new Map();
  mockCacheFiles = new Map();
  openedUrls = [];
  previewCalls = [];
  downloadCallCount = 0;

  apkUpdater.cancelActiveApkDownload();
  setInstalledMock();

  globalThis.__TEST_MOCKS__.secureStore = {
    getItemAsync: async (key) => secureStoreMap.get(key) ?? null,
    setItemAsync: async (key, value) => {
      secureStoreMap.set(key, value);
    },
    deleteItemAsync: async (key) => {
      secureStoreMap.delete(key);
    },
  };

  globalThis.__TEST_MOCKS__.linking = {
    canOpenURL: async () => true,
    openURL: async (url) => {
      openedUrls.push(url);
    },
  };

  globalThis.__TEST_MOCKS__.fileSystem = {
    cacheDir: { uri: "file:///mock-cache" },
    exists: (uri) => mockCacheFiles.has(uri),
    size: (uri) => mockCacheFiles.get(uri)?.length ?? 0,
    delete: (uri) => {
      mockCacheFiles.delete(uri);
    },
    digest: async (uri, algo) => {
      const data = mockCacheFiles.get(uri);
      if (!data) throw new Error("Missing file for digest");
      assert.equal(algo, "SHA-256");
      return crypto.createHash("sha256").update(data).digest("hex");
    },
    createDownloadTask: (_url, destination, options) => ({
      downloadAsync: async () => {
        downloadCallCount += 1;
        mockCacheFiles.set(destination.uri, Buffer.from(TEST_APK_BYTES));
        options?.onProgress?.({
          bytesWritten: Math.floor(TEST_APK_BYTES.length / 2),
          totalBytes: TEST_APK_BYTES.length,
        });
        options?.onProgress?.({
          bytesWritten: TEST_APK_BYTES.length,
          totalBytes: TEST_APK_BYTES.length,
        });
        return destination;
      },
    }),
    canPreview: async () => true,
    preview: async (file, options) => {
      previewCalls.push({ uri: file.uri, options });
    },
  };
});

afterEach(() => {
  apkUpdater.cancelActiveApkDownload();
  globalThis.fetch = originalFetch;
});

describe("Android APK auto-updater (apk-updater.ts)", () => {
  it("validates official GitHub release manifests and rejects malformed fields", () => {
    const parsed = apkUpdater.parseAndValidateApkManifest(
      makeValidManifest({
        sha256: TEST_APK_SHA256.toUpperCase(),
        version: " 1.0.2 ",
      })
    );
    assert.equal(parsed.version, "1.0.2");
    assert.equal(parsed.sha256, TEST_APK_SHA256);

    const invalidCases = [
      null,
      [],
      makeValidManifest({ schemaVersion: 2 }),
      makeValidManifest({ packageId: "com.other.app" }),
      makeValidManifest({ version: "" }),
      makeValidManifest({ versionCode: 0 }),
      makeValidManifest({ versionCode: 3.5 }),
      makeValidManifest({ sha256: "not-hex" }),
      makeValidManifest({ sha256: "a".repeat(63) }),
      makeValidManifest({ sizeBytes: 0 }),
      makeValidManifest({ sizeBytes: apkUpdater.MAX_REASONABLE_APK_BYTES + 1 }),
      makeValidManifest({
        apkUrl:
          "http://github.com/Sahib-nx/Rijalul-fajr/releases/download/v4/app.apk",
      }),
      makeValidManifest({
        apkUrl:
          "https://evil.example.com/Sahib-nx/Rijalul-fajr/releases/download/v4/app.apk",
      }),
      makeValidManifest({
        apkUrl:
          "https://github.com/other-owner/repo/releases/download/v4/app.apk",
      }),
      makeValidManifest({
        apkUrl:
          "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/v4/../secret.apk",
      }),
      makeValidManifest({ publishedAt: "not-a-date" }),
      makeValidManifest({ releaseNotes: 123 }),
    ];

    for (const candidate of invalidCases) {
      assert.throws(
        () => apkUpdater.parseAndValidateApkManifest(candidate),
        /manifest_invalid|Update|Manifest|Unsupported/
      );
    }
  });

  it("compares manifest versionCode strictly against nativeBuildVersion and respects dismissal", async () => {
    const manifestV4 = makeValidManifest({ version: "1.0.1", versionCode: 4 });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(manifestV4), { status: 200 });

    setInstalledMock({ nativeBuildVersion: "3" });
    const checkV3 = await apkUpdater.checkForApkUpdate({
      respectDismissal: true,
    });
    assert.equal(checkV3.status, "update_available");
    assert.equal(checkV3.strategy, "browser_handoff");

    await apkUpdater.dismissApkUpdateVersionCode(4);
    const dismissedAuto = await apkUpdater.checkForApkUpdate({
      respectDismissal: true,
    });
    assert.equal(dismissedAuto.status, "dismissed");

    // Manual Settings check still surfaces the update even after "Later"
    const manualCheck = await apkUpdater.checkForApkUpdate({
      respectDismissal: false,
    });
    assert.equal(manualCheck.status, "update_available");

    // A newer versionCode (5) re-prompts even though 4 was dismissed
    globalThis.fetch = async () =>
      new Response(JSON.stringify(makeValidManifest({ versionCode: 5 })), {
        status: 200,
      });
    const newerAuto = await apkUpdater.checkForApkUpdate({
      respectDismissal: true,
    });
    assert.equal(newerAuto.status, "update_available");

    // Equal or older manifest versionCode is up_to_date
    setInstalledMock({ nativeBuildVersion: "5" });
    const equalCheck = await apkUpdater.checkForApkUpdate({
      respectDismissal: false,
    });
    assert.equal(equalCheck.status, "up_to_date");

    // Unsupported on non-Android or Expo Go
    setInstalledMock({ os: "web" });
    const webCheck = await apkUpdater.checkForApkUpdate();
    assert.equal(webCheck.status, "unsupported");

    setInstalledMock({ applicationId: "host.exp.exponent" });
    const expoGoCheck = await apkUpdater.checkForApkUpdate();
    assert.equal(expoGoCheck.status, "unsupported");
  });

  it("opens GitHub APK URL in browser for installed versionCode 3 without canOpenURL or local install", async () => {
    setInstalledMock({ nativeBuildVersion: "3" });
    let canOpenUrlCalled = false;
    globalThis.__TEST_MOCKS__.linking = {
      canOpenURL: async () => {
        canOpenUrlCalled = true;
        return false;
      },
      openURL: async (url) => {
        openedUrls.push(url);
      },
    };
    const manifest = makeValidManifest({ version: "1.0.1", versionCode: 4 });

    const outcome = await apkUpdater.downloadAndInstallApkUpdate(manifest);
    assert.equal(outcome.mode, "browser_handoff");
    assert.equal(canOpenUrlCalled, false);
    assert.deepEqual(openedUrls, [manifest.apkUrl]);
    assert.equal(downloadCallCount, 0);
    assert.equal(previewCalls.length, 0);

    // Rejects cleanly if Linking.openURL fails
    globalThis.__TEST_MOCKS__.linking.openURL = async () => {
      throw new Error("No browser activity");
    };
    await assert.rejects(
      () => apkUpdater.downloadAndInstallApkUpdate(manifest),
      (err) =>
        err instanceof apkUpdater.ApkUpdaterError &&
        err.code === "install_unavailable"
    );
  });

  it("downloads, verifies size + SHA-256, and hands off via File.preview for versionCode >= 4", async () => {
    setInstalledMock({
      nativeApplicationVersion: "1.0.1",
      nativeBuildVersion: "4",
    });
    const manifest = makeValidManifest({ versionCode: 5 });
    const progressEvents = [];

    const outcome = await apkUpdater.downloadAndInstallApkUpdate(manifest, {
      onProgress: (p) => progressEvents.push(p),
    });

    assert.equal(outcome.mode, "in_app_installer");
    assert.equal(downloadCallCount, 1);
    assert.equal(openedUrls.length, 0);
    assert.equal(progressEvents.length, 2);
    assert.equal(progressEvents[1].fraction, 1);
    assert.equal(previewCalls.length, 1);
    assert.equal(
      previewCalls[0].options.mimeType,
      "application/vnd.android.package-archive"
    );
  });

  it("blocks installation and deletes cached file on SHA-256 mismatch, size mismatch, downgrade, or unavailable installer", async () => {
    setInstalledMock({ nativeBuildVersion: "4" });

    // SHA-256 mismatch
    await assert.rejects(
      () =>
        apkUpdater.downloadAndInstallApkUpdate(
          makeValidManifest({
            versionCode: 5,
            sha256: "f".repeat(64),
          })
        ),
      (err) => err instanceof apkUpdater.ApkUpdaterError && err.code === "checksum_mismatch"
    );
    assert.equal(mockCacheFiles.size, 0);
    assert.equal(previewCalls.length, 0);

    // Size mismatch
    await assert.rejects(
      () =>
        apkUpdater.downloadAndInstallApkUpdate(
          makeValidManifest({
            versionCode: 5,
            sizeBytes: TEST_APK_BYTES.length + 100,
          })
        ),
      (err) => err instanceof apkUpdater.ApkUpdaterError && err.code === "size_mismatch"
    );
    assert.equal(mockCacheFiles.size, 0);

    // Never install same or lower versionCode
    await assert.rejects(
      () =>
        apkUpdater.downloadAndInstallApkUpdate(
          makeValidManifest({ versionCode: 4 })
        ),
      (err) => err instanceof apkUpdater.ApkUpdaterError && err.code === "not_newer"
    );

    // Installer unavailable -> error, deletes cached APK, not false success
    globalThis.__TEST_MOCKS__.fileSystem.canPreview = async () => false;
    await assert.rejects(
      () =>
        apkUpdater.downloadAndInstallApkUpdate(
          makeValidManifest({ versionCode: 5 })
        ),
      (err) => err instanceof apkUpdater.ApkUpdaterError && err.code === "install_unavailable"
    );
    assert.equal(mockCacheFiles.size, 0);
    assert.equal(previewCalls.length, 0);
  });

  it("coalesces concurrent manifest checks, handles timeouts cleanly, and prevents stale downloads from updating UI", async () => {
    let fetchCount = 0;
    const manifest = makeValidManifest({ versionCode: 5 });
    globalThis.fetch = async () => {
      fetchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response(JSON.stringify(manifest), { status: 200 });
    };

    const [first, second] = await Promise.all([
      apkUpdater.checkForApkUpdate(),
      apkUpdater.checkForApkUpdate({ respectDismissal: false }),
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(first.status, "update_available");
    assert.equal(second.status, "update_available");

    // Timeout test
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });

    const timedOut = await apkUpdater.checkForApkUpdate({ timeoutMs: 25 });
    assert.equal(timedOut.status, "error");
    assert.match(timedOut.errorMessage ?? "", /timed out/i);

    // Cancelled / stale download ignores late progress events and rejects duplicate starts
    setInstalledMock({ nativeBuildVersion: "4" });
    let capturedOnProgress = null;
    let rejectDownload = null;

    globalThis.__TEST_MOCKS__.fileSystem.createDownloadTask = (
      _url,
      destination,
      options
    ) => {
      capturedOnProgress = options.onProgress;
      return {
        downloadAsync: () =>
          new Promise((resolve, reject) => {
            rejectDownload = reject;
            options.signal?.addEventListener("abort", () => {
              const err = new Error("Cancelled");
              err.name = "AbortError";
              reject(err);
            });
          }),
      };
    };

    const lateProgress = [];
    const downloadPromise = apkUpdater.downloadAndInstallApkUpdate(manifest, {
      onProgress: (p) => lateProgress.push(p),
    });

    // Reject concurrent download while active
    await assert.rejects(
      () => apkUpdater.downloadAndInstallApkUpdate(manifest),
      (err) => err instanceof apkUpdater.ApkUpdaterError && err.code === "download_in_progress"
    );

    apkUpdater.cancelActiveApkDownload();
    // Simulate a late progress tick arriving from native code after cancellation
    capturedOnProgress?.({
      bytesWritten: TEST_APK_BYTES.length,
      totalBytes: TEST_APK_BYTES.length,
    });
    assert.equal(lateProgress.length, 0);

    await assert.rejects(
      () => downloadPromise,
      (err) => err instanceof apkUpdater.ApkUpdaterError && err.code === "download_cancelled"
    );
    assert.equal(previewCalls.length, 0);
    void rejectDownload;
  });

  it("deletes temporary APK when installer preview is unavailable or File.preview throws", async () => {
    setInstalledMock({ nativeBuildVersion: "4" });
    const manifest = makeValidManifest({ versionCode: 5 });

    globalThis.__TEST_MOCKS__.fileSystem.canPreview = async () => false;
    await assert.rejects(
      () => apkUpdater.downloadAndInstallApkUpdate(manifest),
      (err) =>
        err instanceof apkUpdater.ApkUpdaterError &&
        err.code === "install_unavailable"
    );
    assert.equal(mockCacheFiles.size, 0);
    assert.equal(previewCalls.length, 0);

    globalThis.__TEST_MOCKS__.fileSystem.canPreview = async () => true;
    globalThis.__TEST_MOCKS__.fileSystem.preview = async () => {
      throw new Error("ActivityNotFoundException");
    };
    await assert.rejects(
      () => apkUpdater.downloadAndInstallApkUpdate(manifest),
      (err) =>
        err instanceof apkUpdater.ApkUpdaterError &&
        err.code === "download_failed"
    );
    assert.equal(mockCacheFiles.size, 0);
  });

  it("keeps download lock held on cancellation until underlying task settles", async () => {
    setInstalledMock({ nativeBuildVersion: "4" });
    const manifest = makeValidManifest({ versionCode: 5 });

    let settleTask = null;
    let abortSignalSeen = false;

    globalThis.__TEST_MOCKS__.fileSystem.createDownloadTask = (
      _url,
      destination,
      options
    ) => ({
      downloadAsync: () =>
        new Promise((_resolve, reject) => {
          mockCacheFiles.set(destination.uri, Buffer.from(TEST_APK_BYTES));
          options.signal?.addEventListener("abort", () => {
            abortSignalSeen = true;
          });
          settleTask = () => {
            const err = new Error("Cancelled after flush");
            err.name = "AbortError";
            reject(err);
          };
        }),
    });

    const firstDownload = apkUpdater.downloadAndInstallApkUpdate(manifest);
    assert.equal(apkUpdater.isApkDownloadInProgress(), true);

    apkUpdater.cancelActiveApkDownload();
    assert.equal(abortSignalSeen, true);

    // Lock must remain held until the aborted downloadAsync() promise settles
    assert.equal(apkUpdater.isApkDownloadInProgress(), true);
    await assert.rejects(
      () => apkUpdater.downloadAndInstallApkUpdate(manifest),
      (err) =>
        err instanceof apkUpdater.ApkUpdaterError &&
        err.code === "download_in_progress"
    );

    // Now settle the underlying task; cache must be cleaned and lock released
    settleTask();
    await assert.rejects(
      () => firstDownload,
      (err) =>
        err instanceof apkUpdater.ApkUpdaterError &&
        err.code === "download_cancelled"
    );
    assert.equal(apkUpdater.isApkDownloadInProgress(), false);
    assert.equal(mockCacheFiles.size, 0);

    // Subsequent download succeeds once previous task has settled
    let retryCompleted = false;
    globalThis.__TEST_MOCKS__.fileSystem.createDownloadTask = (
      _url,
      destination
    ) => ({
      downloadAsync: async () => {
        retryCompleted = true;
        mockCacheFiles.set(destination.uri, Buffer.from(TEST_APK_BYTES));
        return destination;
      },
    });
    const retryOutcome = await apkUpdater.downloadAndInstallApkUpdate(manifest);
    assert.equal(retryCompleted, true);
    assert.equal(retryOutcome.mode, "in_app_installer");
    assert.equal(apkUpdater.isApkDownloadInProgress(), false);
  });

  it("parses application/octet-stream live-format manifests with credentials=omit and redirect=follow", async () => {
    setInstalledMock({ nativeBuildVersion: "3" });
    let capturedInit = null;
    const livePayload = {
      schemaVersion: 1,
      packageId: "org.rijalalfajr.kashmir",
      version: "1.0.1",
      versionCode: 4,
      fingerprint: "9e1f27cf8658a659fbd5d53372447ce89bd48516",
      apkUrl:
        "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/android-vc4/rijal-al-fajr-v1.0.1-vc4.apk",
      sha256:
        "961ae844f1ad94e756320b56ce80e91a2137572b9f35e4a77581afee8201feec",
      sizeBytes: 111916260,
      releaseNotes:
        "Add automated Android APK release and update pipeline (4fa9af3)",
      publishedAt: "2026-12-07T15:44:23.236Z",
    };

    globalThis.fetch = async (_url, init) => {
      capturedInit = init;
      return new Response(`\uFEFF${JSON.stringify(livePayload)}`, {
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": "attachment; filename=latest.json",
        },
      });
    };

    const result = await apkUpdater.checkForApkUpdate({
      respectDismissal: false,
    });
    assert.equal(capturedInit?.credentials, "omit");
    assert.equal(capturedInit?.redirect, "follow");
    assert.equal(result.status, "update_available");
    assert.equal(result.strategy, "browser_handoff");
    assert.equal(result.manifest?.versionCode, 4);
  });

  it("classifies expo/fetch FetchError cancellations and mid-body stream aborts as timeouts, retries transient errors, and redacts signed URLs", async () => {
    setInstalledMock({ nativeBuildVersion: "3" });

    // 1. expo/fetch wraps native request cancellation in FetchError (name === "Error", not "AbortError")
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("fetch failed: Fetch request has been canceled"));
        });
      });

    const expoTimeoutResult = await apkUpdater.checkForApkUpdate({
      timeoutMs: 25,
    });
    assert.equal(expoTimeoutResult.status, "error");
    assert.match(expoTimeoutResult.errorMessage ?? "", /timed out/i);

    // 2. Mid-body stream abort during response.text() must report timeout, not invalid JSON
    globalThis.fetch = async (_url, init) => ({
      ok: true,
      status: 200,
      text: () =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("fetch failed: Fetch request has been canceled"));
          });
        }),
    });

    const bodyTimeoutResult = await apkUpdater.checkForApkUpdate({
      timeoutMs: 25,
    });
    assert.equal(bodyTimeoutResult.status, "error");
    assert.match(bodyTimeoutResult.errorMessage ?? "", /timed out/i);

    // 3. Transient network error recovers cleanly on retry without failing
    let attemptCount = 0;
    const recoveredManifest = makeValidManifest({ versionCode: 4 });
    globalThis.fetch = async () => {
      attemptCount += 1;
      if (attemptCount === 1) {
        throw new Error("Connection reset by peer");
      }
      return new Response(JSON.stringify(recoveredManifest), { status: 200 });
    };
    const recovered = await apkUpdater.checkForApkUpdate({ timeoutMs: 200 });
    assert.equal(attemptCount, 2);
    assert.equal(recovered.status, "update_available");

    // 4. Persistent network errors include safe host context and redact signed query tokens/JWTs
    globalThis.fetch = async () => {
      const err = new Error(
        "Failed to connect to https://release-assets.githubusercontent.com/github-production-release-asset/1476/abc?sig=TOPSECRET&jwt=eyJhbGciOiJIUzI1NiJ9.payload.sig"
      );
      err.name = "IOException";
      throw err;
    };

    const networkErr = await apkUpdater.checkForApkUpdate({ timeoutMs: 50 });
    assert.equal(networkErr.status, "error");
    assert.match(
      networkErr.errorMessage ?? "",
      /Unable to reach GitHub Releases/
    );
    assert.match(
      networkErr.errorMessage ?? "",
      /release-assets\.githubusercontent\.com\/\[redacted\]/
    );
    assert.doesNotMatch(networkErr.errorMessage ?? "", /TOPSECRET/);
    assert.doesNotMatch(networkErr.errorMessage ?? "", /eyJhbGci/);
    assert.doesNotMatch(networkErr.errorMessage ?? "", /1476\/abc/);
  });
});
