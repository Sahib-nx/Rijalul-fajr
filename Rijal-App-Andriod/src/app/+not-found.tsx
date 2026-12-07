import React from "react";
import { useRouter } from "expo-router";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { NotFoundState } from "@/components/ui/StateViews";

export default function NotFoundScreen() {
  const router = useRouter();

  return (
    <ScreenWrapper>
      <PageHeader
        showBack
        eyebrow="404"
        title="Screen Not Found"
        subtitle="The requested route does not exist in this app."
      />
      <NotFoundState
        title="We couldn't find that screen"
        message="The link you followed may be outdated or unavailable. Return home or go back to the previous screen."
        onBack={() => {
          if (router.canGoBack()) {
            router.back();
          } else {
            router.replace("/(tabs)");
          }
        }}
        onHome={() => router.replace("/(tabs)")}
      />
    </ScreenWrapper>
  );
}
