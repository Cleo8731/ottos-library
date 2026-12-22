// The pages saved for the subjects the user is adding (at the first run, or from Home), and
// the rules that come with them: a subject made from the user's pages needs at least one page,
// every file given is read before the yes, and the learner says what each whole book beside its
// other pages is for.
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
    // A book's answer is saved with the file.
    const stopMaterials = window.otto.onMaterialsChanged(load);
    return () => {
      stopInbox();
      stopCourses();
      stopMaterials();
    };
  }, [key]);
  return view;
}

/** "A", "A and B" or "A, B and C". */
export function joinNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** A saved page's name as the learner gave it, as the list of dropped files shows it. */
export const pageName = (page: SavedPage): string => (page.fileName === "" ? page.short : page.fileName);

/**
 * The whole books of a subject made from the user's pages that the learner is asked about: each book that stands beside other
 * pages. A book that is the subject's only page is the course, so it is not asked about.
 */
export function booksToAsk(subject: NewSubject, pages: readonly SavedPage[]): SavedPage[] {
  return subject.mode === "course" && pages.length > 1 ? pages.filter((p) => p.book) : [];
}

/** Why the yes cannot be pressed yet because of the subjects' pages, in plain words; null when nothing is missing. */
export function pagesGate(subjects: readonly NewSubject[], saved: Record<string, SavedPage[]>, items: readonly InboxItem[]): string | null {
  // A file still being read is not taken yet, so a plan started now would leave it out (a refine waits the same way).
  const reading = new Set(items.filter((i) => isUnfinished(i.state)).map((i) => i.subject));
  const missing = subjects.filter((s) => s.mode === "course" && (saved[s.code]?.length ?? 0) === 0 && !reading.has(s.code));
  if (missing.length > 0) {
    if (subjects.length === 1) return "At least one page is required.";
    const names = joinNames(missing.map((s) => s.name));
    return `${names} ${missing.length === 1 ? "needs at least one page" : "need at least one page each"}.`;
  }
  if (subjects.some((s) => reading.has(s.code))) return "Your files are still being read.";
  const unanswered = subjects.flatMap((s) => booksToAsk(s, saved[s.code] ?? []).filter((p) => p.role === null));
  if (unanswered.length === 0) return null;
  return `Please choose what ${unanswered.length === 1 ? `"${pageName(unanswered[0] as SavedPage)}"` : "each textbook"} is for.`;
}
