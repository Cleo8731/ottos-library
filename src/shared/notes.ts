// What a note is, and how notes link to one another. These types and pure functions are
// shared by the main process (which stores the notes) and the window (which draws the
// graph and reads the notes), so both sides agree on them. Nothing here touches the disk.

/** A note id (R49): a short subject code, a dash and a number, such as "ab-07". */
export const NOTE_ID_PATTERN = /^[a-z]{2,4}-\d{2,}$/;

export function isNoteId(value: unknown): value is string {
  return typeof value === "string" && NOTE_ID_PATTERN.test(value);
}

/** The note ids written inside a piece of text, in order, each once. */
export function noteIdsIn(text: string): string[] {
  const found = text.match(/\b[a-z]{2,4}-\d{2,}\b/g) ?? [];
  return [...new Set(found)];
}

/** Where a source came from: the user's own file, a saved web page, or text extracted from a file. */
export type SourceKind = "yours" | "web" | "extract";
export const SOURCE_KINDS: readonly SourceKind[] = ["yours", "web", "extract"];

export interface NoteSource {
  id: string;
  kind: SourceKind;
}

/** One argument (M34): the conclusion is the note that holds it; these premises, together, support it. */
export interface FollowsFrom {
  /** The ids of the notes whose ideas are the premises. */
  premises: string[];
  /** A short statement of why the premises lead to the conclusion. */
  basis: string;
}

/** Who first wrote a note (R14): a model with its effort, or the user, and when. */
export interface NoteAuthor {
  /** The model id, or "the user". */
  by: string;
  /** The model's effort setting; absent when the user wrote it. */
  effort?: string;
  /** ISO 8601 in UTC. */
  at: string;
}

/** One later change to a note (R14): who made it, when, and whether it changed what the note means. */
export interface NoteRevision {
  by: string;
  effort?: string;
  at: string;
  meaningChanged: boolean;
}

/** The fields a writer decides (everything but the body and the history). */
export interface NoteFields {
  id: string;
  title: string;
  /** The subject's name as the user sees it, for example "Coding". */
  subject: string;
  /** Key terms; the first is the main one, used everywhere. */
  terms: string[];
  /** Notes to study before this one. */
  prerequisites: string[];
  followsFrom: FollowsFrom[];
  /** The parent idea this note is a kind of, or null. */
  kindOf: string | null;
  sources: NoteSource[];
}

/** What a writer hands the store: the fields and the Markdown text. */
export interface NoteDraft extends NoteFields {
  body: string;
}

/** A stored note. `author` and `revised` are kept by the store, never by the writer. */
export interface Note extends NoteDraft {
  author: NoteAuthor;
  revised: NoteRevision[];
}

/**
 * Who wrote the text a note has now, and when: the model that last wrote it anew, or else the note's first author. A change that keeps
 * the meaning (plain maths made into formulas) and a small edit by the user leave the writer as it was.
 */
export function textWriter(note: Pick<Note, "author" | "revised">): NoteAuthor {
  const anew = note.revised.findLast((r) => r.meaningChanged && r.by !== "the user");
  return anew === undefined ? note.author : { by: anew.by, at: anew.at, ...(anew.effort === undefined ? {} : { effort: anew.effort }) };
}

// ---- The graph ----------------------------------------------------------------------

export interface GraphNote {
  id: string;
  title: string;
  subject: string;
  /** The main term (the first one), or the title when the note lists none. */
  term: string;
  /** True for a shell: a concept of an approved plan whose note is not written yet. */
  shell?: true;
}

/**
 * A concept whose note is not written yet, as the graph needs it: its place in the Library and the links the plan
 * gives it. It has no note file; it is built from the plan's saved rows (src/core/librarian/shells.ts).
 */
export interface ShellNote {
  /** The id the note will have once it is written. */
  id: string;
  title: string;
  subject: string;
  term: string;
  /** The ids of the notes to study first (concepts of the plan, or notes the Library already had). */
  prerequisites: string[];
  /** The parent idea's id, or null. */
  kindOf: string | null;
}

/** An argument as the graph draws it: its premises meet at one dot that points to the conclusion. */
export interface GraphArgument {
  /** Unique across the graph: the conclusion's id and the argument's place in that note. */
  id: string;
  conclusion: string;
  premises: string[];
  basis: string;
}

export interface NoteGraph {
  notes: GraphNote[];
  /** "Study `from` before `to`." */
  prerequisites: { from: string; to: string }[];
  arguments: GraphArgument[];
  /** "`child` is a kind of `parent`." */
  kindOf: { child: string; parent: string }[];
}

/**
 * Builds the graph from the notes. A link to a note that does not exist (yet) is left
 * out, because the graph has nothing to draw it to; the note itself still lists it. Shells
 * (concepts not written yet) are dots too, with the links their plan gives them; a written
 * note's link to a shell is drawn because the shell's id is in the graph.
 */
