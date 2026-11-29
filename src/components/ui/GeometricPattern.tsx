import React from "react";

export function GeometricDivider({ className = "" }: { className?: string }) {
  return (
    <div
      className={`flex items-center justify-center gap-4 my-2 ${className}`}
      aria-hidden="true"
    >
      <div className="h-px flex-1 max-w-28 bg-gradient-to-r from-transparent to-[#C6A66A]/45" />
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        className="text-[#C6A66A]"
      >
        <path
          d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z"
          stroke="currentColor"
          strokeWidth="1.25"
        />
        <rect
          x="8.5"
          y="8.5"
          width="7"
          height="7"
          transform="rotate(45 12 12)"
          stroke="currentColor"
          strokeWidth="1"
          opacity="0.7"
        />
      </svg>
      <div className="h-px flex-1 max-w-28 bg-gradient-to-l from-transparent to-[#C6A66A]/45" />
    </div>
  );
}

export function SubtleLatticeBackdrop({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`pointer-events-none select-none ${className}`}
      aria-hidden="true"
      width="100%"
      height="100%"
    >
      <defs>
        <pattern
          id="kashmir-lattice"
          width="64"
          height="64"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M32 0L64 32L32 64L0 32Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.75"
          />
          <circle
            cx="32"
            cy="32"
            r="10"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.6"
          />
          <path
            d="M32 16L48 32L32 48L16 32Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.5"
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#kashmir-lattice)" />
    </svg>
  );
}
