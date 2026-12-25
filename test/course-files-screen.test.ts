import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import type { SavedPage } from "../src/shared/first-run.ts";
import { FILE_TYPES, type InboxItem } from "../src/shared/inbox.ts";
import type { MaterialAddition, MaterialFile, MaterialsView } from "../src/shared/materials.ts";
import type { TimetableExam, TimetableTopic, TimetableView } from "../src/shared/timetable.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let renderer: Renderer;
before(async () => { renderer = await startRenderer(); });
after(() => renderer.close());

test("a duplicate in a course draft identifies the saved file without adding a second row", async () => {
  const { DropList } = await renderer.load<typeof import("../src/renderer/inbox/DropList.tsx")>("src/renderer/inbox/DropList.tsx");
  const page: SavedPage = { id: "one", fileName: "notes.md", short: "Notes", path: null, removable: true, book: false, forGaps: false, role: null };
  const item: InboxItem = { subject: "xy", id: 1, name: "notes.md", path: null, bundle: null, state: { kind: "taken", sourceId: page.id, short: page.short, duplicate: true } };
  const render = (items: InboxItem[]) => renderer.html(createElement(DropList, { subject: "xy", items, saved: [page], scoped: true }));
  const html = render([item]);
  assert.equal(html.match(/class="drop-row/g)?.length, 1);
  assert.match(html, /Already saved as “Notes”/);
  assert.doesNotMatch(render([{ ...item, subject: "zz" }]), /already saved/i);
  const formats = html.split("Supported formats: ")[1]?.split(". ")[0]?.split(", ");
  assert.deepEqual(formats, [...new Set(Object.values(FILE_TYPES)), "zip"].map((kind) => "." + kind).sort());
});

test("file questions stand over the tabs, files are given in the tab, and an attachment without text stays distinct from a failed read", async () => {
  const { MaterialsContent } = await renderer.load<typeof import("../src/renderer/materials/MaterialsPage.tsx")>("src/renderer/materials/MaterialsPage.tsx");
  const file: MaterialFile = {
    id: "one", name: "data.bin", kind: "", uses: [], sortedBy: null, intake: null, path: null,
    notes: 0, problems: 0, read: null, practiceRow: null, unread: true, copyOf: null, replacedBy: null,
    sorting: false, removable: true, takenAt: "2026-01-01",
  };
  const view: MaterialsView = {
    subject: "xy", name: "Maps", files: [file], pages: [], sites: [], intakes: [], solutionAsks: [], additions: [],
    sorting: false, sortProblem: null, taking: [{ id: 1, name: "outline.pdf", state: "Reading" }],
  };
  const html = renderer.html(createElement(MaterialsContent, { subject: "xy", view }));
  assert.match(html, /materials-asks.*>Sort it<.*role="tablist".*class="tab-scroll".*class="file-drop".*class="table-box"><table/);
  assert.match(html, /<td[^>]+><span class="mat-state">.*Reading/);
  assert.match(html, /No readable text/);
  assert.doesNotMatch(html, />Failed</);
  const empty = renderer.html(createElement(MaterialsContent, { subject: "xy", view: { ...view, files: [], taking: [] } }));
  assert.match(empty, /class="file-drop".*class="page-message"[^>]*><p class="page-message-title">This course has no files yet\./);
  assert.doesNotMatch(empty, /<table/);
  view.sortProblem = "Sorting stopped.";
  file.sortedBy = "user";
  const sorted = renderer.html(createElement(MaterialsContent, { subject: "xy", view }));
  assert.doesNotMatch(sorted, /Sorting stopped|Sort them/);
  assert.doesNotMatch(sorted, /checked=""/, "a file with no box ticked is not used");
  assert.match(html, />Not sorted yet<|>No readable text</);
});

test("changed copies are asked about one at a time, with the number still to answer", async () => {
  const { MaterialsContent } = await renderer.load<typeof import("../src/renderer/materials/MaterialsPage.tsx")>("src/renderer/materials/MaterialsPage.tsx");
  const copy = (id: string): MaterialFile => ({
    id, name: `${id}.pdf`, kind: "", uses: [], sortedBy: null, intake: null, path: null, notes: 0, problems: 0, read: null, practiceRow: null,
    unread: false, copyOf: { id: `old-${id}`, name: `${id}.pdf`, takenAt: "2026-01-01" }, replacedBy: null, sorting: false, removable: true, takenAt: "2026-01-02",
  });
  const render = (files: MaterialFile[]) => {
    const view: MaterialsView = { subject: "xy", name: "Maps", files, pages: [], sites: [], intakes: [], solutionAsks: [], additions: [], sorting: false, sortProblem: null, taking: [] };
    return renderer.html(createElement(MaterialsContent, { subject: "xy", view }));
  };
  const three = render([copy("one"), copy("two"), copy("three")]);
  assert.equal(three.match(/data-destination="copy"/g)?.length, 1);
  assert.match(three, /Does “one\.pdf” replace the copy.*\(3 to answer\)/);
  assert.equal(three.match(/>Changed copy</g)?.length, 3);
  assert.doesNotMatch(render([copy("three")]), /to answer/);
});

test("the second press of a double click, or a held Enter, does not reach the next question", async () => {
  const { useNextQuestion } = await renderer.load<typeof import("../src/renderer/next-question.ts")>("src/renderer/next-question.ts");
  let presses: ReturnType<typeof useNextQuestion> | undefined;
  renderer.html(createElement(() => {
    presses = useNextQuestion("one");
    return null;
  }));
  assert.ok(presses);
  const { onClickCapture, onKeyDownCapture } = presses;
  const on = (button: object | null) => ({ closest: () => button });
  /** Whether a click reaches the button it is on. `count` is the browser's: 2 for the second of a double click, 0 for a key's press. */
  const reaches = (count: number, button: object | null = {}): boolean => {
    let stopped = false;
    onClickCapture({ detail: count, target: on(button), stopPropagation: () => (stopped = true) } as unknown as Parameters<typeof onClickCapture>[0]);
    return !stopped;
  };
  assert.deepEqual([1, 2, 3, 1, 0].map((count) => reaches(count)), [true, false, false, true, true]);
  assert.equal(reaches(2, null), true, "only the buttons are held: a list or a date beside them is not");
  const keeps = (key: string, repeat: boolean, button: object | null = {}): boolean => {
    let stopped = false;
    onKeyDownCapture({ key, repeat, target: on(button), preventDefault: () => (stopped = true) } as unknown as Parameters<typeof onKeyDownCapture>[0]);
    return !stopped;
  };
  assert.deepEqual([keeps("Enter", false), keeps("Enter", true), keeps("Tab", true), keeps("Enter", true, null)], [true, false, true, true]);
});

test("a tab's place is the same whether the tab scrolls or its page does", async () => {
  const { readPlace, putPlace } = await renderer.load<typeof import("../src/renderer/scroll-place.ts")>("src/renderer/scroll-place.ts");
  const at = (scrollTop: number) => ({ scrollTop }) as HTMLElement;
  // The page's title and banners take 300 pixels over the tabs.
  assert.deepEqual(readPlace(at(520), undefined, 300), { top: 220 });
  assert.deepEqual(readPlace(at(520 - 300), undefined), { top: 220 });
  assert.deepEqual(readPlace(at(120), undefined, 300), { top: 0 }, "the banners are part-way gone, and the tab is still at its top");
  const put = (from: number, scrolled: number, top: number) => {
    const page = at(scrolled);
    putPlace(page, { top }, undefined, from);
    return page.scrollTop;
  };
  assert.equal(put(300, 0, 220), 520);
  assert.equal(put(300, 120, 0), 120, "a tab at its top leaves the banners where they are");
  assert.equal(put(300, 900, 0), 300, "a tab at its top is shown from its top");
  assert.equal(put(0, 900, 0), 0);
});

/** A timetable of one topic and nothing else, for the tests to fill. */
const timetable = (over: Partial<TimetableView>): TimetableView => ({
  subject: "xy", name: "Maps", stage: "made", reading: false, failure: null, files: [{ id: "one", name: "outline.txt" }], own: true, askOwn: false,
  weekOne: null, askWeekOne: false, today: "2026-01-18", inClass: false, paced: false, shift: 0, topics: [], exams: [], schedules: [], ...over,
});
const topic: TimetableTopic = {
  id: 1, title: "First", covered: true, started: false, notes: 1, date: "2026-01-10", dateEnd: "2026-01-12", fromWeek: false, week: null, when: "", file: null, passage: "",
};
const quiz: TimetableExam = {
  id: 4, title: "Quiz", file: "outline.txt", passage: "Quiz in week 3, in the lecture. Drawing contours. Bring a ruler.", when: "Week 3", week: 3, date: "2026-01-21", dateEnd: null, fromWeek: false,
  covers: "Drawing contours", wouldCover: "Contours", state: "ask", schedule: null, fileDate: null, likely: null,
};

/** The page as the user sees it, with the app's stores to set what is open or typed. */
async function timetablePage() {
  const { TimetableContent } = await renderer.load<typeof import("../src/renderer/timetable/TimetablePage.tsx")>("src/renderer/timetable/TimetablePage.tsx");
  const { setLasting } = await renderer.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const { setFolds } = await renderer.load<typeof import("../src/renderer/Fold.tsx")>("src/renderer/Fold.tsx");
  return { setLasting, setFolds, render: (view: TimetableView) => renderer.html(createElement(TimetableContent, { subject: view.subject, view })) };
}

test("a changed topic and a new one both survive a return, and only the failure offers another read", async () => {
  const { render, setLasting } = await timetablePage();
  setLasting("timetable/xy/draft/topic/1", { title: "Revised", date: topic.date }, null);
  setLasting("timetable/xy/draft/topic/add", { title: "Holiday", date: "" }, null);
  setLasting("timetable/xy/adding", "topic", null);
  const html = render(timetable({ failure: "Could not read the schedule.", topics: [topic] }));
  assert.match(html, /value="Revised".*value="Holiday"/);
  assert.match(html, /The first of 3 days/);
  assert.equal(html.match(/>Read again</g)?.length, 1);
});

test("a save leaves the keyboard in the fields of the line that adds", async () => {
  const { render, setLasting } = await timetablePage();
  const view = timetable({ subject: "yy", topics: [{ ...topic, date: null, dateEnd: null }] });
  assert.match(render(view), /Add a topic<.*Add an exam</);
  setLasting("timetable/yy/adding", "topic", null);
  setLasting("timetable/yy/draft/topic/add/save", { working: true, error: null }, { working: false, error: null });
  // A field that is switched off loses the keyboard; one that is read-only keeps it for the next topic.
  const fields = (render(view).split("tt-form")[1] ?? "").split("</form>")[0]?.match(/<input[^>]*>/g) ?? [];
  assert.equal(fields.length, 2);
  for (const field of fields) {
    assert.match(field, /readonly/i);
    assert.doesNotMatch(field, /disabled/);
  }
});

test("a question stands over the list with its buttons after its words, and an exam waits until the timetable is confirmed", async () => {
  const { render } = await timetablePage();
  const html = render(timetable({ subject: "aa", exams: [quiz, { ...quiz, id: 5, title: "Final", state: "later" }], topics: [topic] }));
  assert.match(html, /data-destination="exam".*Make a practice schedule for “Quiz”.*It would cover.*Contours.*Bring a ruler.*>Make a schedule<.*>No schedule<.*class="tt-list/);
  const unconfirmed = render(timetable({ subject: "aa", own: null, askOwn: true, exams: [quiz], topics: [topic] }));
  assert.match(unconfirmed, /data-destination="timetable".*class="tt-list/);
  assert.doesNotMatch(unconfirmed, /data-destination="exam"|>New</);
});

test("an opened exam gives the file's words once, with its schedule and what can be done about it", async () => {
  const { render, setFolds, setLasting } = await timetablePage();
  const linked: TimetableExam = { ...quiz, state: "schedule", schedule: { id: 1, name: "Map skills" }, fileDate: "2026-01-22" };
  const view = timetable({ subject: "zz", exams: [linked], topics: [topic] });
  const closed = render(view);
  assert.match(closed, /data-destination="date".*aria-expanded="false".*Quiz.*New date.*class="tt-preview"><span>Drawing contours/);
  assert.doesNotMatch(closed, /Bring a ruler/);
  setFolds(["timetable/zz/exam/4"], true);
  const open = render(view);
  assert.equal(open.match(/Drawing contours/g)?.length, 1);
  assert.match(open, /Quiz in week 3.*Drawing contours.*Bring a ruler.*Practice schedule: Map skills.*>Open<.*Unlink/);
  // What it covers stays in view while its day is changed, and the schedule's move is said once the day is another.
  setLasting("timetable/zz/draft/exam/4", { title: "Quiz", date: "2026-01-21" }, null);
  assert.doesNotMatch(render(view), /moves to this day/);
  setLasting("timetable/zz/draft/exam/4", { title: "Quiz", date: "2026-01-23" }, null);
  assert.match(render(view), /class="tt-form".*Map skills” moves to this day too.*Drawing contours/);
  // An exam the user wanted no schedule for can get one without being asked about again.
  setFolds(["timetable/bb/exam/4"], true);
  const refused = render(timetable({ subject: "bb", exams: [{ ...quiz, state: "none" }], topics: [topic] }));
  assert.match(refused, /A practice schedule would cover: Contours.*>Make a schedule</);
  assert.doesNotMatch(refused, />No schedule</);
  // One whose ideas are all only explained has nothing to practise.
  setFolds(["timetable/dd/exam/4"], true);
  const none = render(timetable({ subject: "dd", exams: [{ ...quiz, state: "no-skill" }], topics: [topic] }));
  assert.match(none, /no skill to practise/);
  assert.doesNotMatch(none, />Make a schedule</);
});

test("a class's topics are parted by what it covered, and a topic started early stays with those it has not, marked", async () => {
  const { render, setFolds } = await timetablePage();
  const later = { ...topic, covered: false, date: "2026-02-02", dateEnd: null };
  const view = timetable({ subject: "cc", inClass: true, paced: true, shift: 7, topics: [topic, { ...later, id: 2, title: "Next" }, { ...later, id: 3, title: "Early", started: true }] });
  const html = render(view);
  // What is behind the class is one line until it is expanded.
  assert.match(html, /aria-expanded="false"[^>]*>.*Covered in class.*\(1\).*1 week behind.*Follow the dates.*Next.*Start now.*Early.*Started/);
  assert.doesNotMatch(html, />First<|Not covered yet/);
  assert.equal(html.match(/>Start now</g)?.length, 1);
  // Expanded, the two parts each have a head, and how far the class runs stands where they meet.
  setFolds(["timetable/cc/past/false"], true);
  assert.match(render(view), />First<.*Not covered yet.*\(2\).*1 week behind.*Next/);
});

test("a timetable read for the first time names its files, and one with nothing in it can still be added to", async () => {
  const { render } = await timetablePage();
  assert.match(render(timetable({ subject: "dd", reading: true })), /Reading the timetable.*role="status".*outline.txt/);
  assert.match(render(timetable({ subject: "dd" })), /no topics and no exams.*Add a topic.*Add an exam/);
});

test("a course's files are shown with a box for each use before it is planned, and the plan waits for one to teach from", async () => {
  const { FilesStepView } = await renderer.load<typeof import("../src/renderer/courses/FilesStep.tsx")>("src/renderer/courses/FilesStep.tsx");
  const file = (id: string, uses: MaterialFile["uses"], over: Partial<MaterialFile> = {}): MaterialFile => ({
    id, name: `${id}.pdf`, kind: `About ${id}`, uses, sortedBy: "app", intake: null, path: null, notes: 0, problems: 0, read: null, practiceRow: null,
    unread: false, copyOf: null, replacedBy: null, sorting: false, removable: true, takenAt: "2026-01-02", ...over,
  });
  const lecture = file("lecture", ["teach", "problems"]);
  const files = [file("form", []), file("key", ["solutions"]), lecture, file("book", ["gaps", "problems"]), file("syllabus", ["facts"])];
  const base: MaterialsView = { subject: "xy", name: "Maps", files, pages: [], sites: [], intakes: [], solutionAsks: [], additions: [], sorting: false, sortProblem: null, taking: [] };
  const render = (over: Partial<MaterialsView> = {}, props: { part?: "course" | "more"; only?: string[]; fromFiles?: boolean } = {}): string =>
    renderer.html(createElement(FilesStepView, { subject: "xy", fromFiles: true, view: { ...base, ...over }, ...props }));
  /** The table's rows: a file's name and the uses whose box is ticked. */
  const rows = (html: string): string[] => html.split("data-tick-row=").slice(1).map((row) => `${/class="(?:hover-note-name )?name"[^>]*>([^<]*)</.exec(row)?.[1]}: ${[...row.matchAll(/data-tick="(\w+)"><input(?=[^>]* checked="")/g)].map((m) => m[1]).join(", ")}`);

  /** The page's main button, and whether it can be pressed. */
  const main = (html: string): string => {
    const m = /<button type="button" class="work-button primary"[^>]*>([^<]*)</.exec(html);
    return `${m?.[1]}${m !== null && / disabled=""/.test(m[0]) ? ", not yet" : ""}`;
  };

  const html = render();
  assert.deepEqual(rows(html), ["book.pdf: gaps, problems", "form.pdf: ", "key.pdf: solutions", "lecture.pdf: teach, problems", "syllabus.pdf: facts"], "a column for each use, and the files by name");
  assert.deepEqual(rows(render({ files: ["week 10", "week 2", "week 1"].map((id) => file(id, [])) })), ["week 1.pdf: ", "week 2.pdf: ", "week 10.pdf: "]);
  assert.match(html, /role="tooltip"[^>]*>About lecture<|About lecture/, "what a file is shows at its name");
  assert.equal(main(html), "Plan this course");
  assert.doesNotMatch(html, /role="tab/, "one table, so no row of tabs");

  assert.match(render({ sorting: true, files: files.map((f) => ({ ...f, sortedBy: null, sorting: true })) }), /The app is sorting your files/);
  const reading = render({ taking: [{ id: 1, name: "late.pdf", state: "Reading" }] });
  assert.match(reading, /Your files are still being read\./);
  assert.equal(main(reading), "Plan this course, not yet");
  const none = files.filter((f) => f !== lecture);
  assert.match(render({ files: none }), /At least one file must be one to teach from\./);
  assert.equal(main(render({ files: none })), "Plan this course, not yet");
  assert.equal(main(render({ files: none }, { fromFiles: false })), "Plan this course", "a course planned from the web needs none");

  // Files left unsorted, by a sorting that failed or was cut short, can be sorted here; the plan does not wait for that.
  const cut = [lecture, file("late", [], { sortedBy: null })];
  assert.match(render({ files: cut }), />Sort the files</);
  assert.equal(main(render({ files: cut })), "Plan this course");
  assert.match(render({ files: cut, sortProblem: "Sorting stopped." }), /Sorting stopped\..*>Try again</);
  assert.match(render({ files: [lecture, file("copy", [], { sortedBy: null, copyOf: { id: "lecture", name: "lecture.pdf", takenAt: "2026-01-01" } })] }), /Does “copy\.pdf” replace the copy from.*>Changed copy</);

  // Files that came later: only those, and with nothing to teach from the page just closes.
  const later = render({}, { part: "more", only: ["lecture", "key"] });
  assert.deepEqual(rows(later).length, 2, "only the files that came later");
  assert.equal(main(later), "Plan the new concepts");
  assert.equal(main(render({}, { part: "more", only: ["key"] })), "Done");
  // Extra reading alone is read for what it adds to the course's notes.
  assert.equal(main(render({}, { part: "more", only: ["book"] })), "Read the files");
});

test("what extra reading added to the notes is grouped by where it stands, and by nothing when all of it is in the notes", async () => {
  const { MaterialsContent } = await renderer.load<typeof import("../src/renderer/materials/MaterialsPage.tsx")>("src/renderer/materials/MaterialsPage.tsx");
  const { AdditionsTab } = await renderer.load<typeof import("../src/renderer/materials/AdditionsTab.tsx")>("src/renderer/materials/AdditionsTab.tsx");
  const addition = (id: number, state: MaterialAddition["state"], over: Partial<MaterialAddition> = {}): MaterialAddition => ({
    id, noteId: `xy-0${id}`, noteTitle: `Note ${id}`, state, writing: false, words: `What ${id} adds.`, files: ["book.pdf"], claim: null, problem: null, fresh: false, ...over,
  });
  const view = (additions: MaterialAddition[]): MaterialsView => ({ subject: "xy", name: "Maps", files: [], pages: [], sites: [], intakes: [], solutionAsks: [], additions, sorting: false, sortProblem: null, taking: [] });
  const tab = (additions: MaterialAddition[]): string => renderer.html(createElement(AdditionsTab, { subject: "xy", view: view(additions) }));
  const acts = (html: string): string[] => [...html.matchAll(/aria-label="([^":]*: Note \d)"/g)].map((m) => m[1]!);
  assert.doesNotMatch(renderer.html(createElement(MaterialsContent, { subject: "xy", view: view([]) })), /Added to notes/, "a course with none has no such tab");
  assert.match(renderer.html(createElement(MaterialsContent, { subject: "xy", view: view([addition(1, "added")]) })), /Added to notes/);

  const all = tab([addition(1, "added"), addition(2, "added")]);
  assert.doesNotMatch(all, /plan-section-row/);
  assert.deepEqual(acts(all), ["Take out: Note 1", "Take out: Note 2"]);
  const mixed = tab([addition(1, "added"), addition(2, "coming", { writing: true }), addition(3, "struck"), addition(4, "failed", { problem: "It took too long and was stopped." })]);
  assert.deepEqual([...mixed.matchAll(/plan-section-row.*?class="name">([^<]*)</g)].map((m) => m[1]), ["Could not be added", "Being added", "Added", "Taken out"]);
  assert.deepEqual(acts(mixed), ["Try again: Note 4", "Leave out: Note 2", "Take out: Note 1", "Put back: Note 3"]);
  assert.match(mixed, /What 4 adds\..*It took too long and was stopped\./);
});
