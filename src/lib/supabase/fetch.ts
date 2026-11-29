const DEFAULT_SUPABASE_TIMEOUT_MS = 8000;
const STORAGE_SUPABASE_TIMEOUT_MS = 25000;

function extractRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url ?? "";
}

/**
 * Wraps fetch with a bounded request timeout and clean abort-listener
 * cleanup so transient network or Supabase stalls fail fast instead of hanging
 * SSR renders or background client requests indefinitely.
 */
export function createTimedFetch(
  timeoutMs: number = DEFAULT_SUPABASE_TIMEOUT_MS
): typeof fetch {
  return async function timedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const requestUrl = extractRequestUrl(input);
    const effectiveTimeout = requestUrl.includes("/storage/v1/object")
      ? Math.max(timeoutMs, STORAGE_SUPABASE_TIMEOUT_MS)
      : timeoutMs;

    const controller = new AbortController();
    const externalSignal = init?.signal;

    if (externalSignal?.aborted) {
      controller.abort(externalSignal.reason);
    }

    const onExternalAbort = () => {
      controller.abort(externalSignal?.reason);
    };

    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

    const timerId = setTimeout(() => {
      controller.abort(
        new DOMException(
          `Supabase request timed out after ${effectiveTimeout}ms`,
          "TimeoutError"
        )
      );
    }, effectiveTimeout);

    try {
      return await fetch(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timerId);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  };
}
