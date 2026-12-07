import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandEmblem } from "@/components/ui/BrandEmblem";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { loginSchema } from "@/lib/validations";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { SPACING } from "@/theme/tokens";

export default function LoginScreen() {
  const { colors } = useTheme();
  const { signIn } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>(
    {}
  );

  const handleLogin = async () => {
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const nextErrors: { email?: string; password?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "email") nextErrors.email = issue.message;
        if (issue.path[0] === "password") nextErrors.password = issue.message;
      }
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const res = await signIn(parsed.data.email, parsed.data.password);
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      showToast("As-salāmu ʿalaykum — welcome back.", "success");
      router.replace("/(tabs)");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenWrapper keyboardAvoiding>
      <PageHeader
        showBack
        eyebrow="Member Portal"
        title="Member Sign In"
        subtitle="Sign in with your existing Rijāl al-Fajr Kashmir account."
      />

      <GlassCard variant="glass" padding="lg" style={styles.card}>
        <View style={styles.brandRow}>
          <BrandEmblem size={48} variant="badge" />
          <View style={styles.brandText}>
            <Text style={[styles.brandTitle, { color: colors.heading }]}>
              Rijāl al-Fajr Kashmir
            </Text>
            <Text style={[styles.brandSub, { color: colors.textMuted }]}>
              Masjid-centered Fajr & community platform
            </Text>
          </View>
        </View>

        <View style={styles.form}>
          <Input
            label="Email address"
            placeholder="member@example.com"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            error={errors.email}
          />
          <Input
            label="Password"
            placeholder="Enter your password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="password"
            error={errors.password}
          />

          <Pressable
            onPress={() => router.push("/(auth)/forgot-password")}
            hitSlop={8}
            accessibilityRole="button"
            style={styles.forgotLink}
          >
            <Text style={[styles.linkText, { color: colors.primary }]}>
              Forgot your password?
            </Text>
          </Pressable>

          <Button
            title="Sign In"
            onPress={handleLogin}
            loading={submitting}
            loadingLabel="Signing in..."
            fullWidth
            size="lg"
          />
        </View>
      </GlassCard>

      <View style={styles.footerRow}>
        <Text style={[styles.footerMuted, { color: colors.textMuted }]}>
          New to Rijāl al-Fajr?
        </Text>
        <Pressable
          onPress={() => router.replace("/(auth)/signup")}
          hitSlop={8}
          accessibilityRole="button"
          style={styles.inlineLinkBtn}
        >
          <Text style={[styles.linkText, { color: colors.primary }]}>
            Create member account
          </Text>
        </Pressable>
      </View>
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: SPACING.xl,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  brandText: {
    flex: 1,
    gap: 2,
  },
  brandTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  brandSub: {
    fontSize: 13,
  },
  form: {
    gap: SPACING.md,
  },
  forgotLink: {
    alignSelf: "flex-end",
    minHeight: 36,
    justifyContent: "center",
    paddingVertical: 4,
  },
  inlineLinkBtn: {
    minHeight: 36,
    justifyContent: "center",
  },
  linkText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  footerRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: SPACING.xs + 2,
    marginTop: SPACING.xl,
  },
  footerMuted: {
    fontSize: 14,
  },
});
