import * as Application from "expo-application";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { Linking, Platform } from "react-native";

export const APK_LATEST_MANIFEST_URL =
  "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/android-latest/latest.json";

export const EXPECTED_ANDROID_PACKAGE_ID = "org.rijalalfajr.kashmir";

export const EXPECTED_GITHUB_RELEASE_URL_PREFIX =
  "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/";

export const APK_MIME_TYPE = "application/vnd.android.package-archive";
export const APK_CACHE_FILENAME = "rijal-al-fajr-update.apk";

export const MANIFEST_REQUEST_TIMEOUT_MS = 8_000;
export const MAX_REASONABLE_APK_BYTES = 512 * 1024 * 1024;

const DISMISSED_VERSION_CODE_KEY = "rijal_dismissed_apk_version_code_v1";

export interface ApkReleaseManifest {
  schemaVersion: 1;
  packageId: string;
  version: string;
  versionCode: number;
  fingerprint: string;
  apkUrl: string;
  sha256: string;
  sizeBytes: number;
  releaseNotes: string;
  publishedAt: string;
}

export interface InstalledApkInfo {
  supported: boolean;
  reason?: "non_android" | "package_mismatch" | "missing_build_version";
  packageId: string | null;
  versionName: string;
  versionCode: number | null;
}

export type ApkInstallStrategy = "browser_handoff" | "in_app_download";

export interface ApkUpdateCheckResult {
  status:
    | "unsupported"
    | "up_to_date"
    | "update_available"
    | "dismissed"
    | "error";
  installed: InstalledApkInfo;
  manifest?: ApkReleaseManifest;
  strategy?: ApkInstallStrategy;
  errorMessage?: string;
}

export interface ApkDownloadProgress {
  bytesWritten: number;
  totalBytes: number;
  fraction: number | null;
}

export interface ApkInstallResult {
  mode: "browser_handoff" | "in_app_installer";
}

export class ApkUpdaterError extends Error {
  readonly code:
    | "manifest_invalid"
    | "manifest_fetch"
    | "unsupported"
    | "not_newer"
    | "download_in_progress"
    | "download_cancelled"
    | "download_failed"
    | "size_mismatch"
    | "checksum_mismatch"
    | "install_unavailable";

  constructor(code: ApkUpdaterError["code"], message: string) {
    super(message);
    this.name = "ApkUpdaterError";
    this.code = code;
  }
}

export function validateGithubApkUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") {
    throw new ApkUpdaterError("manifest_invalid", "Manifest apkUrl must be a string.");
  }

  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith(EXPECTED_GITHUB_RELEASE_URL_PREFIX)) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest apkUrl must use HTTPS from GitHub Releases."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApkUpdaterError("manifest_invalid", "Manifest apkUrl is malformed.");
  }

  if (parsed.protocol !== "https:") {
    throw new ApkUpdaterError("manifest_invalid", "Manifest apkUrl must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new ApkUpdaterError("manifest_invalid", "Manifest apkUrl must not embed credentials.");
  }
  if (parsed.hostname.toLowerCase() !== "github.com") {
    throw new ApkUpdaterError("manifest_invalid", "Manifest apkUrl must point to github.com.");
  }

  const expectedPathPrefix = "/Sahib-nx/Rijalul-fajr/releases/download/";
  if (!parsed.pathname.startsWith(expectedPathPrefix)) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest apkUrl path does not match the official repository releases."
    );
  }

  const remainder = parsed.pathname.slice(expectedPathPrefix.length);
  const segments = remainder.split("/").filter(Boolean);
  if (
    segments.length < 2 ||
    segments.some((segment) => segment === "." || segment === "..")
  ) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest apkUrl must reference a release tag and APK asset."
    );
  }

  return parsed.toString();
}

