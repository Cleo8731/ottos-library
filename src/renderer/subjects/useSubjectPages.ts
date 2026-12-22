// The pages saved for the subjects the user is adding (at the first run, or from Home), and
// the one rule that comes with them: a subject made from the user's pages needs at least one
// page taken before the yes.
import { useEffect, useState } from "react";
import { isUnfinished, type DropView, type InboxItem } from "../../shared/inbox.ts";
import type { NewSubject, SavedPage } from "../../shared/first-run.ts";

const NOTHING: DropView = { items: [], saved: {} };

/**
 * The pages already taken for each of the given subject codes and the files dropped this session, kept fresh as the inbox takes
 * more. The two come from one read (DropView), so a list that adds them, as the drop list's count does, never counts a file
 * twice or misses one while it moves from being read to taken.
 */
export function useSavedPages(codes: readonly string[]): { saved: Record<string, SavedPage[]>; items: InboxItem[] } {
  const [view, setView] = useState<DropView>(NOTHING);
  const key = codes.join(",");
  useEffect(() => {
    const wanted = key === "" ? [] : key.split(",");
    // Only the newest answer is shown: one that comes back after a later one would put an older count back.
    let asked = 0;
    let shown = 0;
    const load = (): void => {
      const n = ++asked;
      void window.otto.getDropView(wanted).then((next) => {
        if (n < shown) return;
        shown = n;
        setView(next);
      });
    };
    load();
    const stopInbox = window.otto.onInboxChanged(load);
    // A plan starting changes which files can still be removed.
    const stopCourses = window.otto.onCoursesChanged(load);
    return () => {
      stopInbox();
      stopCourses();
    };
  }, [key]);
  return view;
}

/** "A", "A and B" or "A, B and C". */
export function joinNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Why the yes cannot be pressed yet because of the subjects' pages, in plain words; null when nothing is missing. */
export function pagesGate(subjects: readonly NewSubject[], saved: Record<string, SavedPage[]>, items: readonly InboxItem[]): string | null {
  const missing = subjects.filter((s) => s.mode === "course" && (saved[s.code]?.length ?? 0) === 0);
  if (missing.length === 0) return null;
  const reading = missing.filter((s) => items.some((i) => i.subject === s.code && isUnfinished(i.state)));
  if (reading.length === missing.length) return "Your pages are still being read. The button works once one is taken.";
  const names = joinNames(missing.map((s) => s.name));
  return `${names} ${missing.length === 1 ? "is made" : "are made"} from your pages, so give ${missing.length === 1 ? "it" : "each"} at least one page first.`;
}
