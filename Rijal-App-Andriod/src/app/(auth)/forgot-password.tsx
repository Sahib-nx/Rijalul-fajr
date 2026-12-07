import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { MailCheck } from "lucide-react-native";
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

const emailOnlySchema = z
  .string()
  .trim()
  .email("Please enter a valid email address.");

export default function ForgotPasswordScreen() {
  const { colors } = useTheme();
  const { requestPasswordReset } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async () => {
    const parsed = emailOnlySchema.safeParse(email);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    setSending(true);
    try {
      const res = await requestPasswordReset(parsed.data);
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      setSent(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <ScreenWrapper keyboardAvoiding>
      <PageHeader
        showBack
        eyebrow="Account Access"
        title="Password Recovery"
        subtitle="Receive a secure reset link for your account."
      />

      <GlassCard variant="glass" padding="lg">
        {sent ? (
          <View style={styles.sentBox}>
            <MailCheck size={32} color={colors.success} />
            <Text style={[styles.sentTitle, { color: colors.textPrimary }]}>
              Reset email sent
            </Text>
            <Text style={[styles.sentBody, { color: colors.textMuted }]}>
              Check {email.trim()} and follow the link to open the password
              update screen in the app.
            </Text>
            <Button
              title="Back to Sign In"
              onPress={() => router.replace("/(auth)/login")}
              fullWidth
            />
          </View>
        ) : (
          <View style={styles.form}>
            <Input
              label="Account Email"
              placeholder="member@example.com"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              error={error}
            />
            <Button
              title="Send Reset Link"
              onPress={handleSubmit}
              loading={sending}
              loadingLabel="Sending link..."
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
    gap: SPACING.lg,
  },
  sentBox: {
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  sentTitle: {
    fontSize: 18,
    fontWeight: "800",
  },
  sentBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
});
