// The note file format.
//
// A note is one Markdown file, `<id>.md`, in the study folder's `notes/` folder (a git
// repository). The file starts with YAML front matter between two `---` lines; the rest
// is the note's text in Markdown (maths between `$...$` or `$$...$$`, code in fenced
// blocks).
//
//   ---
//   id: ab-07                    # R49: subject code + number; the file name; never changes
//   title: Osmosis
//   subject: Biology             # the course's name when the note was written (the store reads today's name)
//   terms:                       # the first is the main term, used everywhere (M30.3)
//     - osmosis
//   prerequisites: [ab-01]       # notes to study before this one
//   follows_from:                # arguments (M34): these premises together give this note
//     - premises: [ab-05, ab-06]
//       basis: water crosses the membrane toward the saltier side
//   kind_of: ab-03               # the parent idea, or null
//   sources:                     # saved sources; kind is yours, web or extract
//     - id: web-01
//       kind: web
//   author:                      # R14: who first wrote it; never changes
//     by: claude-opus-5-5        # a model id, or "the user"
//     effort: high               # absent when the user wrote it
//     at: 2026-11-24T10:00:00.000Z
//   revised:                     # R14: each later change
//     - by: the user
//       at: 2026-11-25T08:30:00.000Z
//       meaning_changed: false
//   ---
//   The note's text...
//
// Links inside the text keep the note id (M30.3): `[osmosis](ab-08)` is a term link, and a
// bare `ab-08` is an id link. The Library screen turns both into links.
//
// The claims and their checks live beside the note in `<id>.claims.json`; they are not
// part of the note file. The change's id for a `revised` entry is the git commit that
// holds it, found with `git log -- <id>.md`, so the file does not repeat it.
import { parse, stringify } from "yaml";
import * as z from "zod/v4";
import { NOTE_ID_PATTERN, SOURCE_KINDS, type Note, type NoteAuthor, type NoteRevision } from "../../shared/notes.ts";

const idSchema = z.string().regex(NOTE_ID_PATTERN, "a note id looks like ab-07");

const whoSchema = {
  by: z.string().min(1),
  effort: z.string().optional(),
  at: z.string().min(1),
};

const frontMatterSchema = z.object({
  id: idSchema,
  title: z.string().min(1),
  subject: z.string().min(1),
  terms: z.array(z.string().min(1)).default([]),
  prerequisites: z.array(idSchema).default([]),
  follows_from: z.array(z.object({ premises: z.array(idSchema).min(1), basis: z.string().default("") })).default([]),
  kind_of: idSchema.nullable().default(null),
  sources: z.array(z.object({ id: z.string().min(1), kind: z.enum(SOURCE_KINDS) })).default([]),
  author: z.object(whoSchema),
  revised: z.array(z.object({ ...whoSchema, meaning_changed: z.boolean() })).default([]),
});

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

/** The text as written: no blank lines before it and no space after it; the file adds one final newline. */
function tidyBody(body: string): string {
  return body.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

function who(entry: { by: string; effort?: string | undefined; at: string }): NoteAuthor {
  return { by: entry.by, ...(entry.effort === undefined ? {} : { effort: entry.effort }), at: entry.at };
}

/** Reads a note file's text. Throws a readable error when the file is not a valid note. */
export function parseNote(text: string): Note {
  const match = FRONT_MATTER.exec(text);
  if (match === null) throw new Error("the file has no front matter between --- lines");
  let raw: unknown;
  try {
    raw = parse(match[1] ?? "");
  } catch (e) {
    throw new Error(`the front matter is not valid YAML: ${e instanceof Error ? e.message : String(e)}`);
  }
  const parsed = frontMatterSchema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "front matter"}: ${i.message}`);
    throw new Error(`the front matter is not a valid note: ${problems.join("; ")}`);
  }
  const f = parsed.data;
  return {
    id: f.id,
    title: f.title,
    subject: f.subject,
    terms: f.terms,
    prerequisites: f.prerequisites,
    followsFrom: f.follows_from.map((a) => ({ premises: a.premises, basis: a.basis })),
    kindOf: f.kind_of,
    sources: f.sources,
    author: who(f.author),
    revised: f.revised.map((r): NoteRevision => ({ ...who(r), meaningChanged: r.meaning_changed })),
    body: tidyBody(match[2] ?? ""),
  };
}

/** The note as file text. The key order is fixed, so a change shows as a small line diff in git. */
export function serializeNote(note: Note): string {
  const front = {
    id: note.id,
    title: note.title,
    subject: note.subject,
    terms: note.terms,
    prerequisites: note.prerequisites,
    follows_from: note.followsFrom.map((a) => ({ premises: a.premises, basis: a.basis })),
    kind_of: note.kindOf,
    sources: note.sources.map((s) => ({ id: s.id, kind: s.kind })),
    author: who(note.author),
    revised: note.revised.map((r) => ({ ...who(r), meaning_changed: r.meaningChanged })),
  };
  // lineWidth 0 keeps each value on one line, so edits do not reflow their neighbours.
  const yaml = stringify(front, { lineWidth: 0 });
  return `---\n${yaml}---\n${tidyBody(note.body)}\n`;
}
