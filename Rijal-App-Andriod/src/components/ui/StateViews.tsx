import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { Lock, SearchX, WifiOff } from "lucide-react-native";
import { useRouter } from "expo-router";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { useTheme } from "@/providers/ThemeProvider";
import { FONT_FAMILIES, RADII, SPACING } from "@/theme/tokens";

export function SkeletonBlock({
  width = "100%",
  height = 16,
  radius = RADII.md,
  style,
}: {
  width?: number | `${number}%`;
  height?: number;
  radius?: number;
  style?: ViewStyle;
}) {
  const { colors, osReduceMotion } = useTheme();
  const [pulse] = useState(() => new Animated.Value(0.55));

  useEffect(() => {
    if (osReduceMotion) {
      pulse.setValue(0.7);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.95,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.5,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [osReduceMotion, pulse]);

  return (
    <Animated.View
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: colors.surfaceLow,
          opacity: pulse,
        },
        style,
      ]}
    />
  );
}

export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return (
    <View style={{ gap: SPACING.md }}>
      {Array.from({ length: count }).map((_, idx) => (
        <GlassCard key={idx} padding="md" style={{ gap: SPACING.md }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.sm }}>
            <SkeletonBlock width={40} height={40} radius={20} />
            <View style={{ flex: 1, gap: 6 }}>
              <SkeletonBlock width="52%" height={14} />
              <SkeletonBlock width="34%" height={11} />
            </View>
            <SkeletonBlock width={72} height={22} radius={RADII.pill} />
          </View>
          <View style={{ gap: 6 }}>
            <SkeletonBlock width="96%" height={13} />
            <SkeletonBlock width="78%" height={13} />
          </View>
          {idx === 0 ? <SkeletonBlock width="100%" height={156} radius={RADII.md} /> : null}
          <View style={{ flexDirection: "row", gap: SPACING.md }}>
            <SkeletonBlock width={64} height={26} radius={RADII.pill} />
            <SkeletonBlock width={54} height={26} radius={RADII.pill} />
          </View>
        </GlassCard>
      ))}
    </View>
  );
}

export function CardListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <View style={{ gap: SPACING.md }}>
      {Array.from({ length: count }).map((_, idx) => (
        <GlassCard key={idx} padding="md" style={{ gap: SPACING.sm + 2 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <SkeletonBlock width={86} height={20} radius={RADII.pill} />
            <SkeletonBlock width={60} height={20} radius={RADII.pill} />
          </View>
          <SkeletonBlock width="72%" height={18} />
          <SkeletonBlock width="92%" height={13} />
          <SkeletonBlock width="45%" height={12} />
        </GlassCard>
      ))}
    </View>
  );
}

export function GallerySkeleton({ count = 6 }: { count?: number }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm }}>
      {Array.from({ length: count }).map((_, idx) => (
        <SkeletonBlock
          key={idx}
          width="48.3%"
          height={175}
          radius={RADII.lg}
        />
      ))}
    </View>
  );
}

export function LoadingBlock({ label = "Loading..." }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={[styles.mutedText, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

export function EmptyState({
  title,
  message,
  actionLabel,
  onAction,
  icon,
}: {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <GlassCard style={styles.card}>
      <View style={styles.cardContent}>
        <View style={[styles.iconCircle, { backgroundColor: colors.accentSoft }]}>
          {icon ?? <SearchX size={24} color={colors.primary} />}
        </View>
        <Text
          style={[
            styles.title,
            { color: colors.textPrimary, fontFamily: FONT_FAMILIES.headline },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.body,
            { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
          ]}
        >
          {message}
        </Text>
        {actionLabel && onAction ? (
          <Button
            title={actionLabel}
            onPress={onAction}
            variant="secondary"
            size="sm"
          />
        ) : null}
      </View>
    </GlassCard>
  );
}

export function ErrorState({
  title = "Unable to load",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <GlassCard style={styles.card}>
      <View style={styles.cardContent}>
        <View style={[styles.iconCircle, { backgroundColor: colors.dangerSoft }]}>
          <WifiOff size={24} color={colors.danger} />
        </View>
        <Text
          style={[
            styles.title,
            { color: colors.textPrimary, fontFamily: FONT_FAMILIES.headline },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.body,
            { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
          ]}
        >
          {message}
        </Text>
        {onRetry ? (
          <Button title="Try Again" onPress={onRetry} variant="outline" size="sm" />
        ) : null}
      </View>
    </GlassCard>
  );
}

export function AuthRequiredCard({
  title = "Sign in to continue",
  message = "Join Rijāl al-Fajr Kashmir or sign in with your existing member account.",
}: {
  title?: string;
  message?: string;
}) {
  const { colors } = useTheme();
  const router = useRouter();

  return (
    <GlassCard variant="elevated" style={styles.card}>
      <View style={styles.cardContent}>
        <View style={[styles.iconCircle, { backgroundColor: colors.accentSoft }]}>
          <Lock size={22} color={colors.primary} />
        </View>
        <Text
          style={[
            styles.title,
            { color: colors.textPrimary, fontFamily: FONT_FAMILIES.headline },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.body,
            { color: colors.textMuted, fontFamily: FONT_FAMILIES.body },
          ]}
        >
          {message}
        </Text>
        <View style={styles.authActions}>
          <Button
            title="Sign In"
            onPress={() => router.push("/(auth)/login")}
            size="sm"
          />
          <Button
            title="Create Account"
            onPress={() => router.push("/(auth)/signup")}
            variant="secondary"
            size="sm"
          />
        </View>
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  center: {
    paddingVertical: SPACING.xxl * 1.5,
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.md,
  },
  mutedText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  card: {
    marginVertical: SPACING.sm,
  },
  cardContent: {
    alignItems: "center",
    gap: SPACING.sm + 2,
    paddingVertical: SPACING.md,
  },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.xs,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    textAlign: "center",
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    maxWidth: 360,
  },
  authActions: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
});
