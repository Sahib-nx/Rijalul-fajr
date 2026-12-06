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
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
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
  disabled = false,
  leftIcon,
  fullWidth = false,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const { colors } = useTheme();
  const isDisabled = disabled || loading;

  const height = size === "sm" ? 38 : size === "lg" ? 52 : 46;
  const fontSize = size === "sm" ? 13 : 15;

  const visual = (() => {
    switch (variant) {
      case "primary":
        return {
          bg: colors.primary,
          pressedBg: colors.primaryPressed,
          fg: colors.textInverse,
          border: "transparent",
        };
      case "secondary":
        return {
          bg: colors.accentSoft,
          pressedBg: colors.surfaceMuted,
          fg: colors.primary,
          border: colors.borderStrong,
        };
      case "outline":
        return {
          bg: "transparent",
          pressedBg: colors.surfaceMuted,
          fg: colors.textPrimary,
          border: colors.borderStrong,
        };
      case "danger":
        return {
          bg: colors.dangerSoft,
          pressedBg: colors.dangerSoft,
          fg: colors.danger,
          border: colors.danger,
        };
      case "ghost":
      default:
        return {
          bg: "transparent",
          pressedBg: colors.surfaceMuted,
          fg: colors.textSecondary,
          border: "transparent",
        };
    }
  })();

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: height,
          backgroundColor: pressed ? visual.pressedBg : visual.bg,
          borderColor: visual.border,
          borderWidth: visual.border === "transparent" ? 0 : 1,
          opacity: isDisabled ? 0.55 : 1,
          alignSelf: fullWidth ? "stretch" : "flex-start",
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={visual.fg} />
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
    paddingHorizontal: SPACING.xl,
    justifyContent: "center",
    alignItems: "center",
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
