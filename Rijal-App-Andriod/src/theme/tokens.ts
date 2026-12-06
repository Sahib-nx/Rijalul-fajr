/**
 * Official Rijāl al-Fajr Kashmir Android Design System Tokens
 * Light mode ratio: Gesso White / Warm Ivory (#F5F2E9) 60% · Petrol Lacquer (#0E3B2E) 30% · Amber Flare (#FF5B1A) 10%
 * Dark mode: Deep Forest (#071D16) · Rich Petrol-Green (#174D38) · Warm Ivory (#F5F2E9) · Restrained Amber (#FF7A45)
 */
export const BRAND_PALETTE = {
  deepForest: "#071D16",
  forestGreen: "#0E3B2E",
  petrolLacquer: "#0E3B2E",
  richGreen: "#174D38",
  naturalGreen: "#2E7D5B",
  softEmerald: "#5EBE97",
  mint: "#D6F7E8",
  gessoWhite: "#F5F2E9",
  warmIvory: "#F5F2E9",
  amberFlare: "#FF5B1A",
  darkAmber: "#FF7A45",
  mutedGold: "#C49A45",
} as const;

export const FONT_FAMILIES = {
  headline: "Cormorant_700Bold",
  headlineSemi: "Cormorant_600SemiBold",
  body: "Lato_400Regular",
  bodyBold: "Lato_700Bold",
  mono: "SourceCodePro_500Medium",
  monoBold: "SourceCodePro_600SemiBold",
  arabic: "Amiri_700Bold",
  arabicRegular: "Amiri_400Regular",
} as const;

export interface AppThemeColors {
  background: string;
  surface: string;
  surfaceElevated: string;
  surfaceMuted: string;
  surfaceLow: string;
  surfaceContainer: string;
  surfaceHigh: string;
  surfaceHighest: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textInverse: string;
  primary: string;
  primaryPressed: string;
  secondary: string;
  accent: string;
  accentSoft: string;
  tertiary: string;
  tertiarySoft: string;
  onTertiaryContainer: string;
  amberFlare: string;
  gold: string;
  goldSoft: string;
  border: string;
  borderStrong: string;
  danger: string;
  dangerSoft: string;
  onDangerContainer: string;
  warning: string;
  warningSoft: string;
  success: string;
  successSoft: string;
  glassBg: string;
  glassBgElevated: string;
  glassBorder: string;
  glassHighlight: string;
  glassActivePill: string;
  glassActivePillEnd: string;
  glassInactiveIcon: string;
}

export const LIGHT_THEME: AppThemeColors = {
  background: BRAND_PALETTE.gessoWhite,
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#ECE8DC",
  surfaceLow: "#EFECE2",
  surfaceContainer: "#E8E4D9",
  surfaceHigh: "#E0DCD0",
  surfaceHighest: "#D6D2C5",
  textPrimary: BRAND_PALETTE.petrolLacquer,
  textSecondary: BRAND_PALETTE.deepForest,
  textMuted: "#3D4A44",
  textInverse: BRAND_PALETTE.gessoWhite,
  primary: BRAND_PALETTE.petrolLacquer,
  primaryPressed: BRAND_PALETTE.richGreen,
  secondary: "#176B4B",
  accent: BRAND_PALETTE.naturalGreen,
  accentSoft: BRAND_PALETTE.mint,
  tertiary: "#B83B08",
  tertiarySoft: "#FFE8DF",
  onTertiaryContainer: "#3B1100",
  amberFlare: BRAND_PALETTE.amberFlare,
  gold: BRAND_PALETTE.mutedGold,
  goldSoft: "rgba(196, 154, 69, 0.16)",
  border: "rgba(192, 200, 195, 0.72)",
  borderStrong: "rgba(14, 59, 46, 0.24)",
  danger: "#BA1A1A",
  dangerSoft: "#FFDAD6",
  onDangerContainer: "#93000A",
  warning: "#B83B08",
  warningSoft: "#FFE8DF",
  success: BRAND_PALETTE.naturalGreen,
  successSoft: BRAND_PALETTE.mint,
  glassBg: "rgba(255, 255, 255, 0.68)",
  glassBgElevated: "rgba(255, 255, 255, 0.84)",
  glassBorder: "rgba(255, 255, 255, 0.85)",
  glassHighlight: "rgba(214, 247, 232, 0.52)",
  glassActivePill: BRAND_PALETTE.naturalGreen,
  glassActivePillEnd: BRAND_PALETTE.petrolLacquer,
  glassInactiveIcon: "#3D4A44",
};

export const DARK_THEME: AppThemeColors = {
  background: BRAND_PALETTE.deepForest,
  surface: "#0B261E",
  surfaceElevated: BRAND_PALETTE.richGreen,
  surfaceMuted: "#05140F",
  surfaceLow: "#0B261E",
  surfaceContainer: BRAND_PALETTE.richGreen,
  surfaceHigh: "#1E5B43",
  surfaceHighest: "#244E40",
  textPrimary: BRAND_PALETTE.warmIvory,
  textSecondary: BRAND_PALETTE.mint,
  textMuted: "#B8CFC5",
  textInverse: BRAND_PALETTE.deepForest,
  primary: BRAND_PALETTE.softEmerald,
  primaryPressed: BRAND_PALETTE.naturalGreen,
  secondary: "#88D6AF",
  accent: BRAND_PALETTE.softEmerald,
  accentSoft: BRAND_PALETTE.richGreen,
  tertiary: BRAND_PALETTE.darkAmber,
  tertiarySoft: "#4A1B07",
  onTertiaryContainer: "#FFDAD0",
  amberFlare: BRAND_PALETTE.amberFlare,
  gold: BRAND_PALETTE.mutedGold,
  goldSoft: "rgba(196, 154, 69, 0.22)",
  border: "rgba(36, 78, 64, 0.78)",
  borderStrong: "rgba(94, 190, 151, 0.34)",
  danger: "#FFB4AB",
  dangerSoft: "rgba(147, 0, 10, 0.58)",
  onDangerContainer: "#FFDAD6",
  warning: BRAND_PALETTE.darkAmber,
  warningSoft: "#4A1B07",
  success: BRAND_PALETTE.softEmerald,
  successSoft: "rgba(94, 190, 151, 0.20)",
  glassBg: "rgba(14, 59, 46, 0.58)",
  glassBgElevated: "rgba(23, 77, 56, 0.78)",
  glassBorder: "rgba(94, 190, 151, 0.32)",
  glassHighlight: "rgba(214, 247, 232, 0.22)",
  glassActivePill: BRAND_PALETTE.softEmerald,
  glassActivePillEnd: BRAND_PALETTE.naturalGreen,
  glassInactiveIcon: "#B8CFC5",
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  section: 32,
} as const;

export const RADII = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  pill: 999,
} as const;
