import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import * as Linking from "expo-linking";
import { useQueryClient } from "@tanstack/react-query";
import { classifyAppError } from "@/lib/format";
import {
  registerSupabaseAppStateRefresh,
  supabase,
} from "@/lib/supabase";
import type { Profile } from "@/types/database";

function normalizeAuthError(error: { message?: string }): string {
  const msg = (error.message ?? "").trim();
  const lower = msg.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "Incorrect email or password. Please check your details and try again.";
  }
  if (lower.includes("email not confirmed")) {
    return "Please verify your email address from the confirmation link before signing in.";
  }
  if (lower.includes("user already registered")) {
    return "An account with this email already exists. Try signing in instead.";
  }
  if (lower.includes("rate limit")) {
    return "Too many attempts right now. Please wait a moment and try again.";
  }
  return classifyAppError({ message: msg }, "Authentication failed. Please try again.").message;
}

const PROFILE_COLUMNS =
  "id, display_name, avatar_url, bio, district, area, role, status, is_minor_managed, guardian_name, guardian_consent_confirmed, storage_bytes_used, created_at, updated_at";

export interface SignUpInput {
  displayName: string;
  email: string;
  password: string;
  district: string;
  isMinorManaged: boolean;
  guardianName?: string;
  guardianConsentConfirmed: boolean;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isActiveMember: boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (
    input: SignUpInput
  ) => Promise<{ error?: string; needsEmailConfirmation?: boolean }>;
  requestPasswordReset: (email: string) => Promise<{ error?: string }>;
  updatePassword: (newPassword: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<Profile | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const beforeSignOutHooks = new Set<() => Promise<void> | void>();

export function registerBeforeSignOutHook(
  hook: () => Promise<void> | void
): () => void {
  beforeSignOutHooks.add(hook);
  return () => {
    beforeSignOutHooks.delete(hook);
  };
}

async function fetchProfileForUser(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }
  return data as Profile;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const loadSessionAndProfile = useCallback(async (nextSession: Session | null) => {
    setSession(nextSession);
    if (!nextSession?.user) {
      setProfile(null);
      return;
    }
    const loaded = await fetchProfileForUser(nextSession.user.id);
    setProfile(loaded);
  }, []);

  useEffect(() => {
    let mounted = true;

    const cleanupAppState = registerSupabaseAppStateRefresh();

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        await loadSessionAndProfile(data.session ?? null);
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });

    const { data: authListener } = supabase.auth.onAuthStateChange(
      async (event, nextSession) => {
        if (!mounted) return;
        if (event === "TOKEN_REFRESHED") {
          setSession(nextSession ?? null);
          return;
        }
        await loadSessionAndProfile(nextSession ?? null);
        if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
          const userScopedPrefixes = [
            "memberships",
            "own-posts",
            "notifications",
            "unread-notifications",
            "media-upload-status",
            "community-feed",
            "post-detail",
            "salah-entries",
            "admin-overview",
            "admin-masjids",
            "admin-posts",
            "admin-reports",
            "admin-members",
            "admin-events",
            "admin-resources",
            "admin-moderation",
            "admin-messages",
          ];
          for (const prefix of userScopedPrefixes) {
            void queryClient.invalidateQueries({ queryKey: [prefix] });
          }
        }
      }
    );

    return () => {
      mounted = false;
      cleanupAppState();
      authListener.subscription.unsubscribe();
    };
  }, [loadSessionAndProfile, queryClient]);

  const refreshProfile = useCallback(async (): Promise<Profile | null> => {
    const userId = session?.user?.id;
    if (!userId) {
      setProfile(null);
      return null;
    }
    const loaded = await fetchProfileForUser(userId);
    setProfile(loaded);
    return loaded;
  }, [session?.user?.id]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      return { error: normalizeAuthError(error) };
    }
    if (data.session) {
      setSession(data.session);
    }
    return {};
  }, []);

  const signUp = useCallback(async (input: SignUpInput) => {
    const emailRedirectTo = Linking.createURL("/(auth)/login");
    const { data, error } = await supabase.auth.signUp({
      email: input.email.trim(),
      password: input.password,
      options: {
        emailRedirectTo,
        data: {
          display_name: input.displayName.trim(),
          district: input.district,
          is_minor_managed: input.isMinorManaged,
          guardian_name: input.isMinorManaged
            ? input.guardianName?.trim() ?? null
            : null,
          guardian_consent_confirmed: input.isMinorManaged
            ? input.guardianConsentConfirmed
            : false,
        },
      },
    });

    if (error) {
      return { error: normalizeAuthError(error) };
    }

    if (data.session) {
      await loadSessionAndProfile(data.session);
      return { needsEmailConfirmation: false };
    }

    return { needsEmailConfirmation: true };
  }, [loadSessionAndProfile]);

  const requestPasswordReset = useCallback(async (email: string) => {
    const redirectTo = Linking.createURL("/(auth)/update-password");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo,
    });
    if (error) {
      return { error: normalizeAuthError(error) };
    }
    return {};
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      return { error: normalizeAuthError(error) };
    }
    return {};
  }, []);

  const signOut = useCallback(async () => {
    await Promise.allSettled(
      [...beforeSignOutHooks].map((hook) => Promise.resolve(hook()))
    );
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    queryClient.clear();
  }, [queryClient]);

  const user = session?.user ?? null;
  const isAuthenticated = Boolean(user);
  const isActiveMember = Boolean(
    user && profile && profile.status === "active" && profile.role !== "visitor"
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      isLoading,
      isAuthenticated,
      isActiveMember,
      signIn,
      signUp,
      requestPasswordReset,
      updatePassword,
      signOut,
      refreshProfile,
    }),
    [
      session,
      user,
      profile,
      isLoading,
      isAuthenticated,
      isActiveMember,
      signIn,
      signUp,
      requestPasswordReset,
      updatePassword,
      signOut,
      refreshProfile,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return ctx;
}
