// The courses' side of the Library as it is drawn: the list of courses, one line each, and one course on a page of its own with
// a banner for each thing that waits for the user. A press is tested through what it asks the page for (Outline.tsx's actions).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { CoursesView, QueueItemView, QueueStatus, StudiedSectionView, SubjectCourse } from "../src/shared/courses.ts";
import { NO_MATERIAL_NEEDS } from "../src/shared/materials.ts";
import { NO_TIMETABLE_NEEDS } from "../src/shared/timetable.ts";
import type { SubjectToolsView, ToolsView } from "../src/shared/finder.ts";
import type { LibraryGraph } from "../src/shared/notes.ts";
import type { PracticeView, SubjectPracticeView } from "../src/shared/practice.ts";
import { buildOutline } from "../src/renderer/library/outline.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let Outline: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  Outline = (await r.load<{ Outline: typeof Outline }>("src/renderer/library/Outline.tsx")).Outline;
});
after(async () => {
  await r.close();
});

const item = (key: string, noteId: string, status: QueueStatus): QueueItemView => ({ key, noteId, title: `Note ${key}`, status, problem: null, waitingFor: [], after: [], asked: false, urgent: false });
const section = (title: string, keys: string[], chapter: string | null = null): StudiedSectionView => ({ title, chapter, concepts: keys.length, keys, studied: false, some: false, items: keys.map((key) => ({ key, title: `Note ${key}`, idea: "", depth: "Understand" as const, studied: false })) });
const course = (code: string, name: string, order: number, over: Partial<SubjectCourse>): SubjectCourse =>
  ({ code, name, order, stage: "writing", sections: [], studiedSections: [], queue: [], more: null, note: null, materials: NO_MATERIAL_NEEDS, timetable: NO_TIMETABLE_NEEDS, ...over }) as unknown as SubjectCourse;
const note = (id: string, shell = false) => ({ id, title: `Title ${id}`, subject: "x", term: id, ...(shell ? { shell: true as const } : {}) });

const courses: CoursesView = {
  pause: null,
  subjects: [
    course("cd", "Coding", 0, {
      studiedSections: [section("Arrays", ["a", "b"]), section("Graphs", ["c", "d", "e"])],
      queue: [item("a", "cd-01", "done"), item("b", "cd-02", "done"), item("c", "cd-03", "done"), item("d", "cd-04", "shell"), item("e", "cd-05", "failed")],
    }),
    course("sd", "System design", 1, { stage: "ready" }),
    course("ml", "Statistics", 2, { stage: "done", studiedSections: [section("Tests", ["t"])], queue: [item("t", "ml-01", "done")] }),
  ],
};
const library: LibraryGraph = {
  graph: { notes: [note("cd-01"), note("cd-02"), note("cd-03"), note("cd-04", true), note("cd-05", true), note("ml-01"), note("zz-01"), note("zz-02", true)], prerequisites: [], arguments: [] },
  recall: {},
  placements: {},
  unreadable: [],
} as unknown as LibraryGraph;
const tools = { subjects: [{ subject: "cd", stage: "pick", requests: [], containers: [], pick: { languages: [{ name: "Python", ticked: true }], totalBytes: null } } as unknown as SubjectToolsView], docker: null } as unknown as ToolsView;
const practice = { subjects: [{ subject: "cd", stage: "offer" } as unknown as SubjectPracticeView] } as unknown as PracticeView;

const noop = (): void => undefined;
const draw = (at: { kind: string; code?: string }): string =>
  r.html(
    createElement(Outline, {
      courses,
      outline: buildOutline(courses, library),
      tools,
      practice,
      at,
      chosen: null,
      dotOf: () => "#888",
      onAt: noop,
      onSection: noop,
      onNote: noop,
      onOpenNote: noop,
      onOpenWindow: noop,
      onPage: noop,
      onCourseSettings: noop,
      onAdd: noop,
    }),
  );
/** The words of every element with a class, in the order drawn, with what is inside brackets kept. */
const texts = (html: string, cls: string): string[] => [...html.matchAll(new RegExp(`class="${cls}"[^>]*>(.*?)</(?:button|h2|p|section)>`, "g"))].map((m) => m[1]!.replace(/<[^>]+>/g, "").trim());

