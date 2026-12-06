import {
  CalculationMethod,
  Coordinates,
  Madhab,
  PrayerTimes,
} from "adhan";
import type { ResourceItem } from "@/types/database";

export type KashmirDistrictName =
  | "Srinagar"
  | "Anantnag"
  | "Bandipora"
  | "Baramulla"
  | "Budgam"
  | "Ganderbal"
  | "Kulgam"
  | "Kupwara"
  | "Pulwama"
  | "Shopian";

export type PrayerCalcMethodId = "MWL" | "Karachi";

export const KASHMIR_DISTRICT_COORDS: Record<
  KashmirDistrictName,
  { latitude: number; longitude: number; label: string }
> = {
  Srinagar: { latitude: 34.0837, longitude: 74.7973, label: "Srinagar" },
  Anantnag: { latitude: 33.7311, longitude: 75.1487, label: "Anantnag" },
  Bandipora: { latitude: 34.417, longitude: 74.642, label: "Bandipora" },
  Baramulla: { latitude: 34.209, longitude: 74.3436, label: "Baramulla" },
  Budgam: { latitude: 34.017, longitude: 74.72, label: "Budgam" },
  Ganderbal: { latitude: 34.2165, longitude: 74.7719, label: "Ganderbal" },
  Kulgam: { latitude: 33.6456, longitude: 75.0195, label: "Kulgam" },
  Kupwara: { latitude: 34.5262, longitude: 74.2546, label: "Kupwara" },
  Pulwama: { latitude: 33.8716, longitude: 74.8998, label: "Pulwama" },
  Shopian: { latitude: 33.7176, longitude: 74.8351, label: "Shopian" },
};

export function resolveDistrictCoords(district?: string | null): {
  district: KashmirDistrictName;
  latitude: number;
  longitude: number;
} {
  const matched = (Object.keys(KASHMIR_DISTRICT_COORDS) as KashmirDistrictName[]).find(
    (k) => k.toLowerCase() === (district ?? "").trim().toLowerCase()
  );
  const key: KashmirDistrictName = matched ?? "Srinagar";
  const coords = KASHMIR_DISTRICT_COORDS[key];
  return {
    district: key,
    latitude: coords.latitude,
    longitude: coords.longitude,
  };
}

export type PrayerKey = "fajr" | "dhuhr" | "asr" | "maghrib" | "isha";

export interface DailyPrayerSlot {
  key: PrayerKey;
  label: string;
  time: Date;
  formatted24: string;
  formatted12: string;
  formatted12Time: string;
  formatted12Period: string;
}

export interface KashmirPrayerSummary {
  district: KashmirDistrictName;
  method: PrayerCalcMethodId;
  slots: DailyPrayerSlot[];
  sunrise: Date;
  sunriseFormatted: string;
  nextPrayer: DailyPrayerSlot;
  countdownText: string;
  azkarPeriod: "morning" | "evening";
  azkarWindowLabel: string;
}

function buildCalculationParams(method: PrayerCalcMethodId) {
  const params =
    method === "Karachi"
      ? CalculationMethod.Karachi()
      : CalculationMethod.MuslimWorldLeague();
  params.madhab = Madhab.Shafi;
  return params;
}

export function formatTime12Parts(
  date: Date,
  timeZone = "Asia/Kolkata"
): { time: string; period: string; full: string } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).formatToParts(date);
    const hour = parts.find((p) => p.type === "hour")?.value ?? "05";
    const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
    const dayPeriod = (
      parts.find((p) => p.type === "dayPeriod")?.value ?? "AM"
    ).toUpperCase();
    const time = `${hour}:${minute}`;
    return { time, period: dayPeriod, full: `${time} ${dayPeriod}` };
  } catch {
    const h = date.getHours();
    const m = String(date.getMinutes()).padStart(2, "0");
    const period = h >= 12 ? "PM" : "AM";
    const h12 = String(h % 12 || 12).padStart(2, "0");
    const time = `${h12}:${m}`;
    return { time, period, full: `${time} ${period}` };
  }
}

