import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AccessibilityInfo, useColorScheme } from "react-native";
import * as SecureStore from "expo-secure-store";
import {
  computeKashmirPrayerSummary,
  type KashmirDistrictName,
  type PrayerCalcMethodId,
} from "@/lib/islamic-time";
import { DARK_THEME, LIGHT_THEME, type AppThemeColors } from "@/theme/tokens";

export type ThemeMode = "system" | "light" | "dark" | "auto_maghrib";

const THEME_STORAGE_KEY = "rijal_theme_mode_v1";
const PREFS_STORAGE_KEY = "rijal_appearance_prefs_v1";

interface StoredAppearancePrefs {
  ambientGlow?: boolean;
  reducedTransparency?: boolean;
  fajrAlertsEnabled?: boolean;
  hijriOffsetDays?: number;
  prayerDistrict?: KashmirDistrictName;
  prayerMethod?: PrayerCalcMethodId;
}

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedScheme: "light" | "dark";
  isDark: boolean;
  colors: AppThemeColors;
  ambientGlow: boolean;
  reducedTransparency: boolean;
  osReduceMotion: boolean;
  fajrAlertsEnabled: boolean;
  hijriOffsetDays: number;
  prayerDistrict: KashmirDistrictName;
  prayerMethod: PrayerCalcMethodId;
  setMode: (next: ThemeMode) => Promise<void>;
  togglePolarity: () => Promise<void>;
  setAmbientGlow: (val: boolean) => Promise<void>;
  setReducedTransparency: (val: boolean) => Promise<void>;
  setFajrAlertsEnabled: (val: boolean) => Promise<void>;
  setHijriOffsetDays: (offset: number) => Promise<void>;
  setPrayerDistrict: (district: KashmirDistrictName) => Promise<void>;
  setPrayerMethod: (method: PrayerCalcMethodId) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>("system");
  const [ambientGlow, setAmbientGlowState] = useState(true);
  const [reducedTransparency, setReducedTransparencyState] = useState(false);
  const [osReduceMotion, setOsReduceMotion] = useState(false);
  const [fajrAlertsEnabled, setFajrAlertsState] = useState(true);
  const [hijriOffsetDays, setHijriOffsetState] = useState(0);
  const [prayerDistrict, setPrayerDistrictState] =
    useState<KashmirDistrictName>("Srinagar");
  const [prayerMethod, setPrayerMethodState] =
    useState<PrayerCalcMethodId>("MWL");
  const [maghribDark, setMaghribDark] = useState(false);

  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(THEME_STORAGE_KEY)
      .then((saved) => {
        if (!active) return;
        if (
          saved === "light" ||
          saved === "dark" ||
          saved === "system" ||
          saved === "auto_maghrib"
        ) {
          setModeState(saved);
        }
      })
      .catch(() => undefined);

    SecureStore.getItemAsync(PREFS_STORAGE_KEY)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw) as StoredAppearancePrefs;
        if (typeof parsed.ambientGlow === "boolean") {
          setAmbientGlowState(parsed.ambientGlow);
        }
        if (typeof parsed.reducedTransparency === "boolean") {
          setReducedTransparencyState(parsed.reducedTransparency);
        }
        if (typeof parsed.fajrAlertsEnabled === "boolean") {
          setFajrAlertsState(parsed.fajrAlertsEnabled);
        }
        if (
          typeof parsed.hijriOffsetDays === "number" &&
          parsed.hijriOffsetDays >= -2 &&
          parsed.hijriOffsetDays <= 2
        ) {
          setHijriOffsetState(parsed.hijriOffsetDays);
        }
        if (parsed.prayerDistrict) {
          setPrayerDistrictState(parsed.prayerDistrict);
        }
        if (parsed.prayerMethod === "MWL" || parsed.prayerMethod === "Karachi") {
          setPrayerMethodState(parsed.prayerMethod);
        }
      })
      .catch(() => undefined);

    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setOsReduceMotion(Boolean(enabled));
      })
      .catch(() => undefined);

    const sub = AccessibilityInfo.addEventListener?.(
      "reduceMotionChanged",
      (enabled) => setOsReduceMotion(Boolean(enabled))
    );

    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (mode !== "auto_maghrib") return;
    const evaluateMaghrib = () => {
      try {
        const now = new Date();
        const summary = computeKashmirPrayerSummary(now, {
          district: prayerDistrict,
          method: prayerMethod,
        });
        const fajrMs = summary.slots[0]?.time.getTime() ?? 0;
        const maghribMs = summary.slots[3]?.time.getTime() ?? 0;
        const nowMs = now.getTime();
        setMaghribDark(nowMs >= maghribMs || nowMs < fajrMs);
      } catch {
        setMaghribDark(false);
      }
    };
    evaluateMaghrib();
    const id = setInterval(evaluateMaghrib, 60000);
    return () => clearInterval(id);
  }, [mode, prayerDistrict, prayerMethod]);

  const persistPrefs = useCallback(async (patch: StoredAppearancePrefs) => {
    try {
      const existingRaw = await SecureStore.getItemAsync(PREFS_STORAGE_KEY);
      const existing = existingRaw
        ? (JSON.parse(existingRaw) as StoredAppearancePrefs)
        : {};
      await SecureStore.setItemAsync(
        PREFS_STORAGE_KEY,
        JSON.stringify({ ...existing, ...patch })
      );
    } catch {
      // Non-fatal preference write failure
    }
  }, []);

  const setMode = useCallback(async (next: ThemeMode) => {
    setModeState(next);
    try {
      await SecureStore.setItemAsync(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const resolvedScheme: "light" | "dark" =
    mode === "auto_maghrib"
      ? maghribDark
        ? "dark"
        : "light"
      : mode === "system"
      ? systemScheme === "dark"
        ? "dark"
        : "light"
      : mode;
  const isDark = resolvedScheme === "dark";

  const togglePolarity = useCallback(async () => {
    await setMode(isDark ? "light" : "dark");
  }, [isDark, setMode]);

  const setAmbientGlow = useCallback(
    async (val: boolean) => {
      setAmbientGlowState(val);
      await persistPrefs({ ambientGlow: val });
    },
    [persistPrefs]
  );

  const setReducedTransparency = useCallback(
    async (val: boolean) => {
      setReducedTransparencyState(val);
      await persistPrefs({ reducedTransparency: val });
    },
    [persistPrefs]
  );

  const setFajrAlertsEnabled = useCallback(
    async (val: boolean) => {
      setFajrAlertsState(val);
      await persistPrefs({ fajrAlertsEnabled: val });
    },
    [persistPrefs]
  );

  const setHijriOffsetDays = useCallback(
    async (offset: number) => {
      const clamped = Math.max(-2, Math.min(2, Math.round(offset)));
      setHijriOffsetState(clamped);
      await persistPrefs({ hijriOffsetDays: clamped });
    },
    [persistPrefs]
  );

  const setPrayerDistrict = useCallback(
    async (district: KashmirDistrictName) => {
      setPrayerDistrictState(district);
      await persistPrefs({ prayerDistrict: district });
    },
    [persistPrefs]
  );

  const setPrayerMethod = useCallback(
    async (method: PrayerCalcMethodId) => {
      setPrayerMethodState(method);
      await persistPrefs({ prayerMethod: method });
    },
    [persistPrefs]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      resolvedScheme,
      isDark,
      colors: isDark ? DARK_THEME : LIGHT_THEME,
      ambientGlow,
      reducedTransparency,
      osReduceMotion,
      fajrAlertsEnabled,
      hijriOffsetDays,
      prayerDistrict,
      prayerMethod,
      setMode,
      togglePolarity,
      setAmbientGlow,
      setReducedTransparency,
      setFajrAlertsEnabled,
      setHijriOffsetDays,
      setPrayerDistrict,
      setPrayerMethod,
    }),
    [
      mode,
      resolvedScheme,
      isDark,
      ambientGlow,
      reducedTransparency,
      osReduceMotion,
      fajrAlertsEnabled,
      hijriOffsetDays,
      prayerDistrict,
      prayerMethod,
      setMode,
      togglePolarity,
      setAmbientGlow,
      setReducedTransparency,
      setFajrAlertsEnabled,
      setHijriOffsetDays,
      setPrayerDistrict,
      setPrayerMethod,
    ]
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used inside ThemeProvider.");
  }
  return ctx;
}
