import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Profile, UserRole } from "@/lib/types/database";

export interface SessionContext {
  userId: string;
  email: string | null;
  profile: Profile;
  unreadNotifications: number;
}

const ROLE_WEIGHT: Record<UserRole, number> = {
  visitor: 0,
  member: 1,
  chapter_coordinator: 2,
  moderator: 3,
  super_admin: 4,
};

export function hasAtLeastRole(
  userRole: UserRole,
  requiredRole: UserRole
): boolean {
  return ROLE_WEIGHT[userRole] >= ROLE_WEIGHT[requiredRole];
}

// Memoized per-request via React cache() so layout, page, and nested server
// components share a single auth + profile + unread-count lookup.
export const getSessionContext = cache(
  async (): Promise<SessionContext | null> => {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;

    let user = null;
    try {
      const { data } = await supabase.auth.getUser();
      user = data.user;
    } catch {
      return null;
    }

    if (!user) return null;

    const [{ data: profile }, unreadRpc] = await Promise.all([
      supabase
        .from("profiles")
        .select(
          "id, display_name, avatar_url, bio, district, area, role, status, is_minor_managed, guardian_name, guardian_consent_confirmed, storage_bytes_used, created_at, updated_at"
        )
        .eq("id", user.id)
        .single(),
      supabase.rpc("get_user_unread_notification_count"),
    ]);

    if (!profile) return null;

    let unreadNotifications =
      typeof unreadRpc.data === "number" ? unreadRpc.data : null;

    if (unreadRpc.error || unreadNotifications === null) {
      const fiveDaysAgo = new Date(
        Date.now() - 5 * 24 * 60 * 60 * 1000
      ).toISOString();
      const { count } = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", user.id)
        .eq("is_read", false)
        .gte("created_at", fiveDaysAgo);
      unreadNotifications = count ?? 0;
    }

    return {
      userId: user.id,
      email: user.email ?? null,
      profile: profile as Profile,
      unreadNotifications,
    };
  }
);

export async function requireActiveMember(
  redirectTo = "/community"
): Promise<SessionContext> {
  const session = await getSessionContext();
  if (!session) {
    redirect(`/auth/login?redirectTo=${encodeURIComponent(redirectTo)}`);
  }
  if (session.profile.status !== "active") {
    redirect("/profile?notice=account-restricted");
  }
  return session;
}

export async function requireRole(
  allowedRoles: UserRole[],
  redirectTo = "/admin"
): Promise<SessionContext> {
  const session = await requireActiveMember(redirectTo);
  if (!allowedRoles.includes(session.profile.role)) {
    redirect("/community?notice=unauthorized");
  }
  return session;
}

export async function getNavUserSummary() {
  const session = await getSessionContext();
  if (!session) return null;
  return {
    id: session.userId,
    displayName: session.profile.display_name,
    role: session.profile.role,
    unreadNotifications: session.unreadNotifications,
  };
}
