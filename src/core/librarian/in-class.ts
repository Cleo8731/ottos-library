// Courses learned in class (M27, the user, 2026-12-07). The user's class teaches such a course, so a concept does not wait for a lesson in
// Learn: it is started the
// day its note is written, with no lesson (concept_starts.how = 'class'). Review then treats it like a concept whose lesson went well
// (its first review comes about 16 days on, sooner when a goal raises its target) and Practice lists its skill in New. Learn still lists
// the concept until the user finishes a lesson on it, for when they want one.
//
// A course whose timetable has days follows the class's pace (milestone 5b, step 6; timetable/pace.ts): a concept the timetable
// places on a topic starts once the class has covered that topic, so a textbook given on the first day is not studied all at once.
// The timetable never locks a concept (the user, 2026-12-09): "Start now" on its topic starts it, and so does a lesson in Learn. A
// concept the timetable places on no topic starts when its note is written, as in a course with no timetable.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import { timetablePace, type Pace, type PacedTopic } from "../timetable/pace.ts";
import { takeBackStart } from "./studied.ts";
import { conceptRows, type ConceptRow } from "./state.ts";

/** True when the course is learned in class. */
export function isInClass(db: StudyDb, subject: string): boolean {
  return db.prepare("SELECT 1 FROM subjects WHERE code = ? AND in_class = 1").get(subject) !== undefined;
}

/** A concept's note is there to study: written by this course, or an existing note it reuses. */
const isWritten = (row: ConceptRow): boolean => row.status === "done" || row.status === "existing";

/** The class's pace on a course's timetable; null when the course is not learned in class, or its timetable gives no pace. */
export function classPace(db: StudyDb, subject: string, today: string): Pace | null {
  return isInClass(db, subject) ? timetablePace(db, subject, today) : null;
}

/** A note that waits for its class, with the course and the topic it waits for. */
export interface ClassWait {
  subject: string;
  topic: PacedTopic;
}

/**
 * The notes that wait for their class on a day, by note id. A note several courses hold waits only when every course learned in
 * class that holds it has it on topics its class has not covered; it then waits for the topic covered first.
 */
export function classWaits(db: StudyDb, today: string): Map<string, ClassWait> {
  const waits = new Map<string, ClassWait>();
  const free = new Set<string>();
  for (const { code } of db.prepare("SELECT code FROM subjects WHERE in_class = 1").all() as { code: string }[]) {
    const pace = timetablePace(db, code, today);
    for (const row of conceptRows(db, code)) {
      if (row.status === "dropped") continue;
      const topic = pace?.waits.get(row.key);
      if (topic === undefined) free.add(row.noteId);
      else {
        const other = waits.get(row.noteId);
        if (other === undefined || (topic.coverDay as string) < (other.topic.coverDay as string)) waits.set(row.noteId, { subject: code, topic });
      }
    }
  }
  for (const noteId of free) waits.delete(noteId);
  return waits;
}

/** Starts a concept with no lesson, as learned in class; true when it was not started before. */
function startInClass(db: StudyDb, noteId: string, at: Date): boolean {
  return Number(db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, 'class', NULL)").run(noteId, timestamp(at), studyDayOf(at)).changes) > 0;
}

/**
 * Starts a concept whose note has just been written, when its course is learned in class; returns its note id, or null when it was
 * not started now (the course is taught by the app, the concept was started already, or it waits for its class).
 */
export function startIfInClass(db: StudyDb, subject: string, key: string, clock: Clock = systemClock): string | null {
  if (!isInClass(db, subject)) return null;
  const row = conceptRows(db, subject).find((c) => c.key === key);
  if (row === undefined || !isWritten(row)) return null;
  const at = clock();
  if (classWaits(db, studyDayOf(at)).has(row.noteId)) return null;
  return startInClass(db, row.noteId, at) ? row.noteId : null;
}

/**
 * Starts every written note of the courses learned in class (or of one course) that is not started yet and does not wait for its
 * class, and returns their ids. The app runs it as it opens, so the notes written before a course became one learned in class
 * start too, and so do the notes of the topics a class has covered since the app was last open.
 */
export function startClassNotes(db: StudyDb, clock: Clock = systemClock, subject?: string): string[] {
  const at = clock();
  const codes = subject === undefined ? (db.prepare("SELECT code FROM subjects WHERE in_class = 1").all() as { code: string }[]).map((r) => r.code) : isInClass(db, subject) ? [subject] : [];
  const waits = classWaits(db, studyDayOf(at));
  const started: string[] = [];
  for (const code of codes) for (const row of conceptRows(db, code)) if (row.status !== "dropped" && isWritten(row) && !waits.has(row.noteId) && startInClass(db, row.noteId, at)) started.push(row.noteId);
  return started;
}

export interface ClassEffect {
  /** The note ids started now, for Review to write their questions and Practice to list their skills. */
  started: string[];
  /** How many concepts stay started although their start would be taken back, because the user has already worked on them. */
  kept: number;
}

/**
 * Brings a course's class starts in step with its class's pace, after its timetable changed or a day passed. The notes of the
 * topics the class has covered start. The class starts of the notes that now wait are taken back, unless the user has worked on
 * the concept since (a Review answer, a Practice result): such a concept stays started.
 */
export function keepClassPace(db: StudyDb, subject: string, clock: Clock = systemClock): ClassEffect {
  if (!isInClass(db, subject)) return { started: [], kept: 0 };
  let started: string[] = [];
  let kept = 0;
  db.exec("BEGIN");
  try {
    started = startClassNotes(db, clock, subject);
    const waits = classWaits(db, studyDayOf(clock()));
    const byClass = new Set((db.prepare("SELECT note_id FROM concept_starts WHERE how = 'class'").all() as { note_id: string }[]).map((r) => r.note_id));
    for (const row of conceptRows(db, subject)) if (waits.has(row.noteId) && byClass.has(row.noteId) && !takeBackStart(db, row.noteId, "class")) kept += 1;
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { started, kept };
}

/**
 * Sets whether a course made from the user's pages is learned in class. Turning it on starts every written note at once. Turning it off
 * takes back the class starts of the concepts the user has not worked on since (no Review answer, no Practice result), so they wait for
 * their lessons in Learn again; a concept they have answered or practised stays started.
 */
export function setInClass(db: StudyDb, subject: string, inClass: boolean, clock: Clock = systemClock): ClassEffect {
  let started: string[] = [];
  let kept = 0;
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE subjects SET in_class = ? WHERE code = ? AND mode = 'course'").run(inClass ? 1 : 0, subject);
    if (inClass) started = startClassNotes(db, clock, subject);
    else {
      const notes = new Set(conceptRows(db, subject).map((r) => r.noteId));
      const starts = (db.prepare("SELECT note_id FROM concept_starts WHERE how = 'class'").all() as { note_id: string }[]).map((r) => r.note_id);
      // A note several courses hold keeps its start while another course that holds it is still learned in class.
      const otherClass = new Set(
        (db.prepare("SELECT pc.note_id FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code WHERE s.in_class = 1 AND pc.status <> 'dropped'").all() as { note_id: string }[]).map((r) => r.note_id),
      );
      for (const noteId of starts) if (notes.has(noteId) && !otherClass.has(noteId) && !takeBackStart(db, noteId, "class")) kept += 1;
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { started, kept };
}
