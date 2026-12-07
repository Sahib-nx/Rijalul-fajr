import React, { useState } from "react";
import { Alert, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  ArrowDownToLine,
  Bell,
  BookOpen,
  Calendar,
  Compass,
  EyeOff,
  Flame,
  Info,
  KeyRound,
  LayoutGrid,
  LogOut,
  Mail,
  Moon,
  Smartphone,
  Sparkles,
  Sun,
  Sunrise,
} from "lucide-react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { PickerField } from "@/components/ui/PickerField";
import { QuickActionsSheet } from "@/components/ui/QuickActionsSheet";
import { ScreenWrapper } from "@/components/ui/ScreenWrapper";
import { AuthRequiredCard } from "@/components/ui/StateViews";
import {
  useCancelJoinRequestMutation,
  useLeaveMasjidMutation,
  useUpdateProfileMutation,
  useUserMemberships,
} from "@/hooks/useSupabaseQueries";
import { KASHMIR_DISTRICTS } from "@/lib/constants";
import { formatRoleLabel, getErrorMessage } from "@/lib/format";
import type {
  KashmirDistrictName,
  PrayerCalcMethodId,
} from "@/lib/islamic-time";
import { profileUpdateSchema } from "@/lib/validations";
import { useApkUpdate } from "@/providers/ApkUpdateProvider";
import { useAuth } from "@/providers/AuthProvider";
import { usePushNotifications } from "@/providers/PushNotificationProvider";
import { type ThemeMode, useTheme } from "@/providers/ThemeProvider";
import { useToast } from "@/providers/ToastProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

const DISTRICT_OPTIONS = [
  { value: "", label: "Not specified" },
  ...KASHMIR_DISTRICTS.map((d) => ({ value: d, label: d })),
];

const PRAYER_DISTRICT_OPTIONS = KASHMIR_DISTRICTS.map((d) => ({
  value: d,
  label: `${d}, Kashmir`,
}));

const THEME_MODES: Array<{
  value: ThemeMode;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: "system", label: "System", Icon: Smartphone },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "auto_maghrib", label: "Maghrib Auto", Icon: Sunrise },
];

