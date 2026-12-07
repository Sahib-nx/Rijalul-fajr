import React, { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Calendar, Clock, MapPin } from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import {
  ErrorState,
  LoadingBlock,
  NotFoundState,
} from "@/components/ui/StateViews";
import {
  useEventDetail,
  useRegisterEventMutation,
} from "@/hooks/useSupabaseQueries";
import {
  formatEventDate,
  formatEventTime,
  getErrorMessage,
} from "@/lib/format";
import { eventRegistrationSchema } from "@/lib/validations";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { RADII, SPACING } from "@/theme/tokens";

const PARTICIPANT_TYPES = [
  { value: "adult", label: "Adult Participant" },
  { value: "parent_for_minor", label: "Parent / Guardian Registering a Minor" },
];

export default function EventDetailScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const eventSlug = typeof slug === "string" ? slug : "";
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const detailQuery = useEventDetail(eventSlug);
  const registerMutation = useRegisterEventMutation();

  const [registrantNameDraft, setRegistrantNameDraft] = useState<string | null>(
    null
  );
  const [registrantEmailDraft, setRegistrantEmailDraft] = useState<
    string | null
  >(null);
  const [participantType, setParticipantType] = useState<
    "adult" | "parent_for_minor"
  >("adult");
  const [guardianConfirmed, setGuardianConfirmed] = useState(false);
  const [notes, setNotes] = useState("");
  const [registered, setRegistered] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const registrantName = registrantNameDraft ?? profile?.display_name ?? "";
  const registrantEmail = registrantEmailDraft ?? user?.email ?? "";

  const ev = detailQuery.data;

  const handleRegister = async () => {
    if (!ev) return;
    const parsed = eventRegistrationSchema.safeParse({
      eventId: ev.id,
      registrantName,
      registrantEmail,
      participantType,
      guardianConfirmed:
        participantType === "parent_for_minor" ? guardianConfirmed : false,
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
      await registerMutation.mutateAsync(parsed.data);
      setRegistered(true);
      showToast("Registration recorded.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <ScreenWrapper
      keyboardAvoiding
      onRefresh={() => detailQuery.refetch()}
      refreshing={detailQuery.isRefetching}
    >
      <PageHeader
        showBack
        eyebrow="Community Gathering"
        title={ev?.title ?? "Event Details"}
      />

      {detailQuery.isLoading ? (
        <LoadingBlock label="Loading event details..." />
      ) : detailQuery.isError ? (
        <ErrorState
          error={detailQuery.error}
          onRetry={() => detailQuery.refetch()}
        />
      ) : !ev ? (
        <NotFoundState
          title="Event not found"
          message="This gathering may have concluded, been cancelled, or the link is outdated."
        />
      ) : (
        <View style={styles.stack}>
          <GlassCard variant="glass" padding="lg" style={styles.card}>
            <View style={styles.badgeRow}>
              <Badge label={formatEventDate(ev.starts_at)} tone="gold" />
              {ev.chapter ? (
                <Badge label={ev.chapter.name} tone="primary" />
              ) : null}
            </View>

            <View style={styles.infoRow}>
              <Calendar size={16} color={colors.primary} />
              <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                {formatEventDate(ev.starts_at)}
              </Text>
            </View>
            <View style={styles.infoRow}>
              <Clock size={16} color={colors.primary} />
              <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                {formatEventTime(ev.starts_at)}
                {ev.ends_at ? ` – ${formatEventTime(ev.ends_at)}` : ""}
              </Text>
            </View>
            <View style={styles.infoRow}>
              <MapPin size={16} color={colors.primary} />
              <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                {ev.location_summary}
              </Text>
            </View>

            <Text style={[styles.summary, { color: colors.textPrimary }]}>
              {ev.summary}
            </Text>
            <Text style={[styles.description, { color: colors.textMuted }]}>
              {ev.description}
            </Text>
          </GlassCard>

          {ev.registration_required ? (
            <GlassCard variant="surface" padding="lg" style={styles.card}>
              <Text style={[styles.regTitle, { color: colors.textPrimary }]}>
                Event Registration
              </Text>

              {registered ? (
                <View style={styles.doneBox}>
                  <Badge label="Registered" tone="success" />
                  <Text style={[styles.description, { color: colors.textMuted }]}>
                    Your registration has been recorded. Look out for Masjid
                    coordinator updates prior to the gathering.
                  </Text>
                </View>
              ) : (
                <View style={styles.form}>
                  <Input
                    label="Participant / Registrant Name"
                    value={registrantName}
                    onChangeText={setRegistrantNameDraft}
                    error={errors.registrantName}
                  />
                  <Input
                    label="Email Address"
                    value={registrantEmail}
                    onChangeText={setRegistrantEmailDraft}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    error={errors.registrantEmail}
                  />
                  <PickerField
                    label="Registration Type"
                    value={participantType}
                    options={PARTICIPANT_TYPES}
                    onChange={(v) =>
                      setParticipantType(v as "adult" | "parent_for_minor")
                    }
                  />

                  {participantType === "parent_for_minor" ? (
                    <Pressable
                      onPress={() => setGuardianConfirmed((v) => !v)}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: guardianConfirmed }}
                      accessibilityLabel="Confirm parent or guardian consent for minor attendance"
                      style={[
                        styles.guardianBox,
                        {
                          backgroundColor: colors.surfaceMuted,
                          borderColor: colors.borderStrong,
                        },
                      ]}
                    >
                      <Switch
                        value={guardianConfirmed}
                        onValueChange={setGuardianConfirmed}
                        trackColor={{
                          false: colors.borderStrong,
                          true: colors.primary,
                        }}
                        thumbColor={colors.switchThumb}
                      />
                      <Text
                        style={[
                          styles.consentText,
                          { color: colors.textPrimary },
                        ]}
                      >
                        I confirm parent/guardian consent for this minor&apos;s
                        attendance.
                      </Text>
                    </Pressable>
                  ) : null}
                  {errors.guardianConfirmed ? (
                    <Text style={[styles.errText, { color: colors.danger }]}>
                      {errors.guardianConfirmed}
                    </Text>
                  ) : null}

                  <Input
                    label="Notes (optional)"
                    value={notes}
                    onChangeText={setNotes}
                    multiline
                  />

                  <Button
                    title="Complete Registration"
                    onPress={handleRegister}
                    loading={registerMutation.isPending}
                    loadingLabel="Submitting registration..."
                    fullWidth
                    size="lg"
                  />
                </View>
              )}
            </GlassCard>
          ) : null}
        </View>
      )}
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: SPACING.md,
  },
  card: {
    gap: SPACING.md,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  infoText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "600",
  },
  summary: {
    fontSize: 15.5,
    fontWeight: "700",
    lineHeight: 22,
  },
  description: {
    fontSize: 14,
    lineHeight: 21,
  },
  regTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  doneBox: {
    gap: SPACING.sm,
  },
  form: {
    gap: SPACING.md,
  },
  guardianBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: SPACING.md,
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
