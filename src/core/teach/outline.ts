// Learn's Course outline and History (M22.10): every course's concepts under their chapters and sections, each with where its
// lesson stands; the finished lessons and re-teach units, newest first; and a finished one opened to read again. A finished
// lesson is kept as it was shown (the `lessons` row holds its blocks, the user's answers and the text of every passage it cited),
// so reading it again needs no model call, and nothing here changes it. Only the line at its top is worked out when it opens:
// whether its note, or a passage it cites, reads differently now.
import type { StudyDb } from "../db.ts";
import type { NoteStore } from "../notes/store.ts";
import { isDeeper } from "../librarian/lenses.ts";
import { conceptPlaces, courseSections, notePlaces, OTHER_SECTION, placesIn, type NotePlace } from "../librarian/sections.ts";
import { courseName } from "./lessons.ts";
import { deepestTaught } from "./taught.ts";
import type { Depth } from "../../shared/courses.ts";
import { reteachById } from "../review/reteach.ts";
import { bylineFromJson } from "../../shared/byline.ts";
import { claimSpans } from "../../shared/claims.ts";
import { inCourse } from "../../shared/learn-next.ts";
import { chapterRuns } from "../../shared/courses.ts";
import type { HistoryEntry, KeptLessonView, LearnEntry, LearnList, LearnOutline, OutlineChapter, OutlineCourse, OutlineLesson, OutlineSection, PassageChange } from "../../shared/learn.ts";
import type { Answers, Lesson } from "../../shared/lesson.ts";
import type { Note } from "../../shared/notes.ts";
import { noteHash } from "./claims-io.ts";
import { lessonAsks } from "./lesson-asks.ts";

/** How each started concept was started, by note id: by a lesson, its class, a Studied before mark, or a split. */
function startsOf(db: StudyDb): Map<string, string> {
  const rows = db.prepare("SELECT note_id, how FROM concept_starts").all() as { note_id: string; how: string }[];
  return new Map(rows.map((r) => [r.note_id, r.how] as const));
}

/** Revisit the first lesson that met the course's need. A later Deeper lesson
 * belongs to the courses that needed the extra depth. */
function finishedOf(db: StudyDb) {
  const rows = db.prepare(
    "SELECT id, note_id, depth, finished_at, finished_study_day FROM lessons WHERE state = 'finished' AND finished_at IS NOT NULL ORDER BY finished_at, id",
  ).all() as { id: number; note_id: string; depth: Depth | null; finished_at: string; finished_study_day: string | null }[];
  const byNote = new Map<string, typeof rows>();
  for (const r of rows) byNote.set(r.note_id, [...(byNote.get(r.note_id) ?? []), r]);
  return (id: string, depth?: Depth) => {
    const versions = byNote.get(id);
    const row = depth === undefined ? versions?.at(-1) : versions?.find((v) => v.depth === null || !isDeeper(depth, v.depth));
    return row === undefined ? undefined : { lessonId: row.id, at: row.finished_at, day: row.finished_study_day ?? row.finished_at.slice(0, 10) };
  };
}

/**
 * Every course with an approved plan, in the order the courses were made, with its concepts under their chapters and sections in
 * the course's own order (the Library's contents show the same). `list` is the Learn list, which says where each lesson it holds
 * stands. A note no plan lists stands under "Other concepts" at the end of its course. `paused` says why the lessons asked for
 * together are not being written now, when something holds them.
 */
