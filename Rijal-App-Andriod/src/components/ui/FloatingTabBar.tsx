import React, { useEffect, useState } from "react";
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { BlurView } from "expo-blur";
import type { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import {
  Bell,
  Heart,
  House,
  Plus,
  ShieldCheck,
  User,
} from "lucide-react-native";
import { useUnreadNotificationCount } from "@/hooks/useSupabaseQueries";
import { useTheme } from "@/providers/ThemeProvider";
import { BRAND_PALETTE, RADII, SPACING } from "@/theme/tokens";

type TabBarFn = NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>;
type TabBarProps = Parameters<TabBarFn>[0];

const ICON_MAP = {
  index: { Icon: House, label: "Home" },
  community: { Icon: Heart, label: "Community" },
  create: { Icon: Plus, label: "Create" },
  profile: { Icon: User, label: "Profile" },
  notifications: { Icon: Bell, label: "Notifications" },
} as const;

type TabRouteName = keyof typeof ICON_MAP;

function NavPuckButton({
  name,
  isFocused,
  isDark,
  showDot,
  accessibilityLabel,
  onPress,
  onLongPress,
  isAdminContext,
}: {
  name: TabRouteName;
  isFocused: boolean;
  isDark: boolean;
  showDot: boolean;
  accessibilityLabel: string;
  onPress: () => void;
  onLongPress: () => void;
  isAdminContext?: boolean;
}) {
  const { colors, osReduceMotion } = useTheme();
  const [anim] = useState(() => new Animated.Value(isFocused ? 1 : 0));

  useEffect(() => {
    if (osReduceMotion) {
      anim.setValue(isFocused ? 1 : 0);
      return;
    }
    Animated.spring(anim, {
      toValue: isFocused ? 1 : 0,
      friction: 7,
      tension: 85,
      useNativeDriver: true,
    }).start();
  }, [isFocused, osReduceMotion, anim]);

  const meta = ICON_MAP[name];
  const Icon =
    name === "profile" && isAdminContext ? ShieldCheck : meta.Icon;
  const isCreate = name === "create";

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -11],
  });
  const scale = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.09],
  });

  const inactiveColor = isCreate
    ? isDark
      ? BRAND_PALETTE.mint
      : BRAND_PALETTE.petrolLacquer
    : colors.glassInactiveIcon;

  const activeColor = isDark
    ? BRAND_PALETTE.deepForest
    : BRAND_PALETTE.warmIvory;

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={isFocused ? { selected: true } : {}}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.tabButton,
        { opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <Animated.View
        style={[
          styles.puckWrap,
          isCreate && styles.createPuckSize,
          { transform: [{ translateY }, { scale }] },
          isFocused && (isDark ? styles.activePuckDark : styles.activePuckLight),
        ]}
      >
        {isFocused ? (
          <View pointerEvents="none" style={styles.puckBg}>
            <Svg width="100%" height="100%" viewBox="0 0 48 48">
              <Defs>
                <LinearGradient id="puckGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop
                    offset="0%"
                    stopColor={
                      isDark
                        ? BRAND_PALETTE.softEmerald
                        : BRAND_PALETTE.naturalGreen
                    }
                    stopOpacity={0.98}
                  />
                  <Stop
                    offset="100%"
                    stopColor={
                      isDark
                        ? BRAND_PALETTE.naturalGreen
                        : BRAND_PALETTE.petrolLacquer
                    }
                    stopOpacity={1}
                  />
                </LinearGradient>
                <RadialGradient id="puckGlow" cx="30%" cy="25%" r="55%">
                  <Stop
                    offset="0%"
                    stopColor={isDark ? "#FFFFFF" : BRAND_PALETTE.mint}
                    stopOpacity={0.62}
                  />
                  <Stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Circle cx="24" cy="24" r="24" fill="url(#puckGrad)" />
              <Circle cx="24" cy="24" r="24" fill="url(#puckGlow)" />
            </Svg>
          </View>
        ) : isCreate ? (
          <View
            style={[
              styles.createIdleBg,
              {
                backgroundColor: isDark
                  ? "rgba(23, 77, 56, 0.9)"
                  : "rgba(214, 247, 232, 0.85)",
                borderColor: "rgba(94, 190, 151, 0.45)",
              },
            ]}
          />
        ) : null}

        <Icon
          size={isCreate ? 23 : 21}
          strokeWidth={isFocused ? 2.3 : 1.95}
          color={isFocused ? activeColor : inactiveColor}
        />

        {showDot ? (
          <View
            style={[
              styles.unreadDot,
              {
                backgroundColor: isDark
                  ? BRAND_PALETTE.darkAmber
                  : BRAND_PALETTE.mutedGold,
                borderColor: isFocused
                  ? colors.primary
                  : isDark
                  ? BRAND_PALETTE.forestGreen
                  : "#FFFFFF",
              },
            ]}
          />
        ) : null}
      </Animated.View>
    </Pressable>
  );
}

