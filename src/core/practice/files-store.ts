// What Practice keeps about the course's files that hold problems (PD-14, migration 28): a row of `practice_sources` for each file,
// where its read stands, the bank rows its reading calls made, and the solutions kept until their problems come (migration 41).
// Nothing here calls a model or reads a file.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { FileReadStatus, FileRef } from "../../shared/practice.ts";
import { bankOf, type BankRow } from "./store.ts";

export interface FileSourceRow {
  /** The id of its row in `practice_sources`. */
  id: number;
  subject: string;
  /** The id of its saved source (sources/<id>/), for example yours-02. */
  fileId: string;
  /** The name the file had when the user gave it. */
  fileName: string;
  title: string;
  /** What the file is, in one line, as the reading call wrote it; empty before the read. */
  offers: string;
  ticked: boolean;
  status: FileReadStatus;
  note: string | null;
  callId: number | null;
  readAt: string | null;
  /** How many parts of a long file are read and saved; a file read in one call has 0 until it is read. */
  readParts: number;
  addedAt: string;
}

interface RawFile {
  id: number;
  subject_code: string;
  file_id: string;
  file_name: string | null;
  title: string;
  offers: string;
  ticked: number;
  read_status: FileReadStatus | null;
  read_note: string | null;
  read_call_id: number | null;
  read_at: string | null;
  read_parts: number;
  added_at: string;
}

const fileFromRaw = (r: RawFile): FileSourceRow => ({
  id: r.id,
  subject: r.subject_code,
  fileId: r.file_id,
  fileName: r.file_name ?? r.title,
  title: r.title,
  offers: r.offers,
  ticked: r.ticked === 1,
  status: r.read_status ?? "failed",
  note: r.read_note,
  callId: r.read_call_id,
  readAt: r.read_at,
  readParts: r.read_parts,
  addedAt: r.added_at,
});

/** A subject's practice files, in the order they were given. */
export function fileSourcesOf(db: StudyDb, subject: string): FileSourceRow[] {
  return (db.prepare("SELECT * FROM practice_sources WHERE subject_code = ? AND kind = 'file' ORDER BY id").all(subject) as unknown as RawFile[]).map(fileFromRaw);
}

export function fileSourceById(db: StudyDb, subject: string, id: number): FileSourceRow | null {
  const r = db.prepare("SELECT * FROM practice_sources WHERE id = ? AND subject_code = ? AND kind = 'file'").get(id, subject) as RawFile | undefined;
  return r === undefined ? null : fileFromRaw(r);
}

/** The row of a saved source for a subject, or null when the subject does not have the file yet. */
export function fileSourceByFileId(db: StudyDb, subject: string, fileId: string): FileSourceRow | null {
  const r = db.prepare("SELECT * FROM practice_sources WHERE subject_code = ? AND kind = 'file' AND file_id = ?").get(subject, fileId) as RawFile | undefined;
  return r === undefined ? null : fileFromRaw(r);
}

/** Every file still waiting or being read, in the order they were given (the app's start reads them as stopped). */
export function unfinishedFiles(db: StudyDb): FileSourceRow[] {
  return (db.prepare("SELECT * FROM practice_sources WHERE kind = 'file' AND read_status IN ('waiting', 'reading') ORDER BY id").all() as unknown as RawFile[]).map(fileFromRaw);
}

/** Adds a file the user gave: ticked, and waiting to be read. */
export function insertFileSource(db: StudyDb, subject: string, file: { fileId: string; fileName: string; title: string }, clock: Clock = systemClock): number {
  const r = db
    .prepare("INSERT INTO practice_sources (subject_code, origin, kind, file_id, file_name, title, ticked, read_status, added_at) VALUES (?, 'user', 'file', ?, ?, ?, 1, 'waiting', ?)")
    .run(subject, file.fileId, file.fileName, file.title, timestamp(clock()));
  return Number(r.lastInsertRowid);
}

export interface FileStatusPatch {
  status: FileReadStatus;
  note?: string | null;
  callId?: number | null;
  offers?: string;
}

/** Records where a file's read stands. A read that ends (read, failed) gets its time. */
export function setFileStatus(db: StudyDb, id: number, patch: FileStatusPatch, clock: Clock = systemClock): void {
  const ended = patch.status === "read" || patch.status === "failed";
  db.prepare(
    `UPDATE practice_sources SET read_status = ?, read_note = ?, read_call_id = COALESCE(?, read_call_id), offers = COALESCE(?, offers), read_at = ?
     WHERE id = ? AND kind = 'file'`,
  ).run(patch.status, patch.note ?? null, patch.callId ?? null, patch.offers ?? null, ended ? timestamp(clock()) : null, id);
}

