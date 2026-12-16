// How many notes a plan's yes sets writing at once, for the line beside the yes button (the user, 2026-12-16: the user should know
// how many notes are written the moment they confirm a plan). The yes is played on copies of the rows with the writer's own rules
// (ahead.ts): the concepts ticked studied before are written with the notes they build on, a note another course has planned and
// this plan reuses is written by that course, and the notes kept ahead of the user in Learn are written in teaching order. Nothing is
// saved, and the number follows the ticks as the user changes them.
import type { AtYesView, PlanConcept } from "../../shared/courses.ts";
import { isNoteId } from "../../shared/notes.ts";
import { nextShells, notesNeeded, shellsToRelease, type ConceptRef, type CourseRows } from "./ahead.ts";
import type { ConceptRow } from "./state.ts";

export interface AtYesInput {
  subject: string;
  /** The course's rows before the yes: none for a course's own plan, the course's concepts for a plan of pages added later. */
  before: readonly ConceptRow[];
  /** The concepts the yes adds, in teaching order (conceptsToWrite), each with whether it is ticked studied before. */
  added: readonly { concept: PlanConcept; studied: boolean }[];
  /** The concepts of the course already counted as studied before (for a plan of pages added later). */
  studiedBefore: ReadonlySet<string>;
  /** The course plan's forward links, which the writer waits on (dependenciesOf). */
  forward: CourseRows["forward"];
  /** Every other approved course, whose planned notes this plan may need. */
  others: readonly CourseRows[];
  /** The notes started already (startedNoteIds). */
  started: ReadonlySet<string>;
  /** A course learned in class has every note written at once. */
  inClass: boolean;
}

/**
 * What the yes adds to the writing: the notes written with it, in this course and the others, less those that would be written anyway
 * without it; and how many of them are of concepts ticked studied before.
 */
export function writtenAtYes(input: AtYesInput): AtYesView {
  const without = play(input, []);
  let total = 0;
  let studied = 0;
  for (const [id, ticked] of play(input, input.added)) {
    if (without.has(id)) continue;
    total += 1;
    if (ticked) studied += 1;
  }
  return { total, studied };
}

/** The notes written once the writer has nothing left to start, by "course/key", each with whether its concept is ticked studied before. */
function play(input: AtYesInput, added: AtYesInput["added"]): Map<string, boolean> {
  const { subject, forward } = input;
  const newRows = added.map(({ concept }, i): ConceptRow => ({
    subject,
    key: concept.key,
    // A concept not written yet has no note number until the yes gives it one; a stand-in keeps it apart from every real note.
    noteId: concept.existingNote ?? `${subject}/new/${concept.key}`,
    position: input.before.length + i,
    title: concept.title,
    depth: concept.depth,
    depthReason: concept.depthReason,
    entry: concept,
    status: concept.existingNote !== null ? "existing" : "shell",
    attempts: 0,
    problem: null,
    urgent: 0,
    asked: false,
  }));
  const rows = [...input.before, ...newRows].map((r) => ({ ...r }));
  const courses: CourseRows[] = [{ subject, rows, forward }, ...input.others.map((c) => ({ ...c, rows: c.rows.map((r) => ({ ...r })) }))];
  const studied = new Set([...input.studiedBefore, ...added.filter((a) => a.studied).map((a) => a.concept.key)]);
  // By note, so a ticked concept whose note another course writes counts that course's note as the ticked one.
  const studiedNotes = new Set(rows.filter((r) => studied.has(r.key)).map((r) => r.noteId));
  const started = new Set(input.started);
  const written = new Map<string, boolean>();
  const write = (refs: readonly ConceptRef[]): void => {
    for (const ref of refs) {
      const row = courses.find((c) => c.subject === ref.subject)?.rows.find((r) => r.key === ref.key);
      if (row === undefined || row.status !== "shell") continue;
      row.status = "done";
      const ticked = studiedNotes.has(row.noteId);
      // A concept studied before starts as known the moment its note is written, so its note is not one of the notes kept ahead.
      if (ticked) started.add(row.noteId);
      written.set(`${ref.subject}/${row.key}`, ticked);
    }
  };
  // The ticked concepts with the notes they build on (afterMarks), and the notes of other courses the added concepts reuse or build on
  // (releaseNotesNeededBy).
  const ticked = rows.filter((r) => studied.has(r.key) && (r.status === "shell" || r.status === "existing")).map((r) => ({ subject, key: r.key }));
  const reused = added.flatMap(({ concept: c }) => [c.existingNote, c.kindOf, ...c.prerequisites]).filter(isNoteId).map((id) => ({ subject, key: id }));
  write(notesNeeded(courses, [...ticked, ...reused], ["shell"]));
  // The notes kept ahead, each with what it needs in any course (releaseAhead, shellsQueuedNotesNeed), until no more would start. Each
  // round writes at least the shells it releases, so the loop ends.
  for (;;) {
    const keys = input.inClass ? nextShells(rows, Number.POSITIVE_INFINITY, forward) : shellsToRelease(rows, started, forward);
    if (keys.length === 0) break;
    write(notesNeeded(courses, keys.map((key) => ({ subject, key })), ["shell"]));
  }
  return written;
}
