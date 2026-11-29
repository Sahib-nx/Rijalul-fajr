import "server-only";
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

export async function getSessionContext(): Promise<SessionContext | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  if (!profile) return null;

  const { count } = await supabase
    .from("notifications")
    .select("*", { count: "exact", head: true })
    .eq("recipient_id", user.id)
    .eq("is_read", false);

  return {
    userId: user.id,
    email: user.email ?? null,
    profile: profile as Profile,
    unreadNotifications: count ?? 0,
  };
}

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