export default function SettingsScreen() {
  const {
    colors,
    mode,
    setMode,
    ambientGlow,
    setAmbientGlow,
    reducedTransparency,
    setReducedTransparency,
    fajrAlertsEnabled,
    setFajrAlertsEnabled,
    hijriOffsetDays,
    setHijriOffsetDays,
    prayerDistrict,
    setPrayerDistrict,
    prayerMethod,
    setPrayerMethod,
  } = useTheme();
  const { profile, isAuthenticated, signOut } = useAuth();
  const {
    status: pushStatus,
    isSyncing: pushSyncing,
    syncPushRegistration,
    openSystemSettings,
  } = usePushNotifications();
  const { showToast } = useToast();
  const {
    installedInfo,
    isChecking: apkUpdateChecking,
    isDownloading: apkUpdateDownloading,
    availableManifest,
    lastCheckStatus,
    lastCheckError,
    checkManually: checkForApkUpdatesManually,
    openPromptIfAvailable,
  } = useApkUpdate();
  const router = useRouter();

  const updateProfile = useUpdateProfileMutation();
  const membershipsQuery = useUserMemberships();
  const leaveMasjid = useLeaveMasjidMutation();
  const cancelJoinRequest = useCancelJoinRequestMutation();

  const [displayNameDraft, setDisplayNameDraft] = useState<string | null>(null);
  const [districtDraft, setDistrictDraft] = useState<string | null>(null);
  const [areaDraft, setAreaDraft] = useState<string | null>(null);
  const [bioDraft, setBioDraft] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [quickOpen, setQuickOpen] = useState(false);

  const displayName = displayNameDraft ?? profile?.display_name ?? "";
  const district = districtDraft ?? profile?.district ?? "";
  const area = areaDraft ?? profile?.area ?? "";
  const bio = bioDraft ?? profile?.bio ?? "";

  const membership = membershipsQuery.data?.memberships[0] ?? null;
  const pendingRequest =
    membershipsQuery.data?.joinRequests.find((r) => r.status === "pending") ??
    null;

  const handleSaveProfile = async () => {
    const parsed = profileUpdateSchema.safeParse({
      displayName,
      district,
      area,
      bio,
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
      await updateProfile.mutateAsync(parsed.data);
      showToast("Profile updated.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  return (
    <ScreenWrapper keyboardAvoiding>
      <PageHeader
        showBack
        eyebrow="Preferences"
        title="Settings"
        rightSlot={
          <Pressable
            onPress={() => setQuickOpen(true)}
            accessibilityLabel="Open Quick Actions Drawer"
            style={[
              styles.iconOrb,
              {
                backgroundColor: colors.glassBgElevated,
                borderColor: colors.border,
              },
            ]}
          >
            <LayoutGrid size={18} color={colors.primary} />
          </Pressable>
        }
      />

      {/* Appearance & Motion (Stitch #9) */}
      <Text
        style={[
          styles.groupEyebrow,
          { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
        ]}
      >
        APPEARANCE &amp; MOTION
      </Text>
      <GlassCard variant="elevated" padding="md" style={styles.card}>
        <Text
          style={[
            styles.subLabel,
            { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
          ]}
        >
          Theme Polarity
        </Text>
        <View style={styles.themeRow}>
          {THEME_MODES.map(({ value, label, Icon }) => {
            const active = mode === value;
            return (
              <Pressable
                key={value}
                onPress={() => void setMode(value)}
                style={[
                  styles.themeChip,
                  {
                    backgroundColor: active ? colors.primary : colors.surfaceLow,
                    borderColor: active ? colors.primary : colors.border,
                  },
                ]}
              >
                <Icon
                  size={14}
                  color={active ? colors.textInverse : colors.textPrimary}
                />
                <Text
                  style={[
                    styles.themeLabel,
                    {
                      color: active ? colors.textInverse : colors.textPrimary,
                      fontFamily: FONT_FAMILIES.bodyBold,
                    },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.switchRow, { borderTopColor: colors.border }]}>
          <Sparkles size={18} color={colors.primary} />
          <View style={styles.switchCopy}>
            <Text
              style={[
                styles.switchTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Living Ambient Glow
            </Text>
            <Text
              style={[
                styles.switchSub,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Gentle atmospheric dawn movement behind glass
            </Text>
          </View>
          <Switch
            value={ambientGlow}
            onValueChange={(v) => void setAmbientGlow(v)}
            accessibilityLabel="Living Ambient Glow"
            trackColor={{ false: colors.borderStrong, true: colors.primary }}
            thumbColor={colors.switchThumb}
          />
        </View>

        <View style={[styles.switchRow, { borderTopColor: colors.border }]}>
          <EyeOff size={18} color={colors.primary} />
          <View style={styles.switchCopy}>
            <Text
              style={[
                styles.switchTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Reduced Transparency
            </Text>
            <Text
              style={[
                styles.switchSub,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Solid high-contrast surfaces &amp; battery saver
            </Text>
          </View>
          <Switch
            value={reducedTransparency}
            onValueChange={(v) => void setReducedTransparency(v)}
            accessibilityLabel="Reduced Transparency"
            trackColor={{ false: colors.borderStrong, true: colors.primary }}
            thumbColor={colors.switchThumb}
          />
        </View>
      </GlassCard>

      {/* Prayer Times, Hijri Sighting & Privacy (Stitch #9) */}
      <Text
        style={[
          styles.groupEyebrow,
          { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
        ]}
      >
        PRAYER &amp; HIJRI CALIBRATION
      </Text>
      <GlassCard variant="surface" padding="md" style={styles.card}>
        <PickerField
          label="Default Prayer District"
          value={prayerDistrict}
          options={PRAYER_DISTRICT_OPTIONS}
          onChange={(d) => void setPrayerDistrict(d as KashmirDistrictName)}
          modalTitle="Kashmir District for Prayer Times"
        />

        <View style={styles.methodBlock}>
          <Text
            style={[
              styles.switchTitle,
              { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
            ]}
          >
            Calculation Method
          </Text>
          <View style={styles.themeRow}>
            {(["MWL", "Karachi"] as PrayerCalcMethodId[]).map((m) => {
              const active = prayerMethod === m;
              return (
                <Pressable
                  key={m}
                  onPress={() => void setPrayerMethod(m)}
                  style={[
                    styles.themeChip,
                    {
                      backgroundColor: active
                        ? colors.primary
                        : colors.surfaceLow,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.themeLabel,
                      {
                        color: active ? colors.textInverse : colors.textPrimary,
                        fontFamily: FONT_FAMILIES.bodyBold,
                      },
                    ]}
                  >
                    {m === "MWL" ? "Muslim World League" : "Karachi (18°)"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={[styles.switchRow, { borderTopColor: colors.border }]}>
          <View style={styles.switchCopy}>
            <Text
              style={[
                styles.switchTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Hijri Date Adjustment
            </Text>
            <Text
              style={[
                styles.switchSub,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Align with local Kashmir moon sighting ({hijriOffsetDays >= 0 ? `+${hijriOffsetDays}` : hijriOffsetDays}d)
            </Text>
          </View>
          <View style={styles.stepperRow}>
            <Pressable
              onPress={() => void setHijriOffsetDays(hijriOffsetDays - 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Decrease Hijri date offset"
              style={[
                styles.stepBtn,
                {
                  backgroundColor: colors.surfaceLow,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.stepTxt, { color: colors.textPrimary }]}>
                -
              </Text>
            </Pressable>
            <Text
              style={[
                styles.stepVal,
                { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
              ]}
            >
              {hijriOffsetDays >= 0 ? `+${hijriOffsetDays}d` : `${hijriOffsetDays}d`}
            </Text>
            <Pressable
              onPress={() => void setHijriOffsetDays(hijriOffsetDays + 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Increase Hijri date offset"
              style={[
                styles.stepBtn,
                {
                  backgroundColor: colors.surfaceLow,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.stepTxt, { color: colors.textPrimary }]}>
                +
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={[styles.switchRow, { borderTopColor: colors.border }]}>
          <Bell size={18} color={colors.primary} />
          <View style={styles.switchCopy}>
            <Text
              style={[
                styles.switchTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Fajr Readiness Preference
            </Text>
            <Text
              style={[
                styles.switchSub,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Highlight approaching Fajr banner in Home
            </Text>
          </View>
          <Switch
            value={fajrAlertsEnabled}
            onValueChange={(v) => void setFajrAlertsEnabled(v)}
            accessibilityLabel="Fajr Dawn Alerts"
            trackColor={{ false: colors.borderStrong, true: colors.primary }}
            thumbColor={colors.switchThumb}
          />
        </View>

        <View style={[styles.switchRow, { borderTopColor: colors.border }]}>
          <Bell size={18} color={colors.primary} />
          <View style={styles.switchCopy}>
            <Text
              style={[
                styles.switchTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Android Push Notifications
            </Text>
            <Text
              style={[
                styles.switchSub,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              {!isAuthenticated
                ? "Sign in to register this device for push alerts"
                : pushStatus === "granted"
                ? "Active for all comments, reactions, events, and notices"
                : pushStatus === "denied"
                ? "Notification permission denied on this device"
                : pushStatus === "expo_go"
                ? "Available on installed Android APK / EAS build"
                : pushStatus === "simulator"
                ? "Requires a physical Android device"
                : "Enable push delivery when the app is closed"}
            </Text>
          </View>
          {isAuthenticated && (
            <Button
              title={
                pushStatus === "denied"
                  ? "System Settings"
                  : pushStatus === "granted"
                  ? "Refresh"
                  : "Enable"
              }
              size="sm"
              variant={pushStatus === "granted" ? "secondary" : "primary"}
              loading={pushSyncing}
              onPress={() => {
                if (pushStatus === "denied") {
                  void openSystemSettings();
                } else {
                  void syncPushRegistration({ forcePrompt: true }).then(() => {
                    showToast("Push notification status refreshed.", "info");
                  });
                }
              }}
            />
          )}
        </View>
      </GlassCard>

      {/* App Version & Updates */}
      <Text
        style={[
          styles.groupEyebrow,
          { color: colors.textMuted, fontFamily: FONT_FAMILIES.bodyBold },
        ]}
      >
        APP VERSION &amp; UPDATES
      </Text>
      <GlassCard variant="surface" padding="md" style={styles.card}>
        <View style={styles.updateHeaderRow}>
          <ArrowDownToLine size={18} color={colors.primary} />
          <View style={styles.switchCopy}>
            <Text
              style={[
                styles.switchTitle,
                { color: colors.textPrimary, fontFamily: FONT_FAMILIES.bodyBold },
              ]}
            >
              Installed Binary
            </Text>
            <Text
              style={[
                styles.switchSub,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.mono },
              ]}
            >
              {installedInfo.versionCode !== null
                ? `v${installedInfo.versionName} (Build ${installedInfo.versionCode})`
                : `v${installedInfo.versionName} (Unavailable outside Android APK)`}
            </Text>
            <Text
              style={[
                styles.switchSub,
                {
                  color: availableManifest
                    ? colors.primary
                    : lastCheckStatus === "error"
                    ? colors.danger
                    : colors.textMuted,
                  fontFamily: FONT_FAMILIES.body,
                },
              ]}
            >
              {apkUpdateDownloading
                ? "Downloading APK update..."
                : availableManifest
                ? `Update available: v${availableManifest.version} (Build ${availableManifest.versionCode})`
                : lastCheckStatus === "up_to_date"
                ? "You are on the latest release."
                : lastCheckError
                ? lastCheckError
                : "Check for newer signed APK releases."}
            </Text>
          </View>
        </View>
        <View style={styles.updateActionRow}>
          <Button
            title={
              apkUpdateDownloading
                ? "View Download"
                : apkUpdateChecking
                ? "Checking..."
                : "Check for App Updates"
            }
            variant={availableManifest ? "secondary" : "outline"}
            size="sm"
            loading={apkUpdateChecking}
            onPress={() => {
              if (apkUpdateDownloading) {
                openPromptIfAvailable();
              } else {
                void checkForApkUpdatesManually();
              }
            }}
            style={styles.updateButton}
          />
          {availableManifest && !apkUpdateDownloading ? (
            <Button
              title={`Update to ${availableManifest.version}`}
              variant="primary"
              size="sm"
              onPress={openPromptIfAvailable}
              style={styles.updateButton}
            />
          ) : null}
        </View>
      </GlassCard>

      {/* Stitch Quick Actions Drawer Preview Card */}
      <GlassCard variant="glass" padding="md" style={styles.card}>
        <View style={styles.drawerHeader}>
          <View style={styles.drawerCopy}>
            <Text
              style={[
                styles.drawerTitle,
                { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
              ]}
            >
              Quick Actions
            </Text>
            <Text
              style={[
                styles.switchSub,
                { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
              ]}
            >
              Direct access to all portals &amp; support
            </Text>
          </View>
          <Button
            title="Full Drawer"
            size="sm"
            variant="secondary"
            onPress={() => setQuickOpen(true)}
          />
        </View>

        <View style={styles.quickGrid}>
          {[
            { label: "Masjids", icon: Compass, path: "/masjids" },
            { label: "Events", icon: Calendar, path: "/events" },
            { label: "Resources", icon: BookOpen, path: "/resources" },
            { label: "Salah Tracker", icon: Flame, path: "/salah-tracker" },
            { label: "Contact Us", icon: Mail, path: "/contact" },
            { label: "About", icon: Info, path: "/about" },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <Pressable
                key={item.path}
                onPress={() => router.push(item.path as never)}
                style={[
                  styles.quickTile,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Icon size={16} color={colors.primary} />
                <Text
                  style={[
                    styles.quickTileLabel,
                    { color: colors.heading, fontFamily: FONT_FAMILIES.bodyBold },
                  ]}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </GlassCard>

      {!isAuthenticated || !profile ? (
        <AuthRequiredCard message="Sign in to edit your profile details, Masjid membership, or password." />
      ) : (
        <>
          <GlassCard variant="elevated" padding="lg" style={styles.card}>
            <Text
              style={[
                styles.sectionTitle,
                { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
              ]}
            >
              Profile Details
            </Text>
            <View style={styles.badgeRow}>
              <Badge label={formatRoleLabel(profile.role)} tone="primary" />
              <Badge
                label={`Status: ${profile.status}`}
                tone={profile.status === "active" ? "success" : "amber"}
              />
            </View>

            <Input
              label="Display Name"
              value={displayName}
              onChangeText={setDisplayNameDraft}
              error={errors.displayName}
            />
            <PickerField
              label="Kashmir District"
              value={district}
              options={DISTRICT_OPTIONS}
              onChange={setDistrictDraft}
              error={errors.district}
            />
            <Input
              label="Area / Locality"
              placeholder="e.g. Lal Chowk, Pampore"
              value={area}
              onChangeText={setAreaDraft}
            />
            <Input
              label="Bio (optional)"
              placeholder="Short introduction for community members..."
              value={bio}
              onChangeText={setBioDraft}
              multiline
              maxLength={400}
            />

            <Button
              title="Save Profile"
              onPress={handleSaveProfile}
              loading={updateProfile.isPending}
              fullWidth
            />
          </GlassCard>

          <GlassCard variant="surface" padding="md" style={styles.card}>
            <Text
              style={[
                styles.sectionTitle,
                { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
              ]}
            >
              Masjid Membership
            </Text>
            {membership?.chapter ? (
              <View style={styles.masjidRow}>
                <Text
                  style={[
                    styles.bodyText,
                    { color: colors.textPrimary, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Current Masjid: {membership.chapter.name} (
                  {membership.chapter.district})
                </Text>
                <Button
                  title="Leave Masjid"
                  variant="danger"
                  size="sm"
                  loading={leaveMasjid.isPending}
                  onPress={() => {
                    Alert.alert(
                      "Leave Masjid",
                      `Leave ${membership.chapter!.name}?`,
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Leave",
                          style: "destructive",
                          onPress: async () => {
                            try {
                              await leaveMasjid.mutateAsync(
                                membership.chapter_id
                              );
                              showToast("Left Masjid.", "info");
                            } catch (err) {
                              showToast(getErrorMessage(err), "error");
                            }
                          },
                        },
                      ]
                    );
                  }}
                />
              </View>
            ) : pendingRequest ? (
              <View style={styles.masjidRow}>
                <Text
                  style={[
                    styles.bodyText,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Pending request for {pendingRequest.area},{" "}
                  {pendingRequest.district}.
                </Text>
                <Button
                  title="Cancel Request"
                  variant="outline"
                  size="sm"
                  loading={cancelJoinRequest.isPending}
                  onPress={async () => {
                    try {
                      await cancelJoinRequest.mutateAsync(pendingRequest.id);
                      showToast("Join request cancelled.", "info");
                    } catch (err) {
                      showToast(getErrorMessage(err), "error");
                    }
                  }}
                />
              </View>
            ) : (
              <View style={styles.masjidRow}>
                <Text
                  style={[
                    styles.bodyText,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Not currently attached to a local Masjid.
                </Text>
                <Button
                  title="Request Masjid Membership"
                  variant="secondary"
                  size="sm"
                  onPress={() => router.push("/join")}
                />
              </View>
            )}
          </GlassCard>

          <GlassCard variant="surface" padding="md" style={styles.card}>
            <Text
              style={[
                styles.sectionTitle,
                { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
              ]}
            >
              Security &amp; Session
            </Text>
            <Button
              title="Change Password"
              variant="outline"
              leftIcon={<KeyRound size={16} color={colors.textPrimary} />}
              onPress={() => router.push("/(auth)/update-password")}
              fullWidth
            />
            <Button
              title="Sign Out"
              variant="danger"
              leftIcon={<LogOut size={16} color={colors.onDangerContainer} />}
              onPress={async () => {
                await signOut();
                showToast("Signed out.", "info");
                router.replace("/(tabs)");
              }}
              fullWidth
            />
          </GlassCard>
        </>
      )}

      <QuickActionsSheet
        visible={quickOpen}
        onClose={() => setQuickOpen(false)}
      />
    </ScreenWrapper>
  );
}

const styles = StyleSheet.create({
  iconOrb: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  groupEyebrow: {
    fontSize: 11,
    letterSpacing: 0.9,
    marginBottom: SPACING.xs + 2,
  },
  card: {
    marginBottom: SPACING.md,
    gap: SPACING.md,
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 26,
  },
  subLabel: {
    fontSize: 14,
  },
  themeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  themeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  themeLabel: {
    fontSize: 12.5,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  switchTitle: {
    fontSize: 14,
  },
  switchSub: {
    fontSize: 12,
    lineHeight: 17,
  },
  methodBlock: {
    gap: SPACING.xs + 2,
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs + 2,
  },
  stepBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  stepTxt: {
    fontSize: 16,
    fontWeight: "700",
  },
  stepVal: {
    minWidth: 32,
    textAlign: "center",
    fontSize: 13,
  },
  drawerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  drawerCopy: {
    flex: 1,
    minWidth: 0,
  },
  drawerTitle: {
    fontSize: 20,
  },
  quickGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  quickTile: {
    width: "48%",
    flexGrow: 1,
    minWidth: 130,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  quickTileLabel: {
    fontSize: 13.5,
  },
  badgeRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  masjidRow: {
    gap: SPACING.sm + 2,
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 20,
  },
  updateHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.md,
  },
  updateActionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  updateButton: {
    flexGrow: 1,
  },
});
