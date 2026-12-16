// One-time backfill of the "whyHere" line (SN-2) for the rows of plans made before lenses existed. For each
// subject that has such rows it makes one model call on the course planner's job (its model and effort from
// Settings, else the job table) and gives the model what the planner had: the course's name, the learner's
// goals and About me, and for each concept its title, idea, depth and the reason for the depth. The model
// returns one line for each concept; code checks the lines (every concept once, none blank), and the call layer
// sends a refused answer back once with the problems listed, as it does for the planners. If the second answer
// is refused too, nothing is changed for that subject.
//
// A line is merged into the row's `entry` JSON and nothing else about the row changes (not its status, depth or
// updated_at). A row that already has a line is never touched, so a second run writes nothing and, when no row
// is missing a line, makes no call. All of a subject's writes happen in one transaction.
// scripts/backfill-why-here.ts is a thin wrapper that reads the command line and prints.
import { runModelCall, type CallDeps } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import { resolveSetting } from "../calls/settings.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import * as z from "zod/v4";
import type { StudyDb } from "../db.ts";
import { learnerContext } from "../learner.ts";
import { studyDayOf } from "../study-day.ts";
import { WHY_HERE_RULE } from "./library-index.ts";
import { WHY_HERE_DESCRIPTION, whyHereSchema } from "./plan.ts";
import { conceptRows, type ConceptRow } from "./state.ts";
import { goalLines, type PromptGoal } from "./sifting.ts";

/** The job whose model and effort the backfill uses: the same kind of work as planning, and the user's choice for it holds. */
export const BACKFILL_JOB = "course_planner";

const SYSTEM = `You are the course planner of a personal study app. A course was planned before the app gave each concept a "whyHere" line, so its concepts have none. You write the missing lines now, for concepts that are already planned: you do not plan, add, drop or change anything else.

What a whyHere line is. ${WHY_HERE_RULE} As the planner's own instructions put it for the field: ${WHY_HERE_DESCRIPTION}

How you write them:
- Write each line from the concept's idea, its depth and the reason given for the depth, and from the learner's goals and what they said about themselves. The line says why this idea matters in this course, for this learner.
- Write to the learner, as "you", in plain words, in one sentence.
- Do not repeat the depth reason word for word, and do not name another concept by its key.
- Give exactly one line for each concept the request lists as needing one, and use its key exactly as written. Give none for a concept that the request shows only as context.
- Give the finished lines by calling the output tool.`;

/** A subject's rows split by whether they have a line: the ones the backfill writes for, and the ones already done (shown as context). */
export interface SubjectRows {
  need: ConceptRow[];
  have: ConceptRow[];
}

const hasLine = (row: ConceptRow): boolean => typeof row.entry.whyHere === "string" && row.entry.whyHere.trim() !== "";

/** A subject's rows that are not dropped, split by whether they already have a whyHere line. */
export function rowsOf(db: StudyDb, subject: string): SubjectRows {
  const live = conceptRows(db, subject).filter((r) => r.status !== "dropped");
  return { need: live.filter((r) => !hasLine(r)), have: live.filter(hasLine) };
}

/** The request for one subject: the learner's lines as the course planner gets them, then the concepts. */
export function backfillPrompt(input: {
  subjectName: string;
  subject: string;
  aboutMe: string;
  goals: readonly PromptGoal[];
  today: string;
  rows: SubjectRows;
}): string {
  const { rows } = input;
  const lines: string[] = [];
  lines.push(`Write the whyHere line for each concept of the ${input.subjectName} course (subject code ${input.subject}) that has none.`);
  lines.push("");
  lines.push("The learner, in their own words (About me):");
  lines.push(input.aboutMe.trim() === "" ? "(They wrote nothing; assume an adult who is new to this subject.)" : input.aboutMe.trim());
  lines.push("");
  lines.push(...goalLines(input.goals, input.today));
  lines.push("The goals are the learner's own: the course was planned for what they want from this subject.");
  lines.push("");
  lines.push(`The ${rows.need.length} concepts that need a line, in the course's teaching order. Give one line for each, with its key exactly as written:`);
  for (const r of rows.need) {
    lines.push(`- key: ${r.key}`, `  title: ${r.title}`, `  idea: ${r.entry.idea}`, `  depth: ${r.depth}`, `  why that depth: ${r.depthReason}`);
  }
  if (rows.have.length > 0) {
    lines.push("", "Concepts of this course that already have a line. They are context only: give no line for them.");
    for (const r of rows.have) lines.push(`- ${r.key}: ${r.title}. Its line: ${(r.entry.whyHere ?? "").trim()}`);
  }
  return lines.join("\n");
}

