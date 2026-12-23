// The Library's "Create new course" page: its yes to plan stands only once a course is listed and no other course is being added,
// and before that the add form has a Cancel of its own that closes the page. The first run's form keeps no Cancel while empty. A
// whole book beside a course's other files asks what it is for, and the yes waits for the answer. A file dropped beside the courses'
// blocks goes to the one course there is, or is asked about, and may wait for the course whose name is still being typed.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { NewSubject, SavedPage } from "../src/shared/first-run.ts";
import type { InboxItem } from "../src/shared/inbox.ts";
import { booksToAsk, pagesGate } from "../src/renderer/subjects/useSubjectPages.ts";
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
/** The form with no exam or interview written (useCoursePrepares). */
const prepares = { written: [], words: {}, today: "2026-12-15", type: none, add: none, change: none, remove: none, courseGone: none };
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]*)<\/button>/g)].map((m) => (m[1] ?? "").trim());

test("with no course listed, Create new course shows only the add form, with Add this course and a Cancel, and no yes", () => {
  lasting.forgetLastingUnder("add-course/");
  const html = r.html(createElement(AddCourse, { existing: [], onDone: none }));
  assert.deepEqual(buttons(html), ["Cancel", "Add this course"]);
  assert.match(html, /disabled="">Add this course/);
  assert.ok(!/plan this course/.test(html), "no yes before a course is listed");
  assert.ok(!/Add a course above first/.test(html), "no line about how to use the page");
});

test("with a course listed and its add form closed, the yes and the page's Cancel stand under it", () => {
  lasting.setLasting("add-course/drafts", [{ code: "as", name: "Astronomy", mode: "taught" }], []);
  try {
    const html = r.html(createElement(AddCourse, { existing: [], onDone: none }));
    assert.match(html, /<h3>Astronomy<\/h3>/);
    assert.deepEqual(buttons(html).slice(-3), ["Add another course", "Cancel", "Yes, plan this course"]);
    assert.match(html, /What do you want from this course\?/);
    assert.match(html, /Please say what you want from Astronomy\./, "the yes waits for the user's words on the course");
    assert.match(html, /disabled="">Yes, plan this course/);
    lasting.setLasting("add-course/drafts", [{ code: "as", name: "Astronomy", mode: "taught", purpose: "To follow books on stars." }], []);
    const said = r.html(createElement(AddCourse, { existing: [], onDone: none }));
    assert.match(said, /<button type="button" class="primary">Yes, plan this course/);
    lasting.setLasting("add-course/prepare-words", { as: "Final exam in May" }, {});
    assert.match(r.html(createElement(AddCourse, { existing: [], onDone: none })), /The exam or interview you typed has not been added yet\./, "words left in the box would be lost");
  } finally {
    lasting.forgetLastingUnder("add-course/");
  }
});

test("the shared form has a Cancel while empty only when the page gives it one, and one that closes the form once a course is listed", () => {
  const empty = { subjects: [], onChange: none, saved: {}, items: [], prepares };
  assert.deepEqual(buttons(r.html(createElement(SubjectsEditor, empty))), ["Add this course"], "the first run: no Cancel");
  assert.deepEqual(buttons(r.html(createElement(SubjectsEditor, { ...empty, onCancel: none }))), ["Cancel", "Add this course"]);
  const listed = { subjects: [{ code: "as", name: "Astronomy", mode: "taught" }], onChange: none, saved: {}, items: [], prepares, adding: true };
  assert.deepEqual(buttons(r.html(createElement(SubjectsEditor, listed))).slice(-2), ["Cancel", "Add this course"]);
});

test("returning to another course keeps the open question, its answer and the first course’s files fold", () => {
  lasting.setLasting("add-course/drafts", [{ code: "aa", name: "Astronomy", mode: "taught" }], []);
  lasting.setLasting("add-course/adding", true, false);
  lasting.setLasting("add-course/name", "Botany", "");
  lasting.setLasting("add-course/kind", "class", "taught");
  lasting.setLasting("add-course/files/aa", true, false);
  try {
    const page = r.html(createElement(AddCourse, { existing: [], onDone: none }));
    assert.match(page, /id="subject-name"[^>]*value="Botany"/);
    assert.match(page, /type="radio"[^>]*checked=""[^>]*value="class"/);
    assert.match(page, /<details class="subject-pages" open=""/);
    assert.doesNotMatch(page, /Yes, plan/);
    const firstRun = r.html(createElement(SubjectsEditor, { subjects: [], onChange: none, saved: {}, items: [], prepares }));
    assert.doesNotMatch(firstRun, /Botany/);
  } finally {
    lasting.forgetLastingUnder("add-course/");
  }
});

