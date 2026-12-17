import { test } from "node:test";
import assert from "node:assert/strict";
import type { Citation, LessonBlock, Question } from "../src/shared/lesson.ts";
import { FINISH_ANCHOR, MARGIN_MIN_PX, READING_LINE_PX, blockAnchor, foldMargins, lessonLandmarks, meterFraction, progressText, questionProgress, readingAnchor, resumeAnchor } from "../src/renderer/learn/outline.ts";

const none = { source: { type: "beyond" } } as const;
const question = (id: string): Question => ({
  id,
  stem: "Which?",
  source: { type: "computed", how: "by hand" },
  explanation: "Because.",
  body: { format: "pick", options: [{ id: "a", text: "A", right: true, feedback: "Yes." }] },
});
const citation: Citation = { ref: { note: "cd-05", claim: "c1" }, noteTitle: "Binary search", mark: "(web: Search notes)", basis: "quote", claimText: "It halves." };

const blocks: LessonBlock[] = [
  { kind: "text", text: "Intro", ...none },
  { kind: "example", title: "Halving a range", steps: [{ text: "Step", ...none }] },
  { kind: "reveal", prompt: "Guess", answer: { text: "Ten", ...none } },
  { kind: "question", question: question("q1") },
  { kind: "excerpt", ref: citation.ref },
  { kind: "text", text: "More", ...none },
  { kind: "question", question: question("q2") },
];
const citations = { "cd-05#c1": citation };

test("the outline lists the examples, predictions, questions and sources shown so far, and skips plain text", () => {
  const marks = lessonLandmarks(blocks, 4, citations, false);
  assert.deepEqual(
    marks.map((m) => [m.kind, m.label]),
    [
      ["example", "Halving a range"],
      ["reveal", "Predict first"],
      ["question", "Question 1"],
    ],
  );
  assert.deepEqual(
    marks.map((m) => m.anchor),
    ["lesson-block-1", "lesson-block-2", "lesson-block-3"],
  );
});

test("blocks not shown yet are not in the outline, and Finish comes last once the end is reached", () => {
  const all = lessonLandmarks(blocks, blocks.length, citations, true);
  assert.deepEqual(
    all.map((m) => m.label),
    ["Halving a range", "Predict first", "Question 1", "From the source", "Question 2", "Finish"],
  );
  assert.equal(all.at(-1)?.anchor, FINISH_ANCHOR);
  // A lesson whose end offers something else (a re-teach's next lesson) names its last entry after that.
  const next = lessonLandmarks(blocks, blocks.length, citations, true, "Next lesson").at(-1);
  assert.deepEqual([next?.label, next?.anchor], ["Next lesson", FINISH_ANCHOR]);
});

test("a lesson with no headings shows the flat list: every entry is a main entry", () => {
  assert.deepEqual(new Set(lessonLandmarks(blocks, blocks.length, citations, true).map((m) => m.level)), new Set([0]));
});

const headed: LessonBlock[] = [
  { kind: "heading", text: "What it does" },
  { kind: "text", text: "Intro", ...none },
  { kind: "text", text: "Each look halves the range.", role: "key", ...none },
  { kind: "example", title: "Halving a range", steps: [{ text: "Step", ...none }] },
  { kind: "question", question: question("q1") },
  { kind: "heading", text: "Where people go wrong" },
  { kind: "text", text: "Unsorted input.", role: "mistake", ...none },
  { kind: "reveal", prompt: "Guess", answer: { text: "Ten", ...none } },
  { kind: "excerpt", ref: citation.ref },
  { kind: "question", question: question("q2") },
  { kind: "text", text: "- Look\n- Halve", role: "recap", ...none },
];

test("with headings, each heading is a main entry and what follows it is listed under it", () => {
  const marks = lessonLandmarks(headed, headed.length, citations, true);
  assert.deepEqual(
    marks.map((m) => [m.level, m.kind, m.label]),
    [
      [0, "heading", "What it does"],
      [1, "example", "Halving a range"],
      [1, "question", "Question 1"],
      [0, "heading", "Where people go wrong"],
      [1, "reveal", "Predict first"],
      [1, "excerpt", "From the source"],
      [1, "question", "Question 2"],
      [0, "recap", "Recap"],
      [0, "finish", "Finish"],
    ],
  );
  assert.equal(marks[0]?.anchor, "lesson-block-0");
  assert.equal(marks.find((m) => m.kind === "recap")?.anchor, "lesson-block-10");
});

