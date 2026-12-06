import type { PrayerName, SalahEntry, SalahStatus } from "@/types/database";

export const DEFAULT_SALAH_TIMEZONE = "Asia/Kolkata";

export const SALAH_PRAYERS: Array<{
  key: PrayerName;
  label: string;
  subtitle: string;
}> = [
  { key: "fajr", label: "Fajr", subtitle: "Dawn prayer" },
  { key: "dhuhr", label: "Dhuhr", subtitle: "Midday prayer" },
  { key: "asr", label: "Asr", subtitle: "Afternoon prayer" },
  { key: "maghrib", label: "Maghrib", subtitle: "Sunset prayer" },
  { key: "isha", label: "Isha", subtitle: "Night prayer" },
];

export const SALAH_STATUS_META: Record<
  SalahStatus,
  {
    label: string;
    shortLabel: string;
    tone: "success" | "gold" | "danger" | "neutral";
  }
> = {
  on_time: { label: "On Time", shortLabel: "On Time", tone: "success" },
  late: { label: "Late", shortLabel: "Late", tone: "gold" },
  missed: { label: "Missed", shortLabel: "Missed", tone: "danger" },
  not_applicable: { label: "N/A", shortLabel: "N/A", tone: "neutral" },
};

export function formatYmd(
  year: number,
  month1Based: number,
  day: number
): string {
  return `${String(year).padStart(4, "0")}-${String(month1Based).padStart(
    2,
    "0"
  )}-${String(day).padStart(2, "0")}`;
}

export function getTodayYmd(
  timeZone: string = DEFAULT_SALAH_TIMEZONE
): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    const now = new Date();
    return formatYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatYmd(
    dt.getUTCFullYear(),
    dt.getUTCMonth() + 1,
    dt.getUTCDate()
  );
}

export function formatDisplayDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function computeFajrStreak(
  entries: SalahEntry[],
  todayYmd: string
): number {
  const fajrMap = new Map<string, SalahStatus>();
  for (const e of entries) {
    if (e.prayer_name === "fajr") {
      fajrMap.set(e.prayer_date, e.status);
    }
  }
  let streak = 0;
  let cursor = todayYmd;
  // If today isn't logged yet, allow streak starting from yesterday
  if (!fajrMap.has(cursor)) {
    cursor = addDaysYmd(cursor, -1);
  }
  while (true) {
    const st = fajrMap.get(cursor);
    if (st === "on_time" || st === "late") {
      streak++;
      cursor = addDaysYmd(cursor, -1);
    } else {
      break;
    }
  }
  return streak;
}
