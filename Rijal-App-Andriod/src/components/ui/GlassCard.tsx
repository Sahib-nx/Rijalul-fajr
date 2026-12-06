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
import { RADII, SPACING } from "@/theme/tokens";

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
          styles.glassShadow,
          {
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
            intensity={isDark ? 34 : 46}
            tint={isDark ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
        ) : null}

        {/* Specular optical rim gradient + subtle top-left caustic sheen */}
        {!reducedTransparency ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%" preserveAspectRatio="none">
              <Defs>
                <LinearGradient id={tintGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop
                    offset="0%"
                    stopColor={isDark ? "#174D38" : "#FFFFFF"}
                    stopOpacity={isDark ? 0.42 : 0.56}
                  />
                  <Stop
                    offset="55%"
                    stopColor={isDark ? "#0E3B2E" : "#FCF9F2"}
                    stopOpacity={isDark ? 0.24 : 0.28}
                  />
                  <Stop
                    offset="100%"
                    stopColor={isDark ? "#071D16" : "#D6F7E8"}
                    stopOpacity={isDark ? 0.44 : 0.36}
                  />
                </LinearGradient>
                <RadialGradient id={sheenGradId} cx="25%" cy="10%" r="70%">
                  <Stop
                    offset="0%"
                    stopColor={isDark ? "#D6F7E8" : "#FFFFFF"}
                    stopOpacity={isDark ? 0.16 : 0.46}
                  />
                  <Stop
                    offset="100%"
                    stopColor={isDark ? "#D6F7E8" : "#FFFFFF"}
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
      ? "rgba(255, 91, 26, 0.32)"
      : colors.border;

  return (
    <View
      style={[
        styles.base,
        variant === "elevated" ? styles.elevatedShadow : styles.softShadow,
        {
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
  softShadow: {
    elevation: 1,
    shadowColor: "#071D16",
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  elevatedShadow: {
    elevation: 3,
    shadowColor: "#071D16",
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  glassShadow: {
    elevation: 4,
    shadowColor: "#071D16",
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
});
