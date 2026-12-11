// How the Library's two sides are laid out: which of them show, and how wide the courses' side is. It is a choice about how this
// computer shows the Library, not part of the study record, so it is kept in the window's local storage, the way the graph's
// settings are (graph/graph-settings-store.ts). Storage can be missing or refuse a write; the layout then lasts until the window closes.
import { useSyncExternalStore } from "react";

export interface LibraryLayout {
  /** The courses' side is shown. */
  courses: boolean;
  /** The graph's side is shown. One side always is. */
  graph: boolean;
  /**
   * How wide the courses' side is while both show, in pixels; null until the user moves the line, which gives each side half
   * of the page. The page holds the width between LEFT_MIN and what leaves GRAPH_MIN to the graph.
   */
  left: number | null;
}

/** The narrowest the courses' side goes: a note's row still shows its name and what stands beside it. */
export const LEFT_MIN = 300;
/** The narrowest the graph's side goes: its buttons and its key still fit. */
export const GRAPH_MIN = 360;
/** The widest the divider's place is kept as: wider than any window the app is used in. */
const LEFT_MAX = 4000;

export const DEFAULT_LAYOUT: LibraryLayout = { courses: true, graph: true, left: null };

/** The width the courses' side once started at. A layout kept with exactly this width was never moved by the user, so it reads as "half". */
const OLD_DEFAULT_LEFT = 420;

const KEY = "otto.library-layout";

/** Whatever was stored, as a layout the page can use: a value of the wrong kind falls back to its default, and one side always shows. */
export function sanitizeLayout(raw: unknown): LibraryLayout {
  const given = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const courses = typeof given["courses"] === "boolean" ? given["courses"] : DEFAULT_LAYOUT.courses;
  const graph = typeof given["graph"] === "boolean" ? given["graph"] : DEFAULT_LAYOUT.graph;
  const kept = given["left"];
  const left = typeof kept === "number" && Number.isFinite(kept) && kept !== OLD_DEFAULT_LEFT ? Math.round(Math.min(Math.max(kept, LEFT_MIN), LEFT_MAX)) : DEFAULT_LAYOUT.left;
  return courses || graph ? { courses, graph, left } : { ...DEFAULT_LAYOUT, left };
}

function read(): LibraryLayout {
  try {
    const stored = window.localStorage.getItem(KEY);
    return stored === null ? { ...DEFAULT_LAYOUT } : sanitizeLayout(JSON.parse(stored));
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

let layout: LibraryLayout | null = null;
const listeners = new Set<() => void>();

function now(): LibraryLayout {
  return (layout ??= read());
}

/** Keeps a change to the layout and tells the page. */
export function setLibraryLayout(change: Partial<LibraryLayout>): void {
  layout = sanitizeLayout({ ...now(), ...change });
  try {
    window.localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // The layout is a convenience; without storage the next start uses the default.
  }
  for (const listener of listeners) listener();
}

/** Shows or closes one side. Closing the only side that shows opens the other, so the page is never empty. */
export function toggleSide(side: "courses" | "graph"): void {
  const at = now();
  const other = side === "courses" ? "graph" : "courses";
  if (at[side] && !at[other]) setLibraryLayout({ [side]: false, [other]: true });
  else setLibraryLayout({ [side]: !at[side] });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The layout now; the page draws again when it changes. */
export function useLibraryLayout(): LibraryLayout {
  return useSyncExternalStore(subscribe, now, now);
}
