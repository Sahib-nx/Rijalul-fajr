import React, { useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { AuthRequiredCard, LoadingBlock } from "@/components/ui/StateViews";
import {
  useCancelJoinRequestMutation,
  useMasjids,
  useSubmitJoinRequestMutation,
  useUserMemberships,
} from "@/hooks/useSupabaseQueries";
import { KASHMIR_DISTRICTS } from "@/lib/constants";
import { getErrorMessage } from "@/lib/format";
import { joinRequestSchema } from "@/lib/validations";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";

const REQUEST_TYPES = [
  { value: "general_member", label: "Community Member" },
  { value: "volunteer", label: "Masjid Volunteer" },
  { value: "parent_guardian", label: "Parent / Guardian Enrolling Youth" },
];

const DISTRICT_OPTIONS = KASHMIR_DISTRICTS.map((d) => ({
  value: d,
  label: d,
}));

export default function JoinMasjidScreen() {
  const params = useLocalSearchParams<{ chapterId?: string }>();
  const { colors } = useTheme();
  const { user, profile, isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  const masjidsQuery = useMasjids();
  const membershipsQuery = useUserMemberships();
  const submitJoin = useSubmitJoinRequestMutation();
  const cancelJoin = useCancelJoinRequestMutation();

  const [requestType, setRequestType] = useState("general_member");
  const [applicantNameDraft, setApplicantNameDraft] = useState<string | null>(
    null
  );
  const [emailDraft, setEmailDraft] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [districtDraft, setDistrictDraft] = useState<string | null>(null);
  const [areaDraft, setAreaDraft] = useState<string | null>(null);
  const [chapterId, setChapterId] = useState(
    typeof params.chapterId === "string" ? params.chapterId : ""
  );
  const [guardianRelationship, setGuardianRelationship] = useState("");
  const [guardianConsent, setGuardianConsent] = useState(false);
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const applicantName = applicantNameDraft ?? profile?.display_name ?? "";
  const email = emailDraft ?? user?.email ?? "";
  const district = districtDraft ?? profile?.district ?? "";
  const area = areaDraft ?? profile?.area ?? "";

  const masjidOptions = useMemo(
    () => [
      { value: "", label: "Let coordinators assign nearest Masjid" },
      ...(masjidsQuery.data ?? []).map((m) => ({
        value: m.id,
        label: m.name,
        subtitle: `${m.area}, ${m.district}`,
      })),
    ],
    [masjidsQuery.data]
  );

  if (!isAuthenticated) {
    return (
      <ScreenWrapper>
        <PageHeader showBack title="Join a Local Masjid" />
        <AuthRequiredCard message="Sign in first so your Masjid membership request links directly to your account." />
      </ScreenWrapper>
    );
  }

  const currentMembership = membershipsQuery.data?.memberships[0] ?? null;
  const pendingRequest =
    membershipsQuery.data?.joinRequests.find((r) => r.status === "pending") ??
    null;

  const handleSubmit = async () => {
    const parsed = joinRequestSchema.safeParse({
      requestType,
      applicantName,
      email,
      phone,
      district,
      area,
      chapterId,
      guardianRelationship:
        requestType === "parent_guardian" ? guardianRelationship : undefined,
      guardianConsent:
        requestType === "parent_guardian" ? guardianConsent : false,
      notes,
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
    try {
      const res = await submitJoin.mutateAsync(parsed.data);
      showToast(res.message, "success");
      router.replace("/(tabs)/profile");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <ScreenWrapper keyboardAvoiding>
      <PageHeader
        showBack
        eyebrow="Masjid Membership"
        title="Join Local Masjid"
        subtitle="Each member belongs to one local Masjid at a time."
      />

      {membershipsQuery.isLoading ? (
        <LoadingBlock label="Checking your Masjid membership..." />
      ) : currentMembership?.chapter ? (
        <GlassCard variant="glass" padding="lg" style={styles.statusCard}>
          <Badge label="Active Membership" tone="success" />
          <Text style={[styles.statusTitle, { color: colors.textPrimary }]}>
            You belong to {currentMembership.chapter.name}
          </Text>
          <Text style={[styles.statusBody, { color: colors.textMuted }]}>
            Rijāl al-Fajr Kashmir enforces one active Masjid per member. To
            switch Masjids, leave your current Masjid in Profile first.
          </Text>
          <Button
            title="View Masjid"
            onPress={() =>
              router.push(`/masjids/${currentMembership.chapter!.slug}`)
            }
          />
        </GlassCard>
      ) : pendingRequest ? (
        <GlassCard variant="glass" padding="lg" style={styles.statusCard}>
          <Badge label="Request Pending Review" tone="warning" />
          <Text style={[styles.statusTitle, { color: colors.textPrimary }]}>
            Request already under review
          </Text>
          <Text style={[styles.statusBody, { color: colors.textMuted }]}>
            Submitted for {pendingRequest.area}, {pendingRequest.district}. You
            can cancel it below if you wish to submit a different request.
          </Text>
          <Button
            title="Cancel Pending Request"
            variant="danger"
            loading={cancelJoin.isPending}
            onPress={() => {
              Alert.alert(
                "Cancel Join Request",
                `Cancel your pending request for ${pendingRequest.area}, ${pendingRequest.district}?`,
                [
                  { text: "Keep Request", style: "cancel" },
                  {
                    text: "Cancel Request",
                    style: "destructive",
                    onPress: async () => {
                      try {
                        await cancelJoin.mutateAsync(pendingRequest.id);
                        showToast("Request cancelled.", "info");
                      } catch (err) {
                        showToast(getErrorMessage(err), "error");
                      }
                    },
                  },
                ]
              );
            }}
          />
        </GlassCard>
      ) : (
        <GlassCard variant="elevated" padding="lg" style={styles.formCard}>
          <PickerField
            label="Request Type"
            value={requestType}
            options={REQUEST_TYPES}
            onChange={setRequestType}
          />
          <Input
            label="Your Name"
            value={applicantName}
            onChangeText={setApplicantNameDraft}
            error={errors.applicantName}
          />
          <Input
            label="Email"
            value={email}
            onChangeText={setEmailDraft}
            autoCapitalize="none"
            keyboardType="email-address"
            error={errors.email}
          />
          <Input
            label="Phone (optional)"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            error={errors.phone}
          />
          <PickerField
            label="Kashmir District"
            placeholder="Select district"
            value={district}
            options={DISTRICT_OPTIONS}
            onChange={setDistrictDraft}
            error={errors.district}
          />
          <Input
            label="Town / Locality / Mohalla"
            placeholder="e.g. Bemina, Hazratbal, Sopore..."
            value={area}
            onChangeText={setAreaDraft}
            error={errors.area}
          />
          <PickerField
            label="Preferred Approved Masjid"
            value={chapterId}
            options={masjidOptions}
            onChange={setChapterId}
          />

          {requestType === "parent_guardian" ? (
            <View
              style={[
                styles.guardianBox,
                {
                  backgroundColor: colors.surfaceMuted,
                  borderColor: colors.borderStrong,
                },
              ]}
            >
              <Input
                label="Relationship to Youth"
                placeholder="e.g. Father, Mother, Legal Guardian"
                value={guardianRelationship}
                onChangeText={setGuardianRelationship}
              />
              <Pressable
                onPress={() => setGuardianConsent((v) => !v)}
                accessibilityRole="switch"
                accessibilityState={{ checked: guardianConsent }}
                accessibilityLabel="Confirm parent or legal guardian consent"
                style={styles.consentRow}
              >
                <Switch
                  value={guardianConsent}
                  onValueChange={setGuardianConsent}
                  trackColor={{
                    false: colors.borderStrong,
                    true: colors.primary,
                  }}
                  thumbColor={colors.switchThumb}
                />
                <Text
                  style={[styles.consentText, { color: colors.textPrimary }]}
                >
                  I confirm I am the parent or legal guardian submitting this
                  membership enquiry.
                </Text>
              </Pressable>
              {errors.guardianConsent ? (
                <Text style={[styles.errText, { color: colors.danger }]}>
                  {errors.guardianConsent}
                </Text>
              ) : null}
            </View>
          ) : null}

          <Input
            label="Notes for Masjid Coordinator (optional)"
            placeholder="Share how you'd like to participate..."
            value={notes}
            onChangeText={setNotes}
            multiline
          />

          <Button
            title="Submit Join Request"
            onPress={handleSubmit}
            loading={submitJoin.isPending}
            loadingLabel="Submitting request..."
            fullWidth
            size="lg"
          />
        </GlassCard>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  statusCard: {
    gap: SPACING.md,
  },
  statusTitle: {
    fontSize: 18,
    fontWeight: "800",
  },
  statusBody: {
    fontSize: 14,
    lineHeight: 20,
  },
  formCard: {
    gap: SPACING.md,
  },
  guardianBox: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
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
});
