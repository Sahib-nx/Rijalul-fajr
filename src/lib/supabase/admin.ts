import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createTimedFetch } from "./fetch";

const adminTimedFetch = createTimedFetch(8000);
let cachedAdminClient: SupabaseClient | null = null;

export function createSupabaseAdminClient(): SupabaseClient {
  if (cachedAdminClient) {
    return cachedAdminClient;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "Server configuration incomplete: NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing."
    );
  }

  cachedAdminClient = createClient(url, serviceKey, {
    global: {
      fetch: adminTimedFetch,
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return cachedAdminClient;
}
