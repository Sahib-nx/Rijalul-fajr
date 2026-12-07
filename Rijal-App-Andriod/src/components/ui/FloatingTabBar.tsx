import React, { useEffect, useId, useState } from "react";
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import type { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  RadialGradient,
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
import {
  BarButtonGlassLayer,
  useActiveTabBlurTarget,
} from "@/components/ui/GlassChrome";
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
                stopOpacity={0.82}
              />
              <Stop
                offset="100%"
                stopColor={colors.glassActivePillEnd}
                stopOpacity={0.86}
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
            <BarButtonGlassLayer
              tone="primary"
              borderRadius={24}
              specularStrength="strong"
              sheenOpacity={isDark ? 0.28 : 0.38}
            />
          </View>
        ) : isCreate ? (
          <View
            style={[
              styles.createIdleBg,
              {
                backgroundColor: isDark
                  ? "rgba(61, 245, 166, 0.22)"
                  : "rgba(214, 247, 232, 0.54)",
                borderColor: isDark
                  ? "rgba(61, 245, 166, 0.44)"
                  : "rgba(255, 255, 255, 0.85)",
              },
            ]}
          >
            <BarButtonGlassLayer
              tone="mint"
              borderRadius={24}
              specularStrength="strong"
              sheenOpacity={isDark ? 0.24 : 0.45}
            />
          </View>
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
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { data: unreadCount = 0 } = useUnreadNotificationCount();
  const activeBlurTarget = useActiveTabBlurTarget();

  const pillWidth = Math.min(width - SPACING.lg * 2, 372);
  const bottomOffset = Math.max(insets.bottom, SPACING.md) + 4;

  const pillSurfaceColor = reducedTransparency
    ? colors.surfaceElevated
    : isDark
    ? "rgba(15, 26, 44, 0.34)"
    : "rgba(255, 255, 255, 0.30)";

  const pillBorderColor = reducedTransparency
    ? colors.tabBarBorder
    : isDark
    ? "rgba(238, 242, 246, 0.26)"
    : "rgba(255, 255, 255, 0.82)";

  return (
    <View
      pointerEvents="box-none"
      style={[styles.container, { bottom: bottomOffset }]}
    >
      <View
        style={[
          styles.pillOuter,
          Platform.OS === "ios" ? ELEVATION.floating : null,
          {
            width: pillWidth,
            shadowColor: colors.shadowColor,
            borderColor: pillBorderColor,
            backgroundColor: pillSurfaceColor,
          },
        ]}
      >
        <View style={styles.pillClip}>
          <BarButtonGlassLayer
            tone="frost"
            blurTarget={activeBlurTarget?.ref}
            blurTargetKey={activeBlurTarget?.key}
            borderRadius={RADII.pill}
            intensity={isDark ? 48 : 68}
            specularStrength="strong"
            sheenOpacity={isDark ? 0.24 : 0.44}
          />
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
    overflow: "hidden",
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
