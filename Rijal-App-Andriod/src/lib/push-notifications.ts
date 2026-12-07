import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { getApiBaseUrl } from "@/lib/env";
import { supabase } from "@/lib/supabase";

const FALLBACK_EAS_PROJECT_ID = "76d947c5-6f7d-4f36-b4c3-fc72b602aae1";
const PROMPT_ASKED_STORE_KEY = "rijal.push_permission_prompted.v1";

let handlerConfigured = false;
let channelsConfigured = false;

export type PushRegistrationStatus =
  | "unknown"
  | "granted"
  | "denied"
  | "expo_go"
  | "simulator"
  | "error";

export function isRunningInExpoGo(): boolean {
  return (
    Constants.executionEnvironment === "storeClient" ||
    Constants.appOwnership === "expo"
  );
}

export function getEasProjectId(): string {
  const fromExpoConfig = Constants.expoConfig?.extra?.eas?.projectId;
  const fromEasConfig = Constants.easConfig?.projectId;
  return (
    (typeof fromExpoConfig === "string" && fromExpoConfig) ||
    (typeof fromEasConfig === "string" && fromEasConfig) ||
    FALLBACK_EAS_PROJECT_ID
  );
}

export function configureForegroundNotificationHandler(): void {
  if (handlerConfigured) return;
  handlerConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export async function ensureAndroidNotificationChannels(): Promise<void> {
  if (Platform.OS !== "android" || channelsConfigured) return;
  channelsConfigured = true;

  await Promise.all([
    Notifications.setNotificationChannelAsync("default", {
      name: "General Updates",
      importance: AndroidImportance.DEFAULT,
      vibrationPattern: [0, 200, 150, 200],
      lightColor: "#183D32",
      sound: "default",
    }),
    Notifications.setNotificationChannelAsync("community", {
      name: "Community Activity",
      description: "Likes, appreciation reactions, and post comments",
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 220, 120, 220],
      lightColor: "#183D32",
      sound: "default",
    }),
    Notifications.setNotificationChannelAsync("events", {
      name: "Gatherings & Event Reminders",
      description: "New events, schedule changes, cancellations, and reminders",
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: "#D97706",
      sound: "default",
    }),
    Notifications.setNotificationChannelAsync("announcements", {
      name: "Masjid Announcements & Notices",
      description: "Official Masjid updates and coordinator messages",
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: "#183D32",
      sound: "default",
    }),
    Notifications.setNotificationChannelAsync("moderation", {
      name: "Submission & Moderation Updates",
      description: "Post approval, rejection, and account review updates",
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: "#183D32",
      sound: "default",
    }),
  ]).catch((err) => {
    channelsConfigured = false;
    console.warn("Unable to configure Android notification channels:", err);
  });
}

async function hasPromptedBefore(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(PROMPT_ASKED_STORE_KEY)) === "1";
  } catch {
    return false;
  }
}

async function markPromptedBefore(): Promise<void> {
  try {
    await SecureStore.setItemAsync(PROMPT_ASKED_STORE_KEY, "1");
  } catch {
    // Non-critical storage error
  }
}

export async function acquireDeviceExpoPushToken(options?: {
  forcePrompt?: boolean;
}): Promise<{
  token: string | null;
  status: PushRegistrationStatus;
  error?: string;
}> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    return { token: null, status: "simulator" };
  }

  await ensureAndroidNotificationChannels();

  if (isRunningInExpoGo()) {
    return {
      token: null,
      status: "expo_go",
      error: "Remote Android push requires an EAS development build or APK.",
    };
  }

  if (!Device.isDevice) {
    return {
      token: null,
      status: "simulator",
      error: "Push notifications require a physical Android device.",
    };
  }

  const existing = await Notifications.getPermissionsAsync();
  let finalStatus = existing.status;

  if (finalStatus !== "granted") {
    const prompted = await hasPromptedBefore();
    const shouldRequest =
      Boolean(options?.forcePrompt) ||
      (!prompted && existing.canAskAgain !== false);

    if (shouldRequest) {
      await markPromptedBefore();
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
  }

  if (finalStatus !== "granted") {
    return { token: null, status: "denied" };
  }

  try {
    const projectId = getEasProjectId();
    const tokenResponse = await Notifications.getExpoPushTokenAsync({
      projectId,
    });
    return { token: tokenResponse.data, status: "granted" };
  } catch (err) {
    return {
      token: null,
      status: "error",
      error:
        err instanceof Error ? err.message : "Failed to obtain Expo push token.",
    };
  }
}

async function getCurrentAccessToken(explicit?: string | null): Promise<string | null> {
  if (explicit) return explicit;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function registerPushTokenOnBackend(params: {
  expoPushToken: string;
  accessToken?: string | null;
}): Promise<void> {
  const token = await getCurrentAccessToken(params.accessToken);
  if (!token) return;

  const apiBaseUrl = getApiBaseUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(`${apiBaseUrl}/api/mobile/push-tokens`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        expoPushToken: params.expoPushToken,
        platform: Platform.OS === "ios" ? "ios" : "android",
        appVersion: Constants.expoConfig?.version ?? "1.0.0",
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(
        payload?.error ?? `Push registration failed (${res.status})`
      );
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function unregisterPushTokenFromBackend(params?: {
  expoPushToken?: string | null;
  accessToken?: string | null;
}): Promise<void> {
  const token = await getCurrentAccessToken(params?.accessToken);
  if (!token) return;

  let apiBaseUrl: string;
  try {
    apiBaseUrl = getApiBaseUrl();
  } catch {
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);

  try {
    await fetch(`${apiBaseUrl}/api/mobile/push-tokens`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(
        params?.expoPushToken ? { expoPushToken: params.expoPushToken } : {}
      ),
      signal: controller.signal,
    });
  } catch {
    // Non-blocking during sign-out
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gently nudges the backend to drain the durable outbox right after a
 * direct-to-Supabase client write (such as reacting to a post). Never throws.
 */
export async function nudgeBackendPushFlush(): Promise<void> {
  try {
    const token = await getCurrentAccessToken();
    if (!token) return;

    const apiBaseUrl = getApiBaseUrl();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    try {
      await fetch(`${apiBaseUrl}/api/mobile/notifications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "flush_push" }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Outbox still persists in Supabase and will deliver via webhook/cron
  }
}
