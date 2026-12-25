// How many notes a plan's yes sets writing at once, for the line beside the yes button (the user, 2026-12-16: the user should know
// how many notes are written the moment they confirm a plan). The yes is played on copies of the rows with the writer's own rules
// (ahead.ts): the concepts ticked studied before are written with the notes they build on, a note another course has planned and
// this plan reuses is written by that course, and the notes kept ahead of the user in Learn are written in teaching order. Nothing is
// saved, and the number follows the ticks as the user changes them.
import type { AtYesView, CoursePlan, PlanConcept, PlanCounts, PlanEdits, PlanPart } from "../../shared/courses.ts";
import type { StudyDb } from "../db.ts";
import { deeperOwed } from "../teach/lessons.ts";
import { deepestTaught } from "../teach/taught.ts";
import { notesAhead, notesForMarks, type ConceptRef, type CourseRows } from "./ahead.ts";
import { isDeeper } from "./lenses.ts";
import { conceptsToWrite } from "./plan.ts";
import { courseSections, OTHER_SECTION } from "./sections.ts";
import { conceptRows, courseForwardLinks, planRows, startedNoteIds, type ConceptRow } from "./state.ts";
import { studiedConceptKeys, studiedMarks, type StudiedMark } from "./studied.ts";

/** The proposal used by both the page and the transaction. A later plan can extend a marked section without
 * changing any older concept. Its own explicit choices take precedence for the concepts it adds. */
export function proposal(db: StudyDb, subject: string, plan: CoursePlan, edits: PlanEdits, part: PlanPart) {
  const kept = conceptsToWrite(plan, edits);
  const keptKeys = new Set(kept.map((c) => c.key));
  const marks = studiedMarks(db, subject);
  const earlierSections = new Set(part === "more" ? courseSections(db, subject).map((s) => s.title) : []);
  const newMarks = new Map<string, StudiedMark>();
  const ticks = new Map<string, boolean>();
  const sectionOf = new Map<string, string>();
  for (const s of plan.sections) {
    const earlier = marks.get(s.title);
    const choice = edits.studied?.[s.title];
    const section = choice ?? (earlier?.setBy === "user" ? earlier.studied : s.studiedBefore != null || earlier?.studied === true);
    if (!earlier && !earlierSections.has(s.title) && s.concepts.some((c) => keptKeys.has(c.key))) {
      if (choice !== undefined) newMarks.set(s.title, { studied: choice, setBy: "user", why: "" });
      else if (s.studiedBefore) newMarks.set(s.title, { studied: true, setBy: "planner", why: s.studiedBefore });
    }
    for (const c of s.concepts) {
      ticks.set(c.key, edits.studiedConcepts?.[c.key] ?? section);
      sectionOf.set(c.key, s.title);
    }
  }
  // An addition is new to the user even where its section was studied before: it holds what their class or their pages left out.
  for (const a of plan.additions ?? []) if (a.section != null) sectionOf.set(a.key, a.section);
  const before = part === "more" ? conceptRows(db, subject) : [];
  const added = kept.map((concept) => {
    const title = sectionOf.get(concept.key) ?? OTHER_SECTION;
    const section = (newMarks.get(title) ?? marks.get(title))?.studied ?? false;
    const studied = ticks.get(concept.key) ?? false;
    return { concept, studied, exception: studied !== section };
  });
  return { kept, ticks, before, added, newMarks };
}

export type Proposal = ReturnType<typeof proposal>;

/** Existing lessons owed and the extra depth this proposed course would ask of each shared note. */
export function countProposal(db: StudyDb, subject: string, plan: CoursePlan, part: PlanPart, inClass: boolean, { kept, added, before }: Proposal) {
  const started = startedNoteIds(db);
  const hasReuse = kept.some((c) => c.existingNote !== null);
  const taught = hasReuse ? deepestTaught(db) : null;
  const owed = hasReuse ? deeperOwed(db) : null;
  const deeper = new Set<string>();
  let lessons = 0;
  for (const { concept: c, studied } of added) {
    const id = c.existingNote;
    const known = id === null ? undefined : owed?.get(id)?.taught ?? taught?.get(id);
    if (!studied && known && isDeeper(c.depth, known.depth)) deeper.add(c.key);
    if (!studied && (id === null || !started.has(id) || deeper.has(c.key))) lessons++;
  }
  const counts: PlanCounts = {
    concepts: kept.length,
    newNotes: kept.filter((c) => c.existingNote === null).length,
    lessons,
    deeper: deeper.size,
  };
  const others = planRows(db)
    .filter((p) => p.status === "approved" && p.subject !== subject)
    .map((p) => ({ subject: p.subject, rows: conceptRows(db, p.subject), forward: courseForwardLinks(db, p.subject, p.plan) }));
  const atYes = writtenAtYes({
    subject, before, added, started, inClass, others,
    studiedBefore: part === "more" ? studiedConceptKeys(db, subject) : new Set(),
    forward: part === "more" ? [...courseForwardLinks(db, subject), ...plan.forwardLinks] : plan.forwardLinks,
  });
  return { counts, atYes, deeper };
}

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
  const course = { subject, rows, forward };
  const courses: CourseRows[] = [course, ...input.others.map((c) => ({ ...c, rows: c.rows.map((r) => ({ ...r })) }))];
  const studied = new Set([...input.studiedBefore, ...added.filter((a) => a.studied).map((a) => a.concept.key)]);
  // By note, so a ticked concept whose note another course writes counts that course's note as the ticked one.
  const studiedNotes = new Set(rows.filter((r) => studied.has(r.key)).map((r) => r.noteId));
  const started = new Set([...input.started, ...studiedNotes]);
  // Starting a written reuse also makes room for another note in each course where it counted towards the next lessons.
  const advance = courses.filter((c) => c === course || c.rows.some((r) =>
    (r.status === "done" || r.status === "queued" || r.status === "writing" || r.status === "existing") &&
    studiedNotes.has(r.noteId) && !input.started.has(r.noteId),
  ));
  const byKey = new Map(courses.flatMap((c) => c.rows.map((r) => [`${c.subject}/${r.key}`, r] as const)));
  const written = new Map<string, boolean>();
  const write = (refs: readonly ConceptRef[]): void => {
    for (const ref of refs) {
      const row = byKey.get(`${ref.subject}/${ref.key}`);
      if (row === undefined || row.status !== "shell") continue;
      row.status = "done";
      written.set(`${ref.subject}/${row.key}`, studiedNotes.has(row.noteId));
    }
  };
  write(notesForMarks(courses, subject, studied));
  // The notes kept ahead, each with what it needs in any course (releaseAhead, shellsQueuedNotesNeed), until no more would start. Each
  // round writes at least the shells it releases, so the loop ends.
  for (;;) {
    const needed = advance.flatMap((c) => notesAhead(courses, c, started, c === course && input.inClass));
    if (needed.length === 0) break;
    write(needed);
  }
  return written;
}
