// The Librarian's saved state in SQLite: each subject's course plan, the concepts of
// approved plans (which are also the writing queue), and whether the Librarian is
// waiting. Every change is saved as it happens, so closing the app loses nothing.
import { forgetMaterial, gapOnlyIds, setMaterial } from "../materials/uses.ts";
import type { StudyDb } from "../db.ts";
import { copyKey } from "../../shared/locate-quote.ts";
import { timestamp } from "../clock.ts";
import type { CoursePlan, Depth, PlanConcept, PlanEdits, PlanRepairs, RefineMarks } from "../../shared/courses.ts";
import type { PassageChoice } from "./sifting.ts";

/** "files": the course's own files are sorted before anything is planned, and wait for the user to look at how they are used and start the plan. */
export type PlanStatus = "files" | "queued" | "planning" | "ready" | "approved" | "failed";

export interface PlanRow {
  subject: string;
  /** The ids in the index given to the planner, or null when unknown. */
  libraryIds: string[] | null;
  status: PlanStatus;
  plan: CoursePlan | null;
  edits: PlanEdits;
  note: string | null;
  callId: number | null;
  /** The ids of the user's files the plan read, and the ones a refine added to it. */
  pages: string[];
  /** What the latest refine changed, while the plan waits for its yes; null when it was not refined. */
  marks: RefineMarks | null;
  /** What the app repaired in the planner's answer; null when the answer passed as it was. */
  repairs: PlanRepairs | null;
}

interface RawPlan {
  subject_code: string;
  library_ids: string | null;
  status: PlanStatus;
  plan: string | null;
  edits: string;
  note: string | null;
  call_id: number | null;
  pages: string;
  marks: string | null;
  repairs: string | null;
}

const NO_EDITS = (): PlanEdits => ({ depth: {}, dropped: [], added: [], taught: [] });
const editsFrom = (json: string): PlanEdits => ({ ...NO_EDITS(), ...(JSON.parse(json) as Partial<PlanEdits>) });

const fromRaw = (r: RawPlan): PlanRow => ({
  subject: r.subject_code,
  libraryIds: r.library_ids === null ? null : (JSON.parse(r.library_ids) as string[]),
  status: r.status,
  plan: r.plan === null ? null : (JSON.parse(r.plan) as CoursePlan),
  edits: editsFrom(r.edits),
  note: r.note,
  callId: r.call_id,
  pages: JSON.parse(r.pages) as string[],
  marks: r.marks === null ? null : (JSON.parse(r.marks) as RefineMarks),
  repairs: r.repairs === null ? null : (JSON.parse(r.repairs) as PlanRepairs),
});

export function planRows(db: StudyDb): PlanRow[] {
  const rows = db
    .prepare("SELECT p.* FROM course_plans p JOIN subjects s ON s.code = p.subject_code ORDER BY s.position")
    .all() as unknown as RawPlan[];
  return rows.map(fromRaw);
}

export function planRow(db: StudyDb, subject: string): PlanRow | null {
  const row = db.prepare("SELECT * FROM course_plans WHERE subject_code = ?").get(subject) as RawPlan | undefined;
  return row === undefined ? null : fromRaw(row);
}

interface PlanPatch {
  status?: PlanStatus;
  libraryIds?: string[];
  note?: string | null;
  plan?: CoursePlan | null;
  edits?: PlanEdits;
  callId?: number | null;
  pages?: string[];
  marks?: RefineMarks | null;
  /** What the app repaired in the planner's answer; null clears it. */
  repairs?: PlanRepairs | null;
  /** The user's words behind a plan for later concepts (a "more" row only). */
  text?: string;
  plannedAt?: Date;
  approvedAt?: Date;
}

