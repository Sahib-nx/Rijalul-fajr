import React, { useId } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { BlurView } from "expo-blur";
import Svg, {
  Defs,
  Ellipse,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import { useTheme } from "@/providers/ThemeProvider";
import { ELEVATION, RADII, SPACING } from "@/theme/tokens";

interface GlassCardProps {
  children: React.ReactNode;
  variant?: "surface" | "elevated" | "glass" | "accent" | "amber";
  padding?: "none" | "sm" | "md" | "lg";
  style?: StyleProp<ViewStyle>;
}

const PADDING_MAP = {
  none: 0,
  sm: SPACING.md,
  md: SPACING.lg,
  lg: SPACING.xl,
} as const;

export function GlassCard({
  children,
  variant = "surface",
  padding = "md",
  style,
}: GlassCardProps) {
  const { colors, isDark, reducedTransparency } = useTheme();
  const uid = useId().replace(/:/g, "_");
  const tintGradId = `glassTint_${uid}`;
  const sheenGradId = `glassSheen_${uid}`;
  const pad = PADDING_MAP[padding];

  if (variant === "glass") {
    const canLiveBlur = !reducedTransparency && Platform.OS === "ios";

    return (
      <View
        style={[
          styles.base,
          ELEVATION.lg,
          {
            shadowColor: colors.shadowColor,
            borderColor: colors.glassBorder,
            backgroundColor: reducedTransparency
              ? colors.surfaceElevated
              : colors.glassBg,
          },
          style,
        ]}
      >
        {canLiveBlur ? (
          <BlurView
            intensity={isDark ? 32 : 46}
            tint={isDark ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
        ) : null}

        {/* Subtle spatial optical sheen without harsh glare */}
        {!reducedTransparency ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%" preserveAspectRatio="none">
              <Defs>
                <LinearGradient id={tintGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop
                    offset="0%"
                    stopColor={colors.glassTintStart}
                    stopOpacity={isDark ? 0.44 : 0.56}
                  />
                  <Stop
                    offset="55%"
                    stopColor={colors.glassTintMid}
                    stopOpacity={isDark ? 0.28 : 0.28}
                  />
                  <Stop
                    offset="100%"
                    stopColor={colors.glassTintEnd}
                    stopOpacity={isDark ? 0.52 : 0.36}
                  />
                </LinearGradient>
                <RadialGradient id={sheenGradId} cx="25%" cy="10%" r="70%">
                  <Stop
                    offset="0%"
                    stopColor={colors.glassSheen}
                    stopOpacity={isDark ? 0.07 : 0.46}
                  />
                  <Stop
                    offset="100%"
                    stopColor={colors.glassSheen}
                    stopOpacity={0}
                  />
                </RadialGradient>
              </Defs>
              <Rect width="100%" height="100%" fill={`url(#${tintGradId})`} />
              <Ellipse cx="28%" cy="8%" rx="55%" ry="38%" fill={`url(#${sheenGradId})`} />
            </Svg>
          </View>
        ) : null}

        <View style={{ padding: pad }}>{children}</View>
      </View>
    );
  }

  const backgroundColor =
    variant === "elevated"
      ? colors.surfaceElevated
      : variant === "accent"
      ? colors.accentSoft
      : variant === "amber"
      ? colors.tertiarySoft
      : colors.surface;

  const borderColor =
    variant === "accent"
      ? colors.borderStrong
      : variant === "amber"
      ? colors.amberBorder
      : colors.border;

  return (
    <View
      style={[
        styles.base,
        variant === "elevated" ? ELEVATION.md : ELEVATION.sm,
        {
          shadowColor: colors.shadowColor,
          backgroundColor,
          borderColor,
          padding: pad,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: RADII.xl,
    borderWidth: 1,
    overflow: "hidden",
  },
});
