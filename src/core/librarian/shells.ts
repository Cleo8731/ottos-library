// Shell notes: the concepts of approved plans whose notes are not written yet. They show in the
// Library, the graph and search, built from the plan's saved rows (plan_concepts and course_plans);
// no file is written for a shell, so a note file exists only once the note is written.
import type { StudyDb } from "../db.ts";
import { matchedName, queryWords as wordsOf } from "../notes/search.ts";
import { SNIPPET_CLOSE, SNIPPET_OPEN, isNoteId, type SearchHit, type ShellNote } from "../../shared/notes.ts";
import type { ShellView } from "../../shared/courses.ts";
import { notesNeeded, pendingNotes, waitingFor } from "./ahead.ts";
import { conceptRows, courseForwardLinks, getPause, getUsageStopped, planRow, type ConceptRow } from "./state.ts";

/** A concept is a shell while its note is not written: released or not, being written, or failed. */
const SHELL_STATUSES: ReadonlySet<string> = new Set(["shell", "queued", "writing", "failed"]);

/** The note id a plan reference stands for: a concept of the plan (not a dropped one), or a note the Library had. Null for none. */
function noteIdOf(ref: string, byKey: ReadonlyMap<string, ConceptRow>): string | null {
  const row = byKey.get(ref);
  if (row !== undefined) return row.status === "dropped" ? null : row.noteId;
  return isNoteId(ref) ? ref : null;
}

interface ShellRow {
  row: ConceptRow;
  subjectName: string;
  byKey: ReadonlyMap<string, ConceptRow>;
}

/** Every shell, with the names it needs. `written` holds the ids of the notes that exist, which are never shells. */
function shellRows(db: StudyDb, written: ReadonlySet<string>): ShellRow[] {
  const names = new Map((db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[]).map((s) => [s.code, s.name]));
  const all = conceptRows(db);
  const bySubject = new Map<string, Map<string, ConceptRow>>();
  for (const r of all) {
    const keys = bySubject.get(r.subject) ?? new Map<string, ConceptRow>();
    keys.set(r.key, r);
    bySubject.set(r.subject, keys);
  }
  return all
    .filter((r) => SHELL_STATUSES.has(r.status) && !written.has(r.noteId))
    .map((row) => ({ row, subjectName: names.get(row.subject) ?? row.subject, byKey: bySubject.get(row.subject) as Map<string, ConceptRow> }));
}

const links = (s: ShellRow): { prerequisites: string[]; kindOf: string | null } => ({
  prerequisites: [...new Set(s.row.entry.prerequisites.flatMap((p) => noteIdOf(p, s.byKey) ?? []))].filter((id) => id !== s.row.noteId),
  kindOf: s.row.entry.kindOf === null ? null : noteIdOf(s.row.entry.kindOf, s.byKey),
});

/** The shells the graph draws, with the links the plan gives them. */
export function shellNotes(db: StudyDb, written: ReadonlySet<string>): ShellNote[] {
  return shellRows(db, written).map((s) => ({
    id: s.row.noteId,
    title: s.row.title,
    subject: s.subjectName,
    term: s.row.entry.terms[0] ?? s.row.title,
    ...links(s),
  }));
}

/**
 * The sentence that says why this note is not being written now (a pause, or the usage stop on the note
 * writer), or null. A note the user asked for (`asked`) passes the usage stop, so only a pause holds it.
 */
function heldText(db: StudyDb, asked: boolean): string | null {
  const now = Date.now();
  const pause = getPause(db);
  if (pause !== null && pause.why !== "usage_stop" && (pause.until === null || Date.parse(pause.until) > now)) return pause.text;
  if (asked) return null;
  const stop = getUsageStopped(db)["note_writer"];
  return stop !== undefined && Date.parse(stop.until) > now ? stop.text : null;
}

