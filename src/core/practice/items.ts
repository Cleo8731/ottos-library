// What Practice keeps about items, results and the user's word (migration 23): each written item, each attempt, each time the user's
// word moved an entry, and the entries whose next item could not be written. Nothing here calls a model, and the rules that move an
// entry are in rules.ts.
import type { AuthorTag } from "../calls/author.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import type { ConceptMemory, Rating } from "../review/memory.ts";
import { modelByline, type Byline } from "../../shared/byline.ts";
import type { ItemSpec } from "../../shared/practice.ts";
import type { Basis, ItemContent } from "../../shared/practice-lists.ts";
import { latestChange, regradesOf, regradesOfEntry, type RegradeRow } from "./regrades.ts";
import { allEntries, problemId, workByKey } from "./store.ts";

// ---- Items ------------------------------------------------------------------------------------------

export type ItemState = "written" | "served" | "started" | "finished" | "set_aside" | "withdrawn";

/**
 * Who wrote the item's reference solution, for the line under its title: the source when the reference is the user's own file's, the model
 * recorded with the item otherwise. An older item with no recorded writer gets no day either: its row's time is when the item was written,
 * which may be before its reference was. Null while the item has no reference.
 */
export function referenceByline(item: Pick<ItemRow, "referenceBy" | "author">): Byline | null {
  if (item.referenceBy === null) return null;
  return item.referenceBy === "source" ? { by: "source" } : modelByline(item.author, null);
}

/** The states of an item the user has not finished: it is, or may become, the entry's next item. */
export const WAITING_STATES: readonly ItemState[] = ["written", "served", "started"];

export interface ItemRow {
  id: number;
  entryId: number;
  ladderRevision: number;
  rung: number;
  slot: number;
  kind: "ladder" | "variant";
  variantOf: number | null;
  layer: "skill" | "capstone" | "rehearsal";
  spec: ItemSpec;
  content: ItemContent;
  basis: Basis;
  referenceBy: "source" | "app" | null;
  author: AuthorTag | null;
  callId: number | null;
  /** What the writer was given, as JSON data; null for an item no model wrote. */
  input: unknown;
  spare: boolean;
  state: ItemState;
  stateReason: string | null;
  writtenAt: string;
  studyDay: string;
  servedAt: string | null;
  finishedAt: string | null;
}

interface RawItem {
  id: number;
  entry_id: number;
  ladder_revision: number;
  rung: number;
  slot: number;
  kind: "ladder" | "variant";
  variant_of: number | null;
  layer: ItemRow["layer"];
  spec: string;
  content: string;
  basis: Basis;
  reference_by: "source" | "app" | null;
  author: string | null;
  call_id: number | null;
  input: string | null;
  spare: number;
  state: ItemState;
  state_reason: string | null;
  written_at: string;
  study_day: string;
  served_at: string | null;
  finished_at: string | null;
}

const itemFromRaw = (r: RawItem): ItemRow => ({
  id: r.id,
  entryId: r.entry_id,
  ladderRevision: r.ladder_revision,
  rung: r.rung,
  slot: r.slot,
  kind: r.kind,
  variantOf: r.variant_of,
  layer: r.layer,
  spec: JSON.parse(r.spec) as ItemSpec,
  content: JSON.parse(r.content) as ItemContent,
  basis: r.basis,
  referenceBy: r.reference_by,
  author: r.author === null ? null : (JSON.parse(r.author) as AuthorTag),
  callId: r.call_id,
  input: r.input === null ? null : (JSON.parse(r.input) as unknown),
  spare: r.spare === 1,
  state: r.state,
  stateReason: r.state_reason,
  writtenAt: r.written_at,
  studyDay: r.study_day,
  servedAt: r.served_at,
  finishedAt: r.finished_at,
});

export interface NewItem {
  entryId: number;
  rung: number;
  slot: number;
  kind: "ladder" | "variant";
  variantOf?: number | null;
  layer: ItemRow["layer"];
  spec: ItemSpec;
  content: ItemContent;
  basis: Basis;
  referenceBy: "source" | "app" | null;
  author?: AuthorTag | null;
  callId?: number | null;
  input?: unknown;
}

