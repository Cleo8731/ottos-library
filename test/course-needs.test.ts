// What a course needs from the user (M38): each need with the page that answers it, the most urgent first, as the banners of the
// course's page in the Library show them; what Home's banner and the mark on the course's line in the Library's list say of it,
// and in which colour; and the line for notes that could not be written.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { DepthChange, DepthReviewView, MoreCourse, QueueItemView, QueueStatus, SubjectCourse } from "../src/shared/courses.ts";
import type { SubjectToolsView } from "../src/shared/finder.ts";
import { NO_MATERIAL_NEEDS, type MaterialNeeds } from "../src/shared/materials.ts";
import type { CourseNotifications } from "../src/shared/notifications.ts";
import { NO_TIMETABLE_NEEDS } from "../src/shared/timetable.ts";
import type { SubjectPracticeView } from "../src/shared/practice.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

interface Need {
  text: string;
  kind: string;
  target: string;
  retry?: { action: string; count: number };
  why: string;
  page: string;
}
type Needs<T> = (c: SubjectCourse, t: SubjectToolsView | null, p: SubjectPracticeView | null) => T;
let r: Renderer;
let courseNeeds: Needs<Need[]>;
let courseNotifications: (c: CourseNotifications) => Need[];
let waiting: Needs<{ text: string; kind: string } | null>;
let failedNotes: (c: SubjectCourse) => string | null;

before(async () => {
  r = await startRenderer();
  const mod = await r.load<{ courseNeeds: typeof courseNeeds; courseNotifications: typeof courseNotifications; waiting: typeof waiting; failedNotes: typeof failedNotes }>("src/renderer/courses/course-needs.ts");
  ({ courseNeeds, courseNotifications, waiting, failedNotes } = mod);
});
after(async () => {
  await r.close();
});

const item = (status: QueueStatus, n: number): QueueItemView => ({ key: `k${n}`, noteId: `n${n}`, title: `Concept ${n}`, status, problem: null, waitingFor: [], after: [], asked: false, urgent: false });
const queue = (written: number, shells: number, failed = 0): QueueItemView[] => [
  ...Array.from({ length: written }, (_, i) => item("done", i)),
  ...Array.from({ length: shells }, (_, i) => item("shell", 100 + i)),
  ...Array.from({ length: failed }, (_, i) => item("failed", 200 + i)),
];
const course = (over: Partial<SubjectCourse>): SubjectCourse => ({ stage: "writing", sections: [], queue: [], more: null, additions: [], unsure: [], keepAhead: 10, materials: NO_MATERIAL_NEEDS, timetable: NO_TIMETABLE_NEEDS, ...over }) as unknown as SubjectCourse;
const tools = (over: Partial<SubjectToolsView>): SubjectToolsView => ({ subject: "cd", stage: "idle", requests: [], containers: [], ...over }) as unknown as SubjectToolsView;
const practice = (stage: SubjectPracticeView["stage"]): SubjectPracticeView => ({ subject: "cd", stage }) as unknown as SubjectPracticeView;
const more = (stage: MoreCourse["stage"]): MoreCourse => ({ stage, sections: [], note: null }) as unknown as MoreCourse;

/** The words and the colour of each notification of a course. */
const told: Needs<[string, string][]> = (c, tools, practice) =>
  courseNotifications({ course: c, tools, practice, failedNotes: c.queue.filter((q) => q.status === "failed").map((q) => q.key), questions: null }).map((n) => [n.text, n.kind]);

test("a request in words reports its own failure or an optional result with no new concepts", () => {
  const failed = course({ more: { ...more("failed"), text: "Include rainfall" } });
  assert.deepEqual(told(failed, null, null), [["New concepts could not be planned", "trouble"]]);
  const finished = course({ more: { ...more("nothing"), text: "Include rainfall" } });
  assert.deepEqual(told(finished, null, null), []);
  assert.deepEqual(courseNeeds(finished, null, null), [
    { text: "No new concepts", kind: "offer", page: "more", target: "proposal", why: "" },
  ]);
});

