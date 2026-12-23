// Reads what a practice schedule covers in one course (schedule-covers.ts asks it for each of the schedule's courses): the user's words,
// and the topic sheet when one is picked, against the course's skills. The answer is ticks; nothing is saved here. The topic sheet is one
// of a course's own files (its Materials), so the text the app saved from it is used and no file is read here.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { skillSections } from "../librarian/sections.ts";
import { conceptRows } from "../librarian/state.ts";
import { learnerContext } from "../learner.ts";
import { failureText } from "../calls/failure.ts";
import type { SourceStore } from "../sources/store.ts";
import type { SubjectScope } from "../../shared/goal-scope.ts";
import { runScopeRead, scopeOfAnswer } from "./scope-reader.ts";

/** The topic sheet: one of the course's own files, by its name and the text the app saved from it. */
export interface DescribeSheet {
  name: string;
  text: string;
}

export type DescribeScopeResult =
  | {
      ok: true;
      scope: SubjectScope;
      /** One plain line on what the test covers, as the model read it. */
      summary: string;
      /** What the description names that the course does not have, in the user's own words; empty when everything matched. */
      notInCourse: string[];
      /** The titles of concepts it names that the course only explains. */
      onlyExplained: string[];
    }
  | { ok: false; reason: string };

export interface DescribeDeps {
  db: StudyDb;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  usage?: PlanUsage;
  /** The saved sources: with them each concept is given the paths of the files its passages come from, so "only Part 4" can match the learner's folders. */
  sources?: SourceStore;
}

/**
 * For each concept of a subject's plan, the paths (inside the zips or folders the learner gave) of the files its passages rest on, each once, in the
 * order the passages name them. A passage of a file given alone, or of a web page, has no path and adds nothing.
 */
export function filePathsOfConcepts(db: StudyDb, sources: SourceStore, subject: string): Map<string, string[]> {
  const paths = new Map<string, string[]>();
  for (const c of conceptRows(db, subject)) {
    const own = [...new Set(c.entry.passages.flatMap((p) => sources.record(p.source, subject)?.path ?? []))];
    if (own.length > 0) paths.set(c.key, own);
  }
  return paths;
}

export interface DescribeRequest {
  subject: string;
  text: string;
  /** The topic sheet the user picked, or null. */
  file: DescribeSheet | null;
}

/** Reads what a test covers against one course's skills. A refusal is an answer with its reason in plain words. */
export async function describeScope(deps: DescribeDeps, request: DescribeRequest): Promise<DescribeScopeResult> {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const subject = learnerContext(db)?.subjects.find((s) => s.code === request.subject);
  if (subject === undefined) return { ok: false, reason: "That course is not there any more." };
  const { sections, explained } = skillSections(db, subject.code);
  if (sections.length === 0) return { ok: false, reason: `${subject.name} has no skill to practise.` };
  const { file } = request;
  if (request.text.trim() === "" && file === null) return { ok: false, reason: "Type what the test covers, or pick the file your teacher handed out." };

  const callDeps: CallDeps = { ...deps.call, db, clock, ...(deps.usage === undefined ? {} : { usage: deps.usage }) };

  const ideas = new Map(conceptRows(db, subject.code).map((c) => [c.key, c.entry.idea]));
  const paths = deps.sources === undefined ? new Map<string, string[]>() : filePathsOfConcepts(db, deps.sources, subject.code);
  const result = await runScopeRead(
    { call: callDeps },
    {
      subject,
      sections: sections.map((s) => ({ title: s.title, concepts: s.concepts.map((c) => ({ ...c, idea: ideas.get(c.key) ?? "", paths: paths.get(c.key) ?? [] })) })),
      explained,
      description: request.text,
      file,
    },
  );
  if (!result.ok) {
    logEvent(db, "goal_scope_failed", { subject: subject.code, outcome: result.outcome, callId: result.callId }, clock);
    return { ok: false, reason: failureText(result, "Reading what it covers") };
  }
  const scope = scopeOfAnswer(result.value, sections);
  // The words and the file are the user's own and are not logged: the log keeps what was done.
  logEvent(db, "goal_scope_described", { subject: subject.code, file: file !== null, sections: scope.sections.length, concepts: scope.ticked.length, leftOut: scope.unticked.length, callId: result.callId }, clock);
  return { ok: true, scope, summary: result.value.summary.trim(), notInCourse: result.value.notInCourse.map((t) => t.trim()).filter((t) => t !== ""), onlyExplained: explained.filter((c) => result.value.onlyExplained.includes(c.key)).map((c) => c.title) };
}
