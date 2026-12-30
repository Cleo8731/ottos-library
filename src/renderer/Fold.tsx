// One way for a long list to open and close, so every layer of the app folds the same way: a
// real button with a chevron that turns, `aria-expanded`, and the keyboard for free.
//
// What is open is kept in memory for as long as the app runs, keyed by a stable id (a subject
// code, a section title, a concept key), never by a position. The screens' data is pushed again
// whenever anything changes, and a refresh must never close what the user opened. Nothing is
// saved to disk: when the app starts every fold is closed, except one that `startsOpen` because
// it holds what the user came to its page for (docs/design-rules.md, section 6).
//
// Folds that are peers (the entries of one list) can share a group: opening one closes the others,
// so one is open at a time, and the opened one scrolls to the top of the page, where its body has the most room.
//
// A closed fold draws nothing, so a search of the page (find/) could not find what is in it. While the user searches, every fold
// on the page is open; at the end each goes back to how the user had it, except those around the match the user stopped at.
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useSyncExternalStore, type ElementType, type ReactNode, type RefObject } from "react";
import { ICON } from "./icons.tsx";
import { scrollToShow } from "./scroll-to-show.ts";

// ---- The open folds -------------------------------------------------------------------

let openIds: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Opens or closes these folds at once ("Expand all" and "Collapse all"). */
export function setFolds(ids: readonly string[], open: boolean): void {
  const next = new Set(openIds);
  for (const id of ids) {
    if (open) next.add(id);
    else next.delete(id);
  }
  if (next.size === openIds.size && ids.every((id) => openIds.has(id) === open)) return;
  openIds = next;
  for (const listener of listeners) listener();
}

/** The folds of each group that are on the page now, so opening one can close the rest. */
const groups = new Map<string, Set<string>>();

/** Opens one fold of a group and closes the group's others (also for code that opens a fold, such as a notification). */
export function openOnly(id: string, group: string): void {
  const others = [...(groups.get(group) ?? [])].filter((other) => other !== id);
  if (others.some((other) => openIds.has(other))) setFolds(others, false);
  setFolds([id], true);
}

/** How far below the top of the scrolling area an opened fold comes to rest, in pixels. */
const OPENED_TOP_GAP = 24;

/** Glides a fold that was just opened to the top of the page, once the fold closed above it has left the page. */
function scrollToTop(el: HTMLElement | null): void {
  requestAnimationFrame(() => {
    if (el !== null) scrollToShow(el, 200, OPENED_TOP_GAP);
  });
}

/** The ids of every open fold, for a part whose look depends on several folds at once (a key of the colours in view). */
export function useOpenFolds(): ReadonlySet<string> {
  const all = (): ReadonlySet<string> => openIds;
  return useSyncExternalStore(subscribe, all, all);
}

/**
 * Whether one fold is open, and a function that flips it. With `startsOpen` the fold is open until the user collapses it, and what
 * is kept under its id is that it is collapsed (`setFolds` and `useOpenCount` then speak of the collapsed ones).
 */
export function useFold(id: string, startsOpen = false): [open: boolean, toggle: () => void] {
  const isKept = (): boolean => openIds.has(id);
  const kept = useSyncExternalStore(subscribe, isKept, isKept);
  useEffect(() => {
    const entry = onPage.get(id) ?? { parts: 0, startsOpen };
    entry.parts += 1;
    onPage.set(id, entry);
    return () => {
      entry.parts -= 1;
      if (entry.parts === 0) onPage.delete(id);
    };
  }, [id, startsOpen]);
  const toggle = (): void => {
    // What the user presses during a search is their own choice, so the search's end leaves it.
    search?.opened.delete(id);
    setFolds([id], !openIds.has(id));
  };
  return [startsOpen ? !kept : kept, toggle];
}

// ---- While the user searches the page ---------------------------------------------------

/** The folds on the page now: how many parts of the page draw each, and whether it starts open. */
const onPage = new Map<string, { parts: number; startsOpen: boolean }>();

