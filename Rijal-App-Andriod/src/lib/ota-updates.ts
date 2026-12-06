import { useEffect, useRef } from "react";
import { AppState, type AppStateStatus } from "react-native";
import * as Updates from "expo-updates";

const FOREGROUND_CHECK_COOLDOWN_MS = 15 * 60 * 1000;

let inFlightSync: Promise<void> | null = null;

/**
 * Safely checks for and caches compatible EAS OTA updates in the background
 * without blocking app startup or forcing jarring mid-session reloads.
 * Uses an in-flight promise guard so overlapping foreground transitions
 * never trigger duplicate checks or downloads. Downloaded updates activate cleanly
 * on the next cold start; emergency fallback launches remain untouched.
 */
export async function syncOtaUpdateInBackground(): Promise<void> {
  if (typeof __DEV__ !== "undefined" && __DEV__) return;
  if (!Updates.isEnabled) return;

  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = (async () => {
    try {
      if (Updates.isEmergencyLaunch) {
        console.warn(
          "Expo Updates launched via emergency fallback:",
          Updates.emergencyLaunchReason ?? "unknown reason"
        );
      }

      const checkResult = await Updates.checkForUpdateAsync();
      if (checkResult.isAvailable) {
        await Updates.fetchUpdateAsync();
      }
    } catch {
      // Offline or transient EAS CDN failure must never disrupt app startup.
    } finally {
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}

export function useOtaUpdateBackgroundSync(): void {
  const lastCheckAtRef = useRef<number>(0);

  useEffect(() => {
    if (typeof __DEV__ !== "undefined" && __DEV__) return;
    if (!Updates.isEnabled) return;

    // Cold launch is already handled natively by `checkAutomatically: "ON_LOAD"`.
    // Seed the cooldown from startup so we avoid a duplicate check 4s after boot,
    // and only check again when resuming from background after 15+ minutes.
    if (lastCheckAtRef.current === 0) {
      lastCheckAtRef.current = Date.now();
    }

    const subscription = AppState.addEventListener(
      "change",
      (nextState: AppStateStatus) => {
        if (nextState !== "active") return;
        const now = Date.now();
        if (now - lastCheckAtRef.current < FOREGROUND_CHECK_COOLDOWN_MS) {
          return;
        }
        lastCheckAtRef.current = now;
        void syncOtaUpdateInBackground();
      }
    );

    return () => {
      subscription.remove();
    };
  }, []);
}
