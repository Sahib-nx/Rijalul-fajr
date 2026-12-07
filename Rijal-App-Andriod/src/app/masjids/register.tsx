import React, { useState } from "react";
import { Pressable, StyleSheet, Switch, Text } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, Lock } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { AuthRequiredCard } from "@/components/ui/StateViews";
import { submitMasjidRegistrationApi } from "@/lib/api-client";
import { KASHMIR_DISTRICTS } from "@/lib/constants";
import { getErrorMessage } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { SPACING } from "@/theme/tokens";

const DISTRICT_PICKER = KASHMIR_DISTRICTS.map((d) => ({ value: d, label: d }));

export default function RegisterMasjidScreen() {
  const { colors } = useTheme();
  const { user, profile, isAuthenticated, isActiveMember } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();
  const qc = useQueryClient();

  const [masjidName, setMasjidName] = useState("");
  const [districtDraft, setDistrictDraft] = useState<string | null>(null);
  const [areaDraft, setAreaDraft] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [description, setDescription] = useState("");
  const [repNameDraft, setRepNameDraft] = useState<string | null>(null);
  const [representativePhone, setRepresentativePhone] = useState("");
  const [repEmailDraft, setRepEmailDraft] = useState<string | null>(null);
  const [authorizationConfirmed, setAuthorizationConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const district = districtDraft ?? profile?.district ?? "";
  const area = areaDraft ?? profile?.area ?? "";
  const representativeName = repNameDraft ?? profile?.display_name ?? "";
  const representativeEmail = repEmailDraft ?? user?.email ?? "";

  if (!isAuthenticated) {
    return (
      <ScreenWrapper>
        <PageHeader
        showBack
        eyebrow="Kashmir Directory"
        title="Register a Masjid"
      />
        <AuthRequiredCard message="Sign in with an active member account to register a local Masjid." />
      </ScreenWrapper>
    );
  }

  if (!isActiveMember) {
    return (
      <ScreenWrapper>
        <PageHeader
        showBack
        eyebrow="Kashmir Directory"
        title="Register a Masjid"
      />
        <GlassCard>
          <Text style={[styles.muted, { color: colors.textMuted }]}>
            Your account must be active before registering a Masjid.
          </Text>
        </GlassCard>
      </ScreenWrapper>
    );
  }

  const handleSubmit = async () => {
    if (masjidName.trim().length < 3) {
      showToast("Masjid name must be at least 3 characters.", "error");
      return;
    }
    if (!district) {
      showToast("Please select a district in Kashmir.", "error");
      return;
    }
    if (area.trim().length < 2) {
      showToast("Please enter the area or locality.", "error");
      return;
    }
    if (representativeName.trim().length < 2) {
      showToast("Representative name is required.", "error");
      return;
    }
    if (representativePhone.replace(/\D/g, "").length < 7) {
      showToast("Please enter a valid contact phone number.", "error");
      return;
    }
    if (!representativeEmail.includes("@")) {
      showToast("Please enter a valid representative email.", "error");
      return;
    }
    if (!authorizationConfirmed) {
      showToast(
        "Please confirm authorization to submit this Masjid registration.",
        "error"
      );
      return;
    }

    setSubmitting(true);
    try {
      await submitMasjidRegistrationApi({
        masjidName: masjidName.trim(),
        district,
        area: area.trim(),
        address: address.trim(),
        landmark: landmark.trim(),
        description: description.trim(),
        representativeName: representativeName.trim(),
        representativePhone: representativePhone.trim(),
        representativeEmail: representativeEmail.trim(),
        authorizationConfirmed,
      });
      qc.invalidateQueries({ queryKey: ["masjids"] });
      showToast(
        "Masjid registration submitted for administrator review.",
        "success"
      );
      router.replace("/masjids");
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
        eyebrow="Kashmir Directory"
        title="Register a Masjid"
        subtitle="Submit a neighbourhood Masjid for directory verification"
      />

      <GlassCard variant="surface" padding="sm" style={styles.privacyBanner}>
        <Lock size={15} color={colors.gold} />
        <Text style={[styles.privacyText, { color: colors.textSecondary }]}>
          Representative contact details remain private for moderator/admin
          verification only.
        </Text>
      </GlassCard>

      <GlassCard variant="elevated" padding="lg" style={styles.formCard}>
        <Input
          label="Masjid Name"
          placeholder="e.g. Jamia Masjid Khanyar"
          value={masjidName}
          onChangeText={setMasjidName}
        />
        <PickerField
          label="District"
          placeholder="Select Kashmir district"
          value={district}
          options={DISTRICT_PICKER}
          onChange={setDistrictDraft}
          modalTitle="Choose District"
        />
        <Input
          label="Area / Locality"
          placeholder="Neighbourhood or village"
          value={area}
          onChangeText={setAreaDraft}
        />
        <Input
          label="Street Address (Optional)"
          placeholder="Full address"
          value={address}
          onChangeText={setAddress}
        />
        <Input
          label="Nearby Landmark (Optional)"
          placeholder="e.g. Near Main Chowk"
          value={landmark}
          onChangeText={setLandmark}
        />
        <Input
          label="About this Masjid Community (Optional)"
          placeholder="Fajr gathering details, youth circle, timings..."
          value={description}
          onChangeText={setDescription}
          multiline
        />

        <Text style={[styles.dividerTitle, { color: colors.textPrimary }]}>
          Private Representative Verification
        </Text>

        <Input
          label="Representative Full Name"
          value={representativeName}
          onChangeText={setRepNameDraft}
        />
        <Input
          label="Representative Phone"
          placeholder="+91..."
          value={representativePhone}
          onChangeText={setRepresentativePhone}
          keyboardType="phone-pad"
        />
        <Input
          label="Representative Email"
          value={representativeEmail}
          onChangeText={setRepEmailDraft}
          keyboardType="email-address"
          autoCapitalize="none"
        />

        <Pressable
          onPress={() => setAuthorizationConfirmed((v) => !v)}
          accessibilityRole="switch"
          accessibilityState={{ checked: authorizationConfirmed }}
          accessibilityLabel="Confirm Masjid authorization"
          style={styles.switchRow}
        >
          <Switch
            value={authorizationConfirmed}
            onValueChange={setAuthorizationConfirmed}
            trackColor={{ false: colors.borderStrong, true: colors.primary }}
            thumbColor={colors.switchThumb}
          />
          <Text style={[styles.switchLabel, { color: colors.textPrimary }]}>
            I confirm I am authorised by the local Masjid committee or have
            permission to submit this listing.
          </Text>
        </Pressable>

        <Button
          title="Submit Masjid Registration"
          onPress={handleSubmit}
          loading={submitting}
          loadingLabel="Submitting registration..."
          leftIcon={<Building2 size={18} color={colors.textInverse} />}
          fullWidth
          size="lg"
        />
      </GlassCard>
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  privacyBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  privacyText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
  formCard: {
    gap: SPACING.md,
  },
  dividerTitle: {
    fontSize: 15,
    fontWeight: "800",
    marginTop: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    marginVertical: SPACING.sm,
  },
  switchLabel: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
  },
  muted: {
    fontSize: 13.5,
  },
});
