import React from "react";
import Link from "next/link";

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  actionHref,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[#183D32]/20 bg-white/75 px-6 py-12 text-center">
      {icon && (
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#DCE6DE] text-[#183D32]">
          {icon}
        </div>
      )}
      <h3 className="font-serif text-xl font-semibold text-[#183D32]">
        {title}
      </h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-[#4D5E57] leading-relaxed">
        {description}
      </p>
      {actionLabel && actionHref && (
        <div className="mt-6">
          <Link
            href={actionHref}
            className="inline-flex items-center justify-center rounded-xl bg-[#183D32] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[#263B35]"
          >
            {actionLabel}
          </Link>
        </div>
      )}
    </div>
  );
}