/** Updates the columns a patch names, in the row of `table` that `where` picks (a plan's or a "more" plan's row). */
function patchRow(db: StudyDb, table: "course_plans" | "course_more", where: { column: string; value: string | number }, patch: PlanPatch | MorePatch): void {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const add = (column: string, value: string | number | null): void => {
    sets.push(`${column} = ?`);
    values.push(value);
  };
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.libraryIds !== undefined) add("library_ids", JSON.stringify(patch.libraryIds));
  if (patch.note !== undefined) add("note", patch.note);
  if (patch.plan !== undefined) add("plan", patch.plan === null ? null : JSON.stringify(patch.plan));
  if (patch.edits !== undefined) add("edits", JSON.stringify(patch.edits));
  if (patch.callId !== undefined) add("call_id", patch.callId);
  if (patch.pages !== undefined) add("pages", JSON.stringify(patch.pages));
  if (patch.marks !== undefined) add("marks", patch.marks === null ? null : JSON.stringify(patch.marks));
  if (patch.repairs !== undefined) add("repairs", patch.repairs === null ? null : JSON.stringify(patch.repairs));
  if (patch.text !== undefined) add("text", patch.text);
  if (patch.plannedAt !== undefined) add("planned_at", timestamp(patch.plannedAt));
  if (patch.approvedAt !== undefined) add("approved_at", timestamp(patch.approvedAt));
  if (sets.length === 0) return;
  db.prepare(`UPDATE ${table} SET ${sets.join(", ")} WHERE ${where.column} = ?`).run(...values, where.value);
}

/** Sets a plan's status and, optionally, its note, plan, edits, call and the pages it read. */
export function updatePlan(db: StudyDb, subject: string, patch: PlanPatch): void {
  patchRow(db, "course_plans", { column: "subject_code", value: subject }, patch);
}

/** A repaired answer is stored as null when nothing was changed, so the yes page shows no list. */
export const repairsOrNull = (repairs: PlanRepairs | null): PlanRepairs | null => (repairs === null || repairs.problems.length === 0 ? null : repairs);

/** A subject's plan is ready for the yes: the plan the planner made (repaired or not), the call it came from and the files it read. */
export function savePlanReady(db: StudyDb, subject: string, ready: { plan: CoursePlan; callId: number; pages: string[]; repairs: PlanRepairs | null; at: Date }): void {
  updatePlan(db, subject, { status: "ready", plan: ready.plan, callId: ready.callId, plannedAt: ready.at, note: null, pages: ready.pages, marks: null, repairs: repairsOrNull(ready.repairs) });
}

// ---- The plan for pages added later ------------------------------------------------------

/** "files": new files are sorted and wait for the user's look, as a course's first ones do (PlanStatus). */
export type MoreStatus = "files" | "queued" | "planning" | "ready" | "nothing" | "failed" | "approved" | "dismissed";

/** The plan for the concepts that pages added to an imported course later bring. */
export interface MoreRow {
  id: number;
  libraryIds: string[] | null;
  subject: string;
  status: MoreStatus;
  /** The ids of the pages it reads. While it waits for the user's look at the files ("files"): every file that came, whatever it is used for. */
  pages: string[];
  plan: CoursePlan | null;
  edits: PlanEdits;
  note: string | null;
  callId: number | null;
  marks: RefineMarks | null;
  repairs: PlanRepairs | null;
  /** What the user wrote in the refine that made this plan; empty for pages added later. */
  text: string;
}

interface RawMore {
  id: number;
  library_ids: string | null;
  subject_code: string;
  status: MoreStatus;
  pages: string;
  plan: string | null;
  edits: string;
  note: string | null;
  call_id: number | null;
  marks: string | null;
  repairs: string | null;
  text: string;
}

const moreFromRaw = (r: RawMore): MoreRow => ({
  id: r.id,
  libraryIds: r.library_ids === null ? null : (JSON.parse(r.library_ids) as string[]),
  subject: r.subject_code,
  status: r.status,
  pages: JSON.parse(r.pages) as string[],
  plan: r.plan === null ? null : (JSON.parse(r.plan) as CoursePlan),
  edits: editsFrom(r.edits),
  note: r.note,
  callId: r.call_id,
  marks: r.marks === null ? null : (JSON.parse(r.marks) as RefineMarks),
  repairs: r.repairs === null ? null : (JSON.parse(r.repairs) as PlanRepairs),
  text: r.text,
});

type MorePatch = Omit<PlanPatch, "status"> & { status?: MoreStatus };

/** Every "more" plan of a subject (or of all), oldest first. */
export function moreRows(db: StudyDb, subject?: string): MoreRow[] {
  const raw = (subject === undefined ? db.prepare("SELECT * FROM course_more ORDER BY id").all() : db.prepare("SELECT * FROM course_more WHERE subject_code = ? ORDER BY id").all(subject)) as unknown as RawMore[];
  return raw.map(moreFromRaw);
}

