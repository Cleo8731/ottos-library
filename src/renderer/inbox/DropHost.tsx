// Files dropped on the app's window (milestone 5b, step 4). A file dropped on something that belongs to one course (a course's
// row in the Library, a page of one course) is given to that course. Dropped anywhere else, the app asks which course the files
// are for in a small window, so the user stays on the page they are on. With one course there is nothing to ask.
//
// A part of a page that takes files itself keeps its own drops: the area that gives files to a course (DropArea.tsx) stops its
// drop from reaching the window, and the answer of a Practice problem (Photos.tsx) marks its drop as handled.
//
// What a drop becomes is seen in the course's Materials, which shows each file while it is read. A file that could not be read
// is one of the course's banners, on Home and in the Library.
import { useEffect, useState, type ReactElement } from "react";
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
    const drop = (e: DragEvent): void => {
      mark(null);
      // A part of the page that takes files itself has taken these.
      if (!dragHasFiles(e) || e.defaultPrevented || e.dataTransfer === null) return;
      e.preventDefault();
      const paths = pathsOf(e.dataTransfer.files);
      if (paths.length === 0) return;
      const code = courseAt(e.target)?.getAttribute(COURSE) ?? null;
      if (code !== null) return void window.otto.giveFiles(code, paths);
      void readCourses().then((list) => {
        const only = list.length === 1 ? list[0] : undefined;
        if (only !== undefined) return void window.otto.giveFiles(only.code, paths);
        setCourses(list);
        if (list.length > 0) setAsked(paths);
      });
    };
    window.addEventListener("dragover", dragOver);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      mark(null);
      window.removeEventListener("dragover", dragOver);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [setAsked]);

  // The question outlived a change of page, or the window was loaded again: the courses are read again.
  useEffect(() => {
    if (asked !== null && courses.length === 0) void readCourses().then(setCourses);
  }, [asked, courses.length]);

  if (asked === null || courses.length === 0) return null;
  const give = (code: string): void => {
    void window.otto.giveFiles(code, asked);
    setAsked(null);
  };
  return (
    <SettingsWindow title={asked.length === 1 ? "Which course is this file for?" : "Which course are these files for?"} size="small" onClose={() => setAsked(null)}>
      <ul className="drop-ask-files">
        {asked.map((path) => (
          <li key={path} title={path}>
            {nameOf(path)}
          </li>
        ))}
      </ul>
      <ul className="drop-ask-courses" aria-label="Courses">
        {courses.map((c) => (
          <li key={c.code}>
            <button type="button" className="quiet" onClick={() => give(c.code)}>
              {c.name}
            </button>
          </li>
        ))}
      </ul>
    </SettingsWindow>
  );
}
