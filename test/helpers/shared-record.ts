// A shared note, the two courses' choices, one shared ladder and a waiting lesson.
import type { StudyDb } from "../../src/core/db.ts";
import { lensesOf } from "../../src/core/librarian/lenses.ts";
import { setMaterial } from "../../src/core/materials/uses.ts";
import { NoteStore, USER_WRITER } from "../../src/core/notes/store.ts";
import { insertItem } from "../../src/core/practice/items.ts";
import { recordResult, tooEasy } from "../../src/core/practice/rules.ts";
import { allEntries, insertEntry, patchEntry, replaceRungs } from "../../src/core/practice/store.ts";
import { patchWork } from "../../src/core/practice/work.ts";
import { SourceStore } from "../../src/core/sources/store.ts";
import { noteHash } from "../../src/core/teach/claims-io.ts";
import { LessonService } from "../../src/core/teach/lessons.ts";
import { deepestTaught } from "../../src/core/teach/taught.ts";
import type { ItemSpec } from "../../src/shared/practice.ts";
import { scriptedTeacher, simpleLesson } from "./lesson-fixtures.ts";
import { addQuestion, addSubject } from "./review-fixture.ts";

const day = "2026-08-12";
const clock = () => new Date(day + "T18:00:00Z");

export async function fillSharedRecord(db: StudyDb, dir: string): Promise<void> {
  const notes = await NoteStore.open(dir, db, clock);
  const sources = new SourceStore(dir, clock);
  const text = "Two tracks meet at a switch.";
  addSubject(db, "ra");
  addSubject(db, "tr");
  for (const subject of ["ra", "tr"]) {
    const source = sources.add({ kind: "yours", subject, title: "Tracks", short: "Tracks", text, original: Buffer.from(text), originalExtension: "txt", fileName: "tracks.txt", url: "", contentType: "text/plain" });
    setMaterial(db, subject, source.record.id, { uses: subject === "ra" ? ["teach"] : ["problems"], sortedBy: "user" }, clock);
  }
  const draft = { id: "lib-01", subject: "RA", title: "Switch", terms: ["switch"], prerequisites: [], kindOf: null, followsFrom: [], sources: [{ id: "yours-01", kind: "yours" as const }], body: text + "⟦c1⟧" };
  await notes.write({ draft, by: USER_WRITER, what: "Add switch", why: "For both courses.", claims: { claims: [{ id: "c1", status: "cited", basis: { kind: "quote", source: "yours-01", quote: text } }] } });
  db.exec(`
    INSERT INTO course_plans (subject_code, status, library_ids) VALUES ('ra','approved','[]'), ('tr','approved','["lib-01"]');
    INSERT INTO course_more (subject_code, status, pages, library_ids) VALUES ('tr','ready','["yours-01"]','["lib-01"]');
    INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at, section, class_day) VALUES
      ('ra','switch','lib-01',1,'Switch','Apply','Use it','{"key":"switch","needs":"Draw the switch."}','done','${day}','Rails',NULL),
      ('tr','junction','lib-01',2,'Junction','Apply','Route trains','{"key":"junction","needs":"Use it on a map."}','existing','${day}','Routes',NULL);
    INSERT INTO concept_starts (note_id, started_at, study_day, how, known_course, known_depth)
      VALUES ('lib-01','${clock().toISOString()}','${day}','split','ra','Understand');
  `);
  const lesson = new LessonService({ db, studyDir: dir, notes, clock, query: scriptedTeacher([simpleLesson("lib-01")]), tempRoot: dir });
  const opened = await lesson.open("lib-01", "tr");
  if (!opened.ok) throw new Error(opened.message);
  lesson.saveAnswers(opened.view.lessonId, { q1: { kind: "idk" } });
  db.prepare("UPDATE plan_concepts SET class_day = ? WHERE subject_code = 'ra'").run(day);
  db.prepare("INSERT INTO studied_concepts (subject_code, key, studied, set_at) VALUES ('tr','junction',1,?)").run(clock().toISOString());
  addQuestion(db, draft.id, { hash: noteHash(dir, draft.id) });
  const skill = { kind: "skill" as const, noteId: "lib-01", position: 1, title: "Draw a switch", task: "Show both paths.", recipe: null };
  const owner = insertEntry(db, { ...skill, subject: "ra", key: "switch", conceptKey: "switch", section: "Rails" }, clock);
  insertEntry(db, { ...skill, subject: "tr", key: "junction", conceptKey: "junction", section: "Routes" }, clock);
  patchEntry(db, owner, { joinedNewDay: day });
  const spec: ItemSpec = { origin: "written", bank: null, url: null, name: null, like: "Draw the paths.", insight: "Find the switch.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
  replaceRungs(db, owner, [{ number: 1, kind: "plain", items: [spec] }, { number: 2, kind: "varied", items: [spec] }], null, clock);
  const item = (rung: number, statement: string) => insertItem(db, {
    entryId: owner, rung, slot: 1, kind: "ladder", layer: "skill", basis: "key_points", referenceBy: "app", spec,
    content: { statement, name: null, url: null, nudge: null, reference: null, workspace: "text_box", checks: ["judge"], keyPoints: [], costs: null, answerKey: null, code: null, minutes: 3 },
  }, clock);
  recordResult({ db, clock }, { itemId: item(1, "Trace the two paths."), outcome: "pass" });
  tooEasy({ db, clock }, owner);
  patchWork(db, item(2, "Trace the return path."), { code: "Take the left track" }, clock);
}

/** Check the stored values and the answers the reopened app derives from them. */
export async function sharedRecord(db: StudyDb, dir: string) {
  const notes = await NoteStore.open(dir, db);
  const sources = new SourceStore(dir);
  const tables = ["course_plans", "course_more", "plan_concepts", "studied_concepts", "concept_starts", "lessons", "review_questions",
    "practice_entries", "practice_rungs", "practice_items", "practice_attempts", "practice_word", "practice_work", "materials"];
  return {
    rows: Object.fromEntries(tables.map((name) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()])),
    note: notes.read("lib-01"), claims: notes.claimsOf("lib-01"), source: sources.record("yours-01"), text: sources.text("yours-01"),
    lenses: lensesOf(db, "lib-01"), known: deepestTaught(db), skills: allEntries(db),
  };
}
