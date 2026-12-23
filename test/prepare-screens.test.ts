// What the user sees of what they prepare for outside Practice: the exams and interviews of a course being made, Home's banner after a schedule's
// day, the skip line on a note; and the course priorities and the daily minutes in Review's settings. Rendered with no model.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { goalFromWords } from "../src/shared/goals.ts";
import type { CoursePriority } from "../src/shared/review-settings.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let oneNumber: (days: readonly number[] | null) => number | null;
let PassedScheduleBanner: ComponentType<Record<string, unknown>>;
let SubjectsEditor: ComponentType<Record<string, unknown>>;
let SkipLineView: ComponentType<Record<string, unknown>>;
let priorities: typeof import("../src/renderer/review/CoursePriorities.tsx");
let skipWords: (skip: { subjectName: string; target: number; normalTarget: number; liftedByGoal: boolean }, show: boolean) => string;
let reorder: { moveBy: <T>(items: readonly T[], item: T, by: -1 | 1) => T[]; moveNear: <T>(items: readonly T[], item: T, target: T, after: boolean) => T[] };

before(async () => {
  r = await startRenderer();
  oneNumber = (await r.load<{ oneNumber: typeof oneNumber }>("src/renderer/review/DailyReviewTime.tsx")).oneNumber;
  PassedScheduleBanner = (await r.load<{ PassedScheduleBanner: typeof PassedScheduleBanner }>("src/renderer/home/PassedSchedules.tsx")).PassedScheduleBanner;
  SubjectsEditor = (await r.load<{ SubjectsEditor: typeof SubjectsEditor }>("src/renderer/subjects/SubjectsEditor.tsx")).SubjectsEditor;
  priorities = await r.load<typeof priorities>("src/renderer/review/CoursePriorities.tsx");
  const skip = await r.load<{ SkipLineView: typeof SkipLineView; skipWords: typeof skipWords }>("src/renderer/review/SkipLine.tsx");
  SkipLineView = skip.SkipLineView;
  skipWords = skip.skipWords;
  reorder = await r.load<typeof reorder>("src/renderer/settings/reorder.ts");
});
after(async () => {
  await r.close();
});

const TODAY = "2026-12-15";
const none = (): void => undefined;

// ---- Review's settings ----------------------------------------------------------------------------------

test("Review rejects times outside a day before Apply and shows the accepted range", async () => {
  const { reviewMinutesProblem } = await r.load<{ reviewMinutesProblem: (text: string) => string | null }>("src/renderer/review/DailyReviewTime.tsx");
  for (const text of ["0", "0042", "1440"]) assert.equal(reviewMinutesProblem(text), null);
  for (const text of ["", "-2", "1.5", "1441", "10000"]) assert.match(reviewMinutesProblem(text) ?? "", /0 to 1,440/);
});

test("the daily review time is one number: the days' shared one, or, for days saved differently before, the one on the most days, the largest on a tie", () => {
  assert.equal(oneNumber([15, 15, 15, 15, 15, 15, 15]), 15);
  assert.equal(oneNumber([30, 30, 30, 0, 0, 45, 45]), 30);
  assert.equal(oneNumber([0, 0, 60, 60, 20, 20, 20]), 20);
  assert.equal(oneNumber([0, 0, 60, 60, 20, 20, 30]), 60, "a tie takes the largest of the tied numbers");
  assert.equal(oneNumber([10, 20, 30, 40, 50, 60, 70]), 70, "all different: every number is tied");
  assert.equal(oneNumber(null), null, "no minutes set yet");
});

const COURSES: CoursePriority[] = [
  { code: "sd", name: "System design", priority: "high" },
  { code: "cd", name: "Coding", priority: "medium" },
  { code: "la", name: "Linear algebra", priority: "medium" },
  { code: "ph", name: "Physics", priority: "very_low" },
];

test("courses sit in groups from Max to Off, each with its priority menu; only a group with a course shows, and one alone has nothing to drag", () => {
  const draw = (showTargets: boolean): string => r.html(createElement(priorities.CoursePriorities, { courses: COURSES, showTargets, onChange: none }));
  const html = draw(false);
  assert.deepEqual([...html.matchAll(/<h4 class="tray-group-title with-tip">([^<]*)</g)].map((m) => m[1]), ["High", "Medium", "Very Low"]);
  assert.match(html, /Asked only when everything else fits in the day\./);
  const menu = /<select aria-label="Priority of System design"[\s\S]*?<\/select>/.exec(html)?.[0] ?? "";
  assert.deepEqual([...menu.matchAll(/<option value="(\w+)"/g)].map((m) => m[1]), ["max", "high", "medium", "low", "very_low", "off"]);
  assert.match(menu, /<option value="high" selected="">High<\/option>/);
  assert.match(html, /aria-label="Move System design\.[^"]*"[^>]*disabled=""/);
  assert.doesNotMatch(html, /aria-label="Move Coding\.[^"]*"[^>]*disabled=""/);
  assert.ok(!/%/.test(html), "no number until 'Show retention targets' is on");
  assert.match(draw(true), /High \(90%\)/);
});

