// The rules that move a Practice entry (PD-11, PD-21): one plain function for each event the item screen and the Practice page raise.
// Each reads the study record, moves the entry, and writes what happened, in one transaction. None calls a model: the next item is
// written by the item writer (writer-queue.ts), which the caller asks after the event.
//
// Climbing (PD-11): a clean pass moves the entry up a rung, with no cap a day; a pass after hints asks the user to choose; Too easy
// passes a rung on the user's word; a miss and Give up keep the rung; a pass after Study moves nothing; passing the top rung makes
// the entry mastered.
// Upkeep (PD-21): a mastered entry has its own FSRS state, built from the climb. Only the first upkeep result of a study day counts
// (a clean pass is Good, a pass after hints Hard, not yet or Give up Again, Study and a result with no check nothing). "I know this"
// is a Good review that day on the user's word, with Undo.
//
// Weak findings (PD-39): the judge's reading of a capstone's work may name skills used badly; each named skill on the lists gets a finding
// (weak.ts), its waiting item is written again, and a mastered one may be sent back down the ladder with "Back to rung N" (PD-21): the
// user's word, with two clean passes on each rung from there up (PD-11, `practice_entries.two_pass`).
//
// A miss while climbing (and Give up) sets `two_pass` (PD-11): every rung from where the entry stands up to the rung it missed needs two clean
// passes, each a different problem. The probing conversation's assessment may then step the entry down, name an earlier skill weak, or (for a
// mastered entry) offer Back to rung N (`applyLadderStep`, PD-30).
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import { dayNumber } from "../review/days.ts";
import { afterRating, recallOn, startMemory, type ConceptMemory, type Rating } from "../review/memory.ts";
import type { WeakNaming } from "../../shared/practice-item.ts";
import { attemptById, attemptsOf, insertAttempt, insertWord, itemById, markWordUndone, setAttemptAfter, setAttemptChoice, setAttemptWeak, setItemSpare, setItemState, unstart, waitingItem, withdrawWaiting, wordById, type CountedAs } from "./items.ts";
import { allEntries, entryById, patchEntry, reached, rungsOf, skillOpening, workByKey, type EntryRow, type TwoPass } from "./store.ts";
import { currentPracticeFit } from "./theta.ts";
import { memoryFromClimb } from "./upkeep.ts";
import { topRung } from "./ladder.ts";
import { insertWeak, namedSkill, settleAllWeak, settleWeak, unsettleKnowThis, weakById, type NamedWeak } from "./weak.ts";

/**
 * Work judged by key points passes at 80% of its points or more (the user, 2026-12-01). Work checked by an
 * answer key, by tests or by an outside verdict is all or nothing and does not use this.
 */
export const PASS_MARK = 0.8;

/** Whether a score (the share of the key points the work covers, 0 to 1) passes. The small allowance keeps 4 of 5 from missing 80% by rounding. */
export const passesByKeyPoints = (score: number): boolean => score >= PASS_MARK - 1e-9;

/** A refusal in plain words: the window shows its message. */
export class PracticeRefused extends Error {}

const refuse = (reason: string): never => {
  throw new PracticeRefused(reason);
};

export interface RulesDeps {
  db: StudyDb;
  clock?: Clock;
}