export function deriveGraph(notes: readonly Note[], shells: readonly ShellNote[] = []): NoteGraph {
  const ids = new Set([...notes.map((n) => n.id), ...shells.map((s) => s.id)]);
  const graph: NoteGraph = {
    notes: [
      ...notes.map((n): GraphNote => ({ id: n.id, title: n.title, subject: n.subject, term: n.terms[0] ?? n.title })),
      ...shells.map((s): GraphNote => ({ id: s.id, title: s.title, subject: s.subject, term: s.term, shell: true })),
    ],
    prerequisites: [],
    arguments: [],
    kindOf: [],
  };
  for (const shell of shells) {
    for (const from of new Set(shell.prerequisites)) {
      if (from !== shell.id && ids.has(from)) graph.prerequisites.push({ from, to: shell.id });
    }
    if (shell.kindOf !== null && shell.kindOf !== shell.id && ids.has(shell.kindOf)) graph.kindOf.push({ child: shell.id, parent: shell.kindOf });
  }
  for (const note of notes) {
    for (const from of new Set(note.prerequisites)) {
      if (from !== note.id && ids.has(from)) graph.prerequisites.push({ from, to: note.id });
    }
    note.followsFrom.forEach((arg, index) => {
      const premises = [...new Set(arg.premises)].filter((p) => p !== note.id && ids.has(p));
      if (premises.length > 0) graph.arguments.push({ id: `${note.id}#${index + 1}`, conclusion: note.id, premises, basis: arg.basis });
    });
    if (note.kindOf !== null && note.kindOf !== note.id && ids.has(note.kindOf)) {
      graph.kindOf.push({ child: note.id, parent: note.kindOf });
    }
  }
  return graph;
}

/** The links that point at a note from other notes (the note's own links are in the note). */
export interface IncomingLinks {
  /** Notes that list this one as a prerequisite. */
  neededFor: string[];
  /** Arguments that use this note as a premise. */
  usedIn: GraphArgument[];
  /** Notes that are a kind of this one. */
  kinds: string[];
}

export function incomingLinks(graph: NoteGraph, id: string): IncomingLinks {
  return {
    neededFor: graph.prerequisites.filter((l) => l.from === id).map((l) => l.to),
    usedIn: graph.arguments.filter((a) => a.premises.includes(id)),
    kinds: graph.kindOf.filter((l) => l.parent === id).map((l) => l.child),
  };
}

// ---- Search and recall --------------------------------------------------------------

/** One result of the instant keyword search (M45). */
export interface SearchHit {
  id: string;
  title: string;
  subject: string;
  /** The other title or term that matched when the note's title alone did not. */
  matchedName?: string;
  /** A piece of the matching text; matched words sit between SNIPPET_OPEN and SNIPPET_CLOSE. */
  snippet: string;
  /** True for a shell: a concept of an approved plan whose note is not written yet. */
  notWritten?: true;
}

/** Which notes the Library's search shows: written notes, concepts not written yet (shells), or both. */
export type SearchShows = "written" | "notWritten" | "both";

/** The search filter's starting value: written notes only (the user, 2026-11-30). */
export const DEFAULT_SEARCH_SHOWS: SearchShows = "written";

/** The results a search filter lets through, in their order, and how many of the other kind it hid. */
export function filterHits(hits: readonly SearchHit[], shows: SearchShows): { shown: SearchHit[]; hidden: number } {
  const keep = (hit: SearchHit): boolean => shows === "both" || (shows === "notWritten") === (hit.notWritten === true);
  const shown = hits.filter(keep);
  return { shown, hidden: hits.length - shown.length };
}

/** Control characters that cannot occur in note text, so the window can split a snippet safely. */
export const SNIPPET_OPEN = "\u0001";
export const SNIPPET_CLOSE = "\u0002";

/** How well the user remembers a note today (M36.1). */
export type RecallState =
  | { kind: "never" }
  /** `recall` is the chance, 0 to 1, of recalling it today; `due` says a review is waiting. */
  | { kind: "studied"; recall: number; due: boolean };

/**
 * One place a note holds in a course: the course (by its code and name) and the section of the course's plan that lists it.
 * A note several courses hold has one placement for each (shared notes, SN-1).
 */
export interface NotePlacement {
  /** The course's subject code, such as "ab". */
  course: string;
  courseName: string;
  /** How many courses were made before this one (0 for the first): it never changes, so the graph can give each course a colour that stays. */
  courseOrder: number;
  /** The plan section's title, or null when the plan's sections do not list the note. */
  section: string | null;
}

/** Everything the Library's graph screen loads at once. */
export interface LibraryGraph {
  graph: NoteGraph;
  recall: Record<string, RecallState>;
  /**
   * The courses and plan sections that hold each note, by note id (M36.2: the graph pulls a note toward them). A note
   * no course holds, such as a general note, has no entry.
   */
  placements: Record<string, NotePlacement[]>;
  /** Note files that could not be read, so the screen can say so rather than hide them. */
  unreadable: string[];
}
