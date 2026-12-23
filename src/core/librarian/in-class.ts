// Courses learned in class (M27, the user, 2026-12-07). The user's class teaches such a course, so a concept does not wait for a lesson in
// Learn. Its coverage starts once the note is written and the class reaches it. Review then treats it like a concept whose lesson went well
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
import { isWritten, reconsiderStart } from "./studied.ts";
import { conceptRow, conceptRows } from "./state.ts";

/** True when the course is learned in class. */
export function isInClass(db: StudyDb, subject: string): boolean {
  return db.prepare("SELECT 1 FROM subjects WHERE code = ? AND in_class = 1").get(subject) !== undefined;
}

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

/**
 * The notes the user started by "Start now" while no class has covered them yet, by note id. They are started as if the class had
 * covered them, and Learn says which of the two it was.
 */
export function startedEarly(db: StudyDb, today: string): Set<string> {
  const early = new Set<string>();
  const covered = new Set<string>();
  for (const { code } of db.prepare("SELECT code FROM subjects WHERE in_class = 1").all() as { code: string }[]) {
    const topics = timetablePace(db, code, today)?.topics ?? [];
    for (const row of conceptRows(db, code)) {
      if (row.status === "dropped") continue;
      const on = topics.filter((t) => t.concepts.includes(row.key));
      if (on.length === 0 || on.some((t) => t.covered)) covered.add(row.noteId);
      else if (on.some((t) => t.started)) early.add(row.noteId);
    }
  }
  return new Set([...early].filter((id) => !covered.has(id)));
}

/** Record the course's own day even when another course already started Review. */
function startInClass(db: StudyDb, subject: string, key: string, noteId: string, at: Date, day: string): boolean {
  db.prepare("UPDATE plan_concepts SET class_day = ? WHERE subject_code = ? AND key = ? AND class_day IS NULL").run(day, subject, key);
  return Number(db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, 'class', NULL)").run(noteId, timestamp(at), day).changes) > 0;
}

/** The writing course may be taught by the app. Check every class that holds the newly written note. */
export function startIfInClass(db: StudyDb, subject: string, key: string, clock: Clock = systemClock): string | null {
  const row = conceptRow(db, subject, key);
  if (row === null || !isWritten(db, row)) return null;
  const at = clock();
  const day = studyDayOf(at);
  const holders = db.prepare(
    `SELECT pc.subject_code, pc.key FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
     WHERE pc.note_id = ? AND pc.status <> 'dropped' AND s.in_class = 1`,
  ).all(row.noteId) as { subject_code: string; key: string }[];
  let fresh = false;
  for (const h of holders) {
    if (timetablePace(db, h.subject_code, day)?.waits.has(h.key)) continue;
    if (startInClass(db, h.subject_code, h.key, row.noteId, at, day)) fresh = true;
  }
  return fresh ? row.noteId : null;
}

export interface ClassEffect {
  /** The note ids started now, for Review to write their questions and Practice to list their skills. */
  started: string[];
  /** How many concepts stay started although their start would be taken back, because the user has already worked on them. */
  kept: number;
}

/** Record only what this course's class has reached. If it moves back, other
 * courses' evidence still counts and the shared Review dates stay put. */
function followPace(db: StudyDb, subject: string, at: Date, active: boolean): ClassEffect {
  const day = studyDayOf(at);
  const waits = active ? timetablePace(db, subject, day)?.waits : undefined;
  const started: string[] = [];
  let kept = 0;
  const clear = db.prepare("UPDATE plan_concepts SET class_day = NULL WHERE subject_code = ? AND key = ? AND class_day IS NOT NULL");
  for (const row of conceptRows(db, subject)) {
    if (active && !waits?.has(row.key) && isWritten(db, row)) {
      if (startInClass(db, subject, row.key, row.noteId, at, day)) started.push(row.noteId);
    } else if (clear.run(subject, row.key).changes && reconsiderStart(db, row)) kept += 1;
  }
  return { started, kept };
}

/** Start written notes on opening the app, or when a course approves a plan with reused notes. */
export function startClassNotes(db: StudyDb, clock: Clock = systemClock, subject?: string): string[] {
  const codes = db.prepare(`SELECT code FROM subjects WHERE in_class = 1${subject === undefined ? "" : " AND code = ?"}`)
    .all(...(subject === undefined ? [] : [subject])) as { code: string }[];
  const at = clock();
  return codes.flatMap(({ code }) => followPace(db, code, at, true).started);
}

function applyClass(db: StudyDb, subject: string, clock: Clock, inClass?: boolean): ClassEffect {
  db.exec("BEGIN");
  try {
    if (inClass !== undefined) db.prepare("UPDATE subjects SET in_class = ? WHERE code = ? AND mode = 'course'").run(inClass ? 1 : 0, subject);
    const effect = followPace(db, subject, clock(), isInClass(db, subject));
    db.exec("COMMIT");
    return effect;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** Bring the course's starts in step with its timetable after a change of pace or day. */
export function keepClassPace(db: StudyDb, subject: string, clock: Clock = systemClock): ClassEffect {
  return isInClass(db, subject) ? applyClass(db, subject, clock) : { started: [], kept: 0 };
}

/** Turning a class off withdraws its coverage. Lessons, ticks, other classes and real work still count. */
export function setInClass(db: StudyDb, subject: string, inClass: boolean, clock: Clock = systemClock): ClassEffect {
  return applyClass(db, subject, clock, inClass);
}
