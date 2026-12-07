import React, { useEffect, useRef } from "react";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { Cormorant_600SemiBold } from "@expo-google-fonts/cormorant/600SemiBold";
import { Cormorant_700Bold } from "@expo-google-fonts/cormorant/700Bold";
import { Lato_400Regular } from "@expo-google-fonts/lato/400Regular";
import { Lato_700Bold } from "@expo-google-fonts/lato/700Bold";
import { SourceCodePro_500Medium } from "@expo-google-fonts/source-code-pro/500Medium";
import { SourceCodePro_600SemiBold } from "@expo-google-fonts/source-code-pro/600SemiBold";
import { Amiri_400Regular } from "@expo-google-fonts/amiri/400Regular";
import { Amiri_700Bold } from "@expo-google-fonts/amiri/700Bold";
import * as Linking from "expo-linking";
import { Stack, useRouter } from "expo-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiHttpError } from "@/lib/api-client";
import { supabase } from "@/lib/supabase";
import { useOtaUpdateBackgroundSync } from "@/lib/ota-updates";
import { ApkUpdateProvider } from "@/providers/ApkUpdateProvider";
import { AuthProvider } from "@/providers/AuthProvider";
import { PushNotificationProvider } from "@/providers/PushNotificationProvider";
import { ThemeProvider, useTheme } from "@/providers/ThemeProvider";
import { ToastProvider, useToast } from "@/providers/ToastProvider";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: (failureCount, error) => {
        if (failureCount >= 1) return false;
        if (
          error instanceof ApiHttpError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408 &&
          error.status !== 429
        ) {
          return false;
        }
        return true;
      },
      refetchOnReconnect: true,
    },
  },
});

function DeepLinkAndNavigationShell() {
  const { isDark, colors } = useTheme();
  const { showToast } = useToast();
  const router = useRouter();
  const url = Linking.useURL();
  const handledUrlRef = useRef<string | null>(null);

  useOtaUpdateBackgroundSync();

  useEffect(() => {
    if (!url || handledUrlRef.current === url) return;
    handledUrlRef.current = url;

    const handleAuthUrl = async () => {
      try {
        const parsed = Linking.parse(url);
        const queryCode =
          typeof parsed.queryParams?.code === "string"
            ? parsed.queryParams.code
            : null;
        const hashPart = url.includes("#") ? url.split("#")[1] : "";
        const hashParams = new URLSearchParams(hashPart);
        const accessToken = hashParams.get("access_token");
        const refreshToken = hashParams.get("refresh_token");
        const linkType =
          hashParams.get("type") ??
          (typeof parsed.queryParams?.type === "string"
            ? parsed.queryParams.type
            : null);

        if (queryCode) {
          const { error } = await supabase.auth.exchangeCodeForSession(queryCode);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          if (linkType === "recovery" || url.includes("update-password")) {
            router.push("/(auth)/update-password");
          } else {
            showToast("Account verified and signed in.", "success");
            router.replace("/(tabs)");
          }
          return;
        }

        if (accessToken && refreshToken) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) {
            showToast(error.message, "error");
            return;
          }
          if (linkType === "recovery" || url.includes("update-password")) {
            router.push("/(auth)/update-password");
          } else {
            showToast("Account session restored.", "success");
            router.replace("/(tabs)");
          }
        }
      } catch {
        // Ignore malformed non-auth deep links
      }
    };

    void handleAuthUrl();
  }, [url, router, showToast]);

  return (
    <>
      <StatusBar style={isDark ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: "slide_from_right",
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="(auth)/login" />
        <Stack.Screen name="(auth)/signup" />
        <Stack.Screen name="(auth)/forgot-password" />
        <Stack.Screen name="(auth)/update-password" />
        <Stack.Screen name="post/[id]" />
        <Stack.Screen name="masjids/index" />
        <Stack.Screen name="masjids/[slug]" />
        <Stack.Screen name="masjids/register" />
        <Stack.Screen name="join" />
        <Stack.Screen name="events/index" />
        <Stack.Screen name="events/[slug]" />
        <Stack.Screen name="gallery" />
        <Stack.Screen name="resources" />
        <Stack.Screen name="salah-tracker" />
        <Stack.Screen name="contact" />
        <Stack.Screen name="about" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="admin" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  useFonts({
    Cormorant_600SemiBold,
    Cormorant_700Bold,
    Lato_400Regular,
    Lato_700Bold,
    SourceCodePro_500Medium,
    SourceCodePro_600SemiBold,
    Amiri_400Regular,
    Amiri_700Bold,
  });

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <ToastProvider>
            <AuthProvider>
              <PushNotificationProvider>
                <ApkUpdateProvider>
                  <DeepLinkAndNavigationShell />
                </ApkUpdateProvider>
              </PushNotificationProvider>
            </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
