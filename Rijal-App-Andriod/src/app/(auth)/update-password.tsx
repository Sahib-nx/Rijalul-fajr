import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { SPACING } from "@/theme/tokens";

const updatePwSchema = z
  .object({
    password: z
      .string()
      .min(8, "Password must be at least 8 characters.")
      .regex(/[A-Za-z]/, "Password must contain at least one letter.")
      .regex(/[0-9]/, "Password must contain at least one number."),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export default function UpdatePasswordScreen() {
  const { colors } = useTheme();
  const { updatePassword, isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<{
    password?: string;
    confirmPassword?: string;
  }>({});
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const parsed = updatePwSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      const next: { password?: string; confirmPassword?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "password") next.password = issue.message;
        if (issue.path[0] === "confirmPassword") {
          next.confirmPassword = issue.message;
        }
      }
      setErrors(next);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      const res = await updatePassword(parsed.data.password);
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      showToast("Password updated successfully.", "success");
      router.replace("/(tabs)");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenWrapper keyboardAvoiding>
      <PageHeader
        showBack
        eyebrow="Account Security"
        title="Set New Password"
        subtitle="Update your Rijāl al-Fajr Kashmir account password."
      />

      <GlassCard variant="glass" padding="lg">
        {!isAuthenticated ? (
          <View style={styles.form}>
            <Text style={[styles.notice, { color: colors.textMuted }]}>
              Open your password reset email link on this device or sign in
              first to change your password.
            </Text>
            <Button
              title="Go to Sign In"
              onPress={() => router.replace("/(auth)/login")}
              fullWidth
            />
          </View>
        ) : (
          <View style={styles.form}>
            <Input
              label="New Password"
              placeholder="At least 8 characters"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              error={errors.password}
            />
            <Input
              label="Confirm Password"
              placeholder="Re-enter new password"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry
              error={errors.confirmPassword}
            />
            <Button
              title="Update Password"
              onPress={handleSave}
              loading={saving}
              loadingLabel="Updating..."
              fullWidth
              size="lg"
            />
          </View>
        )}
      </GlassCard>
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: SPACING.md,
  },
  notice: {
    fontSize: 14,
    lineHeight: 20,
  },
});