test("a course given another priority joins the end of that group, and a group takes a new order with the others left as they are", () => {
  const { withPriority, withOrder } = priorities;
  assert.deepEqual(withPriority(COURSES, "ph", "medium").map((c) => `${c.code}:${c.priority}`), ["sd:high", "cd:medium", "la:medium", "ph:medium"]);
  assert.deepEqual(withPriority(COURSES, "cd", "high").map((c) => c.code), ["sd", "cd", "la", "ph"]);
  assert.deepEqual(withPriority(COURSES, "sd", "off").map((c) => c.code), ["cd", "la", "ph", "sd"]);
  assert.deepEqual(withOrder(COURSES, ["la", "cd"]).map((c) => c.code), ["sd", "la", "cd", "ph"]);
});

// ---- Home's banner after a schedule's day (RD-55) --------------------------------------------------------

const banner = (): string =>
  r.html(createElement(PassedScheduleBanner, { schedule: { goalId: 7, name: "Interviews", dueDate: "2027-01-14" }, today: "2027-01-15", actions: { setDay: none, end: none }, onAnswered: none }));

test("the banner says when the day was, in one line, and offers a new date and an X that ends the schedule", () => {
  const html = banner();
  // The date is written in the user's own language and order ("14 January 2027" or "January 14, 2027").
  assert.match(html, /<b class="banner-name">Interviews<\/b> was on (14 January 2027|January 14, 2027)\./);
  assert.deepEqual([...html.matchAll(/<button type="button" class="quiet"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]), ["Set new date"]);
  assert.match(html, /class="banner-close" aria-label="End this schedule"/);
  assert.doesNotMatch(html, /<h2/);
});

test("Set new date shows a date box that keeps what was typed, and nothing to save until a day is picked", async () => {
  const kept = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  try {
    kept.setLasting<string | null>("expired/7/2027-01-14", "", null);
    const html = banner();
    assert.match(html, /<input id="new-date-7" type="date" min="2027-01-15" autofocus=""/i);
    assert.match(html, /<button type="submit"[^>]*disabled=""[^>]*>Save the date/);
    kept.setLasting<string | null>("expired/7/2027-01-14", "2027-02-01", null);
    assert.doesNotMatch(banner(), /<button type="submit"[^>]*disabled=""/);
  } finally {
    kept.forgetLasting("expired/7/2027-01-14");
  }
});

// ---- The exams and interviews of a course being made ------------------------------------------------------

/** What the form holds, with nothing written (useCoursePrepares). */
const prepares = (change: Record<string, unknown> = {}): Record<string, unknown> => ({ written: [], words: {}, today: TODAY, type: none, add: none, change: none, remove: none, courseGone: none, ...change });
const written = (change: Record<string, unknown> = {}): Record<string, unknown> => ({ key: 1, course: "st", name: "Final exam", description: "It covers every chapter.", kind: "exam", dueDate: "2027-05-06", level: "good", ...change });
const editor = (change: Record<string, unknown> = {}): string =>
  r.html(createElement(SubjectsEditor, { subjects: [{ code: "st", name: "Statistics", mode: "taught" }], onChange: none, saved: {}, items: [], prepares: prepares(change) }));

test("a course being made asks what the user wants from it, then for exams and interviews, with nothing to add until something is typed", () => {
  const html = editor();
  assert.match(html, /What do you want from this course\?[\s\S]*Any exams or interviews to prepare for\? Describe them below\.[\s\S]*Add schedule<\/button>/);
  assert.match(html, /disabled=""[^>]*>(?:<svg[\s\S]*?<\/svg>)?Add schedule/);
  assert.doesNotMatch(html, /What are you preparing for\?/);
  assert.doesNotMatch(editor({ words: { st: "A midterm" } }), /disabled=""[^>]*>(?:<svg[\s\S]*?<\/svg>)?Add schedule/);
});

