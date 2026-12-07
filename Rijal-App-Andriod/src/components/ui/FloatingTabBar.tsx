import React, { useEffect, useId, useState } from "react";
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
import { ELEVATION, RADII, SPACING } from "@/theme/tokens";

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
  const uid = useId().replace(/:/g, "_");
  const puckGradId = `puckGrad_${uid}`;
  const puckGlowId = `puckGlow_${uid}`;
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
    ? colors.tabBarCreateIcon
    : colors.glassInactiveIcon;

  const activeColor = colors.textInverse;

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
          isFocused && {
            elevation: isDark ? 6 : 8,
            shadowColor: colors.tabBarActiveGlow,
            shadowOpacity: isDark ? 0.32 : 0.45,
            shadowRadius: isDark ? 10 : 12,
            shadowOffset: { width: 0, height: 6 },
          },
        ]}
      >
        {isFocused ? (
          <View pointerEvents="none" style={styles.puckBg}>
            <Svg width="100%" height="100%" viewBox="0 0 48 48">
              <Defs>
                <LinearGradient id={puckGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop
                    offset="0%"
                    stopColor={colors.glassActivePill}
                    stopOpacity={0.98}
                  />
                  <Stop
                    offset="100%"
                    stopColor={colors.glassActivePillEnd}
                    stopOpacity={1}
                  />
                </LinearGradient>
                <RadialGradient id={puckGlowId} cx="30%" cy="25%" r="55%">
                  <Stop
                    offset="0%"
                    stopColor={colors.glassSheen}
                    stopOpacity={isDark ? 0.35 : 0.62}
                  />
                  <Stop offset="100%" stopColor={colors.glassSheen} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Circle cx="24" cy="24" r="24" fill={`url(#${puckGradId})`} />
              <Circle cx="24" cy="24" r="24" fill={`url(#${puckGlowId})`} />
            </Svg>
          </View>
        ) : isCreate ? (
          <View
            style={[
              styles.createIdleBg,
              {
                backgroundColor: colors.tabBarCreateBg,
                borderColor: colors.tabBarCreateBorder,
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
                backgroundColor: isDark ? colors.tertiary : colors.gold,
                borderColor: isFocused ? colors.primary : colors.surfaceElevated,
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
  const uid = useId().replace(/:/g, "_");
  const navGlassId = `navGlass_${uid}`;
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
          ELEVATION.floating,
          {
            width: pillWidth,
            shadowColor: colors.shadowColor,
            borderColor: colors.tabBarBorder,
            backgroundColor: reducedTransparency
              ? colors.surfaceElevated
              : colors.tabBarBg,
          },
        ]}
      >
        <View style={styles.pillClip}>
          {canLiveBlur ? (
            <BlurView
              intensity={isDark ? 38 : 58}
              tint={isDark ? "dark" : "light"}
              style={StyleSheet.absoluteFill}
            />
          ) : null}

          {!reducedTransparency ? (
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Svg width="100%" height="100%" preserveAspectRatio="none">
                <Defs>
                  <LinearGradient id={navGlassId} x1="0%" y1="0%" x2="100%" y2="100%">
                    <Stop
                      offset="0%"
                      stopColor={colors.glassTintStart}
                      stopOpacity={isDark ? 0.54 : 0.7}
                    />
                    <Stop
                      offset="55%"
                      stopColor={colors.glassTintMid}
                      stopOpacity={isDark ? 0.36 : 0.45}
                    />
                    <Stop
                      offset="100%"
                      stopColor={colors.glassTintEnd}
                      stopOpacity={isDark ? 0.62 : 0.5}
                    />
                  </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill={`url(#${navGlassId})`} />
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
    borderWidth: 1,
    overflow: "visible",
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