/** Runs `change` in one transaction. */
export function atomically<T>(db: StudyDb, change: () => T): T {
  db.exec("BEGIN");
  try {
    const result = change();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** Reconcile active targets before choosing work. Keep the highest passed
 * rung when a course rests, and keep FSRS while climbing an extension.
 * Started problems finish under the rules they opened with. */
export function syncTargets(deps: RulesDeps): void {
  const { db } = deps;
  const changes = db.prepare(`SELECT e.id, h.top FROM practice_entries e JOIN practice_tops h ON h.entry_id = e.id
    WHERE (e.phase = 'mastered' AND e.rung < h.top) OR (e.phase = 'climbing' AND e.rung > h.top)
      OR EXISTS (SELECT 1 FROM practice_items i WHERE i.entry_id = e.id AND i.spare = 0
        AND i.state IN ('written', 'served') AND (i.rung > h.top OR (e.phase = 'mastered' AND i.rung <> h.top)))`).all();
  for (const row of changes) {
    const entry = entryById(db, Number(row.id))!;
    const top = Number(row.top);
    if (waitingItem(db, entry.id)?.state === "started") continue;
    withdrawWaiting(db, entry.id, "the active target changed", false);
    if (entry.phase === "mastered" && entry.rung < top) {
      db.prepare(`UPDATE practice_entries SET phase = 'climbing', rung = rung + 1,
        climb_after = (SELECT COALESCE(MAX(id), -1) FROM practice_attempts WHERE entry_id = ?) WHERE id = ?`).run(entry.id, entry.id);
    } else if (entry.phase === "climbing" && entry.rung > top) {
      const day = studyDayOf((deps.clock ?? systemClock)());
      const memory = memoryFromClimb(cleanDays(db, entry), day, entry.memory);
      patchEntry(db, entry.id, { phase: "mastered", rung: entry.rung - 1, memory, masteredDay: day });
    }
  }
}

// ---- Joining the New list (PD-8, PD-9) ------------------------------------------------------------------

/**
 * Entries join New: a skill once it opens (its concept is started and was taught at Apply, `skillOpening`), on the day it opened, a
 * capstone once every skill it needs has passed this course's target. An entry that has joined stays: a capstone stays open when one of its skills is later
 * sent back down (PD-9). Returns the entries that joined now, so the item writer can write their first items.
 */
export function syncNew(deps: RulesDeps): number[] {
  return syncedEntries(deps).joined;
}

/** The lists also need the active entries, including the day of any skill that just joined. */
export function syncedEntries(deps: RulesDeps) {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const today = studyDayOf(clock());
  syncTargets(deps);
  const entries = allEntries(db);
  const waiting = entries.filter((e) => e.phase === "new" && e.joinedNewDay === null);
  if (waiting.length === 0) return { entries, joined: [] };
  const opening = skillOpening(db);
  const byKey = workByKey(entries);
  // A note can be shared before it has any Practice at all. Its first skill still joins on the Apply lesson's day.
  const firstSkill = new Map<string, number>();
  for (const e of entries) {
    if (e.noteId !== null) firstSkill.set(e.noteId, Math.min(firstSkill.get(e.noteId) ?? e.id, e.id));
  }
  const joined: number[] = [];
  for (const e of waiting) {
    let day: string | null = null;
    if (e.kind === "skill" && e.noteId !== null) {
      for (const course of e.courses) {
        if (course.subject === null) continue;
        const opened = opening(course.subject, e.noteId);
        if (opened === null) continue;
        // A second course can add a skill long after the note was taught. It first became available with that course.
        const created = course.id === firstSkill.get(e.noteId) ? opened : studyDayOf(new Date(course.createdAt));
        const available = opened > created ? opened : created;
        if (day === null || available < day) day = available;
      }
    } else if (e.needs.length > 0 && e.needs.every((k) => {
      const skill = byKey(e.subject, k);
      return skill && reached(skill);
    })) day = today;
    if (day === null) continue;
    patchEntry(db, e.id, { joinedNewDay: day });
    e.joinedNewDay = day;
    for (const course of e.courses) course.joinedNewDay = day;
    joined.push(e.id);
  }
  return { entries, joined };
}

/** True when the entry is on one of the three lists: it has joined New, or it has been tried. */
export const isListed = (e: Pick<EntryRow, "phase" | "joinedNewDay">): boolean => (e.phase !== "new" || e.joinedNewDay !== null);

// ---- A result ---------------------------------------------------------------------------------------------

/** What the item screen reports when the user finishes an item. */
export interface ResultInput {
  itemId: number;
  /**
   * pass: the work passed (an answer key, tests or an outside verdict all right, or `passesByKeyPoints`); miss: it did not; gave_up: the
   * user pressed Give up; nothing: a result that counts for nothing (an outside site with no check and no work to read).
   */
  outcome: "pass" | "miss" | "gave_up" | "nothing";
  /** The user asked for a hint, or for "No idea where to start" (PD-24). */
  hints?: boolean;
  /** The user opened Study (PD-24). */
  studied?: boolean;
  score?: number | null;
  verdict?: string | null;
  minutes?: number | null;
  /** What the item screen kept, copied onto the attempt (PD-35): the work, each hint, what the user reported, and the judge's answer. */
  work?: unknown;
  hintRecords?: unknown;
  outcomeReported?: string | null;
  judge?: unknown;
  /** The skills the judge named as used badly in a capstone's work (PD-39), already checked against the subject's entries. */
  weak?: readonly WeakNaming[];
  /** The test results of a code box item, kept with the attempt (PD-35). */
  tests?: unknown;
}

export interface ResultEffect {
  attemptId: number;
  countedAs: CountedAs;
  phaseBefore: EntryRow["phase"];
  phaseAfter: EntryRow["phase"];
  rungBefore: number;
  rungAfter: number;
  /** This result made the entry mastered. */
  mastered: boolean;
  /** A pass after hints on a climbing entry: the result screen asks "another item on this rung, or move up" and `chooseAfterHints` answers. */
  needsChoice: boolean;
  /** An upkeep result that moved the entry's FSRS state (only the first counting result of a study day does). */
  movedFsrs: boolean;
  /** The entries on the lists that the judge named weak: the caller asks the item writer to write their waiting items again. */
  weakEntryIds: number[];
}

/** How a result counts, from what happened (PD-11, PD-21). */
export function countOf(input: Pick<ResultInput, "outcome" | "hints" | "studied">): CountedAs {
  if (input.outcome === "nothing") return "nothing";
  if (input.outcome === "miss" || input.outcome === "gave_up") return "miss";
  if (input.studied === true) return "study";
  return input.hints === true ? "assisted" : "pass";
}

const RATING: Partial<Record<CountedAs, Rating>> = { pass: "good", assisted: "hard", miss: "again" };

/**
 * The two-pass state after a miss on `missedRung` (PD-11): every rung from where the entry stands up to the rung it missed needs two clean
 * passes, counted from now. A climb that was already under the rule keeps its higher target.
 */
export function twoPassAfterMiss(entry: Pick<EntryRow, "twoPass" | "rung">, missedRung: number): TwoPass {
  const carried = entry.twoPass !== null && entry.rung <= entry.twoPass.upTo ? entry.twoPass.upTo : 0;
  return { upTo: Math.max(carried, missedRung), passes: {} };
}

/** Moves an entry up one rung, or makes it mastered when it was on its top rung. Returns whether it is mastered now. */
function advance(deps: RulesDeps, entry: EntryRow, day: string): boolean {
  const { db } = deps;
  const top = topRung(rungsOf(db, entry.id));
  if (top === 0 || entry.rung >= top) {
    master(deps, entry, Math.max(top, entry.rung), day);
    return true;
  }
  // The rungs that needed two clean passes are behind the entry once it is past the last of them.
  const done = entry.twoPass !== null && entry.rung + 1 > entry.twoPass.upTo;
  patchEntry(db, entry.id, { rung: entry.rung + 1, phase: "climbing", ...(done ? { twoPass: null } : {}) });
  syncNew(deps);
  return false;
}

/**
 * A clean pass on a climbing entry: it moves up a rung, except on a rung that needs two clean passes (after Back to rung N, PD-11), where
 * the first one is counted and the entry stays, and the second moves it up. Returns whether the entry is mastered.
 */
function passRung(deps: RulesDeps, entry: EntryRow, day: string): boolean {
  const two = entry.twoPass;
  if (two !== null && entry.rung <= two.upTo) {
    const key = String(entry.rung);
    const passes = (two.passes[key] ?? 0) + 1;
    if (passes < 2) {
      patchEntry(deps.db, entry.id, { twoPass: { upTo: two.upTo, passes: { ...two.passes, [key]: passes } } });
      return false;
    }
  }
  return advance(deps, entry, day);
}

function cleanDays(db: StudyDb, entry: EntryRow): string[] {
  return attemptsOf(db, entry.id)
    .filter((a) => a.id > entry.climbAfter && a.phase === "climbing" && a.countedAs === "pass" && (entry.backAt === null || a.finishedAt > entry.backAt))
    .map((a) => a.studyDay);
}

/** Makes an entry mastered on `day`, with its FSRS state built from its climb (PD-21). Its capstones may now open, which `syncNew` finds. */
function master(deps: RulesDeps, entry: EntryRow, rung: number, day: string): void {
  const { db } = deps;
  // An entry sent back down the ladder goes on from the FSRS state it kept, with only the new climb's passes added.
  const clean = cleanDays(db, entry);
  patchEntry(db, entry.id, { phase: "mastered", rung, memory: memoryFromClimb(clean, day, entry.memory), masteredDay: day, twoPass: null });
  syncNew(deps);
}

/**
 * Records a finished item and moves its entry by the rules (PD-11 while the entry climbs, PD-21 once it is mastered). The item becomes
 * finished. The next item is written by the item writer when the user leaves the result screen.
 */
export function recordResult(deps: RulesDeps, input: ResultInput): ResultEffect {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  return atomically(db, () => {
    const item = itemById(db, input.itemId) ?? refuse("That problem is not there any more.");
    if (item.state === "finished" || item.state === "set_aside" || item.state === "withdrawn") refuse("That problem is finished already.");
    const entry = entryById(db, item.entryId) ?? refuse("That entry is not there any more.");
    if (!isListed(entry)) refuse("That entry has not joined the lists yet.");
    // An item kept as a spare when the user moved up (I already know this) counts only when its rung is the entry's again, so a judgement
    // that comes back after the move never moves the entry a second time.
    if (item.spare && item.rung !== entry.rung) refuse("You moved on from this problem while it was being checked, so its result does not count.");
    const day = studyDayOf(clock());
    const countedAs = countOf(input);
    const upkeep = entry.phase === "mastered";
    let memoryBefore: ConceptMemory | null = null;
    let recallBefore: number | null = null;
    let rating: Rating | null = null;
    let nextMemory: ConceptMemory | null = null;
    if (upkeep) {
      const memory = entry.memory ?? startMemory(dayNumber(entry.masteredDay ?? day));
      recallBefore = recallOn(memory, dayNumber(day), currentPracticeFit(db, day, clock).theta);
      rating = RATING[countedAs] ?? null;
      // Only the entry's first counting upkeep result of a study day moves it (M26.1's rule): a later one finds the state already moved today.
      if (rating !== null && dayNumber(day) > memory.moved) {
        memoryBefore = memory;
        nextMemory = afterRating(memory, dayNumber(day), rating);
      }
    }
    const attemptId = insertAttempt(
      db,
      {
        itemId: item.id,
        entryId: entry.id,
        studyDay: day,
        phase: upkeep ? "mastered" : "climbing",
        rung: entry.rung,
        recallBefore,
        score: input.score ?? null,
        verdict: input.verdict ?? null,
        countedAs,
        movedFsrs: nextMemory !== null,
        rating: nextMemory === null ? null : rating,
        memoryBefore,
        rungAfter: entry.rung,
        phaseAfter: entry.phase,
        studied: input.studied === true,
        gaveUp: input.outcome === "gave_up",
        minutes: input.minutes ?? null,
        ...(input.work === undefined ? {} : { work: input.work }),
        ...(input.hintRecords === undefined ? {} : { hints: input.hintRecords }),
        ...(input.outcomeReported === undefined ? {} : { outcomeReported: input.outcomeReported }),
        ...(input.judge === undefined ? {} : { judge: input.judge }),
        ...(input.tests === undefined ? {} : { tests: input.tests }),
      },
      clock,
    );
    setItemState(db, item.id, "finished", null, clock);
    const weakEntryIds = nameWeak(deps, entry.subject ?? "", attemptId, input.weak ?? []);

    let mastered = false;
    if (upkeep) {
      if (nextMemory !== null) patchEntry(db, entry.id, { memory: nextMemory });
    } else {
      // A result that counts (a pass, a pass after hints, a miss) is the entry's first: it is in progress from now. A pass after Study moves nothing.
      if (entry.phase === "new" && (countedAs === "pass" || countedAs === "assisted" || countedAs === "miss")) patchEntry(db, entry.id, { phase: "climbing" });
      // A miss (Give up too) means this rung needs two clean passes before the entry moves up (PD-11).
      if (countedAs === "miss") patchEntry(db, entry.id, { twoPass: twoPassAfterMiss(entry, entry.rung) });
      if (countedAs === "pass") mastered = passRung(deps, { ...entry, phase: "climbing" }, day);
    }
    const after = entryById(db, entry.id) as EntryRow;
    setAttemptAfter(db, attemptId, after.rung, after.phase);
    return {
      attemptId,
      countedAs,
      phaseBefore: entry.phase,
      phaseAfter: after.phase,
      rungBefore: entry.rung,
      rungAfter: after.rung,
      mastered,
      needsChoice: !upkeep && countedAs === "assisted",
      movedFsrs: nextMemory !== null,
      weakEntryIds,
    };
  });
}

// ---- Weak findings (PD-39) ----------------------------------------------------------------------------------

/**
 * Keeps the skills the judge named on a capstone's attempt. A skill on the lists gets a finding (it counts in Recent trouble, and a mastered
 * one is due for upkeep on the next study day) and its waiting item, if the user has not started it, is withdrawn so the writer writes it
 * again aimed at what was found (PD-17). A skill not on the lists (its concept is not started) is named on the result screen only. Its rung and
 * FSRS state never move. Runs inside the result's transaction; returns the entries whose item must be written again.
 */
function nameWeak(deps: RulesDeps, subject: string, attemptId: number, naming: readonly WeakNaming[]): number[] {
  if (naming.length === 0) return [];
  const { db } = deps;
  // A skill the judge named on this attempt already (a capstone's result, then its conversation) is not named twice.
  const before = attemptById(db, attemptId)?.weak;
  const named: NamedWeak[] = Array.isArray(before) ? [...(before as NamedWeak[])] : [];
  const rewrite: number[] = [];
  for (const w of naming) {
    const skill = namedSkill(db, subject, w.key);
    if (skill === null || skill.kind !== "skill" || named.some((n) => n.key === w.key || n.entryId === skill.id)) continue;
    const rung = Math.min(Math.max(1, Math.round(w.rung)), Math.max(1, topRung(rungsOf(db, skill.id))));
    const listed = isListed(skill);
    const findingId = listed ? insertWeak(db, { entryId: skill.id, attemptId, rung, why: w.why }, deps.clock) : null;
    if (listed) {
      withdrawWaiting(db, skill.id, "a capstone found this skill weak", false);
      rewrite.push(skill.id);
    }
    named.push({ key: w.key, title: skill.title, rung, why: w.why, entryId: listed ? skill.id : null, findingId });
  }
  if (named.length > 0) setAttemptWeak(db, attemptId, named);
  return rewrite;
}

export interface BackEffect {
  entryId: number;
  rung: number;
}

/**
 * "Back to rung N" (PD-21, PD-39): the user sends a mastered skill a capstone found weak back down the ladder. The skill returns to In
 * progress on that rung with its FSRS state kept, and every rung from there up needs two clean passes (PD-11). The item waiting for its
 * top rung is written again for the new rung. It is the user's word, not a result.
 */
export function backToRung(deps: RulesDeps, findingId: number): BackEffect {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  return atomically(db, () => {
    const finding = weakById(db, findingId) ?? refuse("That finding is not there any more.");
    if (finding.settledAt !== null) refuse("That finding has been answered already.");
    const effect = sendBack(deps, finding.entryId, finding.rung);
    settleWeak(db, findingId, "back_to_rung", clock);
    return effect;
  });
}

/**
 * Sends a mastered entry back down to `rung` (kept inside its ladder): it returns to In progress there with its FSRS state kept, every rung
 * from there up needs two clean passes, and its waiting item (written for the wrong rung) is withdrawn so it is written again. It is the
 * user's word, not a result. Runs inside the caller's transaction.
 */
function sendBack(deps: RulesDeps, entryId: number, rung: number): BackEffect {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const entry = entryById(db, entryId) ?? refuse("That skill is not there any more.");
  if (entry.phase !== "mastered") refuse("Only a mastered skill goes back down the ladder. This one is being climbed already.");
  const top = topRung(rungsOf(db, entry.id));
  if (top === 0) refuse("This skill's ladder is not planned yet.");
  const to = Math.min(Math.max(1, rung), top);
  patchEntry(db, entry.id, { phase: "climbing", rung: to, twoPass: { upTo: top, passes: {} }, backToRung: to, backAt: timestamp(clock()) });
  insertWord(db, { entryId: entry.id, kind: "back_to_rung", rung: to }, clock);
  // The user's word answers every finding the skill had (PD-39), whichever way it was sent back.
  settleAllWeak(db, entry.id, "back_to_rung", clock);
  withdrawWaiting(db, entry.id, "the skill was sent back down the ladder", true);
  return { entryId: entry.id, rung: to };
}

/** "Back to rung N" from a conversation's assessment (PD-21, PD-30): the same as from a weak finding, for the rung the assessment named. */
export function backToRungAt(deps: RulesDeps, entryId: number, rung: number): BackEffect {
  return atomically(deps.db, () => sendBack(deps, entryId, rung));
}

/** What an assessment's ladder step does to an entry (PD-11, PD-30). */
export interface StepInput {
  entryId: number;
  attemptId: number;
  /** The rung the missed item was on. */
  missedRung: number;
  decision: "stay" | "step_down" | "earlier_skill" | "slip" | "more_than_slip";
  /** step_down: the rung stepped down to. */
  rung: number | null;
  /** earlier_skill: the earlier skills the gap lies in. */
  skills: readonly WeakNaming[];
}

export interface StepEffect {
  /** The rung the entry stood on before, and stands on now. */
  rungBefore: number;
  rungAfter: number;
  /** The skills that got a finding: the caller asks the item writer to write their waiting items again. */
  weakEntryIds: number[];
  /** A mastered entry's assessment found more than a slip: the rung Back to rung offers. */
  backRung: number | null;
}

/**
 * Applies the ladder's next step the probing conversation's assessment picked (PD-11, PD-30), once. For an entry being climbed: stay changes
 * nothing (the miss already set the two-pass rule and a variant comes next); step down moves it to a lower rung, with every rung from there up
 * to the missed one needing two clean passes, and its waiting item written for the old rung is withdrawn; an earlier skill named weak gets a
 * finding like a capstone's (PD-39). For a mastered entry a slip changes nothing and more than a slip only offers Back to rung N: the user
 * takes it (`backToRungAt`). The entry's FSRS state never moves here.
 */
export function applyLadderStep(deps: RulesDeps, input: StepInput): StepEffect {
  const { db } = deps;
  return atomically(db, () => {
    const entry = entryById(db, input.entryId) ?? refuse("That entry is not there any more.");
    const top = topRung(rungsOf(db, entry.id));
    let backRung: number | null = null;
    let weakEntryIds: number[] = [];
    if (input.decision === "step_down" && entry.phase !== "mastered" && input.rung !== null && input.rung < entry.rung) {
      const to = Math.max(1, input.rung);
      // The two rungs' passes count from now; a climb already under the rule keeps its higher target (PD-11).
      patchEntry(db, entry.id, { phase: "climbing", rung: to, twoPass: twoPassAfterMiss({ twoPass: entry.twoPass, rung: to }, Math.max(input.missedRung, entry.twoPass?.upTo ?? 0)) });
      withdrawWaiting(db, entry.id, "the conversation stepped the skill down the ladder", true);
    } else if (input.decision === "more_than_slip" && entry.phase === "mastered" && top > 0 && input.rung !== null) {
      backRung = Math.min(Math.max(1, input.rung), top);
    }
    if (input.decision === "earlier_skill") weakEntryIds = nameWeak(deps, entry.subject ?? "", input.attemptId, input.skills);
    const after = entryById(db, entry.id) as EntryRow;
    return { rungBefore: entry.rung, rungAfter: after.rung, weakEntryIds, backRung };
  });
}

/**
 * After a pass with hints (PD-11): the user's choice of another item on the same rung, or moving up. "Up" on the top rung makes the entry
 * mastered. A result is answered once, and only while the entry is still on the rung it was tried on.
 */
export function chooseAfterHints(deps: RulesDeps, attemptId: number, choice: "same" | "up"): { rungAfter: number; phaseAfter: EntryRow["phase"]; mastered: boolean } {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  return atomically(db, () => {
    const attempt = attemptById(db, attemptId) ?? refuse("That result is not there any more.");
    if (attempt.countedAs !== "assisted" || attempt.phase !== "climbing") refuse("That result was not a pass with hints.");
    if (attempt.choice !== null) refuse("You chose already.");
    const entry = entryById(db, attempt.entryId) ?? refuse("That entry is not there any more.");
    if (entry.phase !== "climbing" || entry.rung !== attempt.rung) refuse("The entry has moved since that result, so there is nothing to choose.");
    setAttemptChoice(db, attemptId, choice);
    const mastered = choice === "up" ? advance(deps, entry, studyDayOf(clock())) : false;
    const after = entryById(db, entry.id) as EntryRow;
    setAttemptAfter(db, attemptId, after.rung, after.phase);
    return { rungAfter: after.rung, phaseAfter: after.phase, mastered };
  });
}

/** "This problem is broken" (PD-24): the item is set aside with its reason and nothing counts. The replacement is written by the item writer. */
export function setItemAside(deps: RulesDeps, itemId: number, reason: string): void {
  const { db } = deps;
  const item = itemById(db, itemId) ?? refuse("That problem is not there any more.");
  if (item.state === "finished" || item.state === "set_aside" || item.state === "withdrawn") refuse("That problem is finished already.");
  setItemState(db, itemId, "set_aside", reason.trim() === "" ? "marked broken" : reason.trim(), deps.clock ?? systemClock);
}

// ---- The user's word ------------------------------------------------------------------------------------------

export interface TooEasyEffect {
  wordId: number;
  rungPassed: number;
  rungAfter: number;
  mastered: boolean;
  /** The item that was waiting, kept as a spare for the rung just passed; null when no item was written yet. */
  spareItemId: number | null;
}

/**
 * Too easy, move me up (PD-11): the rung is passed on the user's word, without doing the problem, and the entry moves up one rung (or is
 * mastered from its top rung). The unused item is kept as a spare for that rung. It is the user's word, not a result: no attempt is made
 * and no FSRS state moves. The next rung's item is written by the item writer.
 */
export function tooEasy(deps: RulesDeps, entryId: number): TooEasyEffect {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  return atomically(db, () => {
    const entry = entryById(db, entryId) ?? refuse("That entry is not there any more.");
    if (!isListed(entry)) refuse("That entry has not joined the lists yet.");
    if (entry.phase === "mastered") refuse("This skill is mastered already. I know this is the button for upkeep.");
    if (rungsOf(db, entry.id).length === 0) refuse("This entry's ladder is not planned yet.");
    const day = studyDayOf(clock());
    const waiting = waitingItem(db, entry.id);
    if (waiting !== null) {
      setItemSpare(db, waiting.id, true);
      // A started item kept as a spare is no longer started; its work stays with it (practice_work).
      unstart(db, waiting.id);
    }
    const wordId = insertWord(db, { entryId: entry.id, kind: "too_easy", rung: entry.rung, itemId: waiting?.id ?? null }, clock);
    const mastered = advance(deps, { ...entry, phase: "climbing" }, day);
    const after = entryById(db, entry.id) as EntryRow;
    return { wordId, rungPassed: entry.rung, rungAfter: after.rung, mastered, spareItemId: waiting?.id ?? null };
  });
}

export interface KnowEffect {
  wordId: number;
  /** The entry's next upkeep day is not worked out here: the page reads it from the new state. */
  movedFsrs: boolean;
}

/**
 * I know this (PD-21): a Good review today on the user's word, so a skill they are sure of stops coming back soon. It is recorded with the
 * FSRS state before, so a notice can Undo it, and left out of the personal fit. The waiting item stays for the next upkeep.
 */
export function knowThis(deps: RulesDeps, entryId: number): KnowEffect {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  return atomically(db, () => {
    const entry = entryById(db, entryId) ?? refuse("That entry is not there any more.");
    if (entry.phase !== "mastered") refuse("I know this is for a skill that is mastered. A skill still being climbed has Too easy.");
    const memory = entry.memory ?? startMemory(dayNumber(entry.masteredDay ?? studyDayOf(clock())));
    const next = afterRating(memory, dayNumber(studyDayOf(clock())), "good");
    const wordId = insertWord(db, { entryId: entry.id, kind: "know_this", rung: null, fsrsBefore: memory }, clock);
    patchEntry(db, entry.id, { memory: next });
    // The user's word answers any weak finding a capstone made on this skill, so it stops being due for that (PD-39).
    settleAllWeak(db, entry.id, "know_this", clock);
    return { wordId, movedFsrs: next !== memory };
  });
}

/** Undo for I know this: puts the FSRS state back, as long as no later result has moved it on from the state the word made. */
export function undoKnowThis(deps: RulesDeps, wordId: number): void {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  atomically(db, () => {
    const word = wordById(db, wordId) ?? refuse("That is not there any more.");
    if (word.kind !== "know_this" || word.undoneAt !== null) refuse("There is nothing to undo.");
    const entry = entryById(db, word.entryId) ?? refuse("That entry is not there any more.");
    const made = word.fsrsBefore === null ? null : afterRating(word.fsrsBefore, dayNumber(word.studyDay), "good");
    if (JSON.stringify(entry.memory) !== JSON.stringify(made)) refuse("This skill was practised after that, so it cannot be undone.");
    if (word.fsrsBefore !== null) patchEntry(db, word.entryId, { memory: word.fsrsBefore });
    unsettleKnowThis(db, word.entryId, word.at);
    markWordUndone(db, wordId, clock);
  });
}