/** Keeps a written item as `written`, the entry's waiting item, and returns its id. */
export function insertItem(db: StudyDb, n: NewItem, clock: Clock = systemClock): number {
  const at = clock();
  const r = db
    .prepare(
      `INSERT INTO practice_items (entry_id, rung, slot, kind, variant_of, layer, spec, content, basis, reference_by, author, call_id, input, spare, state, written_at, study_day, ladder_revision, ladder_top, problem_id)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'written', ?, ?, ladder_revision,
         COALESCE((SELECT top FROM practice_tops WHERE entry_id = practice_entries.id),
           (SELECT MAX(number) FROM practice_rungs WHERE entry_id = practice_entries.id)), ? FROM practice_entries WHERE id = ?`,
    )
    .run(
      n.entryId,
      n.rung,
      n.slot,
      n.kind,
      n.variantOf ?? null,
      n.layer,
      JSON.stringify(n.spec),
      JSON.stringify(n.content),
      n.basis,
      n.referenceBy,
      n.author === undefined || n.author === null ? null : JSON.stringify(n.author),
      n.callId ?? null,
      n.input === undefined ? null : JSON.stringify(n.input),
      timestamp(at),
      studyDayOf(at),
      problemId(db, n.spec),
      n.entryId,
    );
  return Number(r.lastInsertRowid);
}

export function itemById(db: StudyDb, id: number): ItemRow | null {
  const r = db.prepare("SELECT * FROM practice_items WHERE id = ?").get(id) as RawItem | undefined;
  return r === undefined ? null : itemFromRaw(r);
}

/** All of an entry's items, oldest first. */
export function itemsOfEntry(db: StudyDb, entryId: number): ItemRow[] {
  return (db.prepare("SELECT * FROM practice_items WHERE entry_id = ? ORDER BY id").all(entryId) as unknown as RawItem[]).map(itemFromRaw);
}

/** The entry's next item: written, served or started, and not a spare. An entry has at most one. */
export function waitingItem(db: StudyDb, entryId: number): ItemRow | null {
  const r = db.prepare(`SELECT * FROM practice_items WHERE entry_id = ? AND spare = 0 AND state IN ('written', 'served', 'started') ORDER BY id DESC LIMIT 1`).get(entryId) as RawItem | undefined;
  return r === undefined ? null : itemFromRaw(r);
}

/** The spare kept for a rung after Too easy, if there is one (PD-11). */
export function spareItem(db: StudyDb, entryId: number, rung: number): ItemRow | null {
  const r = db.prepare(`SELECT * FROM practice_items WHERE entry_id = ? AND rung = ? AND spare = 1 AND state IN ('written', 'served') ORDER BY id DESC LIMIT 1`).get(entryId, rung) as RawItem | undefined;
  return r === undefined ? null : itemFromRaw(r);
}

export function setItemState(db: StudyDb, id: number, state: ItemState, reason: string | null = null, clock: Clock = systemClock): void {
  const now = timestamp(clock());
  if (state === "served") db.prepare("UPDATE practice_items SET state = 'served', served_at = COALESCE(served_at, ?) WHERE id = ? AND state = 'written'").run(now, id);
  else if (state === "finished") db.prepare("UPDATE practice_items SET state = 'finished', finished_at = ? WHERE id = ?").run(now, id);
  else db.prepare("UPDATE practice_items SET state = ?, state_reason = ? WHERE id = ?").run(state, reason, id);
}

/**
 * Withdraws an entry's items that were not started (written or served, spares included), because its ladder was planned again: the writer
 * writes the next item again from the new rung. A started item stays the entry's next item until it is finished or set aside (PD-24).
 */
export function withdrawUnstarted(db: StudyDb, entryId: number, reason: string): number {
  const r = db.prepare("UPDATE practice_items SET state = 'withdrawn', state_reason = ? WHERE entry_id = ? AND state IN ('written', 'served')").run(reason, entryId);
  return Number(r.changes);
}

/** A correction reaches the skill itself and each capstone that needs it, under any course's key.
 * A spare can have unsent work after Too easy. Keep that work and give the replacement any open findings. */
