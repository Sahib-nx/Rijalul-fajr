import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Building2, Lock } from "lucide-react";
import { requireActiveMember } from "@/lib/auth/session";
import { normalizeKashmirDistrict } from "@/lib/constants/districts";
import { MasjidRegistrationForm } from "@/components/masjids/MasjidRegistrationForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Register a Masjid",
  description:
    "Register a local Masjid community with Rijāl al-Fajr Kashmir and help members discover and connect with their local community.",
  robots: { index: false, follow: false },
};

export default async function RegisterMasjidPage() {
  const session = await requireActiveMember("/masjids/register");
  const normalizedDefaultDistrict = session.profile.district
    ? normalizeKashmirDistrict(session.profile.district) ?? ""
    : "";

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 space-y-8">
        <div>
          <Link
            href="/masjids"
            className="inline-flex items-center gap-2 text-xs font-medium text-[#4D5E57] hover:text-[#183D32]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Explore Masjids
          </Link>

          <div className="mt-4 space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#183D32]/15 bg-[#DCE6DE]/60 px-3 py-1 text-xs font-semibold text-[#183D32]">
              <Building2 className="h-3.5 w-3.5 text-[#1E5B46]" />
              Local Community Listing
            </div>
            <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#183D32]">
              Register a Masjid
            </h1>
            <p className="text-sm sm:text-base text-[#4D5E57] max-w-2xl leading-relaxed">
              Register a local Masjid community with Rijāl al-Fajr Kashmir and
              help members discover and connect with their local community.
            </p>
            <p className="inline-flex items-center gap-1.5 text-xs text-[#4D5E57]">
              <Lock className="h-3.5 w-3.5 text-[#C6A66A]" />
              Representative contact information stays private for
              administrator review.
            </p>
          </div>
        </div>

        <MasjidRegistrationForm
          defaultDistrict={normalizedDefaultDistrict}
          defaultArea={session.profile.area ?? ""}
          defaultRepName={session.profile.display_name}
          accountEmail={session.email ?? ""}
        />
      </div>
    </div>
  );
}
