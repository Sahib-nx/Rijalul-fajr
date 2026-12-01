import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { createTimedFetch } from "@/lib/supabase/fetch";

const proxyTimedFetch = createTimedFetch(4500);

const PROTECTED_MEMBER_PREFIXES = [
  "/community/create",
  "/masjids/register",
  "/notifications",
  "/profile",
  "/salah-tracker",
  "/settings",
];

function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-") && cookie.value.length > 0);
}

export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const pathname = request.nextUrl.pathname;

  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
  const isMemberProtected = PROTECTED_MEMBER_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  // Fast path: visitors without a Supabase session cookie skip remote auth
  // calls on public routes, and protected routes redirect immediately.
  if (!hasSupabaseAuthCookie(request)) {
    if (isAdminRoute || isMemberProtected) {
      const loginUrl = new URL("/auth/login", request.url);
      loginUrl.searchParams.set("redirectTo", pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  if (!url || !anonKey) {
    return NextResponse.next();
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(url, anonKey, {
    global: {
      fetch: proxyTimedFetch,
    },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  let userId: string | null = null;
  let transientAuthFailure = false;
  try {
    // getClaims() validates asymmetric JWTs locally via cached JWKS while still
    // refreshing expired sessions (and falls back to getUser() on symmetric keys).
    const { data, error } = await supabase.auth.getClaims();
    const sub = data?.claims?.sub;
    userId = typeof sub === "string" && sub.length > 0 ? sub : null;
    if (
      !userId &&
      error &&
      (error.name === "AuthRetryableFetchError" ||
        error.status === 0 ||
        (error.status !== undefined && error.status >= 500))
    ) {
      transientAuthFailure = true;
    }
  } catch (err) {
    userId = null;
    if (
      err instanceof Error &&
      (err.name === "TimeoutError" ||
        err.name === "AbortError" ||
        err.name === "AuthRetryableFetchError")
    ) {
      transientAuthFailure = true;
    }
  }

  // Only redirect on confirmed invalid/expired sessions; let Server Components +
  // error boundaries handle transient upstream auth timeouts cleanly.
  if ((isAdminRoute || isMemberProtected) && !userId && !transientAuthFailure) {
    const loginUrl = new URL("/auth/login", request.url);
    loginUrl.searchParams.set("redirectTo", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|images/|.*\\.(?:svg|png|jpg|jpeg|webp)$).*)",
  ],
};