test("a file dropped beside the blocks goes to the one new course only when the user has no other; else the app asks, the new courses first", async () => {
  const { coursesBeingMade } = await r.load<typeof import("../src/renderer/subjects/new-courses.ts")>("src/renderer/subjects/new-courses.ts");
  const { planDrop, DropQuestion } = await r.load<typeof import("../src/renderer/inbox/DropHost.tsx")>("src/renderer/inbox/DropHost.tsx");
  const has = [{ code: "ma", name: "Maps" }];
  const asks = (making: ReturnType<typeof coursesBeingMade>, courses: typeof has): string[] => {
    const html = r.html(createElement(DropQuestion, { paths: ["C:\\given\\week-1.txt"], making, courses, onNew: none, onCourse: none, onClose: none }));
    assert.match(html, /<li title="C:\\given\\week-1\.txt">week-1\.txt<\/li>/);
    return [...html.matchAll(/<button[^>]*data-arrow-item[^>]*>(.*?)<\/button>/g)].map((m) => (m[1] ?? "").replace(/<[^>]*>/g, ""));
  };
  lasting.forgetLastingUnder("add-course/");
  try {
    // The page as it opens: one course, still in the form, with no name.
    const blank = coursesBeingMade();
    assert.deepEqual(blank, [{ code: null, name: "" }]);
    assert.deepEqual(planDrop(blank, []), { to: "new", course: blank[0] });
    assert.deepEqual(planDrop(blank, has), { to: "question" });

    lasting.setLasting("add-course/drafts", [{ code: "ge", name: "Geology", mode: "taught" }], []);
    const listed = coursesBeingMade();
    assert.deepEqual(listed, [{ code: "ge", name: "Geology" }], "the form is closed once its course is listed");
    assert.deepEqual(planDrop(listed, []), { to: "new", course: listed[0] });
    assert.deepEqual(planDrop(listed, has), { to: "question" });
    assert.deepEqual(asks(listed, has), ["Geology new", "Maps"]);

    lasting.setLasting("add-course/adding", true, false);
    assert.deepEqual(planDrop(coursesBeingMade(), []), { to: "question" }, "two new courses");
    assert.deepEqual(asks(coursesBeingMade(), has), ["Geology new", "New course with no name yet", "Maps"]);
    lasting.setLasting("add-course/name", " Maps ", "");
    assert.deepEqual(asks(coursesBeingMade(), has), ["Geology new", "Maps new, not added yet", "Maps"], "a name typed so far may be that of another course");
  } finally {
    lasting.forgetLastingUnder("add-course/");
  }
  // On every other page only the courses the user has count.
  assert.deepEqual(planDrop([], has), { to: "only", course: has[0] });
  assert.deepEqual(planDrop([], [...has, { code: "ar", name: "Art" }]), { to: "question" });
  assert.deepEqual(planDrop([], []), { to: "nobody" });
});

test("a file given to the course still being typed waits in its form, which names it, and goes with the form", async () => {
  const { keepForNewCourse } = await r.load<typeof import("../src/renderer/subjects/new-courses.ts")>("src/renderer/subjects/new-courses.ts");
  const form = (): string => r.html(createElement(AddCourse, { existing: [], onDone: none }));
  lasting.forgetLastingUnder("add-course/");
  try {
    assert.doesNotMatch(form(), /Files to add/);
    keepForNewCourse(["C:\\given\\week-1.txt"]);
    keepForNewCourse(["/given/slides.zip", "C:\\given\\week-1.txt"]);
    assert.match(form(), /Files to add with this course<\/p><ul><li title="[^"]*">week-1\.txt<\/li><li title="[^"]*">slides\.zip<\/li><\/ul>.*Add this course/);
  } finally {
    lasting.forgetLastingUnder("add-course/");
  }
  assert.doesNotMatch(form(), /Files to add/);
});

