// The Goals page's side of the bridge (RD-46, RD-53 to RD-55, RD-57): the window asks, the core changes the
// record, and every answer is the page as it is now or why the change was refused. Each change is saved at once and
// logged; the next Review opening plans again because the plan's stamp sees the change (RD-17).
import { ipcMain } from "electron";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import { logEvent } from "../core/events.ts";
import {
  addGoal,
  bringBackGoal,
  conceptSkip,
  finishGoal,
  GoalsRefused,
  goalsAfterDate,
  goalsPage,
  removeGoal,
  reorderGoals,
  reorderSubjects,
  setStudyMinutesAll,
  setSubjectPriority,
  updateGoal,
} from "../core/review/goals.ts";
import { describeScope, type DescribeSheet } from "../core/review/describe-scope.ts";
import { backToNormal } from "../core/review/targets.ts";
import type { SourceStore } from "../core/sources/store.ts";
import { studyDayOf } from "../core/study-day.ts";
import { GOALS_CHANNELS as CH, isGoalKind, type AfterDateGoal, type ConceptSkip, type DescribeScopeResult, type GoalChange, type GoalsPage, type GoalsResult, type NewGoalInput } from "../shared/goals.ts";
import type { SubjectScope } from "../shared/goal-scope.ts";
import { isNoteId } from "../shared/notes.ts";
import { GOAL_LEVELS } from "../shared/review.ts";

const today = (): string => studyDayOf(new Date());

/** The scopes the window sent, as lists of text; the core checks them against the course plans, so only their shape is checked here. */
function scopesOf(v: unknown): Record<string, SubjectScope> | undefined {
  if (v === undefined || v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const list = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : []);
  return Object.fromEntries(
    Object.entries(v as Record<string, Partial<SubjectScope> | null>).map(([code, s]) => [code, { kind: s?.kind === "part" ? "part" : "all", sections: list(s?.sections), ticked: list(s?.ticked), unticked: list(s?.unticked) } as SubjectScope]),
  );
}

