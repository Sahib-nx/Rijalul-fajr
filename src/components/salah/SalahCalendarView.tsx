"use client";

import React, { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  SALAH_PRAYERS,
  SALAH_STATUS_META,
  addMonthsYm,
  formatDisplayDate,
  formatYmd,
  getMonthDetails,
} from "@/lib/constants/salah";
import type { PrayerName, SalahEntry, SalahStatus } from "@/lib/types/database";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function SalahCalendarView({
  activeMonth,
  selectedDate,
  todayYmd,
  entryMap,
  savingKey,
  loadingMonth,
  onChangeMonth,
  onSelectDate,
  onSaveStatus,
  onClearStatus,
}: {
  activeMonth: string;
  selectedDate: string;
  todayYmd: string;
  entryMap: Map<string, SalahEntry>;
  savingKey: string | null;
  loadingMonth: boolean;
  onChangeMonth: (nextYm: string) => Promise<void>;
  onSelectDate: (ymd: string) => void;
  onSaveStatus: (
    prayerDate: string,
    prayerName: PrayerName,
    status: SalahStatus
  ) => Promise<void>;
  onClearStatus: (prayerDate: string, prayerName: PrayerName) => Promise<void>;
}) {
  const [editingPrayer, setEditingPrayer] = useState<PrayerName | null>(null);
  const details = getMonthDetails(activeMonth);
  const currentYm = todayYmd.slice(0, 7);
  const canGoNextMonth = activeMonth < currentYm;

  const cells: Array<{ day: number | null; ymd: string | null }> = [];
  for (let i = 0; i < details.firstWeekday; i++) {
    cells.push({ day: null, ymd: null });
  }
  for (let d = 1; d <= details.daysInMonth; d++) {
    cells.push({
      day: d,
      ymd: formatYmd(details.year, details.month, d),
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Monthly Grid */}
      <div className="lg:col-span-7 rounded-2xl border border-[#183D32]/12 bg-white p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
              Monthly View
            </p>
            <h2 className="mt-0.5 font-serif text-2xl font-semibold text-[#183D32]">
              {details.label}
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingMonth}
              onClick={() => void onChangeMonth(addMonthsYm(activeMonth, -1))}
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            {activeMonth !== currentYm && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={loadingMonth}
                onClick={() => void onChangeMonth(currentYm)}
              >
                Today
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canGoNextMonth || loadingMonth}
              onClick={() => void onChangeMonth(addMonthsYm(activeMonth, 1))}
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[#4D5E57]">
          {WEEKDAYS.map((w) => (
            <div key={w} className="py-1">
              {w}
            </div>
          ))}
        </div>

        <div
          className={`grid grid-cols-7 gap-1 sm:gap-1.5 ${
            loadingMonth ? "opacity-60" : ""
          }`}
        >
          {cells.map((cell, idx) => {
            if (!cell.day || !cell.ymd) {
              return <div key={`empty-${idx}`} className="aspect-square" />;
            }

            const dayEntries: SalahEntry[] = [];
            for (const p of SALAH_PRAYERS) {
              const e = entryMap.get(`${cell.ymd}:${p.key}`);
              if (e) dayEntries.push(e);
            }

            const isFuture = cell.ymd > todayYmd;
            const isSelected = cell.ymd === selectedDate;
            const isToday = cell.ymd === todayYmd;

            return (
              <button
                key={cell.ymd}
                type="button"
                disabled={isFuture}
                onClick={() => {
                  onSelectDate(cell.ymd!);
                  setEditingPrayer(null);
                }}
                aria-label={`${formatDisplayDate(cell.ymd)}, ${
                  dayEntries.length
                } of 5 prayers recorded`}
                aria-pressed={isSelected}
                className={`aspect-square rounded-xl border p-1 flex flex-col items-center justify-between text-xs transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                  isSelected
                    ? "border-[#183D32] bg-[#DCE6DE]/60 ring-1 ring-[#183D32]"
                    : isToday
                    ? "border-[#C6A66A] bg-[#F3F1E8]/70 hover:bg-[#DCE6DE]/35"
                    : "border-[#183D32]/10 bg-white hover:bg-[#F3F1E8]/60"
                }`}
              >
                <span
                  className={`font-medium leading-none mt-0.5 ${
                    isSelected ? "text-[#183D32] font-semibold" : "text-[#17221E]"
                  }`}
                >
                  {cell.day}
                </span>

                {/* Subtle indicator ONLY when entries exist; blank on unrecorded days */}
                {dayEntries.length > 0 ? (
                  <span
                    className="flex items-center gap-0.5 mb-0.5"
                    aria-hidden="true"
                  >
                    {SALAH_PRAYERS.map((p) => {
                      const entry = entryMap.get(`${cell.ymd}:${p.key}`);
                      if (!entry) {
                        return (
                          <span
                            key={p.key}
                            className="h-1 w-1 rounded-full bg-[#183D32]/15"
                          />
                        );
                      }
                      return (
                        <span
                          key={p.key}
                          className={`h-1.5 w-1.5 rounded-full ${
                            SALAH_STATUS_META[entry.status].dotClass
                          }`}
                        />
                      );
                    })}
                  </span>
                ) : (
                  <span className="h-1.5" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        {/* Accessible Legend */}
        <div className="pt-3 border-t border-[#183D32]/10 flex flex-wrap gap-x-4 gap-y-2 text-[11px] text-[#4D5E57]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#183D32]" />
            Prayed on time
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#C6A66A]" />
            Prayed late
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#8B2E2E]" />
            Missed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#4D5E57]" />
            Not applicable
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full border border-[#183D32]/25 bg-white" />
            Blank / faint = unrecorded
          </span>
        </div>
      </div>

      {/* Selected Day Details */}
      <div className="lg:col-span-5 rounded-2xl border border-[#183D32]/12 bg-white p-5 space-y-4 h-fit">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
            Day Details
          </p>
          <h3 className="mt-1 font-serif text-xl font-semibold text-[#183D32]">
            {formatDisplayDate(selectedDate)}
          </h3>
        </div>

        <div className="divide-y divide-[#183D32]/10">
          {SALAH_PRAYERS.map((prayer) => {
            const entry = entryMap.get(`${selectedDate}:${prayer.key}`);
            const status = entry?.status ?? null;
            const meta = status ? SALAH_STATUS_META[status] : null;
            const isEditing = editingPrayer === prayer.key;
            const isSaving = savingKey === `${selectedDate}:${prayer.key}`;

            return (
              <div key={prayer.key} className="py-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold text-[#183D32]">
                      {prayer.label}
                    </span>
                    <Badge tone={meta ? meta.badgeTone : "neutral"}>
                      {meta ? meta.label : "Unrecorded"}
                    </Badge>
                  </div>
                  <button
                    type="button"
                    disabled={selectedDate > todayYmd}
                    onClick={() =>
                      setEditingPrayer((prev) =>
                        prev === prayer.key ? null : prayer.key
                      )
                    }
                    className="text-xs font-medium text-[#183D32] underline underline-offset-4 hover:text-[#263B35] disabled:opacity-40"
                  >
                    {isEditing ? "Close" : status ? "Edit" : "Record"}
                  </button>
                </div>

                {isEditing && (
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        "on_time",
                        "late",
                        "missed",
                        "not_applicable",
                      ] as SalahStatus[]
                    ).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        disabled={isSaving}
                        onClick={async () => {
                          await onSaveStatus(selectedDate, prayer.key, opt);
                          setEditingPrayer(null);
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          status === opt
                            ? "border-[#183D32] bg-[#183D32] text-white"
                            : "border-[#183D32]/15 bg-[#F3F1E8]/60 text-[#183D32] hover:bg-[#DCE6DE]"
                        }`}
                      >
                        {SALAH_STATUS_META[opt].label}
                      </button>
                    ))}
                    {status && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={async () => {
                          await onClearStatus(selectedDate, prayer.key);
                          setEditingPrayer(null);
                        }}
                        className="rounded-lg border border-[#183D32]/15 px-2.5 py-1 text-[11px] font-medium text-[#4D5E57] hover:bg-[#F3F1E8]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
