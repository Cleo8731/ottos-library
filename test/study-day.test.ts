import { test } from "node:test";
import assert from "node:assert/strict";
import { studyDayOf } from "../src/core/study-day.ts";

const NY = "America/New_York";

test("a time before 4 a.m. belongs to the previous day", () => {
  assert.equal(studyDayOf(new Date("2026-11-24T03:59:00-05:00"), NY), "2026-11-23");
  assert.equal(studyDayOf(new Date("2026-11-24T00:30:00-05:00"), NY), "2026-11-23");
});

test("4 a.m. sharp starts the new day and the day runs until the next 4 a.m.", () => {
  assert.equal(studyDayOf(new Date("2026-11-24T04:00:00-05:00"), NY), "2026-11-24");
  assert.equal(studyDayOf(new Date("2026-11-24T23:59:00-05:00"), NY), "2026-11-24");
});

test("a session from 11 p.m. to 1 a.m. is one study day", () => {
  assert.equal(studyDayOf(new Date("2026-11-24T23:00:00-05:00"), NY), "2026-11-24");
  assert.equal(studyDayOf(new Date("2026-11-25T01:00:00-05:00"), NY), "2026-11-24");
});

test("the previous day is right across month, year and leap-day ends", () => {
  assert.equal(studyDayOf(new Date("2026-12-01T02:00:00-05:00"), NY), "2026-11-30");
  assert.equal(studyDayOf(new Date("2026-01-01T03:00:00-05:00"), NY), "2025-12-31");
  assert.equal(studyDayOf(new Date("2028-03-01T01:00:00-05:00"), NY), "2028-02-29");
});

test("the boundary follows the clock on the wall when the clocks change", () => {
  // Spring forward, 2026-03-08: 2:00 a.m. jumps to 3:00 a.m. Then 3:30 a.m. is still before 4.
  assert.equal(studyDayOf(new Date("2026-03-08T07:30:00Z"), NY), "2026-03-07");
  assert.equal(studyDayOf(new Date("2026-03-08T08:00:00Z"), NY), "2026-03-08");
  // Fall back, 2026-11-01: 1:30 a.m. happens twice, and both belong to the day before; 4 a.m. starts the day.
  assert.equal(studyDayOf(new Date("2026-11-01T05:30:00Z"), NY), "2026-10-31");
  assert.equal(studyDayOf(new Date("2026-11-01T06:30:00Z"), NY), "2026-10-31");
  assert.equal(studyDayOf(new Date("2026-11-01T09:00:00Z"), NY), "2026-11-01");
});

test("the same instant is a different study day in a different time zone", () => {
  const instant = new Date("2026-11-24T06:00:00Z");
  assert.equal(studyDayOf(instant, "Asia/Tokyo"), "2026-11-24"); // 3 p.m.
  assert.equal(studyDayOf(instant, "America/Los_Angeles"), "2026-11-23"); // 10 p.m. the evening before
});

test("without a time zone it uses the computer's own and gives a date string", () => {
  assert.match(studyDayOf(new Date()), /^\d{4}-\d{2}-\d{2}$/);
});
