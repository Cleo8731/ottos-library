// The Library's side of the bridge: the window asks, the notes store answers. Concepts whose
// notes are not written yet (shells) come from the course plans and join the graph, the search
// and the reader.
import { ipcMain } from "electron";
import type { StudyDb } from "../core/db.ts";
import { logEvent } from "../core/events.ts";
import { notePlacements } from "../core/librarian/placements.ts";
import { mergedHits, searchShells, shellNotes, shellView } from "../core/librarian/shells.ts";
import { NoteStore } from "../core/notes/store.ts";
import { recallStates } from "../core/notes/recall.ts";
import { searchNotes } from "../core/notes/search.ts";
import type { ShellView } from "../shared/courses.ts";
import { CHANNELS } from "../shared/api.ts";
import { deriveGraph, isNoteId, type LibraryGraph, type Note, type SearchHit } from "../shared/notes.ts";

export function registerNotesBridge(db: StudyDb, notes: NoteStore): void {
  const blendedRegions = process.env["OTTO_BLENDED_REGIONS"] === "1";
  ipcMain.handle(CHANNELS.getLibraryGraph, (): LibraryGraph => {
    const { notes: found, unreadable } = notes.scan();
    return {
      graph: deriveGraph(found, shellNotes(db, new Set(found.map((n) => n.id)))),
      recall: recallStates(db, found.map((n) => n.id), new Date()),
      placements: notePlacements(db),
      blendedRegions,
      unreadable: unreadable.map((u) => u.file),
    };
  });

  // The window is not trusted to send only what the bridge promises.
  ipcMain.handle(CHANNELS.getNote, (_event, id: unknown): Note | null => {
    if (!isNoteId(id)) return null;
    const note = notes.read(id);
    if (note !== null) logEvent(db, "note_opened", { id });
    return note;
  });

  // A concept whose note is not written yet: null once the note exists (the window then asks for the note).
  ipcMain.handle(CHANNELS.getShell, (_event, id: unknown): ShellView | null => {
    if (!isNoteId(id)) return null;
    const shell = shellView(db, id, notes.ids());
    if (shell !== null) logEvent(db, "shell_opened", { id });
    return shell;
  });

  ipcMain.handle(CHANNELS.searchNotes, (_event, query: unknown): SearchHit[] => {
    if (typeof query !== "string") return [];
    const text = query.slice(0, 200);
    // Every match of both kinds goes to the window, which shows the kinds its search filter allows (the user, 2026-11-30:
    // "Show all matches").
    return mergedHits(text, searchNotes(db, text), searchShells(db, text, notes.ids()));
  });
}
