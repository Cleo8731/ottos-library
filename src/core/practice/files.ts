// A course's files that hold problems (PD-3, PD-12, PD-14): each is read into bank problems, in calls of its own.
//
// Every file the user gives a course is kept in one store, and its uses say what the app may do with it (materials/uses.ts). A
// file whose uses name problems, solutions or a marking guide gets a row here once the course's plan is confirmed, because its
// problems are sorted by the course's concepts, and is then read: one call for a file of ordinary length, one for each part of a
// long one (file-reader.ts). Each part's problems are saved as soon as that part is read, so a read that stops keeps what it has
// and carries on from the next part.
//
// A read follows the user's own act (they gave the file, or sorted it), so it runs past the usage stop (PD-33). A failed call shows
// with a button that reads the file again and is never started again by itself; an app closed during a read shows it as stopped. A
// file whose problems are in the bank is offered to the plan: the settings say "Plan practice again" (the plan has not seen it), and
// a plan waiting for the yes shows the file with a tick box. The tick and the use "problems" are one thing: taking the use away
// unticks the file, so no new ladder picks its problems, and the problems and the learner's attempts stay.
//
// When no file is left to read, the solutions whose problem was not clear are decided in one call for each course (solution-check.ts). It
// asks the user nothing. If that call does not work out, the solutions wait for the next file or the next start of the app.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { learnerContext } from "../learner.ts";
import { planRow } from "../librarian/state.ts";
import { materialRows, usesInForce } from "../materials/uses.ts";
import { renderPages } from "../sources/render-pages.ts";
import { SourceStore } from "../sources/store.ts";
import { copyKey } from "../../shared/locate-quote.ts";
import { mayRead } from "../../shared/materials.ts";
import type { PracticeResult } from "../../shared/practice.ts";
import { partsOf, problemsOf, runFileRead, type ReadProblem } from "./file-reader.ts";
import { runSolutionCheck, type DoubtfulPair } from "./solution-check.ts";
import { resolveSetting } from "../calls/settings.ts";
import { failureText, programErrorText } from "../calls/failure.ts";
import {
  askSolution,
  attachSolution,
  bankOfFile,
  fileSourceById,
  fileSourcesOf,
  insertFileSource,
  keepSolution,
  keptSolutions,
  matchKept,
  saveFileProblems,
  setFigureFile,
  setFileStatus,
  setFileTicked,
  setKeptState,
  setReadParts,
  subjectsWithDoubts,
  unfinishedFiles,
  unsolvedProblems,
  type FileSourceRow,
} from "./files-store.ts";
import { saveBankFigure } from "./images.ts";
import { bankOf, courseConcepts, practiceWanted, touchSettings, type BankRow } from "./store.ts";

export interface PracticeFilesOptions {
  db: StudyDb;
  studyDir: string;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  usage?: PlanUsage;
  /** Called after what the window shows has changed. */
  onChange?: () => void;
}

export class PracticeFiles {
  private readonly o: PracticeFilesOptions;
  private readonly clock: Clock;
  private readonly store: SourceStore;
  /** The rows whose read is queued or running, so none is queued twice. */
  private readonly queued = new Set<number>();
  /** For a long file being read: the part being read and how many there are, by the file's row. */
  private readonly parts = new Map<number, { at: number; of: number }>();
  private tail: Promise<void> = Promise.resolve();

  constructor(options: PracticeFilesOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    this.store = new SourceStore(options.studyDir, this.clock);
  }

  /** At the app's start: a file that was being read when the app closed is shown as stopped, with its button (a call can take long, so it is not started again by itself). */
  start(): void {
    for (const f of unfinishedFiles(this.o.db)) setFileStatus(this.o.db, f.id, { status: "failed", note: "The app was closed while this file was being read, so it stopped." }, this.clock);
    this.tail = this.tail.then(() => this.decideSolutions());
    this.changed();
  }

  /** Resolves when every read queued so far is done (tests wait on this). */
  idle(): Promise<void> {
    return this.tail;
  }

  /** Resolves when no read is queued or running any more, the ones queued while it waited included. */
  async whenIdle(): Promise<void> {
    let seen: Promise<void>;
    do {
      seen = this.tail;
      await seen;
    } while (seen !== this.tail);
  }

  private changed(): void {
    this.o.onChange?.();
  }

