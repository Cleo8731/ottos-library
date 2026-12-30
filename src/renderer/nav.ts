// Where the user is and where they have been: the page shown, and the list of places behind the back and forward buttons of the
// title strip (FrameButtons.tsx). A place is one of the side bar's pages and a spot inside it: a course's page in the Library, a
// lesson in Learn, a problem in Practice. The page itself says where it is (usePlace), in words only it reads, and is told where to
// go when the user moves through the list. So no page draws a way back of its own.
//
// A press leads to one place. The pages a press passes through on the way (Home's Start opens Learn, which then opens the lesson)
// are not places of their own: a change of place during the same press takes the entry's place instead of adding one.
// A place that is over (a finished lesson's last card) gives its entry to the place the user goes to next, and a place that can
// no longer be shown gives it to what the page shows instead, so the list never holds a step that leads nowhere.
// A step along a run of places (a note page's link to the course's next note) takes the entry of the place it steps from, so one
// Back leaves the whole run; the places ahead of it go, since the user has left the way they led.
// Each entry also keeps where the boxes of its page were scrolled to (scroll-place.ts), so Back and Forward lead back to the same
// passage, and two visits to one note each keep their own. A side bar press that returns to a page brings back its last screen, with
// the places its boxes had then. A press that chose what to show (Home's Start, a course's banner) brings back nothing.
// Kept in memory only: the list starts again each time the app opens.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { View } from "../shared/api.ts";

/** A place the app has shown: a page of the side bar, and where inside it ("" for the page's own first screen). */
export interface Place {
  view: View;
  at: string;
}

/** What the frame draws from: the page shown, and whether there is a place to go back or forward to. */
export interface NavState {
  view: View;
  canBack: boolean;
  canForward: boolean;
}

/** A place a move through the list asks a page to show. `ticket` tells one asking from the next, since a place may be asked for twice. */
export interface Wanted {
  view: View;
  at: string;
  ticket: number;
}

/**
 * Where a box was scrolled to: its pixels from the top, and the block of the page at its top with how far past that block's top
 * the box was (scroll-place.ts). A box at its very top keeps the pixels alone.
 */
export interface ScrollPos {
  top: number;
  anchor?: string;
  offset?: number;
}

/** An entry of the list: a place, and where each box of it was scrolled to, under the name of what the box showed. */
interface Entry extends Place {
  scroll: Map<string, ScrollPos>;
}

/** How a page of the side bar is opened: back to where it was (a press on its entry), or on a thing a button chose to show. */
export type Opening = "return" | "target";

const START: Place = { view: "home", at: "" };

const entry = (place: Place, scroll = new Map<string, ScrollPos>()): Entry => ({ view: place.view, at: place.at, scroll });

let entries: Entry[] = [entry(START)];
let index = 0;
/** How many presses and key strokes the user has made (noteGesture). */
let gesture = 0;
/** The press during which the place now shown was reached; -1 before the first. */
let reachedIn = -1;
/** Where each page was when it last said so: a press on its side bar entry opens it there. */
const lastAt = new Map<View, string>();
/** The entry each page was last shown in, for the places of its boxes when a side bar press returns to it. */
const lastEntry = new Map<View, Entry>();
/** The press during which the user moved back or forward, or returned to a page from the side bar; -1 for none. */
let returnedIn = -1;
/** The place shown is over (placeIsOver): the next place takes its entry. */
let over = false;
/** The press during which the user stepped along a run of places (stepInPlace); -1 for none. */
let steppedIn = -1;
let wanted: Wanted | null = null;
let tickets = 0;
let state: NavState = { view: START.view, canBack: false, canForward: false };
const listeners = new Set<() => void>();
const moveListeners = new Set<() => void>();

function here(): Entry {
  return entries[index] ?? entries[0] ?? entry(START);
}

function tell(): void {
  const { view } = here();
  lastEntry.set(view, here());
  const next = { view, canBack: index > 0, canForward: index < entries.length - 1 };
  if (next.view !== state.view || next.canBack !== state.canBack || next.canForward !== state.canForward) state = next;
  for (const listener of listeners) listener();
}

const same = (a: Place | undefined, b: Place): boolean => a !== undefined && a.view === b.view && a.at === b.at;

/**
 * A new place is shown. It follows the place before it, or takes that one's entry (`inPlace`) when the same press led through it,
 * when it was over, or when it could not be shown.
 */
