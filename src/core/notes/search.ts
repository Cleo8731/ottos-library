// Instant keyword search over the notes (M45): a SQLite FTS5 table with one row per note.
// The store rebuilds it from the files and the approved plans when the app opens. A write
// replaces one note, and changes to its course names update that same row (migration 65).
import type { StudyDb } from "../db.ts";
import { CLAIM_ANCHOR } from "../../shared/claims.ts";
import { withoutFigures } from "../../shared/figures.ts";
import { SNIPPET_CLOSE, SNIPPET_OPEN, type Note, type SearchHit } from "../../shared/notes.ts";

/** How much each column counts in the ranking: a match in the title beats one in the terms, which beats the text. */
const COLUMN_WEIGHTS = "0.0, 0.0, 10.0, 6.0, 1.0, 10.0, 6.0"; // id, subject (not searched), title, terms, body, course titles and terms

/** Puts a note in the index, replacing its earlier row. */
export function indexNote(db: StudyDb, note: Note): void {
  db.prepare("DELETE FROM note_search WHERE id = ?").run(note.id);
  insert(db, note);
}

/** Replaces the whole index with these notes, in one transaction. */
export function rebuildIndex(db: StudyDb, notes: readonly Note[]): void {
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM note_search");
    for (const note of notes) insert(db, note);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/**
 * The note's text as plain words, so a result's snippet shows no marks: `[osmosis](ab-08)` becomes `osmosis`, and the anchor that
 * ties a sentence to its claim (`⟦c3⟧`) is left out.
 */
function plainText(markdown: string): string {
  return withoutFigures(markdown)
    .replace(CLAIM_ANCHOR, "")
    .replace(/\[((?:[^[\]]|\[[^[\]]*\])*)\]\([^)]*\)/g, "$1")
    .replace(/[*`$#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function insert(db: StudyDb, note: Note): void {
  // Keep a line per name so the result can show which one matched. The id is searchable too.
  const terms = [...note.terms, note.id].join("\n");
  const names = db.prepare("SELECT titles, terms FROM note_course_names WHERE note_id = ?").get(note.id);
  db.prepare("INSERT INTO note_search (id, subject, title, terms, body, course_titles, course_terms) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(note.id, note.subject, note.title, terms, plainText(note.body), names?.titles ?? null, names?.terms ?? null);
}

/** The words of a query: letters and digits only, which are what the index's tokenizer keeps. */
export function queryWords(query: string): string[] {
  return query.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Prefer the note's title. Show the other name that explains the most words missing from that title. */
export function matchedName(typed: readonly string[], title: string, names: readonly string[]): Pick<SearchHit, "matchedName"> {
  const own = queryWords(title);
  const missing = typed.filter((t) => !own.some((w) => w.startsWith(t)));
  if (missing.length === 0) return {};
  let best: string | undefined;
  let score = 0;
  for (const name of names) {
    const words = queryWords(name);
    const matches = (t: string) => words.some((w) => w.startsWith(t));
    if (typed.every(matches)) return { matchedName: name };
    const hits = missing.filter(matches).length;
    if (hits > score) {
      best = name;
      score = hits;
    }
  }
  return best === undefined ? {} : { matchedName: best };
}

/**
 * The best matches for what the user has typed so far, best first.
 *
 * Every word counts as the start of a word ("sli" finds "sliding"), so results appear
 * while typing. A note must hold all the words; when none does, notes holding any of them
 * are shown instead, for a half-remembered phrase. Every match is returned unless a limit is given
 * (the Library shows them all, the user's choice on 2026-11-30).
 */
export function searchNotes(db: StudyDb, query: string, limit: number | null = null): SearchHit[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const terms = words.map((w) => `"${w}"*`);
  const run = db.prepare(`
    SELECT id, subject, title, terms, course_titles, course_terms, snippet(note_search, 4, ?, ?, '…', 14) AS snippet
    FROM note_search
    WHERE note_search MATCH ?
    ORDER BY bm25(note_search, ${COLUMN_WEIGHTS})
    LIMIT ?
  `);
  // SQLite reads a negative LIMIT as no limit.
  const find = (match: string): SearchHit[] => {
    const rows = run.all(SNIPPET_OPEN, SNIPPET_CLOSE, match, limit ?? -1) as unknown as (SearchHit & { terms: string; course_titles: string | null; course_terms: string | null })[];
    return rows.map(({ course_titles, course_terms, terms, ...hit }) => ({
      ...hit,
      ...matchedName(words, hit.title, [course_titles, course_terms, terms].join("\n").split("\n").filter((name) => name !== hit.id)),
    }));
  };
  const all = find(terms.join(" "));
  return all.length > 0 || terms.length === 1 ? all : find(terms.join(" OR "));
}
