// What a lesson, a re-teach or a Review question needs to know about the saved sources of the notes it cites: each source's short
// name and kind (for the claim's mark), its title (for the Sources list) and, for a web page, its address (so a citation can open it).
// Read from the source store when the lesson or question is written, and kept with it.
import { SourceStore } from "../sources/store.ts";
import type { SourceName } from "../../shared/claim-marks.ts";
import type { NoteSource } from "../../shared/notes.ts";

export interface SourceFacts {
  sourceNames: Record<string, SourceName>;
  sourceTitles: Record<string, string>;
  sourceUrls: Record<string, string>;
}

/** The facts of every saved source the notes cite; a source the store no longer has is left out. */
export function sourceFactsFor(studyDir: string, notes: Iterable<{ sources: readonly NoteSource[] }>): SourceFacts {
  const store = new SourceStore(studyDir);
  const facts: SourceFacts = { sourceNames: {}, sourceTitles: {}, sourceUrls: {} };
  for (const note of notes) {
    for (const source of note.sources) {
      const record = store.record(source.id);
      if (record === null) continue;
      facts.sourceNames[source.id] = { short: record.short, kind: record.kind };
      facts.sourceTitles[source.id] = record.title;
      if (record.url !== "") facts.sourceUrls[source.id] = record.url;
    }
  }
  return facts;
}
