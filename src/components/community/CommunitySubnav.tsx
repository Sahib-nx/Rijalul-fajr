"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Newspaper, PenSquare, Bell, User, Settings, CheckCircle2 } from "lucide-react";

const LINKS = [
  { href: "/community", label: "Feed", icon: Newspaper },
  { href: "/community/create", label: "Share Activity", icon: PenSquare },
  { href: "/salah-tracker", label: "Salah Tracker", icon: CheckCircle2 },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/profile", label: "Profile", icon: User },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function CommunitySubnav() {
  const pathname = usePathname();

  return (
    <div className="border-b border-[#183D32]/10 bg-white/75 backdrop-blur-xs">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <nav
          aria-label="Community navigation"
          className="flex items-center gap-1.5 overflow-x-auto py-2.5 no-scrollbar"
        >
          {LINKS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/community"
                ? pathname === "/community" ||
                  (pathname.startsWith("/community/") &&
                    pathname !== "/community/create")
                : pathname === item.href;

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                  active
                    ? "bg-[#183D32] text-white shadow-xs"
                    : "text-[#263B35] hover:bg-[#DCE6DE]/60"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
