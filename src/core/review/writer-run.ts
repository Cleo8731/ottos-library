// A test run of the Review question writer (RD-58, step 1): for each concept and each model it
// writes one question and saves everything about it, so questions from different models can be
// compared. The command-line script `scripts/review-writer-run.ts` is a thin wrapper; the work is
// here so a test can run it with a fake model.
//
// The study folder is never worked on: the run copies it into a new temporary folder first and
// opens only the copy (the copy is mandatory, never optional). Nothing is written to the study
// folder, and the output folder may not be inside it.
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import * as z from "zod/v4";
import { DB_FILE_NAME, openDbFile } from "../db.ts";
import { studyDirPath } from "../study-folder.ts";
import { MIGRATIONS } from "../migrations.ts";
import { saveSetting } from "../calls/settings.ts";
import type { CallDeps } from "../calls/call.ts";
import { NoteStore } from "../notes/store.ts";
import type { ReviewRunFile, ReviewWriterInput, WrittenReviewQuestion } from "../../shared/review.ts";
import { LURE_KINDS } from "../../shared/lesson.ts";
import { writeReviewQuestion } from "./questions.ts";
import { sourceAccessFor } from "./question-service.ts";
import { gatherWriterInput } from "./writer-input.ts";

/** The user's real study folder: the app's default, whatever the environment says. A run never opens it. */
export function realStudyFolder(): string {
  return studyDirPath({});
}

/** Whether `inner` is `outer` or inside it (both resolved; the comparison ignores letter case, as Windows paths do). */
function isInside(inner: string, outer: string): boolean {
  const rel = relative(resolve(outer).toLowerCase(), resolve(inner).toLowerCase());
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Stops a run that would work on a study folder itself: the folder worked on must be neither the study
 * folder named, nor the user's real one, nor inside either. A run that passes has a copy.
 */
export function assertWorkingCopy(workDir: string, studyDir: string): void {
  for (const protectedDir of [studyDir, realStudyFolder()]) {
    if (isInside(workDir, protectedDir) || isInside(protectedDir, workDir)) {
      throw new Error(`Refusing to work on ${resolve(workDir)}: it is, or holds, the study folder ${resolve(protectedDir)}. A test run works only on a copy.`);
    }
  }
}

/** Copies the study folder into a new folder under `tempParent` and returns the copy's path. */
export function copyStudyFolder(studyDir: string, tempParent: string = tmpdir()): string {
  if (!existsSync(join(studyDir, DB_FILE_NAME))) throw new Error(`There is no ${DB_FILE_NAME} in ${resolve(studyDir)}: that is not a study folder.`);
  mkdirSync(tempParent, { recursive: true });
  const holder = mkdtempSync(join(tempParent, "otto-writer-run-"));
  const copy = join(holder, "study");
  try {
    assertWorkingCopy(copy, studyDir);
    // The database is copied with SQLite's own VACUUM INTO, from a read-only connection, so the
    // copy is one consistent snapshot even while the app has the study folder open; a plain file
    // copy of study.db and its -wal file could catch them mid-write.
    const dbFiles = new Set([DB_FILE_NAME, `${DB_FILE_NAME}-wal`, `${DB_FILE_NAME}-shm`].map((f) => resolve(studyDir, f).toLowerCase()));
    cpSync(studyDir, copy, { recursive: true, filter: (src) => !dbFiles.has(resolve(src).toLowerCase()) });
    // Opening the source can create its empty -wal and -shm side files; those this run created
    // are removed again, so the study folder is left exactly as it was.
    const sideFiles = [`${DB_FILE_NAME}-wal`, `${DB_FILE_NAME}-shm`].map((f) => join(studyDir, f));
    const sideBefore = sideFiles.map((f) => existsSync(f));
    const source = new DatabaseSync(join(studyDir, DB_FILE_NAME), { readOnly: true });
    try {
      source.exec(`VACUUM INTO '${join(copy, DB_FILE_NAME).replaceAll("'", "''")}'`);
    } finally {
      source.close();
      sideFiles.forEach((f, i) => {
        if (!sideBefore[i]) rmSync(f, { force: true });
      });
    }
  } catch (e) {
    rmSync(holder, { recursive: true, force: true });
    throw e;
  }
  return copy;
}

// ---- The input file ---------------------------------------------------------------------

const pastQuestion = z.strictObject({
  day: z.string(),
  format: z.enum(["pick", "select_all", "order", "match"]),
  kind: z.string().nullable(),
  grade: z.enum(["right", "wrong", "idk"]),
  stem: z.string(),
  key: z.string(),
  options: z.array(z.strictObject({ text: z.string(), right: z.boolean(), lure: z.enum(LURE_KINDS).optional(), error: z.string().optional() })),
  given: z.string().nullable(),
});

const runFileSchema = z.strictObject({
  models: z.array(z.strictObject({ id: z.string().min(1), effort: z.string().min(1) })).min(1),
  concepts: z
    .array(
      z.strictObject({
        note: z.string().min(1),
        history: z.array(pastQuestion).optional(),
        justTaught: z.strictObject({ win: z.string().optional(), taught: z.string(), text: z.string().optional(), practice: z.array(pastQuestion) }).optional(),
        assessment: z.strictObject({ date: z.string(), text: z.string() }).optional(),
      }),
    )
    .min(1),
});

/** Reads the input file's content; throws one plain sentence for each problem it finds. */
export function parseRunFile(raw: unknown): ReviewRunFile {
  const parsed = runFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`The input file is not right:\n${parsed.error.issues.map((i) => `- ${i.path.join(".") || "(top)"}: ${i.message}`).join("\n")}`);
  }
  return parsed.data as ReviewRunFile;
}

