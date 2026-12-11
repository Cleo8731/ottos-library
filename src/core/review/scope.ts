// What each goal covers in each subject it serves (PD-41), kept in the study record: reading it, saving it, and saying it in words for
// the writers. The one question "which goals cover this concept?" is answered in `inputs.ts` (`goalsCovering`), from what this reads.
//
// A scope is kept as the user ticked it (sections whole, concepts on their own, concepts unticked inside a whole section), and the
// concepts it covers are worked out from the course plan each time it is read, so a concept a refine adds to a ticked section joins.
// A section is kept by its title with the keys it held when saved, so a refine that renames it does not quietly drop its concepts.
import type { StudyDb } from "../db.ts";
import { courseSections, type CourseSection } from "../librarian/sections.ts";
import { ALL_OF_IT, coveredKeysOf, tidyScope, type SubjectScope } from "../../shared/goal-scope.ts";

interface ScopeRow {
  goal_id: number;
  subject_code: string;
  scope: "all" | "part";
}

/** A section ticked whole as it was saved: its title, and the keys of the concepts it held then. */
export interface SavedSection {
  title: string;
  keys: string[];
}

/**
 * A part scope as the course plan stands now. A section ticked whole that the plan no longer has (a refine renamed or removed it) is
 * replaced by the concepts it held when last saved that are still in the plan and not unticked, ticked one by one; its title goes in
 * `missing`, so the Goals page can say so. A concept the plan no longer has is dropped. The result is tidied, so a renamed section whose
 * concepts are all still together is ticked whole again under its new title. With no plan to read, the scope is kept as saved.
 */
export function repairScope(plan: readonly CourseSection[], saved: readonly SavedSection[], ticked: readonly string[], unticked: readonly string[]): SubjectScope {
  const stored: SubjectScope = { kind: "part", sections: saved.map((s) => s.title), ticked: [...ticked], unticked: [...unticked] };
  if (plan.length === 0) return stored;
  const titles = new Set(plan.map((s) => s.title));
  const keys = new Set(plan.flatMap((s) => s.concepts.map((c) => c.key)));
  const gone = saved.filter((s) => !titles.has(s.title));
  if (gone.length === 0 && [...ticked, ...unticked].every((k) => keys.has(k))) return stored;
  const untickedNow = new Set(unticked);
  const carried = gone.flatMap((s) => s.keys).filter((k) => !untickedNow.has(k));
  const tidy = tidyScope(plan, {
    kind: "part",
    sections: saved.filter((s) => titles.has(s.title)).map((s) => s.title),
    ticked: [...new Set([...ticked, ...carried])].filter((k) => keys.has(k)),
    unticked: unticked.filter((k) => keys.has(k)),
  });
  return gone.length === 0 ? tidy : { ...tidy, missing: gone.map((s) => s.title) };
}

/** The saved keys of a section, from the column's JSON; a row saved without them has none. */
function keysOfRow(json: string): string[] {
  const list: unknown = JSON.parse(json);
  return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : [];
}

/**
 * Every goal's scope in every subject it serves, as the user ticked it, mended against the course plan as it is now (`repairScope`):
 * goal id, then subject code.
 */
export function readScopes(db: StudyDb): Map<number, Map<string, SubjectScope>> {
  const rows = db.prepare("SELECT goal_id, subject_code, scope FROM goal_subjects").all() as unknown as ScopeRow[];
  const sections = db.prepare("SELECT goal_id, subject_code, section, keys FROM goal_scope_sections ORDER BY rowid").all() as { goal_id: number; subject_code: string; section: string; keys: string }[];
  const concepts = db.prepare("SELECT goal_id, subject_code, concept_key, included FROM goal_scope_concepts ORDER BY rowid").all() as { goal_id: number; subject_code: string; concept_key: string; included: number }[];
  const plans = new Map<string, CourseSection[]>();
  const planOf = (subject: string): CourseSection[] => plans.get(subject) ?? (plans.set(subject, courseSections(db, subject)).get(subject) as CourseSection[]);
  const out = new Map<number, Map<string, SubjectScope>>();
  for (const r of rows) {
    const mine = <T extends { goal_id: number; subject_code: string }>(list: T[]): T[] => list.filter((x) => x.goal_id === r.goal_id && x.subject_code === r.subject_code);
    const scope: SubjectScope =
      r.scope === "all"
        ? ALL_OF_IT
        : repairScope(
            planOf(r.subject_code),
            mine(sections).map((s) => ({ title: s.section, keys: keysOfRow(s.keys) })),
            mine(concepts).filter((c) => c.included === 1).map((c) => c.concept_key),
            mine(concepts).filter((c) => c.included === 0).map((c) => c.concept_key),
          );
    out.set(r.goal_id, (out.get(r.goal_id) ?? new Map()).set(r.subject_code, scope));
  }
  return out;
}

