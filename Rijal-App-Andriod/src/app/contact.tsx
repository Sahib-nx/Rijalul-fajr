import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { CheckCircle2, Mail, MapPin, ShieldCheck } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { submitContactMessageApi } from "@/lib/api-client";
import { KASHMIR_DISTRICTS } from "@/lib/constants";
import { getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { SPACING } from "@/theme/tokens";

const DISTRICT_OPTIONS = [
  { value: "", label: "Select district (optional)" },
  ...KASHMIR_DISTRICTS.map((d) => ({ value: d, label: d })),
];

function createUuidLike(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export default function ContactScreen() {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const startedAtRef = useRef<number>(0);
  const idempotencyRef = useRef<string>("");

  useEffect(() => {
    startedAtRef.current = Date.now();
    idempotencyRef.current = createUuidLike();
  }, []);

  const [senderNameDraft, setSenderNameDraft] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState<string | null>(null);
  const [districtDraft, setDistrictDraft] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [receipt, setReceipt] = useState<{
    message: string;
    referenceId?: string;
  } | null>(null);

  const senderName = senderNameDraft ?? profile?.display_name ?? "";
  const email = emailDraft ?? user?.email ?? "";
  const district = districtDraft ?? profile?.district ?? "";

  const handleSubmit = async () => {
    const nextErrors: Record<string, string> = {};
    if (senderName.trim().length < 2) {
      nextErrors.senderName = "Please enter your full name.";
    }
    if (!email.trim().includes("@")) {
      nextErrors.email = "Please enter a valid email address.";
    }
    if (subject.trim().length < 3) {
      nextErrors.subject = "Subject must be at least 3 characters.";
    }
    if (message.trim().length < 10) {
      nextErrors.message = "Message must be at least 10 characters.";
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      showToast("Please check the highlighted fields.", "error");
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const res = await submitContactMessageApi({
        senderName: senderName.trim(),
        email: email.trim(),
        district: district || undefined,
        subject: subject.trim(),
        message: message.trim(),
        idempotencyKey: idempotencyRef.current || createUuidLike(),
        formStartedAt: startedAtRef.current || Date.now() - 5000,
      });

      setReceipt({
        message:
          res.success ||
          "Thank you for reaching out. A coordinator will respond to your email.",
        referenceId: res.referenceId,
      });
      setSubject("");
      setMessage("");
      startedAtRef.current = Date.now();
      idempotencyRef.current = createUuidLike();
      showToast("Contact message delivered.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenWrapper keyboardAvoiding>
      <PageHeader
        showBack
        eyebrow="Support & Safeguarding"
        title="Contact Coordinators"
        subtitle="General enquiries, safeguarding, or Masjid coordination"
      />

      <View style={styles.infoGrid}>
        <GlassCard padding="sm" style={styles.infoTile}>
          <MapPin size={16} color={colors.gold} />
          <Text style={[styles.infoTitle, { color: colors.textPrimary }]}>
            Kashmir Valley
          </Text>
          <Text style={[styles.infoSub, { color: colors.textMuted }]}>
            All 10 districts covered
          </Text>
        </GlassCard>
        <GlassCard padding="sm" style={styles.infoTile}>
          <ShieldCheck size={16} color={colors.primary} />
          <Text style={[styles.infoTitle, { color: colors.textPrimary }]}>
            Safeguarding
          </Text>
          <Text style={[styles.infoSub, { color: colors.textMuted }]}>
            Reviewed by moderators
          </Text>
        </GlassCard>
      </View>

      {receipt ? (
        <GlassCard variant="accent" padding="lg" style={styles.receiptCard}>
          <View style={styles.receiptRow}>
            <CheckCircle2 size={22} color={colors.primary} />
            <Text style={[styles.receiptTitle, { color: colors.textPrimary }]}>
              Message Received
            </Text>
          </View>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            {receipt.message}
          </Text>
          {receipt.referenceId ? (
            <Text style={[styles.refText, { color: colors.textMuted }]}>
              Reference ID: {receipt.referenceId}
            </Text>
          ) : null}
          <Button
            title="Send Another Message"
            variant="outline"
            size="sm"
            onPress={() => setReceipt(null)}
          />
        </GlassCard>
      ) : (
        <GlassCard variant="elevated" padding="lg" style={styles.formCard}>
          <Input
            label="Your Name"
            placeholder="Full name"
            value={senderName}
            onChangeText={setSenderNameDraft}
            error={errors.senderName}
          />
          <Input
            label="Email Address"
            placeholder="you@example.com"
            value={email}
            onChangeText={setEmailDraft}
            keyboardType="email-address"
            autoCapitalize="none"
            error={errors.email}
          />
          <PickerField
            label="District"
            value={district}
            options={DISTRICT_OPTIONS}
            onChange={setDistrictDraft}
            modalTitle="Select Kashmir District"
          />
          <Input
            label="Subject"
            placeholder="How can we help?"
            value={subject}
            onChangeText={setSubject}
            error={errors.subject}
          />
          <Input
            label="Message"
            placeholder="Share your question, feedback, or safeguarding concern (min 10 chars)..."
            value={message}
            onChangeText={setMessage}
            multiline
            maxLength={3000}
            error={errors.message}
          />
          <Button
            title="Send Message"
            onPress={handleSubmit}
            loading={submitting}
            loadingLabel="Sending message..."
            leftIcon={<Mail size={18} color={colors.textInverse} />}
            fullWidth
            size="lg"
          />
        </GlassCard>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  infoGrid: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  infoTile: {
    flex: 1,
    gap: 4,
  },
  infoTitle: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  infoSub: {
    fontSize: 12,
  },
  receiptCard: {
    gap: SPACING.sm,
  },
  receiptRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  receiptTitle: {
    fontSize: 16,
    fontWeight: "800",
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
  },
  refText: {
    fontSize: 12,
    fontWeight: "600",
  },
  formCard: {
    gap: SPACING.md,
  },
});
