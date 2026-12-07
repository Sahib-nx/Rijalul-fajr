import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const EXPECTED_PACKAGE_ID = "org.rijalalfajr.kashmir";
export const EXPECTED_RELEASE_URL_PREFIX =
  "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/";
export const DEFAULT_MANIFEST_URL =
  "https://github.com/Sahib-nx/Rijalul-fajr/releases/download/android-latest/latest.json";
export const MAX_REASONABLE_APK_BYTES = 512 * 1024 * 1024;
export const LATEST_RELEASE_TAG = "android-latest";

export function validateGithubApkUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    throw new Error("Manifest apkUrl must be a string.");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith(EXPECTED_RELEASE_URL_PREFIX)) {
    throw new Error(
      "Manifest apkUrl must use HTTPS from GitHub Releases for Sahib-nx/Rijalul-fajr."
    );
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Manifest apkUrl is not a valid URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Manifest apkUrl must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Manifest apkUrl must not embed credentials.");
  }
  if (parsed.hostname.toLowerCase() !== "github.com") {
    throw new Error("Manifest apkUrl must point to github.com.");
  }

  const expectedPathPrefix = "/Sahib-nx/Rijalul-fajr/releases/download/";
  if (!parsed.pathname.startsWith(expectedPathPrefix)) {
    throw new Error(
      "Manifest apkUrl path does not match Sahib-nx/Rijalul-fajr releases."
    );
  }

  const remainder = parsed.pathname.slice(expectedPathPrefix.length);
  const segments = remainder.split("/").filter(Boolean);
  if (
    segments.length < 2 ||
    segments.some((segment) => segment === "." || segment === "..")
  ) {
    throw new Error("Manifest apkUrl must reference a release tag and APK asset.");
  }

  return parsed.toString();
}

export function validateManifest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Manifest must be a JSON object.");
  }

  if (raw.schemaVersion !== 1) {
    throw new Error("Manifest schemaVersion must equal 1.");
  }
  if (raw.packageId !== EXPECTED_PACKAGE_ID) {
    throw new Error(`Manifest packageId must equal ${EXPECTED_PACKAGE_ID}.`);
  }
  if (
    typeof raw.version !== "string" ||
    raw.version.trim().length === 0 ||
    raw.version.trim().length > 64
  ) {
    throw new Error("Manifest version must be a non-empty string.");
  }
  if (
    typeof raw.versionCode !== "number" ||
    !Number.isSafeInteger(raw.versionCode) ||
    raw.versionCode <= 0
  ) {
    throw new Error("Manifest versionCode must be a positive integer.");
  }
  if (
    typeof raw.fingerprint !== "string" ||
    raw.fingerprint.trim().length === 0 ||
    raw.fingerprint.trim().length > 128
  ) {
    throw new Error("Manifest fingerprint must be a non-empty string.");
  }

  const apkUrl = validateGithubApkUrl(raw.apkUrl);

  if (
    typeof raw.sha256 !== "string" ||
    !/^[0-9a-fA-F]{64}$/.test(raw.sha256.trim())
  ) {
    throw new Error("Manifest sha256 must be a 64-character hexadecimal string.");
  }
  if (
    typeof raw.sizeBytes !== "number" ||
    !Number.isSafeInteger(raw.sizeBytes) ||
    raw.sizeBytes <= 0 ||
    raw.sizeBytes > MAX_REASONABLE_APK_BYTES
  ) {
    throw new Error("Manifest sizeBytes must be a positive reasonable integer.");
  }
  if (typeof raw.releaseNotes !== "string") {
    throw new Error("Manifest releaseNotes must be a string.");
  }
  if (
    typeof raw.publishedAt !== "string" ||
    raw.publishedAt.trim().length === 0 ||
    Number.isNaN(Date.parse(raw.publishedAt))
  ) {
    throw new Error("Manifest publishedAt must be a valid timestamp.");
  }

  return {
    schemaVersion: 1,
    packageId: EXPECTED_PACKAGE_ID,
    version: raw.version.trim(),
    versionCode: raw.versionCode,
    fingerprint: raw.fingerprint.trim(),
    apkUrl,
    sha256: raw.sha256.trim().toLowerCase(),
    sizeBytes: raw.sizeBytes,
    releaseNotes: raw.releaseNotes.trim(),
    publishedAt: raw.publishedAt.trim(),
  };
}

