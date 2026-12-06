"use client";

import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import {
  CalendarDays,
  BarChart3,
  Settings2,
  Sun,
  Lock,
  AlertCircle,
} from "lucide-react";
import {
  DEFAULT_SALAH_TIMEZONE,
  SALAH_STATUS_META,
  getTodayYmd,
} from "@/lib/constants/salah";
import {
  clearSalahEntryAction,
  getSalahMonthAction,
  upsertSalahEntryAction,
} from "@/app/(member)/salah-tracker/actions";
import type { PrayerName, SalahEntry, SalahStatus } from "@/lib/types/database";
import { useToast } from "@/components/providers/ToastProvider";
import { SalahTodayView } from "./SalahTodayView";

const SalahCalendarView = dynamic(
  () => import("./SalahCalendarView").then((m) => m.SalahCalendarView),
  { ssr: false }
);
const SalahInsightsView = dynamic(
  () => import("./SalahInsightsView").then((m) => m.SalahInsightsView),
  { ssr: false }
);
const SalahSettingsView = dynamic(
  () => import("./SalahSettingsView").then((m) => m.SalahSettingsView),
  { ssr: false }
);

export type SalahTab = "today" | "calendar" | "insights" | "settings";

const TABS: Array<{ key: SalahTab; label: string; icon: React.ReactNode }> = [
  { key: "today", label: "Today", icon: <Sun className="h-4 w-4" /> },
  {
    key: "calendar",
    label: "Calendar",
    icon: <CalendarDays className="h-4 w-4" />,
  },
  {
    key: "insights",
    label: "Insights",
    icon: <BarChart3 className="h-4 w-4" />,
  },
  {
    key: "settings",
    label: "Settings",
    icon: <Settings2 className="h-4 w-4" />,
  },
];

const TZ_PREF_STORAGE_KEY = "rafk_salah_tz_mode";
const TZ_CHANGE_EVENT = "rafk-salah-tz-change";

function subscribeTimezoneStore(onStoreChange: () => void): () => void {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(TZ_CHANGE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(TZ_CHANGE_EVENT, onStoreChange);
  };
}

function getTimezoneModeSnapshot(): "kashmir" | "local" {
  try {
    return window.localStorage.getItem(TZ_PREF_STORAGE_KEY) === "local"
      ? "local"
      : "kashmir";
  } catch {
    return "kashmir";
  }
}

function getBrowserTimezoneSnapshot(): string {
  try {
    return (
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      DEFAULT_SALAH_TIMEZONE
    );
  } catch {
    return DEFAULT_SALAH_TIMEZONE;
  }
}

