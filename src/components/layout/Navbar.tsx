"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X, User, ShieldCheck, Bell, CheckCircle2 } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

export interface NavUserSummary {
  id: string;
  displayName: string;
  role: string;
  unreadNotifications: number;
}

const publicLinks = [
  { href: "/about", label: "About" },
  { href: "/masjids", label: "Masjids" },
  { href: "/events", label: "Events" },
  { href: "/gallery", label: "Gallery" },
  { href: "/resources", label: "Resources" },
  { href: "/community", label: "Community" },
  { href: "/join", label: "Join" },
  { href: "/contact", label: "Contact" },
];

export function Navbar({
  user,
  authLoading = false,
}: {
  user?: NavUserSummary | null;
  authLoading?: boolean;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isAdminRole =
    user &&
    ["chapter_coordinator", "moderator", "super_admin"].includes(user.role);

  return (
    <header className="sticky top-0 z-40 border-b border-[#183D32]/10 bg-[#F3F1E8]/92 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="flex items-center gap-2.5 group shrink-0"
          onClick={() => setMobileOpen(false)}
        >
          <BrandLogo
            size="header"
            priority
            className="transition-transform duration-200 group-hover:scale-105"
          />
          <div className="leading-tight">
            <span className="block font-serif text-lg font-semibold tracking-tight text-[#183D32]">
              Rijāl al-Fajr
            </span>
            <span className="block text-[10px] font-medium uppercase tracking-[0.2em] text-[#4D5E57]">
              Kashmir
            </span>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav
          aria-label="Main navigation"
          className="hidden lg:flex items-center gap-1"
        >
          {publicLinks.map((link) => {
            const active =
              pathname === link.href || pathname.startsWith(`${link.href}/`);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-[#DCE6DE] text-[#183D32]"
                    : "text-[#263B35] hover:bg-[#DCE6DE]/50 hover:text-[#183D32]"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Desktop Auth Actions */}
        <div className="hidden lg:flex items-center gap-2.5">
          {authLoading ? (
            <div
              aria-hidden="true"
              className="h-9 w-28 animate-pulse rounded-xl bg-[#DCE6DE]/70"
            />
          ) : user ? (
            <>
              <Link
                href="/salah-tracker"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#183D32]/15 bg-[#F4F6F1] px-3 py-1.5 text-xs font-semibold text-[#183D32] hover:bg-[#DCE6DE]/70 transition"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-[#1E5B46]" />
                Salah Tracker
              </Link>
              <Link
                href="/notifications"
                aria-label="Notifications"
                className="relative rounded-xl p-2 text-[#183D32] hover:bg-[#DCE6DE]/60 transition"
              >
                <Bell className="h-4.5 w-4.5" />
                {user.unreadNotifications > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#C6A66A]" />
                )}
              </Link>
              {isAdminRole && (
                <Link
                  href="/admin"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C6A66A]/45 bg-[#C6A66A]/15 px-3 py-1.5 text-xs font-semibold text-[#183D32] hover:bg-[#C6A66A]/25 transition"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Admin
                </Link>
              )}
              <Link
                href="/profile"
                className="inline-flex items-center gap-2 rounded-xl bg-[#183D32] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#263B35] transition"
              >
                <User className="h-3.5 w-3.5 text-[#C6A66A]" />
                <span className="max-w-28 truncate">{user.displayName}</span>
              </Link>
            </>
          ) : (
            <>
              <Link
                href="/auth/login"
                className="rounded-xl px-3.5 py-2 text-sm font-medium text-[#183D32] hover:bg-[#DCE6DE]/60 transition"
              >
                Sign in
              </Link>
              <Link
                href="/join"
                className="rounded-xl bg-[#183D32] px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-[#263B35] transition"
              >
                Join Movement
              </Link>
            </>
          )}
        </div>

        {/* Mobile menu trigger */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="inline-flex lg:hidden items-center justify-center rounded-xl p-2 text-[#183D32] hover:bg-[#DCE6DE]/60"
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="overflow-hidden border-t border-[#183D32]/10 bg-[#F3F1E8] lg:hidden motion-safe:animate-[fadeSlideUp_0.18s_ease-out_both]">
          <div className="space-y-1 px-4 py-4">
              {publicLinks.map((link) => {
                const active =
                  pathname === link.href || pathname.startsWith(`${link.href}/`);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileOpen(false)}
                    className={`block rounded-xl px-3.5 py-2.5 text-sm font-medium ${
                      active
                        ? "bg-[#DCE6DE] text-[#183D32]"
                        : "text-[#263B35] hover:bg-[#DCE6DE]/50"
                    }`}
                  >
                    {link.label}
                  </Link>
                );
              })}

              <div className="pt-3 mt-3 border-t border-[#183D32]/10 flex flex-col gap-2">
                {authLoading ? (
                  <div
                    aria-hidden="true"
                    className="h-10 w-full animate-pulse rounded-xl bg-[#DCE6DE]/70"
                  />
                ) : user ? (
                  <>
                    <Link
                      href="/salah-tracker"
                      onClick={() => setMobileOpen(false)}
                      className="flex items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-[#183D32] bg-[#F4F6F1] border border-[#183D32]/15"
                    >
                      <CheckCircle2 className="h-4 w-4 text-[#1E5B46]" />
                      <span>Salah Tracker</span>
                    </Link>
                    <Link
                      href="/notifications"
                      onClick={() => setMobileOpen(false)}
                      className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#183D32] bg-white border border-[#183D32]/10"
                    >
                      <span>Notifications</span>
                      {user.unreadNotifications > 0 && (
                        <span className="rounded-full bg-[#C6A66A] px-2 py-0.5 text-xs font-semibold text-white">
                          {user.unreadNotifications}
                        </span>
                      )}
                    </Link>
                    {isAdminRole && (
                      <Link
                        href="/admin"
                        onClick={() => setMobileOpen(false)}
                        className="rounded-xl bg-[#C6A66A]/20 px-3.5 py-2.5 text-center text-sm font-semibold text-[#183D32]"
                      >
                        Administration Dashboard
                      </Link>
                    )}
                    <Link
                      href="/profile"
                      onClick={() => setMobileOpen(false)}
                      className="rounded-xl bg-[#183D32] px-3.5 py-2.5 text-center text-sm font-medium text-white"
                    >
                      Profile ({user.displayName})
                    </Link>
                  </>
                ) : (
                  <>
                    <Link
                      href="/auth/login"
                      onClick={() => setMobileOpen(false)}
                      className="rounded-xl border border-[#183D32]/20 bg-white px-3.5 py-2.5 text-center text-sm font-medium text-[#183D32]"
                    >
                      Sign in
                    </Link>
                    <Link
                      href="/join"
                      onClick={() => setMobileOpen(false)}
                      className="rounded-xl bg-[#183D32] px-3.5 py-2.5 text-center text-sm font-medium text-white"
                    >
                      Join the Initiative
                    </Link>
                  </>
                )}
              </div>
            </div>
        </div>
      )}
    </header>
  );
}