function arrive(place: Place, inPlace: boolean): void {
  if (same(here(), place)) return;
  if (steppedIn === gesture) {
    steppedIn = -1;
    // The step keeps the entry's places: the note stepped to is another name, so it opens at its top, and the course's list keeps its own.
    entries = [...entries.slice(0, index), entry(place, here().scroll)];
    if (same(entries[index - 1], place)) {
      entries.pop();
      index -= 1;
    }
    reachedIn = gesture;
    wanted = null;
    over = false;
    return;
  }
  if (inPlace || over || gesture === reachedIn) {
    // The entry keeps its places: what a page showed on the way (Learn's lists while the lesson opens) keeps the lesson's.
    const places = here().scroll;
    entries[index] = entry(place, places);
    // The entry may now say the same as the one before or after it: one of the two goes, so no step leads to where the user is.
    if (same(entries[index - 1], place)) {
      entries.splice(index, 1);
      index -= 1;
      // The entry that stays takes the places of the visit the user is in, on top of its own: Practice, come back to by Back,
      // shows its lists on the way to the problem, and the problem's place is the visit's.
      for (const [name, pos] of places) here().scroll.set(name, pos);
    }
    if (same(entries[index + 1], place)) entries.splice(index + 1, 1);
  } else {
    entries = [...entries.slice(0, index + 1), entry(place)];
    index += 1;
    reachedIn = gesture;
    // The user went somewhere new by themself: nothing is asked of the page any more.
    wanted = null;
  }
  over = false;
}

/** Asks the page of `place` to show it. */
function ask(place: Place): void {
  tickets += 1;
  wanted = { view: place.view, at: place.at, ticket: tickets };
}

/** The user pressed a button or a key. The app's window calls this before the press is acted on. */
export function noteGesture(): void {
  gesture += 1;
}

/**
 * Opens a page of the side bar. A press on its entry (`return`) brings the page back to its last screen, which the page is asked to
 * show, with its boxes scrolled as they were then. A button that chose what the page shows (`target`) asks nothing of it: the page
 * shows that thing, at its top. So a button that chose something in the page already shown needs nothing more. A press on the entry of
 * the page already shown leads to that page's own first screen, since that is the one place the entry can still lead to.
 */
export function openView(view: View, how: Opening): void {
  const now = here();
  if (view === now.view && (now.at === "" || how === "target")) return;
  if (view !== now.view && askToLeave(() => showView(view, how))) return;
  showView(view, how);
}

/** The page shown has a check to run before the user leaves it (Settings, with changes not applied): `go` leaves, once it may. */
let leaveCheck: ((go: () => void) => boolean) | null = null;

/**
 * Sets the check the page shown runs before the user leaves it for another page, by the side bar, Back or Forward. It returns true
 * when it took the move over, to run `go` itself once the user has answered, or never. Returns the way to take the check away.
 */
export function setLeaveCheck(check: (go: () => void) => boolean): () => void {
  leaveCheck = check;
  return () => {
    if (leaveCheck === check) leaveCheck = null;
  };
}

/** True when the page's check took the move over. */
function askToLeave(go: () => void): boolean {
  return leaveCheck !== null && leaveCheck(go);
}

function showView(view: View, how: Opening): void {
  const now = here();
  const first = view === now.view;
  const last = view === "review" ? "" : lastAt.get(view);
  const place = { view, at: first ? "" : (last ?? "") };
  arrive(place, false);
  wanted = null;
  if (first) ask(place);
  else if (how === "return" && last !== undefined) {
    // A copy, so scrolling on this visit leaves the older visit's places as they were.
    here().scroll = new Map(lastEntry.get(view)?.scroll);
    returnedIn = gesture;
    ask(place);
  }
  tell();
}

/** Review's side bar entry always leads to the day's choices. History can also name a saved sitting. */
export function useReviewPlace(): string {
  const read = () => here().view === "review" ? here().at : "";
  return useSyncExternalStore(subscribe, read, read);
}

export function showReview(sessionId?: number): void {
  arrive({ view: "review", at: sessionId === undefined ? "" : String(sessionId) }, false);
  wanted = null;
  tell();
}

/** Retire earlier visits too, so Back cannot reopen a finished quiz. */
export function finishReviewPlace(id: number): void {
  const at = String(id);
  const current = here();
  entries = entries.filter((e) => e === current || e.view !== "review" || e.at !== at);
  index = entries.findIndex((e) => e === current);
  arrive({ view: "review", at: `end/${id}` }, true);
  placeIsOver();
  tell();
}

/** A page says where it is. `inPlace` is for a place that could not be shown: what the page shows instead takes its entry. */
export function reportAt(view: View, at: string, inPlace = false): void {
  lastAt.set(view, at);
  // Only the page that is shown says where the user is.
  if (view !== here().view) return;
  arrive({ view, at }, inPlace);
  tell();
}

/**
 * Says whether the place shown is over: there is nothing to come back to (a finished lesson's last card, a problem's result).
 * The place the user goes to next takes its entry in the list.
 */
export function placeIsOver(is = true): void {
  over = is;
}

/**
 * Says that the place the user goes to during this press is a step along a run of places: a note page's link to the course's
 * previous or next note. That place takes the current entry instead of adding one, and the entries ahead of it go.
 */
export function stepInPlace(): void {
  steppedIn = gesture;
}

