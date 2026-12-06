const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? "";
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
const rawApiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
const isDevRuntime = typeof __DEV__ !== "undefined" ? __DEV__ : true;
const apiBaseUrl = (
  rawApiBaseUrl || (isDevRuntime ? "http://10.0.2.2:3000" : "")
).replace(/\/+$/, "");

function isLocalOrInsecureApiUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    !lower.startsWith("https://") ||
    lower.includes("localhost") ||
    lower.includes("127.0.0.1") ||
    lower.includes("10.0.2.2") ||
    /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(lower)
  );
}

export function hasPublicEnv(): boolean {
  if (!supabaseUrl || !supabaseAnonKey || !apiBaseUrl) return false;
  if (!isDevRuntime && isLocalOrInsecureApiUrl(apiBaseUrl)) return false;
  return true;
}

export function getPublicEnv(): {
  supabaseUrl: string;
  supabaseAnonKey: string;
  apiBaseUrl: string;
} {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY configuration."
    );
  }
  if (!apiBaseUrl || (!isDevRuntime && isLocalOrInsecureApiUrl(apiBaseUrl))) {
    throw new Error(
      "Invalid production EXPO_PUBLIC_API_BASE_URL. Configure your HTTPS Vercel domain in EAS production environment variables."
    );
  }
  return {
    supabaseUrl,
    supabaseAnonKey,
    apiBaseUrl,
  };
}
