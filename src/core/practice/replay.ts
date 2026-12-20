// Working an entry out again from its record (PD-28): when a contest changes how an attempt counts, the entry's rung, phase, two-pass state and
// FSRS state are worked out again from its attempts, its words (Too easy, I know this, Back to rung N) and the ladder steps its conversations
// applied, in the order they happened, as Review's state is rebuilt when "The key is wrong" takes an answer out (RD-36).
//
// The steps follow the rules in rules.ts one for one (a pass climbs, a miss sets the two-pass rule, a pass after hints waits for the user's
// choice, a mastered entry's first counting result of a day moves its FSRS state), so working out an entry that nothing was contested on gives the
// state it already has: a test holds the two together. An entry whose record was made before the miss set the two-pass rule (slices 1 and 2) would
// be worked out by the newer rule.
import type { StudyDb } from "../db.ts";
import { dayNumber } from "../review/days.ts";
import { afterRating, startMemory, type ConceptMemory, type Rating } from "../review/memory.ts";
import { conversationsOfEntry } from "./conversation-records.ts";
import { attemptsOf, wordsOf, type AttemptRow, type CountedAs, type UpkeepMove, type WordRow } from "./items.ts";
import { topRung } from "./ladder.ts";
import { twoPassAfterMiss } from "./rules.ts";
import { effectiveStart, isStudied } from "./start.ts";
import { entryById, fullLadder, patchEntry, rungsOf, type EntryRow, type TwoPass } from "./store.ts";
import { memoryFromClimb } from "./upkeep.ts";

/** The parts of an entry that its attempts and the user's words decide. */
export interface EntryState {
  phase: EntryRow["phase"];
  rung: number;
  twoPass: TwoPass | null;
  memory: ConceptMemory | null;
  masteredDay: string | null;
  backToRung: number | null;
  backAt: string | null;
}

export interface Replayed extends EntryState {
  /** Where the entry stood after each attempt (and the choice made on it), by attempt id. */
  after: Map<number, { rung: number; phase: EntryRow["phase"] }>;
}

const RATING: Partial<Record<CountedAs, Rating>> = { pass: "good", assisted: "hard", miss: "again" };

type Event =
  | { at: string; order: 0; id: number; kind: "attempt"; attempt: AttemptRow }
  | { at: string; order: 1; id: number; kind: "step"; decision: string; rung: number | null; missedRung: number }
  | { at: string; order: 2; id: number; kind: "word"; word: WordRow };

/** The entry as it was before anything happened to it. */
export const freshState = (): EntryState => ({ phase: "new", rung: 1, twoPass: null, memory: null, masteredDay: null, backToRung: null, backAt: null });

/**
 * Where an entry's record starts: on its starting rung in New, or, for a skill studied before whose concept was started (with no lesson)
 * before its first result, on its starting rung in In progress when that is above rung 1 (placeEntry, start.ts).
 */
function startState(db: StudyDb, entry: EntryRow, top: number, attempts: readonly AttemptRow[]): EntryState {
  const fresh = freshState();
  if (top === 0) return fresh;
  const first = attempts.map((a) => a.finishedAt).sort()[0];
  const studied = isStudied(db, entry, first);
  const rung = effectiveStart(entry, top, studied);
  return studied && rung > 1 ? { ...fresh, phase: "climbing", rung } : { ...fresh, rung };
}