function move(by: -1 | 1): void {
  const to = entries[index + by];
  if (to === undefined) return;
  if (here().view === "review" && here().at.startsWith("end/")) {
    entries.splice(index, 1);
    index = entries.indexOf(to);
  } else index += by;
  over = false;
  // What the page says while it finds its way to the place belongs to this move.
  reachedIn = gesture;
  returnedIn = gesture;
  ask(to);
  for (const listener of moveListeners) listener();
  tell();
}

export function goBack(): void {
  step(-1);
}

export function goForward(): void {
  step(1);
}

/** A move back or forward that leaves the page shown asks the page's check first. */
function step(by: -1 | 1): void {
  const to = entries[index + by];
  if (to !== undefined && to.view !== here().view && askToLeave(() => move(by))) return;
  move(by);
}

/** Runs `then` each time the user moves back or forward, before the page changes. Returns the way to stop. */
export function onHistoryMove(then: () => void): () => void {
  moveListeners.add(then);
  return () => moveListeners.delete(then);
}

/**
 * Leaves a place whose work is done for the one before it, as Back does, and takes it out of the list, so neither Back nor Forward leads
 * to it again. `rest` is where its page is found the next time it is opened from the side bar. Gives the place gone to; null, with
 * nothing moved, when there is none before it.
 */
export function leavePlace(rest: string): Place | null {
  const now = here();
  const to = entries[index - 1];
  lastAt.set(now.view, rest);
  if (to === undefined) return null;
  entries.splice(index, 1);
  index -= 1;
  // The places before and after it may say the same: one of the two goes, so no step leads to where the user is.
  if (same(entries[index + 1], to)) entries.splice(index + 1, 1);
  over = false;
  reachedIn = gesture;
  returnedIn = gesture;
  ask(to);
  for (const listener of moveListeners) listener();
  tell();
  return { view: to.view, at: to.at };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function navState(): NavState {
  return state;
}

/** The places kept and which one is shown, for a test. */
export function navPlaces(): { entries: readonly Place[]; index: number } {
  return { entries: entries.map(({ view, at }) => ({ view, at })), index };
}

/**
 * Whether what a page shows now comes back from where the user was: they moved back or forward, or pressed the side bar entry of a
 * page they had left, and have pressed nothing since. A box scrolls to its place in the entry only then; what the user opens by
 * themself starts at its top.
 */
export function isReturn(): boolean {
  return returnedIn === gesture;
}

/** Where the box that showed `name` was scrolled to in the entry shown, if it was. */
export function scrollOf(name: string): ScrollPos | undefined {
  return here().scroll.get(name);
}

/** Keeps where the box that shows `name` is scrolled to, in the entry shown. */
export function keepScroll(name: string, pos: ScrollPos): void {
  here().scroll.set(name, pos);
}

/** The place a move through the list last asked for, or null when the last change of place was not such a move. */
export function wantedPlace(): Wanted | null {
  return wanted;
}

/** Forgets every place, as when the app opens. */
export function resetNav(): void {
  entries = [entry(START)];
  index = 0;
  gesture = 0;
  reachedIn = -1;
  returnedIn = -1;
  over = false;
  steppedIn = -1;
  lastAt.clear();
  lastEntry.clear();
  wanted = null;
  tickets = 0;
  state = { view: START.view, canBack: false, canForward: false };
  for (const listener of listeners) listener();
}

export function useNav(): NavState {
  return useSyncExternalStore(subscribe, navState, navState);
}

/** The place shown now as one name, which changes whenever the user goes to another page or to another thing on one. */
export function usePlaceName(): string {
  const name = (): string => `${here().view}/${here().at}`;
  return useSyncExternalStore(subscribe, name, name);
}

/** What a page answers when it is asked to show a place: false when it could not, at once or after a wait. */
export type Shown = void | boolean | Promise<void | boolean>;

/**
 * A page's part in the list of places. `at` is where the page is now, in the page's own words ("" for its first screen); `go`
 * shows the place a move through the list asks for. A page that cannot show that place any more answers false and shows what it
 * can, and that is then the place kept.
 */
export function usePlace(view: View, at: string, go: (at: string) => Shown): void {
  const asked = useSyncExternalStore(subscribe, wantedPlace, wantedPlace);
  const latest = useRef({ at, go });
  latest.current = { at, go };
  const answered = useRef(0);
  useEffect(() => {
    if (asked === null || asked.view !== view || asked.ticket === answered.current) return;
    answered.current = asked.ticket;
    if (asked.at === latest.current.at) return;
    void Promise.resolve(latest.current.go(asked.at)).then((shown) => {
      // Only the last place asked for is answered: an earlier one the user has moved on from is not.
      if (shown === false && asked.ticket === answered.current) reportAt(view, latest.current.at, true);
    });
  }, [asked, view]);
  useEffect(() => {
    reportAt(view, at);
  }, [view, at]);
}