export function buildReleaseTag(versionCode) {
  if (!Number.isSafeInteger(versionCode) || versionCode <= 0) {
    throw new Error("versionCode must be a positive integer.");
  }
  return `android-vc${versionCode}`;
}

export function buildApkFilename(version, versionCode) {
  const safeVersion = String(version ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "-");
  if (!safeVersion) {
    throw new Error("version is required to build APK filename.");
  }
  if (!Number.isSafeInteger(versionCode) || versionCode <= 0) {
    throw new Error("versionCode must be a positive integer.");
  }
  return `rijal-al-fajr-v${safeVersion}-vc${versionCode}.apk`;
}

function extractBalancedJsonSlices(rawText) {
  const results = [];
  for (let i = 0; i < rawText.length; i += 1) {
    const startCh = rawText[i];
    if (startCh !== "{" && startCh !== "[") continue;

    const stack = [startCh === "{" ? "}" : "]"];
    let inString = false;
    let escaped = false;
    let matchedEnd = -1;

    for (let j = i + 1; j < rawText.length; j += 1) {
      const ch = rawText[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        stack.push("}");
      } else if (ch === "[") {
        stack.push("]");
      } else if (ch === "}" || ch === "]") {
        if (stack.length === 0 || stack[stack.length - 1] !== ch) {
          break;
        }
        stack.pop();
        if (stack.length === 0) {
          matchedEnd = j;
          break;
        }
      }
    }

    if (matchedEnd !== -1) {
      const slice = rawText.slice(i, matchedEnd + 1);
      try {
        results.push(JSON.parse(slice));
        i = matchedEnd;
      } catch {
        // Ignore non-JSON bracketed fragments like [1/2] or ANSI sequences
      }
    }
  }
  return results;
}

function selectEasBuildRecord(parsed) {
  if (Array.isArray(parsed)) {
    return parsed.find(
      (item) => item && typeof item === "object" && !Array.isArray(item)
    );
  }
  if (parsed && typeof parsed === "object") {
    return parsed;
  }
  return null;
}

export function extractEasBuildArtifact(rawJsonOutput) {
  const trimmed = String(rawJsonOutput ?? "").trim();
  if (!trimmed) {
    throw new Error("EAS build produced empty JSON output.");
  }

  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const candidates = extractBalancedJsonSlices(trimmed);
    const buildCandidates = candidates.filter((candidate) => {
      const rec = selectEasBuildRecord(candidate);
      return (
        rec !== null &&
        (typeof rec.status === "string" ||
          (rec.artifacts !== null && typeof rec.artifacts === "object"))
      );
    });
    if (buildCandidates.length === 0) {
      throw new Error("Unable to parse EAS build JSON record from CLI output.");
    }
    parsed = buildCandidates[buildCandidates.length - 1];
  }

  const record = selectEasBuildRecord(parsed);
  if (!record) {
    throw new Error("EAS build JSON did not contain a build record.");
  }

  const status = String(record.status ?? "").trim().toLowerCase();
  if (status !== "finished") {
    throw new Error(
      `EAS build did not finish cleanly (status: ${record.status ?? "unknown"}).`
    );
  }

  const rawBuildUrl = record.artifacts?.buildUrl;
  if (typeof rawBuildUrl !== "string" || !rawBuildUrl.trim()) {
    throw new Error("EAS build record is missing artifacts.buildUrl.");
  }

  let parsedBuildUrl;
  try {
    parsedBuildUrl = new URL(rawBuildUrl.trim());
  } catch {
    throw new Error("EAS build record contains a malformed artifacts.buildUrl.");
  }
  if (
    parsedBuildUrl.protocol !== "https:" ||
    parsedBuildUrl.username ||
    parsedBuildUrl.password
  ) {
    throw new Error("EAS build artifacts.buildUrl must be a clean HTTPS URL.");
  }

  return {
    buildId: typeof record.id === "string" ? record.id : null,
    status,
    buildUrl: parsedBuildUrl.toString(),
    appVersion:
      typeof record.appVersion === "string" ? record.appVersion.trim() : null,
    appBuildVersion:
      typeof record.appBuildVersion === "string"
        ? record.appBuildVersion.trim()
        : null,
  };
}