export function learnOutline(db: StudyDb, notes: NoteStore, list: LearnList, paused: string | null = null): LearnOutline {
  const entries = new Map<string, LearnEntry>([...list.entries, ...list.studiedBefore].map((e) => [e.id, e] as const));
  const finished = finishedOf(db);
  const known = deepestTaught(db);
  const starts = startsOf(db);
  const asks = lessonAsks(db);
  const allNotes = notes.list();
  const noteById = new Map(allNotes.map((n) => [n.id, n] as const));
  const all = conceptPlaces(db);
  const planned = new Set(all.map((c) => c.noteId));
  // A note several courses hold is written by one of them; the others' rows call it "existing" from the start.
  const writing = new Map(all.filter((c) => c.status === "writing" || c.status === "failed").map((c) => [c.noteId, c.status as "writing" | "failed"] as const));
  const subjects = db.prepare("SELECT code, name FROM subjects ORDER BY position").all() as { code: string; name: string }[];

  // A lesson that goes deeper is listed in the courses that need the depth it teaches; a course its finished lesson served already
  // shows that lesson as finished.
  const lessonOf = (course: { code: string; name: string }, id: string, planTitle: string, depth?: Depth): OutlineLesson => {
    const shared = entries.get(id);
    const how = startedByOf(known.get(id)?.how) ?? startedByOf(starts.get(id));
    const deeperHere = shared?.deeper != null && depth !== undefined && isDeeper(depth, shared.deeper.from);
    const entry = shared === undefined || shared.noteToWrite !== undefined || (shared.deeper !== null && !deeperHere)
      ? undefined : inCourse(shared, course.code, course.name);
    const done = deeperHere ? undefined : finished(id, depth);
    const available = done !== undefined || entry !== undefined || starts.has(id);
    const noteState = available ? null : (writing.get(id) ?? (noteById.has(id) ? "unchecked" : "waiting"));
    return {
      id,
      title: noteById.get(id)?.title ?? planTitle,
      state: done !== undefined ? "finished" : entry !== undefined ? "listed" : "unlisted",
      finished: done ?? null,
      entry: done !== undefined ? null : (entry ?? null),
      startedBy: done !== undefined || deeperHere ? null : how === "class" && shared?.startedBy === "early" ? "early" : how,
      started: starts.has(id),
      noteState,
      asked: asks.get(id) === null && (entry?.status === "none" || noteState !== null) && done === undefined,
    };
  };
  // A chapter's next lesson is the one under way; else its first concept not started yet, or its first that this course needs taken deeper.
  const chapterOf = (key: string, title: string, kind: "chapter" | "section", again: boolean, sections: OutlineSection[]): OutlineChapter => {
    const all = sections.flatMap((s) => s.lessons);
    const next = all.find((l) => l.entry?.status === "in_progress") ?? all.find((l) => !starts.has(l.id) || (l.state === "listed" && l.entry?.deeper != null));
    const written = all.filter((l) => l.finished !== null || l.entry?.status === "written" || l.entry?.status === "in_progress");
    return { key, title, kind, again, sections, total: all.length, started: all.filter((l) => starts.has(l.id)).length, written: written.length, next: next?.title ?? null };
  };

  const courses: OutlineCourse[] = [];
  for (const subject of subjects) {
    const rows = all.filter((c) => c.subject === subject.code && c.status !== "dropped");
    const rowOf = new Map(rows.map((r) => [r.key, r] as const));
    const chapters = chapterRuns(courseSections(db, subject.code, rows)).map((run) =>
      chapterOf(
        run.key,
        run.chapter ?? run.sections[0]?.title ?? OTHER_SECTION,
        run.chapter === null ? "section" : "chapter",
        run.again,
        run.sections.map((s) => ({ title: s.title, lessons: s.concepts.map((c) => lessonOf(subject, rowOf.get(c.key)?.noteId ?? c.key, c.title, rowOf.get(c.key)?.depth)) })),
      ),
    );
    const others = allNotes.filter((n) => !planned.has(n.id) && n.subject === subject.name).map((n) => lessonOf(subject, n.id, n.title));
    if (others.length > 0) {
      const last = chapters.at(-1);
      if (last !== undefined && last.kind === "section" && last.title === OTHER_SECTION) {
        const section = last.sections[0] as OutlineSection;
        chapters[chapters.length - 1] = chapterOf(last.key, last.title, "section", false, [{ title: section.title, lessons: [...section.lessons, ...others] }]);
      } else {
        chapters.push(chapterOf("other-notes", OTHER_SECTION, "section", false, [{ title: OTHER_SECTION, lessons: others }]));
      }
    }
    const count = chapters.reduce((n, c) => n + c.total, 0);
    if (count > 0) courses.push({ code: subject.code, name: subject.name, count, chapters });
  }
  return { courses, paused };
}

