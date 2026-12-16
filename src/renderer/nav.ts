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

const START: Place = { view: "home", at: "" };

let entries: Place[] = [START];
let index = 0;
/** How many presses and key strokes the user has made (noteGesture). */
let gesture = 0;
/** The press during which the place now shown was reached; -1 before the first. */
let reachedIn = -1;
/** Where each page was when it last said so: a press on its side bar entry opens it there. */
const lastAt = new Map<View, string>();
/** The place shown is over (placeIsOver): the next place takes its entry. */
let over = false;
/** The press during which the user stepped along a run of places (stepInPlace); -1 for none. */
let steppedIn = -1;
let wanted: Wanted | null = null;
let tickets = 0;
let state: NavState = { view: START.view, canBack: false, canForward: false };
const listeners = new Set<() => void>();
const moveListeners = new Set<() => void>();

function here(): Place {
  return entries[index] ?? START;
}

function tell(): void {
  const { view } = here();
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
    entries = [...entries.slice(0, index), place];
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
    entries[index] = place;
    // The entry may now say the same as the one before or after it: one of the two goes, so no step leads to where the user is.
    if (same(entries[index - 1], place)) {
      entries.splice(index, 1);
      index -= 1;
    }
    if (same(entries[index + 1], place)) entries.splice(index + 1, 1);
  } else {
    entries = [...entries.slice(0, index + 1), place];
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
  wanted = { ...place, ticket: tickets };
}

/** The user pressed a button or a key. The app's window calls this before the press is acted on. */
export function noteGesture(): void {
  gesture += 1;
}

/**
 * Opens a page of the side bar where it last was. A press on the entry of the page already shown leads to that page's own first
 * screen, since that is the one place the entry can still lead to.
 */
export function openView(view: View): void {
  const now = here();
  if (view === now.view && now.at === "") return;
  const first = view === now.view;
  const place = { view, at: first ? "" : (lastAt.get(view) ?? "") };
  arrive(place, false);
  wanted = null;
  if (first) ask(place);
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
  index += by;
  over = false;
  // What the page says while it finds its way to the place belongs to this move.
  reachedIn = gesture;
  ask(to);
  for (const listener of moveListeners) listener();
  tell();
}

export function goBack(): void {
  move(-1);
}

export function goForward(): void {
  move(1);
}

/** Runs `then` each time the user moves back or forward, before the page changes. Returns the way to stop. */
export function onHistoryMove(then: () => void): () => void {
  moveListeners.add(then);
  return () => moveListeners.delete(then);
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
  return { entries, index };
}

/** The place a move through the list last asked for, or null when the last change of place was not such a move. */
export function wantedPlace(): Wanted | null {
  return wanted;
}

/** Forgets every place, as when the app opens. */
export function resetNav(): void {
  entries = [START];
  index = 0;
  gesture = 0;
  reachedIn = -1;
  over = false;
  steppedIn = -1;
  lastAt.clear();
  wanted = null;
  tickets = 0;
  state = { view: START.view, canBack: false, canForward: false };
  for (const listener of listeners) listener();
}

export function useNav(): NavState {
  return useSyncExternalStore(subscribe, navState, navState);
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
