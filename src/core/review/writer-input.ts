// Gathering what the Review question writer is given for one concept (RD-24): the note in full
// with its claims and depth, its prerequisites and other linked notes in full (or as short
// summaries when the Saving usage option is on), a linked concept whose note is not written yet
// from its plan entry, the finished lesson's win and "taught" line, the last questions on the concept
// (or, for a concept just out of its lesson, the lesson's practice questions), the latest probing
// assessment, and About me and the goals.
//
// This reads the database and the notes and returns plain data (`ReviewWriterInput`); the writer
// itself (questions.ts) never reads either, so a test script can hand it made-up histories.
import type { StudyDb } from "../db.ts";
import { noteIdsIn } from "../../shared/notes.ts";
import type { Note } from "../../shared/notes.ts";
import { questionsOf, type Answers, type Lesson } from "../../shared/lesson.ts";
import type { Depth } from "../../shared/courses.ts";
import type { JustTaught, KeyMistake, LinkedShell, PastAssessment, PastQuestion, ReviewWriterInput, WriterNote } from "../../shared/review.ts";
import { highestDepth, isDeeper, lensesOf, type Lens } from "../librarian/lenses.ts";
import { DEPTHS } from "../../shared/courses.ts";
import { shellView } from "../librarian/shells.ts";
import type { NoteStore } from "../notes/store.ts";
import { summariesOfLinkedNotes } from "../options.ts";
import { readClaims } from "../teach/claims-io.ts";
import { lessonLearner, type LessonLearner } from "../teach/learner-context.ts";
import { describePastQuestion } from "./past.ts";
import { noteSummary } from "./note-summary.ts";

export interface WriterInputDeps {
  db: StudyDb;
  studyDir: string;
  notes: NoteStore;
  /** About me and the goals; by default the ones saved at the first run. */
  learner?: () => LessonLearner;
}

/** What only later builds can supply, since the tables for them do not exist yet. */
export interface WriterInputExtras {
  /** The user's last answered Review questions on the concept, latest first. Empty or absent for a concept with none. */
  history?: PastQuestion[];
  /** The concept's latest probing assessment. */
  assessment?: PastAssessment;
  /** The question dropped by "The key is wrong" that this one replaces (RD-36). */
  keyMistake?: KeyMistake;
}

const DEPTH_WHEN_UNKNOWN: Depth = "Understand";

/** A note read from the store as the writer gets it, or null when it has no claims file yet (it is not ready to study). */
export function writerNote(deps: WriterInputDeps, note: Note): WriterNote | null {
  const claims = readClaims(deps.studyDir, note.id);
  return claims === null
    ? null
    : { id: note.id, title: note.title, subject: note.subject, terms: note.terms, prerequisites: note.prerequisites, body: note.body, sources: note.sources, claims };
}

/**
 * The notes linked to this one that the writer may use as neighbours: those it builds on, its parent
 * idea, the notes it follows from, and any note its text links to. In order, each once, never itself.
 */
export function linkedIds(note: Note): string[] {
  const ids = [...note.prerequisites, ...(note.kindOf === null ? [] : [note.kindOf]), ...note.followsFrom.flatMap((f) => f.premises), ...noteIdsIn(note.body)];
  return [...new Set(ids)].filter((id) => id !== note.id);
}

/**
 * The depth Review asks at: the course plans' depth, but never deeper than the finished lesson taught (a course added later can ask
 * more of a shared note; until its deeper lesson is finished, Review keeps to what was taught).
 */
function reviewDepth(planned: Depth, taughtAt: Depth | null): Depth {
  return taughtAt !== null && isDeeper(planned, taughtAt) ? taughtAt : planned;
}

/** The concept's depth from the course plans: the highest any course that holds it gives it (SN-9); Understand for a note no plan holds. */
function depthOf(lenses: readonly Lens[]): Depth {
  return highestDepth(lenses.map((l) => l.depth)) ?? DEPTH_WHEN_UNKNOWN;
}

/**
 * The concept's latest finished lesson: its win and its "taught" line, given with every Review question so the writer keeps to what
 * the lesson taught (the user, 2026-12-16), and its practice questions with the user's answers, given only before the first Review
 * question (`withPractice`), since the Review history takes their place after that. Also the depth the lesson was written for, when
 * it was saved.
 */
function finishedLesson(db: StudyDb, noteId: string, withPractice: boolean): { taught: JustTaught; depth: Depth | null } | undefined {
  const row = db.prepare("SELECT lesson, answers, finished_study_day, depth FROM lessons WHERE note_id = ? AND state = 'finished' ORDER BY id DESC LIMIT 1").get(noteId) as
    | { lesson: string; answers: string; finished_study_day: string | null; depth: string | null }
    | undefined;
  if (row === undefined) return undefined;
  const lesson = JSON.parse(row.lesson) as Lesson;
  const answers = JSON.parse(row.answers) as Answers;
  const practice = withPractice ? questionsOf(lesson).map((q) => describePastQuestion(q, answers[q.id], row.finished_study_day ?? "")) : [];
  const depth = (DEPTHS as readonly string[]).includes(row.depth ?? "") ? (row.depth as Depth) : null;
  return { taught: { win: lesson.win, taught: lesson.taught, practice }, depth };
}

/** The writer's input for one concept, or null when the concept's note is missing or not ready (no claims file). */
export function gatherWriterInput(deps: WriterInputDeps, noteId: string, extras: WriterInputExtras = {}): ReviewWriterInput | null {
  const note = deps.notes.read(noteId);
  const concept = note === null ? null : writerNote(deps, note);
  if (note === null || concept === null) return null;

  const written = deps.notes.ids();
  const summarise = summariesOfLinkedNotes(deps.db);
  const prerequisites: WriterNote[] = [];
  const linkedFull: WriterNote[] = [];
  const linkedSummaries: ReviewWriterInput["linkedSummaries"] = [];
  const linkedShells: LinkedShell[] = [];
  for (const id of linkedIds(note)) {
    const other = written.has(id) ? deps.notes.read(id) : null;
    if (other === null) {
      // Not written yet: given from its plan entry, never read as a file (Neon decisions row 31). An id with neither a note nor a plan entry is left out.
      const shell = shellView(deps.db, id, written);
      if (shell !== null) linkedShells.push({ id, title: shell.title, idea: shell.idea });
      continue;
    }
    const given = writerNote(deps, other);
    if (given === null) continue;
    if (note.prerequisites.includes(id)) prerequisites.push(given);
    else if (summarise) linkedSummaries.push(noteSummary(given));
    else linkedFull.push(given);
  }

  const history = extras.history ?? [];
  const lesson = finishedLesson(deps.db, noteId, history.length === 0);
  const learner = (deps.learner ?? ((): LessonLearner => lessonLearner(deps.db)))();
  const lenses = lensesOf(deps.db, noteId);
  return {
    concept,
    depth: reviewDepth(depthOf(lenses), lesson?.depth ?? null),
    ...(lenses.length === 0 ? {} : { lenses: lenses.map((l) => ({ subject: l.subject, course: l.subjectName, depth: l.depth, depthReason: l.depthReason, whyHere: l.whyHere })) }),
    prerequisites,
    linkedFull,
    linkedSummaries,
    linkedShells,
    history,
    ...(lesson === undefined ? {} : { justTaught: lesson.taught }),
    ...(extras.assessment === undefined ? {} : { assessment: extras.assessment }),
    ...(extras.keyMistake === undefined ? {} : { keyMistake: extras.keyMistake }),
    aboutMe: learner.aboutMe,
    goal: learner.goal,
  };
}
