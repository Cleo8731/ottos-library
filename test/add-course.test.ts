// The Library's "Create new course" page: its yes to plan stands only once a course is listed and no other course is being added,
// and before that the add form has a Cancel of its own that closes the page. The first run's form keeps no Cancel while empty.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let AddCourse: ComponentType<Record<string, unknown>>;
let SubjectsEditor: ComponentType<Record<string, unknown>>;
let lasting: { setLasting: <T>(key: string, next: T, initial: T) => void; forgetLastingUnder: (prefix: string) => void };

before(async () => {
  r = await startRenderer();
  AddCourse = (await r.load<{ AddCourse: typeof AddCourse }>("src/renderer/courses/AddCourse.tsx")).AddCourse;
  SubjectsEditor = (await r.load<{ SubjectsEditor: typeof SubjectsEditor }>("src/renderer/subjects/SubjectsEditor.tsx")).SubjectsEditor;
  lasting = await r.load<typeof lasting>("src/renderer/lasting.ts");
});
after(async () => {
  await r.close();
});

const none = (): void => undefined;
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]*)<\/button>/g)].map((m) => (m[1] ?? "").trim());

test("with no course listed, Create new course shows only the add form, with Add this course and a Cancel, and no yes", () => {
  lasting.forgetLastingUnder("add-course/");
  const html = r.html(createElement(AddCourse, { existing: [], onDone: none }));
  assert.deepEqual(buttons(html), ["Add this course", "Cancel"]);
  assert.ok(!/plan this course/.test(html), "no yes before a course is listed");
  assert.ok(!/Add a course above first/.test(html), "no line about how to use the page");
});

test("with a course listed and its add form closed, the yes and the page's Cancel stand under it", () => {
  lasting.setLasting("add-course/drafts", [{ code: "as", name: "Astronomy", mode: "taught" }], []);
  try {
    const html = r.html(createElement(AddCourse, { existing: [], onDone: none }));
    assert.match(html, /<h3>Astronomy<\/h3>/);
    assert.deepEqual(buttons(html).slice(-3), ["Create new course", "Yes, plan this course", "Cancel"]);
  } finally {
    lasting.forgetLastingUnder("add-course/");
  }
});

test("the shared form has a Cancel while empty only when the page gives it one, and one that closes the form once a course is listed", () => {
  const empty = { subjects: [], onChange: none, saved: {}, items: [] };
  assert.deepEqual(buttons(r.html(createElement(SubjectsEditor, empty))), ["Add this course"], "the first run: no Cancel");
  assert.deepEqual(buttons(r.html(createElement(SubjectsEditor, { ...empty, onCancel: none }))), ["Add this course", "Cancel"]);
  const listed = { subjects: [{ code: "as", name: "Astronomy", mode: "taught" }], onChange: none, saved: {}, items: [], adding: true };
  assert.deepEqual(buttons(r.html(createElement(SubjectsEditor, listed))).slice(-2), ["Add this course", "Cancel"]);
});
