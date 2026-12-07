import React, {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
  type ComponentRef,
  type RefObject,
} from "react";
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { BlurTargetView, BlurView } from "expo-blur";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "@/providers/ThemeProvider";

export type BlurTargetRef = RefObject<ComponentRef<typeof View> | null>;

interface BlurTargetEntry {
  ref: BlurTargetRef;
  key: number;
}

interface TabBlurTargetContextValue {
  activeTarget: BlurTargetEntry | null;
  setActiveTarget: (
    next:
      | BlurTargetEntry
      | null
      | ((prev: BlurTargetEntry | null) => BlurTargetEntry | null)
  ) => void;
}

const TabBlurTargetContext = createContext<TabBlurTargetContextValue | null>(null);

export { BlurTargetView };

export function TabBlurTargetProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [activeTarget, setActiveTarget] = useState<BlurTargetEntry | null>(null);

  const value = useMemo(
    () => ({ activeTarget, setActiveTarget }),
    [activeTarget]
  );

  return (
    <TabBlurTargetContext.Provider value={value}>
      {children}
    </TabBlurTargetContext.Provider>
  );
}

export function useOptionalTabBlurTargetContext() {
  return useContext(TabBlurTargetContext);
}

export function useActiveTabBlurTarget(): BlurTargetEntry | null {
  return useContext(TabBlurTargetContext)?.activeTarget ?? null;
}

let nextBlurTargetKey = 1;
export function allocateBlurTargetKey(): number {
  const key = nextBlurTargetKey;
  nextBlurTargetKey += 1;
  return key;
}

export type GlassSurfaceTone = "clear" | "frost" | "primary" | "mint" | "danger";

export function BarButtonGlassLayer({
  tone = "frost",
  blurTarget,
  blurTargetKey,
  borderRadius,
  intensity,
  specularStrength = "medium",
  sheenOpacity,
  topRimOpacity,
  style,
}: {
  tone?: GlassSurfaceTone;
  blurTarget?: BlurTargetRef | null;
  blurTargetKey?: number;
  borderRadius?: number;
  intensity?: number;
  specularStrength?: "subtle" | "medium" | "strong";
  sheenOpacity?: number;
  topRimOpacity?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, isDark, reducedTransparency } = useTheme();
  const uid = useId().replace(/:/g, "_");
  const gradId = `barBtnGlass_${uid}`;
  const highlightId = `barBtnSpec_${uid}`;

  if (reducedTransparency) {
    return null;
  }

  const canAndroidBlur = Platform.OS === "android" && Boolean(blurTarget?.current);
  const canBlur = Platform.OS === "ios" || Platform.OS === "web" || canAndroidBlur;

  const defaultSheen = (() => {
    if (sheenOpacity != null) return sheenOpacity;
    switch (tone) {
      case "primary":
        return isDark ? 0.34 : 0.36;
      case "mint":
        return isDark ? 0.24 : 0.44;
      case "danger":
        return isDark ? 0.22 : 0.34;
      case "clear":
        return isDark ? 0.2 : 0.42;
      case "frost":
      default:
        return specularStrength === "strong"
          ? isDark
            ? 0.26
            : 0.58
          : isDark
          ? 0.22
          : 0.48;
    }
  })();

  const rimAlpha =
    topRimOpacity ??
    (specularStrength === "strong"
      ? isDark
        ? 0.42
        : 0.92
      : specularStrength === "subtle"
      ? isDark
        ? 0.2
        : 0.55
      : isDark
      ? 0.3
      : 0.78);

  const blurRadiusStyle = borderRadius != null ? { borderRadius } : undefined;
  const startAlpha = defaultSheen;
  const midAlpha = startAlpha * 0.28;
  const endAlpha = isDark ? startAlpha * 0.62 : startAlpha * 0.16;

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, blurRadiusStyle, style]}
    >
      {canBlur ? (
        <BlurView
          key={canAndroidBlur && blurTargetKey != null ? `blur_${blurTargetKey}` : "blur_default"}
          blurTarget={canAndroidBlur ? blurTarget ?? undefined : undefined}
          blurMethod={canAndroidBlur ? "dimezisBlurView" : undefined}
          blurReductionFactor={4}
          intensity={intensity ?? (isDark ? 42 : 56)}
          tint={isDark ? "dark" : "light"}
          style={[StyleSheet.absoluteFill, blurRadiusStyle]}
        />
      ) : null}

      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop
              offset="0%"
              stopColor={colors.glassSheen}
              stopOpacity={startAlpha}
            />
            <Stop
              offset="45%"
              stopColor={colors.glassTintMid}
              stopOpacity={midAlpha}
            />
            <Stop
              offset="100%"
              stopColor={tone === "primary" ? colors.primaryPressed : colors.glassTintEnd}
              stopOpacity={endAlpha}
            />
          </LinearGradient>
          <LinearGradient id={highlightId} x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop
              offset="0%"
              stopColor="#FFFFFF"
              stopOpacity={isDark ? 0.24 : 0.54}
            />
            <Stop offset="38%" stopColor="#FFFFFF" stopOpacity={0.04} />
            <Stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${gradId})`} />
        <Rect width="100%" height="100%" fill={`url(#${highlightId})`} />
      </Svg>

      {/* Crisp glass top-edge specular hairline */}
      <View
        style={[
          styles.topSpecularLine,
          {
            backgroundColor: `rgba(255, 255, 255, ${rimAlpha})`,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  topSpecularLine: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: StyleSheet.hairlineWidth * 2,
    borderRadius: 999,
  },
});

export function useTabBlurBinder(targetRef: BlurTargetRef) {
  const ctx = useOptionalTabBlurTargetContext();
  const [targetKey] = useState(() => allocateBlurTargetKey());
  const setActiveTarget = ctx?.setActiveTarget;

  const activate = useCallback(() => {
    if (!setActiveTarget) return;
    setActiveTarget({ ref: targetRef, key: targetKey });
  }, [setActiveTarget, targetRef, targetKey]);

  const deactivate = useCallback(() => {
    if (!setActiveTarget) return;
    setActiveTarget((prev) => (prev?.ref === targetRef ? null : prev));
  }, [setActiveTarget, targetRef]);

  return { hasTabContext: Boolean(ctx), activate, deactivate };
}
