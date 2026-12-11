// Reads Practice for a screen. Practice sits beside a course, so a Practice that cannot be read (a window opened before
// Practice was there) leaves the course as it was.
import { useEffect, useState } from "react";
import type { PracticeView, SubjectPracticeView } from "../../shared/practice.ts";

/** Every subject's Practice; null when it cannot be read. */
export function loadPractice(): Promise<PracticeView | null> {
  try {
    return window.otto.getPractice().catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

/** One course's Practice, read again whenever the courses or Practice change; null until it is read. */
export function useSubjectPractice(subject: string): SubjectPracticeView | null {
  const [view, setView] = useState<SubjectPracticeView | null>(null);
  useEffect(() => {
    let current = true;
    const load = (): void => void loadPractice().then((all) => current && setView(all?.subjects.find((s) => s.subject === subject) ?? null));
    load();
    const stops = [window.otto.onCoursesChanged(load), window.otto.onPracticeChanged(load)];
    return () => {
      current = false;
      stops.forEach((stop) => stop());
    };
  }, [subject]);
  return view;
}
