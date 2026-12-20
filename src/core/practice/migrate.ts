// Data conversion for migration 68. Keep item, attempt and conversation ids intact.
// Keys in saved specifications must resolve to the same problem after the move.
import type { DatabaseSync } from "node:sqlite";
import { normalizeUrl, type ItemSpec } from "../../shared/practice.ts";
import { redirectSkillHistory } from "./join.ts";

export function migratePractice(db: DatabaseSync): void {
  const redirects = new Map<number, number>();
  const tasks = new Set<string>();
  for (const e of db.prepare("SELECT * FROM practice_entries WHERE kind = 'skill' ORDER BY id").all()) {
    if (e.same_as != null) {
      redirects.set(Number(e.id), Number(e.same_as));
      continue;
    }
    // Independent histories can have the same title. Preserve both and distinguish
    // their demands by language and, if necessary, the original course.
    const language = e.recipe ? JSON.parse(String(e.recipe)).codeLanguage : null;
    let task = String(e.task || e.title).trim().replace(/\s+/gu, " ");
    const key = () => JSON.stringify([e.note_id, task.toLowerCase()]);
    if (tasks.has(key()) && language) task += " in " + language;
    if (tasks.has(key())) task += " (" + e.subject_code + ", " + e.id + ")";
    tasks.add(key());
    db.prepare("UPDATE practice_entries SET task = ? WHERE id = ?").run(task, e.id!);
  }

  // A completed read takes precedence over a second course's unfinished read.
  const files = new Map<string, number>();
  for (const f of db.prepare("SELECT * FROM practice_sources WHERE kind = 'file' ORDER BY read_status = 'read' DESC, read_parts DESC, id").all()) {
    const id = files.get(String(f.file_id)) ?? Number(f.id);
    files.set(String(f.file_id), id);
    db.prepare("INSERT OR IGNORE INTO practice_files VALUES (?, ?, ?)").run(f.subject_code!, id, f.ticked!);
    if (id === f.id) continue;
    for (const table of ["practice_bank", "practice_kept_solutions"]) db.prepare(`UPDATE ${table} SET source_id = ? WHERE source_id = ?`).run(id, f.id!);
    db.prepare("DELETE FROM practice_sources WHERE id = ?").run(f.id!);
  }
  const sites = new Map<string, number>();
  for (const s of db.prepare("SELECT * FROM practice_sources WHERE kind = 'link' ORDER BY ticked, id").all()) {
    const address = normalizeUrl(String(s.url));
    if (!address) continue;
    db.prepare("UPDATE practice_sources SET site = ? WHERE id = ?").run(address, s.id!);
    sites.set(JSON.stringify([s.subject_code, new URL(address).hostname]), Number(s.id));
  }
  const byLink = new Map<string, number>();
  const byFile = new Map<string, number>();
  const byKey = new Map<string, number>();
  const keys = new Map<number, string>();
  const taken = new Set<string>();
  const linkNote = db.prepare("INSERT OR IGNORE INTO practice_problem_notes SELECT ?, note_id FROM plan_concepts WHERE subject_code = ? AND key = ?");
  const linkSkill = db.prepare("INSERT OR IGNORE INTO practice_problem_skills SELECT ?, entry_id FROM practice_holds WHERE subject_code = ? AND key = ?");
  for (const p of db.prepare("SELECT * FROM practice_bank ORDER BY id").all()) {
    const address = p.url ? normalizeUrl(String(p.url)) : null;
    const file = p.origin === "file" && p.statement && p.source_id ? JSON.stringify([p.source_id, p.statement]) : null;
    const id = (address ? byLink.get(address) : file ? byFile.get(file) : undefined) ?? Number(p.id);
    if (address) byLink.set(address, id);
    if (file) byFile.set(file, id);
    byKey.set(JSON.stringify([p.subject_code, p.key]), id);
    const source = p.source_id ?? (address ? sites.get(JSON.stringify([p.subject_code, new URL(address).hostname])) : null);
    if (source != null) db.prepare("INSERT OR IGNORE INTO practice_problem_sources VALUES (?, ?)").run(id, source);
    for (const k of JSON.parse(String(p.skills)) as string[]) {
      linkNote.run(id, p.subject_code!, k);
      linkSkill.run(id, p.subject_code!, k);
    }
    if (id === p.id) {
      let key = String(p.key);
      while (taken.has(key) || key !== p.key && db.prepare("SELECT 1 FROM practice_bank WHERE key = ?").get(key)) key += "-" + id;
      taken.add(key);
      keys.set(id, key);
      db.prepare("UPDATE practice_bank SET address = ?, key = ? WHERE id = ?").run(address, key, id);
    } else {
      db.prepare(`UPDATE practice_bank SET statement = COALESCE(statement, ?), solution = COALESCE(solution, ?),
        solution_by = COALESCE(solution_by, ?), figure_file = COALESCE(figure_file, ?), broken_reason = COALESCE(broken_reason, ?),
        broken_at = COALESCE(broken_at, ?), needs_figure = MAX(needs_figure, ?) WHERE id = ?`)
        .run(p.statement!, p.solution!, p.solution_by!, p.figure_file!, p.broken_reason!, p.broken_at!, p.needs_figure!, id);
      db.prepare("DELETE FROM practice_bank WHERE id = ?").run(p.id!);
    }
  }
  const keyOf = (subject: string, key: string) => keys.get(byKey.get(JSON.stringify([subject, key])) ?? -1) ?? key;
  for (const row of db.prepare("SELECT * FROM practice_kept_solutions WHERE bank_key IS NOT NULL").all()) {
    db.prepare("UPDATE practice_kept_solutions SET bank_key = ? WHERE id = ?").run(keyOf(String(row.subject_code), String(row.bank_key)), row.id!);
  }
  for (const e of db.prepare("SELECT id, subject_code, kind FROM practice_entries").all()) {
    const subject = String(e.subject_code);
    const remap = (spec: ItemSpec) => {
      const id = spec.bank ? byKey.get(JSON.stringify([subject, spec.bank])) : spec.url ? byLink.get(normalizeUrl(spec.url) ?? "") : undefined;
      if (spec.bank) spec.bank = keyOf(subject, spec.bank);
      if (spec.modelledOn) spec.modelledOn = keyOf(subject, spec.modelledOn);
      if (id && spec.origin === "outside") for (const key of spec.alsoUses ?? []) {
        linkNote.run(id, subject, key);
        linkSkill.run(id, subject, key);
      }
      if (id && e.kind === "skill") db.prepare("INSERT OR IGNORE INTO practice_problem_skills VALUES (?, ?)").run(id, redirects.get(Number(e.id)) ?? e.id!);
      return id ?? null;
    };
    for (const row of db.prepare("SELECT * FROM practice_rungs WHERE entry_id = ?").all(e.id!)) {
      const items = JSON.parse(String(row.items)) as ItemSpec[];
      items.forEach(remap);
      db.prepare("UPDATE practice_rungs SET items = ? WHERE entry_id = ? AND number = ?").run(JSON.stringify(items), e.id!, row.number!);
    }
    for (const row of db.prepare("SELECT id, spec FROM practice_items WHERE entry_id = ?").all(e.id!)) {
      const spec = JSON.parse(String(row.spec)) as ItemSpec;
      db.prepare("UPDATE practice_items SET problem_id = ?, spec = ? WHERE id = ?").run(remap(spec), JSON.stringify(spec), row.id!);
    }
  }
  redirectSkillHistory(db, redirects);
  db.exec(`
    DROP INDEX practice_entries_by_progress;
    ALTER TABLE practice_entries DROP COLUMN related_to;
    DELETE FROM practice_entries WHERE same_as IS NOT NULL;
    ALTER TABLE practice_entries DROP COLUMN same_as;
    UPDATE practice_entries SET subject_code = NULL, section = NULL, position = 0, concept_key = NULL WHERE kind = 'skill';
    CREATE UNIQUE INDEX practice_task ON practice_entries(note_id, task COLLATE NOCASE) WHERE kind = 'skill';
    ALTER TABLE practice_bank DROP COLUMN skills;
    CREATE UNIQUE INDEX practice_problem_key ON practice_bank(key);
    CREATE UNIQUE INDEX practice_problem_link ON practice_bank(address);
    CREATE UNIQUE INDEX practice_problem_file ON practice_bank(source_id, statement) WHERE origin = 'file';
    CREATE UNIQUE INDEX practice_source_file ON practice_sources(file_id) WHERE kind = 'file';
  `);
}
