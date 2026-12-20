// A task is chosen from the skills on this note. Work on linked notes is
// evidence for a starting suggestion only.
import type { StudyDb } from "../db.ts";
import type { ItemSpec } from "../../shared/practice.ts";
import type { NoteStore } from "../notes/store.ts";
import { EFFECTIVE_COUNTED_AS } from "./regrades.ts";
import { allEntries, courseNames, fullLadder, type CourseConcept, type EntryRow } from "./store.ts";

/** Use the problem as it was attempted. A later ladder may put a different demand at the same number. */
function evidence(db: StudyDb, entry: EntryRow, course: string) {
  const summary = db.prepare("SELECT summary FROM practice_bank WHERE key = ?");
  const demand = (i: ItemSpec) => ({
    task: i.like ?? i.name ?? (i.bank ? summary.get(i.bank)?.summary : null),
    insight: i.insight, workspace: i.workspace, checks: i.checks,
  });
  const ladder = fullLadder(db, entry.id).map((r) => ({
    rung: r.number,
    kind: r.kind,
    demands: r.items.map(demand),
  }));
  // Omit the user's work and the writer's full inputs. A successful contest changes which attempts are evidence.
  const attempts = db.prepare(`
    SELECT a.id AS attempt, a.study_day AS day, i.rung, i.ladder_revision AS revision, i.ladder_top AS top,
           json_extract(i.input, '$.codeLanguage') AS language, ${EFFECTIVE_COUNTED_AS} AS result, i.spec, i.basis
    FROM practice_attempts a JOIN practice_items i ON i.id = a.item_id WHERE a.entry_id = ? ORDER BY a.id
  `).all(entry.id) as { attempt: number; day: string; rung: number; revision: number; top: number | null; language: string | null; result: string; spec: string; basis: string }[];
  const results = attempts.filter((a) => a.result === "pass" || a.result === "miss").map(({ spec, ...a }) => ({ ...a, ...demand(JSON.parse(spec) as ItemSpec) }));
  const weak = db.prepare(`SELECT id, rung, why, study_day AS day FROM practice_weak w WHERE entry_id = ? AND settled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM practice_attempts a WHERE a.entry_id = w.entry_id AND a.finished_at > w.found_at AND a.counted_as <> 'nothing')
    ORDER BY id`).all(entry.id);
  const idea = db.prepare("SELECT json_extract(entry, '$.idea') AS idea FROM plan_concepts WHERE subject_code = ? AND key = ?").get(entry.subject, entry.key)?.idea;
  return { entry: entry.id, course, skill: entry.title, idea, task: entry.task, recipe: entry.recipe, revision: entry.ladderRevision, ladder, phase: entry.phase, rung: entry.rung, results, weak };
}

export type SkillEvidence = ReturnType<typeof evidence>;

/** Only candidates on this concept's own note, including on a replan. */
export function otherSkills(db: StudyDb, subject: string, concepts: readonly CourseConcept[]) {
  const skills = allEntries(db, true);
  const out = new Map<string, SkillOption[]>();
  for (const c of concepts) {
    if (c.depth !== "Apply") continue;
    const options = skills.filter((e) => e.noteId === c.noteId && e.kind === "skill" && e.task !== null).map((e) => ({
      entry: e.id, task: e.task!, recipe: e.recipe, ladder: fullLadder(db, e.id), phase: e.phase, rung: e.rung,
      current: e.courses.some((h) => h.subject === subject && h.key === c.key),
      holders: e.courses.flatMap((h) => h.subject ?? []),
    }));
    if (options.length) out.set(c.key, options);
  }
  return out;
}

export interface SkillOption {
  entry: number;
  task: string;
  recipe: EntryRow["recipe"];
  ladder: ReturnType<typeof fullLadder>;
  phase: EntryRow["phase"];
  rung: number;
  current: boolean;
  holders: string[];
}

export function linkedNotes(db: StudyDb, noteId: string, notes?: NoteStore): Set<string> {
  const note = notes?.read(noteId);
  if (note) return new Set([...note.prerequisites, ...note.followsFrom.flatMap((f) => f.premises), ...(note.kindOf ? [note.kindOf] : [])]);
  // A plan can have a section ladder before its note is written.
  const rows = db.prepare(`SELECT p.note_id FROM plan_concepts c, json_each(c.entry, '$.prerequisites') k
    JOIN plan_concepts p ON p.subject_code = c.subject_code AND p.key = k.value WHERE c.note_id = ?`).all(noteId);
  return new Set(rows.map((r) => String(r.note_id)));
}

export function relatedSkills(db: StudyDb, entries: readonly EntryRow[], notes?: NoteStore): Map<string, SkillEvidence[]> {
  const out = new Map<string, SkillEvidence[]>();
  const skills = allEntries(db, true);
  const names = new Map(db.prepare("SELECT code, name FROM subjects").all().map((s) => [String(s.code), String(s.name)]));
  for (const e of entries) {
    if (e.noteId === null) continue;
    const linked = linkedNotes(db, e.noteId, notes).add(e.noteId);
    const work = skills.filter((p) => p.id !== e.id && p.noteId !== null && linked.has(p.noteId))
      .map((p) => evidence(db, p, courseNames(p, names))).filter((p) => p.results.length);
    if (work.length) out.set(e.key, work);
  }
  return out;
}