  private callDeps(): CallDeps {
    return { ...this.o.call, db: this.o.db, clock: this.clock, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) };
  }

  /** The saved text of a file, for the screens that show it and the tests. */
  text(fileId: string): string | null {
    return this.store.text(fileId);
  }

  /** True while any file of the subject waits to be read or is being read: a plan made now would not see it. */
  busy(subject: string): boolean {
    return unfinishedFiles(this.o.db).some((f) => f.subject === subject);
  }

  /** For a long file being read: the part being read and how many there are; null otherwise. */
  partOf(rowId: number): { at: number; of: number } | null {
    return this.parts.get(rowId) ?? null;
  }

  /**
   * Brings a course's rows in step with its files' uses, and reads what waits. A file that newly serves Practice gets its row;
   * the tick of each row follows the use "problems"; a row that waited for a file that no longer serves Practice goes. Before the
   * course's plan is confirmed nothing is read and no row is made, since there are no concepts to sort problems by: the yes calls
   * this again. Nothing is read either for a course whose Practice the user switched off: setting Practice up calls this again.
   */
  syncCourse(subject: string): void {
    const db = this.o.db;
    const uses = materialRows(db, subject);
    const rows = new Map(fileSourcesOf(db, subject).map((f) => [f.fileId, f]));
    const approved = planRow(db, subject)?.status === "approved" && practiceWanted(db, subject);
    for (const record of this.store.forSubject(subject)) {
      if (record.kind !== "yours") continue;
      const now = usesInForce(uses.get(record.id) ?? null);
      const serves = mayRead(now, "problems");
      const row = rows.get(record.id);
      if (row === undefined) {
        // A file the app keeps and cannot read has no problems to give.
        if (!serves || !approved || record.unread === true) continue;
        const id = insertFileSource(db, subject, { fileId: record.id, fileName: record.fileName ?? record.title, title: record.title }, this.clock);
        setFileTicked(db, subject, id, now.includes("problems"));
        logEvent(db, "practice_file_taken", { subject, source: record.id, file: record.fileName ?? record.title }, this.clock);
      } else if (!serves && row.status === "waiting" && row.readParts === 0 && !this.queued.has(row.id)) {
        db.prepare("DELETE FROM practice_files WHERE source_id = ? AND subject_code = ?").run(row.id, subject);
      } else {
        setFileTicked(db, subject, row.id, now.includes("problems"));
      }
    }
    if (approved) for (const row of fileSourcesOf(db, subject)) if (row.status === "waiting") this.queue(subject, row.id);
    this.changed();
  }

  /** Reads a file again after its read did not work out; a long file carries on from the part that failed. */
  readAgain(subject: string, id: number): PracticeResult {
    const file = fileSourceById(this.o.db, subject, id);
    if (file === null) return { ok: false, reason: "That file is not one of this course's files that hold problems." };
    if (file.status !== "failed") return { ok: false, reason: "That file is being read, or was read." };
    setFileStatus(this.o.db, id, { status: "waiting" }, this.clock);
    this.changed();
    this.queue(subject, id);
    return { ok: true };
  }

  readAllAgain(subject: string): PracticeResult {
    for (const file of fileSourcesOf(this.o.db, subject)) {
      if (file.status === "failed") this.readAgain(subject, file.id);
    }
    return { ok: true };
  }

  private queue(subject: string, id: number): void {
    if (this.queued.has(id)) return;
    this.queued.add(id);
    this.tail = this.tail
      .then(() => this.readFile(subject, id))
      .finally(() => void this.queued.delete(id))
      .then(() => (this.queued.size === 0 ? this.decideSolutions() : undefined));
  }

  /** Has the solutions decided that the reading calls were not sure of, one call for each course that has any. What goes wrong leaves them waiting. */
  private async decideSolutions(): Promise<void> {
    try {
      for (const subject of subjectsWithDoubts(this.o.db)) await this.decideFor(subject);
    } catch (e) {
      try {
        logEvent(this.o.db, "kept_solutions_check_failed", { outcome: "program_error", reason: e instanceof Error ? e.message : String(e) }, this.clock);
      } catch (inner) {
        // The app is closing and the database is already shut.
        void inner;
      }
    }
  }

  private async decideFor(subject: string): Promise<void> {
    const db = this.o.db;
    const bank = new Map(bankOf(db, subject).map((b) => [b.key, b]));
    const nameOf = (id: number | null): string => (id === null ? null : fileSourceById(db, subject, id)?.fileName) ?? "a file of the course";
    const pairs: (DoubtfulPair & { key: string })[] = [];
    for (const k of keptSolutions(db, subject, "ask")) {
      const problem = k.bankKey === null ? undefined : bank.get(k.bankKey);
      // Its problem has gone, or has another solution by now: it waits for another problem.
      if (problem === undefined || problem.solution !== null) setKeptState(db, k.id, "kept");
      else pairs.push({ id: k.id, key: problem.key, problem: { title: problem.title, statement: problem.statement ?? problem.summary, file: nameOf(problem.sourceId), needsFigure: problem.needsFigure }, solution: { text: k.solution, label: k.label, file: nameOf(k.sourceId) } });
    }
    const info = learnerContext(db)?.subjects.find((s) => s.code === subject);
    if (pairs.length === 0 || info === undefined) return;
    if ((await this.o.usage?.stopFor(resolveSetting(db, "problem_reader").model)) != null) return;
    const result = await runSolutionCheck({ call: this.callDeps() }, info.name, pairs);
    if (!result.ok) {
      logEvent(db, "kept_solutions_check_failed", { subject, outcome: result.outcome, reason: result.reason, callId: result.callId }, this.clock);
      return;
    }
    const keyOf = new Map(pairs.map((p) => [p.id, p.key]));
    for (const { pair, why, answers } of result.value.pairs) {
      const key = keyOf.get(pair) as string;
      const matched = answers && attachSolution(db, subject, key, pairs.find((p) => p.id === pair)!.solution.text);
      // One that does not answer this problem goes on waiting: a later file may bring the problem it does answer.
      setKeptState(db, pair, matched ? "matched" : "kept", matched ? key : null);
      logEvent(db, "kept_solution_decided", { subject, id: pair, problem: key, answers, why, callId: result.callId }, this.clock);
    }
    this.changed();
  }

  /** The calls that read one file into bank problems, part by part, and what follows from each. */
  private async readFile(subject: string, rowId: number): Promise<void> {
    const db = this.o.db;
    const row = fileSourceById(db, subject, rowId);
    if (row === null) return;
    try {
      if (!mayRead(usesInForce(materialRows(db, subject).get(row.fileId) ?? null), "problems")) {
        const other = db.prepare("SELECT subject_code FROM practice_files WHERE source_id = ?").all(rowId)
          .map((f) => String(f.subject_code)).find((code) => mayRead(usesInForce(materialRows(db, code).get(row.fileId) ?? null), "problems"));
        if (other) return this.readFile(other, rowId);
        if (row.readParts === 0) db.prepare("DELETE FROM practice_files WHERE source_id = ?").run(rowId);
        else setFileStatus(db, rowId, { status: "failed", note: "Reading stopped when this file was marked as not used." }, this.clock);
        return;
      }
      setFileStatus(db, rowId, { status: "reading" }, this.clock);
      this.changed();
      const info = learnerContext(db)?.subjects.find((s) => s.code === subject);
      const text = this.store.text(row.fileId);
      if (info === undefined || text === null) throw new Error(info === undefined ? `no subject ${subject}` : `the saved file ${row.fileId} is gone`);
      const pdf = this.store.record(row.fileId, subject)?.contentType === "application/pdf";
      const parts = partsOf(text);
      const long = parts.length > 1;
      let found = 0;
      let solutions = 0;
      let missing = 0;
      for (let i = row.readParts; i < parts.length; i++) {
        if (long) {
          this.parts.set(rowId, { at: i + 1, of: parts.length });
          this.changed();
        }
        const kept = keptSolutions(db, subject, "kept").map((k) => ({ ...k, fileName: fileSourceById(db, subject, k.sourceId)?.fileName ?? "an earlier file" }));
        const have = bankOfFile(db, subject, rowId);
        const result = await runFileRead(
          { call: this.callDeps() },
          {
            subject: info,
            concepts: courseConcepts(db, subject),
            file: { name: row.fileName, title: row.title, text, pdf },
            unsolved: unsolvedProblems(db, subject),
            kept,
            ...(long ? { part: { at: i + 1, of: parts.length, part: parts[i] as (typeof parts)[number], found: have.map((b) => b.title) } } : {}),
          },
        );
        if (!result.ok) {
          const keptSoFar = long && i > 0 ? ` Parts 1 to ${i} of ${parts.length} are read and kept; Read again carries on from part ${i + 1}.` : "";
          setFileStatus(db, rowId, { status: "failed", note: failureText(result, "Reading this file") + keptSoFar, callId: result.callId }, this.clock);
          logEvent(db, "practice_file_failed", { subject, file: row.fileName, outcome: result.outcome, reason: result.reason, callId: result.callId, part: i + 1, parts: parts.length }, this.clock);
          return;
        }
        // A part starts a little before the end of the part before it, so a problem may come twice: the second copy is left out.
        const known = new Set(have.map((b) => copyKey(b.statement ?? "")));
        const fresh: ReadProblem[] = problemsOf(result.value, text, pdf, parts[i]).filter((p) => !known.has(copyKey(p.statement)));
        db.exec("BEGIN");
        let saved: BankRow[];
        try {
          saved = saveFileProblems(db, subject, row, fresh, this.clock);
          // The bank may have given a problem another key than the answer's, when the key was taken.
          const bankKey = new Map(fresh.map((p, n) => [p.key, saved[n]?.key ?? p.key]));
          for (const s of result.value.solutions) {
            if (s.sure === false) askSolution(db, subject, rowId, { label: "", about: bankOf(db, subject).find((b) => b.key === s.problem)?.summary ?? "", solution: s.solution }, s.problem, this.clock);
            else if (attachSolution(db, subject, s.problem, s.solution)) solutions += 1;
          }
          for (const s of result.value.keptSolutions ?? []) keepSolution(db, subject, rowId, s, this.clock);
          for (const m of result.value.keptMatches ?? []) {
            const solution = kept.find((k) => k.id === m.kept);
            const key = bankKey.get(m.problem);
            if (solution !== undefined && key !== undefined) matchKept(db, subject, solution, key, m.sure);
          }
          setReadParts(db, rowId, i + 1);
          setFileStatus(db, rowId, { status: "reading", callId: result.callId, ...(i === 0 ? { offers: result.value.summary } : {}) }, this.clock);
          db.exec("COMMIT");
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
        found += fresh.length;
        // The pictures of the pages that hold a figure are kept after the problems are saved: a picture that cannot be made leaves the
        // problem without one, and the problem is then used only as a model for new problems.
        missing += await this.keepFigures(row, fresh.map((p, n) => ({ figurePage: p.figurePage, bankId: saved[n]?.id ?? null })));
      }
      const note = missing > 0 ? `${missing} figure${missing === 1 ? "" : "s"} could not be kept, so ${missing === 1 ? "that problem is" : "those problems are"} used only as a model for new problems.` : null;
      setFileStatus(db, rowId, { status: "read", note }, this.clock);
      touchSettings(db, subject, this.clock);
      logEvent(db, "practice_file_read", { subject, file: row.fileName, problems: found, solutions, parts: parts.length }, this.clock);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      try {
        setFileStatus(db, rowId, { status: "failed", note: programErrorText(e, "Reading this file") }, this.clock);
        logEvent(db, "practice_file_failed", { subject, outcome: "program_error", reason }, this.clock);
      } catch (inner) {
        // The app is closing and the database may already be shut; the row is repaired at the next start.
        void inner;
      }
    } finally {
      this.parts.delete(rowId);
      this.changed();
    }
  }

  /** Draws and keeps the page of each problem that needs a figure. Returns how many could not be kept. */
  private async keepFigures(row: FileSourceRow, wanted: { figurePage: number | null; bankId: number | null }[]): Promise<number> {
    const needed = wanted.filter((w): w is { figurePage: number; bankId: number } => w.figurePage !== null && w.bankId !== null);
    if (needed.length === 0) return 0;
    const bytes = this.store.original(row.fileId);
    const pages = [...new Set(needed.map((w) => w.figurePage))];
    const drawn = new Map<number, Uint8Array>();
    if (bytes !== null) {
      try {
        const images = await renderPages(bytes, pages);
        pages.forEach((p, i) => {
          const image = images[i];
          if (image !== undefined) drawn.set(p, image.data);
        });
      } catch (e) {
        logEvent(this.o.db, "practice_file_figures_failed", { file: row.fileName, error: e instanceof Error ? e.message : String(e) }, this.clock);
      }
    }
    let missing = 0;
    for (const w of needed) {
      const picture = drawn.get(w.figurePage);
      if (picture === undefined) missing += 1;
      else setFigureFile(this.o.db, w.bankId, saveBankFigure(this.o.studyDir, w.bankId, picture));
    }
    return missing;
  }
}
