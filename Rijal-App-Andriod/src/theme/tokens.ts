/**
 * Official Rijāl al-Fajr Kashmir Android Design System Tokens
 *
 * Light mode (preserved):
 *   Warm Ivory (#F5F2E9) · Petrol Lacquer (#0E3B2E) · Natural Green (#2E7D5B) · Amber Flare (#FF5B1A)
 * Dark mode (Spatial Midnight UI):
 *   Midnight Abyss (#0B1426) · Secondary Slate (#111D30) · Elevated Surface (#17263A) · High Surface (#20334A)
 *   Frost Ivory (#EEF2F6) · Cool Silver (#A7B4C4) · Muted Slate (#8A9BB0) · Restrained Dawn Mint (#3DF5A6)
 */
export const BRAND_PALETTE = {
  // Light heritage tokens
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

  // Dark spatial palette tokens
  midnightAbyss: "#0B1426",
  midnightSurface: "#111D30",
  midnightElevated: "#17263A",
  midnightHigh: "#20334A",
  midnightHighest: "#283F5B",
  frostIvory: "#EEF2F6",
  coolSilver: "#A7B4C4",
  slateMuted: "#8A9BB0",
  dawnMint: "#3DF5A6",
  dawnMintDeep: "#25C784",
  dawnAmber: "#F28C5E",
  warmBrass: "#D8B56C",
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

export const TYPOGRAPHY = {
  eyebrow: {
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.9,
  },
  caption: {
    fontSize: 12,
    lineHeight: 17,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
  },
  bodyLarge: {
    fontSize: 15,
    lineHeight: 22,
  },
  titleSm: {
    fontSize: 16,
    lineHeight: 22,
  },
  titleMd: {
    fontSize: 20,
    lineHeight: 26,
  },
  titleLg: {
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.25,
  },
  display: {
    fontSize: 30,
    lineHeight: 35,
    letterSpacing: -0.3,
  },
} as const;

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

export const ELEVATION = {
  none: {
    elevation: 0,
    shadowOpacity: 0,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 0 },
  },
  sm: {
    elevation: 1,
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  md: {
    elevation: 3,
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  lg: {
    elevation: 4,
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  floating: {
    elevation: 12,
    shadowOpacity: 0.22,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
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
  heading: string;
  primary: string;
  primaryPressed: string;
  secondary: string;
  accent: string;
  accentSoft: string;
  tertiary: string;
  tertiarySoft: string;
  onTertiaryContainer: string;
  amberFlare: string;
  amberBorder: string;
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
  shadowColor: string;
  overlayBackdrop: string;
  switchThumb: string;
  glassBg: string;
  glassBgElevated: string;
  glassBorder: string;
  glassHighlight: string;
  glassActivePill: string;
  glassActivePillEnd: string;
  glassInactiveIcon: string;
  glassTintStart: string;
  glassTintMid: string;
  glassTintEnd: string;
  glassSheen: string;
  tabBarBg: string;
  tabBarBorder: string;
  tabBarCreateBg: string;
  tabBarCreateBorder: string;
  tabBarCreateIcon: string;
  tabBarActiveGlow: string;
  heroSurface: string;
  heroSurfaceBorder: string;
  heroPillBg: string;
  heroPillBorder: string;
  heroTextPrimary: string;
  heroTextSecondary: string;
  heroTextMuted: string;
  heroDivider: string;
  heroActiveSlotBg: string;
  heroActiveSlotBorder: string;
  bannerSurface: string;
  avatarSecondaryBg: string;
  avatarSecondaryFg: string;
  ambientOrb1: string;
  ambientOrb2: string;
  ambientOrb3: string;
  ambientMountain: string;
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
  heading: BRAND_PALETTE.petrolLacquer,
  primary: BRAND_PALETTE.petrolLacquer,
  primaryPressed: BRAND_PALETTE.richGreen,
  secondary: "#176B4B",
  accent: BRAND_PALETTE.naturalGreen,
  accentSoft: BRAND_PALETTE.mint,
  tertiary: "#B83B08",
  tertiarySoft: "#FFE8DF",
  onTertiaryContainer: "#3B1100",
  amberFlare: BRAND_PALETTE.amberFlare,
  amberBorder: "rgba(255, 91, 26, 0.32)",
  gold: "#9A7222",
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
  shadowColor: BRAND_PALETTE.deepForest,
  overlayBackdrop: "rgba(7, 29, 22, 0.54)",
  switchThumb: "#FFFFFF",
  glassBg: "rgba(255, 255, 255, 0.68)",
  glassBgElevated: "rgba(255, 255, 255, 0.84)",
  glassBorder: "rgba(255, 255, 255, 0.85)",
  glassHighlight: "rgba(214, 247, 232, 0.52)",
  glassActivePill: BRAND_PALETTE.naturalGreen,
  glassActivePillEnd: BRAND_PALETTE.petrolLacquer,
  glassInactiveIcon: "#3D4A44",
  glassTintStart: "#FFFFFF",
  glassTintMid: "#FCF9F2",
  glassTintEnd: "#D6F7E8",
  glassSheen: "#FFFFFF",
  tabBarBg: "rgba(255, 255, 255, 0.86)",
  tabBarBorder: "rgba(255, 255, 255, 0.82)",
  tabBarCreateBg: "rgba(214, 247, 232, 0.85)",
  tabBarCreateBorder: "rgba(46, 125, 91, 0.35)",
  tabBarCreateIcon: BRAND_PALETTE.petrolLacquer,
  tabBarActiveGlow: BRAND_PALETTE.petrolLacquer,
  heroSurface: BRAND_PALETTE.petrolLacquer,
  heroSurfaceBorder: "rgba(214, 247, 232, 0.16)",
  heroPillBg: "rgba(214, 247, 232, 0.16)",
  heroPillBorder: "rgba(214, 247, 232, 0.28)",
  heroTextPrimary: BRAND_PALETTE.warmIvory,
  heroTextSecondary: BRAND_PALETTE.mint,
  heroTextMuted: "rgba(214, 247, 232, 0.84)",
  heroDivider: "rgba(214, 247, 232, 0.18)",
  heroActiveSlotBg: "rgba(255, 91, 26, 0.26)",
  heroActiveSlotBorder: "rgba(255, 91, 26, 0.65)",
  bannerSurface: "rgba(214, 247, 232, 0.75)",
  avatarSecondaryBg: BRAND_PALETTE.richGreen,
  avatarSecondaryFg: BRAND_PALETTE.gessoWhite,
  ambientOrb1: BRAND_PALETTE.mint,
  ambientOrb2: BRAND_PALETTE.softEmerald,
  ambientOrb3: BRAND_PALETTE.amberFlare,
  ambientMountain: BRAND_PALETTE.forestGreen,
};

export const DARK_THEME: AppThemeColors = {
  background: BRAND_PALETTE.midnightAbyss,
  surface: BRAND_PALETTE.midnightSurface,
  surfaceElevated: BRAND_PALETTE.midnightElevated,
  surfaceMuted: "#091120",
  surfaceLow: BRAND_PALETTE.midnightSurface,
  surfaceContainer: "#142238",
  surfaceHigh: BRAND_PALETTE.midnightHigh,
  surfaceHighest: BRAND_PALETTE.midnightHighest,
  textPrimary: BRAND_PALETTE.frostIvory,
  textSecondary: BRAND_PALETTE.coolSilver,
  textMuted: BRAND_PALETTE.slateMuted,
  textInverse: "#07131E",
  heading: BRAND_PALETTE.frostIvory,
  primary: BRAND_PALETTE.dawnMint,
  primaryPressed: BRAND_PALETTE.dawnMintDeep,
  secondary: "#7CDCB4",
  accent: BRAND_PALETTE.dawnMint,
  accentSoft: "#14333C",
  tertiary: BRAND_PALETTE.dawnAmber,
  tertiarySoft: "#2D2129",
  onTertiaryContainer: "#FFDCD0",
  amberFlare: BRAND_PALETTE.darkAmber,
  amberBorder: "rgba(242, 140, 94, 0.34)",
  gold: BRAND_PALETTE.warmBrass,
  goldSoft: "rgba(216, 181, 108, 0.16)",
  border: "rgba(167, 180, 196, 0.14)",
  borderStrong: "rgba(167, 180, 196, 0.26)",
  danger: "#F48C84",
  dangerSoft: "rgba(244, 140, 132, 0.16)",
  onDangerContainer: "#FFDAD6",
  warning: "#F2A65A",
  warningSoft: "rgba(242, 166, 90, 0.16)",
  success: BRAND_PALETTE.dawnMint,
  successSoft: "rgba(61, 245, 166, 0.14)",
  shadowColor: "#030812",
  overlayBackdrop: "rgba(4, 9, 18, 0.74)",
  switchThumb: BRAND_PALETTE.frostIvory,
  glassBg: "rgba(17, 29, 48, 0.74)",
  glassBgElevated: "rgba(23, 38, 58, 0.86)",
  glassBorder: "rgba(238, 242, 246, 0.14)",
  glassHighlight: "rgba(238, 242, 246, 0.08)",
  glassActivePill: BRAND_PALETTE.dawnMint,
  glassActivePillEnd: BRAND_PALETTE.dawnMintDeep,
  glassInactiveIcon: BRAND_PALETTE.slateMuted,
  glassTintStart: "#1F324D",
  glassTintMid: "#17263A",
  glassTintEnd: "#0E1A2C",
  glassSheen: BRAND_PALETTE.frostIvory,
  tabBarBg: "rgba(17, 29, 48, 0.88)",
  tabBarBorder: "rgba(238, 242, 246, 0.15)",
  tabBarCreateBg: "rgba(61, 245, 166, 0.14)",
  tabBarCreateBorder: "rgba(61, 245, 166, 0.32)",
  tabBarCreateIcon: BRAND_PALETTE.dawnMint,
  tabBarActiveGlow: "#030812",
  heroSurface: BRAND_PALETTE.midnightElevated,
  heroSurfaceBorder: "rgba(238, 242, 246, 0.14)",
  heroPillBg: "rgba(61, 245, 166, 0.12)",
  heroPillBorder: "rgba(61, 245, 166, 0.28)",
  heroTextPrimary: BRAND_PALETTE.frostIvory,
  heroTextSecondary: BRAND_PALETTE.dawnMint,
  heroTextMuted: BRAND_PALETTE.coolSilver,
  heroDivider: "rgba(167, 180, 196, 0.16)",
  heroActiveSlotBg: "rgba(242, 140, 94, 0.22)",
  heroActiveSlotBorder: "rgba(242, 140, 94, 0.56)",
  bannerSurface: "rgba(23, 38, 58, 0.84)",
  avatarSecondaryBg: BRAND_PALETTE.midnightHigh,
  avatarSecondaryFg: BRAND_PALETTE.frostIvory,
  ambientOrb1: "#1D3B5E",
  ambientOrb2: "#163B42",
  ambientOrb3: "#2E4D6B",
  ambientMountain: BRAND_PALETTE.coolSilver,
};
