import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as Notifications from "expo-notifications";
import { Linking } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/useSupabaseQueries";
import { resolveAppRoute } from "@/lib/notification-routing";
import {
  acquireDeviceExpoPushToken,
  configureForegroundNotificationHandler,
  ensureAndroidNotificationChannels,
  registerPushTokenOnBackend,
  unregisterPushTokenFromBackend,
  type PushRegistrationStatus,
} from "@/lib/push-notifications";
import { markNotificationReadDirect } from "@/lib/supabase-data";
import { registerBeforeSignOutHook, useAuth } from "@/providers/AuthProvider";

interface PushNotificationContextValue {
  status: PushRegistrationStatus;
  expoPushToken: string | null;
  isSyncing: boolean;
  lastError: string | null;
  syncPushRegistration: (opts?: { forcePrompt?: boolean }) => Promise<void>;
  openSystemSettings: () => Promise<void>;
}

const PushNotificationContext =
  createContext<PushNotificationContextValue | null>(null);

export function PushNotificationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, session, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const router = useRouter();

  const [status, setStatus] = useState<PushRegistrationStatus>("unknown");
  const [expoPushToken, setExpoPushToken] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const lastRegisteredPairRef = useRef<string | null>(null);
  const currentTokenRef = useRef<string | null>(null);
  const handledResponsesRef = useRef<Set<string>>(new Set());

  const userId = user?.id ?? null;
  const accessToken = session?.access_token ?? null;

  useEffect(() => {
    configureForegroundNotificationHandler();
    void ensureAndroidNotificationChannels();
  }, []);

  const handleNotificationTap = useCallback(
    async (response: Notifications.NotificationResponse | null) => {
      if (!response) return;

      const responseId = response.notification.request.identifier;
      if (handledResponsesRef.current.has(responseId)) {
        return;
      }
      handledResponsesRef.current.add(responseId);

      const rawData = (response.notification.request.content.data ??
        {}) as Record<string, unknown>;
      const notificationId =
        typeof rawData.notificationId === "string"
          ? rawData.notificationId
          : null;
      const linkUrl =
        typeof rawData.linkUrl === "string" ? rawData.linkUrl : null;
      const recipientId =
        typeof rawData.recipientId === "string" ? rawData.recipientId : null;

      // Protect against stale tray alerts belonging to a previously signed-in
      // account on the same device.
      if (recipientId && (!userId || recipientId !== userId)) {
        router.push("/(tabs)/notifications" as never);
        return;
      }

      if (userId && notificationId) {
        void markNotificationReadDirect(userId, notificationId)
          .then(() => {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.notifications(userId),
            });
            void queryClient.invalidateQueries({
              queryKey: queryKeys.unreadCount(userId),
            });
          })
          .catch(() => undefined);
      }

      const targetRoute = resolveAppRoute(linkUrl) ?? "/(tabs)/notifications";
      router.push(targetRoute as never);
    },
    [queryClient, router, userId]
  );

  // Foreground notification arrival + background/killed tap listeners
  useEffect(() => {
    const receivedSub = Notifications.addNotificationReceivedListener(() => {
      if (userId) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.notifications(userId),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.unreadCount(userId),
        });
      }
    });

    const responseSub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        void handleNotificationTap(response);
      }
    );

    if (!authLoading) {
      void Notifications.getLastNotificationResponseAsync()
        .then((initialResponse) => {
          if (initialResponse) {
            void handleNotificationTap(initialResponse);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      receivedSub.remove();
      responseSub.remove();
    };
  }, [authLoading, handleNotificationTap, queryClient, userId]);

  const syncPushRegistration = useCallback(
    async (opts?: { forcePrompt?: boolean }) => {
      if (!userId || !accessToken) {
        return;
      }

      setIsSyncing(true);
      setLastError(null);

      try {
        const acquired = await acquireDeviceExpoPushToken({
          forcePrompt: opts?.forcePrompt,
        });
        setStatus(acquired.status);
        setExpoPushToken(acquired.token);
        currentTokenRef.current = acquired.token;

        if (acquired.error) {
          setLastError(acquired.error);
        }

        if (!acquired.token) {
          return;
        }

        const pairKey = `${userId}:${acquired.token}`;
        if (!opts?.forcePrompt && lastRegisteredPairRef.current === pairKey) {
          return;
        }

        await registerPushTokenOnBackend({
          expoPushToken: acquired.token,
          accessToken,
        });
        lastRegisteredPairRef.current = pairKey;
      } catch (err) {
        setLastError(
          err instanceof Error
            ? err.message
            : "Unable to register device for push alerts."
        );
      } finally {
        setIsSyncing(false);
      }
    },
    [accessToken, userId]
  );

  // Automatic registration on login / session restore + token rotation listener
  useEffect(() => {
    if (authLoading || !userId || !accessToken) {
      if (!userId) {
        lastRegisteredPairRef.current = null;
      }
      return;
    }

    const timer = setTimeout(() => {
      void syncPushRegistration();
    }, 0);

    const tokenRotateSub = Notifications.addPushTokenListener(() => {
      lastRegisteredPairRef.current = null;
      void syncPushRegistration();
    });

    return () => {
      clearTimeout(timer);
      tokenRotateSub.remove();
    };
  }, [accessToken, authLoading, syncPushRegistration, userId]);

  // Deactivate current token before Supabase clears auth session on signOut
  useEffect(() => {
    const unregister = registerBeforeSignOutHook(async () => {
      const tokenToDeactivate = currentTokenRef.current;
      lastRegisteredPairRef.current = null;
      await Promise.allSettled([
        unregisterPushTokenFromBackend({
          expoPushToken: tokenToDeactivate,
          accessToken,
        }),
        Notifications.dismissAllNotificationsAsync(),
      ]);
    });

    return unregister;
  }, [accessToken]);

  const openSystemSettings = useCallback(async () => {
    await Linking.openSettings();
  }, []);

  const value = useMemo<PushNotificationContextValue>(
    () => ({
      status,
      expoPushToken,
      isSyncing,
      lastError,
      syncPushRegistration,
      openSystemSettings,
    }),
    [
      status,
      expoPushToken,
      isSyncing,
      lastError,
      syncPushRegistration,
      openSystemSettings,
    ]
  );

  return (
    <PushNotificationContext.Provider value={value}>
      {children}
    </PushNotificationContext.Provider>
  );
}

export function usePushNotifications() {
  const ctx = useContext(PushNotificationContext);
  if (!ctx) {
    throw new Error(
      "usePushNotifications must be used inside PushNotificationProvider"
    );
  }
  return ctx;
}
