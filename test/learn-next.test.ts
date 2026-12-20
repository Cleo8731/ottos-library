// Which lesson comes next: the page after a finished lesson stays in that lesson's course, and lessons written ahead are taken
// course by course. The cases are the ones in docs/reviews/next-lesson-consult/ (its section 8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { aheadPicks, nextAfterFinish, nextOfEachCourse } from "../src/shared/learn-next.ts";
import type { LearnEntry, LearnList } from "../src/shared/learn.ts";

const MATHS = "Maths";
const CODING = "Coding";

function entry(id: string, subject: string, more: Partial<LearnEntry> = {}): LearnEntry {
  return { id, title: `Concept ${id}`, subject, section: null, chapter: null, status: "none", buildsOn: [], waitsFor: null, waitsForId: null, startedBy: null, waitsForClass: null, deeper: null, ...more };
}

function list(entries: LearnEntry[], studiedBefore: LearnEntry[] = []): LearnList {
  return { entries, studiedBefore, startedCount: 0 };
}

test("after a lesson the page offers the same course's next lesson, even when another course's comes first in the whole order", () => {
  // The reported case: three lessons of one course done, another course untouched and first in teaching order.
  const before = entry("ma-03", MATHS);
  const after = list([entry("co-01", CODING), entry("co-02", CODING), entry("ma-04", MATHS, { status: "written" }), entry("ma-05", MATHS)]);
  assert.equal(nextAfterFinish(before, after)?.id, "ma-04");
  // Several more maths lessons later, the coding course still untouched: still maths.
  assert.equal(nextAfterFinish(entry("ma-04", MATHS), list([entry("co-01", CODING), entry("ma-05", MATHS)]))?.id, "ma-05");
});

test("an unfinished lesson of another course does not pull the user over; one of the same course is offered to resume", () => {
  const before = entry("ma-03", MATHS);
  const otherUnfinished = list([entry("co-02", CODING, { status: "in_progress" }), entry("co-03", CODING, { waitsFor: "Concept co-02", waitsForId: "co-02" }), entry("ma-04", MATHS)]);
  assert.equal(nextAfterFinish(before, otherUnfinished)?.id, "ma-04");
  // A maths lesson under way holds back the course's others: the page offers it, the one they wait for.
  const sameUnfinished = list([entry("ma-02", MATHS, { status: "in_progress" }), entry("ma-04", MATHS, { waitsFor: "Concept ma-02", waitsForId: "ma-02" })]);
  const next = nextAfterFinish(before, sameUnfinished);
  assert.equal(next?.id, "ma-02");
  assert.equal(sameUnfinished.entries[1]?.waitsForId, next?.id, "the lesson offered is the one the others wait for");
});

test("a refresher under way holds back no ordinary lesson, and is not offered in its place", () => {
  const before = entry("ma-03", MATHS);
  const after = list([entry("ma-01", MATHS, { status: "in_progress", startedBy: "studied" }), entry("ma-04", MATHS)]);
  assert.equal(nextAfterFinish(before, after)?.id, "ma-04");
});

test("after a Studied before refresher the page offers the same course's next refresher, and Done alone after the last", () => {
  const before = entry("ma-01", MATHS, { startedBy: "studied" });
  const after = list([entry("ma-04", MATHS)], [entry("co-01", CODING, { startedBy: "studied" }), entry("ma-02", MATHS, { startedBy: "studied" })]);
  assert.equal(nextAfterFinish(before, after)?.id, "ma-02");
  assert.equal(nextAfterFinish(before, list([entry("ma-04", MATHS)], [entry("co-01", CODING, { startedBy: "studied" })])), null);
});

test("after an optional lesson of a course learned in class, Done alone, unless a lesson of the course waits to be resumed", () => {
  const before = entry("cl-02", MATHS, { startedBy: "class" });
  assert.equal(nextAfterFinish(before, list([entry("cl-03", MATHS, { startedBy: "class" }), entry("cl-09", MATHS)])), null);
  const waiting = list([entry("cl-01", MATHS, { status: "in_progress", startedBy: "class" }), entry("cl-03", MATHS)]);
  assert.equal(nextAfterFinish(before, waiting)?.id, "cl-01");
  // A lesson of a topic the class has not reached is optional too.
  assert.equal(nextAfterFinish(entry("cl-04", MATHS, { waitsForClass: "Topic 4" }), list([entry("cl-09", MATHS)])), null);
});

