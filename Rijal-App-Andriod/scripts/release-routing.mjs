import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildApkFilename,
  buildReleaseTag,
  DEFAULT_MANIFEST_URL,
  EXPECTED_PACKAGE_ID,
  validateManifest,
} from "./apk-release-manifest.mjs";

const require = createRequire(import.meta.url);

export function readAppConfigMetadata(projectDir = process.cwd()) {
  const resolvedDir = path.resolve(projectDir);
  const appJsonPath = path.join(resolvedDir, "app.json");
  const rawAppJson = fs.readFileSync(appJsonPath, "utf8").replace(/^\uFEFF/, "");
  const parsed = JSON.parse(rawAppJson);
  const expo = parsed?.expo;
  if (!expo || typeof expo !== "object") {
    throw new Error("Missing expo configuration object in app.json.");
  }

  const version = typeof expo.version === "string" ? expo.version.trim() : "";
  const versionCode = expo.android?.versionCode;
  const packageId = expo.android?.package;
  const runtimePolicy = expo.runtimeVersion?.policy;

  if (!version) {
    throw new Error("expo.version is missing in app.json.");
  }
  if (!Number.isSafeInteger(versionCode) || versionCode <= 0) {
    throw new Error(
      "expo.android.versionCode must be a positive integer in app.json."
    );
  }
  if (packageId !== EXPECTED_PACKAGE_ID) {
    throw new Error(
      `expo.android.package must be ${EXPECTED_PACKAGE_ID} (found ${packageId ?? "missing"}).`
    );
  }
  if (runtimePolicy !== "fingerprint") {
    throw new Error(
      `Expected expo.runtimeVersion.policy === "fingerprint" (found ${runtimePolicy ?? "missing"}).`
    );
  }

  return {
    version,
    versionCode,
    packageId,
    runtimePolicy,
  };
}

/**
 * Resolves the exact Android runtimeVersion fingerprint using expo-updates' own
 * resolution helper (`platforms: ["android"]`, ignoring native build folders).
 */
export async function resolveAndroidRuntimeFingerprint(
  projectDir = process.cwd()
) {
  const resolvedDir = path.resolve(projectDir);
  const resolverPath = require.resolve(
    "expo-updates/utils/build/resolveRuntimeVersionAsync.js",
    { paths: [resolvedDir] }
  );
  const { resolveRuntimeVersionAsync } = await import(
    pathToFileURL(resolverPath).href
  );
  const result = await resolveRuntimeVersionAsync(
    resolvedDir,
    "android",
    undefined,
    {}
  );
  if (
    !result ||
    typeof result.runtimeVersion !== "string" ||
    !result.runtimeVersion.trim()
  ) {
    throw new Error(
      "Failed to resolve Android runtimeVersion fingerprint from expo-updates."
    );
  }
  return {
    runtimeVersion: result.runtimeVersion.trim(),
    workflow: result.workflow ?? "managed",
    sourceCount: Array.isArray(result.fingerprintSources)
      ? result.fingerprintSources.length
      : 0,
  };
}