/**
 * Saves a goal's scope in one subject it serves. Run it inside a transaction. The caller has checked the scope against the plan
 * (`scopeProblem`); it is tidied here so that what is kept says each thing once. Each section ticked whole is kept with the keys of the
 * concepts it holds now, so they stay covered if a refine renames the section.
 */
export function writeScope(db: StudyDb, goalId: number, subject: string, scope: SubjectScope, sections: readonly CourseSection[]): void {
  const tidy = tidyScope(sections, scope);
  db.prepare("DELETE FROM goal_scope_sections WHERE goal_id = ? AND subject_code = ?").run(goalId, subject);
  db.prepare("DELETE FROM goal_scope_concepts WHERE goal_id = ? AND subject_code = ?").run(goalId, subject);
  db.prepare("UPDATE goal_subjects SET scope = ? WHERE goal_id = ? AND subject_code = ?").run(tidy.kind, goalId, subject);
  for (const title of tidy.sections) {
    const keys = sections.find((s) => s.title === title)?.concepts.map((c) => c.key) ?? [];
    db.prepare("INSERT INTO goal_scope_sections (goal_id, subject_code, section, keys) VALUES (?, ?, ?, ?)").run(goalId, subject, title, JSON.stringify(keys));
  }
  for (const key of tidy.ticked) db.prepare("INSERT INTO goal_scope_concepts (goal_id, subject_code, concept_key, included) VALUES (?, ?, ?, 1)").run(goalId, subject, key);
  for (const key of tidy.unticked) db.prepare("INSERT INTO goal_scope_concepts (goal_id, subject_code, concept_key, included) VALUES (?, ?, ?, 0)").run(goalId, subject, key);
}

/** Forgets a goal's scope in the subjects the goal serves no more (or in all of them when none is kept). Run it before the subject links are removed. */
export function dropScopes(db: StudyDb, goalId: number, keep: readonly string[] = []): void {
  const rows = db.prepare("SELECT subject_code FROM goal_subjects WHERE goal_id = ?").all(goalId) as { subject_code: string }[];
  for (const { subject_code } of rows) {
    if (keep.includes(subject_code)) continue;
    db.prepare("DELETE FROM goal_scope_sections WHERE goal_id = ? AND subject_code = ?").run(goalId, subject_code);
    db.prepare("DELETE FROM goal_scope_concepts WHERE goal_id = ? AND subject_code = ?").run(goalId, subject_code);
  }
}

/**
 * The concepts each part scope covers now, by subject: for a goal's subjects with "only part of it", the keys of the concepts of the course
 * plan that the ticks cover. A subject the goal covers whole has no entry (it covers every concept, so there is nothing to list).
 */
export function coveredByPart(db: StudyDb, scopes: ReadonlyMap<string, SubjectScope>): Map<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>();
  for (const [subject, scope] of scopes) if (scope.kind === "part") out.set(subject, coveredKeysOf(courseSections(db, subject), scope));
  return out;
}

/** The titles of a course's concepts by key, for words. */
function titlesOf(sections: readonly CourseSection[]): Map<string, string> {
  return new Map(sections.flatMap((s) => s.concepts.map((c) => [c.key, c.title] as const)));
}

const quoted = (list: readonly string[]): string => list.map((x) => `"${x}"`).join(", ");

/**
 * What each goal that covers only part of a subject covers, in words for the writers (PD-40: "the writers are also given each goal's
 * kind"; PD-41: what the planner and the writers are told about the goal). A goal that covers every subject it serves whole has no entry.
 */
export function coverageWords(db: StudyDb): Map<number, string> {
  const names = new Map((db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[]).map((s) => [s.code, s.name]));
  const out = new Map<number, string>();
  for (const [goalId, scopes] of readScopes(db)) {
    const parts: string[] = [];
    for (const [subject, scope] of scopes) {
      if (scope.kind !== "part") continue;
      const titles = titlesOf(courseSections(db, subject));
      const name = names.get(subject) ?? subject;
      const named = (keys: readonly string[]): string[] => keys.map((k) => titles.get(k) ?? k);
      const what = [
        scope.sections.length > 0 ? `the sections ${quoted(scope.sections)}` : "",
        scope.ticked.length > 0 ? `the concepts ${quoted(named(scope.ticked))}` : "",
        scope.unticked.length > 0 ? `without the concepts ${quoted(named(scope.unticked))}` : "",
      ].filter((x) => x !== "");
      parts.push(what.length === 0 ? `covers none of ${name} yet` : `covers only part of ${name}: ${what.join(", ")}`);
    }
    if (parts.length > 0) out.set(goalId, parts.join("; "));
  }
  return out;
}