test("what a course's files wait for is a banner each, and every one opens the course's Materials", () => {
  const files = (over: Partial<MaterialNeeds>): SubjectCourse => course({ stage: "done", queue: queue(8, 0), materials: { ...NO_MATERIAL_NEEDS, ...over } });
  const said = (c: SubjectCourse): [string, string, string][] => courseNeeds(c, null, null).map((n) => [n.text, n.kind, n.page]);
  assert.deepEqual(said(files({})), []);
  assert.deepEqual(said(files({ copies: 1 })), [
    ["Please confirm a changed file", "yes", "materials"],
  ]);
  assert.deepEqual(said(files({ failedFiles: 1, failedReads: 2 })), [
    ["1 file you gave could not be read", "trouble", "materials"],
    ["2 files could not be read for problems", "trouble", "materials"],
  ]);
  // Files not sorted yet are an offer; when the sorting itself went wrong, that is said in its place.
  assert.deepEqual(said(files({ unsorted: 3 })), [["Sort 3 files", "offer", "materials"]]);
  assert.deepEqual(said(files({ unsorted: 3, sortProblem: "Sorting these files did not work out." })), [["Files could not be sorted", "trouble", "materials"]]);
  // What extra reading added to the notes is there to look over, and one that could not be written is said.
  assert.deepEqual(said(files({ additions: 6 })), [["Look over the additions to 6 notes", "offer", "materials"]]);
  assert.deepEqual(said(files({ additions: 1, failedAdditions: 1 })), [
    ["1 addition to your notes could not be written", "trouble", "materials"],
    ["Look over the additions to 1 note", "offer", "materials"],
  ]);
  assert.deepEqual(told(files({ additions: 6 }), null, null), [], "nobody has to look them over, so it is no notification");
  // Home's banner takes the first of them, and an offer alone gets none.
  assert.deepEqual(told(files({ copies: 2, unsorted: 1 }), null, null), [["Please confirm 2 changed files", "yes"]]);
  assert.deepEqual(told(files({ unsorted: 1 }), null, null), []);
});

test("files wait for the user's look before a plan is made from them, and only once they are sorted", () => {
  const said = (c: SubjectCourse): [string, string, string, string][] => courseNeeds(c, null, null).map((n) => [n.text, n.kind, n.page, n.target]);
  const files = (over: Partial<MaterialNeeds>): SubjectCourse => course({ stage: "files", materials: { ...NO_MATERIAL_NEEDS, ...over } });
  assert.deepEqual(said(files({ sorting: true })), []);
  assert.deepEqual(said(files({})), [["Please check the files", "yes", "plan", "files"]]);
  assert.deepEqual(said(files({ unsorted: 4 })), [["Please check the files", "yes", "plan", "files"]], "the page itself has the button that sorts them");
  assert.deepEqual(said(files({ unsorted: 4, sortProblem: "Stopped" })), [["Files could not be sorted", "trouble", "plan", "sort"]]);
  // Files that came later wait on a page of their own, and only once the course has had its yes.
  assert.deepEqual(said(course({ stage: "done", queue: queue(8, 0), more: more("files") })), [["Please check the new files", "yes", "more", "files"]]);
  assert.deepEqual(said(course({ stage: "ready", more: more("files") })).filter(([, , page]) => page === "more"), []);
});

test("banners on the same page have separate destinations and only retryable failures get an action", () => {
  const c = course({
    materials: { ...NO_MATERIAL_NEEDS, copies: 2, failedFiles: 2, failedReads: 3, sortProblem: "Stopped" },
    timetable: { ...NO_TIMETABLE_NEEDS, exams: 1, dates: 1, failure: "Stopped" },
  });
  const needs = courseNeeds(c, tools({ stage: "failed" }), practice("failed"));
  assert.deepEqual(needs.map((n) => n.target), ["copy", "exam", "date", "tools", "timetable-failure", "sort", "intake", "read", "practice"]);
  assert.deepEqual(needs.flatMap((n) => n.retry?.action ?? []), ["tools", "timetable", "sort", "read", "practice"]);
  c.materials.retryableFiles = 1;
  assert.equal(courseNeeds(c, null, null).find((n) => n.target === "intake")?.retry?.count, 1);
});

