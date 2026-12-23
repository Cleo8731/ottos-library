// The first part of a practice schedule (the user, 2026-12-23): what it covers. The user's description, or the topic sheet they picked, is
// read against the skills of each of its courses, one call for each course, and the ticks are saved for the user to look at before
// anything is planned. With no words and no sheet it covers every skill, and no call is made. A read that fails ticks everything too and
// says why, so the user can tick by hand or have it read again.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import type { Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { courseSections, skillSections } from "../librarian/sections.ts";
import { planRow } from "../librarian/state.ts";
import { describeScope, type DescribeScopeResult, type DescribeSheet } from "../review/describe-scope.ts";
import type { GoalSetting } from "../review/inputs.ts";
import { writeScope } from "../review/scope.ts";
import type { SourceStore } from "../sources/store.ts";
import { ALL_OF_IT, type SubjectScope } from "../../shared/goal-scope.ts";
import type { CoversRead, ScheduleSheet } from "../../shared/practice-schedule.ts";

export interface CoversDeps {
  db: StudyDb;
  clock: Clock;
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  usage?: PlanUsage;
  sources?: SourceStore;
}

/** True once the user has confirmed the course's plan, so its skills are known. */
export const planned = (db: StudyDb, subject: string): boolean => planRow(db, subject)?.status === "approved";

/** The topic sheet's name and text; null when the schedule has none, or its file is gone. */
function sheetOf(sources: SourceStore | undefined, sheet: ScheduleSheet | null): DescribeSheet | null {
  if (sources === undefined || sheet === null) return null;
  const record = sources.record(sheet.sourceId, sheet.subject);
  const text = record === null || record.kind !== "yours" ? null : sources.text(record.id);
  return record === null || text === null ? null : { name: record.fileName ?? record.title, text };
}

/** Saves what the schedule covers in one course. */
export function saveCovers(db: StudyDb, goalId: number, subject: string, scope: SubjectScope): void {
  writeScope(db, goalId, subject, scope, courseSections(db, subject));
}

/** True when there is something to read: words, or a sheet that is still there. */
export const hasWords = (deps: CoversDeps, goal: GoalSetting, sheet: ScheduleSheet | null): boolean => goal.description.trim() !== "" || sheetOf(deps.sources, sheet) !== null;

/** What a read says with model calls off (OTTO_FAKE_SCHEDULER): every section but the last of each course, one skill left out of the first. */
export async function fakeCovers(db: StudyDb, goal: GoalSetting, waitMs: number): Promise<{ scopes: Map<string, SubjectScope>; read: CoversRead }> {
  await new Promise((resolve) => setTimeout(resolve, waitMs));
  const read: CoversRead = { summaries: [], notInCourse: ["how a compiler works"], onlyExplained: [], problem: null };
  const scopes = new Map<string, SubjectScope>();
  for (const subject of goal.subjects) {
    const { sections, explained } = skillSections(db, subject);
    const taken = sections.length > 1 ? sections.slice(0, -1) : sections;
    const first = taken[0]?.concepts ?? [];
    scopes.set(subject, { kind: "part", sections: taken.map((s) => s.title), ticked: [], unticked: first.length > 1 ? [first[0]!.key] : [] });
    read.summaries.push({ subject, text: `It covers ${taken.map((s) => s.title).join(", ")}.` });
    read.onlyExplained.push(...explained.slice(0, 2).map((c) => c.title));
  }
  return { scopes, read };
}

/** Reads what the schedule covers in each of its courses. Nothing is saved. */
export async function readCovers(deps: CoversDeps, goal: GoalSetting, sheet: ScheduleSheet | null): Promise<{ scopes: Map<string, SubjectScope>; read: CoversRead }> {
  const file = sheetOf(deps.sources, sheet);
  // The name says what is prepared for ("Google interviews"), which its description may leave out.
  const text = goal.description.trim() === "" ? "" : `${goal.name.trim()}: ${goal.description.trim()}`;
  const asked = await Promise.all(goal.subjects.map(async (subject): Promise<[string, DescribeScopeResult]> => [subject, await describeScope(deps, { subject, text, file })]));
  const read: CoversRead = { summaries: [], notInCourse: [], onlyExplained: [], problem: null };
  const scopes = new Map<string, SubjectScope>();
  const failed = asked.find(([, r]) => !r.ok)?.[1];
  if (failed !== undefined && !failed.ok) {
    read.problem = failed.reason;
    for (const subject of goal.subjects) scopes.set(subject, ALL_OF_IT);
    return { scopes, read };
  }
  const missing = new Map<string, number>();
  for (const [subject, r] of asked) {
    if (!r.ok) continue;
    scopes.set(subject, r.scope);
    read.summaries.push({ subject, text: r.summary });
    read.onlyExplained.push(...r.onlyExplained);
    for (const topic of r.notInCourse) missing.set(topic, (missing.get(topic) ?? 0) + 1);
  }
  // A topic one of the courses has is not missing: only what every course lacks is said.
  read.notInCourse = [...missing].filter(([, n]) => n === asked.length).map(([topic]) => topic);
  return { scopes, read };
}
