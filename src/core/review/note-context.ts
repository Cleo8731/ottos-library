// The notes the conversation and the re-teach may cite, read from the Library the way the Teacher reads them for a lesson:
// each note with its claims file (a note with none is not ready and is left out), and the saved sources' names and text
// so a cited claim's passage can be kept with what cites it (src/core/teach/lesson-shape.ts, `citationFor`).
import type { SourceName } from "../../shared/claim-marks.ts";
import type { NoteStore } from "../notes/store.ts";
import { SourceStore } from "../sources/store.ts";
import { readClaims, readSourceText } from "../teach/claims-io.ts";
import type { LessonContext, NoteContext } from "../teach/lesson-shape.ts";

/** The notes with these ids that are written and ready (they have a claims file), by id. An id with no ready note is left out. */
export function readyNotes(deps: { studyDir: string; notes: NoteStore }, ids: Iterable<string>): Map<string, NoteContext> {
  const out = new Map<string, NoteContext>();
  for (const id of ids) {
    if (out.has(id)) continue;
    const note = deps.notes.read(id);
    const claims = note === null ? null : readClaims(deps.studyDir, id);
    if (note !== null && claims !== null) {
      out.set(id, { id: note.id, title: note.title, subject: note.subject, terms: note.terms, prerequisites: note.prerequisites, body: note.body, sources: note.sources, claims });
    }
  }
  return out;
}

/**
 * What `citationFor` and `buildLesson` need around a set of notes: where a cited claim's saved source is and what it is
 * called. `concept` is the note a lesson built here is about.
 */
export function lessonContextFor(studyDir: string, concept: NoteContext, notes: ReadonlyMap<string, NoteContext>): LessonContext {
  const store = new SourceStore(studyDir);
  const sourceNames: Record<string, SourceName> = {};
  const sourceTitles: Record<string, string> = {};
  for (const note of notes.values()) {
    for (const source of note.sources) {
      const record = store.record(source.id);
      if (record !== null) {
        sourceNames[source.id] = { short: record.short, kind: record.kind };
        sourceTitles[source.id] = record.title;
      }
    }
  }
  return { concept, notes, readSource: (id) => readSourceText(studyDir, id), sourceNames, sourceTitles };
}
