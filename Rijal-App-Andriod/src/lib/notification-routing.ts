/**
 * Maps backend notification `link_url` values (which originate from web routes)
 * into valid Expo Router paths in the Android application.
 */
export function resolveAppRoute(
  linkUrl: string | null | undefined
): string | null {
  if (!linkUrl || typeof linkUrl !== "string") return null;

  const normalized = linkUrl.trim();
  if (!normalized) return null;

  // Strip query string / hash fragment for route prefix checks while
  // keeping clean path segments (e.g. /events/slug?ref=push -> /events/slug).
  const pathOnly = normalized.split(/[?#]/)[0] ?? "";
  if (!pathOnly) return null;

  if (pathOnly.startsWith("/community/post/")) {
    const id = pathOnly.slice("/community/post/".length);
    return id ? `/post/${id}` : "/(tabs)/community";
  }
  if (pathOnly.startsWith("/post/")) return pathOnly;
  if (pathOnly.startsWith("/events")) return pathOnly;
  if (pathOnly.startsWith("/masjids")) return pathOnly;
  if (pathOnly.startsWith("/chapters/")) {
    const slug = pathOnly.slice("/chapters/".length);
    return slug ? `/masjids/${slug}` : "/masjids";
  }
  if (pathOnly.startsWith("/community")) return "/(tabs)/community";
  if (pathOnly.startsWith("/profile")) return "/(tabs)/profile";
  if (pathOnly.startsWith("/notifications")) return "/(tabs)/notifications";
  if (pathOnly.startsWith("/settings")) return "/settings";
  if (pathOnly.startsWith("/gallery")) return "/gallery";
  if (pathOnly.startsWith("/join")) return "/join";
  if (pathOnly.startsWith("/admin/posts")) return "/admin/posts";
  if (
    pathOnly.startsWith("/admin/masjids") ||
    pathOnly.startsWith("/admin/chapters")
  ) {
    return "/admin/masjids";
  }
  if (pathOnly.startsWith("/admin/events")) return "/admin/events";
  if (pathOnly.startsWith("/admin/resources")) return "/admin/resources";
  if (pathOnly.startsWith("/admin/messages")) return "/admin/messages";
  if (pathOnly.startsWith("/admin/reports")) return "/admin/reports";
  if (pathOnly.startsWith("/admin/members")) return "/admin/members";
  if (pathOnly.startsWith("/admin")) return "/admin";
  if (pathOnly.startsWith("/salah-tracker")) return "/salah-tracker";
  if (pathOnly.startsWith("/contact")) return "/contact";
  if (pathOnly.startsWith("/about")) return "/about";
  if (pathOnly.startsWith("/resources")) return "/resources";

  return "/(tabs)/notifications";
}
