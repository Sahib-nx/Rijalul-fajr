import type { Metadata } from "next";
import {
  Cormorant_Garamond,
  Plus_Jakarta_Sans,
  Amiri,
} from "next/font/google";
import "./globals.css";
import { MotionProvider } from "@/components/providers/MotionProvider";
import { ToastProvider } from "@/components/providers/ToastProvider";
import { NavigationProgress } from "@/components/layout/NavigationProgress";

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-cormorant",
  display: "swap",
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const amiri = Amiri({
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
  variable: "--font-amiri",
  display: "swap",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Rijāl al-Fajr Kashmir — Returning Hearts to the Masjid at Dawn",
    template: "%s | Rijāl al-Fajr Kashmir",
  },
  description:
    "A community-driven initiative across the Kashmir Valley encouraging children, youth, and adults to build a lasting connection with the Masjid and congregational Fajr prayer.",
  icons: {
    icon: [{ url: "/images/rijal-al-fajr-logo.png", type: "image/png" }],
    shortcut: "/images/rijal-al-fajr-logo.png",
    apple: "/images/rijal-al-fajr-logo.png",
  },
  openGraph: {
    type: "website",
    locale: "en_IN",
    siteName: "Rijāl al-Fajr Kashmir",
    title: "Rijāl al-Fajr Kashmir — Returning Hearts to the Masjid at Dawn",
    description:
      "Connecting local Masjids across the Kashmir Valley around congregational Fajr prayer, youth mentorship, and family participation.",
    images: [
      {
        url: "/images/hero-kashmir-dawn.jpg",
        width: 1600,
        height: 900,
        alt: "Kashmiri wooden Masjid beside calm waters at Fajr dawn",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Rijāl al-Fajr Kashmir",
    description:
      "Returning hearts to the Masjid at dawn across the Kashmir Valley.",
    images: ["/images/hero-kashmir-dawn.jpg"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${cormorant.variable} ${plusJakarta.variable} ${amiri.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#F3F1E8] text-[#17221E] font-sans">
        <NavigationProgress />
        <MotionProvider>
          <ToastProvider>{children}</ToastProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
