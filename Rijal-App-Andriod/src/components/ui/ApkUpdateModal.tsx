import React from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowDownToLine, ShieldCheck, X } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import type {
  ApkDownloadProgress,
  ApkInstallStrategy,
  ApkReleaseManifest,
  InstalledApkInfo,
} from "@/lib/apk-updater";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

export type ApkUpdateModalPhase =
  | "idle"
  | "downloading"
  | "verifying"
  | "cancelling"
  | "error";

interface ApkUpdateModalProps {
  visible: boolean;
  installed: InstalledApkInfo;
  manifest: ApkReleaseManifest | null;
  strategy: ApkInstallStrategy;
  phase: ApkUpdateModalPhase;
  progress: ApkDownloadProgress | null;
  errorMessage: string | null;
  onUpdate: () => void;
  onLater: () => void;
  onCancelDownload: () => void;
}

export function ApkUpdateModal({
  visible,
  installed,
  manifest,
  strategy,
  phase,
  progress,
  errorMessage,
  onUpdate,
  onLater,
  onCancelDownload,
}: ApkUpdateModalProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  if (!manifest) {
    return null;
  }

  const isBusy =
    phase === "downloading" ||
    phase === "verifying" ||
    phase === "cancelling";
  const isCancelling = phase === "cancelling";
  const progressFraction = progress?.fraction ?? 0;
  const percentLabel =
    progress && progress.fraction !== null
      ? `${Math.round(progress.fraction * 100)}%`
      : null;

  const installedLabel = installed.versionCode
    ? `v${installed.versionName} (Build ${installed.versionCode})`
    : `v${installed.versionName}`;
  const availableLabel = `v${manifest.version} (Build ${manifest.versionCode})`;

  const handleCloseAction = () => {
    if (isBusy) {
      onCancelDownload();
    } else {
      onLater();
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleCloseAction}
    >
      <View
        style={[
          styles.backdrop,
          {
            backgroundColor: colors.overlayBackdrop,
            paddingBottom: Math.max(insets.bottom, SPACING.lg),
            paddingTop: Math.max(insets.top, SPACING.lg),
          },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={isBusy ? undefined : onLater}
        />

        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <View style={styles.headerTitleWrap}>
              <View style={styles.eyebrowRow}>
                <ArrowDownToLine size={14} color={colors.primary} />
                <Text
                  style={[
                    styles.eyebrow,
                    { color: colors.primary, fontFamily: FONT_FAMILIES.bodyBold },
                  ]}
                >
                  APP UPDATE AVAILABLE
                </Text>
              </View>
              <Text
                style={[
                  styles.title,
                  { color: colors.heading, fontFamily: FONT_FAMILIES.headline },
                ]}
              >
                Rijāl al-Fajr {manifest.version}
              </Text>
            </View>
            {!isBusy && (
              <Pressable
                onPress={onLater}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Dismiss update prompt"
              >
                <X size={20} color={colors.textMuted} />
              </Pressable>
            )}
          </View>

          <View style={styles.body}>
            <View
              style={[
                styles.versionBox,
                {
                  backgroundColor: colors.surfaceLow,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.versionRow}>
                <Text
                  style={[
                    styles.versionLabel,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Installed
                </Text>
                <Text
                  style={[
                    styles.versionValue,
                    {
                      color: colors.textPrimary,
                      fontFamily: FONT_FAMILIES.monoBold,
                    },
                  ]}
                >
                  {installedLabel}
                </Text>
              </View>
              <View style={styles.versionRow}>
                <Text
                  style={[
                    styles.versionLabel,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Available
                </Text>
                <Text
                  style={[
                    styles.versionValue,
                    { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
                  ]}
                >
                  {availableLabel}
                </Text>
              </View>
              <View style={styles.versionRow}>
                <Text
                  style={[
                    styles.versionLabel,
                    { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Installer Size
                </Text>
                <Text
                  style={[
                    styles.versionValue,
                    {
                      color: colors.textSecondary,
                      fontFamily: FONT_FAMILIES.mono,
                    },
                  ]}
                >
                  {formatBytes(manifest.sizeBytes)}
                </Text>
              </View>
            </View>

            <View style={styles.notesSection}>
              <Text
                style={[
                  styles.notesTitle,
                  {
                    color: colors.textPrimary,
                    fontFamily: FONT_FAMILIES.bodyBold,
                  },
                ]}
              >
                What&apos;s New
              </Text>
              <ScrollView
                style={[
                  styles.notesScroll,
                  {
                    backgroundColor: colors.surfaceLow,
                    borderColor: colors.border,
                  },
                ]}
                contentContainerStyle={styles.notesContent}
              >
                <Text
                  style={[
                    styles.notesBody,
                    { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  {manifest.releaseNotes ||
                    "Includes reliability, performance, and stability improvements."}
                </Text>
              </ScrollView>
            </View>

            {strategy === "browser_handoff" && !isBusy && (
              <View
                style={[
                  styles.infoBox,
                  {
                    backgroundColor: colors.accentSoft,
                    borderColor: colors.borderStrong,
                  },
                ]}
              >
                <ShieldCheck size={16} color={colors.primary} />
                <Text
                  style={[
                    styles.infoText,
                    { color: colors.textSecondary, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  Tapping Update opens the official GitHub release in your
                  browser to download and install this transitional upgrade.
                </Text>
              </View>
            )}

            {isBusy && (
              <View style={styles.progressSection}>
                <View style={styles.progressHeader}>
                  <Text
                    style={[
                      styles.progressStatus,
                      {
                        color: colors.textPrimary,
                        fontFamily: FONT_FAMILIES.bodyBold,
                      },
                    ]}
                  >
                    {isCancelling
                      ? "Cancelling download..."
                      : phase === "verifying"
                      ? "Verifying installer & opening Android setup..."
                      : "Downloading APK update..."}
                  </Text>
                  {percentLabel ? (
                    <Text
                      style={[
                        styles.progressPercent,
                        { color: colors.primary, fontFamily: FONT_FAMILIES.monoBold },
                      ]}
                    >
                      {percentLabel}
                    </Text>
                  ) : null}
                </View>
                <View
                  style={[
                    styles.progressTrack,
                    { backgroundColor: colors.surfaceMuted },
                  ]}
                >
                  <View
                    style={[
                      styles.progressFill,
                      {
                        backgroundColor: colors.primary,
                        width: `${Math.round(progressFraction * 100)}%`,
                      },
                    ]}
                  />
                </View>
                {progress ? (
                  <Text
                    style={[
                      styles.progressBytes,
                      { color: colors.textMuted, fontFamily: FONT_FAMILIES.mono },
                    ]}
                  >
                    {formatBytes(progress.bytesWritten)} /{" "}
                    {formatBytes(progress.totalBytes)}
                  </Text>
                ) : null}
              </View>
            )}

            {errorMessage ? (
              <View
                style={[
                  styles.errorBox,
                  {
                    backgroundColor: colors.dangerSoft,
                    borderColor: colors.danger,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.errorText,
                    { color: colors.danger, fontFamily: FONT_FAMILIES.body },
                  ]}
                >
                  {errorMessage}
                </Text>
              </View>
            ) : null}

            <View style={styles.actions}>
              <Button
                title={isCancelling ? "Cancelling..." : isBusy ? "Cancel" : "Later"}
                variant="outline"
                disabled={isCancelling}
                onPress={handleCloseAction}
                style={styles.actionButton}
              />
              <Button
                title={
                  isCancelling
                    ? "Cancelling..."
                    : phase === "verifying"
                    ? "Verifying..."
                    : phase === "downloading"
                    ? "Downloading..."
                    : errorMessage
                    ? "Retry"
                    : "Update"
                }
                variant="primary"
                loading={isBusy}
                onPress={onUpdate}
                style={styles.actionButton}
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: SPACING.lg,
  },
  card: {
    borderRadius: RADII.xl,
    borderWidth: 1,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 2,
  },
  eyebrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  eyebrow: {
    fontSize: 11,
    letterSpacing: 0.9,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
  },
  body: {
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  versionBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.xs + 2,
  },
  versionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: SPACING.sm,
  },
  versionLabel: {
    fontSize: 13,
  },
  versionValue: {
    fontSize: 12.5,
  },
  notesSection: {
    gap: SPACING.xs,
  },
  notesTitle: {
    fontSize: 13,
  },
  notesScroll: {
    maxHeight: 150,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  notesContent: {
    padding: SPACING.md,
  },
  notesBody: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  infoBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  infoText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
  },
  progressSection: {
    gap: SPACING.xs + 2,
  },
  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: SPACING.sm,
  },
  progressStatus: {
    flex: 1,
    fontSize: 13,
  },
  progressPercent: {
    fontSize: 12.5,
  },
  progressTrack: {
    height: 8,
    borderRadius: RADII.pill,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: RADII.pill,
  },
  progressBytes: {
    fontSize: 11.5,
  },
  errorBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  actions: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  actionButton: {
    flex: 1,
  },
});
