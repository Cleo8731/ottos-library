// The skill's Library note in a window of its own (the user, 2026-12-08: the link "Reading the relevant Library Note" opens
// it), so the problem and the work stay in place beside it. The window is made the way a pop-out is
// (PopOutPane.tsx): an empty page of the app's own, dressed with the app's style sheets, which React draws into from the app's window. It
// shows the note as the Library's reader does; a skill with several notes has a menu to pick one. It is temporary: leaving the item closes
// it (ItemView), and closing it is all the user does with it. Review's page of answered questions opens a row's note the same way
// (ReviewRows.tsx), and leaving that page closes it.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { LibraryGraph } from "../../shared/notes.ts";
import { POP_OUT_PREFIX } from "../../shared/pop-out.ts";
import type { StudyNote } from "../../shared/practice-item.ts";
import { FindBar } from "../find/FindBar.tsx";
import { HostWindowProvider, type Host } from "../host-window.ts";
import { NoteReader } from "../library/NoteReader.tsx";
import { dress } from "./PopOutPane.tsx";

/**
 * Opens the empty window the note is drawn in, or brings it forward if it is open already. Call it in the click that asks for it.
 * `name` tells two note windows apart: a study task's ("note", closed with the task) and the Library's own, which the app keeps open.
 */
export function openNoteWindow(name = "note"): Window | null {
  return window.open("about:blank", POP_OUT_PREFIX + name);
}

interface Props {
  /** The window opened by openNoteWindow. */
  win: Window;
  /** The notes to show, the first one shown first; never empty. Given other notes while it is open, the window shows their first one. */
  notes: readonly StudyNote[];
  /** The window was closed, by the user or with the item. */
  onClosed: () => void;
}

export function NoteWindow({ win, notes, onClosed }: Props): ReactElement | null {
  const [id, setId] = useState<string>(() => notes[0]?.id ?? "");
  const [library, setLibrary] = useState<LibraryGraph | null>(null);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const closed = useRef(onClosed);
  closed.current = onClosed;
  const first = notes[0]?.id ?? "";
  useEffect(() => setId(first), [first]);

  useEffect(() => {
    let current = true;
    void window.otto.getLibraryGraph().then((g) => current && setLibrary(g));
    return () => {
      current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const undress = dress(win, "Library note");
    setPage(win.document.body);
    let gone = false;
    const done = (): void => {
      if (gone) return;
      gone = true;
      closed.current();
    };
    win.addEventListener("pagehide", done);
    // A guard in case the page goes without saying so: the window is checked once a second while it is open.
    const check = setInterval(() => {
      if (win.closed) done();
    }, 1000);
    return () => {
      clearInterval(check);
      win.removeEventListener("pagehide", done);
      undress();
    };
  }, [win]);

  // The taskbar names the note on show; a link followed inside the note shows that note's title instead.
  const title = library?.graph.notes.find((n) => n.id === id)?.title ?? notes.find((n) => n.id === id)?.title ?? "Library note";
  useEffect(() => {
    if (!win.closed) win.document.title = title;
  }, [win, title]);

  if (page === null) return null;
  return createPortal(
    <HostWindowProvider value={win as Host}>
      <main className="screen library pop-out-page note-window">
        <div className="panel glass library-panel">
          {notes.length > 1 && (
            <header className="toolbar note-window-head">
              <label className="note-window-pick">
                <span>The skill's notes</span>
                <select value={notes.some((n) => n.id === id) ? id : ""} onChange={(e) => setId(e.target.value)}>
                  {!notes.some((n) => n.id === id) && <option value="">{title}</option>}
                  {notes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
                </select>
              </label>
            </header>
          )}
          <div className="library-body reading" key={id}>
            {library === null || id === "" ? <p className="reader-status">Opening the note…</p> : <NoteReader id={id} graph={library.graph} onOpenNote={setId} />}
          </div>
        </div>
      </main>
      <FindBar />
    </HostWindowProvider>,
    page,
  );
}
