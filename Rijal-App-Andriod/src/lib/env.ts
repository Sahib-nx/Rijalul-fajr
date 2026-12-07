const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? "";
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
const rawApiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
const isDevRuntime = typeof __DEV__ !== "undefined" ? __DEV__ : true;

export function isLocalOrInsecureApiUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase();
  if (!normalized.startsWith("https://")) {
    return true;
  }
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "0.0.0.0" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host === "::1" ||
      host.startsWith("127.") ||
      host === "10.0.2.2" ||
      host.endsWith(".local") ||
      /^(192\.168\.|10\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    );
  } catch {
    return true;
  }
}

export function resolveApiBaseUrl(
  rawUrl: string | undefined,
  devRuntime: boolean
): string {
  const candidate = (
    rawUrl?.trim() || (devRuntime ? "http://10.0.2.2:3000" : "")
  ).replace(/\/+$/, "");

  if (!candidate) {
    throw new Error(
      "Server URL is not configured. Set EXPO_PUBLIC_API_BASE_URL to your HTTPS domain in EAS environment variables."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(
      "Server URL configuration (EXPO_PUBLIC_API_BASE_URL) is invalid."
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      "Server URL configuration (EXPO_PUBLIC_API_BASE_URL) must use HTTP or HTTPS."
    );
  }

  if (!devRuntime && isLocalOrInsecureApiUrl(candidate)) {
    throw new Error(
      "Invalid production EXPO_PUBLIC_API_BASE_URL. Configure your HTTPS Vercel domain in EAS production environment variables."
    );
  }

  return candidate;
}

export function getSupabaseEnv(): {
  supabaseUrl: string;
  supabaseAnonKey: string;
} {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY configuration."
    );
  }
  return { supabaseUrl, supabaseAnonKey };
}

export function getApiBaseUrl(): string {
  return resolveApiBaseUrl(rawApiBaseUrl, isDevRuntime);
}

export function hasPublicEnv(): boolean {
  try {
    getSupabaseEnv();
    getApiBaseUrl();
    return true;
  } catch {
    return false;
  }
}

export function getPublicEnv(): {
  supabaseUrl: string;
  supabaseAnonKey: string;
  apiBaseUrl: string;
} {
  return {
    ...getSupabaseEnv(),
    apiBaseUrl: getApiBaseUrl(),
  };
}