/** Records how many parts of a long file are read and saved. */
export function setReadParts(db: StudyDb, id: number, parts: number): void {
  db.prepare("UPDATE practice_sources SET read_parts = ? WHERE id = ? AND kind = 'file'").run(parts, id);
}

/** The tick on the yes page. */
export function setFileTicked(db: StudyDb, subject: string, id: number, ticked: boolean): boolean {
  const r = db.prepare("UPDATE practice_sources SET ticked = ? WHERE id = ? AND subject_code = ? AND kind = 'file' AND ticked <> ?").run(ticked ? 1 : 0, id, subject, ticked ? 1 : 0);
  return Number(r.changes) > 0;
}

/** The bank rows read from one file, in the order the file has them. */
export function bankOfFile(db: StudyDb, subject: string, sourceId: number): BankRow[] {
  return bankOf(db, subject).filter((b) => b.origin === "file" && b.sourceId === sourceId);
}

/**
 * The bank as the planners may use it: every row except the problems of a file the user has unticked on the yes page. A problem already
 * on a ladder stays there; this only decides what a new ladder may pick.
 */
export function usableBank(db: StudyDb, subject: string): BankRow[] {
  const off = new Set(fileSourcesOf(db, subject).filter((f) => !f.ticked).map((f) => f.id));
  return bankOf(db, subject).filter((b) => b.sourceId === null || !off.has(b.sourceId));
}

/** What one reading call found for one problem, as code kept it. */
export interface FileProblem {
  key: string;
  title: string;
  summary: string;
  statement: string;
  solution: string | null;
  skills: string[];
  difficulty: number;
  needsFigure: boolean;
  ref: FileRef;
}

/** A key nobody in the subject's bank has, made from the one the reading call suggested. */
function freeKey(taken: ReadonlySet<string>, wanted: string): string {
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; ; n++) if (!taken.has(`${wanted}-${n}`)) return `${wanted}-${n}`;
}

