import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { SalahEntry } from "@/lib/types/database";

export async function getSalahEntriesForRange(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{
  entries: SalahEntry[];
  schemaReady: boolean;
  errorMessage?: string;
}> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { entries: [], schemaReady: false };
  }

  const { data, error } = await supabase
    .from("salah_entries")
    .select(
      "id, user_id, prayer_date, prayer_name, status, created_at, updated_at"
    )
    .eq("user_id", userId)
    .gte("prayer_date", startDate)
    .lte("prayer_date", endDate)
    .order("prayer_date", { ascending: false });

  if (error) {
    if (
      error.message.includes("salah_entries") ||
      error.code === "42P01" ||
      error.code === "PGRST205"
    ) {
      return { entries: [], schemaReady: false };
    }
    return {
      entries: [],
      schemaReady: true,
      errorMessage: error.message,
    };
  }

  return {
    entries: (data ?? []) as SalahEntry[],
    schemaReady: true,
  };
}

export async function getAllUserSalahEntries(
  userId: string
): Promise<{ entries: SalahEntry[]; error?: string }> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { entries: [], error: "Backend not configured." };
  }

  const { data, error } = await supabase
    .from("salah_entries")
    .select(
      "id, user_id, prayer_date, prayer_name, status, created_at, updated_at"
    )
    .eq("user_id", userId)
    .order("prayer_date", { ascending: false })
    .limit(5000);

  if (error) {
    return { entries: [], error: error.message };
  }

  return { entries: (data ?? []) as SalahEntry[] };
}