/** The state of an entry after its record, worked out from the start. `top` is the ladder's top rung. */
export function replayEntry(db: StudyDb, entryId: number, moves?: Map<number, UpkeepMove>): Replayed | null {
  const entry = entryById(db, entryId);
  if (entry === null) return null;
  const currentTop = topRung(rungsOf(db, entryId));
  const fullTop = topRung(fullLadder(db, entryId));
  const attempts = attemptsOf(db, entryId);
  const missedRungOf = new Map(attempts.map((a) => [a.id, a.rung]));
  const events: Event[] = [
    ...attempts.map((a): Event => ({ at: a.finishedAt, order: 0, id: a.id, kind: "attempt", attempt: a })),
    ...wordsOf(db, entryId).map((w): Event => ({ at: w.at, order: 2, id: w.id, kind: "word", word: w })),
    ...conversationsOfEntry(db, entryId)
      .filter((c) => c.appliedAt !== null && c.step !== null)
      .map((c): Event => ({ at: c.appliedAt as string, order: 1, id: c.id, kind: "step", decision: (c.step as NonNullable<typeof c.step>).decision, rung: (c.step as NonNullable<typeof c.step>).rung, missedRung: missedRungOf.get(c.attemptId) ?? 1 })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.order - b.order || a.id - b.id));

  // A pass on the old top stays a pass on the top after a replan. Conversely, shortening a ladder cannot
  // turn a past intermediate pass into mastery. The same applies to the user's Too easy and Back to rung N.
  const itemHeights = new Map(db.prepare("SELECT id, ladder_top FROM practice_items WHERE entry_id = ? AND ladder_top IS NOT NULL").all(entryId).map((r) => [Number(r.id), Number(r.ladder_top)]));
  const wordHeights = new Map(db.prepare("SELECT id, ladder_top FROM practice_word WHERE entry_id = ? AND ladder_top IS NOT NULL").all(entryId).map((r) => [Number(r.id), Number(r.ladder_top)]));
  const height = (e: Event): number | undefined => e.kind === "attempt" ? itemHeights.get(e.attempt.itemId) : e.kind === "word" ? wordHeights.get(e.id) : undefined;
  let top = events[0] ? height(events[0]) ?? currentTop : currentTop;
  let s = startState(db, entry, top, attempts);
  /** The days of the climb's clean passes since the entry was last sent back down, for the FSRS state at mastery. */
  const clean: { day: string; at: string }[] = [];
  const after = new Map<number, { rung: number; phase: EntryRow["phase"] }>();

  const master = (rung: number, day: string): void => {
    const days = clean.filter((c) => s.backAt === null || c.at > s.backAt).map((c) => c.day);
    s = { ...s, phase: "mastered", rung, memory: memoryFromClimb(days, day, s.memory), masteredDay: day, twoPass: null };
  };
  const advance = (day: string): void => {
    if (top === 0 || s.rung >= top) return master(Math.max(top, s.rung), day);
    const done = s.twoPass !== null && s.rung + 1 > s.twoPass.upTo;
    s = { ...s, rung: s.rung + 1, phase: "climbing", twoPass: done ? null : s.twoPass };
  };
  const passRung = (day: string): void => {
    const two = s.twoPass;
    if (two !== null && s.rung <= two.upTo) {
      const key = String(s.rung);
      const passes = (two.passes[key] ?? 0) + 1;
      if (passes < 2) {
        s = { ...s, twoPass: { upTo: two.upTo, passes: { ...two.passes, [key]: passes } } };
        return;
      }
    }
    advance(day);
  };

  // A course can stop asking for the upper rungs and resume later. Preserve
  // passes above the active top while replaying upkeep on a shorter ladder.
  const resize = (nextTop: number, day: string, extension: boolean): void => {
    if (nextTop > 0 && nextTop < top && nextTop < fullTop && s.phase === "climbing" && s.rung > nextTop) {
      master(s.rung - 1, day);
    }
    if (extension && s.phase === "mastered" && nextTop > top && s.rung < nextTop) {
      s = { ...s, phase: "climbing", rung: s.rung + 1 };
      clean.length = 0;
    }
    top = nextTop;
    if (top > 0 && s.rung > top && fullTop <= top) s.rung = top;
  };
  for (const e of events) {
    if (e.kind !== "step") resize(height(e) ?? top, e.kind === "attempt" ? e.attempt.studyDay : e.word.studyDay, true);
    if (e.kind === "attempt") {
      const a = e.attempt;
      const counted = a.countedAs;
      if (s.phase === "mastered") {
        // Upkeep: only the first counting result of a study day moves the FSRS state (M26.1).
        const rating = RATING[counted] ?? null;
        const memory = s.memory ?? startMemory(dayNumber(s.masteredDay ?? a.studyDay));
        if (rating !== null && dayNumber(a.studyDay) > memory.moved) {
          moves?.set(a.id, { before: memory, rating });
          s = { ...s, memory: afterRating(memory, dayNumber(a.studyDay), rating) };
        }
      } else {
        if (s.phase === "new" && (counted === "pass" || counted === "assisted" || counted === "miss")) s = { ...s, phase: "climbing" };
        if (counted === "miss") s = { ...s, twoPass: twoPassAfterMiss(s, s.rung) };
        if (counted === "pass") {
          clean.push({ day: a.studyDay, at: a.finishedAt });
          passRung(a.studyDay);
        }
        // A pass after hints waits for the user's choice; "up" moves the entry one rung, only while it is still on the rung it was tried on.
        if (counted === "assisted" && a.choice === "up" && s.phase === "climbing" && s.rung === a.rung) advance(a.studyDay);
      }
      after.set(a.id, { rung: s.rung, phase: s.phase });
    } else if (e.kind === "word") {
      const w = e.word;
      if (w.kind === "too_easy" && s.phase !== "mastered") advance(w.studyDay);
      else if (w.kind === "know_this" && w.undoneAt === null && s.phase === "mastered") s = { ...s, memory: afterRating(s.memory ?? startMemory(dayNumber(s.masteredDay ?? w.studyDay)), dayNumber(w.studyDay), "good") };
      else if (w.kind === "back_to_rung" && s.phase === "mastered" && top > 0) {
        const to = Math.min(Math.max(1, w.rung ?? 1), top);
        s = { ...s, phase: "climbing", rung: to, twoPass: { upTo: top, passes: {} }, backToRung: to, backAt: w.at };
      }
    } else if (e.decision === "step_down" && s.phase !== "mastered" && e.rung !== null && e.rung < s.rung) {
      const to = Math.max(1, e.rung);
      s = { ...s, phase: "climbing", rung: to, twoPass: twoPassAfterMiss({ twoPass: s.twoPass, rung: to }, Math.max(e.missedRung, s.twoPass?.upTo ?? 0)) };
    }
  }
  if (events.length && currentTop) resize(currentTop, entry.masteredDay ?? attempts.at(-1)?.studyDay ?? entry.joinedNewDay!, entry.climbAfter !== 0);
  return { ...s, after };
}

/** Store the corrected ladder and the upkeep observations the personal fit actually uses.
 * Losing the day's first result can let the next one count. Only later mornings need a new fit. */
export function applyReplay(db: StudyDb, entryId: number): Replayed["after"] {
  const moves = new Map<number, UpkeepMove>();
  const replayed = replayEntry(db, entryId, moves);
  if (!replayed) return new Map();
  const { after, ...state } = replayed;
  patchEntry(db, entryId, state);
  db.prepare(`UPDATE practice_attempts SET replayed_move = '{}' WHERE entry_id = ?
    AND (moved_fsrs = 1 OR replayed_move IS NOT NULL)`).run(entryId);
  const save = db.prepare("UPDATE practice_attempts SET replayed_move = ? WHERE id = ?");
  for (const [id, move] of moves) save.run(JSON.stringify(move), id);
  db.prepare(`DELETE FROM practice_theta WHERE study_day > (
    SELECT MIN(study_day) FROM practice_attempts WHERE entry_id = ? AND replayed_move IS NOT NULL)`).run(entryId);
  return after;
}