export function parseAndValidateApkManifest(raw: unknown): ApkReleaseManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApkUpdaterError("manifest_invalid", "Update manifest must be a JSON object.");
  }

  const record = raw as Record<string, unknown>;

  if (record.schemaVersion !== 1) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Unsupported update manifest schemaVersion."
    );
  }

  if (record.packageId !== EXPECTED_ANDROID_PACKAGE_ID) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Update manifest packageId does not match this application."
    );
  }

  if (
    typeof record.version !== "string" ||
    record.version.trim().length === 0 ||
    record.version.trim().length > 64
  ) {
    throw new ApkUpdaterError("manifest_invalid", "Manifest version is missing or invalid.");
  }

  const versionCode = record.versionCode;
  if (
    typeof versionCode !== "number" ||
    !Number.isSafeInteger(versionCode) ||
    versionCode <= 0
  ) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest versionCode must be a positive integer."
    );
  }

  if (
    typeof record.fingerprint !== "string" ||
    record.fingerprint.trim().length === 0 ||
    record.fingerprint.trim().length > 128
  ) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest fingerprint is missing or invalid."
    );
  }

  const apkUrl = validateGithubApkUrl(record.apkUrl);

  if (
    typeof record.sha256 !== "string" ||
    !/^[0-9a-fA-F]{64}$/.test(record.sha256.trim())
  ) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest sha256 must be a 64-character hexadecimal string."
    );
  }

  const sizeBytes = record.sizeBytes;
  if (
    typeof sizeBytes !== "number" ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > MAX_REASONABLE_APK_BYTES
  ) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest sizeBytes must be a positive reasonable integer."
    );
  }

  if (typeof record.releaseNotes !== "string") {
    throw new ApkUpdaterError("manifest_invalid", "Manifest releaseNotes must be a string.");
  }

  if (
    typeof record.publishedAt !== "string" ||
    record.publishedAt.trim().length === 0 ||
    Number.isNaN(Date.parse(record.publishedAt))
  ) {
    throw new ApkUpdaterError(
      "manifest_invalid",
      "Manifest publishedAt must be a valid timestamp."
    );
  }

  return {
    schemaVersion: 1,
    packageId: EXPECTED_ANDROID_PACKAGE_ID,
    version: record.version.trim(),
    versionCode,
    fingerprint: record.fingerprint.trim(),
    apkUrl,
    sha256: record.sha256.trim().toLowerCase(),
    sizeBytes,
    releaseNotes: record.releaseNotes.trim(),
    publishedAt: record.publishedAt.trim(),
  };
}

export function parseNativeBuildVersion(rawBuildVersion: string | null | undefined): number | null {
  if (typeof rawBuildVersion !== "string") return null;
  const trimmed = rawBuildVersion.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

export function getInstalledApkInfo(): InstalledApkInfo {
  const packageId = Application.applicationId ?? null;
  const versionName =
    typeof Application.nativeApplicationVersion === "string" &&
    Application.nativeApplicationVersion.trim().length > 0
      ? Application.nativeApplicationVersion.trim()
      : "Unknown";

  if (Platform.OS !== "android") {
    return {
      supported: false,
      reason: "non_android",
      packageId,
      versionName,
      versionCode: null,
    };
  }

  if (packageId && packageId !== EXPECTED_ANDROID_PACKAGE_ID) {
    return {
      supported: false,
      reason: "package_mismatch",
      packageId,
      versionName,
      versionCode: null,
    };
  }

  const versionCode = parseNativeBuildVersion(Application.nativeBuildVersion);
  if (versionCode === null) {
    return {
      supported: false,
      reason: "missing_build_version",
      packageId,
      versionName,
      versionCode: null,
    };
  }

  return {
    supported: true,
    packageId: packageId ?? EXPECTED_ANDROID_PACKAGE_ID,
    versionName,
    versionCode,
  };
}

export function getApkInstallStrategy(installedVersionCode: number): ApkInstallStrategy {
  return installedVersionCode <= 3 ? "browser_handoff" : "in_app_download";
}

export function isUpdateStrictlyNewer(
  manifestVersionCode: number,
  installedVersionCode: number
): boolean {
  return (
    Number.isSafeInteger(manifestVersionCode) &&
    Number.isSafeInteger(installedVersionCode) &&
    installedVersionCode > 0 &&
    manifestVersionCode > installedVersionCode
  );
}

export async function getDismissedApkVersionCode(): Promise<number | null> {
  try {
    const raw = await SecureStore.getItemAsync(DISMISSED_VERSION_CODE_KEY);
    return parseNativeBuildVersion(raw);
  } catch {
    return null;
  }
}

export async function dismissApkUpdateVersionCode(versionCode: number): Promise<void> {
  if (!Number.isSafeInteger(versionCode) || versionCode <= 0) return;
  try {
    await SecureStore.setItemAsync(DISMISSED_VERSION_CODE_KEY, String(versionCode));
  } catch {
    // Non-critical preference storage failure
  }
}

export async function clearDismissedApkVersionCode(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(DISMISSED_VERSION_CODE_KEY);
  } catch {
    // Non-critical preference storage failure
  }
}

