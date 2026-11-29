"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loginSchema, signupSchema } from "@/lib/validations/schemas";

export interface AuthActionResult {
  error?: string;
  success?: string;
}

function sanitizeRedirect(raw?: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/community";
  }
  return raw;
}

export async function loginAction(
  _prev: AuthActionResult,
  formData: FormData
): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      error:
        "Supabase authentication is not configured yet. Please add your environment variables first.",
    };
  }

  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid credentials." };
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return { error: error.message };
  }

  const redirectTo = sanitizeRedirect(
    formData.get("redirectTo")?.toString() ?? null
  );
  revalidatePath("/", "layout");
  redirect(redirectTo);
}

export async function signupAction(
  _prev: AuthActionResult,
  formData: FormData
): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      error:
        "Supabase authentication is not configured yet. Please add your environment variables first.",
    };
  }

  const isMinorManaged = formData.get("isMinorManaged") === "on";
  const guardianConsentConfirmed =
    formData.get("guardianConsentConfirmed") === "on";

  const parsed = signupSchema.safeParse({
    displayName: formData.get("displayName"),
    email: formData.get("email"),
    password: formData.get("password"),
    district: formData.get("district"),
    isMinorManaged,
    guardianName: formData.get("guardianName")?.toString() ?? "",
    guardianConsentConfirmed,
  });

  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ??
        "Please check your registration details.",
    };
  }

  const siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const redirectTo = sanitizeRedirect(
    formData.get("redirectTo")?.toString() ?? null
  );

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${siteUrl}/auth/callback?next=${encodeURIComponent(redirectTo)}`,
      data: {
        display_name: parsed.data.displayName,
        district: parsed.data.district,
        is_minor_managed: parsed.data.isMinorManaged,
        guardian_name: parsed.data.isMinorManaged
          ? parsed.data.guardianName
          : null,
        guardian_consent_confirmed: parsed.data.isMinorManaged
          ? parsed.data.guardianConsentConfirmed
          : false,
      },
    },
  });

  if (error) {
    return { error: error.message };
  }

  if (data.session) {
    revalidatePath("/", "layout");
    redirect(redirectTo);
  }

  return {
    success:
      "Account created. Please check your email to verify your address before signing in.",
  };
}

export async function signOutAction() {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    await supabase.auth.signOut();
  }
  revalidatePath("/", "layout");
  redirect("/");
}

export async function requestPasswordResetAction(
  _prev: AuthActionResult,
  formData: FormData
): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      error:
        "Supabase authentication is not configured yet. Please configure environment variables.",
    };
  }

  const email = formData.get("email")?.toString().trim() ?? "";
  if (!email) {
    return { error: "Please enter your email address." };
  }

  const siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${siteUrl}/auth/callback?next=/auth/update-password`,
  });

  if (error) {
    return { error: error.message };
  }

  return {
    success:
      "If an account exists for that email, a password reset link has been sent.",
  };
}

export async function updatePasswordAction(
  _prev: AuthActionResult,
  formData: FormData
): Promise<AuthActionResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { error: "Supabase authentication is not configured." };
  }

  const password = formData.get("password")?.toString() ?? "";
  const confirm = formData.get("confirmPassword")?.toString() ?? "";

  if (password.length < 8) {
    return { error: "Password must be at least 8 characters long." };
  }
  if (password !== confirm) {
    return { error: "Passwords do not match." };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    return { error: error.message };
  }

  redirect("/community");
}
