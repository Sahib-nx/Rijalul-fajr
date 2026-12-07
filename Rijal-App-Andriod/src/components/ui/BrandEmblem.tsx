import React, { useId } from "react";
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "@/providers/ThemeProvider";
import { BRAND_PALETTE } from "@/theme/tokens";

const KHATAM_PATH =
  "M512.00,222.09 L596.91,307.00 L717.00,307.00 L717.00,427.09 L801.91,512.00 L717.00,596.91 L717.00,717.00 L596.91,717.00 L512.00,801.91 L427.09,717.00 L307.00,717.00 L307.00,596.91 L222.09,512.00 L307.00,427.09 L307.00,307.00 L427.09,307.00 Z M512.00,270.17 L582.83,341.00 L683.00,341.00 L683.00,441.17 L753.83,512.00 L683.00,582.83 L683.00,683.00 L582.83,683.00 L512.00,753.83 L441.17,683.00 L341.00,683.00 L341.00,582.83 L270.17,512.00 L341.00,441.17 L341.00,341.00 L441.17,341.00 Z";

const MIHRAB_PATH =
  "M400.00,638.00 L400.00,508.00 C400.00,432.00 460.00,376.00 512.00,344.00 C564.00,376.00 624.00,432.00 624.00,508.00 L624.00,638.00 L592.00,638.00 L592.00,508.00 C592.00,454.00 548.00,412.00 512.00,388.00 C476.00,412.00 432.00,454.00 432.00,508.00 L432.00,638.00 Z";

const THRESHOLD_PATH =
  "M460.00,638.00 L476.00,608.00 L548.00,608.00 L564.00,638.00 Z";

const BEACON_PATH =
  "M512.00,462.00 L520.42,495.67 L539.58,488.42 L532.33,507.58 L566.00,516.00 L532.33,524.42 L539.58,543.58 L520.42,536.33 L512.00,570.00 L503.58,536.33 L484.42,543.58 L491.67,524.42 L458.00,516.00 L491.67,507.58 L484.42,488.42 L503.58,495.67 Z";

interface BrandEmblemProps {
  size?: number;
  variant?: "badge" | "mark" | "monochrome";
  color?: string;
  accentColor?: string;
}

/**
 * Vector geometric brand emblem (Rub al-Hizb + Pointed Mihrab + Dawn Beacon).
 * Text-free architectural mark aligned with the launcher and adaptive icons.
 */
export function BrandEmblem({
  size = 40,
  variant = "badge",
  color,
  accentColor,
}: BrandEmblemProps) {
  const { colors, isDark } = useTheme();
  const uid = useId().replace(/:/g, "_");
  const gradId = `emblemBg_${uid}`;

  if (variant === "badge") {
    return (
      <Svg width={size} height={size} viewBox="0 0 1024 1024">
        <Defs>
          <RadialGradient id={gradId} cx="50%" cy="38%" r="72%">
            <Stop offset="0%" stopColor="#192D4A" />
            <Stop offset="55%" stopColor={BRAND_PALETTE.midnightSurface} />
            <Stop offset="100%" stopColor={BRAND_PALETTE.midnightAbyss} />
          </RadialGradient>
        </Defs>
        <Rect
          x={20}
          y={20}
          width={984}
          height={984}
          rx={228}
          ry={228}
          fill={`url(#${gradId})`}
          stroke={isDark ? "rgba(238, 242, 246, 0.16)" : "rgba(14, 59, 46, 0.18)"}
          strokeWidth={14}
        />
        <Path d={KHATAM_PATH} fill="#DCE4EE" fillRule="evenodd" />
        <Path d={MIHRAB_PATH} fill={BRAND_PALETTE.frostIvory} />
        <Path d={THRESHOLD_PATH} fill={BRAND_PALETTE.dawnMint} />
        <Path d={BEACON_PATH} fill={BRAND_PALETTE.dawnMint} />
      </Svg>
    );
  }

  const primaryColor =
    color ?? (variant === "monochrome" ? colors.textPrimary : colors.heading);
  const secondaryColor =
    accentColor ??
    (variant === "monochrome"
      ? primaryColor
      : isDark
      ? BRAND_PALETTE.dawnMint
      : BRAND_PALETTE.naturalGreen);
  const frameColor =
    variant === "monochrome"
      ? primaryColor
      : isDark
      ? BRAND_PALETTE.coolSilver
      : colors.primary;

  return (
    <Svg width={size} height={size} viewBox="168 168 688 688">
      <Path d={KHATAM_PATH} fill={frameColor} fillRule="evenodd" />
      <Path d={MIHRAB_PATH} fill={primaryColor} />
      <Path d={THRESHOLD_PATH} fill={secondaryColor} />
      <Path d={BEACON_PATH} fill={secondaryColor} />
    </Svg>
  );
}