/** During a search: the folds it has met, each opened once, and those of them it opened itself, with whether each starts open. Null while there is none. */
let search: { met: Set<string>; opened: Map<string, boolean> } | null = null;

/** Opens the folds on the page that the search has not met yet. False when there was none to open: a fold inside another shows only once that one is open. */
export function openFoldsForSearch(): boolean {
  const begins = search === null;
  search ??= { met: new Set(), opened: new Map() };
  const next = new Set(openIds);
  let any = false;
  for (const [id, { startsOpen }] of onPage) {
    if (search.met.has(id)) continue;
    search.met.add(id);
    if (next.has(id) === !startsOpen) continue;
    if (startsOpen) next.delete(id);
    else next.add(id);
    search.opened.set(id, startsOpen);
    any = true;
  }
  if (any) openIds = next;
  // The folds already open draw the marks of their bodies too (FoldBody).
  if (any || begins) for (const listener of listeners) listener();
  return any;
}

/** Ends the search: each fold it opened closes again, except those in `keep`. */
export function endFoldSearch(keep: ReadonlySet<string>): void {
  if (search === null) return;
  const next = new Set(openIds);
  for (const [id, startsOpen] of search.opened) {
    if (keep.has(id)) continue;
    if (startsOpen) next.add(id);
    else next.delete(id);
  }
  search = null;
  openIds = next;
  for (const listener of listeners) listener();
}

/**
 * What a fold shows while it is open. A table's rows stand beside the row that opens them, not inside it, so during a search a mark
 * that is never drawn stands before the body and another after it: they tell which folds hold a match (foldsAround).
 */
