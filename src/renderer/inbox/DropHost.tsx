// Files dropped on the app's window (milestone 5b, step 4). A file dropped on something that belongs to one course (a course's
// row in the Library, a page of one course) is given to that course. Dropped anywhere else, the app asks which course the files
// are for in a small window, so the user stays on the page they are on. With one course there is nothing to ask.
//
// While "Create new course" is shown, the courses being made there count too, and come first in the question: a file dropped beside
// their blocks may well be for one of them, so it goes to a course the user has only when they say so.
//
// A part of a page that takes files itself keeps its own drops: the area that gives files to a course (DropArea.tsx) stops its
// drop from reaching the window, and the answer of a Practice problem (Photos.tsx) marks its drop as handled.
//
// What a drop becomes is seen in the course's Materials, which shows each file while it is read. A file that could not be read
// is one of the course's banners, on Home and in the Library.
import { X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { countFiles } from "../../shared/inbox.ts";
import { useLasting } from "../lasting.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { coursesBeingMade, keepForNewCourse, type NewCourse } from "../subjects/new-courses.ts";
import { dragHasFiles, nameOfPath, pathsOf } from "./useInbox.ts";
import "./inbox.css";

/** The attribute a part of a page carries when everything in it belongs to one course; its value is the course's code. */
const COURSE = "data-drop-course";
/** The class of the course's row the pointer is over while it carries files. */
const OVER = "drop-over";

const courseAt = (target: EventTarget | null): Element | null => (target instanceof Element ? target.closest(`[${COURSE}]`) : null);

/** Whether the user can see all of the part of the page that matches: it is drawn, not in a closed fold, and no end of it is scrolled away. */
function inSight(selector: string): boolean {
  const part = document.querySelector(selector);
  if (!part?.checkVisibility()) return false;
  const { top, bottom } = part.getBoundingClientRect();
  return top >= 0 && bottom <= window.innerHeight;
}

interface Course {
  code: string;
  name: string;
}

/** The courses a file can be given to: the Library's own list, so each has a Materials page that shows the file. */
const readCourses = async (): Promise<Course[]> => (await window.otto.getCourses()).subjects.map((s) => ({ code: s.code, name: s.name }));

/** What becomes of a drop whose place names no course. */
type DropPlan = { to: "new"; course: NewCourse } | { to: "only"; course: Course } | { to: "question" } | { to: "nobody" };

/** The app never picks between courses, the ones being made and the ones the user has: only with a single one is there nothing to ask. */
export function planDrop(making: readonly NewCourse[], courses: readonly Course[]): DropPlan {
  if (making.length + courses.length > 1) return { to: "question" };
  if (making[0]) return { to: "new", course: making[0] };
  return courses[0] ? { to: "only", course: courses[0] } : { to: "nobody" };
}

/** A drop that waits for its course: the files' paths, and the courses that were being made on the page it was dropped on. */
interface Asked {
  paths: string[];
  making: NewCourse[];
}

/** The app draws it once the first run is done: before that there is no course to give a file to. */
export function DropHost(): ReactElement | null {
  // The app keeps it, so the question outlives a change of page.
  const [asked, setAsked] = useLasting<Asked | null>("drop/asked", null);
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

  // `to` names the course where the place of the drop does not show what became of it.
  const give = useCallback((code: string, paths: string[], to?: string) => {
    if (to) setNotice({ text: `Adding ${countFiles(paths.length)} to ${to}` });
    void window.otto.giveFiles(code, paths).catch(() => setNotice({ problem: true, text: "Couldn’t add the files. Please try again." }));
  }, []);

  /** Gives files to a course being made. The message is left out when the list of its files is in sight. */
  const giveNew = useCallback(({ code, name }: NewCourse, paths: string[]) => {
    if (code !== null) return give(code, paths, inSight(`.subject[${COURSE}="${code}"] .drop-list`) ? undefined : name);
    // Drawn at once, so that the form's list can be looked for.
    flushSync(() => keepForNewCourse(paths));
    if (!inSight(".subject-add-files")) setNotice({ text: `${countFiles(paths.length)} will go to ${name || "the new course"} once you add it` });
  }, [give]);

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
      // The list of files is in view, and shows them itself. In another tab of the page it is not.
      if (code && [...(target?.querySelectorAll(".file-drop") ?? [])].some((area) => area.checkVisibility())) return give(code, paths);
      const making = document.querySelector(".add-course") ? coursesBeingMade() : [];
      void readCourses().then((list) => {
        if (code) return give(code, paths, [...making, ...list].find((c) => c.code === code)?.name);
        const plan = planDrop(making, list);
        if (plan.to === "new") return giveNew(plan.course, paths);
        // The message says why nothing was asked.
        if (plan.to === "only") return give(plan.course.code, paths, `${plan.course.name}, your only course`);
        if (plan.to === "nobody") return setNotice({ problem: true, text: "Create a course in the Library before adding files." });
        setCourses(list);
        setAsked((pending) => ({ paths: [...(pending?.paths ?? []), ...paths], making: pending?.making.length ? pending.making : making }));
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
  }, [give, giveNew, setAsked]);

  // The question outlived a change of page, or the window was loaded again: the courses are read again.
  useEffect(() => {
    if (asked !== null && courses.length === 0) void readCourses().then(setCourses);
  }, [asked, courses.length]);

  if (asked === null || asked.making.length + courses.length === 0) {
    return notice && (
      <div className={`docker-notice drop-notice${notice.problem ? " docker-notice-failed" : ""}`} role={notice.problem ? "alert" : "status"}>
        <p>{notice.text}</p>
        <button type="button" className="docker-notice-close" aria-label="Close this message" onClick={() => setNotice(null)}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    );
  }
  const { paths, making } = asked;
  return (
    <DropQuestion
      paths={paths}
      making={making}
      courses={courses}
      onNew={(course) => {
        giveNew(course, paths);
        setAsked(null);
      }}
      onCourse={(course) => {
        give(course.code, paths, course.name);
        setAsked(null);
      }}
      onClose={() => setAsked(null)}
    />
  );
}

interface QuestionProps {
  paths: readonly string[];
  /** The courses being made on the page of the drop, which are asked about first. */
  making: readonly NewCourse[];
  courses: readonly Course[];
  onNew: (course: NewCourse) => void;
  onCourse: (course: Course) => void;
  onClose: () => void;
}

/** The small window that asks which course the files are for. A new course says that it is one, since its name may be that of a course the user has. */
export function DropQuestion({ paths, making, courses, onNew, onCourse, onClose }: QuestionProps): ReactElement {
  return (
    <SettingsWindow title={paths.length === 1 ? "Which course is this file for?" : "Which course are these files for?"} size="small" onClose={onClose}>
      <ul className="drop-ask-files">
        {paths.map((path, index) => (
          <li key={index} title={path}>
            {nameOfPath(path)}
          </li>
        ))}
      </ul>
      <ul className="drop-ask-courses" aria-label="Courses" data-arrow-nav="vertical">
        {making.map((c) => (
          <li key={c.code ?? "in the form"}>
            <button type="button" data-arrow-item className="quiet" onClick={() => onNew(c)}>
              {c.name === "" ? "New course with no name yet" : <>{c.name} <span className="muted">{c.code === null ? "new, not added yet" : "new"}</span></>}
            </button>
          </li>
        ))}
        {courses.map((c) => (
          <li key={c.code}>
            <button type="button" data-arrow-item className="quiet" onClick={() => onCourse(c)}>
              {c.name}
            </button>
          </li>
        ))}
      </ul>
    </SettingsWindow>
  );
}
