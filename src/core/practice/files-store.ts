// What Practice keeps about the course's files that hold problems (PD-14, migration 28): a row of `practice_sources` for each file,
// where its read stands, the bank rows its reading calls made, and the solutions kept until their problems come (migration 41).
// Nothing here calls a model or reads a file.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { copyKey } from "../../shared/locate-quote.ts";
import type { StudyDb } from "../db.ts";
import type { FileReadStatus, FileRef, ProblemIdeas } from "../../shared/practice.ts";
import { bankOf, problemAllowed, type EntryRow, freeProblemKey, linkProblem, linkFileSkills, type BankRow } from "./store.ts";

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

const files = `SELECT s.*, f.subject_code, f.ticked FROM practice_files f JOIN practice_sources s ON s.id = f.source_id`;

export function fileSourcesOf(db: StudyDb, subject: string): FileSourceRow[] {
  return (db.prepare(files + " WHERE f.subject_code = ? ORDER BY s.id").all(subject) as unknown as RawFile[]).map(fileFromRaw);
}

export function fileSourceById(db: StudyDb, subject: string, id: number): FileSourceRow | null {
  return fileSourcesOf(db, subject).find((f) => f.id === id) ?? null;
}

export function fileSourceByFileId(db: StudyDb, subject: string, fileId: string): FileSourceRow | null {
  return fileSourcesOf(db, subject).find((f) => f.fileId === fileId) ?? null;
}

export function unfinishedFiles(db: StudyDb): FileSourceRow[] {
  return (db.prepare(files + " WHERE s.read_status IN ('waiting', 'reading') ORDER BY s.id").all() as unknown as RawFile[]).map(fileFromRaw);
}

/** The read belongs to the saved source. Only the tick belongs to the course. */
export function insertFileSource(db: StudyDb, subject: string, file: { fileId: string; fileName: string; title: string }, clock: Clock = systemClock): number {
  const saved = db.prepare("SELECT id FROM practice_sources WHERE kind = 'file' AND file_id = ?").get(file.fileId);
  const id = saved ? Number(saved.id) : Number(db.prepare(
    "INSERT INTO practice_sources (subject_code, origin, kind, file_id, file_name, title, ticked, read_status, added_at) VALUES (?, 'user', 'file', ?, ?, ?, 1, 'waiting', ?)",
  ).run(subject, file.fileId, file.fileName, file.title, timestamp(clock())).lastInsertRowid);
  db.prepare("INSERT OR IGNORE INTO practice_files VALUES (?, ?, 1)").run(subject, id);
  if (saved) linkFileSkills(db, subject);
  return id;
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
  const r = db.prepare("UPDATE practice_files SET ticked = ? WHERE source_id = ? AND subject_code = ? AND ticked <> ?").run(ticked ? 1 : 0, id, subject, ticked ? 1 : 0);
  return Number(r.changes) > 0;
}

/** The bank rows read from one file, in the order the file has them. */
export function bankOfFile(db: StudyDb, subject: string, sourceId: number): BankRow[] {
  return bankOf(db, subject).filter((b) => b.origin === "file" && b.sourceId === sourceId);
}

/** The file index uses the course's ticks. A section can also use a source
 * another holder of one of its skills offers. Check again at service time. */
export function usableBank(db: StudyDb, subject: string, entries: readonly EntryRow[] = []): BankRow[] {
  const local = new Set(db.prepare("SELECT problem_id FROM practice_available_problems WHERE subject_code = ?").all(subject).map((r) => Number(r.problem_id)));
  return bankOf(db, subject).filter((b) => local.has(b.id) || entries.some((e) => problemAllowed(db, e, b.id)));
}

/** The file credit stays with the problem whichever course supplies the tick. */
export function problemFile(db: StudyDb, id: number | null): FileSourceRow | null {
  const row = db.prepare(files + " WHERE s.id = ? ORDER BY f.ticked DESC LIMIT 1").get(id) as RawFile | undefined;
  return row ? fileFromRaw(row) : null;
}

/** What one reading call found for one problem, as code kept it. */
export interface FileProblem extends ProblemIdeas {
  key: string;
  title: string;
  summary: string;
  statement: string;
  solution: string | null;
  difficulty: number;
  needsFigure: boolean;
  ref: FileRef;
}