let inFlightManifestFetch: Promise<ApkReleaseManifest> | null = null;

export async function fetchLatestApkManifest(options?: {
  timeoutMs?: number;
}): Promise<ApkReleaseManifest> {
  if (inFlightManifestFetch) {
    return inFlightManifestFetch;
  }

  const timeoutMs = options?.timeoutMs ?? MANIFEST_REQUEST_TIMEOUT_MS;

  inFlightManifestFetch = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(APK_LATEST_MANIFEST_URL, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "Cache-Control": "no-cache",
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new ApkUpdaterError(
            "manifest_fetch",
            "No published APK release was found yet."
          );
        }
        throw new ApkUpdaterError(
          "manifest_fetch",
          `Update server responded with HTTP ${response.status}.`
        );
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new ApkUpdaterError(
          "manifest_invalid",
          "Update server returned invalid JSON."
        );
      }

      return parseAndValidateApkManifest(payload);
    } catch (error) {
      if (error instanceof ApkUpdaterError) {
        throw error;
      }
      if (
        error &&
        typeof error === "object" &&
        "name" in error &&
        (error as { name?: unknown }).name === "AbortError"
      ) {
        throw new ApkUpdaterError(
          "manifest_fetch",
          "Update check timed out. Please check your internet connection."
        );
      }
      throw new ApkUpdaterError(
        "manifest_fetch",
        "Unable to reach GitHub Releases to check for updates."
      );
    } finally {
      clearTimeout(timer);
      inFlightManifestFetch = null;
    }
  })();

  return inFlightManifestFetch;
}

export async function checkForApkUpdate(options?: {
  respectDismissal?: boolean;
  timeoutMs?: number;
}): Promise<ApkUpdateCheckResult> {
  const respectDismissal = options?.respectDismissal ?? true;
  const installed = getInstalledApkInfo();

  if (!installed.supported || installed.versionCode === null) {
    return {
      status: "unsupported",
      installed,
      errorMessage:
        installed.reason === "non_android"
          ? "APK updates are only available on Android."
          : "App update checks require an installed Android APK build.",
    };
  }

  let manifest: ApkReleaseManifest;
  try {
    manifest = await fetchLatestApkManifest({ timeoutMs: options?.timeoutMs });
  } catch (error) {
    return {
      status: "error",
      installed,
      errorMessage:
        error instanceof Error
          ? error.message
          : "Unable to check for app updates.",
    };
  }

  if (!isUpdateStrictlyNewer(manifest.versionCode, installed.versionCode)) {
    return {
      status: "up_to_date",
      installed,
      manifest,
    };
  }

  const strategy = getApkInstallStrategy(installed.versionCode);

  if (respectDismissal) {
    const dismissedCode = await getDismissedApkVersionCode();
    if (dismissedCode !== null && manifest.versionCode <= dismissedCode) {
      return {
        status: "dismissed",
        installed,
        manifest,
        strategy,
      };
    }
  }

  return {
    status: "update_available",
    installed,
    manifest,
    strategy,
  };
}

let activeDownloadToken = 0;
let activeDownloadAbortController: AbortController | null = null;
let isDownloadRunning = false;

export function isApkDownloadInProgress(): boolean {
  return isDownloadRunning;
}

export function cancelActiveApkDownload(): void {
  activeDownloadToken += 1;
  if (activeDownloadAbortController) {
    activeDownloadAbortController.abort();
    activeDownloadAbortController = null;
  }
}

function safeDeleteFile(file: File): void {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore cleanup errors on cache files
  }
}

