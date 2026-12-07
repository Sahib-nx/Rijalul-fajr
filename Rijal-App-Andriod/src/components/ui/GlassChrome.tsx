import React, { useId } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { BlurView } from "expo-blur";
import {
  GlassContainer,
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
  type GlassStyle,
} from "expo-glass-effect";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "@/providers/ThemeProvider";

export function isNativeLiquidGlassSupported(reducedTransparency: boolean): boolean {
  if (reducedTransparency || Platform.OS !== "ios") {
    return false;
  }
  try {
    return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
}

export function BarButtonGlassContainer({
  children,
  spacing = 6,
  style,
}: {
  children: React.ReactNode;
  spacing?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { reducedTransparency } = useTheme();

  if (isNativeLiquidGlassSupported(reducedTransparency)) {
    return (
      <GlassContainer spacing={spacing} style={style}>
        {children}
      </GlassContainer>
    );
  }

  return <View style={style}>{children}</View>;
}

export function BarButtonGlassLayer({
  glassStyle = "regular",
  tintColor,
  interactive = false,
  intensity,
  sheenOpacity,
  style,
}: {
  glassStyle?: GlassStyle;
  tintColor?: string;
  interactive?: boolean;
  intensity?: number;
  sheenOpacity?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, isDark, reducedTransparency } = useTheme();
  const uid = useId().replace(/:/g, "_");
  const gradId = `barBtnGlass_${uid}`;

  if (reducedTransparency) {
    return null;
  }

  if (isNativeLiquidGlassSupported(reducedTransparency)) {
    return (
      <GlassView
        pointerEvents="none"
        glassEffectStyle={glassStyle}
        tintColor={tintColor}
        isInteractive={interactive}
        colorScheme={isDark ? "dark" : "light"}
        style={[StyleSheet.absoluteFill, style]}
      />
    );
  }

  const startAlpha =
    sheenOpacity ?? (glassStyle === "clear" ? (isDark ? 0.16 : 0.34) : isDark ? 0.24 : 0.46);
  const midAlpha = startAlpha * 0.45;
  const endAlpha = isDark ? startAlpha * 0.75 : startAlpha * 0.28;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      {Platform.OS === "ios" ? (
        <BlurView
          intensity={intensity ?? (isDark ? 34 : 52)}
          tint={isDark ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={colors.glassSheen} stopOpacity={startAlpha} />
            <Stop offset="48%" stopColor={colors.glassTintMid} stopOpacity={midAlpha} />
            <Stop offset="100%" stopColor={colors.glassTintEnd} stopOpacity={endAlpha} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${gradId})`} />
      </Svg>
    </View>
  );
}
