// Opens a practice schedule from another page: Practice, on the schedules page, at that schedule. Home's lines, a notification, the Timetable and a passed
// day's banner use it. What the schedules page is opened on is kept by the app (lasting.ts), and `useOpenedSchedule` tells Practice to show it.
import { useEffect } from "react";
import { setLasting, useLasting } from "../lasting.ts";
import { openView } from "../nav.ts";

/** What the schedules page shows: one schedule (null, the first), or the form for a new one. */
export interface SchedulesOpen {
  goalId: number | null;
  making: boolean;
}
export const SCHEDULES_OPEN = "practice/schedules";
export const NOTHING_OPEN: SchedulesOpen = { goalId: null, making: false };
const ASKED = "practice/schedules-asked";

export function openSchedule(goalId: number | null): void {
  setLasting<SchedulesOpen>(SCHEDULES_OPEN, { goalId, making: false }, NOTHING_OPEN);
  setLasting(ASKED, true, false);
  openView("practice", "target");
}

/** Runs `show` when another page asked for a schedule. */
export function useOpenedSchedule(show: () => void): void {
  const [asked, setAsked] = useLasting(ASKED, false);
  useEffect(() => {
    if (!asked) return;
    setAsked(false);
    show();
  });
}