test("what a course's timetable waits for is a banner each, and every one opens the course's Timetable", () => {
  const table = (over: Partial<SubjectCourse["timetable"]>): SubjectCourse => course({ stage: "done", queue: queue(8, 0), timetable: { ...NO_TIMETABLE_NEEDS, ...over } });
  const said = (c: SubjectCourse): [string, string, string][] => courseNeeds(c, null, null).map((n) => [n.text, n.kind, n.page]);
  assert.deepEqual(said(table({ confirm: true })), [["Please confirm the timetable", "yes", "timetable"]]);
  assert.deepEqual(said(table({ exams: 1, dates: 2 })), [
    ["Please confirm an exam", "yes", "timetable"],
    ["Please confirm 2 exams' new dates", "yes", "timetable"],
  ]);
  assert.deepEqual(said(table({ exams: 3, failure: "The model was not reachable." })), [
    ["Please confirm 3 exams", "yes", "timetable"],
    ["Timetable could not be read", "trouble", "timetable"],
  ]);
  assert.deepEqual(told(table({ confirm: true }), null, null), [["Please confirm the timetable", "yes"]]);
});

test("notes that could not be written get a line of their own, once the course is confirmed", () => {
  assert.equal(failedNotes(course({ queue: queue(3, 5) })), null);
  assert.equal(failedNotes(course({ queue: queue(3, 4, 1) })), "1 note could not be written");
  assert.equal(failedNotes(course({ queue: queue(3, 3, 2) })), "2 notes could not be written");
  assert.equal(failedNotes(course({ stage: "done", queue: queue(8, 0) })), null);
  assert.equal(failedNotes(course({ stage: "ready", queue: queue(0, 0, 1) })), null);
});

test("a failed shared note shows in both courses and is one notification, leading to the writer's settings", () => {
  const writer = course({ queue: [item("failed", 1)] });
  const holder = course({ queue: [{ ...item("existing", 1), sharedStatus: "failed" }] });
  assert.equal(failedNotes(writer), "1 note could not be written");
  assert.equal(failedNotes(holder), failedNotes(writer));
  assert.equal(waiting(holder, null, null)?.kind, "trouble");
  const text = "1 note could not be written";
  assert.deepEqual(courseNotifications({ course: writer, tools: null, practice: null, failedNotes: ["k1"], questions: null }), [
    { text, kind: "trouble", why: "", page: "writing", target: "notes", button: "See why", id: "k1", retry: { action: "notes", text, count: 1, key: "k1" } },
  ]);
  assert.deepEqual(told(holder, null, null), []);
});

test("each thing that waits is told by itself, the most urgent first; an offer and work in hand are not told", () => {
  const writing = course({ queue: queue(3, 5) });
  assert.deepEqual(told(writing, tools({ stage: "pick" }), null), [["Please confirm the checking tools", "yes"]]);
  assert.deepEqual(told(writing, tools({ requests: [{}, {}] as never }), null), [["Please confirm 2 libraries", "yes"]]);
  assert.deepEqual(told(writing, tools({ requests: [{}] as never }), null), [["Please confirm a library", "yes"]]);
  assert.deepEqual(told(writing, tools({ stage: "offer" }), practice("offer")), []);
  assert.deepEqual(told(course({ queue: queue(3, 5), more: more("failed") }), tools({ stage: "pick" }), practice("offer")), [["Please confirm the checking tools", "yes"], ["New pages could not be planned", "trouble"]]);
  assert.deepEqual(told(course({ queue: queue(3, 5), more: more("ready") }), tools({ stage: "pick" }), practice("ready")), [["Please confirm the new concepts", "yes"], ["Please confirm the checking tools", "yes"], ["Please confirm the Practice plan", "yes"]]);
  assert.deepEqual(told(course({ queue: queue(3, 4, 2) }), tools({ stage: "pick" }), null), [["Please confirm the checking tools", "yes"], ["2 notes could not be written", "trouble"]]);
  assert.deepEqual(told(course({ stage: "failed" }), null, null), [["Planning stopped", "trouble"]]);
  assert.deepEqual(told(writing, null, practice("planning")), []);
});

