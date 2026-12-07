import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PickerField } from "@/components/ui/PickerField";
import { useSubmitReportMutation } from "@/hooks/useSupabaseQueries";
import { REPORT_REASON_OPTIONS } from "@/lib/constants";
import { getErrorMessage } from "@/lib/format";
import { reportSchema } from "@/lib/validations";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

interface ReportModalProps {
  visible: boolean;
  targetType: "post" | "comment";
  targetId: string;
  onClose: () => void;
}

const REASON_PICKER_OPTIONS = REPORT_REASON_OPTIONS.map((r) => ({
  value: r.value,
  label: r.label,
}));

export function ReportModal({
  visible,
  targetType,
  targetId,
  onClose,
}: ReportModalProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const submitReport = useSubmitReportMutation();

  const [reasonCategory, setReasonCategory] = useState("inappropriate_content");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | undefined>();

  const handleSubmit = async () => {
    const parsed = reportSchema.safeParse({
      targetType,
      targetId,
      reasonCategory,
      details,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }

    setError(undefined);
    try {
      await submitReport.mutateAsync(parsed.data);
      setDetails("");
      onClose();
      showToast(
        "Thank you. Your report has been sent to our moderators.",
        "success"
      );
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.backdrop, { backgroundColor: colors.overlayBackdrop }]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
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
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <Text
              style={[
                styles.title,
                { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
              ]}
            >
              Report {targetType === "post" ? "Post" : "Comment"}
            </Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <X size={20} color={colors.textMuted} />
            </Pressable>
          </View>

          <View style={styles.body}>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Reports are reviewed privately by Rijāl al-Fajr Kashmir moderators
              and child-safeguarding stewards.
            </Text>

            <PickerField
              label="Reason"
              value={reasonCategory}
              options={REASON_PICKER_OPTIONS}
              onChange={setReasonCategory}
              error={error}
            />

            <Input
              label="Additional context (optional)"
              placeholder="Explain what concerns you..."
              value={details}
              onChangeText={setDetails}
              multiline
              maxLength={800}
            />

            <Button
              title="Submit Report"
              onPress={handleSubmit}
              loading={submitReport.isPending}
              fullWidth
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
    borderWidth: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    borderBottomWidth: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: "800",
  },
  body: {
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  hint: {
    fontSize: 13,
    lineHeight: 19,
  },
});
