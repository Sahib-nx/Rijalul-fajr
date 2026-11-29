import React from "react";
import type { Metadata } from "next";
import { MapPin, ShieldCheck, Mail } from "lucide-react";
import { ContactForm } from "@/components/public/ContactForm";

export const metadata: Metadata = {
  title: "Contact",
  description:
    "Reach the Rijāl al-Fajr Kashmir coordination team for general enquiries, safeguarding, or chapter support.",
};

export default function ContactPage() {
  return (
    <div className="py-12 sm:py-16">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
              Get in Touch
            </p>
            <h1 className="font-serif text-4xl font-semibold text-[#183D32]">
              Contact Coordinators
            </h1>
            <p className="text-sm sm:text-base text-[#4D5E57] leading-relaxed">
              Have a question about local Fajr gatherings, safeguarding,
              parent/guardian involvement, or Masjid coordination? Send a
              message below.
            </p>

            <div className="space-y-4">
              <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5 flex gap-3">
                <MapPin className="h-5 w-5 shrink-0 text-[#C6A66A]" />
                <div className="text-sm">
                  <p className="font-semibold text-[#183D32]">
                    Geographic Focus
                  </p>
                  <p className="text-xs text-[#4D5E57] mt-0.5">
                    All 10 districts across the Kashmir Valley
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5 flex gap-3">
                <ShieldCheck className="h-5 w-5 shrink-0 text-[#183D32]" />
                <div className="text-sm">
                  <p className="font-semibold text-[#183D32]">
                    Safeguarding &amp; Privacy Enquiries
                  </p>
                  <p className="text-xs text-[#4D5E57] mt-0.5">
                    Parents and community members may raise any safeguarding or
                    media concern directly via this form.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-[#183D32]/10 bg-white p-5 flex gap-3">
                <Mail className="h-5 w-5 shrink-0 text-[#183D32]" />
                <div className="text-sm">
                  <p className="font-semibold text-[#183D32]">
                    Response Practice
                  </p>
                  <p className="text-xs text-[#4D5E57] mt-0.5">
                    Messages are reviewed by verified platform moderators and
                    administrators.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-3xl border border-[#183D32]/12 bg-white p-6 sm:p-9 shadow-xs">
              <ContactForm />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