test("a lesson that goes deeper continues in the course that asked for it, and a Deeper lesson may be offered next", () => {
  // A coding note the maths course needs deeper: its entry names the maths course.
  const before = entry("co-05", MATHS, { deeper: { from: "Understand", fromCourse: CODING, to: "Apply" } });
  const deeperNext = entry("co-06", MATHS, { deeper: { from: "Understand", fromCourse: CODING, to: "Apply" } });
  const after = list([entry("co-07", CODING), deeperNext, entry("ma-04", MATHS)]);
  assert.equal(nextAfterFinish(before, after), deeperNext);
});

test("when the course has no lesson ready the page offers Done alone, never another course's lesson", () => {
  assert.equal(nextAfterFinish(entry("ma-09", MATHS), list([entry("co-01", CODING), entry("co-02", CODING, { status: "written" })])), null);
  assert.equal(nextAfterFinish(entry("ma-09", MATHS), list([entry("ma-10", MATHS, { waitsFor: "Concept co-01", waitsForId: "co-01", startedBy: null })])), null);
  // A lesson whose entry was not in the list before it was finished has no offer; the finish itself still counts.
  assert.equal(nextAfterFinish(undefined, list([entry("ma-04", MATHS)])), null);
});

test("Next lessons shows each course's first lesson that is new, not held back and not optional", () => {
  const entries = [entry("co-01", CODING, { status: "in_progress" }), entry("co-02", CODING, { waitsFor: "Concept co-01", waitsForId: "co-01" }), entry("ma-01", MATHS, { startedBy: "class" }), entry("ma-02", MATHS), entry("ma-03", MATHS)];
  assert.deepEqual(nextOfEachCourse(entries).map((e) => e.id), ["ma-02"]);
  assert.deepEqual(nextOfEachCourse([...entries, entry("co-09", CODING)]).map((e) => e.id), ["ma-02", "co-09"]);
});

test("a prerequisite can be far down a different course, behind unrelated work and another prerequisite", () => {
  const goal = entry("ma-01", MATHS, { courseCode: "ma", prerequisites: ["co-45"] });
  const entries = [entry("co-01", CODING), entry("co-30", CODING), entry("co-45", CODING, { prerequisites: ["co-30"] }), goal];
  const next = nextOfEachCourse(entries);
  assert.deepEqual(next.map((e) => [e.subject, e.id]), [[CODING, "co-01"], [MATHS, "co-30"]]);
  assert.deepEqual(next[1]?.neededFor, { id: "ma-01", title: goal.title });
  assert.equal(nextAfterFinish(entry("ma-00", MATHS, { courseCode: "ma" }), list(entries))?.id, "co-30");
  assert.equal(nextOfEachCourse([goal]).length, 0, "the dependent lesson stays out of Next while its prerequisite lacks checked claims");
});

test("lessons written ahead are taken one course at a time, the course just studied first, and a written one keeps its place", () => {
  const maths = [entry("ma-04", MATHS), entry("ma-05", MATHS), entry("ma-06", MATHS)];
  const coding = [entry("co-01", CODING), entry("co-02", CODING)];
  const order = [CODING, MATHS];
  // Two places, two courses: one from each, in the courses' order.
  assert.deepEqual(aheadPicks([...coding, ...maths], 2, order).map((e) => e.id), ["co-01", "ma-04"]);
  const shared = entry("co-01", MATHS);
  assert.deepEqual(aheadPicks([...coding, shared, ...maths], 2, order).map((e) => e.id), ["co-01", "ma-04"], "one shared lesson takes one place");
  // Three places after a maths lesson: maths first in each round.
  assert.deepEqual(aheadPicks([...coding, ...maths], 3, order, MATHS).map((e) => e.id), ["ma-04", "co-01", "ma-05"]);
  // One course alone takes every place.
  assert.deepEqual(aheadPicks(maths, 2, order).map((e) => e.id), ["ma-04", "ma-05"]);
  // A course that runs out gives its turns to the others.
  assert.deepEqual(aheadPicks([...coding, ...maths], 5, order).map((e) => e.id), ["co-01", "ma-04", "co-02", "ma-05", "ma-06"]);
  // Zero places: none.
  assert.deepEqual(aheadPicks([...coding, ...maths], 0, order), []);
  // A lesson already written is a pick like any other, so only the other place is written.
  const written = [entry("co-01", CODING, { status: "written" }), ...maths];
  assert.deepEqual(aheadPicks(written, 2, order).map((e) => `${e.id}:${e.status}`), ["co-01:written", "ma-04:none"]);
});
