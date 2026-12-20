// One course key per Apply concept, one history per confirmed performance (the user, 2026-12-19).
// The planners compare demands. Only the user's yes can put two courses on the same ladder.
import type { StudyDb } from "../db.ts";
import type { ItemSpec, PracticeEdits, PracticePlanAnswer, Recipe } from "../../shared/practice.ts";
import { clearWriteFailure, withdrawUnstarted } from "./items.ts";
import { EFFECTIVE_COUNTED_AS } from "./regrades.ts";
import { untouched } from "./start.ts";
import { allEntries, courseNames, deleteRungs, entryById, localEntry, rungsOf, type CourseConcept, type EntryRow } from "./store.ts";

/** Use the problem as it was attempted. A later ladder may put a different demand at the same number. */
function evidence(db: StudyDb, entry: EntryRow, course: string) {
  const summary = db.prepare("SELECT summary FROM practice_bank WHERE subject_code = ? AND key = ?");
  const demand = (i: ItemSpec) => ({
    task: i.like ?? i.name ?? (i.bank ? summary.get(entry.subject, i.bank)?.summary : null),
    insight: i.insight, workspace: i.workspace, checks: i.checks,
  });
  const ladder = rungsOf(db, entry.id).map((r) => ({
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
  return { entry: entry.id, course, skill: entry.title, idea, performance: entry.performance, recipe: entry.recipe, revision: entry.ladderRevision, ladder, phase: entry.phase, rung: entry.rung, results, weak };
}

export type SkillEvidence = ReturnType<typeof evidence>;

/** The other performances on each of this course's Apply notes, once per history even if several courses already use it. */
export function otherSkills(db: StudyDb, subject: string, concepts: readonly CourseConcept[]): Map<string, SkillEvidence[]> {
  const keys = new Map(concepts.filter((c) => c.depth === "Apply").map((c) => [c.noteId, c.key]));
  const names = new Map((db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[]).map((s) => [s.code, s.name]));
  const out = new Map<string, SkillEvidence[]>();
  for (const e of allEntries(db)) {
    if (e.kind !== "skill" || e.subject === subject || e.noteId === null) continue;
    const key = keys.get(e.noteId);
    if (key === undefined) continue;
    const peers = out.get(key) ?? [];
    peers.push(evidence(db, e, courseNames(e, names)));
    out.set(key, peers);
  }
  return out;
}

export function relatedSkills(db: StudyDb, entries: readonly EntryRow[]): Map<string, SkillEvidence> {
  const out = new Map<string, SkillEvidence>();
  for (const e of entries) {
    if (e.relatedTo === null) continue;
    const other = entryById(db, e.relatedTo);
    const work = other?.sameAs == null ? other : entryById(db, other.sameAs);
    if (work === null || work.noteId !== e.noteId || work.id === e.id || work.subject === null) continue;
    const course = db.prepare("SELECT name FROM subjects WHERE code = ?").get(work.subject);
    out.set(e.key, evidence(db, work, String(course?.name ?? work.subject)));
  }
  return out;
}

export function compatibleLanguage(a: Recipe, b: Recipe | null): boolean {
  return b === null || a.codeLanguage === b.codeLanguage;
}

/** A learner's work, including an unfinished item or an outstanding finding, stays with its original id. */
function canFollow(db: StudyDb, e: EntryRow): boolean {
  return untouched(db, e)
    && !db.prepare("SELECT 1 FROM practice_weak WHERE entry_id = ? LIMIT 1").get(e.id)
    && !db.prepare("SELECT 1 FROM practice_entries WHERE same_as = ? LIMIT 1").get(e.id);
}

export interface Match {
  other: EntryRow;
  course: string;
  blocked: boolean;
  share: boolean;
  /** A replan can find the only history in the course being planned. In that case keep it there. */
  reverse: boolean;
}

/** Read again at approval. Attempts can have arrived while the plan was open, or the proposed entry could itself have joined. */
export function proposedMatch(db: StudyDb, subject: string, concept: CourseConcept, plan: PracticePlanAnswer, edits: PracticeEdits): Match | null {
  const proposal = plan.recipes.find((r) => r.concept === concept.key);
  const match = proposal?.match;
  if (proposal === undefined || match?.kind !== "same" || match.entry === null) return null;
  const other = entryById(db, match.entry);
  if (other === null || other.kind !== "skill" || other.subject === subject || other.noteId !== concept.noteId || other.subject === null || other.sameAs !== null) return null;
  const local = localEntry(db, subject, concept.key);
  const reverse = local !== null && local.sameAs === null && !canFollow(db, local);
  const blocked = (reverse && (!canFollow(db, other) || !compatibleLanguage(proposal.recipe, local.recipe)))
    || !compatibleLanguage(proposal.recipe, other.recipe);
  const course = db.prepare("SELECT name FROM subjects WHERE code = ?").get(other.subject);
  return { other, course: String(course?.name ?? other.subject), blocked, reverse, share: !blocked && edits.separate?.[concept.key] !== other.id };
}

/** A follower keeps its course's recipe in case the learner later chooses separate practice. It owns no work. */
export function follow(db: StudyDb, id: number, owner: number | null): void {
  withdrawUnstarted(db, id, "its course changed which progress it uses");
  deleteRungs(db, id);
  clearWriteFailure(db, id);
  db.prepare(`UPDATE practice_entries SET same_as = ?, related_to = NULL, phase = 'new', rung = 1, joined_new_day = NULL,
              start_planned = NULL, start_reason = NULL, start_chosen = NULL WHERE id = ?`).run(owner, id);
}
