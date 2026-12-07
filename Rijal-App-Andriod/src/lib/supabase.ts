import { createClient, type SupportedStorage } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";
import { getSupabaseEnv } from "@/lib/env";

const CHUNK_SIZE = 1800; // Safe margin under Android Keystore/SecureStore 2048-byte limit
const CHUNK_COUNT_SUFFIX = "__chunks";

async function setItemChunked(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      // ignore
    }
    return;
  }

  // Clean up any previous chunks before writing
  await removeItemChunked(key);

  if (value.length <= CHUNK_SIZE) {
    await SecureStore.setItemAsync(key, value);
    return;
  }

  const chunkCount = Math.ceil(value.length / CHUNK_SIZE);
  await Promise.all([
    ...Array.from({ length: chunkCount }, (_, i) =>
      SecureStore.setItemAsync(
        `${key}__${i}`,
        value.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
      )
    ),
    SecureStore.setItemAsync(`${key}${CHUNK_COUNT_SUFFIX}`, String(chunkCount)),
  ]);
}

async function getItemChunked(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  const countRaw = await SecureStore.getItemAsync(`${key}${CHUNK_COUNT_SUFFIX}`);
  if (!countRaw) {
    return SecureStore.getItemAsync(key);
  }

  const chunkCount = Number(countRaw);
  if (!Number.isInteger(chunkCount) || chunkCount <= 0) {
    return null;
  }

  const parts = await Promise.all(
    Array.from({ length: chunkCount }, (_, i) =>
      SecureStore.getItemAsync(`${key}__${i}`)
    )
  );
  if (parts.some((p) => p === null)) return null;
  return parts.join("");
}

async function removeItemChunked(key: string): Promise<void> {
  if (Platform.OS === "web") {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      // ignore
    }
    return;
  }

  const countRaw = await SecureStore.getItemAsync(`${key}${CHUNK_COUNT_SUFFIX}`);
  const ops: Array<Promise<void>> = [
    SecureStore.deleteItemAsync(key).catch(() => undefined),
  ];
  if (countRaw) {
    const chunkCount = Number(countRaw);
    if (Number.isInteger(chunkCount) && chunkCount > 0) {
      for (let i = 0; i < chunkCount; i++) {
        ops.push(SecureStore.deleteItemAsync(`${key}__${i}`).catch(() => undefined));
      }
    }
    ops.push(
      SecureStore.deleteItemAsync(`${key}${CHUNK_COUNT_SUFFIX}`).catch(
        () => undefined
      )
    );
  }
  await Promise.all(ops);
}

const secureStoreAdapter: SupportedStorage = {
  getItem: getItemChunked,
  setItem: setItemChunked,
  removeItem: removeItemChunked,
};

const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();

const SUPABASE_FETCH_TIMEOUT_MS = 12_000;
const SUPABASE_STORAGE_UPLOAD_TIMEOUT_MS = 90_000;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const urlStr = typeof input === "string" ? input : input.toString();
  const isStorageTransfer = urlStr.includes("/storage/v1/object/");
  const timeoutMs = isStorageTransfer
    ? SUPABASE_STORAGE_UPLOAD_TIMEOUT_MS
    : SUPABASE_FETCH_TIMEOUT_MS;

  const controller = new AbortController();
  const parentSignal = init?.signal;
  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
  } else if (parentSignal) {
    parentSignal.addEventListener(
      "abort",
      () => controller.abort(parentSignal.reason),
      { once: true }
    );
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: fetchWithTimeout,
  },
  auth: {
    storage: secureStoreAdapter,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

let appStateListenerRegistered = false;
export function registerSupabaseAppStateRefresh(): () => void {
  if (appStateListenerRegistered) return () => undefined;
  appStateListenerRegistered = true;

  const sub = AppState.addEventListener("change", (state) => {
    if (state === "active") {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });

  return () => {
    appStateListenerRegistered = false;
    sub.remove();
  };
}