test("a sub-heading is not a landmark, and the part heading above it still holds what follows", () => {
  const withSub: LessonBlock[] = [
    { kind: "heading", text: "What it does" },
    { kind: "heading", text: "Case 1: sorted", level: 2 },
    { kind: "example", title: "Halving a range", steps: [{ text: "Step", ...none }] },
    { kind: "text", text: "A tip.", role: "tip", ...none },
    { kind: "question", question: question("q1") },
  ];
  assert.deepEqual(
    lessonLandmarks(withSub, withSub.length, citations, false).map((m) => [m.level, m.label]),
    [[0, "What it does"], [1, "Halving a range"], [1, "Question 1"]],
  );
});

test("the key, definition, tip and mistake roles are not landmarks, and only the shown blocks count", () => {
  const marks = lessonLandmarks(headed, 7, citations, false);
  assert.deepEqual(
    marks.map((m) => m.label),
    ["What it does", "Halving a range", "Question 1", "Where people go wrong"],
  );
});

test("a recap in a lesson with no headings is a landmark too", () => {
  const marks = lessonLandmarks([...blocks, { kind: "text", text: "- Halve", role: "recap", ...none }], blocks.length + 1, citations, false);
  assert.deepEqual(marks.at(-1), { kind: "recap", label: "Recap", anchor: "lesson-block-7", level: 0 });
});

test("a source excerpt whose citation is missing makes no landmark", () => {
  assert.equal(lessonLandmarks(blocks, blocks.length, {}, false).some((m) => m.kind === "excerpt"), false);
});

test("progress counts the questions answered out of all of them, including 'I don't know'", () => {
  const progress = questionProgress({ blocks }, { q1: { kind: "idk" } });
  assert.deepEqual(progress, { answered: 1, total: 2 });
  assert.equal(progressText(progress), "1 of 2 questions answered");
  assert.equal(progressText({ answered: 0, total: 1 }), "0 of 1 question answered");
  assert.equal(progressText({ answered: 0, total: 0 }), "No questions in this lesson");
});

test("the meter follows the questions, or the blocks reached when there are none", () => {
  assert.equal(meterFraction({ answered: 1, total: 4 }, 3, 9), 0.25);
  assert.equal(meterFraction({ answered: 0, total: 0 }, 3, 6), 0.5);
  assert.equal(meterFraction({ answered: 0, total: 0 }, 0, 0), 0);
});

test("the margins fold when the panel cannot hold the column and both margins", () => {
  assert.equal(foldMargins(900 + 2 * MARGIN_MIN_PX, 900), false);
  assert.equal(foldMargins(900 + 2 * MARGIN_MIN_PX - 1, 900), true);
});

test("the part being read is the last part whose top has come up to the reading line, the first before any has, the last at the bottom", () => {
  const parts = [
    { anchor: "overview", top: 180 },
    { anchor: "why", top: 300 },
    { anchor: "definition", top: 520 },
  ];
  assert.equal(readingAnchor(parts, false), "overview", "a page not scrolled marks its first part, though the next is close below it");
  const scrolled = parts.map((p) => ({ ...p, top: p.top - 250 }));
  assert.equal(readingAnchor(scrolled, false), "why", "a part counts once its top is within the reading line");
  assert.equal(readingAnchor(parts.map((p) => ({ ...p, top: p.top - 450 })), false), "definition");
  assert.equal(readingAnchor(parts, true), "definition", "at the bottom the last part is marked");
  assert.equal(readingAnchor([], false), null);
  assert.ok(READING_LINE_PX > 24, "a part pressed in the outline lands 24 px down, above the line, so it is the one marked");
});

test("an unfinished lesson opened again starts at the first passage not yet read", () => {
  assert.equal(resumeAnchor(blocks, {}), null, "nothing answered: the top");
  assert.equal(resumeAnchor(blocks, { q1: { kind: "pick", choice: "a" } }), blockAnchor(4), "the block after the last question finished");
  assert.equal(resumeAnchor(blocks, { q1: { kind: "pick", choice: "a" }, q2: { kind: "pick", choice: "a" } }), FINISH_ANCHOR, "the last block was a question: the end");
  const two: Question = { ...question("qa"), body: { format: "pick", options: [{ id: "a", text: "A", right: true, feedback: "Yes." }, { id: "b", text: "B", right: false, feedback: "No." }, { id: "c", text: "C", right: false, feedback: "No." }] } };
  const tried: LessonBlock[] = [{ kind: "text", text: "Intro", ...none }, { kind: "question", question: two }, { kind: "text", text: "More", ...none }];
  assert.equal(resumeAnchor(tried, { qa: { kind: "pick", choice: "b", later: [] } }), blockAnchor(1), "a question tried and still open: its feedback shows");
});
