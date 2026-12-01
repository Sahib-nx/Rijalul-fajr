import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl =
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/about",
          "/chapters",
          "/events",
          "/gallery",
          "/resources",
          "/join",
          "/contact",
          "/community",
        ],
        disallow: [
          "/admin",
          "/admin/",
          "/api/",
          "/auth/",
          "/masjids/register",
          "/profile",
          "/salah-tracker",
          "/settings",
          "/notifications",
          "/community/create",
          "/community/post/",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