export function formatTime12(date: Date, timeZone = "Asia/Kolkata"): string {
  return formatTime12Parts(date, timeZone).full;
}

export function formatTime24(date: Date, timeZone = "Asia/Kolkata"): string {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
    const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
    return `${hour}:${minute}`;
  } catch {
    return `${String(date.getHours()).padStart(2, "0")}:${String(
      date.getMinutes()
    ).padStart(2, "0")}`;
  }
}

export function formatClockWithSeconds(
  date: Date,
  timeZone = "Asia/Kolkata"
): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).format(date);
    return `${parts} IST`;
  } catch {
    return date.toLocaleTimeString();
  }
}

export function formatGregorianShort(
  date: Date,
  timeZone = "Asia/Kolkata"
): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toDateString();
  }
}

export function computeKashmirPrayerSummary(
  now: Date,
  options?: {
    district?: string | null;
    method?: PrayerCalcMethodId;
    timeZone?: string;
  }
): KashmirPrayerSummary {
  const { district, latitude, longitude } = resolveDistrictCoords(
    options?.district
  );
  const method: PrayerCalcMethodId = options?.method ?? "MWL";
  const tz = options?.timeZone ?? "Asia/Kolkata";

  const coords = new Coordinates(latitude, longitude);
  const params = buildCalculationParams(method);
  const pt = new PrayerTimes(coords, now, params);

  const buildSlot = (
    key: PrayerKey,
    label: string,
    time: Date
  ): DailyPrayerSlot => {
    const p12 = formatTime12Parts(time, tz);
    return {
      key,
      label,
      time,
      formatted24: formatTime24(time, tz),
      formatted12: p12.full,
      formatted12Time: p12.time,
      formatted12Period: p12.period,
    };
  };

  const slots: DailyPrayerSlot[] = [
    buildSlot("fajr", "Fajr", pt.fajr),
    buildSlot("dhuhr", "Dhuhr", pt.dhuhr),
    buildSlot("asr", "Asr", pt.asr),
    buildSlot("maghrib", "Maghrib", pt.maghrib),
    buildSlot("isha", "Isha", pt.isha),
  ];

  let nextPrayer = slots.find((s) => s.time.getTime() > now.getTime()) ?? null;
  if (!nextPrayer) {
    const tomorrow = new Date(now.getTime() + 86400 * 1000);
    const tomorrowPt = new PrayerTimes(coords, tomorrow, params);
    nextPrayer = buildSlot("fajr", "Fajr", tomorrowPt.fajr);
  }

  const diffMs = Math.max(0, nextPrayer.time.getTime() - now.getTime());
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const countdownText = `in ${String(hours).padStart(2, "0")}h ${String(
    mins
  ).padStart(2, "0")}m`;

  const nowMs = now.getTime();
  const isMorningWindow =
    nowMs >= pt.fajr.getTime() && nowMs < pt.asr.getTime();

  return {
    district,
    method,
    slots,
    sunrise: pt.sunrise,
    sunriseFormatted: formatTime12(pt.sunrise, tz),
    nextPrayer,
    countdownText,
    azkarPeriod: isMorningWindow ? "morning" : "evening",
    azkarWindowLabel: isMorningWindow ? "Fajr–Asr" : "Asr–Fajr",
  };
}

const ARABIC_HIJRI_MONTHS = [
  "محرم",
  "صفر",
  "ربيع الأول",
  "ربيع الآخر",
  "جمادى الأولى",
  "جمادى الآخرة",
  "رجب",
  "شعبان",
  "رمضان",
  "شوال",
  "ذو القعدة",
  "ذو الحجة",
] as const;

