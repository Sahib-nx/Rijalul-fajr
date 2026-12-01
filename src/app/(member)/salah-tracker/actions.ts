"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { addDaysYmd, getMonthDetails, getTodayYmd } from "@/lib/constants/salah";
import {
  getAllUserSalahEntries,
  getSalahEntriesForRange,
} from "@/lib/data/salah";
import { salahClearSchema, salahUpsertSchema } from "@/lib/validations/schemas";
import type { PrayerName, SalahEntry, SalahStatus } from "@/lib/types/database";

export async function upsertSalahEntryAction(input: {
  prayerDate: string;
  prayerName: PrayerName;
  status: SalahStatus;
}): Promise<{ entry?: SalahEntry; error?: string }> {
  const session = await getSessionContext();
  if (!session) {
    return { error: "Please sign in to record your Salah entries." };
  }

  const parsed = salahUpsertSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid Salah entry.",
    };
  }

  // Allow up to +1 day ahead of Asia/Kolkata to accommodate users in other timezones
  const maxAllowedDate = addDaysYmd(getTodayYmd(), 1);
  if (parsed.data.prayerDate > maxAllowedDate) {
    return { error: "You cannot record Salah entries for future dates." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { error: "Backend is not configured." };
  }

  const { data, error } = await supabase
    .from("salah_entries")
    .upsert(
      {
        user_id: session.userId,
        prayer_date: parsed.data.prayerDate,
        prayer_name: parsed.data.prayerName,
        status: parsed.data.status,
      },
      { onConflict: "user_id,prayer_date,prayer_name" }
    )
    .select(
      "id, user_id, prayer_date, prayer_name, status, created_at, updated_at"
    )
    .single();

  if (error || !data) {
    return {
      error: error?.message ?? "Could not save your Salah record right now.",
    };
  }

  revalidatePath("/salah-tracker");
  return { entry: data as SalahEntry };
}

export async function clearSalahEntryAction(input: {
  prayerDate: string;
  prayerName: PrayerName;
}): Promise<{ error?: string }> {
  const session = await getSessionContext();
  if (!session) {
    return { error: "Please sign in to update your Salah entries." };
  }

  const parsed = salahClearSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid prayer selection.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { error: "Backend is not configured." };
  }

  const { error } = await supabase
    .from("salah_entries")
    .delete()
    .eq("user_id", session.userId)
    .eq("prayer_date", parsed.data.prayerDate)
    .eq("prayer_name", parsed.data.prayerName);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/salah-tracker");
  return {};
}

export async function exportMySalahEntriesAction(): Promise<{
  entries?: Array<
    Pick<SalahEntry, "prayer_date" | "prayer_name" | "status" | "updated_at">
  >;
  error?: string;
}> {
  const session = await getSessionContext();
  if (!session) {
    return { error: "Please sign in to export your records." };
  }

  const { entries, error } = await getAllUserSalahEntries(session.userId);
  if (error) {
    return { error };
  }

  return {
    entries: entries.map((e) => ({
      prayer_date: e.prayer_date,
      prayer_name: e.prayer_name,
      status: e.status,
      updated_at: e.updated_at,
    })),
  };
}

export async function getSalahMonthAction(monthYm: string): Promise<{
  entries?: SalahEntry[];
  error?: string;
}> {
  const session = await getSessionContext();
  if (!session) {
    return { error: "Authentication required." };
  }

  if (!/^\d{4}-\d{2}$/.test(monthYm)) {
    return { error: "Invalid month format." };
  }

  const { startDate, endDate } = getMonthDetails(monthYm);
  const res = await getSalahEntriesForRange(session.userId, startDate, endDate);
  if (res.errorMessage) {
    return { error: res.errorMessage };
  }
  return { entries: res.entries };
}

export async function deleteAllMySalahEntriesAction(): Promise<{
  error?: string;
}> {
  const session = await getSessionContext();
  if (!session) {
    return { error: "Please sign in to manage your records." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { error: "Backend is not configured." };
  }

  const { error } = await supabase
    .from("salah_entries")
    .delete()
    .eq("user_id", session.userId);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/salah-tracker");
  return {};
}
