import React from "react";

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

export function FadeIn({
  children,
  delay = 0,
  className = "",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <div
      style={delay > 0 ? { animationDelay: `${Math.round(delay * 1000)}ms` } : undefined}
      className={`motion-safe:animate-[fadeSlideUp_0.4s_cubic-bezier(0.22,1,0.36,1)_both] ${className}`}
    >
      {children}
    </div>
  );
}

export function PageShellMotion({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`motion-safe:animate-[fadeSlideUp_0.3s_cubic-bezier(0.22,1,0.36,1)_both] ${className}`}
    >
      {children}
    </div>
  );
}
