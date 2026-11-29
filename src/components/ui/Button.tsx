import React from "react";
import Link from "next/link";

type Variant = "primary" | "secondary" | "outline" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variantStyles: Record<Variant, string> = {
  primary:
    "bg-[#183D32] text-[#FFFFFF] hover:bg-[#263B35] shadow-sm border border-transparent",
  secondary:
    "bg-[#DCE6DE] text-[#183D32] hover:bg-[#cddbd0] border border-[#183D32]/10",
  outline:
    "bg-transparent text-[#183D32] border border-[#183D32]/25 hover:bg-[#DCE6DE]/50 hover:border-[#183D32]/45",
  ghost: "bg-transparent text-[#183D32] hover:bg-[#DCE6DE]/45 border border-transparent",
  danger:
    "bg-[#8B2E2E] text-white hover:bg-[#732323] border border-transparent shadow-sm",
};

const sizeStyles: Record<Size, string> = {
  sm: "px-3.5 py-2 text-xs font-medium rounded-lg gap-1.5",
  md: "px-5 py-2.5 text-sm font-medium rounded-xl gap-2",
  lg: "px-6 py-3.5 text-base font-medium rounded-xl gap-2.5",
};

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center transition-all duration-200 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${variantStyles[variant]} ${sizeStyles[size]} ${className}`}
      {...props}
    >
      {loading && (
        <span
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      )}
      {children}
    </button>
  );
}

export interface ButtonLinkProps {
  href: string;
  variant?: Variant;
  size?: Size;
  className?: string;
  children: React.ReactNode;
}

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className = "",
  children,
}: ButtonLinkProps) {
  return (
    <Link
      href={href}
      className={`inline-flex items-center justify-center transition-all duration-200 ${variantStyles[variant]} ${sizeStyles[size]} ${className}`}
    >
      {children}
    </Link>
  );
}
