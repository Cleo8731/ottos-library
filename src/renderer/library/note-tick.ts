// The "Studied before" mark on a note's page, saved at once (the user, 2026-12-15; under the title and at the note's end from
// 2026-12-16). The page shows the value the user asked for until it is saved and the course's view has caught up with it, so the mark
// never flickers back. Every press is saved, in the order pressed, even when the user ticks, steps to the next note and ticks again
// before the first is saved: the saves wait in one line, kept by the app rather than the page (lasting.ts), so leaving the page loses
// none of them.
//
// A save that fails is kept for its course and concept until the user saves that tick again, and it is shown on its note's page,
// under the place that was pressed: the Yes or No under the title, or the tick box at the end of the note (Astra's design,
// docs/reviews/note-nav-consult/session-5). One for another note is shown too, under the title, naming it. A later press on the same
// tick stands over an earlier failure, so Try again never brings back a value the user has since changed.
import { useEffect } from "react";
import { setLasting, useLasting } from "../lasting.ts";

const ASKED = "note-tick/asked";
const FAILED = "note-tick/failed";

/** A tick the user asked for: its value, how many of its saves are still waiting, and when the last of them was saved. */
interface Ask {
  studied: boolean;
  waiting: number;
  /** The tick clock's reading when the last save finished; null while a save waits. */
  savedAt: number | null;
}

/** The ticks asked for and not yet seen in the course's view, by `${course}/${key}`. */
type Asked = Readonly<Record<string, Ask>>;

/** Where on a note's page a tick was pressed: the Yes or No under the title, or the tick box at the end of the note. */
export type TickPlace = "head" | "end";

/** A tick that could not be saved: what it was, the note and course it was for, in words, where it was pressed, and why it failed. */
export interface FailedTick {
  course: string;
  key: string;
  studied: boolean;
  about: string;
  from: TickPlace;
  problem: string;
}

/** The ticks that could not be saved, by `${course}/${key}`, oldest first. */
type Failures = Readonly<Record<string, FailedTick>>;

let line: Promise<void> = Promise.resolve();
// Counts finished saves, so a refresh of the courses can tell which saves its answer holds (settleTicks).
let clock = 0;

const nameOf = (course: string, key: string): string => `${course}/${key}`;

function without<T>(map: Readonly<Record<string, T>>, name: string): Readonly<Record<string, T>> {
  const { [name]: _, ...rest } = map;
  return rest;
}

/** Saves a concept's tick, failing with the reason in the user's words when it was not kept. */
export async function saveConceptStudied(course: string, key: string, studied: boolean): Promise<void> {
  const result = await window.otto.setConceptStudiedBefore(course, key, studied);
  if (!result.ok) throw new Error(result.reason);
}

/**
 * Saves a concept's tick for a course, after any tick still being saved. `about` names the note and course, for a failure, and `from`
 * says where it was pressed, so a failure is said there.
 */
export function saveTick(course: string, key: string, studied: boolean, about: string, from: TickPlace = "head"): void {
  const name = nameOf(course, key);
  setLasting<Asked>(ASKED, (now) => ({ ...now, [name]: { studied, waiting: (now[name]?.waiting ?? 0) + 1, savedAt: null } }), {});
  setLasting<Failures>(FAILED, (now) => without(now, name), {});
  line = line.then(async () => {
    let problem: string | null = null;
    try {
      await saveConceptStudied(course, key, studied);
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
    clock += 1;
    const savedAt = clock;
    let last = false;
    setLasting<Asked>(
      ASKED,
      (now) => {
        const ask = now[name];
        if (ask === undefined) return now;
        const waiting = ask.waiting - 1;
        last = waiting === 0;
        // A failed save that is the last one asked for puts the box back to what is saved; a press after it stands over it.
        if (problem !== null && last) return without(now, name);
        return { ...now, [name]: { ...ask, waiting, savedAt: last ? savedAt : null } };
      },
      {},
    );
    if (problem !== null && last) setLasting<Failures>(FAILED, (now) => ({ ...without(now, name), [name]: { course, key, studied, about, from, problem } }), {});
  });
}

/** Saves again a tick that could not be saved. */
export function retryTick(failed: FailedTick): void {
  saveTick(failed.course, failed.key, failed.studied, failed.about, failed.from);
}

/** The tick clock's reading, taken when a refresh of the courses is asked for. */
export function tickClock(): number {
  return clock;
}

/**
 * Forgets the asked ticks whose saves all finished before a refresh of the courses was asked for (`since`, from tickClock): that refresh
 * holds them, so from now on the course's view says what the tick is, a change made elsewhere afterwards included.
 */
export function settleTicks(since: number): void {
  const held = (ask: Ask): boolean => ask.waiting === 0 && ask.savedAt !== null && ask.savedAt <= since;
  setLasting<Asked>(ASKED, (now) => (Object.values(now).some(held) ? Object.fromEntries(Object.entries(now).filter(([, ask]) => !held(ask))) : now), {});
}

/** What a note's page says about a tick that was not saved: the words, and the tick Try again saves. */
export interface TickFailure {
  words: string;
  failed: FailedTick;
}

/**
 * The failure to show at a place (`at`) on a note's page: the tick's own (`course` and `key`) where it was pressed; else, under the
 * title, the latest of another note's, naming it.
 */
export function useTickFailure(course: string, key: string, at: TickPlace): TickFailure | null {
  const [failures] = useLasting<Failures>(FAILED, {});
  const own = failures[nameOf(course, key)];
  if (own !== undefined) return own.from === at ? { words: `Not saved: ${own.problem}`, failed: own } : null;
  if (at === "end") return null;
  const other = Object.values(failures).at(-1);
  return other === undefined ? null : { words: `Studied before for ${other.about} was not saved: ${other.problem}`, failed: other };
}

/** The tick to show for a concept in a course: the one the user asked for until it is saved and the course's view (`saved`) shows it, else the saved one. */
export function useTick(course: string, key: string, saved: boolean): boolean {
  const [asked, setAsked] = useLasting<Asked>(ASKED, {});
  const name = nameOf(course, key);
  const ask = asked[name];
  const caughtUp = ask !== undefined && ask.waiting === 0 && ask.studied === saved;
  useEffect(() => {
    if (caughtUp) setAsked((now) => without(now, name));
  }, [caughtUp, name, setAsked]);
  return ask?.studied ?? saved;
}