export function SalahTrackerClient({
  initialEntries,
  initialTodayYmd,
  initialDate,
  initialMonth,
  initialTab,
  schemaReady,
  initialError,
}: {
  initialEntries: SalahEntry[];
  initialTodayYmd: string;
  initialDate: string;
  initialMonth: string;
  initialTab: SalahTab;
  schemaReady: boolean;
  initialError?: string;
}) {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<SalahTab>(initialTab);
  const timezoneMode = useSyncExternalStore<"kashmir" | "local">(
    subscribeTimezoneStore,
    getTimezoneModeSnapshot,
    () => "kashmir"
  );
  const browserTimezone = useSyncExternalStore(
    subscribeTimezoneStore,
    getBrowserTimezoneSnapshot,
    () => DEFAULT_SALAH_TIMEZONE
  );
  const todayYmd = useMemo(
    () =>
      timezoneMode === "local"
        ? getTodayYmd(browserTimezone)
        : initialTodayYmd,
    [timezoneMode, browserTimezone, initialTodayYmd]
  );
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [activeMonth, setActiveMonth] = useState(initialMonth);
  const [entries, setEntries] = useState<SalahEntry[]>(initialEntries);
  const [loadedMonths, setLoadedMonths] = useState<Set<string>>(
    () => new Set([initialMonth])
  );
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const inFlightKeys = useRef<Set<string>>(new Set());

  function handleChangeTimezoneMode(mode: "kashmir" | "local") {
    try {
      window.localStorage.setItem(TZ_PREF_STORAGE_KEY, mode);
      window.dispatchEvent(new Event(TZ_CHANGE_EVENT));
    } catch {
      // Ignore storage unavailability
    }
    const nextToday =
      mode === "local"
        ? getTodayYmd(browserTimezone)
        : getTodayYmd(DEFAULT_SALAH_TIMEZONE);
    if (selectedDate > nextToday) {
      setSelectedDate(nextToday);
    }
    toast({
      title:
        mode === "local"
          ? `Using device timezone (${browserTimezone})`
          : "Using Kashmir Time (Asia/Kolkata)",
      type: "info",
    });
  }

  const entryMap = useMemo(() => {
    const map = new Map<string, SalahEntry>();
    for (const entry of entries) {
      map.set(`${entry.prayer_date}:${entry.prayer_name}`, entry);
    }
    return map;
  }, [entries]);

  async function ensureMonthLoaded(ym: string) {
    if (loadedMonths.has(ym)) return;
    setLoadingMonth(true);
    try {
      const res = await getSalahMonthAction(ym);
      if (res.error) {
        toast({
          title: "Could not load month",
          description: res.error,
          type: "error",
        });
        return;
      }
      const fetched = res.entries ?? [];
      setEntries((prev) => {
        const merged = new Map<string, SalahEntry>();
        for (const e of prev) {
          merged.set(`${e.prayer_date}:${e.prayer_name}`, e);
        }
        for (const e of fetched) {
          merged.set(`${e.prayer_date}:${e.prayer_name}`, e);
        }
        return Array.from(merged.values());
      });
      setLoadedMonths((prev) => new Set(prev).add(ym));
    } finally {
      setLoadingMonth(false);
    }
  }

  async function handleSelectDate(nextYmd: string) {
    const clamped = nextYmd > todayYmd ? todayYmd : nextYmd;
    setSelectedDate(clamped);
    const nextYm = clamped.slice(0, 7);
    if (nextYm !== activeMonth) {
      setActiveMonth(nextYm);
      await ensureMonthLoaded(nextYm);
    }
  }

  async function handleChangeMonth(nextYm: string) {
    setActiveMonth(nextYm);
    await ensureMonthLoaded(nextYm);
  }

  async function handleSaveStatus(
    prayerDate: string,
    prayerName: PrayerName,
    status: SalahStatus
  ) {
    const key = `${prayerDate}:${prayerName}`;
    if (inFlightKeys.current.has(key)) return;
    inFlightKeys.current.add(key);
    setSavingKey(key);

    const previousEntries = entries;
    const optimisticEntry: SalahEntry = {
      id: entryMap.get(key)?.id ?? `temp-${key}`,
      user_id: entryMap.get(key)?.user_id ?? "self",
      prayer_date: prayerDate,
      prayer_name: prayerName,
      status,
      created_at: entryMap.get(key)?.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    setEntries((prev) => {
      const filtered = prev.filter(
        (e) => !(e.prayer_date === prayerDate && e.prayer_name === prayerName)
      );
      return [optimisticEntry, ...filtered];
    });

    try {
      const res = await upsertSalahEntryAction({
        prayerDate,
        prayerName,
        status,
      });
      if (res.error || !res.entry) {
        setEntries(previousEntries);
        toast({
          title: "Could not save prayer status",
          description: res.error ?? "Please try again.",
          type: "error",
        });
        return;
      }
      setEntries((prev) => {
        const filtered = prev.filter(
          (e) => !(e.prayer_date === prayerDate && e.prayer_name === prayerName)
        );
        return [res.entry!, ...filtered];
      });
      toast({
        title: "Saved",
        description: `${
          prayerName.charAt(0).toUpperCase() + prayerName.slice(1)
        } recorded as ${SALAH_STATUS_META[status].label.toLowerCase()}.`,
        type: "success",
      });
    } catch {
      setEntries(previousEntries);
      toast({
        title: "Connection error",
        description: "Unable to save your Salah record right now.",
        type: "error",
      });
    } finally {
      inFlightKeys.current.delete(key);
      setSavingKey((curr) => (curr === key ? null : curr));
    }
  }

  async function handleClearStatus(prayerDate: string, prayerName: PrayerName) {
    const key = `${prayerDate}:${prayerName}`;
    if (inFlightKeys.current.has(key)) return;
    inFlightKeys.current.add(key);
    setSavingKey(key);

    const previousEntries = entries;
    setEntries((prev) =>
      prev.filter(
        (e) => !(e.prayer_date === prayerDate && e.prayer_name === prayerName)
      )
    );

    try {
      const res = await clearSalahEntryAction({ prayerDate, prayerName });
      if (res.error) {
        setEntries(previousEntries);
        toast({
          title: "Could not clear entry",
          description: res.error,
          type: "error",
        });
        return;
      }
      toast({
        title: "Entry cleared",
        description: "Prayer returned to unrecorded.",
        type: "info",
      });
    } catch {
      setEntries(previousEntries);
      toast({
        title: "Connection error",
        description: "Unable to update your Salah record right now.",
        type: "error",
      });
    } finally {
      inFlightKeys.current.delete(key);
      setSavingKey((curr) => (curr === key ? null : curr));
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#183D32]/10 pb-6">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-[#C6A66A]">
            <Lock className="h-3.5 w-3.5" />
            Private Worship Log
          </p>
          <h1 className="mt-1 font-serif text-3xl sm:text-4xl font-semibold text-[#183D32]">
            Salah Tracker
          </h1>
          <p className="mt-1.5 text-sm text-[#4D5E57]">
            A quiet, private space to record and reflect on your five daily
            prayers.
          </p>
        </div>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Salah tracker sections"
          className="flex flex-wrap gap-1.5"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition cursor-pointer ${
                  active
                    ? "bg-[#183D32] text-white shadow-xs"
                    : "border border-[#183D32]/15 bg-white text-[#263B35] hover:bg-[#DCE6DE]/50"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {!schemaReady && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 flex items-start gap-3"
        >
          <AlertCircle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" />
          <div>
            <p className="font-semibold">
              Salah Tracker database table is not set up yet
            </p>
            <p className="mt-1 text-xs text-amber-900">
              Please apply migration{" "}
              <code className="font-mono">0011_salah_tracker.sql</code> in the
              Supabase SQL Editor before saving records.
            </p>
          </div>
        </div>
      )}

      {initialError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          Unable to load your Salah records right now: {initialError}
        </div>
      )}

      {activeTab === "today" && (
        <SalahTodayView
          selectedDate={selectedDate}
          todayYmd={todayYmd}
          entryMap={entryMap}
          savingKey={savingKey}
          onSelectDate={(ymd) => void handleSelectDate(ymd)}
          onSaveStatus={handleSaveStatus}
          onClearStatus={handleClearStatus}
        />
      )}

      {activeTab === "calendar" && (
        <SalahCalendarView
          activeMonth={activeMonth}
          selectedDate={selectedDate}
          todayYmd={todayYmd}
          entryMap={entryMap}
          savingKey={savingKey}
          loadingMonth={loadingMonth}
          onChangeMonth={handleChangeMonth}
          onSelectDate={(ymd) => void handleSelectDate(ymd)}
          onSaveStatus={handleSaveStatus}
          onClearStatus={handleClearStatus}
        />
      )}

      {activeTab === "insights" && (
        <SalahInsightsView
          todayYmd={todayYmd}
          activeMonth={activeMonth}
          entryMap={entryMap}
        />
      )}

      {activeTab === "settings" && (
        <SalahSettingsView
          timezoneMode={timezoneMode}
          browserTimezone={browserTimezone}
          onChangeTimezoneMode={handleChangeTimezoneMode}
          onAllDeleted={() => setEntries([])}
        />
      )}
    </div>
  );
}