export function FloatingTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
}: TabBarProps) {
  const { colors, isDark, reducedTransparency } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { data: unreadCount = 0 } = useUnreadNotificationCount();

  const pillWidth = Math.min(width - SPACING.lg * 2, 372);
  const bottomOffset = Math.max(insets.bottom, SPACING.md) + 4;

  const canLiveBlur = !reducedTransparency && Platform.OS === "ios";

  return (
    <View
      pointerEvents="box-none"
      style={[styles.container, { bottom: bottomOffset }]}
    >
      <View
        style={[
          styles.pillOuter,
          {
            width: pillWidth,
            borderColor: isDark
              ? "rgba(94, 190, 151, 0.28)"
              : "rgba(255, 255, 255, 0.78)",
            backgroundColor: reducedTransparency
              ? colors.surfaceElevated
              : isDark
              ? "rgba(14, 59, 46, 0.78)"
              : "rgba(255, 255, 255, 0.84)",
          },
        ]}
      >
        <View style={styles.pillClip}>
          {canLiveBlur ? (
            <BlurView
              intensity={isDark ? 42 : 58}
              tint={isDark ? "dark" : "light"}
              style={StyleSheet.absoluteFill}
            />
          ) : null}

          {!reducedTransparency ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Svg width="100%" height="100%" preserveAspectRatio="none">
                <Defs>
                  <LinearGradient id="navGlass" x1="0%" y1="0%" x2="100%" y2="100%">
                    <Stop
                      offset="0%"
                      stopColor={isDark ? "#174D38" : "#FFFFFF"}
                      stopOpacity={isDark ? 0.65 : 0.7}
                    />
                    <Stop
                      offset="55%"
                      stopColor={isDark ? "#0E3B2E" : "#F6F3EC"}
                      stopOpacity={isDark ? 0.48 : 0.45}
                    />
                    <Stop
                      offset="100%"
                      stopColor={isDark ? "#071D16" : "#D6F7E8"}
                      stopOpacity={isDark ? 0.72 : 0.5}
                    />
                  </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill="url(#navGlass)" />
              </Svg>
            </View>
          ) : null}
        </View>

        <View style={styles.rowInner}>
          {state.routes.map((route, index) => {
            const name = route.name as TabRouteName;
            const meta = ICON_MAP[name];
            if (!meta) return null;

            const isFocused = state.index === index;
            const { options } = descriptors[route.key];

            const onPress = () => {
              const event = emitter.emit({
                type: "tabPress",
                target: route.key,
                canPreventDefault: true,
              });
              if (!isFocused && !event.defaultPrevented) {
                navigateToTab(route.key);
              }
            };

            const onLongPress = () => {
              emitter.emit({
                type: "tabLongPress",
                target: route.key,
              });
            };

            const showDot = name === "notifications" && unreadCount > 0;

            return (
              <NavPuckButton
                key={route.key}
                name={name}
                isFocused={isFocused}
                isDark={isDark}
                showDot={showDot}
                accessibilityLabel={
                  options.tabBarAccessibilityLabel ?? meta.label
                }
                onPress={onPress}
                onLongPress={onLongPress}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 50,
  },
  pillOuter: {
    height: 64,
    borderRadius: RADII.pill,
    borderWidth: 1.2,
    overflow: "visible",
    elevation: 14,
    shadowColor: "#071D16",
    shadowOpacity: 0.22,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  pillClip: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: RADII.pill,
    overflow: "hidden",
  },
  rowInner: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: SPACING.sm + 2,
  },
  tabButton: {
    flex: 1,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  puckWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  createPuckSize: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  puckBg: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 24,
    overflow: "hidden",
  },
  createIdleBg: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 24,
    borderWidth: 1,
  },
  activePuckLight: {
    elevation: 8,
    shadowColor: BRAND_PALETTE.petrolLacquer,
    shadowOpacity: 0.45,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
  },
  activePuckDark: {
    elevation: 8,
    shadowColor: BRAND_PALETTE.softEmerald,
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
  },
  unreadDot: {
    position: "absolute",
    top: 7,
    right: 7,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
  },
});
