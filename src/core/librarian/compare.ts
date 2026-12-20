// A plan's index stays fixed while the planner works. Compare only ids which have appeared since then,
// so a shell becoming a written note never asks the learner for the same comparison twice.
import type { StudyDb } from "../db.ts";
import type { LibraryChange, PlanConcept } from "../../shared/courses.ts";
import { comparisonNames, type LibraryIndexEntry } from "./plan.ts";

export function libraryChange(db: StudyDb, index: readonly LibraryIndexEntry[], snapshot: readonly string[] | null, kept: readonly PlanConcept[]): LibraryChange | null {
  const seen = new Set(snapshot);
  const added = index.filter((n) => !seen.has(n.id));
  if (added.length === 0) return null;
  const subjects = new Map((db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[]).map((s) => [s.code, s.name]));
  const holders = new Map<string, string[]>();
  for (const r of db.prepare("SELECT subject_code, note_id FROM plan_concepts WHERE status <> 'dropped' ORDER BY position").all() as { subject_code: string; note_id: string }[]) {
    if (!seen.has(r.note_id)) holders.set(r.note_id, [...(holders.get(r.note_id) ?? []), subjects.get(r.subject_code) ?? r.subject_code]);
  }
  const courses = new Set<string>();
  const byName = new Map<string, LibraryIndexEntry[]>();
  for (const note of added) {
    const names = holders.get(note.id) ?? [subjects.get(note.id.split("-")[0]!) ?? "Your Library"];
    holders.set(note.id, names);
    for (const name of names) courses.add(name);
    for (const name of comparisonNames(note, true)) {
      const group = byName.get(name) ?? [];
      group.push(note);
      byName.set(name, group);
    }
  }
  const matches: LibraryChange["matches"] = [];
  for (const c of kept) {
    if (c.existingNote !== null) continue;
    const similar = new Set([...comparisonNames(c, true)].flatMap((name) => byName.get(name) ?? []));
    for (const note of similar) matches.push({ key: c.key, concept: c.title, id: note.id, note: note.title, course: holders.get(note.id)!.join(", ") });
  }
  return { courses: [...courses], matches };
}

/** The existing refine planner gets the full Library, including changes that arrived while the comparison was queued. */
export function comparisonRequest(change: LibraryChange | null): string {
  return [
    "Compare this plan again with the current Library. Keep the learner's edits and the same key for each surviving concept. Do not put back dropped concepts.",
    "For each possible match, read the note and compare what the two ideas teach. Reuse the note, specialise it, or split it. For a different idea with the same name, keep it separate and give it a title and main term that distinguish it from the other idea.",
    ...(change?.matches.map((m) => `- "${m.concept}" (${m.key}) and ${m.id} "${m.note}" in ${m.course}`) ?? []),
  ].join("\n");
}