export function withdrawForNote(db: StudyDb, noteId: string): number[] {
  const entries = allEntries(db, true);
  const byKey = workByKey(entries);
  const withdraw = db.prepare(`UPDATE practice_items SET state = 'withdrawn', state_reason = 'a note changed meaning'
    WHERE entry_id = ? AND state IN ('written', 'served')
      AND NOT EXISTS (SELECT 1 FROM practice_work WHERE item_id = practice_items.id AND
        (code <> '' OR words <> '' OR final_answer <> '' OR final_record IS NOT NULL OR ink IS NOT NULL OR images <> '[]' OR reported_at IS NOT NULL))
    RETURNING id`);
  const release = db.prepare("UPDATE practice_weak SET answered_by = NULL WHERE answered_by = ? AND settled_at IS NULL");
  const replace: number[] = [];
  for (const entry of entries) {
    if (entry.noteId !== noteId && !entry.needs.some((key) => byKey(entry.subject, key)?.noteId === noteId)) continue;
    const items = withdraw.all(entry.id);
    for (const item of items) release.run(Number(item.id));
    if (items.length > 0) replace.push(entry.id);
  }
  return replace;
}

/**
 * Withdraws the entry's waiting item (not a spare) so the writer writes it again: for a skill a capstone named weak, whose item was not
 * started (PD-17, PD-39), and for a skill sent back down the ladder, whose item is for the wrong rung even if it was started (its work stays
 * with it). Returns whether an item was withdrawn.
 */
export function withdrawWaiting(db: StudyDb, entryId: number, reason: string, includeStarted: boolean): boolean {
  const states = includeStarted ? "'written', 'served', 'started'" : "'written', 'served'";
  const r = db.prepare(`UPDATE practice_items SET state = 'withdrawn', state_reason = ? WHERE entry_id = ? AND spare = 0 AND state IN (${states})`).run(reason, entryId);
  return Number(r.changes) > 0;
}

/** The user has begun the item (a statement pasted, a hint, work typed): it stays the entry's next item until it is finished or set aside (PD-24). */
export function markStarted(db: StudyDb, id: number): void {
  db.prepare("UPDATE practice_items SET state = 'started' WHERE id = ? AND state IN ('written', 'served')").run(id);
}

/** An item kept as a spare goes back to being unstarted: its work stays with it, and it opens where the user left it if the entry is ever back on its rung. */
export function unstart(db: StudyDb, id: number): void {
  db.prepare("UPDATE practice_items SET state = 'served' WHERE id = ? AND state = 'started'").run(id);
}

/** Changes what an item shows: its statement (pasted), its first nudge, or the reference the judge wrote for a pasted problem. */
export function patchItemContent(db: StudyDb, id: number, patch: Partial<Pick<ItemContent, "statement" | "nudge" | "reference" | "keyPoints" | "costs" | "minutes">>): void {
  const item = itemById(db, id);
  if (item === null) return;
  db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, ...patch }), id);
}

/**
 * The judge wrote the reference of a pasted problem: the app's own, and the site's check is the key (PD-18, PD-25). A pasted problem has
 * no author of its own, so the judge's tag is kept with the item as the writer of its reference.
 */
export function setItemReferenceBasis(db: StudyDb, id: number, basis: Basis, referenceBy: "source" | "app", author: AuthorTag): void {
  db.prepare("UPDATE practice_items SET basis = ?, reference_by = ?, author = ? WHERE id = ?").run(basis, referenceBy, JSON.stringify(author), id);
}

export function setItemSpare(db: StudyDb, id: number, spare: boolean): void {
  db.prepare("UPDATE practice_items SET spare = ? WHERE id = ?").run(spare ? 1 : 0, id);
}

// ---- Entries whose next item could not be written ------------------------------------------------------

export interface WriteFailure {
  entryId: number;
  studyDay: string;
  outcome: string;
  message: string;
}

/**
 * Whether a failed write keeps the queue from writing the entry by itself: one that failed today waits for the next study day, and
 * one the model declined waits for the user's Try again, because the same model would decline again.
 */
export function failureHoldsWriting(failure: WriteFailure | undefined, today: string): boolean {
  return failure !== undefined && (failure.studyDay === today || failure.outcome === "declined");
}

export function writeFailures(db: StudyDb): Map<number, WriteFailure> {
  const rows = db.prepare("SELECT entry_id, study_day, outcome, message FROM practice_item_failures").all() as { entry_id: number; study_day: string; outcome: string; message: string }[];
  return new Map(rows.map((r) => [r.entry_id, { entryId: r.entry_id, studyDay: r.study_day, outcome: r.outcome, message: r.message }]));
}

