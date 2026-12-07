import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  BarButtonGlassLayer,
  type GlassSurfaceTone,
} from "@/components/ui/GlassChrome";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  loadingLabel?: string;
  disabled?: boolean;
  leftIcon?: React.ReactNode;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function Button({
  title,
  onPress,
  variant = "primary",
  size = "md",
  loading = false,
  loadingLabel,
  disabled = false,
  leftIcon,
  fullWidth = false,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const { colors, isDark, osReduceMotion, reducedTransparency } = useTheme();
  const isDisabled = disabled || loading;

  const height = size === "sm" ? 40 : size === "lg" ? 52 : 46;
  const fontSize = size === "sm" ? 13 : 15;
  const hasGlassChrome = variant !== "ghost" && !reducedTransparency;

  const visual = (() => {
    switch (variant) {
      case "primary":
        return {
          bg: reducedTransparency
            ? colors.primary
            : isDark
            ? "rgba(61, 245, 166, 0.78)"
            : "rgba(14, 59, 46, 0.78)",
          pressedBg: colors.primaryPressed,
          fg: colors.textInverse,
          border: reducedTransparency
            ? "transparent"
            : isDark
            ? "rgba(214, 247, 232, 0.58)"
            : "rgba(214, 247, 232, 0.46)",
          tone: "primary" as GlassSurfaceTone,
          sheenOpacity: isDark ? 0.36 : 0.34,
        };
      case "secondary":
        return {
          bg: reducedTransparency
            ? colors.accentSoft
            : isDark
            ? "rgba(20, 51, 60, 0.56)"
            : "rgba(214, 247, 232, 0.48)",
          pressedBg: colors.surfaceMuted,
          fg: colors.primary,
          border: reducedTransparency
            ? colors.borderStrong
            : isDark
            ? "rgba(61, 245, 166, 0.38)"
            : "rgba(255, 255, 255, 0.85)",
          tone: "mint" as GlassSurfaceTone,
          sheenOpacity: isDark ? 0.24 : 0.5,
        };
      case "outline":
        return {
          bg: reducedTransparency
            ? "transparent"
            : isDark
            ? "rgba(255, 255, 255, 0.10)"
            : "rgba(255, 255, 255, 0.38)",
          pressedBg: colors.surfaceMuted,
          fg: colors.textPrimary,
          border: reducedTransparency
            ? colors.borderStrong
            : isDark
            ? "rgba(238, 242, 246, 0.28)"
            : "rgba(255, 255, 255, 0.86)",
          tone: "clear" as GlassSurfaceTone,
          sheenOpacity: isDark ? 0.22 : 0.48,
        };
      case "danger":
        return {
          bg: reducedTransparency
            ? colors.dangerSoft
            : isDark
            ? "rgba(244, 140, 132, 0.22)"
            : "rgba(255, 218, 214, 0.60)",
          pressedBg: colors.dangerSoft,
          fg: colors.danger,
          border: colors.danger,
          tone: "danger" as GlassSurfaceTone,
          sheenOpacity: isDark ? 0.22 : 0.36,
        };
      case "ghost":
      default:
        return {
          bg: "transparent",
          pressedBg: colors.surfaceMuted,
          fg: colors.textSecondary,
          border: "transparent",
          tone: "clear" as GlassSurfaceTone,
          sheenOpacity: 0,
        };
    }
  })();

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      hitSlop={size === "sm" ? 4 : 0}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (loading && loadingLabel ? loadingLabel : title)}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: height,
          paddingHorizontal: size === "sm" ? SPACING.lg : SPACING.xl,
          backgroundColor: pressed ? visual.pressedBg : visual.bg,
          borderColor: visual.border,
          borderWidth: visual.border === "transparent" ? 0 : 1,
          opacity: isDisabled ? 0.55 : 1,
          alignSelf: fullWidth ? "stretch" : "flex-start",
          transform:
            !osReduceMotion && pressed && !isDisabled
              ? [{ scale: 0.985 }]
              : undefined,
        },
        style,
      ]}
    >
      {hasGlassChrome ? (
        <BarButtonGlassLayer
          tone={visual.tone}
          borderRadius={RADII.pill}
          specularStrength="strong"
          sheenOpacity={visual.sheenOpacity}
          intensity={isDark ? 30 : 42}
        />
      ) : null}
      {loading ? (
        <View style={styles.inner}>
          <ActivityIndicator size="small" color={visual.fg} />
          {loadingLabel ? (
            <Text
              style={[
                styles.text,
                {
                  color: visual.fg,
                  fontSize,
                  fontFamily: FONT_FAMILIES.bodyBold,
                },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {loadingLabel}
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={styles.inner}>
          {leftIcon}
          <Text
            style={[
              styles.text,
              {
                color: visual.fg,
                fontSize,
                fontFamily: FONT_FAMILIES.bodyBold,
              },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            {title}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: RADII.pill,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  inner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.sm,
  },
  text: {
    fontWeight: "700",
    letterSpacing: 0.2,
  },
});