export function parseSha256Sidecar(rawText, expectedFilename) {
  const line = String(rawText ?? "")
    .replace(/^\uFEFF/, "")
    .trim();
  const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
  if (!match) {
    throw new Error("Checksum sidecar file is missing or malformed.");
  }
  const sha256 = match[1].toLowerCase();
  const fileName = match[2].trim();
  if (expectedFilename && fileName !== expectedFilename) {
    throw new Error(
      `Checksum sidecar filename mismatch (${fileName} !== ${expectedFilename}).`
    );
  }
  return sha256;
}

export function verifyExistingReleaseMetadata(
  releaseMeta,
  { expectedCommitSha, expectedApkFilename }
) {
  if (!releaseMeta || typeof releaseMeta !== "object") {
    throw new Error("Existing GitHub Release metadata is invalid.");
  }

  const targetCommitish = String(releaseMeta.targetCommitish ?? "").trim();
  if (!expectedCommitSha || targetCommitish !== expectedCommitSha.trim()) {
    throw new Error(
      `Existing GitHub Release targetCommitish (${targetCommitish || "unknown"}) does not match current commit (${expectedCommitSha}). Refusing to overwrite or reuse mismatched release.`
    );
  }

  const assets = Array.isArray(releaseMeta.assets) ? releaseMeta.assets : [];
  const assetNames = new Set(
    assets
      .map((a) => (a && typeof a.name === "string" ? a.name.trim() : ""))
      .filter(Boolean)
  );

  if (!assetNames.has(expectedApkFilename)) {
    throw new Error(
      `Existing GitHub Release is missing expected APK asset ${expectedApkFilename}.`
    );
  }

  const sidecarName = `${expectedApkFilename}.sha256`;
  if (!assetNames.has(sidecarName)) {
    throw new Error(
      `Existing GitHub Release is missing expected checksum asset ${sidecarName}.`
    );
  }

  return true;
}

export function verifyPublishedManifestMatches(publishedRaw, expectedRaw) {
  const published = validateManifest(publishedRaw);
  const expected = validateManifest(expectedRaw);

  const mismatched = [];
  if (published.schemaVersion !== expected.schemaVersion) {
    mismatched.push("schemaVersion");
  }
  if (published.packageId !== expected.packageId) {
    mismatched.push("packageId");
  }
  if (published.versionCode !== expected.versionCode) {
    mismatched.push(
      `versionCode (${published.versionCode} !== ${expected.versionCode})`
    );
  }
  if (published.version !== expected.version) {
    mismatched.push(`version (${published.version} !== ${expected.version})`);
  }
  if (published.fingerprint !== expected.fingerprint) {
    mismatched.push("fingerprint");
  }
  if (published.apkUrl !== expected.apkUrl) {
    mismatched.push(`apkUrl (${published.apkUrl} !== ${expected.apkUrl})`);
  }
  if (published.sha256 !== expected.sha256) {
    mismatched.push("sha256");
  }
  if (published.sizeBytes !== expected.sizeBytes) {
    mismatched.push(
      `sizeBytes (${published.sizeBytes} !== ${expected.sizeBytes})`
    );
  }

  if (mismatched.length > 0) {
    throw new Error(
      `Published android-latest/latest.json does not match released APK (${mismatched.join(", ")}).`
    );
  }

  return published;
}

export async function verifyApkBinaryFile(apkPath) {
  let stats;
  try {
    stats = fs.statSync(apkPath);
  } catch {
    throw new Error(`Downloaded APK file not found at ${apkPath}.`);
  }

  if (!stats.isFile()) {
    throw new Error(`Expected an APK file at ${apkPath}.`);
  }
  if (stats.size <= 4 || stats.size > MAX_REASONABLE_APK_BYTES) {
    throw new Error(
      `Downloaded APK file size (${stats.size} bytes) is invalid.`
    );
  }

  const fd = fs.openSync(apkPath, "r");
  const header = new Uint8Array(4);
  try {
    fs.readSync(fd, header, 0, 4, 0);
  } finally {
    fs.closeSync(fd);
  }

  // Android APK files are ZIP archives starting with PK\x03\x04
  if (
    header[0] !== 0x50 ||
    header[1] !== 0x4b ||
    header[2] !== 0x03 ||
    header[3] !== 0x04
  ) {
    throw new Error(
      "Downloaded artifact does not have a valid APK/ZIP binary header."
    );
  }

  const sha256 = await new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(apkPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex").toLowerCase()));
  });

  return {
    sha256,
    sizeBytes: stats.size,
  };
}

