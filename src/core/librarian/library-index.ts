// The Library as the planners read it (SN-6): an index line for every note, with its main statement so two
// notes with one name ("Normalization" in databases and in statistics) can be told apart at a glance, and
// a read-only tool that returns one note in full. The index holds the notes that are written and the
// concepts of approved plans whose notes are not written yet (a shell shows its plan's one-sentence idea),
// so a second course sees what the first has planned and does not plan it again.
import * as z from "zod/v4";
import type { StudyDb } from "../db.ts";
import { defineAppTool, type AppTool } from "../calls/app-tools.ts";
import type { NoteStore } from "../notes/store.ts";
import { CLAIM_ANCHOR } from "../../shared/claims.ts";
import { withoutFigures } from "../../shared/figures.ts";
import { isNoteId, type Note } from "../../shared/notes.ts";
import { conceptRows, type ConceptRow } from "./state.ts";
import { courseSections } from "./sections.ts";
import { chapterRuns } from "../../shared/courses.ts";
import type { LibraryIndexEntry } from "./plan.ts";

/** A note's text without the anchors of its claims, which only the claims file explains, and without its figures' lines. */
export const withoutAnchors = (body: string): string => withoutFigures(body.replace(CLAIM_ANCHOR, ""));

/** The first paragraph of a note's text (its main statement), on one line. */
export function mainStatement(body: string): string {
  const para = withoutAnchors(body).split(/\n\s*\n/)[0] ?? "";
  return para.replace(/\s+/g, " ").trim();
}

/** Concepts of approved plans whose note has no file yet: a shell, a note waiting its turn or being written, or one that failed. */
const UNWRITTEN: ReadonlySet<ConceptRow["status"]> = new Set(["shell", "queued", "writing", "failed"]);

/**
 * Every note the planners may read: the written ones, then the concepts not written yet, each with the codes
 * of the courses that have a row for it.
 */
export function libraryIndex(db: StudyDb, notes: NoteStore): LibraryIndexEntry[] {
  const rows = conceptRows(db);
  const courses = new Map<string, string[]>();
  // Every row counts, a dropped one too: a course holds a note once, and its row stays when it drops the concept.
  for (const r of rows) courses.set(r.noteId, [...(courses.get(r.noteId) ?? []), r.subject]);
  const written = notes.list();
  const have = new Set(written.map((n) => n.id));
  const index: LibraryIndexEntry[] = written.map((n) => ({ id: n.id, title: n.title, terms: n.terms, statement: mainStatement(n.body), written: true, courses: courses.get(n.id) ?? [] }));
  for (const r of rows) {
    if (!UNWRITTEN.has(r.status) || have.has(r.noteId)) continue;
    index.push({ id: r.noteId, title: r.title, terms: r.entry.terms, statement: r.entry.idea, written: false, courses: courses.get(r.noteId) ?? [] });
  }
  return index;
}

/** One index line: id, title, terms, and the main statement when there is one. A note not written yet says so. */
export function indexLine(n: LibraryIndexEntry): string {
  const head = `- ${n.id}: ${n.title} (${n.terms.join(", ")})`;
  const statement = (n.statement ?? "").trim();
  if (n.written === false) return `${head} [not written yet; the plan's idea: ${statement === "" ? "none given" : statement}]`;
  return statement === "" ? head : `${head}: ${statement}`;
}

/** The index as the prompt's lines. */
export const indexLines = (index: readonly LibraryIndexEntry[]): string => (index.length === 0 ? "(The Library is empty.)" : index.map(indexLine).join("\n"));

/** A note as `read_note` shows it: its links, its terms and its text in full. */
function noteText(note: Note): string {
  const lines = [`${note.id}: ${note.title} (subject: ${note.subject})`, `Terms: ${note.terms.join(", ")}`];
  if (note.prerequisites.length > 0) lines.push(`Study first: ${note.prerequisites.join(", ")}`);
  if (note.kindOf !== null) lines.push(`A kind of: ${note.kindOf}`);
  lines.push("", withoutAnchors(note.body).trim());
  return lines.join("\n");
}

/** What each reader opens a note for, said in the tool's description. */
const READS_FOR = {
  planner: "Use it before you pick a move for a concept the Library may already hold: see what the note says, and whether it is written for the learner's own course or for the idea in general.",
  writer: "Use it for a note you link to or take something from, when the request does not give its text. A note is never a source to quote.",
} as const;

/**
 * The tool that reads a Library note in full: for a planner before it picks a move (SN-6), and for the note writer when it links
 * to a note or takes something from it. It only reads. A concept whose note is not written yet answers with its plan entry, since
 * there is no text.
 */
export function readNoteTool(db: StudyDb, notes: NoteStore, reader: keyof typeof READS_FOR = "planner"): AppTool {
  return defineAppTool({
    name: "read_note",
    description:
      `Reads one note of the Library in full: its terms, links and text. ${READS_FOR[reader]} A concept whose note is not written yet shows its plan entry.`,
    fields: { id: z.string().describe("The note's id from the list in the request, for example ab-07.") },
    run: async ({ id }) => {
      if (!isNoteId(id)) return { text: `"${id}" is not a note id.`, isError: true };
      const note = notes.read(id);
      if (note !== null) return { text: noteText(note) };
      const row = conceptRows(db).find((r) => r.noteId === id && UNWRITTEN.has(r.status));
      if (row === undefined) return { text: `The Library has no note ${id}.`, isError: true };
      const e = row.entry;
      return { text: [`${row.noteId}: ${row.title}. This note is not written yet; this is its plan entry.`, `Terms: ${e.terms.join(", ")}`, `The idea it will hold: ${e.idea}`, `Depth in its course: ${row.depth}. ${row.depthReason}`].join("\n") };
    },
  });
}