// ---- The run -------------------------------------------------------------------------------

/** What the call layer logged about one call, read back from the copy's model_calls table. */
export interface CallReading {
  callId: number;
  startedAt: string;
  endedAt: string;
  seconds: number;
  attempts: number;
  outcome: string;
  error: string | null;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

/** One saved file: one question by one model. */
export interface RunRecord {
  note: string;
  title: string;
  model: { id: string; effort: string };
  /** "passed_first_time", "passed_after_retry", or "failed" (refused twice, or the call failed). */
  checks: { result: "passed_first_time" | "passed_after_retry" | "failed"; /** The problems of each refused answer, first answer first. */ refusedProblems: string[][] };
  /** The question, or null when none was kept. */
  question: WrittenReviewQuestion | null;
  /** Why no question was kept. */
  failure: string | null;
  call: CallReading | null;
  /** The whole input the writer was given. */
  input: ReviewWriterInput;
}

export interface RunSummaryRow {
  file: string;
  note: string;
  title: string;
  model: string;
  effort: string;
  result: RunRecord["checks"]["result"];
  format: string | null;
  kind: string | null;
  seconds: number | null;
  outputTokens: number | null;
}

export interface RunSummary {
  startedAt: string;
  studyFolder: string;
  rows: RunSummaryRow[];
}

export interface RunOptions {
  /** The study folder to copy (never worked on itself). */
  study: string;
  input: ReviewRunFile;
  /** Where the files are written; may not be inside the study folder. */
  out: string;
  /** The call layer's own settings; a test passes a fake model query here. */
  call?: Omit<CallDeps, "db" | "clock">;
  /** Where the temporary copy goes; the system temp folder by default. */
  tempParent?: string;
  /** Keep the copy afterwards (for looking at it); by default it is deleted. */
  keepCopy?: boolean;
  log?: (line: string) => void;
}

function readCall(db: ReturnType<typeof openDbFile>, callId: number): CallReading {
  const r = db.prepare("SELECT * FROM model_calls WHERE id = ?").get(callId) as Record<string, string | number | null>;
  const started = Date.parse(String(r["started_at"]));
  const ended = Date.parse(String(r["ended_at"]));
  return {
    callId,
    startedAt: String(r["started_at"]),
    endedAt: String(r["ended_at"]),
    seconds: Math.round(((ended - started) / 1000) * 10) / 10,
    attempts: Number(r["attempts"]),
    outcome: String(r["outcome"]),
    error: r["error"] === null ? null : String(r["error"]),
    usage: { input: Number(r["input_tokens"]), output: Number(r["output_tokens"]), cacheRead: Number(r["cache_read_tokens"]), cacheWrite: Number(r["cache_write_tokens"]) },
  };
}

const fileName = (note: string, model: string): string => `${note}__${model.replace(/[^A-Za-z0-9._-]/g, "-")}.json`;

/** Writes one question for each concept and model, on a copy of the study folder, and saves the results in `out`. */
export async function runReviewWriterTest(options: RunOptions): Promise<RunSummary> {
  const log = options.log ?? ((): void => undefined);
  const study = resolve(options.study);
  const out = resolve(options.out);
  if (isInside(out, study) || isInside(study, out)) throw new Error(`The output folder ${out} must be separate from the study folder ${study}: a test run writes nothing to the study folder.`);
  if (isInside(out, realStudyFolder()) || isInside(realStudyFolder(), out)) throw new Error(`The output folder ${out} may not be, or hold, the real study folder.`);

  const copy = copyStudyFolder(study, options.tempParent);
  try {
    assertWorkingCopy(copy, study);
    mkdirSync(out, { recursive: true });
    const db = openDbFile(join(copy, DB_FILE_NAME), MIGRATIONS);
    try {
      const notes = await NoteStore.open(copy, db);
      // The models are checked first, so a typo in the file stops the run before any call.
      for (const m of options.input.models) saveSetting(db, "review_writer", m.id, m.effort);

      const summary: RunSummary = { startedAt: new Date().toISOString(), studyFolder: study, rows: [] };
      for (const concept of options.input.concepts) {
        const base = gatherWriterInput({ db, studyDir: copy, notes }, concept.note, { history: concept.history ?? [], ...(concept.assessment === undefined ? {} : { assessment: concept.assessment }) });
        if (base === null) throw new Error(`The note ${concept.note} is not in the study folder, or has no claims file yet.`);
        // A made-up finished lesson replaces the real one. Its win and "taught" line are given with every question, its practice only
        // when there is no history.
        const { justTaught: realLesson, ...rest } = base;
        const taught = concept.justTaught ?? realLesson;
        const input: ReviewWriterInput = {
          ...rest,
          ...(taught === undefined ? {} : { justTaught: { ...taught, practice: base.history.length === 0 ? taught.practice : [] } }),
        };

        for (const m of options.input.models) {
          saveSetting(db, "review_writer", m.id, m.effort);
          log(`${concept.note} (${input.concept.title}) with ${m.id} at ${m.effort} ...`);
          const result = await writeReviewQuestion({ ...options.call, db }, input, sourceAccessFor(copy, input));
          const reading = readCall(db, result.callId);
          const checks: RunRecord["checks"] = {
            result: !result.ok ? "failed" : result.refusals.length === 0 ? "passed_first_time" : "passed_after_retry",
            refusedProblems: result.refusals,
          };
          const record: RunRecord = {
            note: concept.note,
            title: input.concept.title,
            model: { id: m.id, effort: m.effort },
            checks,
            question: result.ok ? result.written : null,
            failure: result.ok ? null : result.message,
            call: reading,
            input,
          };
          const file = fileName(concept.note, m.id);
          writeFileSync(join(out, file), `${JSON.stringify(record, null, 2)}\n`, "utf8");
          const body = record.question?.question.body;
          summary.rows.push({
            file,
            note: concept.note,
            title: input.concept.title,
            model: m.id,
            effort: m.effort,
            result: checks.result,
            format: body?.format ?? null,
            kind: record.question?.question.kind ?? null,
            seconds: reading.seconds,
            outputTokens: reading.usage.output,
          });
          log(`  ${checks.result}${body === undefined ? "" : `, ${body.format}`}, ${reading.seconds} s`);
        }
      }
      writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
      writeFileSync(join(out, "summary.md"), summaryMarkdown(summary), "utf8");
      return summary;
    } finally {
      db.close();
    }
  } finally {
    if (options.keepCopy !== true) rmSync(join(copy, ".."), { recursive: true, force: true });
  }
}

function summaryMarkdown(s: RunSummary): string {
  const lines = [`# Review question writer: test run of ${s.startedAt}`, "", `Study folder copied: ${s.studyFolder}`, "", "| Concept | Model | Effort | Checks | Format | Kind | Seconds | Output tokens | File |", "|---|---|---|---|---|---|---|---|---|"];
  for (const r of s.rows) lines.push(`| ${r.note} ${r.title} | ${r.model} | ${r.effort} | ${r.result} | ${r.format ?? ""} | ${r.kind ?? ""} | ${r.seconds ?? ""} | ${r.outputTokens ?? ""} | ${r.file} |`);
  return `${lines.join("\n")}\n`;
}