/** Writes a file's problems into the bank, word for word, each with where it came from. Returns the rows, in the file's order. */
export function saveFileProblems(db: StudyDb, subject: string, source: FileSourceRow, problems: readonly FileProblem[], clock: Clock = systemClock): BankRow[] {
  const taken = new Set(bankOf(db, subject).map((b) => b.key));
  const insert = db.prepare(
    `INSERT INTO practice_bank (subject_code, key, origin, source_id, title, summary, statement, solution, solution_by, skills, difficulty, needs_figure, file_ref, added_at)
     VALUES (?, ?, 'file', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const now = timestamp(clock());
  const keys: string[] = [];
  for (const p of problems) {
    const key = freeKey(taken, p.key);
    taken.add(key);
    keys.push(key);
    insert.run(subject, key, source.id, p.title, p.summary, p.statement, p.solution, p.solution === null ? null : "source", JSON.stringify(p.skills), p.difficulty, p.needsFigure ? 1 : 0, JSON.stringify(p.ref), now);
  }
  return bankOf(db, subject).filter((b) => keys.includes(b.key));
}

/** Gives a bank problem the source's own solution, when it had none (a file of solutions read after its problems). Returns false when the problem had one already. */
export function attachSolution(db: StudyDb, subject: string, key: string, solution: string): boolean {
  const r = db.prepare("UPDATE practice_bank SET solution = ?, solution_by = 'source' WHERE subject_code = ? AND key = ? AND solution IS NULL").run(solution, subject, key);
  return Number(r.changes) > 0;
}

/** Keeps the picture of the page that holds a problem's figure. */
export function setFigureFile(db: StudyDb, bankId: number, file: string): void {
  db.prepare("UPDATE practice_bank SET figure_file = ? WHERE id = ?").run(file, bankId);
}

/** The bank problems that have no solution of their own, which a file of solutions may answer (broken ones left out). */
export function unsolvedProblems(db: StudyDb, subject: string): BankRow[] {
  return bankOf(db, subject).filter((b) => b.origin === "file" && b.solution === null && b.brokenReason === null);
}

/** Where a problem of a file is, in words: "page 3, Question 4"; empty when it has neither. */
export function whereInFile(ref: FileRef | null): string {
  if (ref === null) return "";
  return [ref.page === null ? null : `page ${ref.page}`, ref.label].filter((x): x is string => x !== null && x.trim() !== "").join(", ");
}

/** One line of the bank's short index, which the planner's first step reads in place of the problems (PD-14). */
export interface IndexRow {
  key: string;
  title: string;
  /** "Exam 2024, page 3, Question 4": the file and the place in it. */
  from: string;
  summary: string;
  /** The titles of the course's concepts it uses. */
  skills: string[];
  difficulty: number | null;
}

/** The short index of the problems read from the subject's own files: each one's key, a one-line summary and its skills; never the problem itself. */
export function fileIndexOf(db: StudyDb, subject: string, skillTitles: ReadonlyMap<string, string>): IndexRow[] {
  const files = new Map(fileSourcesOf(db, subject).map((f) => [f.id, f]));
  return usableBank(db, subject)
    .filter((b) => b.origin === "file" && b.brokenReason === null)
    .map((b) => ({
      key: b.key,
      title: b.title,
      from: [files.get(b.sourceId ?? -1)?.title, whereInFile(b.fileRef)].filter((x): x is string => x !== undefined && x !== "").join(", "),
      summary: b.summary,
      skills: b.skills.map((k) => skillTitles.get(k) ?? k),
      difficulty: b.difficulty,
    }));
}

/** Where a bank problem came from, in words: for a problem of a file its title and place in it; null for a problem of a site. */
export function fromText(files: readonly FileSourceRow[], b: Pick<BankRow, "origin" | "sourceId" | "fileRef">): string | null {
  if (b.origin !== "file") return null;
  const file = files.find((f) => f.id === b.sourceId);
  return [file === undefined ? null : `"${file.title}"`, whereInFile(b.fileRef)].filter((x): x is string => x !== null && x !== "").join(", ");
}

// ---- Solutions kept until their problems come ---------------------------------------------------------------------------------

export type KeptState = "kept" | "ask" | "matched" | "dropped";

/** A solution read from a file before the problem it answers was in the bank. */
export interface KeptSolution {
  id: number;
  subject: string;
  /** The row of the file it was read from. */
  sourceId: number;
  /** The solution's own number or name in its file; empty when it has none. */
  label: string;
  /** What the problem it answers seems to ask, in one line. */
  about: string;
  solution: string;
  state: KeptState;
  /** The key of the bank problem it answers (matched), or may answer (ask); null while it waits. */
  bankKey: string | null;
}

interface RawKept {
  id: number;
  subject_code: string;
  source_id: number;
  label: string;
  about: string;
  solution: string;
  state: KeptState;
  bank_key: string | null;
}

const keptFromRaw = (r: RawKept): KeptSolution => ({ id: r.id, subject: r.subject_code, sourceId: r.source_id, label: r.label, about: r.about, solution: r.solution, state: r.state, bankKey: r.bank_key });

/** A subject's kept solutions in one state, oldest first. */
export function keptSolutions(db: StudyDb, subject: string, state: KeptState): KeptSolution[] {
  return (db.prepare("SELECT * FROM practice_kept_solutions WHERE subject_code = ? AND state = ? ORDER BY id").all(subject, state) as unknown as RawKept[]).map(keptFromRaw);
}

export function keptSolution(db: StudyDb, subject: string, id: number): KeptSolution | null {
  const r = db.prepare("SELECT * FROM practice_kept_solutions WHERE id = ? AND subject_code = ?").get(id, subject) as RawKept | undefined;
  return r === undefined ? null : keptFromRaw(r);
}

/** Keeps a solution whose problem is not in the bank yet. */
export function keepSolution(db: StudyDb, subject: string, sourceId: number, s: { label: string; about: string; solution: string }, clock: Clock = systemClock): number {
  const r = db.prepare("INSERT INTO practice_kept_solutions (subject_code, source_id, label, about, solution, added_at) VALUES (?, ?, ?, ?, ?, ?)").run(subject, sourceId, s.label.trim(), s.about.trim(), s.solution.trim(), timestamp(clock()));
  return Number(r.lastInsertRowid);
}

/** Keeps a solution that may answer a bank problem, for the user to say: it is asked about at once. */
export function askSolution(db: StudyDb, subject: string, sourceId: number, s: { label: string; about: string; solution: string }, bankKey: string, clock: Clock = systemClock): number {
  const id = keepSolution(db, subject, sourceId, s, clock);
  setKeptState(db, id, "ask", bankKey);
  return id;
}

export function setKeptState(db: StudyDb, id: number, state: KeptState, bankKey: string | null = null): void {
  db.prepare("UPDATE practice_kept_solutions SET state = ?, bank_key = ? WHERE id = ?").run(state, bankKey, id);
}

/**
 * Gives a kept solution to the problem it answers. A sure match is made at once; one the reading call was not sure of waits for
 * the user's word. A problem that has a solution already keeps it, and the kept solution goes on waiting.
 */
export function matchKept(db: StudyDb, subject: string, kept: KeptSolution, bankKey: string, sure: boolean): void {
  if (!sure) return setKeptState(db, kept.id, "ask", bankKey);
  if (attachSolution(db, subject, bankKey, kept.solution)) setKeptState(db, kept.id, "matched", bankKey);
}