/** What the reader shows for a note that is not written yet; null when no shell has this id. */
export function shellView(db: StudyDb, id: string, written: ReadonlySet<string>): ShellView | null {
  const s = shellRows(db, written).find((r) => r.row.noteId === id);
  if (s === undefined) return null;
  const { row, byKey } = s;
  const plan = planRow(db, row.subject)?.plan ?? null;
  const section = plan === null ? null : (plan.sections.find((sec) => sec.concepts.some((c) => c.key === row.key))?.title ?? row.section ?? ((plan.additions ?? []).some((a) => a.key === row.key) ? "Recommended additions" : null));
  const all = conceptRows(db);
  const waiting = row.status === "failed" || row.status === "shell" ? [] : waitingFor(row, courseForwardLinks(db, row.subject, plan), byKey, pendingNotes(all));
  // The notes that could not be written which this one waits on, however far down what it builds on, in any course: until each is
  // written again or dropped, this note is not written, and Write now would change nothing.
  const courses = [...new Set(all.map((r) => r.subject))].map((subject) => ({ subject, rows: all.filter((r) => r.subject === subject), forward: courseForwardLinks(db, subject) }));
  const failedFirst = notesNeeded(courses, [{ subject: row.subject, key: row.key }], ["failed"]).flatMap((ref) => {
    const failed = all.find((r) => r.subject === ref.subject && r.key === ref.key);
    return failed === undefined ? [] : [{ id: failed.noteId, title: failed.title }];
  });
  return {
    id: row.noteId,
    subject: row.subject,
    key: row.key,
    subjectName: s.subjectName,
    title: row.title,
    idea: row.entry.idea,
    keyInsight: row.entry.keyInsight ?? null,
    kind: row.entry.kind,
    depth: row.depth,
    depthReason: row.depthReason,
    terms: row.entry.terms,
    section,
    ...links(s),
    status: row.status as ShellView["status"],
    problem: row.problem,
    waitingFor: waiting,
    failedFirst,
    held: row.status === "queued" || row.status === "writing" ? heldText(db, row.asked) : null,
  };
}

// ---- Search -------------------------------------------------------------------------------

/** How much each field counts: a match in the title beats one in the terms, which beats the idea (as for written notes). */
const WEIGHTS = { title: 10, terms: 6, idea: 1 } as const;

/**
 * The shells that match what the user has typed, best first. Like the notes' search, every typed word counts as
 * the start of a word, a shell must hold all the words (or, when none does, any of them), and a result's text is a
 * piece of the idea with the matched words marked. A shell's id counts as one of its terms, so "ab-63" finds it.
 * Every match is returned unless a limit is given.
 */
export function searchShells(db: StudyDb, query: string, written: ReadonlySet<string>, limit: number | null = null): SearchHit[] {
  const typed = wordsOf(query);
  if (typed.length === 0) return [];
  const names = new Map((db.prepare("SELECT * FROM note_course_names").all() as { note_id: string; titles: string; terms: string | null }[]).map((r) => [r.note_id, r]));
  const found = shellRows(db, written).map((s) => {
    const course = names.get(s.row.noteId);
    const titles = course?.titles ?? s.row.title;
    const terms = course?.terms ?? "";
    const fields = { title: wordsOf(titles), terms: wordsOf(`${terms} ${s.row.noteId}`), idea: wordsOf(s.row.entry.idea) };
    const hit = (word: string): number => (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).reduce((sum, f) => sum + (fields[f].some((w) => w.startsWith(word)) ? WEIGHTS[f] : 0), 0);
    const scores = typed.map(hit);
    return { s, titles, terms, all: scores.every((n) => n > 0), any: scores.some((n) => n > 0), total: scores.reduce((a, b) => a + b, 0) };
  });
  const everyWord = found.filter((f) => f.all);
  const chosen = everyWord.length > 0 || typed.length === 1 ? everyWord : found.filter((f) => f.any);
  return chosen
    .sort((a, b) => b.total - a.total || a.s.row.noteId.localeCompare(b.s.row.noteId))
    .slice(0, limit ?? undefined)
    .map(({ s, titles, terms }) => ({
      id: s.row.noteId,
      title: s.row.title,
      ...matchedName(typed, s.row.title, [titles, terms].join("\n").split("\n")),
      subject: s.subjectName,
      snippet: markedSnippet(s.row.entry.idea, typed),
      notWritten: true,
    }));
}

/**
 * The results of the notes' search and of the shells' search as one list: a result whose name holds every typed
 * word comes first, then the rest, each part in the order its own search ranked it (written notes before shells).
 * The two searches rank by different scores, so this keeps a shell from being buried under written notes that
 * only mention the words in their text.
 */
export function mergedHits(query: string, written: readonly SearchHit[], shells: readonly SearchHit[]): SearchHit[] {
  const typed = wordsOf(query);
  const inName = (hit: SearchHit): boolean => typed.length > 0 && typed.every((t) => wordsOf(hit.matchedName ?? hit.title).some((w) => w.startsWith(t)));
  const all = [...written, ...shells];
  return [...all.filter(inName), ...all.filter((h) => !inName(h))];
}

/** The idea with each word that starts with a typed word marked; the whole sentence, since an idea is one sentence. */
function markedSnippet(idea: string, typed: readonly string[]): string {
  return idea.replace(/[\p{L}\p{N}]+/gu, (word) => (typed.some((t) => word.toLowerCase().startsWith(t)) ? `${SNIPPET_OPEN}${word}${SNIPPET_CLOSE}` : word));
}
