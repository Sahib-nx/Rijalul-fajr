import React from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import {
  addDaysYmd,
  getMonthDetails,
  getTodayYmd,
  isValidYmd,
} from "@/lib/constants/salah";
import { getSalahEntriesForRange } from "@/lib/data/salah";
import {
  SalahTrackerClient,
  type SalahTab,
} from "@/components/salah/SalahTrackerClient";

export const metadata: Metadata = {
  title: "Salah Tracker",
  robots: { index: false, follow: false },
};

const VALID_TABS: SalahTab[] = ["today", "calendar", "insights", "settings"];

export default async function SalahTrackerPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; month?: string; tab?: string }>;
}) {
  const session = await getSessionContext();
  if (!session) {
    redirect("/auth/login?redirectTo=/salah-tracker");
  }

  const sp = await searchParams;
  const todayYmd = getTodayYmd();

  const requestedDate =
    sp.date && isValidYmd(sp.date) && sp.date <= todayYmd ? sp.date : todayYmd;

  const requestedMonth =
    sp.month && /^\d{4}-\d{2}$/.test(sp.month)
      ? sp.month
      : requestedDate.slice(0, 7);

  const initialTab: SalahTab = VALID_TABS.includes(sp.tab as SalahTab)
    ? (sp.tab as SalahTab)
    : "today";

  const { startDate: monthStart, endDate: monthEnd } =
    getMonthDetails(requestedMonth);
  const weekStart = addDaysYmd(todayYmd, -6);

  const queryStart = monthStart < weekStart ? monthStart : weekStart;
  const queryEnd = monthEnd > todayYmd ? monthEnd : todayYmd;

  const { entries, schemaReady, errorMessage } = await getSalahEntriesForRange(
    session.userId,
    queryStart,
    queryEnd
  );

  return (
    <div className="py-10 sm:py-14">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <SalahTrackerClient
          initialEntries={entries}
          initialTodayYmd={todayYmd}
          initialDate={requestedDate}
          initialMonth={requestedMonth}
          initialTab={initialTab}
          schemaReady={schemaReady}
          initialError={errorMessage}
        />
      </div>
    </div>
  );
}
