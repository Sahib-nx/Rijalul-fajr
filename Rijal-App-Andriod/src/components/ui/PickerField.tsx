import React, { useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, ChevronDown, X } from "lucide-react-native";
import { useTheme } from "@/providers/ThemeProvider";
import { RADII, SPACING } from "@/theme/tokens";

export interface PickerOption {
  value: string;
  label: string;
  subtitle?: string;
}

interface PickerFieldProps {
  label?: string;
  placeholder?: string;
  value: string;
  options: PickerOption[];
  onChange: (value: string) => void;
  error?: string;
  modalTitle?: string;
}

export function PickerField({
  label,
  placeholder = "Select an option",
  value,
  options,
  onChange,
  error,
  modalTitle,
}: PickerFieldProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);

  const selected = options.find((opt) => opt.value === value);

  return (
    <View style={styles.wrapper}>
      {label ? (
        <Text style={[styles.label, { color: colors.textSecondary }]}>
          {label}
        </Text>
      ) : null}

      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={label ?? placeholder}
        style={[
          styles.trigger,
          {
            backgroundColor: colors.surfaceMuted,
            borderColor: error ? colors.danger : colors.borderStrong,
          },
        ]}
      >
        <Text
          style={[
            styles.triggerText,
            { color: selected ? colors.textPrimary : colors.textMuted },
          ]}
          numberOfLines={1}
        >
          {selected ? selected.label : placeholder}
        </Text>
        <ChevronDown size={18} color={colors.textMuted} />
      </Pressable>

      {error ? (
        <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
      ) : null}

      <Modal
        visible={open}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
      >
        <View style={[styles.backdrop, { backgroundColor: colors.overlayBackdrop }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
          />
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
                paddingBottom: Math.max(insets.bottom, SPACING.lg),
              },
            ]}
          >
            <View
              style={[
                styles.sheetHeader,
                { borderBottomColor: colors.border },
              ]}
            >
              <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
                {modalTitle ?? label ?? "Choose Option"}
              </Text>
              <Pressable
                onPress={() => setOpen(false)}
                hitSlop={10}
                accessibilityLabel="Close selector"
              >
                <X size={20} color={colors.textMuted} />
              </Pressable>
            </View>

            <FlatList
              data={options}
              keyExtractor={(item) => item.value}
              contentContainerStyle={styles.listContent}
              renderItem={({ item }) => {
                const isSelected = item.value === value;
                return (
                  <Pressable
                    onPress={() => {
                      onChange(item.value);
                      setOpen(false);
                    }}
                    style={({ pressed }) => [
                      styles.optionRow,
                      {
                        backgroundColor: isSelected
                          ? colors.accentSoft
                          : pressed
                          ? colors.surfaceMuted
                          : "transparent",
                      },
                    ]}
                  >
                    <View style={styles.optionTextWrap}>
                      <Text
                        style={[
                          styles.optionLabel,
                          {
                            color: isSelected
                              ? colors.primary
                              : colors.textPrimary,
                          },
                        ]}
                      >
                        {item.label}
                      </Text>
                      {item.subtitle ? (
                        <Text
                          style={[
                            styles.optionSubtitle,
                            { color: colors.textMuted },
                          ]}
                        >
                          {item.subtitle}
                        </Text>
                      ) : null}
                    </View>
                    {isSelected ? (
                      <Check size={18} color={colors.primary} />
                    ) : null}
                  </Pressable>
                );
              }}
            />
          </View>
        </View>
      </Modal>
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
  trigger: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md + 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  triggerText: {
    flex: 1,
    fontSize: 15,
  },
  errorText: {
    fontSize: 12,
  },
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    maxHeight: "72%",
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
    borderWidth: 1,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    borderBottomWidth: 1,
  },
  sheetTitle: {
    fontSize: 16.5,
    fontWeight: "800",
  },
  listContent: {
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: RADII.md,
    gap: SPACING.md,
  },
  optionTextWrap: {
    flex: 1,
    gap: 2,
  },
  optionLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
  optionSubtitle: {
    fontSize: 12.5,
  },
});