export function buildLatestManifest({
  version,
  versionCode,
  fingerprint,
  releaseTag,
  apkFilename,
  sha256,
  sizeBytes,
  releaseNotes,
  publishedAt = new Date().toISOString(),
}) {
  const cleanTag = String(releaseTag ?? "").trim();
  const cleanFile = String(apkFilename ?? "").trim();
  if (!cleanTag || !cleanFile) {
    throw new Error("releaseTag and apkFilename are required.");
  }

  const apkUrl = `${EXPECTED_RELEASE_URL_PREFIX}${encodeURIComponent(
    cleanTag
  )}/${encodeURIComponent(cleanFile)}`;

  return validateManifest({
    schemaVersion: 1,
    packageId: EXPECTED_PACKAGE_ID,
    version,
    versionCode,
    fingerprint,
    apkUrl,
    sha256,
    sizeBytes,
    releaseNotes: releaseNotes ?? "",
    publishedAt,
  });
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

  if (typeof opts["extract-eas-url"] === "string") {
    const raw = fs
      .readFileSync(opts["extract-eas-url"], "utf8")
      .replace(/^\uFEFF/, "");
    const extracted = extractEasBuildArtifact(raw);
    process.stdout.write(`${extracted.buildUrl}\n`);
    return;
  }

  if (opts["build-manifest"]) {
    const apkPath = String(opts.apk ?? "");
    const version = String(opts.version ?? "");
    const versionCode = Number.parseInt(String(opts["version-code"] ?? ""), 10);
    const fingerprint = String(opts.fingerprint ?? "");
    const releaseTag = String(opts["release-tag"] ?? buildReleaseTag(versionCode));
    const apkFilename = String(
      opts["apk-filename"] ?? buildApkFilename(version, versionCode)
    );
    const releaseNotes =
      typeof opts["release-notes-file"] === "string"
        ? fs.readFileSync(opts["release-notes-file"], "utf8")
        : String(opts["release-notes"] ?? "");

    const { sha256, sizeBytes } = await verifyApkBinaryFile(apkPath);
    const manifest = buildLatestManifest({
      version,
      versionCode,
      fingerprint,
      releaseTag,
      apkFilename,
      sha256,
      sizeBytes,
      releaseNotes,
    });

    const jsonText = `${JSON.stringify(manifest, null, 2)}\n`;
    if (typeof opts.out === "string") {
      fs.writeFileSync(opts.out, jsonText, "utf8");
    } else {
      process.stdout.write(jsonText);
    }
    return;
  }

  if (opts["verify-recovery"]) {
    const releaseJson = JSON.parse(
      fs
        .readFileSync(String(opts["release-json"] ?? ""), "utf8")
        .replace(/^\uFEFF/, "")
    );
    const expectedCommitSha = String(opts["expected-commit"] ?? "");
    const apkPath = String(opts.apk ?? "");
    const shaPath = String(opts["sha-file"] ?? "");
    const expectedApkFilename = path.basename(apkPath);

    verifyExistingReleaseMetadata(releaseJson, {
      expectedCommitSha,
      expectedApkFilename,
    });

    const expectedSha = parseSha256Sidecar(
      fs.readFileSync(shaPath, "utf8"),
      expectedApkFilename
    );
    const verified = await verifyApkBinaryFile(apkPath);
    if (verified.sha256 !== expectedSha) {
      throw new Error(
        `Existing release APK checksum (${verified.sha256}) does not match sidecar (${expectedSha}).`
      );
    }
    process.stdout.write(
      `Verified reusable existing release APK (${verified.sizeBytes} bytes, sha256=${verified.sha256})\n`
    );
    return;
  }

  if (opts["verify-published"]) {
    const published = JSON.parse(
      fs
        .readFileSync(String(opts.published ?? ""), "utf8")
        .replace(/^\uFEFF/, "")
    );
    const expected = JSON.parse(
      fs
        .readFileSync(String(opts.expected ?? ""), "utf8")
        .replace(/^\uFEFF/, "")
    );
    const verified = verifyPublishedManifestMatches(published, expected);
    process.stdout.write(
      `Verified published android-latest/latest.json matches release v${verified.version} (versionCode ${verified.versionCode})\n`
    );
    return;
  }

  throw new Error(
    "Usage: apk-release-manifest.mjs --extract-eas-url <file> | --build-manifest ... | --verify-recovery ... | --verify-published ..."
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli().catch((err) => {
    console.error(
      `::error::${err instanceof Error ? err.message : "Manifest script failed."}`
    );
    process.exit(1);
  });
}