test("a course's line in the Library's list says everything that waits, in the colour of the most urgent, or the notes that could not be written", () => {
  const writing = course({ queue: queue(3, 5) });
  assert.equal(waiting(writing, null, null), null);
  assert.equal(waiting(writing, tools({ stage: "offer" }), practice("offer")), null);
  assert.deepEqual(waiting(writing, tools({ stage: "pick" }), null), { text: "Please confirm the checking tools", kind: "yes" });
  assert.deepEqual(waiting(course({ stage: "failed" }), null, null), { text: "Planning stopped", kind: "trouble" });
  assert.deepEqual(waiting(course({ queue: queue(3, 4, 1) }), null, null), { text: "1 note could not be written", kind: "trouble" });
  assert.deepEqual(waiting(course({ queue: queue(3, 5), more: more("failed") }), tools({ stage: "pick" }), practice("ready")), { text: "Please confirm the checking tools\nPlease confirm the Practice plan\nNew pages could not be planned", kind: "yes" });
  // An ask comes before the notes that failed.
  assert.deepEqual(waiting(course({ queue: queue(3, 4, 1) }), tools({ stage: "pick" }), null), { text: "Please confirm the checking tools", kind: "yes" });
});

test("a failed refine points to the plan's Refine tab or the confirmed course's own Refine page", () => {
  const refine = { stage: "failed", note: "Stopped" } as SubjectCourse["refine"];
  for (const stage of ["ready", "done"] as const) {
    const need = courseNeeds(course({ stage, refine }), null, null).find((n) => n.target === "refine");
    assert.equal(need?.page, stage === "ready" ? "plan" : "refine");
    assert.equal(need?.retry?.action, "refine");
  }
});

test("a plan's own ask stands alone: tools and Practice show only once the course is confirmed", () => {
  const sections = [{ concepts: [{ dropped: false }] }];
  const ready = course({ stage: "ready", sections, more: more("ready") } as unknown as Partial<SubjectCourse>);
  assert.deepEqual(
    courseNeeds(ready, tools({ stage: "pick" }), practice("offer")).map((n) => n.text),
    ["Please confirm the course plan"],
  );
});

test("a course's page lists each thing that waits, with one line of detail and the page that answers it", () => {
  const sections = [{ concepts: [{}, {}] }, { concepts: [{}] }];
  // A plan's own yes leads, with how much the plan holds.
  assert.deepEqual(courseNeeds(course({ stage: "ready", sections } as unknown as Partial<SubjectCourse>), null, null), [
    { text: "Please confirm the course plan", kind: "yes", why: "3 concepts in 2 sections", page: "plan", target: "proposal" },
  ]);
  assert.deepEqual(courseNeeds(course({ stage: "failed", note: "The planner gave no plan." } as unknown as Partial<SubjectCourse>), null, null), [
    { text: "Planning stopped", kind: "trouble", why: "The planner gave no plan.", page: "plan", target: "plan-failure", retry: { action: "plan", count: 1, text: "Planning stopped" } },
  ]);
  // After the yes: the tools' pick names its languages and its size, and the offers come last.
  const pick = { languages: [{ name: "Python", ticked: true }, { name: "Java", ticked: false }, { name: "Go", ticked: true }], totalBytes: null };
  const needs = courseNeeds(course({ queue: queue(3, 5), more: more("failed") }), tools({ stage: "pick", pick } as unknown as Partial<SubjectToolsView>), practice("offer"));
  assert.deepEqual(
    needs.map((n) => [n.text, n.kind, n.page, n.why]),
    [
      ["Please confirm the checking tools", "yes", "tools", "Python and Go"],
      ["New pages could not be planned", "trouble", "more", ""],
      ["Set up Practice", "offer", "practice", "The app plans how this course is practised"],
    ],
  );
  assert.deepEqual(
    courseNeeds(course({ queue: queue(3, 5) }), tools({ stage: "offer" }), practice("offer")).map((n) => n.text),
    ["Look for checking tools", "Set up Practice"],
  );
  assert.deepEqual(courseNeeds(course({ stage: "planning" }), null, null), []);
});

