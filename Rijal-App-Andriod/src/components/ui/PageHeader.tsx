import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { BarButtonGlassLayer } from "@/components/ui/GlassChrome";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, SPACING } from "@/theme/tokens";

interface PageHeaderProps {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  showBack?: boolean;
  rightSlot?: React.ReactNode;
  eyebrowTone?: "muted" | "amber" | "gold";
}

export function PageHeader({
  title,
  eyebrow,
  subtitle,
  showBack = false,
  rightSlot,
  eyebrowTone = "muted",
}: PageHeaderProps) {
  const { colors, isDark, reducedTransparency } = useTheme();
  const router = useRouter();

  const eyebrowColor =
    eyebrowTone === "amber"
      ? colors.tertiary
      : eyebrowTone === "gold"
      ? colors.gold
      : colors.textMuted;

  return (
    <View style={styles.row}>
      {showBack ? (
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={({ pressed }) => [
            styles.backBtn,
            {
              backgroundColor: reducedTransparency
                ? colors.glassBgElevated
                : isDark
                ? "rgba(255, 255, 255, 0.10)"
                : "rgba(255, 255, 255, 0.44)",
              borderColor: reducedTransparency
                ? colors.border
                : isDark
                ? "rgba(238, 242, 246, 0.28)"
                : "rgba(255, 255, 255, 0.85)",
              shadowColor: colors.shadowColor,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <BarButtonGlassLayer tone="frost" borderRadius={20} specularStrength="strong" />
          <ArrowLeft size={19} color={colors.heading} />
        </Pressable>
      ) : null}
      <View style={styles.titles}>
        {eyebrow ? (
          <Text
            style={[
              styles.eyebrow,
              { color: eyebrowColor, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
            numberOfLines={1}
          >
            {eyebrow}
          </Text>
        ) : null}
        <Text
          style={[
            styles.title,
            { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
          ]}
          numberOfLines={2}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={[
              styles.subtitle,
              { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
            ]}
            numberOfLines={2}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {rightSlot ? <View>{rightSlot}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    marginBottom: SPACING.lg,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    elevation: 2,
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  titles: {
    flex: 1,
    gap: 1,
  },
  eyebrow: {
    fontSize: 11,
    textTransform: "uppercase",
    letterSpacing: 0.9,
  },
  title: {
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.25,
  },
  subtitle: {
    fontSize: 13.5,
    lineHeight: 19,
  },
});
