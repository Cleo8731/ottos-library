// A press that starts work the app then goes on with by itself: planning a course, the yes to a plan, a refine, a Practice plan
// (the user, 2026-12-27). What the user opened the page for is done with the press, and waiting on the page would show them nothing. So
// the press takes them back to the page they came from, and a short notice says what has started. How the work goes is shown where the
// course is listed (course-work.ts), and what asked for the press is gone from the banners (course-needs.ts).
//
// Only the page that is about one thing is left like this. A button on a row of a page that holds other things (a file to read again, a
// section's ladders) shows its own work in place, and so does a button in a settings window.
import { createContext, useContext, useEffect, useRef } from "react";
import { failureOf, useWork, type Work } from "./lasting.ts";
import { say } from "./notices.tsx";

/** What a notice says has started, in one place so that one kind of work has one name on every page. */
export const STARTED = {
  plan: "Course planning has started",
  more: "New concepts are being planned",
  extra: "The new files are being read",
  yes: "The course is starting",
  add: "The new concepts are being added",
  refine: "The plan is being refined",
  depths: "New depths are being worked out",
  practice: "Practice planning has started",
  practiceYes: "Practice has started",
  practiceRefine: "The Practice plan is being refined",
  capstones: "Capstones are being planned",
  schedule: "Schedule planning has started",
  tools: "Checking tools are being looked for",
  sort: "The files are being sorted",
  read: "The files are being read",
  timetable: "The timetable is being read",
  notes: "The notes are being written",
} as const;
export type Started = keyof typeof STARTED;

/** Says that work of one kind has started for a course or a schedule. */
export function sayStarted(name: string | undefined, what: Started): void {
  say({ key: `started/${name ?? ""}/${what}`, name, text: STARTED[what] });
}

/** The page a press may leave: the name its notice gives, and the way back to the page before it. */
export interface PageToLeave {
  name: string;
  leave: () => void;
}
export const LeavingPage = createContext<PageToLeave | null>(null);

/**
 * `useWork` for such a press. `start` runs the call; once it has worked, the notice is shown and the page is left. A call that fails
 * leaves the user on the page, with its reason. Where the button stands on no page of its own, nothing is said or left. `what` null: the
 * press starts nothing (a page that only closes).
 */
export function useStart(key: string): Work & { failed: boolean; start: (what: Started | null, call: () => Promise<unknown>, prepare?: () => Promise<boolean>) => Promise<void> } {
  const { run, ...work } = useWork(key);
  const page = useContext(LeavingPage);
  // The user may have left the page themself before the call answered: they stay where they went.
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return {
    ...work,
    start: (what, call, prepare) =>
      run(async () => {
        const result = await call();
        if (page !== null && failureOf(result) === null) {
          if (what !== null) sayStarted(page.name, what);
          if (shown.current) page.leave();
        }
        return result;
      }, prepare),
  };
}