test("what was written for a course stands open under its box: the name, the date, what it covers, the kind and the level", () => {
  const html = editor({ written: [written()] });
  assert.match(html, /value="Final exam"/);
  assert.match(html, /type="date"[^>]*value="2027-05-06"/);
  assert.match(html, /It covers every chapter\./);
  assert.match(html, /What are you preparing for\?[\s\S]*checked="" value="exam"/);
  assert.match(html, /How well prepared do you want to be\?[\s\S]*checked="" value="good"/);
  assert.doesNotMatch(editor({ written: [written({ course: "la" })] }), /Final exam/, "one written for another course is not shown here");
});

test("the words the user writes about an exam or interview give its kind and its day when they name them, and a short name", () => {
  const of = (words: string): (string | null)[] => {
    const g = goalFromWords(words, "2026-12-22");
    return [g.name, g.kind, g.dueDate, g.description];
  };
  const long = "I have a final exam on May 6 that covers every chapter and is worth 40% of the grade";
  assert.deepEqual(of(long), ["Final exam", "exam", "2027-05-06", long], "all the words stay in the description");
  assert.deepEqual(of("quiz 24 Dec."), ["Quiz 24 Dec", "exam", "2026-12-24", ""], "short words are the name");
  assert.deepEqual(of("Coding interviews at big companies in spring, mostly on arrays").slice(0, 3), ["Coding interviews", "interview", null]);
  assert.deepEqual(of("I want to test myself every week").slice(1, 3), ["other", null], "to test is not a test");
  assert.equal(goalFromWords("exam on Feb 30", "2026-12-22").dueDate, null, "no such day");
});

test("each course is sent only what was written for it, and words left in a box hold the yes", async () => {
  const { preparesFor, preparesGate } = await r.load<typeof import("../src/renderer/subjects/course-prepares.ts")>("src/renderer/subjects/course-prepares.ts");
  const list = [written(), written({ key: 2, course: "la", name: "Midterm" })] as never[];
  assert.deepEqual(preparesFor(list, "la"), [{ name: "Midterm", description: "It covers every chapter.", dueDate: "2027-05-06", level: "good", kind: "exam" }]);
  assert.equal(preparesGate([{ code: "st" }], { written: list, words: {} }), null);
  assert.equal(preparesGate([{ code: "st" }], { written: [written({ name: " " })] as never[], words: {} }), "A new schedule needs a name.");
  assert.match(preparesGate([{ code: "st" }], { written: [], words: { st: "a midterm" } }) ?? "", /has not been added yet/);
  assert.equal(preparesGate([{ code: "st" }], { written: [], words: { gone: "an old one" } }), null, "a removed course's words hold nothing back");
});

// ---- The skip line on a note (RD-57) -------------------------------------------------------------------

test("the skip line names no target unless 'Show retention targets' is on, and says whether the schedule's or the course's is what it returns to", () => {
  const skip = { subjectName: "System Design", target: 0.79, normalTarget: 0.85, liftedByGoal: false };
  assert.equal(skipWords(skip, false), "You skipped this before, so it comes up less often than the rest of System Design.");
  assert.equal(skipWords(skip, true), "You skipped this before, so it comes up less often than the rest of System Design. Its target is 79%; the course's is 85%.");
  assert.match(skipWords({ ...skip, target: 0.84, normalTarget: 0.9, liftedByGoal: true }, true), /Its target is 84%; the schedule's is 90%\./);
  const html = r.html(createElement(SkipLineView, { skip, showTargets: false, onBack: none }));
  assert.match(html, /Back to normal schedule<\/button>/);
});

// ---- Reordering ------------------------------------------------------------------------------------------

test("a row moves one place with the arrow keys, or next to the row it is dropped on", () => {
  const { moveBy, moveNear } = reorder;
  assert.deepEqual(moveBy([1, 2, 3], 2, -1), [2, 1, 3]);
  assert.deepEqual(moveBy([1, 2, 3], 2, 1), [1, 3, 2]);
  assert.deepEqual(moveBy([1, 2, 3], 1, -1), [1, 2, 3], "the top row cannot go higher");
  assert.deepEqual(moveBy([1, 2, 3], 3, 1), [1, 2, 3]);
  assert.deepEqual(moveNear([1, 2, 3, 4], 1, 3, false), [2, 1, 3, 4], "dropped above 3");
  assert.deepEqual(moveNear([1, 2, 3, 4], 1, 3, true), [2, 3, 1, 4], "dropped below 3");
  assert.deepEqual(moveNear([1, 2, 3, 4], 4, 1, false), [4, 1, 2, 3]);
  assert.deepEqual(moveNear([1, 2, 3], 2, 2, true), [1, 2, 3]);
});