const linesSchema = z.object({
  lines: z
    .array(
      z.object({
        key: z.string().min(1).describe("The concept's key, exactly as the request gives it."),
        whyHere: whyHereSchema,
      }),
    )
    .describe("One entry for each concept the request lists as needing a line, none for the others."),
});

export type WhyHereLines = z.infer<typeof linesSchema>;

/** What is wrong with the model's lines against the keys asked for; one plain sentence per problem, none when they are right. */
export function lineProblems(answer: WhyHereLines, keys: readonly string[]): string[] {
  const problems: string[] = [];
  const asked = new Set(keys);
  const seen = new Map<string, number>();
  for (const l of answer.lines) seen.set(l.key, (seen.get(l.key) ?? 0) + 1);
  const missing = keys.filter((k) => !seen.has(k));
  if (missing.length > 0) problems.push(`These concepts have no line: ${missing.join(", ")}. Give one line for every concept listed.`);
  const repeated = [...seen].filter(([, n]) => n > 1).map(([k, n]) => `${k} (${n} times)`);
  if (repeated.length > 0) problems.push(`These keys appear more than once: ${repeated.join(", ")}. Give each concept exactly one line.`);
  const unknown = [...seen.keys()].filter((k) => !asked.has(k));
  if (unknown.length > 0) problems.push(`These keys are not among the concepts that need a line: ${unknown.join(", ")}. Use only the keys listed, written exactly as given.`);
  const blank = answer.lines.filter((l) => l.whyHere.trim() === "").map((l) => l.key);
  if (blank.length > 0) problems.push(`These concepts have an empty line: ${[...new Set(blank)].join(", ")}. Write a sentence for each.`);
  return problems;
}

/** The result of a subject whose call gave lines: written, or only given in a dry run. */
interface GivenLines {
  subject: string;
  name: string;
  /** The lines the model gave, in the course's order, with the concept's title; the ones written (or that a dry run would write). */
  lines: { key: string; title: string; whyHere: string }[];
  /** How many rows were written (0 in a dry run). */
  written: number;
  /** Rows the model gave a line for that gained one meanwhile (the app or the user) or were dropped; they are left alone. */
  skipped: number;
  callId: number;
}

/** A subject whose call did not give usable lines, or was not started: nothing was changed for it. */
interface NotDone {
  subject: string;
  name: string;
  reason: string;
  callId: number | null;
}

/** One subject's result. */
export type SubjectResult =
  | ({ status: "written" } & GivenLines)
  | ({ status: "dry-run" } & GivenLines)
  | { subject: string; name: string; status: "nothing-to-do"; alreadyHave: number }
  /** The answer was refused twice by the code checks. */
  | ({ status: "refused" } & NotDone)
  /** The call failed (a limit, a sign-in problem, a timeout, an error). */
  | ({ status: "failed" } & NotDone)
  /** The usage stop held the subject back; no call was made. */
  | ({ status: "held" } & NotDone);

export interface BackfillOptions {
  /** Makes the calls and reports the lines without writing them. */
  dryRun: boolean;
  /** Only this subject; without it, every subject that has plan rows. */
  subject?: string;
}

export interface BackfillDeps {
  db: StudyDb;
  /** The call layer's dependencies (a test passes a fake model); `db` is taken from the deps above. */
  call?: Omit<CallDeps, "db">;
  /** The user's plan usage. With it, a subject is not started while a usage window is at or over the user's percent (plan-usage.ts). */
  usage?: PlanUsage;
  /** Told each subject's result as soon as it is known, so a long run shows progress. */
  onResult?: (result: SubjectResult) => void;
}

export class BackfillRefused extends Error {}

/** The subjects that have plan rows, in the user's order, with their names. */
function subjectsWithRows(db: StudyDb): { code: string; name: string }[] {
  return db
    .prepare("SELECT s.code, s.name FROM subjects s WHERE EXISTS (SELECT 1 FROM plan_concepts pc WHERE pc.subject_code = s.code) ORDER BY s.position")
    .all() as { code: string; name: string }[];
}

/**
 * Merges each line into its row's entry, all in one transaction. A row that gained a line since it was read, or was
 * dropped, is left alone. Returns how many rows were written and how many were left alone.
 */
