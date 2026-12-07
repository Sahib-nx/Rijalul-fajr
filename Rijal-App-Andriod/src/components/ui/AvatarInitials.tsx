import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { getInitials } from "@/lib/format";
import { useTheme } from "@/providers/ThemeProvider";

interface AvatarInitialsProps {
  name?: string | null;
  size?: number;
  variant?: "forest" | "emerald" | "gold";
}

export function AvatarInitials({
  name,
  size = 40,
  variant = "forest",
}: AvatarInitialsProps) {
  const { colors } = useTheme();
  const initials = getInitials(name);

  const bg =
    variant === "emerald"
      ? colors.avatarSecondaryBg
      : variant === "gold"
      ? colors.goldSoft
      : colors.primary;

  const fg =
    variant === "emerald"
      ? colors.avatarSecondaryFg
      : variant === "gold"
      ? colors.gold
      : colors.textInverse;

  return (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: bg,
          borderColor: colors.borderStrong,
        },
      ]}
    >
      <Text
        style={[
          styles.text,
          {
            color: fg,
            fontSize: Math.max(12, Math.round(size * 0.36)),
          },
        ]}
      >
        {initials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  text: {
    fontWeight: "700",
    letterSpacing: 0.4,
  },
});