export async function fetchCurrentLatestManifest(
  manifestUrl = DEFAULT_MANIFEST_URL,
  fetchImpl = fetch
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchImpl(manifestUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache",
      },
      signal: controller.signal,
    });

    if (response.status === 404) {
      return { exists: false, manifest: null };
    }
    if (!response.ok) {
      throw new Error(
        `Failed to fetch live release manifest (${manifestUrl}): HTTP ${response.status}.`
      );
    }

    let raw;
    try {
      raw = await response.json();
    } catch {
      throw new Error(
        `Live release manifest at ${manifestUrl} returned invalid JSON.`
      );
    }

    return {
      exists: true,
      manifest: validateManifest(raw),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function decideReleaseStrategy({
  currentFingerprint,
  currentVersionCode,
  currentVersion,
  currentPackageId,
  latestManifest,
  requestedMode = "auto",
}) {
  if (currentPackageId !== EXPECTED_PACKAGE_ID) {
    throw new Error(
      `Unsupported Android package ID: ${currentPackageId ?? "missing"}.`
    );
  }
  if (!currentFingerprint || typeof currentFingerprint !== "string") {
    throw new Error("Current Android runtime fingerprint is required.");
  }
  if (!Number.isSafeInteger(currentVersionCode) || currentVersionCode <= 0) {
    throw new Error("Current versionCode must be a positive integer.");
  }
  if (
    requestedMode !== "auto" &&
    requestedMode !== "ota" &&
    requestedMode !== "apk"
  ) {
    throw new Error(`Invalid requested release mode: ${requestedMode}.`);
  }

  const cleanFingerprint = currentFingerprint.trim();
  const cleanVersion = String(currentVersion ?? "").trim();

  if (!latestManifest) {
    if (requestedMode === "ota") {
      throw new Error(
        "Cannot publish OTA-only release when android-latest/latest.json does not exist yet. Run an APK build first."
      );
    }
    return {
      strategy: "apk",
      reason:
        requestedMode === "apk"
          ? "manual_apk_bootstrap"
          : "bootstrap_missing_manifest",
      fingerprintChanged: true,
      versionCodeBumped: true,
      versionCodeBumpRequired: false,
      currentFingerprint: cleanFingerprint,
      latestFingerprint: null,
      currentVersionCode,
      latestVersionCode: null,
      currentVersion: cleanVersion,
      releaseTag: buildReleaseTag(currentVersionCode),
      apkFilename: buildApkFilename(cleanVersion, currentVersionCode),
    };
  }

  if (currentVersionCode < latestManifest.versionCode) {
    throw new Error(
      `app.json versionCode (${currentVersionCode}) is behind live latest.json versionCode (${latestManifest.versionCode}).`
    );
  }

  const fingerprintChanged = cleanFingerprint !== latestManifest.fingerprint;
  const versionCodeBumped = currentVersionCode > latestManifest.versionCode;
  const needsApk = fingerprintChanged || versionCodeBumped;

  if (requestedMode === "ota") {
    if (fingerprintChanged) {
      throw new Error(
        `Native Android runtime fingerprint changed (${latestManifest.fingerprint} -> ${cleanFingerprint}). OTA-only release is not allowed; publish a signed APK instead.`
      );
    }
    if (versionCodeBumped) {
      throw new Error(
        `android.versionCode was bumped (${latestManifest.versionCode} -> ${currentVersionCode}). Publish a signed APK instead of OTA-only.`
      );
    }
    return {
      strategy: "ota",
      reason: "manual_ota_verified",
      fingerprintChanged: false,
      versionCodeBumped: false,
      versionCodeBumpRequired: false,
      currentFingerprint: cleanFingerprint,
      latestFingerprint: latestManifest.fingerprint,
      currentVersionCode,
      latestVersionCode: latestManifest.versionCode,
      currentVersion: cleanVersion,
      releaseTag: null,
      apkFilename: null,
    };
  }

  if (requestedMode === "apk" || needsApk) {
    const versionCodeBumpRequired =
      currentVersionCode <= latestManifest.versionCode;
    return {
      strategy: "apk",
      reason:
        requestedMode === "apk"
          ? "manual_apk"
          : fingerprintChanged
          ? "native_fingerprint_changed"
          : "version_code_bumped",
      fingerprintChanged,
      versionCodeBumped,
      versionCodeBumpRequired,
      currentFingerprint: cleanFingerprint,
      latestFingerprint: latestManifest.fingerprint,
      currentVersionCode,
      latestVersionCode: latestManifest.versionCode,
      currentVersion: cleanVersion,
      releaseTag: buildReleaseTag(currentVersionCode),
      apkFilename: buildApkFilename(cleanVersion, currentVersionCode),
    };
  }

  return {
    strategy: "ota",
    reason: "native_compatible",
    fingerprintChanged: false,
    versionCodeBumped: false,
    versionCodeBumpRequired: false,
    currentFingerprint: cleanFingerprint,
    latestFingerprint: latestManifest.fingerprint,
    currentVersionCode,
    latestVersionCode: latestManifest.versionCode,
    currentVersion: cleanVersion,
    releaseTag: null,
    apkFilename: null,
  };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      opts[key] = next;
      i += 1;
    } else {
      opts[key] = true;
    }
  }
  return opts;
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const projectDir = process.cwd();
  const appMeta = readAppConfigMetadata(projectDir);
  const { runtimeVersion } = await resolveAndroidRuntimeFingerprint(projectDir);

  let latestManifest = null;
  if (typeof opts["manifest-file"] === "string") {
    const rawManifest = fs
      .readFileSync(opts["manifest-file"], "utf8")
      .replace(/^\uFEFF/, "");
    latestManifest = validateManifest(JSON.parse(rawManifest));
  } else {
    const manifestUrl =
      typeof opts["manifest-url"] === "string"
        ? opts["manifest-url"]
        : DEFAULT_MANIFEST_URL;
    const live = await fetchCurrentLatestManifest(manifestUrl);
    latestManifest = live.manifest;
  }

  const requestedMode =
    typeof opts["requested-mode"] === "string" ? opts["requested-mode"] : "auto";

  const decision = decideReleaseStrategy({
    currentFingerprint: runtimeVersion,
    currentVersionCode: appMeta.versionCode,
    currentVersion: appMeta.version,
    currentPackageId: appMeta.packageId,
    latestManifest,
    requestedMode,
  });

  if (decision.strategy === "apk" && decision.versionCodeBumpRequired) {
    throw new Error(
      `Release requires a new APK (${decision.reason}), but expo.android.versionCode (${decision.currentVersionCode}) is not greater than the live manifest versionCode (${decision.latestVersionCode}). Bump expo.version and expo.android.versionCode in Rijal-App-Andriod/app.json.`
    );
  }

  if (typeof opts["github-output"] === "string" && opts["github-output"]) {
    const lines = [
      `strategy=${decision.strategy}`,
      `reason=${decision.reason}`,
      `fingerprint=${decision.currentFingerprint}`,
      `latest_fingerprint=${decision.latestFingerprint ?? ""}`,
      `version=${decision.currentVersion}`,
      `version_code=${decision.currentVersionCode}`,
      `release_tag=${decision.releaseTag ?? ""}`,
      `apk_filename=${decision.apkFilename ?? ""}`,
    ];
    fs.appendFileSync(opts["github-output"], `${lines.join("\n")}\n`, "utf8");
  }

  process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli().catch((err) => {
    console.error(
      `::error::${err instanceof Error ? err.message : "Release routing check failed."}`
    );
    process.exit(1);
  });
}