function writeLines(db: StudyDb, subject: string, lines: readonly { key: string; whyHere: string }[]): { written: number; skipped: number } {
  const read = db.prepare("SELECT entry, status FROM plan_concepts WHERE subject_code = ? AND key = ?");
  const write = db.prepare("UPDATE plan_concepts SET entry = ? WHERE subject_code = ? AND key = ?");
  let written = 0;
  let skipped = 0;
  // IMMEDIATE takes the write lock first, so no other writer changes a row between the read and the write.
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const l of lines) {
      const row = read.get(subject, l.key) as { entry: string; status: string } | undefined;
      if (row === undefined || row.status === "dropped") {
        skipped += 1;
        continue;
      }
      const entry = JSON.parse(row.entry) as { whyHere?: unknown };
      if (typeof entry.whyHere === "string" && entry.whyHere.trim() !== "") {
        skipped += 1;
        continue;
      }
      write.run(JSON.stringify({ ...entry, whyHere: l.whyHere }), subject, l.key);
      written += 1;
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { written, skipped };
}

/**
 * Backfills the whyHere lines of every subject that has plan rows (or one subject). Never throws for a model or
 * usage problem: it reports the subject as refused, failed or held, and stops after a failure that would hit
 * every subject too (a usage stop, a limit, a sign-in problem, a timeout); the subjects before it stay written.
 */
export async function backfillWhyHere(deps: BackfillDeps, options: BackfillOptions): Promise<SubjectResult[]> {
  const { db } = deps;
  const learner = learnerContext(db);
  if (learner === null) throw new BackfillRefused("The first run is not done in this study folder: there is no About me and no goals yet.");
  const all = subjectsWithRows(db);
  const chosen = options.subject === undefined ? all : all.filter((s) => s.code === options.subject);
  if (chosen.length === 0) {
    throw new BackfillRefused(options.subject === undefined ? "No subject has plan rows." : `The subject "${options.subject}" has no plan rows. Subjects with plan rows: ${all.map((s) => s.code).join(", ") || "none"}.`);
  }
  const goals = learner.goals.map((g) => ({ name: g.name, description: g.description, dueDate: g.dueDate }));
  const results: SubjectResult[] = [];
  const report = (r: SubjectResult): void => {
    results.push(r);
    deps.onResult?.(r);
  };

  for (const s of chosen) {
    const rows = rowsOf(db, s.code);
    if (rows.need.length === 0) {
      report({ subject: s.code, name: s.name, status: "nothing-to-do", alreadyHave: rows.have.length });
      continue;
    }
    // The usage stop of the call layer's callers: no new Claude job starts while a window is at or over the user's percent.
    const stop = deps.usage === undefined ? null : await deps.usage.stopFor(resolveSetting(db, BACKFILL_JOB).model);
    if (stop !== null && deps.usage !== undefined) {
      report({ subject: s.code, name: s.name, status: "held", reason: deps.usage.describe(stop, "lesson"), callId: null });
      break;
    }
    const keys = rows.need.map((r) => r.key);
    const shape = defineShape({
      name: "give_why_here_lines",
      description: "Give one whyHere line for each concept that needs one.",
      schema: linesSchema,
      extraChecks: (answer) => lineProblems(answer, keys),
    });
    const result = await runModelCall(
      { ...deps.call, db, ...(deps.usage === undefined ? {} : { usage: deps.usage }) },
      {
        job: BACKFILL_JOB,
        system: SYSTEM,
        prompt: backfillPrompt({ subjectName: s.name, subject: s.code, aboutMe: learner.aboutMe, goals, today: studyDayOf(new Date()), rows }),
        shape,
      },
    );
    if (!result.ok) {
      const refused = result.outcome === "refused_shape" || result.outcome === "declined";
      report({ subject: s.code, name: s.name, status: refused ? "refused" : "failed", reason: result.reason, callId: result.callId });
      // A refused or declined answer is this subject's own problem; any other failure (a limit, a sign-in problem, a timeout) would hit the next subject too.
      if (!refused) break;
      continue;
    }
    const byKey = new Map(result.value.lines.map((l) => [l.key, l.whyHere.trim()]));
    const lines = rows.need.map((r) => ({ key: r.key, title: r.title, whyHere: byKey.get(r.key) as string }));
    if (options.dryRun) {
      report({ subject: s.code, name: s.name, status: "dry-run", lines, written: 0, skipped: 0, callId: result.callId });
      continue;
    }
    const { written, skipped } = writeLines(db, s.code, lines);
    report({ subject: s.code, name: s.name, status: "written", lines, written, skipped, callId: result.callId });
  }
  return results;
}
