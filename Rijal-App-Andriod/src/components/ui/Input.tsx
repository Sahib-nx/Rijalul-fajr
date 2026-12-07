import React from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

interface InputProps extends TextInputProps {
  label?: string;
  helperText?: string;
  error?: string;
}

export function Input({
  label,
  helperText,
  error,
  multiline,
  style,
  ...props
}: InputProps) {
  const { colors } = useTheme();

  return (
    <View style={styles.wrapper}>
      {label ? (
        <Text
          style={[
            styles.label,
            { color: colors.textSecondary, fontFamily: FONT_FAMILIES.bodyBold },
          ]}
        >
          {label}
        </Text>
      ) : null}
      <TextInput
        placeholderTextColor={colors.textMuted}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        accessibilityLabel={props.accessibilityLabel ?? label ?? props.placeholder}
        style={[
          styles.input,
          {
            backgroundColor: colors.surfaceLow,
            borderColor: error ? colors.danger : colors.borderStrong,
            color: colors.textPrimary,
            fontFamily: FONT_FAMILIES.body,
            minHeight: multiline ? 108 : 48,
            paddingTop: multiline ? SPACING.md : 0,
            paddingBottom: multiline ? SPACING.md : 0,
          },
          style,
        ]}
        {...props}
      />
      {error ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[
            styles.feedback,
            { color: colors.danger, fontFamily: FONT_FAMILIES.body },
          ]}
        >
          {error}
        </Text>
      ) : helperText ? (
        <Text
          style={[
            styles.feedback,
            { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
          ]}
        >
          {helperText}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: SPACING.xs + 2,
  },
  label: {
    fontSize: 13,
    fontWeight: "700",
  },
  input: {
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md + 2,
    fontSize: 15,
  },
  feedback: {
    fontSize: 12,
    lineHeight: 17,
  },
});
