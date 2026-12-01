import React from "react";
import type { Metadata } from "next";
import Image from "next/image";
import { ShieldCheck, Sunrise, Users, HeartHandshake } from "lucide-react";
import { SectionHeading } from "@/components/ui/Card";
import { ButtonLink } from "@/components/ui/Button";
import { GeometricDivider } from "@/components/ui/GeometricPattern";

export const metadata: Metadata = {
  title: "About the Initiative",
  description:
    "Learn about Rijāl al-Fajr Kashmir, its inspiration, mission, vision, values, and safeguarding commitments.",
};

export default function AboutPage() {
  return (
    <div className="py-12 sm:py-20">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-16">
        <div className="text-center max-w-3xl mx-auto">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
            About the Initiative
          </p>
          <h1 className="mt-3 font-serif text-4xl sm:text-5xl font-semibold text-[#183D32]">
            What is Rijāl al-Fajr Kashmir?
          </h1>
          <p className="mt-5 text-base sm:text-lg leading-relaxed text-[#4D5E57]">
            Rijāl al-Fajr Kashmir is a grassroots community initiative inspired
            by the Rijāl al-Fajr movement originating in Algeria. It seeks to
            help children, teenagers, and adults across the Kashmir Valley build
            an enduring, joyful connection with the Masjid and the Fajr prayer
            in congregation.
          </p>
        </div>

        <div className="relative aspect-[16/9] overflow-hidden rounded-3xl border border-[#183D32]/12 shadow-md">
          <Image
            src="/images/about-masjid-courtyard.jpg"
            alt="Peaceful Kashmiri mosque courtyard at pre-dawn light"
            fill
            sizes="(max-width: 1024px) 100vw, 960px"
            priority
            className="object-cover"
          />
        </div>

        <div className="grid gap-10 md:grid-cols-2">
          <div className="rounded-2xl border border-[#183D32]/10 bg-white p-7 space-y-3">
            <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
              Why This Initiative Exists
            </h2>
            <p className="text-sm leading-relaxed text-[#4D5E57]">
              Modern routines, late nights, and digital distractions quietly
              pull families—especially young people—away from the calm spiritual
              rhythm of dawn. Yet across Kashmir&apos;s towns and villages, the
              Masjid remains right at the heart of every neighbourhood.
            </p>
            <p className="text-sm leading-relaxed text-[#4D5E57]">
              By turning the earliest morning hour into a shared, welcoming
              community habit—with parents, elders, and youth walking together
              to the Masjid—faith becomes lived warmth rather than isolated
              routine.
            </p>
          </div>

          <div className="rounded-2xl border border-[#183D32]/10 bg-white p-7 space-y-3">
            <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
              Mission &amp; Vision
            </h2>
            <p className="text-sm leading-relaxed text-[#4D5E57]">
              <strong className="text-[#183D32]">Mission:</strong> Nurture
              consistent congregational Fajr attendance across Kashmir through
              trusted local Masjid communities, uplifting mentorship, and safe
              family participation.
            </p>
            <p className="text-sm leading-relaxed text-[#4D5E57]">
              <strong className="text-[#183D32]">Vision:</strong> A Valley
              connected by sincere hearts who begin each day in worship, mutual
              respect, and care for their local community.
            </p>
          </div>
        </div>

        <GeometricDivider />

        <div>
          <SectionHeading
            align="center"
            eyebrow="Core Principles"
            title="Values that guide every Masjid community"
          />
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: <Sunrise className="h-5 w-5" />,
                title: "Sincerity (Ikhlāṣ)",
                desc: "Every gathering prioritises devotion and humility over display, numbers, or competition.",
              },
              {
                icon: <Users className="h-5 w-5" />,
                title: "Community Unity",
                desc: "Bridging generations and districts across Kashmir with dignity and neighbourly care.",
              },
              {
                icon: <ShieldCheck className="h-5 w-5" />,
                title: "Child Safeguarding",
                desc: "Parent-guided youth participation, zero public exposure of minors' private info, and moderated media.",
              },
              {
                icon: <HeartHandshake className="h-5 w-5" />,
                title: "Local Stewardship",
                desc: "Each local community serves its own neighbourhood Masjid peacefully under accountable representatives.",
              },
            ].map((val) => (
              <div
                key={val.title}
                className="rounded-2xl border border-[#183D32]/10 bg-white p-6"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#DCE6DE] text-[#183D32]">
                  {val.icon}
                </div>
                <h3 className="mt-4 font-serif text-xl font-semibold text-[#183D32]">
                  {val.title}
                </h3>
                <p className="mt-2 text-sm text-[#4D5E57] leading-relaxed">
                  {val.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-[#183D32]/12 bg-[#183D32] p-8 sm:p-10 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div>
            <h2 className="font-serif text-2xl sm:text-3xl font-semibold">
              How your community can participate
            </h2>
            <p className="mt-2 text-sm text-[#DCE6DE] max-w-xl leading-relaxed">
              Join an existing Masjid in your district, enquire as a parent or
              guardian, or register a local Masjid community.
            </p>
          </div>
          <ButtonLink
            href="/join"
            className="!bg-[#C6A66A] !text-[#17221E] hover:!bg-[#d3b67d] shrink-0"
          >
            Get Involved
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