export function FoldBody({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const searching = (): boolean => search !== null;
  const marked = useSyncExternalStore(subscribe, searching, searching);
  return (
    <>
      {marked && <template data-fold-from={id} />}
      {children}
      {marked && <template data-fold-to={id} />}
    </>
  );
}

/** The ids of the folds whose body holds this node, during a search. */
export function foldsAround(node: Node): Set<string> {
  const around = new Set<string>();
  const before: string[] = [];
  for (const mark of node.ownerDocument?.querySelectorAll<HTMLElement>("template[data-fold-from], template[data-fold-to]") ?? []) {
    const precedes = (mark.compareDocumentPosition(node) & 4) !== 0; // Node.DOCUMENT_POSITION_FOLLOWING
    if (mark.dataset["foldFrom"] !== undefined) {
      if (precedes) before.push(mark.dataset["foldFrom"]);
    } else if (precedes) before.splice(before.lastIndexOf(mark.dataset["foldTo"] ?? ""), 1);
  }
  for (const id of before) around.add(id);
  return around;
}

/**
 * A fold that may belong to a group, for a screen that draws its own header (one whose name is edited in place and so
 * cannot sit inside the header's button). `press` opens or closes it as the header's button does; `ref` goes on the fold's
 * outer element, which is what glides to the top.
 */
export function useGroupedFold<T extends HTMLElement>(id: string, group: string | undefined, startsOpen = false): { open: boolean; press: () => void; ref: RefObject<T | null> } {
  const [open, toggle] = useFold(id, startsOpen);
  const ref = useRef<T>(null);
  useEffect(() => {
    if (group === undefined) return;
    const members = groups.get(group) ?? new Set<string>();
    members.add(id);
    groups.set(group, members);
    return () => {
      members.delete(id);
      if (members.size === 0) groups.delete(group);
    };
  }, [group, id]);
  const press = (): void => {
    if (open || group === undefined) toggle();
    else {
      openOnly(id, group);
      scrollToTop(ref.current);
    }
  };
  return { open, press, ref };
}

/** Which of these folds are open now, for a screen that shows "Expand all" and "Collapse all". */
export function useOpenCount(ids: readonly string[]): number {
  // The snapshot is the set itself, which changes only when a fold opens or closes.
  const snapshot = (): ReadonlySet<string> => openIds;
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return ids.reduce((count, id) => count + (openIds.has(id) ? 1 : 0), 0);
}

// ---- The button -----------------------------------------------------------------------

interface ButtonProps {
  open: boolean;
  onToggle: () => void;
  /** The id of the region the button opens, set while that region is on the page. */
  controls?: string | undefined;
  className?: string | undefined;
  /** A name for a button that holds only the chevron. */
  label?: string | undefined;
  /** Marks the button as one of the arrow-key stops of its list (`data-arrow-item`). */
  arrowItem?: boolean | undefined;
  children?: ReactNode;
}

/** The toggle itself: a chevron, then what the user reads. Other controls sit beside it, never inside. */
export function FoldButton({ open, onToggle, controls, className, label, arrowItem, children }: ButtonProps) {
  return (
    <button
      type="button"
      className={`fold-button${className === undefined ? "" : ` ${className}`}`}
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      aria-label={label}
      data-arrow-item={arrowItem === true ? "" : undefined}
      onClick={onToggle}
    >
      <ChevronRight {...ICON} size={16} className="fold-chevron" />
      {children}
    </button>
  );
}

/** The header of a small fold the browser opens itself (a <details>): the same chevron as a fold's button, then the words. */
export function FoldSummary({ children }: { children: ReactNode }) {
  return (
    <summary className="fold-summary">
      <ChevronRight {...ICON} size={16} className="fold-chevron" />
      {children}
    </summary>
  );
}

// ---- A whole layer --------------------------------------------------------------------

interface FoldProps {
  /** The fold's stable id; see the note at the top of this file. */
  id: string;
  /** The words of the header. */
  title: ReactNode;
  /** A short quieter line under the title, shown whether the fold is open or closed. */
  note?: ReactNode;
  /** What stands at the right of the header: counts, a stage. */
  meta?: ReactNode;
  /** A line under the header, shown whether the fold is open or closed (work in hand, a failure). */
  status?: ReactNode;
  /** The element for the header; a real heading when the fold is a heading of its block. */
  heading?: "h3" | "h4" | undefined;
  className?: string | undefined;
  ariaLabel?: string | undefined;
  /** Keeps the body on the page, hidden, while closed, for a body that holds what the user is typing. */
  keepMounted?: boolean | undefined;
  /** Puts the header's button among the arrow-key stops of its list (`data-arrow-item`). */
  arrowItem?: boolean | undefined;
  /** Called after the user's press opens the fold, not when code opens it (a notification). */
  onOpened?: (() => void) | undefined;
  /** Folds that share a group are peers: opening one closes the others and scrolls it to the top of the page. */
  group?: string | undefined;
  /**
   * True for a fold that is open until the user collapses it: a group of a list whose rows are what the page is for. What is
   * kept under its id is then that the user collapsed it. Not for a fold of a group, where opening one closes the others.
   */
  startsOpen?: boolean | undefined;
  children: ReactNode;
}

/** A header that opens and closes a body. The body is not drawn while the fold is closed, so a long list costs nothing until it is opened. */
export function Fold({ id, title, note, meta, status, heading, className, ariaLabel, keepMounted = false, arrowItem, onOpened, group, startsOpen = false, children }: FoldProps) {
  const { open, press: flip, ref: self } = useGroupedFold<HTMLElement>(id, startsOpen ? undefined : group, startsOpen);
  const bodyId = useId();
  const Heading: ElementType = heading ?? "div";
  const press = (): void => {
    flip();
    if (!open) onOpened?.();
  };
  return (
    <section ref={self} className={`fold${open ? " is-open" : ""}${className === undefined ? "" : ` ${className}`}`} aria-label={ariaLabel} data-fold-group={group}>
      <Heading className="fold-heading">
        <FoldButton open={open} onToggle={press} controls={bodyId} className="fold-row" arrowItem={arrowItem}>
          <span className="fold-title">{title}</span>
          {meta !== undefined && meta !== null && <span className="fold-meta">{meta}</span>}
          {note !== undefined && note !== null && <span className="fold-note">{note}</span>}
        </FoldButton>
      </Heading>
      {status}
      {(open || keepMounted) && (
        <div id={bodyId} className="fold-body" hidden={!open}>
          <FoldBody id={id}>{children}</FoldBody>
        </div>
      )}
    </section>
  );
}