function startedByOf(how: string | undefined): OutlineLesson["startedBy"] {
  return how === "class" || how === "studied" || how === "split" ? how : null;
}

/**
 * Where a note stands now: its course (code and name) and its chapter, or its section where that stands outside a chapter. A lesson
 * written for one course (`writtenFor`, its code) stands in that course while the course still holds the note.
 */
function placeFinder(db: StudyDb, notes: NoteStore, concepts: ReturnType<typeof conceptPlaces>): (noteId: string, subjectThen: string, writtenFor?: string | null) => { course: string | null; courseCode: string | null; chapter: string | null } {
  const places = notePlaces(db, concepts);
  const subjects = db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[];
  const nameOf = new Map(subjects.map((s) => [s.code, s.name] as const));
  const codeOf = new Map(subjects.map((s) => [s.name, s.code] as const));
  const planCourse = new Map<string, string>();
  for (const c of concepts) if (c.status !== "dropped" && !planCourse.has(c.noteId)) planCourse.set(c.noteId, c.subject);
  const notesById = new Map<string, Note | null>();
  const coursePlaces = new Map<string, Map<string, NotePlace>>();
  const placeIn = (code: string, noteId: string): NotePlace | undefined => {
    if (!coursePlaces.has(code)) coursePlaces.set(code, placesIn(db, code));
    return coursePlaces.get(code)?.get(noteId);
  };
  return (noteId, subjectThen, writtenFor = null) => {
    const own = writtenFor === null ? undefined : placeIn(writtenFor, noteId);
    let code = own !== undefined ? writtenFor : (planCourse.get(noteId) ?? null);
    if (code === null) {
      if (!notesById.has(noteId)) notesById.set(noteId, notes.read(noteId));
      code = codeOf.get(notesById.get(noteId)?.subject ?? subjectThen) ?? null;
    }
    const place = own ?? places.get(noteId);
    return { course: code === null ? null : (nameOf.get(code) ?? null), courseCode: code, chapter: place === undefined ? null : (place.chapter ?? place.section) };
  };
}

/** Every finished lesson and every unit of a finished re-teach, newest first; the units of one re-teach in their order. */
export function lessonHistory(db: StudyDb, notes: NoteStore): HistoryEntry[] {
  const concepts = conceptPlaces(db);
  const placeOf = placeFinder(db, notes, concepts);
  const finished = finishedOf(db);
  const served = new Map<number, string[]>();
  for (const c of concepts) {
    if (c.status === "dropped") continue;
    const version = finished(c.noteId, c.depth);
    if (version !== undefined) served.set(version.lessonId, [...(served.get(version.lessonId) ?? []), c.subject]);
  }
  const lessons = db
    .prepare(
      `SELECT id, note_id, json_extract(lesson, '$.conceptTitle') AS title, json_extract(lesson, '$.subject') AS subject, course, opened_from, finished_at, finished_study_day
       FROM lessons WHERE state = 'finished' AND finished_at IS NOT NULL`,
    )
    .all() as { id: number; note_id: string; title: string; subject: string; course: string | null; opened_from: string | null; finished_at: string; finished_study_day: string }[];
  const units = db
    .prepare(
      `SELECT r.id AS id, CAST(j.key AS INTEGER) AS unit, json_extract(j.value, '$.noteId') AS note_id, json_extract(j.value, '$.title') AS title,
              json_extract(j.value, '$.lesson.subject') AS subject, r.finished_at AS finished_at, r.finished_study_day AS finished_study_day
       FROM reteaches r, json_each(r.units) j WHERE r.state = 'finished' AND r.finished_at IS NOT NULL`,
    )
    .all() as { id: number; unit: number; note_id: string; title: string; subject: string; finished_at: string; finished_study_day: string }[];
  const entries: HistoryEntry[] = [
    ...lessons.map((r): HistoryEntry => {
      const place = placeOf(r.note_id, r.subject, r.course);
      const others = served.get(r.id)?.filter((code) => code !== place.courseCode) ?? [];
      if (r.opened_from !== null && r.opened_from !== place.courseCode && !others.includes(r.opened_from)) others.push(r.opened_from);
      return { kind: "lesson", id: r.id, unit: 0, title: r.title, ...place, ...(others.length > 0 ? { alsoServed: others } : {}), at: r.finished_at, day: r.finished_study_day };
    }),
    ...units.map((r): HistoryEntry => ({ kind: "reteach", id: r.id, unit: r.unit, title: r.title, ...placeOf(r.note_id, r.subject), at: r.finished_at, day: r.finished_study_day })),
  ];
  return entries.sort((a, b) => b.at.localeCompare(a.at) || a.unit - b.unit || b.id - a.id);
}

