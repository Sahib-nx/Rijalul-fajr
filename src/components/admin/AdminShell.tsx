"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  MapPin,
  FileCheck2,
  Calendar,
  BookOpen,
  Flag,
  Mail,
  ArrowLeft,
} from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";
import type { UserRole } from "@/lib/types/database";

const NAV_ITEMS: Array<{
  href: string;
  label: string;
  icon: React.ReactNode;
  roles: UserRole[];
}> = [
  {
    href: "/admin",
    label: "Overview",
    icon: <LayoutDashboard className="h-4 w-4" />,
    roles: ["chapter_coordinator", "moderator", "super_admin"],
  },
  {
    href: "/admin/posts",
    label: "Post Moderation",
    icon: <FileCheck2 className="h-4 w-4" />,
    roles: ["moderator", "super_admin"],
  },
  {
    href: "/admin/reports",
    label: "Reports",
    icon: <Flag className="h-4 w-4" />,
    roles: ["moderator", "super_admin"],
  },
  {
    href: "/admin/messages",
    label: "Contact Messages",
    icon: <Mail className="h-4 w-4" />,
    roles: ["moderator", "super_admin"],
  },
  {
    href: "/admin/masjids",
    label: "Masjids & Requests",
    icon: <MapPin className="h-4 w-4" />,
    roles: ["chapter_coordinator", "moderator", "super_admin"],
  },
  {
    href: "/admin/events",
    label: "Events",
    icon: <Calendar className="h-4 w-4" />,
    roles: ["chapter_coordinator", "moderator", "super_admin"],
  },
  {
    href: "/admin/resources",
    label: "Resources",
    icon: <BookOpen className="h-4 w-4" />,
    roles: ["moderator", "super_admin"],
  },
  {
    href: "/admin/members",
    label: "Members & Roles",
    icon: <Users className="h-4 w-4" />,
    roles: ["moderator", "super_admin"],
  },
];

export function AdminShell({
  role,
  displayName,
  unreadContactMessages = 0,
  children,
}: {
  role: UserRole;
  displayName: string;
  unreadContactMessages?: number;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const visibleItems = NAV_ITEMS.filter((item) => item.roles.includes(role));

  return (
    <div className="min-h-screen bg-[#F3F1E8] flex flex-col lg:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[#C6A66A] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#17221E]"
      >
        Skip to main content
      </a>
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-[#183D32]/12 bg-[#183D32] text-white">
        <div className="p-4 sm:p-5 flex items-center justify-between gap-3 lg:block border-b border-white/10">
          <Link href="/" className="flex items-center gap-2.5 group min-w-0">
            <BrandLogo
              size="admin"
              className="transition-transform duration-200 group-hover:scale-105"
            />
            <div className="min-w-0">
              <p className="font-serif text-base font-semibold leading-tight truncate">
                Rijāl al-Fajr
              </p>
              <p className="text-[10px] uppercase tracking-[0.16em] text-[#C6A66A]">
                Stewardship Console
              </p>
            </div>
          </Link>
          <p className="lg:mt-3 text-right lg:text-left text-xs text-[#DCE6DE] shrink-0">
            {displayName} ·{" "}
            <span className="capitalize text-[#C6A66A]">
              {role === "chapter_coordinator"
                ? "Masjid coordinator"
                : role.replace("_", " ")}
            </span>
          </p>
        </div>

        <nav
          aria-label="Admin navigation"
          className="flex lg:flex-col gap-1 overflow-x-auto p-3"
        >
          {visibleItems.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== "/admin" && pathname.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center justify-between gap-2 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-xs font-medium transition ${
                  active
                    ? "bg-[#C6A66A] text-[#17221E] font-semibold"
                    : "text-[#DCE6DE] hover:bg-[#263B35] hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.href === "/admin/messages" && unreadContactMessages > 0 && (
                  <span
                    aria-label={`${unreadContactMessages} unread contact messages`}
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                      active
                        ? "bg-[#183D32] text-white"
                        : "bg-[#C6A66A] text-[#17221E]"
                    }`}
                  >
                    {unreadContactMessages}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="hidden lg:block p-4 mt-auto border-t border-white/10">
          <Link
            href="/community"
            className="inline-flex items-center gap-2 text-xs text-[#DCE6DE] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Community
          </Link>
        </div>
      </aside>

      {/* Main Content */}
      <main
        id="main-content"
        className="flex-1 p-5 sm:p-8 lg:p-10 max-w-7xl w-full mx-auto"
      >
        {children}
      </main>
    </div>
  );
}
