import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicEnv } from "./env";
import { createTimedFetch } from "./fetch";

const browserTimedFetch = createTimedFetch(10000);

export function createSupabaseBrowserClient(timeoutMs = 10000) {
  const { url, anonKey } = getSupabasePublicEnv();
  return createBrowserClient(url, anonKey, {
    global: {
      fetch:
        timeoutMs === 10000 ? browserTimedFetch : createTimedFetch(timeoutMs),
    },
  });
}
