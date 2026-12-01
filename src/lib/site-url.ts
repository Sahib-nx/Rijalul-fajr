export interface RequestOriginHeaders {
  host?: string | null;
  xForwardedHost?: string | null;
  xForwardedProto?: string | null;
  origin?: string | null;
}

const SAFE_HOST_PATTERN =
  /^(?:\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)(?::\d{1,5})?$/i;

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "0.0.0.0" ||
    normalized === "::1"
  );
}

export function isProductionEnvironment(
  env: Partial<Record<string, string | undefined>> = process.env
): boolean {
  return (
    env.VERCEL === "1" ||
    env.VERCEL_ENV === "production" ||
    env.VERCEL_ENV === "preview" ||
    env.NODE_ENV === "production"
  );
}

function parseHttpUrlOrigin(raw?: string | null): URL | null {
  const trimmed = raw?.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseHostToHttpsUrl(
  rawHost?: string | null,
  protoHint?: string | null
): URL | null {
  const first = rawHost?.split(",")[0]?.trim();
  if (!first || /[\r\n\0]/.test(first) || !SAFE_HOST_PATTERN.test(first)) {
    return null;
  }
  const cleanProto = protoHint?.split(",")[0]?.trim().toLowerCase();
  const scheme = cleanProto === "http" ? "http" : "https";
  return parseHttpUrlOrigin(`${scheme}://${first}`);
}

export function extractRequestOriginHeaders(
  hdrs?: Headers | RequestOriginHeaders | null
): RequestOriginHeaders | null {
  if (!hdrs) return null;
  if (typeof (hdrs as Headers).get === "function") {
    const h = hdrs as Headers;
    return {
      xForwardedHost: h.get("x-forwarded-host"),
      xForwardedProto: h.get("x-forwarded-proto"),
      origin: h.get("origin"),
      host: h.get("host"),
    };
  }
  return hdrs as RequestOriginHeaders;
}

/**
 * Resolves the canonical site origin for server-generated notification & email links.
 *
 * Rules:
 * - Never returns localhost/loopback URLs in production/Vercel runtimes, even if
 *   NEXT_PUBLIC_SITE_URL was mistakenly left as http://localhost:3000.
 * - Prefers explicit non-localhost SITE_URL / NEXT_PUBLIC_SITE_URL first, then
 *   Vercel's VERCEL_PROJECT_PRODUCTION_URL / VERCEL_URL, then validated forwarded
 *   request host headers.
 * - Permits localhost only in local development.
 */
export function resolveSiteOrigin(options?: {
  env?: Partial<Record<string, string | undefined>>;
  requestHeaders?: Headers | RequestOriginHeaders | null;
}): string | null {
  const env = options?.env ?? process.env;
  const isProd = isProductionEnvironment(env);
  const reqHeaders = extractRequestOriginHeaders(options?.requestHeaders);

  const envUrlCandidates = [env.SITE_URL, env.NEXT_PUBLIC_SITE_URL];
  let devEnvFallback: string | null = null;

  for (const candidate of envUrlCandidates) {
    const parsed = parseHttpUrlOrigin(candidate);
    if (!parsed) continue;
    if (!isLoopbackHostname(parsed.hostname)) {
      return parsed.origin;
    }
    if (!isProd && !devEnvFallback) {
      devEnvFallback = parsed.origin;
    }
  }

  // Vercel automatically sets production/preview hostnames without scheme
  const vercelHostCandidates = [
    env.VERCEL_PROJECT_PRODUCTION_URL,
    env.VERCEL_URL,
  ];
  for (const host of vercelHostCandidates) {
    const parsed = parseHostToHttpsUrl(host, "https");
    if (parsed && !isLoopbackHostname(parsed.hostname)) {
      return parsed.origin;
    }
  }

  if (reqHeaders) {
    const forwardedParsed = parseHostToHttpsUrl(
      reqHeaders.xForwardedHost,
      reqHeaders.xForwardedProto ?? "https"
    );
    if (forwardedParsed) {
      if (!isLoopbackHostname(forwardedParsed.hostname)) {
        return forwardedParsed.origin;
      }
      if (!isProd) {
        return forwardedParsed.origin;
      }
    }

    const originParsed = parseHttpUrlOrigin(reqHeaders.origin);
    if (originParsed) {
      if (!isLoopbackHostname(originParsed.hostname)) {
        return originParsed.origin;
      }
      if (!isProd) {
        return originParsed.origin;
      }
    }

    const hostParsed = parseHostToHttpsUrl(
      reqHeaders.host,
      reqHeaders.xForwardedProto ?? (isProd ? "https" : "http")
    );
    if (hostParsed) {
      if (!isLoopbackHostname(hostParsed.hostname)) {
        return hostParsed.origin;
      }
      if (!isProd) {
        return hostParsed.origin;
      }
    }
  }

  if (!isProd) {
    return devEnvFallback ?? "http://localhost:3000";
  }

  return null;
}
