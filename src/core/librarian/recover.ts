// Recovering a plan the planner gave but the app refused, from the study record. A model call's
// last answer is kept in model_calls.output even when the call failed (call.ts). This takes such
// an answer for a subject's plan, runs it through the same repair as a refused plan is run
// through when it happens (repair.ts), and saves it as the subject's plan for the yes, as that
// repair would have. The script scripts/recover-plan.ts is a thin wrapper around it.
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { systemClock, type Clock } from "../clock.ts";
import { learnerContext } from "../learner.ts";
import type { NoteStore } from "../notes/store.ts";
import { ownPagesOf } from "../sources/own-pages.ts";
import { readableBy } from "../materials/uses.ts";
import type { SourceStore } from "../sources/store.ts";
import { importedCheckContext, importedSize } from "./imported.ts";
import { conceptsOf, importedPlanOf, importedPlanSchema, planSchema, taughtPlanOf, tidySections, withoutLostPassages } from "./plan.ts";
import { checkContext, planSize } from "./planner.ts";
import { repairedPlan } from "./repair.ts";
import { gapFileIds, noEdits, planRow, savePlanReady, updatePlan } from "./state.ts";
import type { CoursePlan } from "../../shared/courses.ts";

export interface RecoverDeps {
  db: StudyDb;
  notes: NoteStore;
  sources: SourceStore;
  clock?: Clock;
}

export type Recovered =
  | { ok: true; concepts: number; sections: number; additions: number; callId: number; problems: string[] }
  | { ok: false; reason: string };

const refuse = (reason: string): Recovered => ({ ok: false, reason });

/** Saves the answer kept in model call `callId` as the plan of `subject`, repaired, with status "ready". */
export function recoverPlan(deps: RecoverDeps, subject: string, callId: number): Recovered {
  const { db, sources } = deps;
  const row = planRow(db, subject);
  if (row === null) return refuse(`There is no plan for the subject "${subject}".`);
  if (row.status === "approved") return refuse(`The plan for "${subject}" was already approved, and its notes are being written from it. It is not replaced.`);
  if (row.status === "planning") return refuse(`The plan for "${subject}" is being made now. Close the app, or wait until it is done, and try again.`);

  const call = db.prepare("SELECT job, input, output FROM model_calls WHERE id = ?").get(callId) as { job: string; input: string; output: string | null } | undefined;
  if (call === undefined) return refuse(`The study record has no model call number ${callId}.`);
  if (call.job !== "course_planner") return refuse(`Model call ${callId} is a "${call.job}" call, not a course plan.`);
  if (!call.input.includes(`subject code ${subject})`)) return refuse(`Model call ${callId} was not made for the subject "${subject}".`);
  if (call.output === null) return refuse(`Model call ${callId} kept no answer.`);
  let answer: unknown;
  try {
    answer = JSON.parse(call.output);
  } catch {
    return refuse(`The answer kept in model call ${callId} is not a plan (it is not JSON).`);
  }

  const learner = learnerContext(db);
  const info = learner?.subjects.find((s) => s.code === subject);
  if (info === undefined) return refuse(`The study record has no subject "${subject}".`);
  if (info.mode === "collected") return refuse(`The subject "${subject}" only collects what you saved; it has no course plan.`);
  const imported = info.mode === "course";
  const parsed = (imported ? importedPlanSchema : planSchema).safeParse(answer);
  if (!parsed.success) {
    return refuse(`The answer kept in model call ${callId} does not have the shape of a plan: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}.`);
  }

  // The subject's own pages, in the order the planner is given them, as the Librarian plans from them.
  const own = ownPagesOf(sources, subject, gapFileIds(db, subject), readableBy(db, subject, "planner"));
  const index = deps.notes.list().map((n) => ({ id: n.id, title: n.title, terms: n.terms }));
  const ctx = imported ? importedCheckContext({ subject: info, index, size: importedSize(), pages: own }, sources) : checkContext({ subject: info, index, size: planSize(), ownPages: own }, sources);
  const plan = imported ? importedPlanOf(parsed.data as Parameters<typeof importedPlanOf>[0]) : taughtPlanOf(parsed.data as Parameters<typeof taughtPlanOf>[0]);
  const fixed = repairedPlan(plan, ctx);
  if (fixed === null) return refuse(`The answer kept in model call ${callId} has the shape of a plan, but the app could not repair it so that it passes its checks.`);

  const ready = tidySections(imported ? fixed.plan : withoutLostPassages(fixed.plan, sources));
  const at = (deps.clock ?? systemClock)();
  savePlanReady(db, subject, { plan: ready, callId, pages: own.map((p) => p.id), repairs: fixed.repairs, at });
  // Edits belong to the plan they were made on.
  updatePlan(db, subject, { edits: noEdits() });
  logEvent(db, "course_plan_recovered", { subject, callId, concepts: conceptsOf(ready).length, repaired: fixed.repairs.problems.length }, () => at);
  return { ok: true, concepts: conceptsOf(ready).length, sections: ready.sections.length, additions: (ready.additions ?? []).length, callId, problems: fixed.repairs.problems };
}
