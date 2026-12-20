// One memory starts on one day. How far the learner knows the idea can change afterwards, as
// lessons, ticks and classes meet different courses' requirements (the user, 2026-12-19).
import type { StudyDb } from "../db.ts";
import type { Depth } from "../../shared/courses.ts";
import { deepestLens, isDeeper, lensesOf } from "../librarian/lenses.ts";
import { timestamp } from "../clock.ts";
import { studiedTimes } from "../librarian/marks.ts";
import { studyDayOf } from "../study-day.ts";

export interface Taught {
  lessonId: number | null;
  course: string | null;
  depth: Depth;
  how: "lesson" | "studied" | "class" | "split" | "work";
  /** The first study day this depth was reached, even when a later lesson also taught it. */
  finishedDay: string;
}

/**
 * The deepest knowledge of each note, or just `noteId`. A tick and a class each count only for
 * their course's depth. At equal depths give the Teacher a real lesson if there is one.
 */
export function deepestTaught(db: StudyDb, noteId?: string): Map<string, Taught> {
  const taught = new Map<string, Taught>();
  const add = (id: string, evidence: Taught): void => {
    const known = taught.get(id);
    if (known === undefined || isDeeper(evidence.depth, known.depth)) taught.set(id, evidence);
    else if (known.depth === evidence.depth) {
      const finishedDay = known.finishedDay < evidence.finishedDay ? known.finishedDay : evidence.finishedDay;
      // In the absence of a lesson, the learner's explicit mark is the clearest
      // starting point for the Teacher, even if a class also covered this depth.
      const preferTick = evidence.how === "studied" && known.how === "class";
      taught.set(id, { ...(preferTick ? evidence : known), finishedDay });
    }
  };
  const args = noteId === undefined ? [] : [noteId];
  const lessons = db.prepare(
    `SELECT id, note_id, course, depth, finished_study_day FROM lessons
     WHERE state = 'finished' AND depth IS NOT NULL${noteId === undefined ? "" : " AND note_id = ?"} ORDER BY finished_at, id`,
  ).all(...args) as { id: number; note_id: string; course: string | null; depth: Depth; finished_study_day: string | null }[];
  for (const r of lessons) add(r.note_id, { how: "lesson", lessonId: r.id, course: r.course, depth: r.depth, finishedDay: r.finished_study_day ?? "" });

  const rows = db.prepare(
    `SELECT cs.note_id, cs.study_day, pc.subject_code, pc.depth, pc.class_day
     FROM concept_starts cs JOIN plan_concepts pc ON pc.note_id = cs.note_id
     WHERE pc.status IN ('done', 'existing')${noteId === undefined ? "" : " AND cs.note_id = ?"}
     ORDER BY pc.position, pc.subject_code`,
  ).all(...args) as { note_id: string; study_day: string; subject_code: string; depth: Depth; class_day: string | null }[];
  const ticks = new Map<string, Map<string, string>>();
  const days = new Map<string, string>();
  for (const r of rows) {
    const course = r.subject_code;
    if (!ticks.has(course)) ticks.set(course, studiedTimes(db, course, noteId));
    const at = ticks.get(course)?.get(r.note_id);
    if (at !== undefined) {
      if (!days.has(at)) days.set(at, studyDayOf(new Date(at)));
      const day = days.get(at) as string;
      add(r.note_id, { how: "studied", lessonId: null, course, depth: r.depth, finishedDay: day > r.study_day ? day : r.study_day });
    }
    if (r.class_day !== null) add(r.note_id, { how: "class", lessonId: null, course, depth: r.depth, finishedDay: r.class_day });
  }

  const kept = db.prepare(
    `SELECT note_id, study_day, how, known_depth, known_course FROM concept_starts
     WHERE known_depth IS NOT NULL${noteId === undefined ? "" : " AND note_id = ?"}`,
  ).all(...args) as { note_id: string; study_day: string; how: string; known_depth: Depth; known_course: string | null }[];
  for (const r of kept) add(r.note_id, { how: r.how === "split" ? "split" : "work", lessonId: null, course: r.known_course, depth: r.known_depth, finishedDay: r.study_day });
  return taught;
}

/** SN-8 carries the old depth across once. Further study of the specific idea cannot
 * advance the general one. A lesson kept without a depth used its original plan. */
export function startSplit(db: StudyDb, noteId: string, olderId: string, at: Date): boolean {
  const known = deepestTaught(db, olderId).get(olderId);
  const plan = known === undefined ? deepestLens(lensesOf(db, olderId)) : undefined;
  return db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, known_course, known_depth) VALUES (?, ?, ?, 'split', ?, ?)").run(
    noteId, timestamp(at), studyDayOf(at), known?.course ?? plan?.subject ?? null, known?.depth ?? plan?.depth ?? "Understand",
  ).changes > 0;
}

/** Review asks at the planned depth, at most what is known. Older lessons without a depth keep their planned depth. */
export function askedDepth(planned: Depth, known: Depth | null): Depth {
  return known !== null && isDeeper(planned, known) ? known : planned;
}

export interface Start {
  day: string;
  how: string;
}

/** Apply skills open on the day Apply was reached. A lesson kept without a depth keeps its original opening day. */
export function skillOpenDay(start: Start | undefined, known: Pick<Taught, "depth" | "finishedDay"> | undefined): string | null {
  if (start === undefined) return null;
  if (known === undefined) return start.how === "lesson" ? start.day : null;
  if (known.depth !== "Apply") return null;
  return known.finishedDay > start.day ? known.finishedDay : start.day;
}

/** Every started note's start, by note id. */
export function startsOf(db: StudyDb, noteId?: string): Map<string, Start> {
  const rows = db.prepare(`SELECT note_id, study_day, how FROM concept_starts${noteId === undefined ? "" : " WHERE note_id = ?"}`)
    .all(...(noteId === undefined ? [] : [noteId])) as { note_id: string; study_day: string; how: string }[];
  return new Map(rows.map((r) => [r.note_id, { day: r.study_day, how: r.how }]));
}