test("an ask is gone as soon as its answer is being worked on, and comes back as what went wrong", () => {
  const refine = (stage: string, note: string | null = null) => ({ stage, note }) as SubjectCourse["refine"];
  const said = (c: SubjectCourse, p: SubjectPracticeView | null = null): [string, string][] => courseNeeds(c, null, p).map((n) => [n.text, n.kind]);
  // The yes to a plan first compares it with the Library, which can take half an hour; a refine of the plan can take longer.
  for (const stage of ["confirming", "refining"]) {
    const plan = course({ stage: "ready", refine: refine(stage) });
    assert.deepEqual([said(plan), waiting(plan, null, null)], [[], null]);
    const added = course({ stage: "done", queue: queue(8, 0), more: { ...more("ready"), refine: refine(stage) } });
    assert.deepEqual([said(added), waiting(added, null, null)], [[], null]);
  }
  assert.deepEqual(said(course({ stage: "ready", refine: refine("confirmation_failed", "Stopped") })), [["Course could not be started", "trouble"]]);
  assert.deepEqual(said(course({ stage: "done", queue: queue(8, 0), more: { ...more("ready"), refine: refine("confirmation_failed") } })), [["New concepts could not be added", "trouble"]]);
  const done = course({ stage: "done", queue: queue(8, 0) });
  assert.deepEqual(said(done, { ...practice("ready"), refining: true }), []);
  assert.deepEqual(said(done, { ...practice("ready"), refining: false, note: "Stopped" }), [["Please confirm the Practice plan", "yes"], ["Practice plan could not be refined", "trouble"]]);
});

test("a course says each kind of work that runs on it, and work that only waits does not turn", async () => {
  const { courseWork } = await r.load<{ courseWork: (c: SubjectCourse, t: SubjectToolsView | null, p: SubjectPracticeView | null, paused: boolean) => { text: string; turns: boolean }[] }>("src/renderer/courses/course-work.ts");
  const refine = (stage: string, note: string | null = null) => ({ stage, note }) as SubjectCourse["refine"];
  const said = (c: Partial<SubjectCourse>, t: SubjectToolsView | null = null, p: SubjectPracticeView | null = null, paused = false): string[] =>
    courseWork(course(c), t, p, paused).map((line) => `${line.turns ? "turns" : "waits"}: ${line.text}`);
  assert.deepEqual(said({ stage: "done" }), []);
  assert.deepEqual(said({ stage: "ready" }), []);
  assert.match(said({ stage: "planning" })[0]!, /^turns: The app is planning this course\./);
  assert.match(said({ stage: "planning" }, null, null, true)[0]!, /^waits/, "nothing turns while the app's work is paused");
  assert.match(said({ stage: "ready", refine: refine("confirming") })[0]!, /^turns: The app is starting this course\./);
  assert.deepEqual(said({ stage: "ready", refine: refine("confirming", "Your usage is up.") }), ["waits: Your usage is up."]);
  assert.deepEqual(said({ stage: "ready", refine: refine("refining") }), ["turns: The app is refining the course plan."]);
  assert.match(said({ stage: "done", more: { ...more("ready"), refine: refine("confirming") } })[0]!, /^turns: The app is adding the new concepts\./);
  assert.deepEqual(said({ stage: "done", more: more("planning") }), ["turns: The app is planning new concepts for this course."]);
  assert.deepEqual(said({ stage: "ready", more: more("planning") }), [], "pages added before the yes only wait, and the ask says so");
  assert.deepEqual(said({ stage: "done", depths: { stage: "running" } as DepthReviewView }), ["turns: The app is going over how deep each concept goes."]);
  assert.deepEqual(said({ stage: "done" }, tools({ stage: "finding" })), ["turns: The app is looking for checking tools."]);
  assert.deepEqual(said({ stage: "done" }, tools({ requests: [{ adding: true }] as never })), ["turns: The app is downloading checking tools."]);
  for (const stage of ["waiting", "planning"] as const) assert.deepEqual(said({ stage: "done" }, null, practice(stage)), ["turns: The app is planning Practice for this course."]);
  assert.deepEqual(said({ stage: "done" }, null, { ...practice("ready"), refining: true }), ["turns: The app is refining the Practice plan."]);
  assert.deepEqual(said({ stage: "done" }, null, { ...practice("approved"), sections: [{ status: "planning" }] as never }), ["turns: The app is planning Practice ladders."]);
});

