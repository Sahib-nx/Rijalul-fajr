import React from "react";
import { NavbarLoader } from "@/components/layout/NavbarLoader";
import { Footer } from "@/components/layout/Footer";
import { CommunitySubnav } from "@/components/community/CommunitySubnav";

export const dynamic = "force-dynamic";

export default function MemberLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[#183D32] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>
      <NavbarLoader />
      <CommunitySubnav />
      <main id="main-content" className="flex-1">
        {children}
      </main>
      <Footer />
    </div>
  );
}