/** The passages a lesson cites whose words read differently in their note now, or are gone from it, in the order the lesson keeps them. */
export function passageChanges(lesson: Lesson, notes: NoteStore): PassageChange[] {
  const read = new Map<string, Note | null>();
  const changes: PassageChange[] = [];
  for (const citation of Object.values(lesson.citations)) {
    if (citation.claimText === "") continue;
    const { note: noteId, claim } = citation.ref;
    if (!read.has(noteId)) read.set(noteId, notes.read(noteId));
    const note = read.get(noteId) ?? null;
    const span = note === null ? undefined : claimSpans(note.body).find((s) => s.id === claim);
    const now = note === null || span === undefined ? null : note.body.slice(span.start, span.anchorStart).trim();
    if (now !== citation.claimText) changes.push({ noteId, claim, noteTitle: note?.title ?? citation.noteTitle, then: citation.claimText, now });
  }
  return changes;
}

/** A finished lesson to read again, or null when there is no such finished lesson. */
export function keptLesson(db: StudyDb, studyDir: string, notes: NoteStore, lessonId: number): KeptLessonView | null {
  const row = db.prepare("SELECT id, note_id, note_hash, lesson, answers, author, written_at, finished_at, course, depth FROM lessons WHERE id = ? AND state = 'finished'").get(lessonId) as
    | { id: number; note_id: string; note_hash: string; lesson: string; answers: string; author: string; written_at: string; finished_at: string | null; course: string | null; depth: Depth | null }
    | undefined;
  if (row === undefined) return null;
  const kept = JSON.parse(row.lesson) as Lesson;
  // The name the course it was written for has now, as an open lesson shows it (LessonService.viewOf).
  const lesson = { ...kept, subject: courseName(db, row.course) ?? notes.read(row.note_id)?.subject ?? kept.subject };
  return {
    lesson,
    byline: bylineFromJson(row.author, row.written_at),
    depth: row.depth,
    answers: JSON.parse(row.answers) as Answers,
    finishedAt: row.finished_at ?? row.written_at,
    lessonId: row.id,
    noteChanged: row.note_hash !== noteHash(studyDir, row.note_id),
    changes: passageChanges(kept, notes),
  };
}

/** One unit of a finished re-teach to read again, or null when there is no such unit. A re-teach keeps no fingerprint of its note. */
export function keptReteachUnit(db: StudyDb, notes: NoteStore, reteachId: number, unit: number): KeptLessonView | null {
  const r = reteachById(db, reteachId);
  const stored = r?.units[unit];
  if (r === undefined || r.state !== "finished" || stored === undefined) return null;
  const finishedAt = (db.prepare("SELECT finished_at FROM reteaches WHERE id = ?").get(reteachId) as { finished_at: string | null }).finished_at;
  return {
    lesson: { ...stored.lesson, subject: notes.read(stored.noteId)?.subject ?? stored.lesson.subject },
    byline: r.byline,
    depth: null,
    answers: r.answers[unit] ?? {},
    finishedAt: finishedAt ?? "",
    lessonId: null,
    noteChanged: false,
    changes: passageChanges(stored.lesson, notes),
  };
}
