// The pace a goal's date asks of a course's plan, shown beside the yes button (shared/courses.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lessonPace } from "../src/shared/courses.ts";

test("the pace is lessons a day, rounded up, when the date asks for one a day or more", () => {
  assert.deepEqual(lessonPace(140, 30), { count: 5, per: "day" });
  assert.deepEqual(lessonPace(30, 30), { count: 1, per: "day" });
  assert.deepEqual(lessonPace(31, 30), { count: 2, per: "day" });
});

test("under one lesson a day, the pace is lessons a week, and never more than there are lessons", () => {
  assert.deepEqual(lessonPace(10, 30), { count: 3, per: "week" });
  assert.deepEqual(lessonPace(1, 100), { count: 1, per: "week" });
  assert.deepEqual(lessonPace(2, 3), { count: 2, per: "week" });
});

test("a goal one day away asks for every lesson that day", () => {
  assert.deepEqual(lessonPace(12, 1), { count: 12, per: "day" });
});
