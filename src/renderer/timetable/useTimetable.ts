// A course's timetable as the window shows it, kept fresh while the main process reads the course's files and while the course's
// plan moves on (a confirmed plan starts the reading). A goal changed on the Goals page is read when this page is opened again.
import { readForWork } from "../lasting.ts";
import { useEffect, useState } from "react";
import type { TimetableView } from "../../shared/timetable.ts";

/** The timetable of one course; undefined until it is read, null when there is no such course. */
export function useTimetable(subject: string): TimetableView | null | undefined {
  const [view, setView] = useState<TimetableView | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const load = (): void => void readForWork(window.otto.getTimetable(subject)).then((next) => current && setView(next));
    load();
    const stops = [window.otto.onTimetableChanged(load), window.otto.onCoursesChanged(load)];
    return () => {
      current = false;
      stops.forEach((stop) => stop());
    };
  }, [subject]);
  return view;
}
