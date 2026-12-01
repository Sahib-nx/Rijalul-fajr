import type { PrayerName, SalahEntry, SalahStatus } from "@/lib/types/database";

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
    badgeTone: "success" | "gold" | "danger" | "neutral";
    cardAccent: string;
    dotClass: string;
  }
> = {
  on_time: {
    label: "Prayed on time",
    shortLabel: "On time",
    badgeTone: "success",
    cardAccent: "border-emerald-200 bg-emerald-50/35",
    dotClass: "bg-[#183D32]",
  },
  late: {
    label: "Prayed late",
    shortLabel: "Late",
    badgeTone: "gold",
    cardAccent: "border-[#C6A66A]/45 bg-[#C6A66A]/8",
    dotClass: "bg-[#C6A66A]",
  },
  missed: {
    label: "Missed",
    shortLabel: "Missed",
    badgeTone: "danger",
    cardAccent: "border-red-200 bg-red-50/35",
    dotClass: "bg-[#8B2E2E]",
  },
  not_applicable: {
    label: "Not applicable",
    shortLabel: "N/A",
    badgeTone: "neutral",
    cardAccent: "border-[#183D32]/15 bg-[#F3F1E8]/60",
    dotClass: "bg-[#4D5E57]",
  },
};

export function isValidYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function getTodayYmd(timeZone: string = DEFAULT_SALAH_TIMEZONE): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: DEFAULT_SALAH_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }
}

export function formatYmd(year: number, month1Based: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month1Based).padStart(
    2,
    "0"
  )}-${String(day).padStart(2, "0")}`;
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

export function addMonthsYm(ym: string, deltaMonths: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(
    dt.getUTCMonth() + 1
  ).padStart(2, "0")}`;
}

export function getMonthDetails(ym: string): {
  year: number;
  month: number;
  daysInMonth: number;
  firstWeekday: number; // 0 = Sun .. 6 = Sat
  startDate: string;
  endDate: string;
  label: string;
} {
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const last = new Date(Date.UTC(y, m, 0));
  const daysInMonth = last.getUTCDate();
  const label = new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(first);

  return {
    year: y,
    month: m,
    daysInMonth,
    firstWeekday: first.getUTCDay(),
    startDate: formatYmd(y, m, 1),
    endDate: formatYmd(y, m, daysInMonth),
    label,
  };
}

export function formatDisplayDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export interface SalahStatsSummary {
  daysCount: number;
  totalPrayerSlots: number;
  recordedCount: number;
  unrecordedCount: number;
  onTimeCount: number;
  lateCount: number;
  missedCount: number;
  notApplicableCount: number;
  /** On-time percentage among prayers the member has actually recorded. */
  onTimeOfRecordedPct: number | null;
  /** On-time percentage across all 5 daily prayer slots in the period. */
  onTimeOfAllSlotsPct: number;
  /** Recorded coverage percentage across all 5 daily prayer slots. */
  recordedCoveragePct: number;
}

export function calculateSalahStats(
  entries: Pick<SalahEntry, "prayer_date" | "prayer_name" | "status">[],
  daysCount: number
): SalahStatsSummary {
  const safeDays = Math.max(0, daysCount);
  const totalPrayerSlots = safeDays * SALAH_PRAYERS.length;

  let onTimeCount = 0;
  let lateCount = 0;
  let missedCount = 0;
  let notApplicableCount = 0;

  for (const entry of entries) {
    if (entry.status === "on_time") onTimeCount += 1;
    else if (entry.status === "late") lateCount += 1;
    else if (entry.status === "missed") missedCount += 1;
    else if (entry.status === "not_applicable") notApplicableCount += 1;
  }

  const recordedCount =
    onTimeCount + lateCount + missedCount + notApplicableCount;
  const unrecordedCount = Math.max(0, totalPrayerSlots - recordedCount);

  return {
    daysCount: safeDays,
    totalPrayerSlots,
    recordedCount,
    unrecordedCount,
    onTimeCount,
    lateCount,
    missedCount,
    notApplicableCount,
    onTimeOfRecordedPct:
      recordedCount > 0 ? Math.round((onTimeCount / recordedCount) * 100) : null,
    onTimeOfAllSlotsPct:
      totalPrayerSlots > 0
        ? Math.round((onTimeCount / totalPrayerSlots) * 100)
        : 0,
    recordedCoveragePct:
      totalPrayerSlots > 0
        ? Math.round((recordedCount / totalPrayerSlots) * 100)
        : 0,
  };
}