export function recordWriteFailure(db: StudyDb, entryId: number, outcome: string, message: string, clock: Clock = systemClock): void {
  const at = clock();
  db.prepare(
    `INSERT INTO practice_item_failures (entry_id, study_day, failed_at, outcome, message) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (entry_id) DO UPDATE SET study_day = excluded.study_day, failed_at = excluded.failed_at, outcome = excluded.outcome, message = excluded.message`,
  ).run(entryId, studyDayOf(at), timestamp(at), outcome, message);
}

export function clearWriteFailure(db: StudyDb, entryId: number): void {
  db.prepare("DELETE FROM practice_item_failures WHERE entry_id = ?").run(entryId);
}

// ---- Attempts ---------------------------------------------------------------------------------------------

/** How a result counted (PD-35). */
export type CountedAs = "pass" | "assisted" | "study" | "miss" | "nothing";

/** What an attempt itself recorded when it was finished; a contest that won does not edit it (PD-28). */
export interface AttemptOriginal {
  countedAs: CountedAs;
  score: number | null;
  verdict: string | null;
}

export interface AttemptRow {
  id: number;
  itemId: number;
  entryId: number;
  studyDay: string;
  phase: "climbing" | "mastered";
  rung: number;
  recallBefore: number | null;
  finishedAt: string;
  /** What the user typed or coded, as the item screen kept it (null until step 1c keeps it). */
  work: unknown;
  /** The score, verdict and count as the latest changed regrade says, else as the attempt recorded them (`original`). */
  score: number | null;
  verdict: string | null;
  countedAs: CountedAs;
  original: AttemptOriginal;
  /** The attempt's contests, oldest first (PD-28). */
  regrades: RegradeRow[];
  choice: "same" | "up" | null;
  movedFsrs: boolean;
  rating: Rating | null;
  memoryBefore: ConceptMemory | null;
  rungAfter: number | null;
  phaseAfter: string | null;
  minutes: number | null;
  studied: boolean;
  gaveUp: boolean;
  /** What the user reported on an outside site (PD-25); null for other work. */
  outcomeReported: string | null;
  /** Each hint asked for, as the item screen kept it. */
  hints: unknown;
  /** The judge's answer, as the result screen shows it. */
  judge: unknown;
  /** The test results of a code box item (a `CodeTestsRecord`); null when its tests were not run. */
  tests: unknown;
  /** The skills the judge named as used badly in a capstone's work (PD-39), as `NamedWeak`s; null when none. */
  weak: unknown;
}

interface RawAttempt {
  replayed_move: string | null;
  id: number;
  item_id: number;
  entry_id: number;
  study_day: string;
  phase: "climbing" | "mastered";
  rung: number;
  recall_before: number | null;
  finished_at: string;
  work: string | null;
  score: number | null;
  verdict: string | null;
  counted_as: CountedAs;
  choice: "same" | "up" | null;
  moved_fsrs: number;
  rating: Rating | null;
  memory_before: string | null;
  rung_after: number | null;
  phase_after: string | null;
  minutes: number | null;
  studied: number;
  gave_up: number;
  outcome_reported: string | null;
  hints: string | null;
  judge: string | null;
  tests: string | null;
  weak: string | null;
}

const attemptFromRaw = (r: RawAttempt, regrades: readonly RegradeRow[] = []): AttemptRow => {
  const changed = latestChange(regrades);
  const move = r.replayed_move === null ? null : JSON.parse(r.replayed_move) as Partial<UpkeepMove>;
  return {
  id: r.id,
  itemId: r.item_id,
  entryId: r.entry_id,
  studyDay: r.study_day,
  phase: r.phase,
  rung: r.rung,
  recallBefore: r.recall_before,
  finishedAt: r.finished_at,
  work: r.work === null ? null : (JSON.parse(r.work) as unknown),
  score: changed?.score ?? r.score,
  verdict: changed?.verdict ?? r.verdict,
  countedAs: changed?.countedAs ?? r.counted_as,
  original: { countedAs: r.counted_as, score: r.score, verdict: r.verdict },
  regrades: [...regrades],
  choice: r.choice,
  movedFsrs: move === null ? r.moved_fsrs === 1 : move.rating !== undefined,
  rating: move === null ? r.rating : move.rating ?? null,
  memoryBefore: move === null ? (r.memory_before === null ? null : JSON.parse(r.memory_before) as ConceptMemory) : move.before ?? null,
  rungAfter: r.rung_after,
  phaseAfter: r.phase_after,
  minutes: r.minutes,
  studied: r.studied === 1,
  gaveUp: r.gave_up === 1,
  outcomeReported: r.outcome_reported,
  hints: r.hints === null ? null : (JSON.parse(r.hints) as unknown),
  judge: r.judge === null ? null : (JSON.parse(r.judge) as unknown),
  tests: r.tests === null ? null : (JSON.parse(r.tests) as unknown),
  weak: r.weak === null ? null : (JSON.parse(r.weak) as unknown),
  };
};

