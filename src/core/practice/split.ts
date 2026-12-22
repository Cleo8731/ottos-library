// A split changes which note teaches a task. The Library skill owns the learner's
// work, and each course's hold supplies its own place and target on that ladder.
import type { StudyDb } from "../db.ts";
import { redirectSkillHistory } from "./join.ts";
import { atomically } from "./rules.ts";
import { courseConcepts, entryByKey, holdSkill } from "./store.ts";

interface Skill {
  id: number;
  task: string | null;
}

export interface SplitSkills {
  older: (Skill & { courses: string[] })[];
  general: Skill[];
}

export function skillsForSplit(db: StudyDb, older: string, general: string): SplitSkills {
  const skills = db.prepare("SELECT id, task FROM practice_entries WHERE kind = 'skill' AND note_id = ? ORDER BY id");
  const holders = db.prepare(`SELECT COALESCE(s.name, h.subject_code) AS course FROM practice_holds h
    LEFT JOIN subjects s ON s.code = h.subject_code WHERE h.entry_id = ? ORDER BY h.rowid`);
  return {
    older: (skills.all(older) as unknown as Skill[]).map((s) => ({
      ...s, courses: holders.all(s.id).map((h) => String(h.course)),
    })),
    general: skills.all(general) as unknown as Skill[],
  };
}

type Decision = { id: number; action: "stay" | "move" } | { id: number; action: "join"; generalId: number };

function moveHolds(db: StudyDb, id: number, general: string, joining: number | null): void {
  const holds = db.prepare("SELECT subject_code AS subject, key, target FROM practice_holds WHERE entry_id = ?").all(id) as
    { subject: string; key: string; target: number | null }[];
  for (const h of holds) {
    const concept = courseConcepts(db, h.subject).find((c) => c.noteId === general);
    if (!concept) continue;
    // A course holding both copies can have only one hold at this key. Keep its higher target.
    const existing = joining === null ? null : entryByKey(db, h.subject, concept.key);
    const target = existing?.id === joining ? Math.max(h.target ?? 0, existing.target ?? 0) || null : h.target;
    db.prepare("DELETE FROM practice_holds WHERE subject_code = ? AND key = ?").run(h.subject, h.key);
    holdSkill(db, id, concept, target);
  }
}

/** Compare the original records together, before any one of them gains the others' attempts. */
function keepSkill(db: StudyDb, ids: number[]): number {
  return Number(db.prepare(`SELECT e.id FROM practice_entries e WHERE e.id IN (SELECT value FROM json_each(?))
    ORDER BY (SELECT COUNT(*) FROM practice_attempts WHERE entry_id = e.id) DESC,
      (SELECT COUNT(*) FROM practice_word WHERE entry_id = e.id) DESC,
      (SELECT COUNT(*) FROM practice_items WHERE entry_id = e.id AND state = 'started') DESC,
      e.rung DESC, (SELECT COUNT(*) FROM practice_rungs WHERE entry_id = e.id) DESC, e.id
    LIMIT 1`).get(JSON.stringify(ids))!.id);
}

/** Carry a problem's roles with the task. Keep its link to the older note too if another task on it stays. */
function moveProblemNotes(db: StudyDb, general: string, decisions: readonly Decision[]): void {
  const moving = decisions.filter((d) => d.action !== "stay").map((d) => d.id);
  if (!moving.length) return;
  const rows = db.prepare(`SELECT DISTINCT n.* FROM practice_problem_notes n
    JOIN practice_problem_skills p USING (problem_id)
    JOIN practice_entries e ON e.id = p.entry_id AND e.note_id = n.note_id
    WHERE e.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(moving));
  const add = db.prepare(`INSERT INTO practice_problem_notes (problem_id, note_id, needed, practised, other_way)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (problem_id, note_id) DO UPDATE SET
      needed = needed OR excluded.needed, practised = practised OR excluded.practised,
      other_way = (other_way OR excluded.other_way) AND NOT (needed OR excluded.needed)`);
  const remove = db.prepare(`DELETE FROM practice_problem_notes WHERE problem_id = ? AND note_id = ?
    AND NOT EXISTS (SELECT 1 FROM practice_problem_skills p WHERE p.problem_id = practice_problem_notes.problem_id
      AND p.entry_id IN (SELECT value FROM json_each(?)))`);
  const staying = JSON.stringify(decisions.filter((d) => d.action === "stay").map((d) => d.id));
  for (const n of rows) {
    add.run(n.problem_id!, general, n.needed!, n.practised!, n.other_way!);
    remove.run(n.problem_id!, n.note_id!, staying);
  }
}

/** The trim commits first, so the edit withdraws waiting problems under the older note's id. */
export function moveSplitSkills(db: StudyDb, general: string, decisions: readonly Decision[]) {
  return atomically(db, () => {
    moveProblemNotes(db, general, decisions);
    const moved: number[] = [];
    const stayed: number[] = [];
    const groups = new Map<number, number[]>();
    // A task can appear on the general note during the trim. Match the unique index
    // even when the writer simply says to move it.
    const match = db.prepare(`SELECT id FROM practice_entries WHERE kind = 'skill' AND note_id = ?
      AND task = (SELECT task FROM practice_entries WHERE id = ?) COLLATE NOCASE`);
    for (const d of decisions) {
      if (d.action === "stay") {
        stayed.push(d.id);
        continue;
      }
      const same = match.get(general, d.id);
      const target = same ? Number(same.id) : d.action === "join" ? d.generalId : null;
      moveHolds(db, d.id, general, target);
      if (target === null) moved.push(d.id);
      else {
        const group = groups.get(target) ?? [target];
        group.push(d.id);
        groups.set(target, group);
      }
    }

    const redirects = new Map<number, number>();
    for (const group of groups.values()) {
      const keep = keepSkill(db, group);
      for (const id of group) if (id !== keep) redirects.set(id, keep);
    }
    redirectSkillHistory(db, redirects);
    for (const [id, keep] of redirects) {
      db.prepare("UPDATE practice_holds SET entry_id = ? WHERE entry_id = ?").run(keep, id);
      db.prepare("INSERT OR IGNORE INTO practice_problem_skills SELECT problem_id, ? FROM practice_problem_skills WHERE entry_id = ?").run(keep, id);
      db.prepare("DELETE FROM practice_problem_skills WHERE entry_id = ?").run(id);
      db.prepare("DELETE FROM practice_entries WHERE id = ?").run(id);
    }
    // Delete the duplicate first so a surviving older task can take its place.
    const place = db.prepare("UPDATE practice_entries SET note_id = ? WHERE id = ?");
    for (const id of new Set([...moved, ...redirects.values()])) place.run(general, id);
    return { moved, stayed, joined: [...redirects].map(([from, to]) => ({ from, to })) };
  });
}
