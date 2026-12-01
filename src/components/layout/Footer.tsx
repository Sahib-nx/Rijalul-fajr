import React from "react";
import Link from "next/link";
import { ShieldCheck, MapPin, Mail } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";

export function Footer() {
  return (
    <footer className="border-t border-[#183D32]/12 bg-[#183D32] text-[#F3F1E8]">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-4">
            <Link href="/" className="inline-flex items-center gap-3.5 group">
              <BrandLogo
                size="footer"
                className="transition-transform duration-200 group-hover:scale-105"
              />
              <div>
                <p className="font-serif text-xl font-semibold text-white">
                  Rijāl al-Fajr Kashmir
                </p>
                <p className="font-arabic text-sm text-[#C6A66A]" dir="rtl">
                  رجال الفجر — كشمير
                </p>
              </div>
            </Link>
            <p className="text-sm leading-relaxed text-[#DCE6DE]/85">
              A community-driven initiative encouraging children, youth, and
              adults across the Kashmir Valley to rebuild a sincere, joyful bond
              with the Masjid and congregational Fajr prayer.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A] mb-4">
              Initiative
            </h3>
            <ul className="space-y-2.5 text-sm text-[#DCE6DE]/85">
              <li>
                <Link href="/about" className="hover:text-white transition">
                  About the Movement
                </Link>
              </li>
              <li>
                <Link href="/masjids" className="hover:text-white transition">
                  Explore Masjids
                </Link>
              </li>
              <li>
                <Link href="/events" className="hover:text-white transition">
                  Upcoming Events
                </Link>
              </li>
              <li>
                <Link href="/gallery" className="hover:text-white transition">
                  Community Gallery
                </Link>
              </li>
              <li>
                <Link href="/resources" className="hover:text-white transition">
                  Beneficial Resources
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A] mb-4">
              Community
            </h3>
            <ul className="space-y-2.5 text-sm text-[#DCE6DE]/85">
              <li>
                <Link href="/community" className="hover:text-white transition">
                  Community Feed
                </Link>
              </li>
              <li>
                <Link href="/join" className="hover:text-white transition">
                  Join a Masjid
                </Link>
              </li>
              <li>
                <Link href="/masjids/register" className="hover:text-white transition">
                  Register a Masjid
                </Link>
              </li>
              <li>
                <Link href="/contact" className="hover:text-white transition">
                  Contact Coordinators
                </Link>
              </li>
              <li>
                <Link href="/auth/login" className="hover:text-white transition">
                  Member Sign In
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
              Safeguarding &amp; Valley Presence
            </h3>
            <div className="flex items-start gap-2.5 text-xs text-[#DCE6DE]/85 leading-relaxed">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#C6A66A] mt-0.5" />
              <span>
                All community posts undergo human moderation prior to
                publication. Participation by minors requires parent or
                guardian oversight and consent.
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-[#DCE6DE]/85">
              <MapPin className="h-4 w-4 shrink-0 text-[#C6A66A]" />
              <span>Across the Kashmir Valley</span>
            </div>
            <div className="flex items-center gap-2 text-xs text-[#DCE6DE]/85">
              <Mail className="h-4 w-4 shrink-0 text-[#C6A66A]" />
              <Link href="/contact" className="underline underline-offset-4 hover:text-white">
                Reach the valley coordination team
              </Link>
            </div>
          </div>
        </div>

        <div className="mt-12 border-t border-white/10 pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#DCE6DE]/70">
          <p>
            © {new Date().getFullYear()} Rijāl al-Fajr Kashmir. Community
            initiative inspired by the Rijāl al-Fajr movement.
          </p>
          <p>Built with sincerity, privacy, and safeguarding first.</p>
        </div>
      </div>
    </footer>
  );
}
