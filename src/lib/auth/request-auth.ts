import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { getSupabasePublicEnv, hasSupabasePublicEnv } from "@/lib/supabase/env";
import { createTimedFetch } from "@/lib/supabase/fetch";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Profile, UserRole } from "@/lib/types/database";

const bearerTimedFetch = createTimedFetch(8000);

const PROFILE_SELECT_COLUMNS =
  "id, display_name, avatar_url, bio, district, area, role, status, is_minor_managed, guardian_name, guardian_consent_confirmed, storage_bytes_used, created_at, updated_at";

export interface RequestSessionContext {
  userId: string;
  email: string | null;
  profile: Profile;
  supabase: SupabaseClient;
  authMode: "bearer" | "cookie";
}

export type RequestAuthResult =
  | { status: "authenticated"; context: RequestSessionContext }
  | { status: "anonymous" }
  | { status: "invalid_bearer"; error: string };

function createBearerSupabaseClient(token: string): SupabaseClient {
  const { url, anonKey } = getSupabasePublicEnv();
  return createClient(url, anonKey, {
    global: {
      fetch: bearerTimedFetch,
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Resolves authentication for HTTP Route Handlers:
 * - If an explicit `Authorization` header is present, strictly validates the
 *   Bearer JWT via `supabase.auth.getUser(token)` and NEVER falls back to cookies.
 * - Otherwise preserves standard Next.js cookie-based authentication.
 */
export async function resolveRequestSession(
  request: Request
): Promise<RequestAuthResult> {
  const authHeader = request.headers.get("authorization");

  if (authHeader !== null) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const token = match?.[1]?.trim() ?? "";

    if (!token) {
      return {
        status: "invalid_bearer",
        error: "Invalid Authorization header format.",
      };
    }

    if (!hasSupabasePublicEnv()) {
      return {
        status: "invalid_bearer",
        error: "Authentication service is not configured.",
      };
    }

    const supabase = createBearerSupabaseClient(token);
    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser(
        token
      );
      if (userErr || !userData.user) {
        return {
          status: "invalid_bearer",
          error: "Invalid or expired access token.",
        };
      }

      const { data: profile, error: profileErr } = await supabase
        .from("profiles")
        .select(PROFILE_SELECT_COLUMNS)
        .eq("id", userData.user.id)
        .single();

      if (profileErr || !profile) {
        return {
          status: "invalid_bearer",
          error: "Member profile not found.",
        };
      }

      return {
        status: "authenticated",
        context: {
          userId: userData.user.id,
          email: userData.user.email ?? null,
          profile: profile as Profile,
          supabase,
          authMode: "bearer",
        },
      };
    } catch {
      return {
        status: "invalid_bearer",
        error: "Unable to verify access token.",
      };
    }
  }

  // Cookie-based fallback strictly when no Authorization header was sent
  const [session, supabase] = await Promise.all([
    getSessionContext(),
    createSupabaseServerClient(),
  ]);

  if (!session || !supabase) {
    return { status: "anonymous" };
  }

  return {
    status: "authenticated",
    context: {
      userId: session.userId,
      email: session.email,
      profile: session.profile,
      supabase,
      authMode: "cookie",
    },
  };
}

export async function requireActiveMemberFromRequest(
  request: Request,
  options?: {
    unauthenticatedMessage?: string;
    restrictedMessage?: string;
    allowedRoles?: readonly UserRole[];
    allowVisitor?: boolean;
  }
): Promise<
  | { ok: true; context: RequestSessionContext }
  | { ok: false; response: NextResponse }
> {
  const auth = await resolveRequestSession(request);

  if (auth.status === "invalid_bearer") {
    return {
      ok: false,
      response: NextResponse.json({ error: auth.error }, { status: 401 }),
    };
  }

  if (auth.status === "anonymous") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: options?.unauthenticatedMessage ?? "Authentication required." },
        { status: 401 }
      ),
    };
  }

  if (
    auth.context.profile.status !== "active" ||
    (!options?.allowVisitor && auth.context.profile.role === "visitor")
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            options?.restrictedMessage ??
            "An active member account is required for this action.",
        },
        { status: 403 }
      ),
    };
  }

  if (
    options?.allowedRoles &&
    !options.allowedRoles.includes(auth.context.profile.role)
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "You do not have permission to perform this action." },
        { status: 403 }
      ),
    };
  }

  return { ok: true, context: auth.context };
}
