import type { ModerationStatus, UserRole } from "@/types/database";

export function formatRelativeTime(iso: string): string {
  const timestamp = new Date(iso).getTime();
  if (Number.isNaN(timestamp)) return "";
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return "Just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatEventDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatEventTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${mb.toFixed(1)} MB`;
}

export function getInitials(name?: string | null): string {
  if (!name) return "RF";
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "RF";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case "super_admin":
      return "Super Admin";
    case "moderator":
      return "Moderator";
    case "chapter_coordinator":
      return "Masjid Coordinator";
    case "member":
      return "Member";
    default:
      return "Community Guest";
  }
}

export function formatModerationStatus(status: ModerationStatus): {
  label: string;
  tone: "success" | "warning" | "danger" | "neutral";
} {
  switch (status) {
    case "approved":
      return { label: "Approved", tone: "success" };
    case "pending":
      return { label: "Pending Review", tone: "warning" };
    case "rejected":
      return { label: "Returned", tone: "danger" };
    case "removed":
      return { label: "Removed", tone: "neutral" };
  }
}

export type AppErrorKind =
  | "offline"
  | "timeout"
  | "auth"
  | "forbidden"
  | "not_found"
  | "server"
  | "validation"
  | "unknown";

export interface ClassifiedAppError {
  kind: AppErrorKind;
  title: string;
  message: string;
  canRetry: boolean;
}

function extractRawErrorInfo(err: unknown): {
  status?: number;
  category?: string;
  code?: string;
  raw: string;
} {
  if (!err) return { raw: "" };
  if (typeof err === "string") return { raw: err.trim() };
  if (typeof err === "object") {
    const maybe = err as {
      status?: unknown;
      category?: unknown;
      code?: unknown;
      message?: unknown;
      name?: unknown;
    };
    const status = typeof maybe.status === "number" ? maybe.status : undefined;
    const category =
      typeof maybe.category === "string"
        ? maybe.category.trim().toLowerCase()
        : undefined;
    const code =
      typeof maybe.code === "string" ? maybe.code.trim().toUpperCase() : undefined;
    const raw =
      typeof maybe.message === "string" ? maybe.message.trim() : "";
    return { status, category, code, raw };
  }
  return { raw: "" };
}

export function classifyAppError(
  err: unknown,
  fallback = "Something went wrong. Please try again."
): ClassifiedAppError {
  const { status, category, code, raw } = extractRawErrorInfo(err);
  const lower = raw.toLowerCase();

  if (category === "config" || code === "API_CONFIG_ERROR") {
    return {
      kind: "unknown",
      title: "App configuration error",
      message:
        raw ||
        "Server URL is not configured correctly for this build. Contact support or update the app.",
      canRetry: false,
    };
  }

  if (category === "auth_refresh" || code === "AUTH_REFRESH_FAILED") {
    return {
      kind: "auth",
      title: "Session expired",
      message:
        raw ||
        "Your session has expired and could not be refreshed. Please sign in again.",
      canRetry: false,
    };
  }

  if (
    category === "timeout" ||
    status === 408 ||
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("aborterror")
  ) {
    return {
      kind: "timeout",
      title: "Request timed out",
      message:
        "The server took too long to respond. Please check your connection and try again.",
      canRetry: true,
    };
  }

  if (
    category === "network" ||
    status === 0 ||
    lower.includes("network request failed") ||
    lower.includes("failed to fetch") ||
    lower.includes("network error") ||
    lower.includes("unable to reach") ||
    lower.includes("not connected") ||
    lower.includes("offline")
  ) {
    return {
      kind: "offline",
      title: "No internet connection",
      message:
        "You appear to be offline or have an unstable connection. Reconnect to Wi-Fi or mobile data and try again.",
      canRetry: true,
    };
  }

  if (
    status === 401 ||
    lower.includes("jwt") ||
    lower.includes("session expired") ||
    lower.includes("not authenticated") ||
    lower.includes("invalid login credentials")
  ) {
    return {
      kind: "auth",
      title: "Sign in required",
      message:
        lower.includes("invalid login credentials")
          ? "Incorrect email or password. Please check your details and try again."
          : "Your session has expired. Please sign in again to continue.",
      canRetry: false,
    };
  }

  if (
    status === 403 ||
    code === "42501" ||
    lower.includes("row-level security") ||
    lower.includes("permission denied") ||
    lower.includes("forbidden") ||
    lower.includes("not authorized") ||
    lower.includes("privileges required")
  ) {
    return {
      kind: "forbidden",
      title: "Access restricted",
      message: "You do not have permission to view or perform this action.",
      canRetry: false,
    };
  }

  if (status === 404 || code === "PGRST116" || lower.includes("not found")) {
    return {
      kind: "not_found",
      title: "Not found",
      message: "This content may have been removed or is no longer available.",
      canRetry: false,
    };
  }

  if (status !== undefined && status >= 500) {
    return {
      kind: "server",
      title: "Server unavailable",
      message:
        "The service is temporarily unavailable. Please try again in a moment.",
      canRetry: true,
    };
  }

  const looksTechnical =
    !raw ||
    raw.startsWith("<!DOCTYPE") ||
    raw.startsWith("<html") ||
    lower.includes("syntaxerror") ||
    lower.includes("typeerror") ||
    lower.includes("postgresql") ||
    lower.includes("pgrst") ||
    raw.length > 220;

  if (status === 400 || status === 422) {
    return {
      kind: "validation",
      title: "Please check your details",
      message: looksTechnical ? fallback : raw,
      canRetry: false,
    };
  }

  return {
    kind: "unknown",
    title: "Unable to complete request",
    message: looksTechnical ? fallback : raw,
    canRetry: true,
  };
}

export function getErrorMessage(
  err: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  return classifyAppError(err, fallback).message;
}
