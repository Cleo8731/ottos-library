// The pages saved for the subjects the user is adding (at the first run, or from Home), and
// the one rule that comes with them: a subject made from the user's pages needs at least one
// page taken before the yes.
import { useEffect, useState } from "react";
import { isUnfinished, type InboxItem } from "../../shared/inbox.ts";
import type { NewSubject, SavedPage } from "../../shared/first-run.ts";
import { useInbox } from "../inbox/useInbox.ts";

/** The pages already taken for each of the given subject codes, kept fresh as the inbox takes more. */
export function useSavedPages(codes: readonly string[]): { saved: Record<string, SavedPage[]>; items: InboxItem[] } {
  const { items } = useInbox();
  const [saved, setSaved] = useState<Record<string, SavedPage[]>>({});
  const key = codes.join(",");
  useEffect(() => {
    void window.otto.getSavedPages(key === "" ? [] : key.split(",")).then(setSaved);
  }, [items, key]);
  return { saved, items };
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