/** A refine of later material can introduce forward links of its own. Every approved part contributes to the writer's waits. */
export function courseForwardLinks(db: StudyDb, subject: string, plan = planRow(db, subject)?.plan): CoursePlan["forwardLinks"] {
  const later = db.prepare("SELECT json_extract(plan, '$.forwardLinks') AS links FROM course_more WHERE subject_code = ? AND status = 'approved'").all(subject) as { links: string | null }[];
  return [...(plan?.forwardLinks ?? []), ...later.flatMap((r) => r.links === null ? [] : JSON.parse(r.links) as CoursePlan["forwardLinks"])];
}

/** The subject's plan for pages added later that is still open (not yet given its yes, and not dismissed), or null. */
export function openMore(db: StudyDb, subject: string): MoreRow | null {
  const raw = db.prepare("SELECT * FROM course_more WHERE subject_code = ? AND status NOT IN ('approved', 'dismissed') ORDER BY id DESC LIMIT 1").get(subject) as RawMore | undefined;
  return raw === undefined ? null : moreFromRaw(raw);
}

/** Starts a plan for pages added later: queued until the Librarian plans it, or waiting for the user's look at the files. */
export function insertMore(db: StudyDb, subject: string, pages: string[], text = "", status: Extract<MoreStatus, "files" | "queued"> = "queued"): number {
  const r = db.prepare("INSERT INTO course_more (subject_code, status, pages, text) VALUES (?, ?, ?, ?)").run(subject, status, JSON.stringify(pages), text);
  return Number(r.lastInsertRowid);
}

export function updateMore(db: StudyDb, id: number, patch: MorePatch): void {
  patchRow(db, "course_more", { column: "id", value: id }, patch);
}

// ---- Refines: the user's input to a plan, and the files waiting for it ---------------------

export type RefineTarget = "plan" | "more" | "new";
export type RefineStatus = "queued" | "running" | "done" | "failed" | "dismissed";

/** One refine: what the user gave, and how the work on it stands (see the course_refines table). */
export interface RefineRow {
  id: number;
  confirmOnSuccess: boolean;
  subject: string;
  target: RefineTarget;
  moreId: number | null;
  text: string;
  sources: string[];
  status: RefineStatus;
  note: string | null;
  summary: string | null;
  callId: number | null;
}

interface RawRefine {
  id: number;
  confirm_on_success: number;
  subject_code: string;
  target: RefineTarget;
  more_id: number | null;
  text: string;
  sources: string;
  status: RefineStatus;
  note: string | null;
  summary: string | null;
  call_id: number | null;
}

const refineFromRaw = (r: RawRefine): RefineRow => ({
  id: r.id,
  confirmOnSuccess: r.confirm_on_success === 1,
  subject: r.subject_code,
  target: r.target,
  moreId: r.more_id,
  text: r.text,
  sources: JSON.parse(r.sources) as string[],
  status: r.status,
  note: r.note,
  summary: r.summary,
  callId: r.call_id,
});

/** Every refine of a subject (or of all), oldest first. */
export function refineRows(db: StudyDb, subject?: string): RefineRow[] {
  const raw = (subject === undefined ? db.prepare("SELECT * FROM course_refines ORDER BY id").all() : db.prepare("SELECT * FROM course_refines WHERE subject_code = ? ORDER BY id").all(subject)) as unknown as RawRefine[];
  return raw.map(refineFromRaw);
}

export function refineRow(db: StudyDb, id: number): RefineRow | null {
  const raw = db.prepare("SELECT * FROM course_refines WHERE id = ?").get(id) as RawRefine | undefined;
  return raw === undefined ? null : refineFromRaw(raw);
}

/** The refine that has not finished or that failed and was not dismissed, for the plan it targets ("more": the open plan for later concepts). */
export function openRefine(db: StudyDb, subject: string, part: "course" | "more"): RefineRow | null {
  const targets = part === "course" ? "'plan'" : "'more'";
  const raw = db.prepare(`SELECT * FROM course_refines WHERE subject_code = ? AND target IN (${targets}) AND status IN ('queued', 'running', 'failed') ORDER BY id DESC LIMIT 1`).get(subject) as RawRefine | undefined;
  return raw === undefined ? null : refineFromRaw(raw);
}

