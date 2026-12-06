"use client";

import React, { useState } from "react";
import Image from "next/image";
import { ImageOff } from "lucide-react";

/**
 * Renders an approved community photograph (Cloudinary authenticated or legacy
 * Supabase public) and degrades gracefully if network loading fails, without
 * falling back to unsigned or private pending storage URLs.
 */
export function SafeCommunityImage({
  src,
  alt,
  sizes,
  className,
  loading,
  variant = "light",
}: {
  src: string;
  alt: string;
  sizes: string;
  className?: string;
  loading?: "lazy" | "eager";
  variant?: "light" | "dark";
}) {
  const [errorSrc, setErrorSrc] = useState<string | null>(null);
  const failed = !src || errorSrc === src;

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center ${
          variant === "dark"
            ? "bg-[#17221E] text-white/75"
            : "bg-[#F3F1E8] text-[#4D5E57]"
        }`}
      >
        <ImageOff className="h-5 w-5 opacity-70" />
        <span className="text-xs font-medium">Photograph unavailable</span>
      </div>
    );
  }

function isNextImageOptimizableHost(src: string): boolean {
  if (!src.startsWith("http")) return true;
  try {
    const host = new URL(src).hostname.toLowerCase();
    return (
      host.endsWith(".supabase.co") ||
      host.endsWith(".supabase.in") ||
      host === "res.cloudinary.com"
    );
  } catch {
    return false;
  }
}

  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      loading={loading}
      unoptimized={!isNextImageOptimizableHost(src)}
      onError={() => setErrorSrc(src)}
      className={className}
    />
  );
}
