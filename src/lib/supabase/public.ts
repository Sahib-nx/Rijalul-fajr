import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { hasSupabasePublicEnv } from "./env";
import { createTimedFetch } from "./fetch";

const publicTimedFetch = createTimedFetch(8000);

/**
 * Cookie-less anonymous Supabase client safe for `unstable_cache` and
 * public static/metadata routes such as `sitemap.ts`.
 */
export function createSupabasePublicClient(): SupabaseClient | null {
  if (!hasSupabasePublicEnv()) return null;
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: publicTimedFetch },
      auth: { autoRefreshToken: false, persistSession: false },
    }
  );
}
