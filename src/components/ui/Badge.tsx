import React from "react";

type BadgeTone =
  | "sage"
  | "forest"
  | "gold"
  | "neutral"
  | "success"
  | "warning"
  | "danger";

const toneStyles: Record<BadgeTone, string> = {
  sage: "bg-[#DCE6DE] text-[#183D32] border-[#183D32]/10",
  forest: "bg-[#183D32] text-white border-transparent",
  gold: "bg-[#C6A66A]/18 text-[#7C5F2A] border-[#C6A66A]/35",
  neutral: "bg-[#F3F1E8] text-[#4D5E57] border-[#183D32]/10",
  success: "bg-emerald-50 text-emerald-800 border-emerald-200",
  warning: "bg-amber-50 text-amber-900 border-amber-200",
  danger: "bg-red-50 text-red-800 border-red-200",
};

export function Badge({
  children,
  tone = "sage",
  className = "",
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${toneStyles[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
