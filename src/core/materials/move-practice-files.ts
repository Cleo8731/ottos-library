// The one-time move of Practice's files into the one store (milestone 5b, step 4).
//
// Before it, Practice kept the files the user gave it in a folder of its own, sources/practice/files/, with ids counted apart
// from the course's files: both folders could hold a different yours-01. Here each practice file moves into sources/ under a new
// id of that store. A practice file whose text a course file already has is that course file, so the two become one source.
// Nothing else changes: a note's citations keep their ids (no course file is renamed), and a practice file keeps its row in
// practice_sources (which now names the new id), so its bank problems, their figures and where its read stands all stay.
// Each file's row in `materials` says what it was given for: problems, and solutions when it gave any.
//
// It calls no model. It runs when the app starts, once: the study record notes that it is done. If the app stops while files are
// moving, the next start carries on, because each moved file's record keeps the id it had before (`practiceId`).
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { practiceFilesPath } from "../notes/paths.ts";
import { SourceStore, type SourceRecord } from "../sources/store.ts";
import type { MaterialUse } from "../../shared/materials.ts";
import { materialRow, setMaterial, usesInForce } from "./uses.ts";

/** The row of app_options that says the move is done. */
const DONE = "practice_files_moved";

export interface MoveResult {
  /** Practice files that moved under a new id. */
  moved: number;
  /** Practice files whose text a course file already had: the course file now serves Practice too. */
  merged: number;
}

/** A practice file's record in the old folder; null for anything there that is not a saved file. */
function oldRecord(folder: string): SourceRecord | null {
  const path = join(folder, "record.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as SourceRecord;
  } catch {
    return null;
  }
}

interface FileRow {
  id: number;
  subject_code: string;
  file_id: string;
  offers: string;
  ticked: number;
}

/** Moves Practice's files into the one store. Returns null when it was done before. */
export function movePracticeFiles(db: StudyDb, studyDir: string, clock: Clock = systemClock): MoveResult | null {
  if (db.prepare("SELECT value FROM app_options WHERE name = ?").get(DONE) !== undefined) return null;
  const store = new SourceStore(studyDir, clock);
  const oldDir = practiceFilesPath(studyDir);
  const result: MoveResult = { moved: 0, merged: 0 };

  // The id each practice file has in the one store, by the id it had in Practice's folder: first the files an earlier, unfinished
  // run moved, then the ones still in the old folder.
  const newIdOf = new Map<string, string>();
  for (const record of store.list()) if (record.practiceId !== undefined) newIdOf.set(record.practiceId, record.id);
  // A course file that a practice file turned out to be, with the practice file's record and folder.
  const merges: { into: SourceRecord; practice: SourceRecord; folder: string }[] = [];
  if (existsSync(oldDir)) {
    for (const name of readdirSync(oldDir).sort()) {
      const folder = join(oldDir, name);
      const record = oldRecord(folder);
      if (record === null) continue;
      const same = store.list().find((r) => r.textHash === record.textHash);
      if (same !== undefined) {
        merges.push({ into: same, practice: record, folder });
        newIdOf.set(record.id, same.id);
        result.merged += 1;
      } else {
        newIdOf.set(record.id, store.adopt(folder, record, { practiceId: record.id }).id);
        result.moved += 1;
      }
    }
  }
  /** The subjects a merged course file served before the move: only there was it course material. */
  const courseFileOf = new Map(merges.map((m) => [m.into.id, new Set(m.into.subjects)]));

  // The study record follows in one step: each practice file's row names its new id, and each file gets its uses for its course.
  const rows = db.prepare("SELECT s.id, f.subject_code, s.file_id, s.offers, f.ticked FROM practice_sources s JOIN practice_files f ON f.source_id = s.id ORDER BY s.id").all() as unknown as FileRow[];
  const gaveSolutions = db.prepare("SELECT 1 FROM practice_bank WHERE source_id = ? AND solution_by = 'source' LIMIT 1");
  const rename = db.prepare("UPDATE practice_sources SET file_id = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    // The old and new stores number files independently. Free all the ids
    // being moved before assigning any of them in the shared store.
    for (const row of rows) if (newIdOf.has(row.file_id)) rename.run("moving-" + row.id, row.id);
    for (const row of rows) {
      const id = newIdOf.get(row.file_id);
      // A row whose file is gone from the folder keeps its old id: its bank problems still stand, and only its text cannot be shown.
      if (id === undefined) continue;
      rename.run(id, row.id);
      // A file the user had unticked on Practice's yes page gives no problems to new ladders, so it gets no use for them.
      const given: MaterialUse[] = row.ticked !== 1 ? [] : gaveSolutions.get(row.id) === undefined ? ["problems"] : ["problems", "solutions"];
      // A course file of this course that is also a practice file keeps the uses it had: it is still read as course material.
      const kept = courseFileOf.get(id)?.has(row.subject_code) === true ? usesInForce(materialRow(db, row.subject_code, id)) : [];
      setMaterial(db, row.subject_code, id, { uses: [...kept, ...given], sortedBy: "user", ...(row.offers === "" ? {} : { kind: row.offers }) }, clock);
    }
    // The course file now serves the practice file's courses too.
    for (const m of merges) store.update({ ...m.into, subjects: [...new Set([...m.into.subjects, ...m.practice.subjects])].sort(), practiceId: m.practice.id });
    db.prepare("INSERT INTO app_options (name, value) VALUES (?, '1') ON CONFLICT (name) DO UPDATE SET value = '1'").run(DONE);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  // The practice copies of merged files go only now, when the study record no longer names them.
  for (const m of merges) rmSync(m.folder, { recursive: true, force: true });
  if (existsSync(oldDir) && readdirSync(oldDir).length === 0) rmSync(oldDir, { recursive: true, force: true });
  if (result.moved > 0 || result.merged > 0) logEvent(db, "practice_files_moved", { ...result }, clock);
  return result;
}
