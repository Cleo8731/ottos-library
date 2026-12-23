// The order a course's Timetable page lists its lines in (src/renderer/timetable/timeline.ts): the topics and the exams as one
// course of weeks, what is behind the user apart from what is ahead, and when a line is in short words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isExam, shortWhen, timelineOf, undatedWords, type Line } from "../src/renderer/timetable/timeline.ts";
import type { TimetableExam, TimetableTopic, TimetableView } from "../src/shared/timetable.ts";

let ids = 0;
const topic = (title: string, over: Partial<TimetableTopic> = {}): TimetableTopic => ({
  id: ++ids, title, date: null, dateEnd: null, fromWeek: false, week: null, when: "", passage: "", file: null, covered: true, started: false, notes: 1, ...over,
});
const exam = (title: string, over: Partial<TimetableExam> = {}): TimetableExam => ({
  id: ++ids, title, date: null, dateEnd: null, fromWeek: false, week: null, when: "", passage: "", file: null, covers: "", wouldCover: "The whole course", state: "ask", schedule: null, fileDate: null, likely: null, ...over,
});
const view = (over: Partial<TimetableView>): TimetableView => ({
  subject: "xy", name: "Maps", stage: "made", reading: false, failure: null, files: [], own: true, askOwn: false, weekOne: null, askWeekOne: false,
  today: "2026-03-10", inClass: false, paced: false, shift: 0, topics: [], exams: [], schedules: [], ...over,
});
const names = (lines: readonly Line[]): string[] => lines.map((l) => l.row.title);
const weeks = (lines: readonly Line[]): string[] => lines.map((l) => `${l.week ?? "-"}${l.begins ? "|" : ""}`);

test("each exam stands in its place in time, and one with neither a day nor a week ends the list", () => {
  const { past, ahead } = timelineOf(
    view({
      topics: [
        topic("Coasts", { date: "2026-03-09", dateEnd: "2026-03-13", week: 1, when: "Week 1" }),
        topic("Rivers", { date: "2026-03-16", dateEnd: "2026-03-20", week: 2, when: "Week 2" }),
        topic("Guest talk", { week: 2, when: "Week 2" }),
        topic("Glaciers", { date: "2026-03-23", week: 3, when: "Week 3" }),
      ],
      // In the order the main process gives them: by day, and one with no day after the one before it.
      exams: [
        exam("Inside week 1", { date: "2026-03-12" }),
        exam("Same day as a topic that goes on", { date: "2026-03-16" }),
        exam("Same day as a topic of one day", { date: "2026-03-23" }),
        exam("Some day of week 2", { week: 2, when: "Week 2" }),
        exam("No day", { when: "To be announced" }),
        exam("The last dated one", { date: "2026-04-30" }),
      ],
    }),
    false,
  );
  assert.deepEqual(names(past), []);
  assert.deepEqual(names(ahead), [
    "Coasts", "Inside week 1", "Same day as a topic that goes on", "Rivers", "Guest talk", "Some day of week 2", "Glaciers",
    "Same day as a topic of one day", "The last dated one", "No day",
  ]);
  // A week's number is said once, at its first line. An exam without a number goes with the week its day falls in.
  assert.deepEqual(weeks(ahead), ["1|", "-", "-|", "2|", "-", "-", "3|", "-", "-|", "-|"]);
  assert.deepEqual(names(timelineOf(view({ topics: [topic("Coasts")], exams: [exam("Quiz")] }), true).ahead), ["Quiz"]);
});

test("what is over is apart, by its last day, and nothing is over while the days wait for the user's word", () => {
  const over = {
    topics: [
      topic("Over", { date: "2026-03-02", dateEnd: "2026-03-06" }),
      topic("No day, before one that is over"),
      topic("Over by its week", { date: "2026-03-03", week: 2, fromWeek: true }),
      topic("This week", { date: "2026-03-04", week: 3, fromWeek: true }),
      topic("No day, after"),
    ],
    exams: [exam("Sat", { date: "2026-03-05", state: "passed" as const }), exam("Today", { date: "2026-03-10" })],
  };
  const lines = timelineOf(view(over), false);
  assert.deepEqual(names(lines.past), ["Over", "No day, before one that is over", "Over by its week", "Sat"]);
  assert.deepEqual(names(lines.ahead), ["This week", "No day, after", "Today"]);
  assert.deepEqual(timelineOf(view({ ...over, askOwn: true, own: null }), false).past, []);
  assert.deepEqual(timelineOf(view({ ...over, askWeekOne: true }), false).past, []);
});

test("a class's topics are parted by what it has covered, and a topic started early stays with those it has not", () => {
  const lines = timelineOf(
    view({
      paced: true,
      topics: [
        topic("Coasts", { date: "2026-02-23", covered: true }),
        // The class is behind: its day has passed, and the class has not covered it.
        topic("Rivers", { date: "2026-03-02", covered: false }),
        topic("Glaciers", { date: "2026-03-16", covered: false, started: true }),
      ],
      exams: [exam("Sat", { date: "2026-03-06" }), exam("Next", { date: "2026-03-20" })],
    }),
    false,
  );
  assert.deepEqual(names(lines.past), ["Coasts", "Sat"]);
  assert.deepEqual(names(lines.ahead), ["Rivers", "Glaciers", "Next"]);
  assert.equal(lines.past.filter((l) => isExam(l.row)).length, 1);
});

test("a file's number is a week only when its words say so, and the words are not said twice", () => {
  const sessions = timelineOf(view({ topics: [topic("A", { week: 1, when: "Session 1" }), topic("B", { week: 2, when: "Session 2" })] }), false);
  assert.deepEqual(weeks(sessions.ahead), ["-|", "-|"]);
  assert.equal(undatedWords(topic("A", { week: 1, when: "Session 1" })), "Session 1");
  assert.equal(undatedWords(topic("A", { week: 8, when: "Week 8" })), "");
  assert.equal(undatedWords(topic("A", { week: 8, when: "Week 8, date to be announced" })), "date to be announced");
  assert.equal(undatedWords(topic("A", { week: 8, when: "Week 8", date: "2026-03-10" })), "");
});

test("a day is short, with its year only where the day alone could be another year's", () => {
  const today = "2026-12-22";
  assert.match(shortWhen(topic("A", { date: "2027-01-04" }), today), /\b4\b/);
  assert.doesNotMatch(shortWhen(topic("A", { date: "2027-01-04" }), today), /2027/);
  assert.match(shortWhen(topic("A", { date: "2025-09-01" }), today), /2025/);
  assert.match(shortWhen(topic("A", { date: "2027-01-04", fromWeek: true }), today), /\b4\b.*\b10\b/);
  // A run of days over New Year has no year either.
  assert.doesNotMatch(shortWhen(topic("A", { date: "2026-12-31", dateEnd: "2027-01-04" }), today), /202[67]/);
  assert.equal(shortWhen(topic("A"), today), "");
});
