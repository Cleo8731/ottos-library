// How far a note has been taught, read the same way by every part of the app that turns on it: Learn (the lesson a course is still owed),
// Review (the depth a question is asked at, whether a note is asked about at all, and whether a waiting question still fits) and Practice
// (the day a skill opens). A depth a course gives a note is how well the user wants to know it; what was taught is the deepest finished
// lesson written for a depth. The two differ when a course planned later asks more of a note an earlier course taught (SN-15), and Review
// and Practice keep to what was taught until the lesson that goes deeper is finished (the user, 2026-12-17).
import type { StudyDb } from "../db.ts";
import type { Depth } from "../../shared/courses.ts";
import { isDeeper } from "../librarian/lenses.ts";

/** The deepest finished lesson on a note, among those written for a depth. */
export interface Taught {
  lessonId: number;
  course: string | null;
  depth: Depth;
  /** The study day it was finished: of lessons at the same depth, the first. */
  finishedDay: string;
}

/** The deepest finished lesson on each note that was written for a depth (`noteId` narrows it to one note), by note id. */
export function deepestTaught(db: StudyDb, noteId?: string): Map<string, Taught> {
  const rows = db
    .prepare(
      `SELECT id, note_id, course, depth, finished_study_day FROM lessons WHERE state = 'finished' AND depth IS NOT NULL${noteId === undefined ? "" : " AND note_id = ?"} ORDER BY id`,
    )
    .all(...(noteId === undefined ? [] : [noteId])) as { id: number; note_id: string; course: string | null; depth: Depth; finished_study_day: string | null }[];
  const taught = new Map<string, Taught>();
  for (const r of rows) {
    const known = taught.get(r.note_id);
    if (known === undefined || isDeeper(r.depth, known.depth)) taught.set(r.note_id, { lessonId: r.id, course: r.course, depth: r.depth, finishedDay: r.finished_study_day ?? "" });
  }
  return taught;
}

/**
 * The depth Review asks a note at: the depth its courses ask, never deeper than the lesson taught. A note no lesson taught at a known
 * depth (started by a Studied before mark, a class or a split, or a lesson kept with no depth) is asked at what its courses ask. A note
 * asked at Reference is not asked about: one only taught at Reference waits for the lesson that goes deeper.
 */
export function askedDepth(planned: Depth, taught: Depth | null): Depth {
  return taught !== null && isDeeper(planned, taught) ? taught : planned;
}

/** How a note was started, for `skillOpenDay`. */
export interface Start {
  day: string;
  /** 'lesson', or a start with no lesson: 'studied' (a Studied before mark), 'class' or 'split'. */
  how: string;
}

/**
 * The study day a skill (an Apply concept of a course) opens for Practice; null while it waits. It opens when its concept is started,
 * unless a lesson started it and no finished lesson has taught it at Apply yet: a note taught at a shallower depth for another course waits
 * for the lesson that takes it to Apply, then opens on the day that lesson was finished. A start with no lesson (a mark, a class, a split)
 * is the user's word that they know it, and a course learned in class needs no lesson (the user, 2026-12-07).
 */
export function skillOpenDay(start: Start | undefined, taught: Taught | undefined, inClass: boolean): string | null {
  if (start === undefined) return null;
  if (inClass || start.how !== "lesson" || taught === undefined) return start.day;
  if (taught.depth !== "Apply") return null;
  return taught.finishedDay > start.day ? taught.finishedDay : start.day;
}

/** Every started note's start, by note id. */
export function startsOf(db: StudyDb): Map<string, Start> {
  return new Map((db.prepare("SELECT note_id, study_day, how FROM concept_starts").all() as { note_id: string; study_day: string; how: string }[]).map((r) => [r.note_id, { day: r.study_day, how: r.how }]));
}