export async function downloadAndInstallApkUpdate(
  rawManifest: ApkReleaseManifest,
  options?: {
    onProgress?: (progress: ApkDownloadProgress) => void;
    signal?: AbortSignal;
  }
): Promise<ApkInstallResult> {
  const manifest = parseAndValidateApkManifest(rawManifest);
  const installed = getInstalledApkInfo();

  if (!installed.supported || installed.versionCode === null) {
    throw new ApkUpdaterError(
      "unsupported",
      "APK installation is only supported on installed Android APK builds."
    );
  }

  if (!isUpdateStrictlyNewer(manifest.versionCode, installed.versionCode)) {
    throw new ApkUpdaterError(
      "not_newer",
      "The available APK is not newer than the installed version."
    );
  }

  const strategy = getApkInstallStrategy(installed.versionCode);

  // VersionCode <= 3 binaries do not contain REQUEST_INSTALL_PACKAGES;
  // hand off to Android browser so Android downloads & installs the transitional APK.
  // URL is already strictly allowlisted via parseAndValidateApkManifest().
  if (strategy === "browser_handoff") {
    try {
      await Linking.openURL(manifest.apkUrl);
      return { mode: "browser_handoff" };
    } catch {
      throw new ApkUpdaterError(
        "install_unavailable",
        "Unable to open the download link in your browser."
      );
    }
  }

  if (isDownloadRunning) {
    throw new ApkUpdaterError(
      "download_in_progress",
      "An update download is already in progress."
    );
  }

  if (options?.signal?.aborted) {
    throw new ApkUpdaterError("download_cancelled", "Update download cancelled.");
  }

  isDownloadRunning = true;
  const myToken = ++activeDownloadToken;
  const controller = new AbortController();
  activeDownloadAbortController = controller;

  const onCallerAbort = () => {
    controller.abort();
  };
  options?.signal?.addEventListener("abort", onCallerAbort, { once: true });

  const targetFile = new File(Paths.cache, APK_CACHE_FILENAME);
  safeDeleteFile(targetFile);

  const isStale = () => myToken !== activeDownloadToken || controller.signal.aborted;

  try {
    const task = File.createDownloadTask(manifest.apkUrl, targetFile, {
      onProgress: ({ bytesWritten, totalBytes }) => {
        if (isStale() || !options?.onProgress) return;
        const expectedTotal =
          typeof totalBytes === "number" && totalBytes > 0
            ? totalBytes
            : manifest.sizeBytes;
        const fraction =
          expectedTotal > 0
            ? Math.min(1, Math.max(0, bytesWritten / expectedTotal))
            : null;
        options.onProgress({
          bytesWritten,
          totalBytes: expectedTotal,
          fraction,
        });
      },
      signal: controller.signal,
    });

    const downloaded = await task.downloadAsync();

    if (isStale() || !downloaded) {
      safeDeleteFile(targetFile);
      throw new ApkUpdaterError("download_cancelled", "Update download was cancelled.");
    }

    if (!downloaded.exists) {
      throw new ApkUpdaterError(
        "download_failed",
        "Downloaded APK file could not be located in cache."
      );
    }

    const actualSize = downloaded.size;
    if (
      typeof actualSize !== "number" ||
      !Number.isFinite(actualSize) ||
      actualSize <= 0 ||
      actualSize !== manifest.sizeBytes
    ) {
      safeDeleteFile(downloaded);
      throw new ApkUpdaterError(
        "size_mismatch",
        "Downloaded APK size did not match the release manifest."
      );
    }

    const actualSha256 = (await downloaded.digest("SHA-256")).trim().toLowerCase();
    if (actualSha256 !== manifest.sha256) {
      safeDeleteFile(downloaded);
      throw new ApkUpdaterError(
        "checksum_mismatch",
        "Downloaded APK failed SHA-256 integrity verification."
      );
    }

    if (isStale()) {
      safeDeleteFile(downloaded);
      throw new ApkUpdaterError("download_cancelled", "Update download was cancelled.");
    }

    const canPreview = await File.canPreview(downloaded, {
      mimeType: APK_MIME_TYPE,
    });
    if (!canPreview) {
      safeDeleteFile(downloaded);
      throw new ApkUpdaterError(
        "install_unavailable",
        "Android package installer could not be launched from this device. Ensure 'Install unknown apps' is permitted or download from GitHub Releases."
      );
    }

    await File.preview(downloaded, {
      title: `Rijāl al-Fajr v${manifest.version}`,
      mimeType: APK_MIME_TYPE,
    });

    return { mode: "in_app_installer" };
  } catch (error) {
    safeDeleteFile(targetFile);
    if (error instanceof ApkUpdaterError) {
      throw error;
    }
    if (
      isStale() ||
      (error &&
        typeof error === "object" &&
        "name" in error &&
        (error as { name?: unknown }).name === "AbortError")
    ) {
      throw new ApkUpdaterError("download_cancelled", "Update download was cancelled.");
    }
    const detail =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Failed to download or launch the APK update.";
    throw new ApkUpdaterError("download_failed", detail);
  } finally {
    options?.signal?.removeEventListener("abort", onCallerAbort);
    if (activeDownloadAbortController === controller) {
      activeDownloadAbortController = null;
    }
    isDownloadRunning = false;
  }
}
