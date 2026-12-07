import React, { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { ShieldCheck } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { KASHMIR_DISTRICTS } from "@/lib/constants";
import { signupSchema } from "@/lib/validations";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";

const DISTRICT_OPTIONS = KASHMIR_DISTRICTS.map((d) => ({
  value: d,
  label: d,
}));

export default function SignupScreen() {
  const { colors } = useTheme();
  const { signUp } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [district, setDistrict] = useState("");
  const [isMinorManaged, setIsMinorManaged] = useState(false);
  const [guardianName, setGuardianName] = useState("");
  const [guardianConsentConfirmed, setGuardianConsentConfirmed] =
    useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const handleSignup = async () => {
    const parsed = signupSchema.safeParse({
      displayName,
      email,
      password,
      district,
      isMinorManaged,
      guardianName: isMinorManaged ? guardianName : undefined,
      guardianConsentConfirmed: isMinorManaged
        ? guardianConsentConfirmed
        : false,
    });

    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const res = await signUp(parsed.data);
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      if (res.needsEmailConfirmation) {
        setVerificationSent(true);
        showToast("Check your email to confirm your account.", "info");
      } else {
        showToast("Welcome to Rijāl al-Fajr Kashmir.", "success");
        router.replace("/(tabs)");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (verificationSent) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Verify Your Email" />
        <GlassCard variant="elevated" padding="lg" style={styles.card}>
          <View style={styles.verifyBox}>
            <ShieldCheck size={34} color={colors.success} />
            <Text style={[styles.verifyTitle, { color: colors.textPrimary }]}>
              Confirmation link sent
            </Text>
            <Text style={[styles.verifyBody, { color: colors.textMuted }]}>
              We sent a verification email to {email.trim()}. Once confirmed,
              sign in here or on the website using the same account.
            </Text>
            <Button
              title="Go to Sign In"
              onPress={() => router.replace("/(auth)/login")}
              fullWidth
            />
          </View>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  return (
    <ScreenWrapper keyboardAvoiding>
      <PageHeader
        showBack
        eyebrow="Member Onboarding"
        title="Create Member Account"
        subtitle="One unified account across Rijāl al-Fajr website and Android."
      />

      <GlassCard variant="glass" padding="lg" style={styles.card}>
        <View style={styles.form}>
          <Input
            label="Full name or display name"
            placeholder="e.g. Bilal Ahmad"
            value={displayName}
            onChangeText={setDisplayName}
            error={errors.displayName}
          />
          <Input
            label="Email address"
            placeholder="member@example.com"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            error={errors.email}
          />
          <Input
            label="Password"
            placeholder="At least 8 characters with letters & numbers"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            error={errors.password}
          />
          <PickerField
            label="Kashmir District"
            placeholder="Select your district"
            value={district}
            options={DISTRICT_OPTIONS}
            onChange={setDistrict}
            error={errors.district}
            modalTitle="Select Kashmir District"
          />

          <View
            style={[
              styles.safeguardingBox,
              {
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Pressable
              onPress={() => setIsMinorManaged((v) => !v)}
              accessibilityRole="switch"
              accessibilityState={{ checked: isMinorManaged }}
              accessibilityLabel="Youth or minor-managed account"
              style={styles.switchRow}
            >
              <View style={styles.switchCopy}>
                <Text
                  style={[styles.switchTitle, { color: colors.textPrimary }]}
                >
                  Youth / Minor-Managed Account
                </Text>
                <Text style={[styles.switchSub, { color: colors.textMuted }]}>
                  Enable if registering under parent or guardian supervision.
                </Text>
              </View>
              <Switch
                value={isMinorManaged}
                onValueChange={setIsMinorManaged}
                trackColor={{
                  false: colors.borderStrong,
                  true: colors.primary,
                }}
                thumbColor={colors.switchThumb}
              />
            </Pressable>

            {isMinorManaged ? (
              <View style={styles.guardianFields}>
                <Input
                  label="Parent / Guardian Full Name"
                  placeholder="Full legal name of parent or guardian"
                  value={guardianName}
                  onChangeText={setGuardianName}
                  error={errors.guardianName}
                />
                <Pressable
                  onPress={() => setGuardianConsentConfirmed((v) => !v)}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: guardianConsentConfirmed }}
                  accessibilityLabel="Confirm parent or guardian consent"
                  style={styles.consentRow}
                >
                  <Switch
                    value={guardianConsentConfirmed}
                    onValueChange={setGuardianConsentConfirmed}
                    trackColor={{
                      false: colors.borderStrong,
                      true: colors.primary,
                    }}
                    thumbColor={colors.switchThumb}
                  />
                  <Text
                    style={[styles.consentText, { color: colors.textPrimary }]}
                  >
                    I am the parent/legal guardian or have obtained explicit
                    guardian consent for this account.
                  </Text>
                </Pressable>
                {errors.guardianConsentConfirmed ? (
                  <Text style={[styles.errText, { color: colors.danger }]}>
                    {errors.guardianConsentConfirmed}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>

          <Button
            title="Create Account"
            onPress={handleSignup}
            loading={submitting}
            loadingLabel="Creating account..."
            fullWidth
            size="lg"
          />
        </View>
      </GlassCard>

      <View style={styles.footerRow}>
        <Text style={[styles.footerMuted, { color: colors.textMuted }]}>
          Already have an account?
        </Text>
        <Pressable
          onPress={() => router.replace("/(auth)/login")}
          hitSlop={8}
          accessibilityRole="button"
          style={{ minHeight: 36, justifyContent: "center" }}
        >
          <Text style={[styles.linkText, { color: colors.primary }]}>
            Sign in
          </Text>
        </Pressable>
      </View>
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: SPACING.lg,
  },
  form: {
    gap: SPACING.md,
  },
  safeguardingBox: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  switchSub: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  guardianFields: {
    gap: SPACING.md,
  },
  consentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
  },
  consentText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
  errText: {
    fontSize: 12,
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
  linkText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  verifyBox: {
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: SPACING.md,
  },
  verifyTitle: {
    fontSize: 18,
    fontWeight: "800",
  },
  verifyBody: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },
});