test("the list has one line for each course: its name, its count of written notes in brackets, and a mark when it needs the user", () => {
  const html = draw({ kind: "list" });
  assert.match(html, /<h2 class="lib-side-title">Courses<span class="lib-count">\(3\)<\/span><\/h2>/);
  const lines = [...html.matchAll(/<button type="button" class="lib-course-line"([^>]*)>(.*?)<\/button>/g)].map((m) => [m[1]!, m[2]!.replace(/<[^>]+>/g, "")]);
  assert.equal(lines.length, 4);
  // A course with notes: the count of the ones written; an ask marks it in the ask's colour, with the words for the pointer.
  assert.match(lines[0]![0]!, /data-course="cd" data-drop-course="cd" data-waits="yes" title="Please confirm the checking tools"/);
  assert.match(lines[0]![1]!, /^Coding\(3\)/);
  // A plan that waits to be confirmed has no notes to count.
  assert.match(lines[1]![0]!, /data-course="sd" data-drop-course="sd" data-waits="yes" title="Please confirm the course plan"/);
  assert.match(lines[1]![1]!, /^System design\. Please confirm the course plan$/);
  // A course that needs nothing has no mark.
  assert.doesNotMatch(lines[2]![0]!, /data-waits/);
  assert.equal(lines[2]![1], "Statistics(1)");
  // The notes no course holds come last, counted the same way (one of the two has its text).
  assert.match(lines[3]![0]!, /data-loose/);
  assert.equal(lines[3]![1], "Notes in no course(1)");
  // What waits is said on the course's own page, not in the list.
  assert.doesNotMatch(html, /goal-banner/);
});

test("a course's page has its name and count, what is still to write, a banner for each thing that waits, and its sections", () => {
  const html = draw({ kind: "course", code: "cd" });
  // The way back to the list is the title strip's Back button, so the page has none of its own.
  assert.doesNotMatch(html, /class="back/);
  assert.doesNotMatch(html, /← Courses/);
  assert.match(html, /<h2 class="lib-course-title"><i class="lib-swatch" aria-hidden="true"><\/i><span class="name">Coding<\/span><span class="lib-count">\(3\)<\/span><\/h2>/);
  assert.deepEqual(texts(html, "lib-working"), ["Not written yet (1)"]);
  assert.match(html, />Try again<\/button><button [^>]*>See why<\/button>/);
  // An ask first, then what went wrong, then an offer, which is a plain box.
  assert.deepEqual(
    [...html.matchAll(/<section class="goal-banner course-banner([^"]*)" aria-label="([^"]*)"/g)].map((m) => [m[2], m[1]!.trim()]),
    [
      ["Please confirm the checking tools", ""],
      ["1 note could not be written", "is-trouble"],
      ["Set up Practice", "is-offer"],
    ],
  );
  assert.deepEqual([...html.matchAll(/<button type="button" class="quiet" aria-label="([^"]*)">/g)].map((m) => m[1]), [
    "Open: Please confirm the checking tools",
    "See why: 1 note could not be written",
    "Open: Set up Practice",
  ]);
  // A section's count is of its written notes, in brackets after its name; the sections' counts add up to the course's.
  assert.deepEqual(
    [...html.matchAll(/<span class="name">([^<]*)<\/span><span class="tree-count"><span[^>]*>\((\d+)\)<\/span>/g)].map((m) => [m[1], Number(m[2])]),
    [
      ["Arrays", 2],
      ["Graphs", 1],
    ],
  );
  assert.match(html, /title="1 of 3 notes written"/);
  // The other courses are not drawn.
  assert.doesNotMatch(html, /System design|Statistics/);
});

test("a course whose plan waits to be confirmed shows its ask alone", () => {
  const html = draw({ kind: "course", code: "sd" });
  assert.match(html, /<span class="name">System design<\/span><\/h2>/);
  assert.deepEqual([...html.matchAll(/<section class="goal-banner course-banner[^"]*" aria-label="([^"]*)"/g)].map((m) => m[1]), ["Please confirm the course plan"]);
  assert.doesNotMatch(html, /class="tree lib-tree"|lib-working|lib-count/);
});

test("the notes no course holds have a page of their own, and a course that is gone falls back to the list", () => {
  const loose = draw({ kind: "loose" });
  assert.match(loose, /<span class="name">Notes in no course<\/span><span class="lib-count">\(1\)<\/span>/);
  assert.deepEqual([...loose.matchAll(/data-note="([^"]*)"/g)].map((m) => m[1]), ["zz-01", "zz-02"]);
  assert.match(draw({ kind: "course", code: "gone" }), /<h2 class="lib-side-title">Courses/);
});

test("the window that renames a course holds its name in a field; Rename can be pressed once the name is a new one", async () => {
  const { RenameCourseView } = await r.load<{ RenameCourseView: ComponentType<Record<string, unknown>> }>("src/renderer/courses/RenameCourse.tsx");
  const same = r.html(createElement(RenameCourseView, { current: "Coding", name: "Coding " }));
  assert.match(same, /aria-labelledby="([^"]+)"[^>]*>.*<h2 id="\1">Rename this course<\/h2>/);
  assert.match(same, /<input type="text" aria-label="Course name"[^>]*value="Coding "/);
  assert.match(same, /<button type="submit" class="work-button primary"[^>]*disabled=""[^>]*>Rename<\/button>/);
  assert.doesNotMatch(same, /role="alert"/);
  const changed = r.html(createElement(RenameCourseView, { current: "Coding", name: "Interview coding", problem: 'You already have a course called "Interview coding".' }));
  assert.doesNotMatch(changed, /<button type="submit"[^>]*disabled=""/);
  assert.match(changed, /role="alert"><span>You already have a course called &quot;Interview coding&quot;\.<\/span>/);
});
