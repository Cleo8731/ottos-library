// The Library's note in a window of its own (a note's pop-out button, and the second small button of a marked note and of a
// search result). The app keeps the window, not the Library's page, so it stays open while the user goes to Review or Practice
// and comes back; closing it is the user's. It is the same window a study task opens for a note (practice/NoteWindow.tsx), under
// a name of the Library's own, so the two never take each other's place.
import { NoteWindow, openNoteWindow } from "../practice/NoteWindow.tsx";
import { setWindowNote, useWindowNote, windowNote } from "./library-state.ts";

/** Shows a note in the Library's own window, opening the window first when it is not open. Call it in the click that asks for it. */
export function openNoteInWindow(id: string, title: string): void {
  const open = windowNote()?.win ?? null;
  const win = open !== null && !open.closed ? open : openNoteWindow("library-note");
  if (win === null) return;
  win.focus();
  setWindowNote({ win, note: { id, title } });
}

/** Draws the Library's note window while it is open. It stands at the app's top, above the pages. */
export function NoteWindowHost() {
  const [at, setAt] = useWindowNote();
  if (at === null) return null;
  return <NoteWindow win={at.win} notes={[at.note]} onClosed={() => setAt(null)} />;
}