export interface NewAttempt {
  itemId: number;
  entryId: number;
  studyDay: string;
  phase: "climbing" | "mastered";
  rung: number;
  recallBefore: number | null;
  score: number | null;
  verdict: string | null;
  countedAs: CountedAs;
  movedFsrs: boolean;
  rating: Rating | null;
  memoryBefore: ConceptMemory | null;
  rungAfter: number;
  phaseAfter: string;
  studied?: boolean;
  gaveUp?: boolean;
  minutes?: number | null;
  /** What the user typed or pasted (code, words, the screenshots' files), kept with the attempt. */
  work?: unknown;
  /** Each hint asked for, with what the user wrote. */
  hints?: unknown;
  /** What the user reported from an outside site (PD-25). */
  outcomeReported?: string | null;
  /** The judge's answer. */
  judge?: unknown;
  /** The skills the judge named as used badly (PD-39). */
  weak?: unknown;
  /** The test results of a code box item (a `CodeTestsRecord`). */
  tests?: unknown;
}

export function insertAttempt(db: StudyDb, a: NewAttempt, clock: Clock = systemClock): number {
  const now = timestamp(clock());
  const r = db
    .prepare(
      `INSERT INTO practice_attempts (item_id, entry_id, study_day, phase, rung, recall_before, finished_at, minutes, studied, gave_up, verdict, score, counted_as, moved_fsrs, rating, memory_before, rung_after, phase_after, work, hints, outcome_reported, judge, weak, tests, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      a.itemId,
      a.entryId,
      a.studyDay,
      a.phase,
      a.rung,
      a.recallBefore,
      now,
      a.minutes ?? null,
      a.studied === true ? 1 : 0,
      a.gaveUp === true ? 1 : 0,
      a.verdict,
      a.score,
      a.countedAs,
      a.movedFsrs ? 1 : 0,
      a.rating,
      a.memoryBefore === null ? null : JSON.stringify(a.memoryBefore),
      a.rungAfter,
      a.phaseAfter,
      a.work === undefined ? null : JSON.stringify(a.work),
      a.hints === undefined ? null : JSON.stringify(a.hints),
      a.outcomeReported ?? null,
      a.judge === undefined ? null : JSON.stringify(a.judge),
      a.weak === undefined ? null : JSON.stringify(a.weak),
      a.tests === undefined ? null : JSON.stringify(a.tests),
      now,
    );
  return Number(r.lastInsertRowid);
}

export function attemptById(db: StudyDb, id: number): AttemptRow | null {
  const r = db.prepare("SELECT * FROM practice_attempts WHERE id = ?").get(id) as RawAttempt | undefined;
  return r === undefined ? null : attemptFromRaw(r, regradesOf(db, id));
}

/** An entry's attempts, oldest first, each counting as its latest changed regrade says (PD-28). */
export function attemptsOf(db: StudyDb, entryId: number): AttemptRow[] {
  const regrades = regradesOfEntry(db, entryId);
  return (db.prepare("SELECT * FROM practice_attempts WHERE entry_id = ? ORDER BY id").all(entryId) as unknown as RawAttempt[]).map((r) =>
    attemptFromRaw(
      r,
      regrades.filter((g) => g.attemptId === r.id),
    ),
  );
}

export function setAttemptChoice(db: StudyDb, id: number, choice: "same" | "up"): void {
  db.prepare("UPDATE practice_attempts SET choice = ? WHERE id = ?").run(choice, id);
}

/** Keeps the skills the judge named on a capstone's attempt (PD-39), for the result screen. */
export function setAttemptWeak(db: StudyDb, id: number, weak: unknown): void {
  db.prepare("UPDATE practice_attempts SET weak = ? WHERE id = ?").run(JSON.stringify(weak), id);
}

export function setAttemptAfter(db: StudyDb, id: number, rungAfter: number, phaseAfter: string): void {
  db.prepare("UPDATE practice_attempts SET rung_after = ?, phase_after = ? WHERE id = ?").run(rungAfter, phaseAfter, id);
}

export interface UpkeepMove {
  before: ConceptMemory;
  rating: Rating;
}

/** The upkeep results that moved an entry's FSRS state, oldest first, for the personal fit: each with the state it moved from. */
export function movingResults(db: StudyDb): (UpkeepMove & { id: number; studyDay: string })[] {
  const rows = db.prepare(`SELECT id, study_day, memory_before, rating, replayed_move FROM practice_attempts
    WHERE replayed_move <> '{}' OR
      (replayed_move IS NULL AND moved_fsrs = 1 AND memory_before IS NOT NULL AND rating IS NOT NULL)
    ORDER BY study_day, id`).all() as {
    id: number;
    study_day: string;
    memory_before: string;
    rating: Rating;
    replayed_move: string | null;
  }[];
  return rows.map((r) => {
    const move = r.replayed_move === null ? { before: JSON.parse(r.memory_before) as ConceptMemory, rating: r.rating } : JSON.parse(r.replayed_move) as UpkeepMove;
    return { id: r.id, studyDay: r.study_day, ...move };
  });
}

// ---- The user's word ----------------------------------------------------------------------------------------

export type WordKind = "too_easy" | "know_this" | "back_to_rung";

export interface WordRow {
  id: number;
  entryId: number;
  kind: WordKind;
  rung: number | null;
  itemId: number | null;
  /** I know this: the entry's FSRS state before it; null when the entry had none. */
  fsrsBefore: ConceptMemory | null;
  studyDay: string;
  at: string;
  undoneAt: string | null;
}

interface RawWord {
  id: number;
  entry_id: number;
  kind: WordKind;
  rung: number | null;
  item_id: number | null;
  fsrs_before: string | null;
  study_day: string;
  at: string;
  undone_at: string | null;
}

const wordFromRaw = (r: RawWord): WordRow => ({
  id: r.id,
  entryId: r.entry_id,
  kind: r.kind,
  rung: r.rung,
  itemId: r.item_id,
  fsrsBefore: r.fsrs_before === null ? null : (JSON.parse(r.fsrs_before) as ConceptMemory),
  studyDay: r.study_day,
  at: r.at,
  undoneAt: r.undone_at,
});

export function insertWord(db: StudyDb, w: { entryId: number; kind: WordKind; rung: number | null; itemId?: number | null; fsrsBefore?: ConceptMemory | null }, clock: Clock = systemClock): number {
  const at = clock();
  const r = db
    .prepare("INSERT INTO practice_word (entry_id, kind, rung, item_id, fsrs_before, study_day, at, ladder_top) VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT MAX(number) FROM practice_rungs r LEFT JOIN practice_tops t USING(entry_id) WHERE entry_id = ? AND r.number <= COALESCE(t.top, r.number)))")
    .run(w.entryId, w.kind, w.rung, w.itemId ?? null, w.fsrsBefore === undefined || w.fsrsBefore === null ? null : JSON.stringify(w.fsrsBefore), studyDayOf(at), timestamp(at), w.entryId);
  return Number(r.lastInsertRowid);
}

export function wordById(db: StudyDb, id: number): WordRow | null {
  const r = db.prepare("SELECT * FROM practice_word WHERE id = ?").get(id) as RawWord | undefined;
  return r === undefined ? null : wordFromRaw(r);
}

/** An entry's words, oldest first. */
export function wordsOf(db: StudyDb, entryId: number): WordRow[] {
  return (db.prepare("SELECT * FROM practice_word WHERE entry_id = ? ORDER BY id").all(entryId) as unknown as RawWord[]).map(wordFromRaw);
}

export function markWordUndone(db: StudyDb, id: number, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_word SET undone_at = ? WHERE id = ?").run(timestamp(clock()), id);
}
