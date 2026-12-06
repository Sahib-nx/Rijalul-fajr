import React from "react";
import { Stack } from "expo-router";
import { useTheme } from "@/providers/ThemeProvider";

export default function AdminLayout() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="posts" />
      <Stack.Screen name="masjids" />
      <Stack.Screen name="events" />
      <Stack.Screen name="resources" />
      <Stack.Screen name="messages" />
      <Stack.Screen name="reports" />
      <Stack.Screen name="moderation" />
      <Stack.Screen name="members" />
    </Stack>
  );
}
