"use client";

import React, { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Check,
  Clock3,
  XCircle,
  MinusCircle,
  CircleDashed,
  RotateCcw,
} from "lucide-react";
import {
  SALAH_PRAYERS,
  SALAH_STATUS_META,
  addDaysYmd,
  calculateSalahStats,
  formatDisplayDate,
} from "@/lib/constants/salah";
import type { PrayerName, SalahEntry, SalahStatus } from "@/lib/types/database";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

const STATUS_ICONS: Record<SalahStatus, React.ReactNode> = {
  on_time: <Check className="h-3.5 w-3.5" />,
  late: <Clock3 className="h-3.5 w-3.5" />,
  missed: <XCircle className="h-3.5 w-3.5" />,
  not_applicable: <MinusCircle className="h-3.5 w-3.5" />,
};

export function SalahTodayView({
  selectedDate,
  todayYmd,
  entryMap,
  savingKey,
  onSelectDate,
  onSaveStatus,
  onClearStatus,
}: {
  selectedDate: string;
  todayYmd: string;
  entryMap: Map<string, SalahEntry>;
  savingKey: string | null;
  onSelectDate: (ymd: string) => void;
  onSaveStatus: (
    prayerDate: string,
    prayerName: PrayerName,
    status: SalahStatus
  ) => Promise<void>;
  onClearStatus: (prayerDate: string, prayerName: PrayerName) => Promise<void>;
}) {
  const [openPrayer, setOpenPrayer] = useState<PrayerName | null>(null);

  const dayEntries: SalahEntry[] = [];
  for (const prayer of SALAH_PRAYERS) {
    const found = entryMap.get(`${selectedDate}:${prayer.key}`);
    if (found) dayEntries.push(found);
  }

  const summary = calculateSalahStats(dayEntries, 1);
  const isToday = selectedDate === todayYmd;
  const canGoNext = selectedDate < todayYmd;

  return (
    <div className="space-y-6">
      {/* Date Navigation Bar */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
              {isToday ? "Today" : "Selected Day"}
            </p>
            {!isToday && (
              <button
                type="button"
                onClick={() => onSelectDate(todayYmd)}
                className="text-xs font-medium text-[#183D32] underline underline-offset-4 hover:text-[#263B35]"
              >
                Jump to today
              </button>
            )}
          </div>
          <h2 className="mt-1 font-serif text-xl sm:text-2xl font-semibold text-[#183D32] truncate">
            {formatDisplayDate(selectedDate)}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onSelectDate(addDaysYmd(selectedDate, -1))}
            aria-label="Previous day"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden xs:inline">Prev</span>
          </Button>
          <input
            type="date"
            value={selectedDate}
            max={todayYmd}
            onChange={(e) => {
              if (e.target.value) onSelectDate(e.target.value);
            }}
            aria-label="Select prayer date"
            className="rounded-xl border border-[#183D32]/20 bg-[#F3F1E8]/55 px-3 py-1.5 text-xs font-medium text-[#183D32] focus:border-[#183D32] focus:outline-none"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canGoNext}
            onClick={() => onSelectDate(addDaysYmd(selectedDate, 1))}
            aria-label="Next day"
          >
            <span className="hidden xs:inline">Next</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Daily Summary */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#183D32]">
            Daily Summary
          </h3>
          <span className="text-xs text-[#4D5E57]">
            {summary.recordedCount} of {summary.totalPrayerSlots} prayers recorded
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2.5">
            <p className="font-semibold text-emerald-950 text-base">
              {summary.onTimeCount}
            </p>
            <p className="text-emerald-800">Prayed on time</p>
          </div>
          <div className="rounded-xl border border-[#C6A66A]/40 bg-[#C6A66A]/10 px-3 py-2.5">
            <p className="font-semibold text-[#183D32] text-base">
              {summary.lateCount}
            </p>
            <p className="text-[#7C5F2A]">Prayed late</p>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50/50 px-3 py-2.5">
            <p className="font-semibold text-red-900 text-base">
              {summary.missedCount}
            </p>
            <p className="text-red-800">Missed</p>
          </div>
          <div className="rounded-xl border border-[#183D32]/12 bg-[#F3F1E8]/60 px-3 py-2.5">
            <p className="font-semibold text-[#183D32] text-base">
              {summary.notApplicableCount}
            </p>
            <p className="text-[#4D5E57]">Not applicable</p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl border border-dashed border-[#183D32]/20 bg-white px-3 py-2.5">
            <p className="font-semibold text-[#183D32] text-base">
              {summary.unrecordedCount}
            </p>
            <p className="text-[#4D5E57]">Unrecorded</p>
          </div>
        </div>

        <p className="text-[11px] text-[#4D5E57]">
          Unrecorded prayers remain neutral and are never marked as missed
          automatically.
        </p>
      </div>

      {/* Five Daily Prayer Cards */}
      <div className="space-y-3">
        {SALAH_PRAYERS.map((prayer) => {
          const entry = entryMap.get(`${selectedDate}:${prayer.key}`);
          const status = entry?.status ?? null;
          const meta = status ? SALAH_STATUS_META[status] : null;
          const isOpen = openPrayer === prayer.key;
          const isSaving = savingKey === `${selectedDate}:${prayer.key}`;

          return (
            <div
              key={prayer.key}
              className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
                meta
                  ? meta.cardAccent
                  : "border-[#183D32]/12 bg-white"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="font-serif text-xl font-semibold text-[#183D32]">
                      {prayer.label}
                    </h3>
                    {meta ? (
                      <Badge tone={meta.badgeTone}>
                        {STATUS_ICONS[status!]}
                        {meta.label}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">
                        <CircleDashed className="h-3.5 w-3.5" />
                        Unrecorded
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-[#4D5E57]">
                    {prayer.subtitle}
                  </p>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant={status ? "outline" : "primary"}
                  loading={isSaving}
                  aria-expanded={isOpen}
                  aria-controls={`selector-${prayer.key}`}
                  onClick={() =>
                    setOpenPrayer((prev) =>
                      prev === prayer.key ? null : prayer.key
                    )
                  }
                >
                  {isOpen ? "Close" : status ? "Edit" : "Record"}
                </Button>
              </div>

              {isOpen && (
                <div
                  id={`selector-${prayer.key}`}
                  role="region"
                  aria-label={`Select status for ${prayer.label}`}
                  className="mt-4 pt-4 border-t border-[#183D32]/10 space-y-3"
                >
                  <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      ["on_time", "late", "missed", "not_applicable"] as SalahStatus[]
                    ).map((option) => {
                      const optMeta = SALAH_STATUS_META[option];
                      const selected = status === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          disabled={isSaving}
                          aria-pressed={selected}
                          onClick={async () => {
                            await onSaveStatus(selectedDate, prayer.key, option);
                            setOpenPrayer(null);
                          }}
                          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                            selected
                              ? "border-[#183D32] bg-[#183D32] text-white"
                              : "border-[#183D32]/15 bg-white text-[#183D32] hover:bg-[#DCE6DE]/50"
                          }`}
                        >
                          {STATUS_ICONS[option]}
                          <span>{optMeta.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {status && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={async () => {
                          await onClearStatus(selectedDate, prayer.key);
                          setOpenPrayer(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#4D5E57] hover:bg-[#F3F1E8] hover:text-[#183D32] disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Clear entry (leave unrecorded)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
