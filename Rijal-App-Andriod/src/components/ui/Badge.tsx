import React from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

export type BadgeTone =
  | "primary"
  | "success"
  | "warning"
  | "danger"
  | "gold"
  | "amber"
  | "neutral";

interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Badge({ label, tone = "neutral", icon, style }: BadgeProps) {
  const { colors } = useTheme();

  const palette = (() => {
    switch (tone) {
      case "primary":
        return { bg: colors.accentSoft, fg: colors.primary };
      case "success":
        return { bg: colors.successSoft, fg: colors.success };
      case "warning":
        return { bg: colors.warningSoft, fg: colors.warning };
      case "amber":
        return { bg: colors.tertiarySoft, fg: colors.onTertiaryContainer };
      case "danger":
        return { bg: colors.dangerSoft, fg: colors.onDangerContainer };
      case "gold":
        return { bg: colors.goldSoft, fg: colors.gold };
      default:
        return { bg: colors.surfaceLow, fg: colors.textMuted };
    }
  })();

  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }, style]}>
      {icon}
      <Text
        style={[
          styles.label,
          { color: palette.fg, fontFamily: FONT_FAMILIES.bodyBold },
        ]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.3}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: SPACING.xs,
    borderRadius: RADII.pill,
    maxWidth: "100%",
  },
  label: {
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.3,
    flexShrink: 1,
  },
});
