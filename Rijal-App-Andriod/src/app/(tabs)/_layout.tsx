import React from "react";
import { StyleSheet, View } from "react-native";
import { Tabs } from "expo-router";
import { FloatingTabBar } from "@/components/ui/FloatingTabBar";
import { TabBlurTargetProvider } from "@/components/ui/GlassChrome";
import { useTheme } from "@/providers/ThemeProvider";

export default function TabsLayout() {
  const { colors } = useTheme();

  return (
    <TabBlurTargetProvider>
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        <Tabs
        tabBar={(props) => <FloatingTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: "transparent" },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Home",
            tabBarAccessibilityLabel: "Home",
          }}
        />
        <Tabs.Screen
          name="community"
          options={{
            title: "Community",
            tabBarAccessibilityLabel: "Community",
          }}
        />
        <Tabs.Screen
          name="create"
          options={{
            title: "Create",
            tabBarAccessibilityLabel: "Create Post",
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: "Profile",
            tabBarAccessibilityLabel: "Profile",
          }}
        />
        <Tabs.Screen
          name="notifications"
          options={{
            title: "Notifications",
            tabBarAccessibilityLabel: "Notifications",
          }}
        />
      </Tabs>
      </View>
    </TabBlurTargetProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