/** Each radio button of a book's row: its value, whether it is chosen, and its words. */
const radios = (html: string, name: string): [string, boolean, string][] =>
  [...html.matchAll(/<label class="tick-row"><input ([^>]*)\/>([^<]*)<\/label>/g)]
    .filter((m) => (m[1] ?? "").includes(`name="${name}"`))
    .map((m) => [/value="(\w+)"/.exec(m[1] ?? "")?.[1] ?? "", / checked=""/.test(` ${m[1]}`), m[2] ?? ""]);

const page = (id: string, fileName: string, extra: Partial<SavedPage> = {}): SavedPage => ({ id, short: id, fileName, path: null, removable: true, forGaps: false, book: false, role: null, ...extra });
const biology: NewSubject = { code: "bi", name: "Biology", mode: "course" };
const lecture = page("yours-01", "week-1-cells.pdf");
const book = page("yours-02", "biology-textbook.pdf", { book: true });

test("a whole book beside a course's other files is asked about, and the yes waits until each such book is answered", () => {
  // A book that is the course's only file is the course.
  assert.deepEqual(booksToAsk(biology, [book]), []);
  assert.equal(pagesGate([biology], {}, []), "At least one page is required.");
  assert.equal(pagesGate([biology, { code: "ar", name: "Art", mode: "taught" }], {}, []), "Biology needs at least one page.");
  assert.equal(pagesGate([biology], { bi: [book] }, []), null);
  // A file that is still being read may be a book too, so the yes waits for it, as a refine does.
  const reading = { id: 1, subject: "bi", name: "week-1.pdf", state: { kind: "waiting" } } as unknown as InboxItem;
  assert.equal(pagesGate([biology], { bi: [book] }, [reading]), "Your files are still being read.");
  assert.equal(pagesGate([biology], {}, [reading]), "Your files are still being read.");

  assert.deepEqual(booksToAsk(biology, [lecture, book]), [book]);
  assert.equal(pagesGate([biology], { bi: [lecture, book] }, []), 'Please choose what "biology-textbook.pdf" is for.');
  assert.equal(pagesGate([biology], { bi: [lecture, { ...book, role: "gaps" }] }, []), null);

  // Two books, in two courses, are named together; one answered leaves the other.
  const history: NewSubject = { code: "hi", name: "History", mode: "course", inClass: true };
  const reader = page("yours-07", "", { short: "World history reader", book: true });
  const both = { bi: [lecture, book], hi: [reader, page("yours-08", "week-1.pdf")] };
  assert.equal(pagesGate([biology, history], both, []), "Please choose what each textbook is for.");
  assert.equal(pagesGate([biology, history], { ...both, bi: [lecture, { ...book, role: "teach" }] }, []), 'Please choose what "World history reader" is for.');

  // A course the app plans from the web takes files only as help, and asks nothing.
  assert.deepEqual(booksToAsk({ code: "as", name: "Astronomy", mode: "taught" }, [lecture, book]), []);
});

test("the Textbooks block stands under a course's files: one row a book, with its name and the two answers, and none for a lone book", () => {
  const editor = (saved: SavedPage[]) => r.html(createElement(SubjectsEditor, { subjects: [biology], onChange: none, saved: { bi: saved }, items: [], prepares, adding: false }));
  const html = editor([lecture, book]);
  assert.match(html, />Your pages<.*>Textbooks</, "the question stands under the course's files");
  assert.match(html, /<h4 class="with-tip">Textbooks<span class="help-tip" data-place="above-start"/);
  assert.match(html, /aria-label="About: textbooks"/);
  assert.match(html, /role="radiogroup" aria-label="What biology-textbook\.pdf is for"/);
  assert.deepEqual(radios(html, "book-bi-yours-02"), [["teach", false, "Teach from it"], ["gaps", false, "Extra reading"]], "nothing is chosen beforehand");
  assert.doesNotMatch(html, /week-1-cells\.pdf is for/, "a file that is not a book is not asked about");

  assert.deepEqual(radios(editor([lecture, { ...book, role: "gaps" }]), "book-bi-yours-02"), [["teach", false, "Teach from it"], ["gaps", true, "Extra reading"]], "the saved answer is shown when the learner comes back");
  assert.doesNotMatch(editor([book]), /Textbooks/);
});
