// A press points at one place, separately from navigation history. The destination waits for its data,
// opens the right tab or fold and takes the request once, after the page has restored its scroll position.
import { useEffect, useRef } from "react";
import { forgetLasting, lasting, setLasting, useUntilSeen } from "./lasting.ts";

export type BannerTarget =
  | "proposal" | "plan-failure" | "refine" | "depths" | "tools" | "libraries" | "skills" | "practice" | "notes"
  | "copy" | "solution" | "sort" | "intake" | "read" | "files" | "source" | "additions"
  | "timetable" | "exam" | "date" | "timetable-failure"
  | "checking" | "models" | "questions"
  | "schedule" | "schedule-failure" | "wont-fit" | "today" | "prerequisite" | "note" | "minutes";

interface Destination {
  kind: BannerTarget;
  id?: string;
}

const key = (place: string) => `destination/${place}`;

export function pointAt(place: string, kind: BannerTarget, id?: string): void {
  setLasting<Destination | null>(key(place), id === undefined ? { kind } : { kind, id }, null);
}

export function destinationOf(place: string): Destination | null {
  return lasting<Destination | null>(key(place), null);
}

/** A selection in the Library tree stays put while visible. A link that opens a page centres its target. */
export function scrollRow(row: Element, list?: Element): void {
  if (list) {
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    if (r.top >= l.top && r.bottom <= l.bottom) return;
    row.scrollIntoView({ block: "center", behavior: "smooth" });
  } else row.scrollIntoView({ block: "center" });
}

/** Prefer the first matching row in page order when the banner is about a group or the first decision waiting. */
export function reveal(place: string, root: HTMLElement): void {
  const target = destinationOf(place);
  if (target === null) return;
  forgetLasting(key(place));
  const selector = `[data-destination~="${target.kind}"]`;
  const id = target.id === undefined ? "" : CSS.escape(target.id);
  // A change to a passage can take away the claim entirely. Its note still opens at the title.
  const item = target.kind === "note"
    ? root.querySelector<HTMLElement>(`[data-claim="${id}"]`) ?? root.querySelector<HTMLElement>("h1")
    : root.querySelector<HTMLElement>(selector + (id ? `[data-destination-id="${id}"]` : ""));
  const row = item?.tagName === "TABLE" ? item.querySelector("tbody tr") ?? item : item;
  if (!row) return;
  scrollRow(row);
  row.classList.add("is-marked");
  setTimeout(() => row.classList.remove("is-marked"), 2000);
}

export function useDestination<T extends HTMLElement>(place: string, prepare?: (target: Destination) => void) {
  const root = useRef<T>(null);
  const [target] = useUntilSeen<Destination | null>(key(place), null);
  useEffect(() => {
    if (target === null || root.current === null) return;
    prepare?.(target);
    const frame = requestAnimationFrame(() => {
      if (root.current === null || destinationOf(place) !== target) return;
      reveal(place, root.current);
    });
    return () => cancelAnimationFrame(frame);
  });
  return root;
}
