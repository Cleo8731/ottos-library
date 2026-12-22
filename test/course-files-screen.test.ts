import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import type { SavedPage } from "../src/shared/first-run.ts";
import { FILE_TYPES, type InboxItem } from "../src/shared/inbox.ts";
import type { MaterialFile, MaterialsView } from "../src/shared/materials.ts";
import type { TimetableTopic, TimetableView } from "../src/shared/timetable.ts";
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

test("file questions scroll with Files, and an attachment without text stays distinct from a failed read", async () => {
  const { MaterialsContent } = await renderer.load<typeof import("../src/renderer/materials/MaterialsPage.tsx")>("src/renderer/materials/MaterialsPage.tsx");
  const file: MaterialFile = {
    id: "one", name: "data.bin", kind: "", uses: [], sortedBy: null, intake: null, path: null,
    notes: 0, problems: 0, read: null, practiceRow: null, unread: true, copyOf: null, replacedBy: null,
    sorting: false, removable: true, takenAt: "2026-01-01",
  };
  const view: MaterialsView = {
    subject: "xy", name: "Maps", files: [file], pages: [], sites: [], intakes: [], solutionAsks: [],
    sorting: false, sortProblem: null, taking: [{ id: 1, name: "outline.pdf", state: "Reading" }],
  };
  const html = renderer.html(createElement(MaterialsContent, { subject: "xy", view }));
  assert.match(html, /class="tabs-above".*class="file-drop".*class="plan-box".*materials-asks.*>Sort it<.*<table/);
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
  assert.match(sorted, /Not used/);
});

test("a topic edit and a new topic both survive a return, and only the failure offers another read", async () => {
  const { TimetableContent } = await renderer.load<typeof import("../src/renderer/timetable/TimetablePage.tsx")>("src/renderer/timetable/TimetablePage.tsx");
  const { setLasting } = await renderer.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const topic: TimetableTopic = {
    id: 1, title: "First", covered: true, notes: 1, date: "2026-01-10", dateEnd: "2026-01-12",
    fromWeek: false, when: "", file: null, passage: "",
  };
  const view: TimetableView = {
    subject: "xy", name: "Maps", stage: "made", reading: false, failure: "Could not read the schedule.",
    files: [{ id: "one", name: "outline.txt" }], own: true, askOwn: false, weekOne: null, askWeekOne: false,
    today: "2026-01-18", inClass: true, paced: true, shift: 0, topics: [topic], exams: [], goals: [],
  };
  const render = () => renderer.html(createElement(TimetableContent, { subject: "xy", view }));
  setLasting("timetable/xy/draft/topic/1", { id: 1, kind: "topic", title: "Revised", date: topic.date }, null);
  setLasting("timetable/xy/draft/topic/add", { id: null, kind: "topic", title: "Holiday", date: "" }, null);
  const html = render();
  assert.match(html, /value="Revised".*value="Holiday"/);
  assert.match(html, /First of 3 days/);
  assert.equal(html.match(/>Read again</g)?.length, 1);
  assert.doesNotMatch(html, /Collapse all topic groups/);
  view.topics.push({ ...topic, id: 2, title: "Next", covered: false });
  assert.match(render(), /Collapse all topic groups.*Start now/);
});

test("the row that adds is named, and a save leaves the keyboard in its fields", async () => {
  const { TimetableContent } = await renderer.load<typeof import("../src/renderer/timetable/TimetablePage.tsx")>("src/renderer/timetable/TimetablePage.tsx");
  const { setLasting } = await renderer.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const view: TimetableView = {
    subject: "yy", name: "Maps", stage: "made", reading: false, failure: null, files: [], own: null, askOwn: false, weekOne: null,
    askWeekOne: false, today: "2026-01-18", inClass: false, paced: false, shift: 0, exams: [], goals: [],
    topics: [{ id: 1, title: "First", covered: true, notes: 1, date: null, dateEnd: null, fromWeek: false, when: "", file: null, passage: "" }],
  };
  const render = () => renderer.html(createElement(TimetableContent, { subject: "yy", view }));
  assert.match(render(), /placeholder="Add a topic".*placeholder="Add an exam"/);
  setLasting("timetable/yy/draft/topic/add/save", { working: true, error: null }, { working: false, error: null });
  const saving = render().split("tt-add-row")[1]?.split("</tr>")[0] ?? "";
  // A field that is switched off loses the keyboard; one that is read-only keeps it for the next topic.
  const fields = saving.match(/<input[^>]*>/g) ?? [];
  assert.equal(fields.length, 2);
  for (const field of fields) {
    assert.match(field, /readonly/i);
    assert.doesNotMatch(field, /disabled/);
  }
});

test("exam decisions belong to Exams and editing keeps the coverage and the linked date warning", async () => {
  const { TimetableContent } = await renderer.load<typeof import("../src/renderer/timetable/TimetablePage.tsx")>("src/renderer/timetable/TimetablePage.tsx");
  const { setLasting } = await renderer.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const view: TimetableView = {
    subject: "zz", name: "Maps", stage: "made", reading: false, failure: null,
    files: [{ id: "one", name: "schedule.txt" }], own: true, askOwn: false, weekOne: null, askWeekOne: false,
    today: "2026-01-18", inClass: false, paced: false, shift: 0, topics: [], goals: [],
    exams: [{
      id: 4, title: "Quiz", file: "schedule.txt", passage: "Week 3", when: "Week 3", date: "2026-01-21", dateEnd: null, fromWeek: false,
      covers: "Drawing contours", goalCovers: "All", state: "goal", goal: { id: 1, name: "Map skills" }, fileDate: "2026-01-22", likely: null,
    }],
  };
  const render = () => renderer.html(createElement(TimetableContent, { subject: "zz", view }));
  assert.match(render(), /Exams.*to confirm.*role="tabpanel"[^>]* hidden="".*data-destination="date"/);
  setLasting("timetable/zz/tab", "exams", "topics");
  setLasting("timetable/zz/draft/exam/4", { id: 4, kind: "exam", title: "Quiz", date: "2026-01-23" }, null);
  assert.match(render(), /tt-edit-row.*Drawing contours.*Map skills.*Changing the date also moves this goal/);
  view.exams = [];
  view.reading = true;
  assert.match(render(), /Reading the timetable.*role="status".*schedule.txt/);
});