/** A statement in the same saved file identifies one Library problem across readings. */
export function saveFileProblems(db: StudyDb, subject: string, source: FileSourceRow, problems: readonly FileProblem[], clock: Clock = systemClock): BankRow[] {
  const ids = new Set<number>();
  const insert = db.prepare(
    `INSERT INTO practice_bank (subject_code, key, origin, source_id, title, summary, statement, solution, solution_by, difficulty, needs_figure, file_ref, added_at)
     VALUES (?, ?, 'file', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const known = new Map(db.prepare("SELECT id, statement FROM practice_bank WHERE origin = 'file' AND source_id = ?").all(source.id)
    .map((r) => [copyKey(String(r.statement)), Number(r.id)]));
  for (const p of problems) {
    const key = copyKey(p.statement);
    const id = known.get(key) ?? Number(insert.run(subject, freeProblemKey(db, p.key), source.id, p.title, p.summary, p.statement,
      p.solution, p.solution === null ? null : "source", p.difficulty, p.needsFigure ? 1 : 0, JSON.stringify(p.ref), timestamp(clock())).lastInsertRowid);
    known.set(key, id);
    ids.add(id);
    linkProblem(db, id, subject, p, source.id);
  }
  for (const f of db.prepare("SELECT subject_code FROM practice_files WHERE source_id = ?").all(source.id)) linkFileSkills(db, String(f.subject_code));
  return bankOf(db, subject).filter((b) => ids.has(b.id));
}

/** Gives a bank problem the source's own solution, when it had none (a file of solutions read after its problems). Returns false when the problem had one already. */
export function attachSolution(db: StudyDb, subject: string, key: string, solution: string): boolean {
  const r = db.prepare("UPDATE practice_bank SET solution = ?, solution_by = 'source' WHERE key = ? AND solution IS NULL").run(solution, key);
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
  /** Titles for choosing the recipes that fit these exercises. */
  practises: string[];
  difficulty: number | null;
}

/** The short index for choosing recipes gives the skills each problem practises and keeps the statement private. */
export function fileIndexOf(db: StudyDb, subject: string, skillTitles: ReadonlyMap<string, string>): IndexRow[] {
  const files = new Map(fileSourcesOf(db, subject).map((f) => [f.id, f]));
  return usableBank(db, subject)
    .filter((b) => b.origin === "file" && b.brokenReason === null)
    .map((b) => ({
      key: b.key,
      title: b.title,
      from: [files.get(b.sourceId ?? -1)?.title, whereInFile(b.fileRef)].filter((x): x is string => x !== undefined && x !== "").join(", "),
      summary: b.summary,
      practises: b.practises.map((k) => skillTitles.get(k) ?? k),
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

/**
 * `kept` waits for its problem. `ask` has a likely problem that the reading call was not sure of, which the app's own check decides
 * (solution-check.ts). `matched` was given to its problem. `dropped` is not used.
 */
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

/** The subjects that have a solution whose problem is still to be decided. */
export function subjectsWithDoubts(db: StudyDb): string[] {
  return (db.prepare("SELECT DISTINCT subject_code AS code FROM practice_kept_solutions WHERE state = 'ask' ORDER BY code").all() as { code: string }[]).map((r) => r.code);
}

/** Keeps a solution whose problem is not in the bank yet. */
export function keepSolution(db: StudyDb, subject: string, sourceId: number, s: { label: string; about: string; solution: string }, clock: Clock = systemClock): number {
  const r = db.prepare("INSERT INTO practice_kept_solutions (subject_code, source_id, label, about, solution, added_at) VALUES (?, ?, ?, ?, ?, ?)").run(subject, sourceId, s.label.trim(), s.about.trim(), s.solution.trim(), timestamp(clock()));
  return Number(r.lastInsertRowid);
}

/** Keeps a solution that may answer a bank problem, for the app's check to decide. */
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
 * the app's check. A problem that has a solution already keeps it, and the kept solution goes on waiting.
 */
export function matchKept(db: StudyDb, subject: string, kept: KeptSolution, bankKey: string, sure: boolean): void {
  if (!sure) return setKeptState(db, kept.id, "ask", bankKey);
  if (attachSolution(db, subject, bankKey, kept.solution)) setKeptState(db, kept.id, "matched", bankKey);
}