test("a notice says what started and for which course, and one kind of work for one course is said once", async () => {
  const { say, CornerNotices } = await r.load<{ say: (n: object) => void; CornerNotices: ComponentType }>("src/renderer/notices.tsx");
  const { sayStarted } = await r.load<{ sayStarted: (name: string, what: string) => void }>("src/renderer/started.ts");
  sayStarted("Coding", "plan");
  sayStarted("Coding", "plan");
  sayStarted("Maps", "practice");
  say({ key: "drop", text: "The files could not be added.", problem: true });
  const html = r.html(createElement(CornerNotices));
  assert.equal(html.match(/Coding: <\/b>Course planning has started/g)?.length, 1);
  assert.match(html, /Maps: <\/b>Practice planning has started/);
  assert.match(html, /is-problem" role="alert"><p>The files could not be added\./);
});

test("new depths wait for the user's yes, a failed look at them can be tried again, and one that changes nothing asks for nothing", () => {
  const said = (depths: Partial<DepthReviewView>): [string, string, string, string | undefined][] =>
    courseNeeds(course({ depths: { note: null, reading: null, sections: [], ...depths } as DepthReviewView }), null, null).map((n) => [n.text, n.kind, n.page, n.retry?.action]);
  assert.deepEqual(said({ stage: "ready", sections: [{ title: "Basics", changes: [{}, {}] as DepthChange[] }] }), [["Please confirm the new depths", "yes", "depths", undefined]]);
  assert.deepEqual(said({ stage: "failed", note: "Stopped" }), [["New depths could not be worked out", "trouble", "depths", "depths"]]);
  assert.deepEqual(said({ stage: "nothing" }), [["No depth changes", "offer", "depths", undefined]]);
  assert.deepEqual(said({ stage: "running" }), []);
});

test("the list of new depths shows each concept's depth now, its new one and why, and the button counts what is ticked", async () => {
  const { DepthList } = await r.load<{ DepthList: ComponentType<{ subject: string; depths: Pick<DepthReviewView, "reading" | "sections"> }> }>("src/renderer/courses/DepthsPage.tsx");
  const change = (over: Partial<DepthChange>): DepthChange => ({ key: "k", noteId: "cd-01", title: "Hash map", from: "Understand", to: "Apply", reason: "You want to use it.", idea: "A key becomes a place.", deeperLesson: false, practised: false, ...over });
  const html = r.html(
    createElement(DepthList, {
      subject: "zz",
      depths: { reading: "You want to solve problems with hash maps.", sections: [{ title: "Basics", changes: [change({ deeperLesson: true }), change({ key: "b", title: "Binary search", from: "Apply", to: "Recognize", practised: true })] }] },
    }),
  );
  assert.match(html, /Yes, change depths \(2\)/);
  assert.match(html, /Deeper \(1\).*Less deep \(1\)/);
  assert.match(html, /Deeper lessons \(1\)/);
  assert.match(html, /Hash map.*Understand.*Apply.*You want to use it\./);
  assert.equal(html.match(/In Practice/g)?.length, 1, "only the practised one that leaves Practice says so");
  assert.equal(html.match(/type="checkbox"/g)?.length, 4, "one a concept, one for the section, one for all");
});

test("after the yes the window with the user's words has the depths gone over again; before it, the plan", async () => {
  const { CoursePurposeView } = await r.load<{ CoursePurposeView: ComponentType<Record<string, unknown>> }>("src/renderer/courses/CoursePurpose.tsx");
  const drawn = (again: "plan" | "depths" | null): string => r.html(createElement(CoursePurposeView, { course: { code: "cd", name: "Coding", purpose: "Solve problems" }, again, words: "Solve problems" }));
  assert.match(drawn("depths"), /Go over the depths again/);
  assert.match(drawn("plan"), /Go over the plan again/);
  assert.doesNotMatch(drawn(null), /go over/i);
  for (const again of ["depths", "plan", null] as const) assert.doesNotMatch(drawn(again), /Save/, "the words are kept as the window closes (the user, 2026-12-24)");
});
