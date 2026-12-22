// Files dropped on the app's window (milestone 5b, step 4). A file dropped on something that belongs to one course (a course's
// row in the Library, a page of one course) is given to that course. Dropped anywhere else, the app asks which course the files
// are for in a small window, so the user stays on the page they are on. With one course there is nothing to ask.
//
// A part of a page that takes files itself keeps its own drops: the area that gives files to a course (DropArea.tsx) stops its
// drop from reaching the window, and the answer of a Practice problem (Photos.tsx) marks its drop as handled.
//
// What a drop becomes is seen in the course's Materials, which shows each file while it is read. A file that could not be read
// is one of the course's banners, on Home and in the Library.
import { X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { countFiles } from "../../shared/inbox.ts";
import { useLasting } from "../lasting.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { dragHasFiles, pathsOf } from "./useInbox.ts";
import "./inbox.css";

/** The attribute a part of a page carries when everything in it belongs to one course; its value is the course's code. */
const COURSE = "data-drop-course";
/** The class of the course's row the pointer is over while it carries files. */
const OVER = "drop-over";

const courseAt = (target: EventTarget | null): Element | null => (target instanceof Element ? target.closest(`[${COURSE}]`) : null);

/** The last part of a path: the name of the file, zip or folder. */
const nameOf = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

interface Course {
  code: string;
  name: string;
}

/** The courses a file can be given to: the Library's own list, so each has a Materials page that shows the file. */
const readCourses = async (): Promise<Course[]> => (await window.otto.getCourses()).subjects.map((s) => ({ code: s.code, name: s.name }));

/** The app draws it once the first run is done: before that there is no course to give a file to. */
export function DropHost(): ReactElement | null {
  // The files of a drop that waits for its course, by their paths. The app keeps them, so the question outlives a change of page.
  const [asked, setAsked] = useLasting<string[] | null>("drop/asked", null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [notice, setNotice] = useState<{ text: string; problem?: boolean } | null>(null);

  useEffect(() => {
    if (!notice || notice.problem) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Only a new duplicate needs a message. An ordinary file appears in the list and a zip has its own summary.
  useEffect(() => {
    let seen: Set<number> | undefined;
    const read = async () => {
      const items = await window.otto.getInbox();
      const matches = items.filter((i) => i.bundle === null && i.state.kind === "taken" && i.state.duplicate);
      const fresh = matches.filter((i) => seen && !seen.has(i.id));
      seen = new Set(matches.map((i) => i.id));
      const first = fresh[0];
      if (!first || document.querySelector(".subjects-editor")) return;
      setNotice({ text: fresh.length === 1 ? `“${first.name}” matches a file already in your sources.` : `${countFiles(fresh.length)} match files already in your sources.` });
    };
    void read();
    return window.otto.onInboxChanged(() => void read());
  }, []);

  // Outside a file list the page has no other way to show where the drop went.
  const give = useCallback((code: string, paths: string[], name?: string) => {
    if (name) setNotice({ text: `Adding ${countFiles(paths.length)} to ${name}` });
    void window.otto.giveFiles(code, paths).catch(() => setNotice({ problem: true, text: "Couldn’t add the files. Please try again." }));
  }, []);

  useEffect(() => {
    let over: Element | null = null;
    const mark = (next: Element | null): void => {
      if (next === over) return;
      over?.classList.remove(OVER);
      next?.classList.add(OVER);
      over = next;
    };
    const dragOver = (e: DragEvent): void => {
      if (!dragHasFiles(e)) return;
      // Without this the window would open the dropped file itself.
      e.preventDefault();
      mark(courseAt(e.target));
    };
    const leave = (e: DragEvent): void => {
      // The pointer left the window: nothing is under it any more.
      if (e.relatedTarget === null) mark(null);
    };
    const clearMark = () => mark(null);
    const drop = (e: DragEvent): void => {
      // A part of the page that takes files itself has taken these.
      if (!dragHasFiles(e) || e.defaultPrevented || e.dataTransfer === null) return;
      e.preventDefault();
      const paths = pathsOf(e.dataTransfer.files);
      if (paths.length === 0) return;
      const target = courseAt(e.target);
      const code = target?.getAttribute(COURSE);
      if (code && target?.querySelector(".file-drop")) return give(code, paths);
      void readCourses().then((list) => {
        if (code) return give(code, paths, list.find((c) => c.code === code)?.name);
        if (list.length === 1 && list[0]) return give(list[0].code, paths, list[0].name);
        if (!list.length) return setNotice({ problem: true, text: "Create a course in the Library before adding files." });
        setCourses(list);
        setAsked((pending) => [...(pending ?? []), ...paths]);
      }).catch(() => setNotice({ problem: true, text: "Couldn’t find your courses. Please try again." }));
    };
    window.addEventListener("dragover", dragOver);
    window.addEventListener("dragleave", leave);
    // Local drop areas stop propagation once they take the files.
    window.addEventListener("drop", clearMark, true);
    window.addEventListener("drop", drop);
    return () => {
      mark(null);
      window.removeEventListener("dragover", dragOver);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", clearMark, true);
      window.removeEventListener("drop", drop);
    };
  }, [give, setAsked]);

  // The question outlived a change of page, or the window was loaded again: the courses are read again.
  useEffect(() => {
    if (asked !== null && courses.length === 0) void readCourses().then(setCourses);
  }, [asked, courses.length]);

  if (asked === null || courses.length === 0) {
    return notice && (
      <div className={`docker-notice drop-notice${notice.problem ? " docker-notice-failed" : ""}`} role={notice.problem ? "alert" : "status"}>
        <p>{notice.text}</p>
        <button type="button" className="docker-notice-close" aria-label="Close this message" onClick={() => setNotice(null)}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    );
  }
  return (
    <SettingsWindow title={asked.length === 1 ? "Which course is this file for?" : "Which course are these files for?"} size="small" onClose={() => setAsked(null)}>
      <ul className="drop-ask-files">
        {asked.map((path, index) => (
          <li key={index} title={path}>
            {nameOf(path)}
          </li>
        ))}
      </ul>
      <ul className="drop-ask-courses" aria-label="Courses" data-arrow-nav="vertical">
        {courses.map((c) => (
          <li key={c.code}>
            <button type="button" data-arrow-item className="quiet" onClick={() => {
              give(c.code, asked, c.name);
              setAsked(null);
            }}>
              {c.name}
            </button>
          </li>
        ))}
      </ul>
    </SettingsWindow>
  );
}
