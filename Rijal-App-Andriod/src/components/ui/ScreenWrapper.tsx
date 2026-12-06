import React from "react";
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground } from "@/components/ui/AmbientBackground";
import { useTheme } from "@/providers/ThemeProvider";
import { SPACING } from "@/theme/tokens";

export const FLOATING_TAB_CLEARANCE = 112;

interface ScreenWrapperProps {
  children: React.ReactNode;
  scroll?: boolean;
  withTabClearance?: boolean;
  keyboardAvoiding?: boolean;
  showAmbient?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  maxWidth?: number;
}

export function ScreenWrapper({
  children,
  scroll = true,
  withTabClearance = false,
  keyboardAvoiding = false,
  showAmbient = true,
  onRefresh,
  refreshing = false,
  contentStyle,
  maxWidth = 760,
}: ScreenWrapperProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const horizontalPad = width >= 680 ? SPACING.xxl : SPACING.lg;
  const bottomPad = withTabClearance
    ? Math.max(insets.bottom, SPACING.md) + 96
    : Math.max(insets.bottom, SPACING.lg) + SPACING.md;

  const innerContent = (
    <View
      style={[
        styles.centeredFrame,
        !scroll && styles.flex,
        { maxWidth, paddingHorizontal: horizontalPad },
        contentStyle,
      ]}
    >
      {children}
    </View>
  );

  const body = scroll ? (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={{
        paddingTop: SPACING.sm,
        paddingBottom: bottomPad,
        flexGrow: 1,
      }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        ) : undefined
      }
    >
      {innerContent}
    </ScrollView>
  ) : (
    <View style={styles.flex}>{innerContent}</View>
  );

  return (
    <View style={[styles.safe, { backgroundColor: colors.background }]}>
      {showAmbient ? <AmbientBackground /> : null}
      <SafeAreaView edges={["top", "left", "right"]} style={styles.flex}>
        {keyboardAvoiding ? (
          <KeyboardAvoidingView
            style={styles.flex}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            {body}
          </KeyboardAvoidingView>
        ) : (
          body
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  centeredFrame: {
    width: "100%",
    alignSelf: "center",
  },
});