/** The line above the Library's index in every planner's request. */
export const LIBRARY_INDEX_HEADING = "The Library's index (the notes it holds, written or planned, each with its main statement; check it before you plan a concept, so nothing is planned twice):";

/** The line above the courses' layout in every planner's request. */
export const LAYOUT_HEADING =
  "How the learner's courses are laid out (each course's chapters and sections in teaching order, the notes each section holds by id, and the depth that course gives each; the index above says what each note is). Use it to see where an idea already sits and how deeply it is taught there:";

/**
 * Every course's chapters and sections in teaching order, with the notes each section holds and the depth the course gives each
 * (the user, 2026-12-15): a planner sees where an idea sits in another course, not only that the Library holds it. Empty while no
 * course has an approved plan.
 */
export function libraryLayout(db: StudyDb): string {
  const subjects = db.prepare("SELECT code, name FROM subjects ORDER BY position").all() as { code: string; name: string }[];
  const lines: string[] = [];
  for (const subject of subjects) {
    const rows = new Map(conceptRows(db, subject.code).filter((r) => r.status !== "dropped").map((r) => [r.key, r] as const));
    const runs = chapterRuns(courseSections(db, subject.code));
    if (runs.length === 0) continue;
    lines.push(`${subject.name} (${subject.code}):`);
    for (const run of runs) {
      if (run.chapter !== null) lines.push(`  Chapter "${run.chapter}"${run.again ? " (continued)" : ""}:`);
      for (const section of run.sections) {
        const notes = section.concepts.flatMap((c) => {
          const row = rows.get(c.key);
          return row === undefined ? [] : [`${row.noteId} (${row.depth})`];
        });
        lines.push(`${run.chapter === null ? "  " : "    "}Section "${section.title}": ${notes.join(", ")}`);
      }
    }
  }
  return lines.join("\n");
}

/** The Library as a planner's request gives it: the index, then the courses' layout when any course has one. */
export function libraryLines(index: readonly LibraryIndexEntry[], layout?: string): string[] {
  const lines = [LIBRARY_INDEX_HEADING, indexLines(index)];
  if (layout !== undefined && layout.trim() !== "") lines.push("", LAYOUT_HEADING, layout);
  return lines;
}

/** The sentence of the planners' rules that asks for the whyHere line; the backfill of older plans (backfill-why-here.ts) repeats it. */
export const WHY_HERE_RULE = "Give every concept a whyHere line, a reused one too: one sentence, to the learner, on why the idea matters in this course.";

/**
 * What the planners are told about the Library and the three moves (SN-6, SN-7, SN-8). Code checks the moves
 * (plan.ts), so a concept that matches a Library note's title or main term without naming it is sent back.
 */
export const MOVES_RULES = `Compare the ideas within the course as well as with the Library.
- Two names for one idea belong in the terms of one concept. Examples include breadth-first search and BFS, stable marriage and stable matching, merge sort and mergesort. One name with two meanings calls for two concepts with distinct titles and main terms, such as heap memory and a binary heap.
- When several sources teach the same idea, plan one concept with passages from each source that teaches it, even on a reuse. Say what each passage teaches in about. Keep what each source adds, giving a proof, variant or analysis its own concept when it needs teaching of its own. Record different notation and examples (indexing from 0 or 1, a max-heap or a min-heap example) as conventions of the same idea. Distinguish real differences in assumptions or methods.
- Depth says how well to learn something. Different work needs different concepts even at the same depth. Running an algorithm and proving it correct are two concepts, whatever the depth of each.

The Library and the three moves. A note holds an idea in a general form. Every course that holds a note has its own place for it, its own depth, its own reason for the depth and its own "whyHere" line. Before reusing anything, name what this course needs the learner to know or do. Look for each part in the Library's index and check the candidate notes with read_note, especially where one name could mean two ideas. For a note still to be written, count only what its plan entry promises. Account for every part in the concepts and their passages. A chapter can use several notes. Several treatments can share a single note.
- Move A, reuse. Reuse a note only if it holds everything this course needs from that concept. Name it in existingNote and write those requirements in needs in one or two sentences. Give the course's depth, depthReason and whyHere. Nothing is written. When the learner's files teach the idea, name their passages too, and hold them against the note: what they teach that the note lacks (or that a planned note does not promise) is a concept of its own, by Move B. A forward link cannot add anything to a reused note. Set needs to null whenever existingNote is null.
- Move B, reuse and specialize. Reuse the common idea once as in Move A. For each thing the material teaches that the note lacks (a proof, an analysis, a method, a construction, an implementation in a particular language), plan a separate small concept with its own title, main term and passages. It holds just the new material and names the shared note under prerequisites. The shared note itself is unchanged. A deeper depth or a whyHere line cannot supply missing work.
- Move C, split. Use it rarely, only when the note mixes the general idea with the specifics of the course it was written for, and you cannot use it as it is. Plan a new concept for the general idea, with splitFrom set to the note's id. It is written as a new general note from the older note and its sources. The older note keeps what the general one leaves out for every course that holds it. Only a written note can be split.
A new concept whose title or main term is the same as a Library note's, ignoring capital letters, is sent back unless it names that note under prerequisites, as the idea it is a kind of, or in splitFrom. ${WHY_HERE_RULE} Use an existing note as a prerequisite where it fits.`;