const EN_HIJRI_MONTHS = [
  "Muharram",
  "Safar",
  "Rabi' al-Awwal",
  "Rabi' al-Thani",
  "Jumada al-Ula",
  "Jumada al-Akhirah",
  "Rajab",
  "Sha'ban",
  "Ramadan",
  "Shawwal",
  "Dhu al-Qi'dah",
  "Dhu al-Hijjah",
] as const;

function toArabicIndicDigits(num: number): string {
  const map = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  return String(num)
    .split("")
    .map((ch) => map[Number(ch)] ?? ch)
    .join("");
}

/**
 * Kuwaiti/Civil tabular Islamic calendar conversion (deterministic across all Android Hermes builds)
 * plus user-configurable local sighting offset (-2..+2 days).
 */
export function getHijriDate(
  baseDate: Date,
  offsetDays = 0
): {
  day: number;
  monthIndex: number; // 0-based
  year: number;
  arabicLabel: string;
  englishLabel: string;
  statusLabel: string;
} {
  const shifted = new Date(baseDate.getTime() + offsetDays * 86400 * 1000);
  const gYear = shifted.getFullYear();
  const gMonth = shifted.getMonth() + 1;
  const gDay = shifted.getDate();

  let m = gMonth;
  let y = gYear;
  if (m < 3) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  let b = 2 - a + Math.floor(a / 4);
  if (y < 1583) b = 0;
  if (y === 1582) {
    if (m > 10) b = -10;
    if (m === 10) {
      b = 0;
      if (gDay > 4) b = -10;
    }
  }

  const jd =
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    gDay +
    b -
    1524;

  const iYear = 10631 / 30;
  const epochAstro = 1948084;
  const shift1 = 8.01 / 60;
  let z = jd - epochAstro;
  const cyc = Math.floor(z / 10631);
  z -= 10631 * cyc;
  const j = Math.floor((z - shift1) / iYear);
  const iy = 30 * cyc + j;
  z -= Math.floor(j * iYear + shift1);
  let im = Math.floor((z + 28.5001) / 29.5);
  if (im === 13) im = 12;
  const id = Math.max(1, Math.min(30, Math.floor(z - Math.floor(29.5001 * im - 29))));

  const monthIdx = Math.max(0, Math.min(11, im - 1));
  const offsetSign = offsetDays >= 0 ? `+${offsetDays}d` : `${offsetDays}d`;

  return {
    day: id,
    monthIndex: monthIdx,
    year: iy,
    arabicLabel: `${toArabicIndicDigits(id)} ${ARABIC_HIJRI_MONTHS[monthIdx]}`,
    englishLabel: `${id} ${EN_HIJRI_MONTHS[monthIdx]} ${iy} AH`,
    statusLabel: `${offsetDays === 0 ? "Calculated" : "Adjusted"} · ${offsetSign}`,
  };
}

export function selectAzkarResourceForPeriod(
  resources: ResourceItem[],
  period: "morning" | "evening"
): ResourceItem | null {
  const published = resources.filter((r) => r.is_published);
  const exactSlug =
    period === "morning" ? "morning-azkar-pdf" : "evening-azkar-pdf";
  const exact = published.find((r) => r.slug === exactSlug);
  if (exact) return exact;

  const periodKeywords =
    period === "morning"
      ? ["morning", "sabah", "fajr"]
      : ["evening", "masa", "masaa"];
  const adhkarKeywords = ["azkar", "adhkar", "hisn", "remembrance"];

  const matchedWithPdf = published.find((r) => {
    const hay = `${r.slug} ${r.title} ${r.summary}`.toLowerCase();
    return (
      Boolean(r.document_url) &&
      adhkarKeywords.some((k) => hay.includes(k)) &&
      periodKeywords.some((k) => hay.includes(k))
    );
  });
  if (matchedWithPdf) return matchedWithPdf;

  return (
    published.find((r) => {
      const hay = `${r.slug} ${r.title}`.toLowerCase();
      return Boolean(r.document_url) && adhkarKeywords.some((k) => hay.includes(k));
    }) ?? null
  );
}