export function insertRefine(db: StudyDb, row: { subject: string; target: RefineTarget; moreId: number | null; text: string; sources: string[]; status: RefineStatus; confirmOnSuccess?: boolean }, now: Date): number {
  const r = db
    .prepare("INSERT INTO course_refines (subject_code, target, more_id, text, sources, status, requested_at, confirm_on_success) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(row.subject, row.target, row.moreId, row.text, JSON.stringify(row.sources), row.status, timestamp(now), row.confirmOnSuccess ? 1 : 0);
  return Number(r.lastInsertRowid);
}

export function updateRefine(db: StudyDb, id: number, patch: { status?: RefineStatus; note?: string | null; summary?: string | null; callId?: number | null; finishedAt?: Date }): void {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const add = (column: string, value: string | number | null): void => {
    sets.push(`${column} = ?`);
    values.push(value);
  };
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.note !== undefined) add("note", patch.note);
  if (patch.summary !== undefined) add("summary", patch.summary);
  if (patch.callId !== undefined) add("call_id", patch.callId);
  if (patch.finishedAt !== undefined) add("finished_at", timestamp(patch.finishedAt));
  if (sets.length === 0) return;
  db.prepare(`UPDATE course_refines SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
}

/** The ids of the files a subject's plans and refines have read or been given. */
export function filesRead(db: StudyDb, subject: string): Set<string> {
  const rows = db.prepare(`SELECT pages FROM course_plans WHERE subject_code = ?
    UNION ALL SELECT pages FROM course_more WHERE subject_code = ? AND status NOT IN ('dismissed', 'failed', 'files')
    UNION ALL SELECT sources FROM course_refines WHERE subject_code = ?`).all(subject, subject, subject);
  return new Set(rows.flatMap((r) => JSON.parse(String(r.pages)) as string[]));
}

/** The files waiting for the subject's next refine, in the order they were given. */
export function refineFiles(db: StudyDb, subject: string): string[] {
  return (db.prepare("SELECT source_id FROM refine_files WHERE subject_code = ? ORDER BY rowid").all(subject) as { source_id: string }[]).map((r) => r.source_id);
}

export function addRefineFiles(db: StudyDb, subject: string, ids: readonly string[]): void {
  const insert = db.prepare("INSERT OR IGNORE INTO refine_files (subject_code, source_id) VALUES (?, ?)");
  for (const id of ids) insert.run(subject, id);
}

/** Takes files off the waiting list: all of the subject's when no ids are given. */
export function clearRefineFiles(db: StudyDb, subject: string, ids?: readonly string[]): void {
  if (ids === undefined) db.prepare("DELETE FROM refine_files WHERE subject_code = ?").run(subject);
  else for (const id of ids) db.prepare("DELETE FROM refine_files WHERE subject_code = ? AND source_id = ?").run(subject, id);
}

/** The ids of a subject's files that are gap material: their use is to fill gaps only (materials/uses.ts). Every other file a planner reads is course material. */
export function gapFileIds(db: StudyDb, subject: string): Set<string> {
  return gapOnlyIds(db, subject);
}

/** Marks files as gap material, the user's choice: they fill what the plan lacks and never guide it. */
export function markGapFiles(db: StudyDb, subject: string, ids: readonly string[]): void {
  for (const id of ids) setMaterial(db, subject, id, { uses: ["gaps"], sortedBy: "user" });
}

/** Forgets the uses of a file that was removed from the subject. */
export function unmarkGapFile(db: StudyDb, subject: string, id: string): void {
  forgetMaterial(db, subject, id);
}

/**
 * Where a concept's note stands. "shell": the note is not written and has not been released for writing yet (the
 * concept still shows in the Library, from the plan). "queued": released, waiting its turn. "writing": being
 * written now. "done": written. "failed": could not be written. "dropped": the user dropped the concept.
 * "existing": the Library already had a note for it.
 */
export type ConceptStatus = "shell" | "queued" | "writing" | "done" | "failed" | "dropped" | "existing";

export interface ConceptRow {
  subject: string;
  key: string;
  noteId: string;
  /** The course's own section, including for a lens added by a split. Null for a concept outside its sections. */
  section?: string | null;
  position: number;
  title: string;
  depth: Depth;
  depthReason: string;
  entry: PlanConcept;
  status: ConceptStatus;
  attempts: number;
  problem: string | null;
  /** 0 unless the user pressed "Write now": then a number that grows with each press, and the larger goes first. */
  urgent: number;
  /** True when the user asked for this note (Write now, or Write more now): it starts even past the usage stop. */
  asked: boolean;
}

interface RawConcept {
  subject_code: string;
  key: string;
  note_id: string;
  section: string | null;
  position: number;
  title: string;
  depth: Depth;
  depth_reason: string;
  entry: string;
  status: ConceptStatus;
  attempts: number;
  problem: string | null;
  urgent: number;
  asked: number;
}

const conceptFromRaw = (r: RawConcept): ConceptRow => ({
  subject: r.subject_code,
  key: r.key,
  noteId: r.note_id,
  section: r.section,
  position: r.position,
  title: r.title,
  depth: r.depth,
  depthReason: r.depth_reason,
  entry: JSON.parse(r.entry) as PlanConcept,
  status: r.status,
  attempts: r.attempts,
  problem: r.problem,
  urgent: r.urgent,
  asked: r.asked === 1,
});

/** The concepts of approved plans, in teaching order; one subject's when a code is given. */
export function conceptRows(db: StudyDb, subject?: string): ConceptRow[] {
  const raw = (
    subject === undefined
      ? db.prepare("SELECT * FROM plan_concepts ORDER BY subject_code, position").all()
      : db.prepare("SELECT * FROM plan_concepts WHERE subject_code = ? ORDER BY position").all(subject)
  ) as unknown as RawConcept[];
  return raw.map(conceptFromRaw);
}

export function conceptRow(db: StudyDb, subject: string, key: string): ConceptRow | null {
  const row = db.prepare("SELECT * FROM plan_concepts WHERE subject_code = ? AND key = ?").get(subject, key) as RawConcept | undefined;
  return row === undefined ? null : conceptFromRaw(row);
}

/** The writer only needs the full plan entry of a queued concept to check its prerequisites. */
export function queuedConcepts(db: StudyDb, subject: string): ConceptRow[] {
  const rows = db.prepare("SELECT * FROM plan_concepts WHERE subject_code = ? AND status = 'queued' ORDER BY position").all(subject);
  return (rows as unknown as RawConcept[]).map(conceptFromRaw);
}

/** The other courses that still hold this note, in the same order as conceptRows. */
export function otherHolders(db: StudyDb, noteId: string, subject: string): ConceptRow[] {
  const rows = db.prepare("SELECT * FROM plan_concepts WHERE note_id = ? AND subject_code <> ? AND status <> 'dropped' ORDER BY subject_code, position").all(noteId, subject);
  return (rows as unknown as RawConcept[]).map(conceptFromRaw);
}

export function insertConcept(db: StudyDb, row: Omit<ConceptRow, "attempts" | "problem" | "urgent" | "asked">, now: Date): void {
  db.prepare(
    `INSERT INTO plan_concepts (subject_code, key, note_id, section, position, title, depth, depth_reason, entry, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.subject, row.key, row.noteId, row.section ?? null, row.position, row.title, row.depth, row.depthReason, JSON.stringify(row.entry), row.status, timestamp(now));
}

/**
 * A split puts the general note in the older note's section and just before it in teaching order (SN-8).
 */
export function insertConceptBefore(db: StudyDb, row: Omit<ConceptRow, "attempts" | "problem" | "urgent" | "asked" | "position" | "section">, older: ConceptRow, now: Date): void {
  db.prepare("UPDATE plan_concepts SET position = position + 1 WHERE subject_code = ? AND position >= ?").run(row.subject, older.position);
  insertConcept(db, { ...row, position: older.position, section: older.section ?? null }, now);
}

/** Changes a concept's status and what the screen says about it. */
export function setConceptState(
  db: StudyDb,
  subject: string,
  key: string,
  patch: { status?: ConceptStatus; problem?: string | null; attempts?: number; urgent?: number; asked?: boolean; entry?: PlanConcept },
  now: Date,
): void {
  const sets = ["updated_at = ?"];
  const values: (string | number | null)[] = [timestamp(now)];
  if (patch.entry !== undefined) (sets.push("entry = ?"), values.push(JSON.stringify(patch.entry)));
  if (patch.asked !== undefined) (sets.push("asked = ?"), values.push(patch.asked ? 1 : 0));
  if (patch.status !== undefined) (sets.push("status = ?"), values.push(patch.status));
  if (patch.problem !== undefined) (sets.push("problem = ?"), values.push(patch.problem));
  if (patch.attempts !== undefined) (sets.push("attempts = ?"), values.push(patch.attempts));
  if (patch.urgent !== undefined) (sets.push("urgent = ?"), values.push(patch.urgent));
  db.prepare(`UPDATE plan_concepts SET ${sets.join(", ")} WHERE subject_code = ? AND key = ?`).run(...values, subject, key);
}

/** The next number for "Write now": larger than any earlier one, so the latest press goes first. */
export function nextUrgent(db: StudyDb): number {
  return (db.prepare("SELECT COALESCE(MAX(urgent), 0) + 1 AS n FROM plan_concepts").get() as { n: number }).n;
}

/** The ids of the notes the user has started in Learn (a row in concept_starts, written when a lesson ends). */
export function startedNoteIds(db: StudyDb): Set<string> {
  return new Set((db.prepare("SELECT note_id FROM concept_starts").all() as { note_id: string }[]).map((r) => r.note_id));
}

/** A general note can already have a file while its older note still needs trimming. Its writing row stays unfinished until both are ready. */
export function unfinishedSplitIds(db: StudyDb): Set<string> {
  const rows = db.prepare(
    "SELECT note_id FROM plan_concepts WHERE status IN ('shell', 'queued', 'writing', 'failed') AND json_extract(entry, '$.splitFrom') IS NOT NULL",
  ).all() as { note_id: string }[];
  return new Set(rows.map((r) => r.note_id));
}

// ---- Passages of the user's files, left out or chosen at a yes ---------------------------

/** Saves what a yes decided about passages of the user's files; a passage already saved for the subject is not saved twice. */
export function insertPassageChoices(db: StudyDb, subject: string, choices: readonly PassageChoice[]): void {
  const key = (c: PassageChoice) => `${c.verdict}|${c.source}|${copyKey(c.startsWith)}|${c.conceptKey ?? ""}`;
  const have = new Set(passageChoices(db, subject).map(key));
  const insert = db.prepare("INSERT INTO passage_choices (subject_code, source, starts_with, verdict, about, concept_key) VALUES (?, ?, ?, ?, ?, ?)");
  for (const c of choices) {
    const id = key(c);
    if (have.has(id)) continue;
    have.add(id);
    insert.run(subject, c.source, c.startsWith, c.verdict, c.about, c.conceptKey);
  }
}

/** What the yes pages decided about a subject's passages, in the order they were decided. */
export function passageChoices(db: StudyDb, subject: string): PassageChoice[] {
  const rows = db.prepare("SELECT source, starts_with, verdict, about, concept_key FROM passage_choices WHERE subject_code = ? ORDER BY id").all(subject) as {
    source: string;
    starts_with: string;
    verdict: PassageChoice["verdict"];
    about: string;
    concept_key: string | null;
  }[];
  return rows.map((r) => ({ source: r.source, startsWith: r.starts_with, verdict: r.verdict, about: r.about, conceptKey: r.concept_key }));
}

export interface Pause {
  until: string | null;
  /** "usage_stop" is the app's own stop at the user's usage percents; the others are what Claude or the network said. */
  why: "usage_limit" | "usage_stop" | "signed_out" | "account_problem" | "unreachable";
  text: string;
}

export function getPause(db: StudyDb): Pause | null {
  const row = db.prepare("SELECT paused_until, paused_why, paused_text FROM librarian_state WHERE id = 1").get() as
    | { paused_until: string | null; paused_why: Pause["why"] | null; paused_text: string | null }
    | undefined;
  if (row === undefined || row.paused_why === null) return null;
  return { until: row.paused_until, why: row.paused_why, text: row.paused_text ?? "" };
}

export function setPause(db: StudyDb, pause: Pause | null): void {
  db.prepare("UPDATE librarian_state SET paused_until = ?, paused_why = ?, paused_text = ? WHERE id = 1").run(
    pause?.until ?? null,
    pause?.why ?? null,
    pause?.text ?? null,
  );
}

/** The jobs held back by the user's usage percents, by job name, each with when it may start and the sentence for it. */
export type UsageStopped = Record<string, { until: string; text: string }>;

export function getUsageStopped(db: StudyDb): UsageStopped {
  const row = db.prepare("SELECT usage_stopped FROM librarian_state WHERE id = 1").get() as { usage_stopped: string | null } | undefined;
  return row?.usage_stopped == null ? {} : (JSON.parse(row.usage_stopped) as UsageStopped);
}

export function setUsageStopped(db: StudyDb, stopped: UsageStopped): void {
  db.prepare("UPDATE librarian_state SET usage_stopped = ? WHERE id = 1").run(Object.keys(stopped).length === 0 ? null : JSON.stringify(stopped));
}

/** A plan's edits when the user has changed nothing. */
export const noEdits = (): PlanEdits => NO_EDITS();
