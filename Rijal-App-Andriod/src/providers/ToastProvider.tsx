import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  useAnimatedValue,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react-native";
import { useTheme } from "@/providers/ThemeProvider";
import { RADII, SPACING } from "@/theme/tokens";

export type ToastVariant = "success" | "error" | "info";

interface ToastState {
  id: number;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
  hideToast: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<ToastState | null>(null);
  const opacity = useAnimatedValue(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideToast = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    Animated.timing(opacity, {
      toValue: 0,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      setToast(null);
    });
  }, [opacity]);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = "info") => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      const next: ToastState = {
        id: Date.now(),
        message,
        variant,
      };
      setToast(next);
      Animated.timing(opacity, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }).start();

      timerRef.current = setTimeout(() => {
        hideToast();
      }, 3400);
    },
    [hideToast, opacity]
  );

  const value = useMemo(
    () => ({ showToast, hideToast }),
    [showToast, hideToast]
  );

  const bannerTone = toast
    ? toast.variant === "success"
      ? {
          bg: colors.surfaceElevated,
          border: colors.success,
          iconColor: colors.success,
          Icon: CheckCircle2,
        }
      : toast.variant === "error"
      ? {
          bg: colors.surfaceElevated,
          border: colors.danger,
          iconColor: colors.danger,
          Icon: TriangleAlert,
        }
      : {
          bg: colors.surfaceElevated,
          border: colors.gold,
          iconColor: colors.gold,
          Icon: Info,
        }
    : null;

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast && bannerTone ? (
        <Animated.View
          pointerEvents="box-none"
          accessibilityLiveRegion="polite"
          style={[
            styles.overlay,
            { top: insets.top + SPACING.sm, opacity },
          ]}
        >
          <View
            accessibilityRole="alert"
            style={[
              styles.banner,
              {
                backgroundColor: bannerTone.bg,
                borderColor: bannerTone.border,
                shadowColor: colors.shadowColor,
              },
            ]}
          >
            <bannerTone.Icon size={18} color={bannerTone.iconColor} />
            <Text
              style={[styles.message, { color: colors.textPrimary }]}
              numberOfLines={3}
            >
              {toast.message}
            </Text>
            <Pressable
              onPress={hideToast}
              hitSlop={12}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Dismiss notification banner"
            >
              <X size={16} color={colors.textMuted} />
            </Pressable>
          </View>
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used inside ToastProvider.");
  }
  return ctx;
}

const styles = StyleSheet.create({
  overlay: {
    position: "absolute",
    left: SPACING.lg,
    right: SPACING.lg,
    zIndex: 9999,
    alignItems: "center",
  },
  banner: {
    width: "100%",
    maxWidth: 520,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
    elevation: 6,
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  message: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: "600",
  },
  closeBtn: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
});