export function registerGoalsBridge(db: StudyDb, usage?: PlanUsage, sources?: SourceStore): void {
  /** Runs a change and answers with the page; a refusal is an answer, anything else is a bug and is thrown. */
  const change = (kind: string, detail: Record<string, unknown>, run: () => void): GoalsResult => {
    try {
      run();
    } catch (e) {
      if (e instanceof GoalsRefused) return { ok: false, reason: e.message };
      throw e;
    }
    logEvent(db, kind, detail);
    return { ok: true, page: goalsPage(db, today()) };
  };

  ipcMain.handle(CH.getGoalsPage, (): GoalsPage => goalsPage(db, today()));

  // The window is not trusted to send only what the page offers: the core checks every value; here only the shape of the message is.
  ipcMain.handle(CH.addGoal, (_e, goal: unknown): GoalsResult => {
    const g = (goal ?? {}) as Partial<NewGoalInput>;
    const input: NewGoalInput = {
      name: String(g.name ?? ""),
      description: String(g.description ?? ""),
      dueDate: typeof g.dueDate === "string" && g.dueDate !== "" ? g.dueDate : null,
      level: (GOAL_LEVELS as readonly unknown[]).includes(g.level) ? (g.level as NewGoalInput["level"]) : "strong",
      putFirst: g.putFirst === true,
      kind: isGoalKind(g.kind) ? g.kind : "other",
      subjects: Array.isArray(g.subjects) ? g.subjects.map(String) : [],
      scopes: scopesOf(g.scopes),
    };
    // The goal's name and description are not logged: the log keeps what was done, not the user's text.
    return change("goal_added", { dueDate: input.dueDate, level: input.level, putFirst: input.putFirst, kind: input.kind, subjects: input.subjects }, () => void addGoal(db, input));
  });

  ipcMain.handle(CH.updateGoal, (_e, id: unknown, patch: unknown): GoalsResult => {
    const p = (patch ?? {}) as Record<string, unknown>;
    const goalChange: GoalChange = {};
    if ("name" in p) goalChange.name = String(p["name"]);
    if ("description" in p) goalChange.description = String(p["description"]);
    if ("dueDate" in p) goalChange.dueDate = typeof p["dueDate"] === "string" && p["dueDate"] !== "" ? p["dueDate"] : null;
    if ("level" in p && (GOAL_LEVELS as readonly unknown[]).includes(p["level"])) goalChange.level = p["level"] as NewGoalInput["level"];
    if ("putFirst" in p) goalChange.putFirst = p["putFirst"] === true;
    if ("subjects" in p) goalChange.subjects = Array.isArray(p["subjects"]) ? p["subjects"].map(String) : [];
    if ("kind" in p && isGoalKind(p["kind"])) goalChange.kind = p["kind"];
    if ("scopes" in p) {
      const scopes = scopesOf(p["scopes"]);
      if (scopes !== undefined) goalChange.scopes = scopes;
    }
    return change("goal_changed", { id, fields: Object.keys(goalChange), ...(goalChange.dueDate === undefined ? {} : { dueDate: goalChange.dueDate }) }, () => updateGoal(db, id as number, goalChange));
  });

  ipcMain.handle(CH.removeGoal, (_e, id: unknown): GoalsResult => change("goal_removed", { id }, () => removeGoal(db, id as number)));
  ipcMain.handle(CH.reorderGoals, (_e, ids: unknown): GoalsResult => change("goals_reordered", { ids }, () => reorderGoals(db, ids)));
  ipcMain.handle(CH.finishGoal, (_e, id: unknown): GoalsResult => change("goal_done", { id }, () => finishGoal(db, id as number)));
  ipcMain.handle(CH.bringBackGoal, (_e, id: unknown): GoalsResult => change("goal_brought_back", { id }, () => bringBackGoal(db, id as number)));
  ipcMain.handle(CH.setSubjectPriority, (_e, code: unknown, priority: unknown): GoalsResult =>
    change("subject_priority_changed", { code, priority }, () => setSubjectPriority(db, String(code), priority)),
  );
  ipcMain.handle(CH.reorderSubjects, (_e, priority: unknown, codes: unknown): GoalsResult => change("subjects_reordered", { priority, codes }, () => reorderSubjects(db, priority, codes)));
  ipcMain.handle(CH.setStudyMinutesAll, (_e, minutes: unknown): GoalsResult => change("study_minutes_changed", { minutes }, () => setStudyMinutesAll(db, minutes)));

  ipcMain.handle(CH.getGoalsAfterDate, (): AfterDateGoal[] => goalsAfterDate(db, today()));

  // Describe it follows the user's press, so the usage stop does not hold it (PD-33). It saves nothing: the answer is ticks for the page to show.
  ipcMain.handle(CH.describeGoalScope, async (_e, request: unknown): Promise<DescribeScopeResult> => {
    const r = (request ?? {}) as { subject?: unknown; text?: unknown; sourceId?: unknown };
    if (typeof r.subject !== "string") return { ok: false, reason: "That course could not be read." };
    // The topic sheet is one of the course's own files (its Materials): the text the app saved from it is read, not the file again.
    let file: DescribeSheet | null = null;
    if (typeof r.sourceId === "string" && r.sourceId !== "") {
      const record = sources?.record(r.sourceId) ?? null;
      const text = record === null ? null : (sources?.text(record.id) ?? null);
      if (record === null || record.kind !== "yours" || !record.subjects.includes(r.subject) || text === null) return { ok: false, reason: "That file is not one of this course's files any more." };
      file = { name: record.fileName ?? record.title, text };
    }
    return describeScope(
      { db, ...(usage === undefined ? {} : { usage }), ...(sources === undefined ? {} : { sources }) },
      { subject: r.subject, text: typeof r.text === "string" ? r.text : "", file },
    );
  });

  ipcMain.handle(CH.getConceptSkip, (_e, noteId: unknown): ConceptSkip | null => (isNoteId(noteId) ? conceptSkip(db, noteId, today()) : null));
  ipcMain.handle(CH.backToNormal, (_e, noteId: unknown): ConceptSkip | null => {
    if (!isNoteId(noteId)) return null;
    backToNormal(db, noteId);
    logEvent(db, "skip_back_to_normal", { noteId, from: "note page" });
    return conceptSkip(db, noteId, today());
  });
}
