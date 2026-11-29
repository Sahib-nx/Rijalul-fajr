import type { MetadataRoute } from "next";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl =
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  const staticRoutes: MetadataRoute.Sitemap = [
    "",
    "/about",
    "/chapters",
    "/events",
    "/gallery",
    "/resources",
    "/community",
    "/join",
    "/contact",
  ].map((route) => ({
    url: `${baseUrl}${route}`,
    lastModified: new Date(),
    changeFrequency: route === "" || route === "/community" ? "daily" : "weekly",
    priority: route === "" ? 1.0 : 0.8,
  }));

  const supabase = await createSupabaseServerClient();
  if (!supabase) return staticRoutes;

  const [{ data: chapters }, { data: events }] = await Promise.all([
    supabase
      .from("chapters")
      .select("slug, updated_at")
      .eq("status", "active")
      .limit(200),
    supabase
      .from("events")
      .select("slug, updated_at")
      .eq("status", "published")
      .limit(200),
  ]);

  const chapterEntries: MetadataRoute.Sitemap = (chapters ?? []).map((c) => ({
    url: `${baseUrl}/chapters/${c.slug}`,
    lastModified: c.updated_at ? new Date(c.updated_at as string) : new Date(),
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  const eventEntries: MetadataRoute.Sitemap = (events ?? []).map((e) => ({
    url: `${baseUrl}/events/${e.slug}`,
    lastModified: e.updated_at ? new Date(e.updated_at as string) : new Date(),
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  return [...staticRoutes, ...chapterEntries, ...eventEntries];
}
