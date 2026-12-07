import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ALLOWED_ENV_TEMPLATES = new Set([".env.example", ".env.sample"]);
const PRIVATE_OR_LINK_LOCAL_IP_RE =
  /^(192\.168\.|10\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/;

function isLoopbackOrLocalHostname(host) {
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1" ||
    host.startsWith("127.") ||
    host === "10.0.2.2" ||
    host.endsWith(".local")
  );
}

export function isDisallowedEnvFileName(fileName) {
  const lower = String(fileName ?? "").trim().toLowerCase();
  if (!lower) return false;
  if (ALLOWED_ENV_TEMPLATES.has(lower)) return false;
  return lower === ".env" || lower.startsWith(".env.");
}

export function findDisallowedLocalEnvFiles(projectDir = process.cwd()) {
  const entries = fs.readdirSync(projectDir, { withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    if (!isDisallowedEnvFileName(entry.name)) continue;
    if (entry.isDirectory()) continue;
    if (entry.isFile()) {
      found.push(entry.name);
      continue;
    }
    try {
      if (fs.statSync(path.join(projectDir, entry.name)).isFile()) {
        found.push(entry.name);
      }
    } catch {
      // Ignore unreadable/dangling entry
    }
  }
  return found.sort();
}

export function isLocalOrInsecureApiUrl(url) {
  const normalized = String(url ?? "").trim().toLowerCase();
  if (!normalized.startsWith("https://")) {
    return true;
  }
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    return (
      isLoopbackOrLocalHostname(host) ||
      PRIVATE_OR_LINK_LOCAL_IP_RE.test(host)
    );
  } catch {
    return true;
  }
}

/**
 * Validates that a production EXPO_PUBLIC_API_BASE_URL uses HTTPS and does not
 * point to localhost, loopback, or private LAN IP ranges.
 * Never includes the raw URL value in error messages to avoid leaking secrets/config.
 */
export function validateProductionApiUrl(rawUrl) {
  const candidate =
    typeof rawUrl === "string" ? rawUrl.trim().replace(/\/+$/, "") : "";
  if (!candidate) {
    throw new Error(
      "EXPO_PUBLIC_API_BASE_URL is missing in the production environment."
    );
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("EXPO_PUBLIC_API_BASE_URL is not a valid URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error(
      "EXPO_PUBLIC_API_BASE_URL rejected: production URL must use HTTPS."
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (isLoopbackOrLocalHostname(host)) {
    throw new Error(
      "EXPO_PUBLIC_API_BASE_URL rejected: localhost/loopback/mDNS hostnames are not permitted in production."
    );
  }

  if (PRIVATE_OR_LINK_LOCAL_IP_RE.test(host)) {
    throw new Error(
      "EXPO_PUBLIC_API_BASE_URL rejected: private LAN or link-local IP addresses are not permitted in production."
    );
  }

  if (isLocalOrInsecureApiUrl(candidate)) {
    throw new Error(
      "EXPO_PUBLIC_API_BASE_URL rejected by production URL safety policy."
    );
  }

  return true;
}

export function ensureNoLocalEnvFiles(projectDir = process.cwd()) {
  const found = findDisallowedLocalEnvFiles(projectDir);
  if (found.length > 0) {
    throw new Error(
      `Disallowed local env file(s) present in CI/production build directory: ${found.join(", ")}. Remove them so local API URLs cannot leak into production OTA bundles.`
    );
  }
  return true;
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--ensure-no-local-env")) {
    ensureNoLocalEnvFiles(process.cwd());
    console.log("Verified no local .env files are present.");
  }

  if (args.has("--check-env")) {
    validateProductionApiUrl(process.env.EXPO_PUBLIC_API_BASE_URL);
    console.log(
      "Verified production EXPO_PUBLIC_API_BASE_URL meets HTTPS/public-host policy."
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (err) {
    console.error(`::error::${err instanceof Error ? err.message : "Production API URL validation failed."}`);
    process.exit(1);
  }
}
