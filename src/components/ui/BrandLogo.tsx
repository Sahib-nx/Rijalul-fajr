import React from "react";
import Image from "next/image";

export const BRAND_LOGO_SRC = "/images/rijal-al-fajr-logo.png";

type BrandLogoSize = "header" | "footer" | "admin" | "auth";

const SIZE_CLASSES: Record<BrandLogoSize, string> = {
  header: "h-12 w-12 sm:h-[52px] sm:w-[52px]",
  footer: "h-16 w-16 sm:h-[72px] sm:w-[72px]",
  admin: "h-11 w-11 lg:h-[52px] lg:w-[52px]",
  auth: "h-20 w-20 sm:h-24 sm:w-24",
};

const INTRINSIC_PX: Record<BrandLogoSize, number> = {
  header: 104,
  footer: 144,
  admin: 104,
  auth: 192,
};

/**
 * Canonical Rijāl al-Fajr Kashmir brand crest.
 * Preserves the exact 1:1 proportions and transparent background of the official logo asset.
 */
export function BrandLogo({
  size = "header",
  priority = false,
  className = "",
  alt = "Rijāl al-Fajr Kashmir logo",
}: {
  size?: BrandLogoSize;
  priority?: boolean;
  className?: string;
  alt?: string;
}) {
  const px = INTRINSIC_PX[size];

  return (
    <span
      className={`relative inline-flex aspect-square shrink-0 items-center justify-center select-none ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      <Image
        src={BRAND_LOGO_SRC}
        alt={alt}
        width={px}
        height={px}
        priority={priority}
        className="h-full w-full object-contain"
      />
    </span>
  );
}
