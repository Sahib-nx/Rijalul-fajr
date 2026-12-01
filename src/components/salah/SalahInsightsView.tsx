"use client";

import React from "react";
import {
  SALAH_PRAYERS,
  addDaysYmd,
  calculateSalahStats,
  getMonthDetails,
  type SalahStatsSummary,
} from "@/lib/constants/salah";
import type { SalahEntry } from "@/lib/types/database";

function SummaryCard({
  eyebrow,
  title,
  summary,
}: {
  eyebrow: string;
  title: string;
  summary: SalahStatsSummary;
}) {
  const total = Math.max(1, summary.totalPrayerSlots);
  const onTimeW = (summary.onTimeCount / total) * 100;
  const lateW = (summary.lateCount / total) * 100;
  const missedW = (summary.missedCount / total) * 100;
  const naW = (summary.notApplicableCount / total) * 100;

  return (
    <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
            {eyebrow}
          </p>
          <h3 className="mt-1 font-serif text-2xl font-semibold text-[#183D32]">
            {title}
          </h3>
        </div>
        <span className="rounded-full bg-[#F3F1E8] px-3 py-1 text-xs font-medium text-[#263B35]">
          {summary.daysCount} day{summary.daysCount === 1 ? "" : "s"} ·{" "}
          {summary.totalPrayerSlots} prayer slots
        </span>
      </div>

      {/* Stacked Distribution Bar */}
      <div className="space-y-2">
        <div
          className="flex h-3 w-full overflow-hidden rounded-full bg-[#F3F1E8] border border-[#183D32]/10"
          role="img"
          aria-label={`Prayer distribution: ${summary.onTimeCount} on time, ${summary.lateCount} late, ${summary.missedCount} missed, ${summary.notApplicableCount} not applicable, ${summary.unrecordedCount} unrecorded`}
        >
          {onTimeW > 0 && (
            <div
              className="bg-[#183D32]"
              style={{ width: `${onTimeW}%` }}
              title={`On time: ${summary.onTimeCount}`}
            />
          )}
          {lateW > 0 && (
            <div
              className="bg-[#C6A66A]"
              style={{ width: `${lateW}%` }}
              title={`Late: ${summary.lateCount}`}
            />
          )}
          {missedW > 0 && (
            <div
              className="bg-[#8B2E2E]"
              style={{ width: `${missedW}%` }}
              title={`Missed: ${summary.missedCount}`}
            />
          )}
          {naW > 0 && (
            <div
              className="bg-[#4D5E57]"
              style={{ width: `${naW}%` }}
              title={`Not applicable: ${summary.notApplicableCount}`}
            />
          )}
        </div>
      </div>

      {/* Transparent Completion Percentages */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-[#DCE6DE]/40 p-3.5">
          <p className="text-xs font-medium text-[#4D5E57]">
            On-time among recorded prayers
          </p>
          <p className="mt-1 font-serif text-2xl font-semibold text-[#183D32]">
            {summary.onTimeOfRecordedPct !== null
              ? `${summary.onTimeOfRecordedPct}%`
              : "—"}
          </p>
          <p className="mt-0.5 text-[11px] text-[#4D5E57]">
            {summary.recordedCount > 0
              ? `${summary.onTimeCount} on time out of ${summary.recordedCount} recorded`
              : "No prayers recorded in this period yet"}
          </p>
        </div>

        <div className="rounded-xl bg-[#F3F1E8]/75 p-3.5">
          <p className="text-xs font-medium text-[#4D5E57]">
            On-time out of all 5 daily prayers
          </p>
          <p className="mt-1 font-serif text-2xl font-semibold text-[#183D32]">
            {summary.onTimeOfAllSlotsPct}%
          </p>
          <p className="mt-0.5 text-[11px] text-[#4D5E57]">
            {summary.onTimeCount} on time out of {summary.totalPrayerSlots} total
            slots ({summary.recordedCoveragePct}% recorded)
          </p>
        </div>
      </div>

      {/* Exact Counts */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        <div className="rounded-xl border border-[#183D32]/10 p-2.5">
          <p className="font-semibold text-[#183D32] text-base">
            {summary.onTimeCount}
          </p>
          <p className="text-[#4D5E57]">On time</p>
        </div>
        <div className="rounded-xl border border-[#183D32]/10 p-2.5">
          <p className="font-semibold text-[#7C5F2A] text-base">
            {summary.lateCount}
          </p>
          <p className="text-[#4D5E57]">Late</p>
        </div>
        <div className="rounded-xl border border-[#183D32]/10 p-2.5">
          <p className="font-semibold text-[#8B2E2E] text-base">
            {summary.missedCount}
          </p>
          <p className="text-[#4D5E57]">Missed</p>
        </div>
        <div className="rounded-xl border border-[#183D32]/10 p-2.5">
          <p className="font-semibold text-[#263B35] text-base">
            {summary.notApplicableCount}
          </p>
          <p className="text-[#4D5E57]">N/A</p>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-xl border border-dashed border-[#183D32]/20 p-2.5">
          <p className="font-semibold text-[#4D5E57] text-base">
            {summary.unrecordedCount}
          </p>
          <p className="text-[#4D5E57]">Unrecorded</p>
        </div>
      </div>
    </div>
  );
}

export function SalahInsightsView({
  todayYmd,
  activeMonth,
  entryMap,
}: {
  todayYmd: string;
  activeMonth: string;
  entryMap: Map<string, SalahEntry>;
}) {
  // Weekly window: trailing 7 days ending at todayYmd
  const weekDays = Array.from({ length: 7 }, (_, i) =>
    addDaysYmd(todayYmd, i - 6)
  );
  const weekEntries: SalahEntry[] = [];
  for (const d of weekDays) {
    for (const p of SALAH_PRAYERS) {
      const entry = entryMap.get(`${d}:${p.key}`);
      if (entry) weekEntries.push(entry);
    }
  }
  const weeklySummary = calculateSalahStats(weekEntries, 7);

  // Monthly window: selected activeMonth (for current month, count days elapsed up to today)
  const monthInfo = getMonthDetails(activeMonth);
  const currentYm = todayYmd.slice(0, 7);
  const monthDaysCount =
    activeMonth === currentYm
      ? Math.min(monthInfo.daysInMonth, Number(todayYmd.slice(8, 10)) || 1)
      : monthInfo.daysInMonth;

  const monthEntries: SalahEntry[] = [];
  for (const entry of entryMap.values()) {
    if (
      entry.prayer_date >= monthInfo.startDate &&
      entry.prayer_date <=
        (activeMonth === currentYm ? todayYmd : monthInfo.endDate)
    ) {
      monthEntries.push(entry);
    }
  }
  const monthlySummary = calculateSalahStats(monthEntries, monthDaysCount);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#183D32]/12 bg-[#F3F1E8]/65 p-4 text-xs text-[#263B35] leading-relaxed">
        These summaries reflect only the entries you have chosen to record.
        Unrecorded prayers are shown separately and are never treated as missed.
      </div>

      <SummaryCard
        eyebrow="Last 7 Days"
        title="Weekly Overview"
        summary={weeklySummary}
      />

      {/* Simple 7-Day Daily Breakdown Chart */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-5 sm:p-6 space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
            7-Day Breakdown
          </p>
          <h3 className="mt-1 font-serif text-xl font-semibold text-[#183D32]">
            Daily Recorded Pattern
          </h3>
        </div>

        <div className="grid grid-cols-7 gap-2 items-end pt-2">
          {weekDays.map((ymd) => {
            let onTime = 0;
            let late = 0;
            let missed = 0;
            let na = 0;
            for (const p of SALAH_PRAYERS) {
              const e = entryMap.get(`${ymd}:${p.key}`);
              if (e?.status === "on_time") onTime += 1;
              else if (e?.status === "late") late += 1;
              else if (e?.status === "missed") missed += 1;
              else if (e?.status === "not_applicable") na += 1;
            }
            const recorded = onTime + late + missed + na;
            const shortDay = new Intl.DateTimeFormat("en-IN", {
              weekday: "short",
              timeZone: "UTC",
            }).format(
              new Date(
                Date.UTC(
                  Number(ymd.slice(0, 4)),
                  Number(ymd.slice(5, 7)) - 1,
                  Number(ymd.slice(8, 10))
                )
              )
            );

            return (
              <div
                key={ymd}
                className="flex flex-col items-center gap-1.5 text-center"
              >
                <div
                  className="w-full max-w-10 h-24 rounded-lg bg-[#F3F1E8] border border-[#183D32]/10 flex flex-col justify-end overflow-hidden"
                  title={`${ymd}: ${onTime} on time, ${late} late, ${missed} missed, ${na} N/A, ${
                    5 - recorded
                  } unrecorded`}
                >
                  {na > 0 && (
                    <div
                      className="w-full bg-[#4D5E57]"
                      style={{ height: `${(na / 5) * 100}%` }}
                    />
                  )}
                  {missed > 0 && (
                    <div
                      className="w-full bg-[#8B2E2E]"
                      style={{ height: `${(missed / 5) * 100}%` }}
                    />
                  )}
                  {late > 0 && (
                    <div
                      className="w-full bg-[#C6A66A]"
                      style={{ height: `${(late / 5) * 100}%` }}
                    />
                  )}
                  {onTime > 0 && (
                    <div
                      className="w-full bg-[#183D32]"
                      style={{ height: `${(onTime / 5) * 100}%` }}
                    />
                  )}
                </div>
                <span className="text-[11px] font-medium text-[#183D32]">
                  {shortDay}
                </span>
                <span className="text-[10px] text-[#4D5E57]">
                  {recorded}/5
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <SummaryCard
        eyebrow={activeMonth === currentYm ? "Month to Date" : "Selected Month"}
        title={`${monthInfo.label} Overview`}
        summary={monthlySummary}
      />
    </div>
  );
}
