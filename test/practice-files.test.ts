// Practice, milestone 3 slice 6 (PD-13 to PD-19, P-9): the user's own problem material. A file is taken in with milestone 1's readers and read
// in a call of its own into bank problems (words exactly as the file has them, where in it, its solution when it has one); step 1 is given
// only the bank's short index; a bank problem is served as itself with its source and figure, and is a model for variants whose numeric
// keys are worked out by running code. Every model call is a fake; Docker is a fake.
import { Materials } from "../src/core/materials/materials.ts";
import { materialRow, readableBy, setMaterial } from "../src/core/materials/uses.ts";
import { materialsView } from "../src/core/materials/view.ts";
import { PAGE_BREAK } from "../src/core/sources/pdf.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ComponentType } from "react";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { CodeRuns, type CodeChecking, type CodeOffer } from "../src/core/containers/code-tool.ts";
import { DockerCli } from "../src/core/containers/docker.ts";
import { PART_CHARS, fileReadProblems, fileReadSchema, inFile, pagesOfText, partsOf, problemsOf, type FileReadContext } from "../src/core/practice/file-reader.ts";
import { solutionCheckProblems } from "../src/core/practice/solution-check.ts";
import { bankOfFile, fileSourcesOf, fileIndexOf, keptSolutions, usableBank } from "../src/core/practice/files-store.ts";
import { calculableKey, checkItemOutput, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { itemScreen, resultView } from "../src/core/practice/item-screen.ts";
import { insertAttempt, itemsOfEntry, waitingItem, writeFailures } from "../src/core/practice/items.ts";
import { practicePage } from "../src/core/practice/lists.ts";
import { recordResult } from "../src/core/practice/rules.ts";
import { PageReads, step1Problems, step2Problems } from "../src/core/practice/shapes.ts";
import { bankOf, entryByKey, getSettings } from "../src/core/practice/store.ts";
import { practiceView } from "../src/core/practice/view.ts";
import { plainMarkdown } from "../src/renderer/practice/plain-markdown.ts";
import type { SubjectPracticeView } from "../src/shared/practice.ts";
import { sourceLine } from "../src/shared/practice-lists.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";
import { startRenderer } from "./helpers/render.ts";
import { giveFiles, goodItem, goodStep1, goodStep2, practiceRig, startConcept, writtenRig, approvePlan, type Answer, type PracticeRig } from "./helpers/practice-fixture.ts";

const db = (r: PracticeRig) => r.f.study.db;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- The files ------------------------------------------------------------------------------------------------------

const Q1 = "Question 1. A sorted list holds 1,000 numbers. At most how many comparisons does a halving search need to decide whether a number is in it? Give the number.";
const Q2 = "Question 2. In a sorted array, two pointers start at both ends. The sum of the two items under them is 14 and the target is 10. Which pointer moves, and why?";
const Q3 = "Question 3. Look at Figure 1 and say how many comparisons finding the node 7 takes.";
const A1 = "1. 10 comparisons, because 2^10 = 1024 is at least 1,000.";
const A2 = "2. The right pointer moves left, because the sum is too large.";
const EXAM = `Search exam 2024\n\n${Q1}\n\n${Q2}\n\n${Q3}\n\nAnswers\n${A1}\n${A2}\n`;

const problem = (over: Answer = {}): Answer => ({
  key: "exam-q1",
  label: "Question 1",
  title: "How many comparisons",
  statement: Q1,
  solution: A1,
  summary: "Count the comparisons a halving search needs for 1,000 sorted numbers.",
  needs: ["binary-search"], practises: ["binary-search"], otherWays: [], beyond: null,
  difficulty: 2,
  needsFigure: false,
  figurePage: null,
  ...over,
});

/** A good answer for the exam: three problems, two with the file's own solution. */
const goodExam = (over: Answer = {}): Answer => ({
  summary: "Your 2024 search exam, with its answers at the end.",
  problems: [
    problem(),
    problem({ key: "exam-q2", label: "Question 2", title: "Which pointer moves", statement: Q2, solution: A2, summary: "Say which pointer moves when the sum is too large.", needs: ["two-pointers"], practises: ["two-pointers"], otherWays: [], beyond: null, difficulty: 1 }),
    problem({ key: "exam-q3", label: "Question 3", title: "Comparisons in a tree", statement: Q3, solution: null, summary: "Count the comparisons that finding a node takes, from a figure.", needsFigure: true, difficulty: 3 }),
  ],
  solutions: [],
  ...over,
});

const takeText = (r: PracticeRig, name: string, text: string): Promise<string[]> => giveFiles(r, "cd", [{ name, read: async () => enc(text) }]);

/** A PDF whose pages each hold one line of text per entry of the page. */
async function pdfOf(pages: string[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([520, 360]);
    lines.forEach((text, i) => page.drawText(text, { x: 24, y: 320 - i * 22, size: 11, font }));
    page.drawRectangle({ x: 300, y: 40, width: 120, height: 80 });
  }
  return doc.save();
}

// ---- Reading a file ------------------------------------------------------------------------------------------------

test("a file is read in a call of its own into bank problems: the words exactly, where, the solution, the skills and the difficulty", async () => {
  const r = await practiceRig({ file: (name) => (name === "Search exam 2024.txt" ? goodExam() : { summary: "Your homework with no problem in it.", problems: [], solutions: [] }) });
  try {
    await giveFiles(r, "cd", [
      { name: "Search exam 2024.txt", read: async () => enc(EXAM) },
      { name: "Empty homework.txt", read: async () => enc("Homework\n\nRead chapter 3 before the next class. There is nothing to hand in this week.") },
    ]);
    await r.files.idle();
    assert.deepEqual(r.calls, ["file:Search exam 2024.txt", "file:Empty homework.txt"], "one call for each file, in the order they were given");
    const [exam, empty] = fileSourcesOf(db(r), "cd");
    assert.deepEqual([exam?.status, exam?.title, exam?.offers, exam?.ticked, exam?.fileName], ["read", "Search exam 2024", "Your 2024 search exam, with its answers at the end.", true, "Search exam 2024.txt"]);
    assert.deepEqual([empty?.status, bankOfFile(db(r), "cd", empty!.id).length], ["read", 0], "a file with no problem is read, and holds none");
    const rows = bankOfFile(db(r), "cd", exam!.id);
    assert.deepEqual(rows.map((b) => b.key), ["exam-q1", "exam-q2", "exam-q3"]);
    const [q1, , q3] = rows;
    assert.equal(q1?.statement, Q1, "the statement is the file's own words");
    assert.equal(q1?.solution, A1);
    assert.deepEqual([q1?.origin, q1?.sourceId, q1?.needs, q1?.difficulty, q1?.needsFigure, q1?.fileRef], ["file", exam!.id, ["binary-search"], 2, false, { page: null, label: "Question 1" }]);
    assert.equal(rows[2]?.solution, null, "no solution in the file: the app writes the reference later");
    assert.deepEqual([q3?.needsFigure, q3?.figureFile], [true, null], "a text file has no page to keep as a picture");
    assert.equal((db(r).prepare("SELECT solution_by FROM practice_bank WHERE key = 'exam-q1'").get() as { solution_by: string }).solution_by, "source");
    assert.equal((db(r).prepare("SELECT job FROM model_calls WHERE id = ?").get(exam!.callId) as { job: string }).job, "problem_reader", "the reader's own job, one call each");
    // The settings say a change is not in the plan yet, so the user can plan again.
    assert.notEqual(getSettings(db(r), "cd").updatedAt, null);
    // The saved file is in the one store with every other file, and its use keeps the course's planners and note writers away from it.
    assert.ok(existsSync(join(r.f.study.dir, "sources", exam!.fileId, "text.txt")));
    assert.deepEqual(materialRow(db(r), "cd", exam!.fileId)?.uses, ["problems"]);
    assert.ok(!readableBy(db(r), "cd", "writer")({ id: exam!.fileId, kind: "yours" }));
    assert.ok(!readableBy(db(r), "cd", "planner")({ id: exam!.fileId, kind: "yours" }));
  } finally {
    r.dispose();
  }
});

test("a file keeps each idea's roles, shows each title once and indexes what the problem practises", async () => {
  const ideas = { needs: ["hash-map", "binary-search"], practises: ["binary-search"], otherWays: ["two-pointers"], beyond: "the scoring rule" };
  const r = await practiceRig({ file: () => goodExam({ problems: [problem(ideas)] }) });
  try {
    await takeText(r, "Exercises.txt", EXAM);
    await r.files.idle();
    const [p] = bankOf(db(r), "cd");
    assert.deepEqual(p?.needs, ["binary-search", "hash-map"]);
    assert.deepEqual(p?.practises, ideas.practises);
    assert.deepEqual(p?.otherWays, ideas.otherWays);
    assert.equal(p?.beyond, ideas.beyond);
    assert.equal(db(r).prepare("SELECT COUNT(*) AS n FROM practice_problem_notes").get()?.n, 3);
    assert.deepEqual(fileIndexOf(db(r), "cd", new Map())[0]?.practises, ["binary-search"]);
    assert.deepEqual(practiceView(db(r)).subjects[0]?.files[0]?.problems[0]?.skills, ["Binary search", "Hash map", "Two pointers"]);
  } finally {
    r.dispose();
  }
});

test("a statement that is not the file's own words is sent back once; a file whose answer is refused twice fails, and Read again reads it", async () => {
  const paraphrased = goodExam({ problems: [problem({ statement: "How many comparisons does a halving search need for 1,000 sorted numbers?" })] });
  const r = await practiceRig({ file: (_n, n) => (n === 1 ? paraphrased : goodExam()) });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    await r.files.idle();
    const [file] = fileSourcesOf(db(r), "cd");
    assert.equal(file?.status, "read", "the second try copied the words");
    assert.equal((db(r).prepare("SELECT attempts FROM model_calls WHERE job = 'problem_reader'").get() as { attempts: number }).attempts, 2);
    assert.match(r.model.seen[0]?.prompt ?? "", /THE FILE'S TEXT/);
  } finally {
    r.dispose();
  }
  const stubborn = await practiceRig({ file: (_n, n) => (n <= 2 ? paraphrased : goodExam()) });
  try {
    await takeText(stubborn, "Search exam 2024.txt", EXAM);
    await stubborn.files.idle();
    const [file] = fileSourcesOf(db(stubborn), "cd");
    assert.equal(file?.status, "failed");
    assert.match(file?.note ?? "", /did not pass the app's checks.*not word for word in the text you were given/);
    assert.equal(bankOf(db(stubborn), "cd").length, 0, "a refused read keeps no problem");
    assert.deepEqual(stubborn.files.readAgain("cd", file!.id), { ok: true });
    await stubborn.files.idle();
    assert.equal(fileSourcesOf(db(stubborn), "cd")[0]?.status, "read");
    assert.equal(bankOfFile(db(stubborn), "cd", file!.id).length, 3);
    assert.equal(stubborn.files.readAgain("cd", file!.id).ok, false, "a file that was read is not read again");
  } finally {
    stubborn.dispose();
  }
});

test("the checks of a reading answer: each statement and solution is in the file, a page that is not there and a skill that is not the course's are refused", () => {
  const ctx: FileReadContext = { text: EXAM, pageCount: null, conceptKeys: new Set(["binary-search", "two-pointers"]), unsolvedKeys: new Set(["old-q"]), keptIds: new Set() };
  const check = (a: Answer): string => fileReadProblems(fileReadSchema.parse(a), ctx).join(" | ");
  assert.equal(check(goodExam()), "");
  // A line break in a copy can stand for a space.
  assert.equal(check(goodExam({ problems: [problem({ statement: Q1.replace(/ /g, "\n ") })] })), "");
  assert.match(check(goodExam({ problems: [problem({ statement: `${Q1} Show your working.` })] })), /statement is not word for word/);
  assert.match(check(goodExam({ problems: [problem({ solution: "10 comparisons." })] })), /solution is not word for word/);
  assert.match(check(goodExam({ problems: [problem({ needs: ["heaps"] })] })), /replace "heaps" with a concept key/);
  assert.match(check(goodExam({ problems: [problem({ otherWays: ["binary-search"] })] })), /every solution requires/);
  assert.match(check(goodExam({ problems: [problem({ practises: ["heaps"] })] })), /replace "heaps"/);
  assert.ok(!fileReadSchema.safeParse(goodExam({ problems: [problem({ practises: [] })] })).success);
  assert.match(check(goodExam({ problems: [problem(), problem()] })), /key is used for two problems/);
  assert.match(check(goodExam({ problems: [problem({ needsFigure: true, figurePage: 2 })] })), /no pages, so figurePage must be null/);
  assert.match(check(goodExam({ problems: [], solutions: [{ problem: "old-q", solution: "Made up." }] })), /solution is not word for word/);
  assert.match(check(goodExam({ problems: [], solutions: [{ problem: "other", solution: A1 }] })), /not a problem of the bank that is waiting for a solution/);
  assert.equal(check(goodExam({ problems: [], solutions: [{ problem: "old-q", solution: A1 }] })), "");
  assert.equal(pagesOfText(EXAM), null);
});

test("an incomplete lead-in is rewritten with its options and the bank keeps readable words and solutions", async () => {
  const start = "Which route gets the sample to the lab using a";
  const rest = "\n\u0088 train or\n\u0088 ferry?";
  const solution = "Rubric:\n\uF00C Choose the ferry.\n\uF111 Explain the tide.";
  const raw = start + rest + "\n\n" + solution;
  const r = await practiceRig({ file: (_name, n) => goodExam({ problems: [problem({
    statement: n === 1 ? start : start + "\n\uF0B7 tr\u200Bain or\n\uF0B7 ferry?",
    solution: "Rubric: Choose the ferry. Explain the ti\u00ADde.",
  })] }) });
  try {
    await takeText(r, "Routes.txt", raw);
    await r.files.idle();
    const file = fileSourcesOf(db(r), "cd")[0]!;
    assert.equal(file.status, "read");
    assert.equal(r.files.text(file.fileId), raw);
    assert.equal(db(r).prepare("SELECT attempts FROM model_calls WHERE id = ?").get(file.callId!)?.attempts, 2);
    assert.match(r.model.seen[0]!.prompt, /• train or\n• ferry\?/);
    const row = bankOfFile(db(r), "cd", file.id)[0]!;
    assert.equal(row.statement, start + "\n• train or\n• ferry?");
    assert.equal(row.solution, "Rubric: Choose the ferry. Explain the tide.");
  } finally {
    r.dispose();
  }
});

test("statement and all three solution paths use the same comparison and page offsets", () => {
  const raw = "Find the ﬂow at −12°C.\n\u0088 Explain why.";
  const statement = "Find the flow at -12°C. Explain why.";
  const text = raw + "\n\f\n" + raw + "\nRubric:\n\uF00C One point.\n\uF111 Two points.";
  const solution = "Rubric: One point. Two points.";
  const ctx: FileReadContext = { text, pageCount: 2, conceptKeys: new Set(["binary-search"]), unsolvedKeys: new Set(["old"]), keptIds: new Set() };
  const reading = (s: string) => fileReadSchema.parse(goodExam({
    problems: [problem({ statement, solution: s })],
    solutions: [{ problem: "old", solution: s }],
    keptSolutions: [{ label: "A", about: "The flow", solution: s }],
  }));
  assert.deepEqual(fileReadProblems(reading(solution), ctx), []);
  assert.equal(fileReadProblems(reading("Rubric: Three points."), ctx).length, 3);
  const part = { from: text.indexOf("\f") + 1, to: text.length, pages: { from: 2, to: 2 } };
  assert.equal(problemsOf(reading(solution), text, true, part)[0]?.ref.page, 2);
  const check = (s: string) => fileReadProblems(fileReadSchema.parse(goodExam({ problems: [problem({ statement: s, solution: null })] })), ctx);
  assert.match(check("Find the flow at -12°C.").join(), /stops just before a bullet/);
  for (const wrong of ["Find the flow at -1", "Find the flow at 12°C.", "Find the flow at -12°C. Why?", "Find flow at -12°C.", "Find the new flow at -12°C."]) {
    assert.match(check(wrong).join(), /not word for word/);
  }
  const twice = fileReadSchema.parse(goodExam({ problems: [problem({ statement, solution }), problem({ statement: raw, solution, key: "other" })] }));
  assert.match(fileReadProblems(twice, ctx).join(), /same as another problem/);
});

test("a file copy cannot borrow a fragment of a word, number or intervening answer", () => {
  for (const wrong of ["rain", "train", "12", "2.5", "−12", "12.5"]) assert.equal(inFile("trains −12.5", wrong), false, wrong);
  assert.equal(inFile("trains −12.5", "-12.5"), true);
  assert.equal(inFile("first (a) Compute.\nSolution: 40.\n(b) Explain.", "first (a) Compute. (b) Explain."), false);
  assert.equal(inFile("first (a) Compute.\n\f\nSheet 2\n(b) Explain.", "first (a) Compute. (b) Explain."), false);
  assert.equal(inFile("first (a) Compute.\n\f\n(b) Explain.", "first (a) Compute. (b) Explain."), true);
});

test("a part ending at a list lead-in leaves the whole problem for the next part, and separate bullets may each be problems", () => {
  const stem = "Choose the route using a";
  const answer = fileReadSchema.parse(goodExam({ problems: [problem({ statement: stem, solution: null })] }));
  const ctx: FileReadContext = { text: stem, listFollows: true, pageCount: null, conceptKeys: new Set(["binary-search"]), unsolvedKeys: new Set(), keptIds: new Set() };
  assert.match(fileReadProblems(answer, ctx).join(), /leave the whole problem/);
  const two = fileReadSchema.parse(goodExam({ problems: [problem({ solution: null }), problem({ key: "other", statement: Q2, solution: null })] }));
  assert.deepEqual(fileReadProblems(two, { ...ctx, listFollows: false, text: "• " + Q1 + "\n• " + Q2 }), []);
  assert.deepEqual(fileReadProblems(two, { ...ctx, listFollows: false, text: Q1 + "\n• " + Q2 }), []);
});

test("a PDF's problems carry the page worked out from where their words are, and the picture of the page that shows a figure is kept", async () => {
  const bytes = await pdfOf([["Past exam 2024", "Question 1. Name the sorting step that halving search needs first."], ["Question 2. Use Figure 1 below to count the comparisons for node 7.", "Figure 1 is drawn under this question."]]);
  const answer = (): Answer => ({
    summary: "Your 2024 exam on searching.",
    problems: [
      problem({ key: "pdf-q1", label: "Question 1", statement: "Question 1. Name the sorting step that halving search needs first.", solution: null, summary: "Name the step a halving search needs first.", needs: ["binary-search"], practises: ["binary-search"] }),
      problem({ key: "pdf-q2", label: "Question 2", statement: "Question 2. Use Figure 1 below to count the comparisons for node 7.", solution: null, summary: "Count comparisons from a figure.", needsFigure: true, figurePage: null }),
    ],
    solutions: [],
  });
  const r = await practiceRig({ file: () => answer() });
  try {
    await giveFiles(r, "cd", [{ name: "Past exam 2024.pdf", read: async () => bytes }]);
    await r.files.idle();
    const [file] = fileSourcesOf(db(r), "cd");
    assert.equal(file?.status, "read", file?.note ?? "");
    const [q1, q2] = bankOfFile(db(r), "cd", file!.id);
    assert.deepEqual([q1?.fileRef, q2?.fileRef], [{ page: 1, label: "Question 1" }, { page: 2, label: "Question 2" }], "the page is worked out by code from where the words are");
    assert.equal(q1?.figureFile, null);
    assert.ok(q2?.figureFile?.startsWith("sources/practice/bank/"), "a problem that needs a figure keeps a picture of its page");
    assert.ok(existsSync(join(r.f.study.dir, q2!.figureFile!)));
    assert.match(r.model.seen[0]?.prompt ?? "", /It is a PDF of 2 pages/);
    assert.match(r.model.seen[0]?.prompt ?? "", /=== Page 2 ===/);
    // A statement that spans no page is checked against the whole text, so the same words on another page are the same words.
    const ctx: FileReadContext = { text: r.files.text(file!.fileId)!, pageCount: 2, conceptKeys: new Set(["binary-search"]), unsolvedKeys: new Set(), keptIds: new Set() };
    assert.match(fileReadProblems(fileReadSchema.parse(answer()), ctx).join(" | "), /^$/);
    assert.match(fileReadProblems(fileReadSchema.parse({ ...answer(), problems: [problem({ key: "x", statement: "Question 2. Use Figure 1 below to count the comparisons for node 7.", needsFigure: true, figurePage: 3 })] }), ctx).join(" | "), /outside the file, which has pages 1 to 2/);
    assert.equal(problemsOf(fileReadSchema.parse(answer()), ctx.text)[1]?.figurePage, 2, "a figure's page defaults to the problem's page");
  } finally {
    r.dispose();
  }
});

test("a file that holds only solutions gives the solutions of problems read before it", async () => {
  const scheme = "Marking scheme 2024\n\nQ3: Finding node 7 takes 3 comparisons: the root, its right child, then the node.\n";
  const r = await practiceRig({
    file: (name) =>
      name === "Search exam 2024.txt"
        ? goodExam()
        : { summary: "Your marking scheme for the 2024 exam.", problems: [], solutions: [{ problem: "exam-q3", solution: "Q3: Finding node 7 takes 3 comparisons: the root, its right child, then the node." }] },
  });
  try {
    await giveFiles(r, "cd", [{ name: "Search exam 2024.txt", read: async () => enc(EXAM) }]);
    await r.files.idle();
    assert.equal(bankOf(db(r), "cd").find((b) => b.key === "exam-q3")?.solution, null);
    await giveFiles(r, "cd", [{ name: "Marking scheme.txt", read: async () => enc(scheme) }]);
    await r.files.idle();
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /exam-q3: Comparisons in a tree/, "the file is told which problems wait for a solution");
    const q3 = bankOf(db(r), "cd").find((b) => b.key === "exam-q3");
    assert.match(q3?.solution ?? "", /takes 3 comparisons/);
    assert.equal(bankOf(db(r), "cd").length, 3, "a file of solutions adds no problem");
  } finally {
    r.dispose();
  }
});

test("a long file is read in parts: each part's problems are kept, and Read again carries on from the part that failed", async () => {
  // About 70,000 characters: the first problem is at the start, the second at the very end, with plain paragraphs between them.
  const filler = Array.from({ length: 330 }, (_, i) => `Paragraph ${i + 1}. This is reading between the problems of the set, with nothing to hand in: it explains how a search over sorted items narrows its range step by step, in plain words that hold no problem.`).join("\n\n");
  const long = `Long problem set\n\n${Q1}\n\n${filler}\n\n${Q2}\n`;
  const parts = partsOf(long);
  assert.equal(parts.length, 2, `the text is ${long.length} characters`);
  assert.ok(parts[0]!.to <= PART_CHARS && parts[1]!.from < parts[0]!.to, "the second part starts a little before the end of the first");
  assert.equal(parts[1]!.to, long.length);

  const first = { summary: "Your long problem set.", problems: [problem({ solution: null })], solutions: [] };
  const second = { summary: "Your long problem set.", problems: [problem({ key: "exam-q2", label: "Question 2", title: "Which pointer moves", statement: Q2, solution: null, summary: "Say which pointer moves when the sum is too large.", needs: ["two-pointers"], practises: ["two-pointers"] })], solutions: [] };
  const r = await practiceRig({ file: (_name, n, prompt) => (/This request is part 1 of 2/.test(prompt) ? first : n === 2 ? "error" : second) });
  try {
    await takeText(r, "Long set.txt", long);
    await r.files.idle();
    const file = () => fileSourcesOf(db(r), "cd")[0]!;
    assert.equal(r.calls.length, 2);
    assert.deepEqual([file().status, file().readParts], ["failed", 1]);
    assert.match(file().note ?? "", /Parts 1 to 1 of 2 are read and kept; Read again carries on from part 2\./);
    assert.deepEqual(bankOfFile(db(r), "cd", file().id).map((b) => b.key), ["exam-q1"], "what the first part gave is kept");
    assert.match(r.model.seen[0]?.prompt ?? "", /THE TEXT OF PART 1\n/);
    assert.ok(!(r.model.seen[0]?.prompt ?? "").includes(Q2), "a part's request holds that part only");

    assert.deepEqual(r.files.readAgain("cd", file().id), { ok: true });
    await r.files.idle();
    assert.equal(r.calls.length, 3, "the part that was read is not read again");
    const last = r.model.seen.at(-1)?.prompt ?? "";
    assert.match(last, /This request is part 2 of 2\. Give only the problems that are whole in this part\./);
    assert.match(last, /earlier parts already gave \(do not give them again\):\n- How many comparisons/);
    assert.deepEqual([file().status, file().readParts, file().offers], ["read", 2, "Your long problem set."]);
    assert.deepEqual(bankOfFile(db(r), "cd", file().id).map((b) => b.key), ["exam-q1", "exam-q2"]);
  } finally {
    r.dispose();
  }
});

test("a PDF is cut between pages, and each part starts with the last page of the part before it", () => {
  const page = (n: number): string => `Page ${n}. ${"words of a long page ".repeat(1300)}`;
  const text = [1, 2, 3, 4, 5].map(page).join(PAGE_BREAK);
  assert.deepEqual(partsOf(text).map((p) => p.pages), [{ from: 1, to: 2 }, { from: 2, to: 3 }, { from: 3, to: 4 }, { from: 4, to: 5 }]);
  assert.deepEqual(partsOf("A short file."), [{ from: 0, to: 13, pages: null }]);
});

test("an answer key read before its exam is kept, and matched when the exam is read; a match that is not clear is decided by the app, with both in full", async () => {
  const key = `Answer key 2024\n\n${A1}\n\n${A2}\n`;
  const r = await practiceRig({
    file: (name, _n, prompt) => {
      if (name === "Answer key.txt")
        return {
          summary: "Your answer key for the 2024 exam.",
          problems: [],
          solutions: [],
          keptSolutions: [
            { label: "1", about: "A count of comparisons for 1,000 sorted numbers.", solution: A1 },
            { label: "2", about: "Which of two pointers moves.", solution: A2 },
          ],
        };
      const ids = [...prompt.matchAll(/^- Kept solution (\d+), from "Answer key\.txt", (\d)\./gm)].map((m) => Number(m[1]));
      return {
        ...goodExam({ problems: (goodExam().problems as Answer[]).map((p) => ({ ...p, solution: null })) }),
        keptMatches: [
          { kept: ids[0], problem: "exam-q1", sure: true },
          { kept: ids[1], problem: "exam-q2", sure: false },
        ],
      };
    },
    solutions: (pairs) => ({ pairs: pairs.map((pair) => ({ pair, why: "Both are about the same two pointers and the same sum.", answers: true })) }),
  });
  try {
    await giveFiles(r, "cd", [{ name: "Answer key.txt", read: async () => enc(key) }], ["solutions"]);
    await r.files.idle();
    assert.deepEqual(keptSolutions(db(r), "cd", "kept").map((k) => [k.label, k.solution]), [["1", A1], ["2", A2]], "solutions with no problem yet are kept, word for word");
    assert.equal(bankOf(db(r), "cd").length, 0);
    assert.equal(fileSourcesOf(db(r), "cd")[0]?.ticked, false, "a file of solutions gives the plan no problems of its own");

    await giveFiles(r, "cd", [{ name: "Search exam 2024.txt", read: async () => enc(`Search exam 2024\n\n${Q1}\n\n${Q2}\n\n${Q3}\n`) }]);
    await r.files.idle();
    assert.match(r.model.seen.at(-2)?.prompt ?? "", /Solutions kept from earlier files[^\n]*\n- Kept solution \d+, from "Answer key\.txt", 1\. It seems to answer: A count of comparisons/);
    const solutionOf = (k: string) => bankOf(db(r), "cd").find((b) => b.key === k)?.solution ?? null;
    // The reader saw the kept solution's first words only. The check sees the whole problem and the whole solution, once no file is left to read.
    assert.equal(r.calls.filter((c) => c === "solutions").length, 1);
    const asked = r.model.seen.at(-1)?.prompt ?? "";
    for (const words of [Q2, A2, "Which pointer moves", "Search exam 2024.txt", 'from the file "Answer key.txt", there called "2"']) assert.ok(asked.includes(words), words);
    assert.ok(!asked.includes(Q1), "a match that is clear is not asked about again");
    assert.deepEqual([solutionOf("exam-q1"), solutionOf("exam-q2")], [A1, A2]);
    assert.deepEqual([keptSolutions(db(r), "cd", "matched").length, keptSolutions(db(r), "cd", "ask").length], [2, 0]);
    assert.equal((db(r).prepare("SELECT job FROM model_calls ORDER BY id DESC LIMIT 1").get() as { job: string }).job, "problem_reader", "it shares the reader's model setting");
  } finally {
    r.dispose();
  }
});

test("a solution that does not answer the problem is not used, and one the check could not decide waits for the next start", async () => {
  let works = false;
  const r = await practiceRig({
    file: (name) =>
      name === "Search exam 2024.txt"
        ? goodExam({ problems: (goodExam().problems as Answer[]).map((p) => ({ ...p, solution: null })) })
        : { summary: "Last year's answers.", problems: [], solutions: [{ problem: "exam-q1", solution: A1, sure: false }, { problem: "exam-q2", solution: A2, sure: false }] },
    solutions: ([one, two]) => (works ? { pairs: [{ pair: one!, why: "It counts for another number of items.", answers: false }, { pair: two!, why: "The same two pointers.", answers: true }] } : "error"),
  });
  try {
    await giveFiles(r, "cd", [{ name: "Search exam 2024.txt", read: async () => enc(`Search exam 2024\n\n${Q1}\n\n${Q2}\n\n${Q3}\n`) }]);
    await r.files.idle();
    assert.ok(!r.calls.includes("solutions"), "nothing is asked when no match is in doubt");
    await giveFiles(r, "cd", [{ name: "Answers.txt", read: async () => enc(`Answers\n\n${A1}\n\n${A2}\n`) }], ["solutions"]);
    await r.files.idle();
    const solutionOf = (k: string) => bankOf(db(r), "cd").find((b) => b.key === k)?.solution ?? null;
    const states = () => ["ask", "kept", "matched"].map((s) => keptSolutions(db(r), "cd", s as "ask").length);
    assert.deepEqual([solutionOf("exam-q1"), solutionOf("exam-q2"), states()], [null, null, [2, 0, 0]], "a check that did not work out changes nothing");
    assert.equal(fileSourcesOf(db(r), "cd").every((f) => f.status === "read"), true, "and the files are read all the same");

    // The app's next start asks again by itself.
    works = true;
    r.files.start();
    await r.files.idle();
    assert.deepEqual([solutionOf("exam-q1"), solutionOf("exam-q2"), states()], [null, A2, [0, 1, 1]], "a solution of another problem is never this one's answer key");
    const calls = r.calls.length;
    r.files.start();
    await r.files.idle();
    assert.equal(r.calls.length, calls, "what is decided is not asked again");
  } finally {
    r.dispose();
  }
});

test("the check decides every pair exactly once", () => {
  const pair = (n: number) => ({ pair: n, why: "They fit in every part.", answers: true });
  assert.deepEqual(solutionCheckProblems({ pairs: [pair(1), pair(2)] }, new Set([1, 2])), []);
  assert.deepEqual(solutionCheckProblems({ pairs: [pair(1), pair(1), pair(9)] }, new Set([1, 2])), ["Pair 1 is decided twice.", "There is no pair number 9 in the request.", "Pair 2 is not decided."]);
});

test("a course whose Practice is switched off has no file read for problems, and its Materials say so; setting Practice up reads them", async () => {
  const r = await practiceRig({ file: () => goodExam() }, { approveCourse: false });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    const sources = new SourceStore(r.f.study.dir, () => r.f.now.value);
    const read = () => materialsView({ db: db(r), sources, notes: r.f.notes, taking: () => [], sorting: () => false, sortProblem: () => null, partOf: (row) => r.files.partOf(row) }, "cd")!.files[0]?.read?.state;
    assert.equal(read(), "after-yes");

    // The user switches Practice off on the course plan's yes page, then says yes to the course.
    r.planner.setWanted("cd", false);
    r.f.librarian.approve("cd");
    await r.f.librarian.idle();
    r.files.syncCourse("cd");
    await r.files.idle();
    assert.deepEqual([fileSourcesOf(db(r), "cd").length, r.calls.length], [0, 0], "nothing is read and no call is made");
    assert.equal(read(), "off");

    // Set up Practice in the Practice settings switches it on: the file is read.
    r.planner.setWanted("cd", true);
    r.files.syncCourse("cd");
    assert.equal(read(), "waiting");
    await r.files.idle();
    assert.deepEqual([fileSourcesOf(db(r), "cd")[0]?.status, bankOf(db(r), "cd").length], ["read", 3]);
  } finally {
    r.dispose();
  }
});

test("a file is read for problems only once the course's plan is confirmed, and taking the use away unticks it", async () => {
  const r = await practiceRig({ file: () => goodExam() }, { approveCourse: false });
  try {
    const [id] = await takeText(r, "Search exam 2024.txt", EXAM);
    await r.files.idle();
    assert.deepEqual([fileSourcesOf(db(r), "cd").length, r.calls.length], [0, 0], "before the yes there are no skills to sort problems by");

    r.f.librarian.approve("cd");
    await r.f.librarian.idle();
    r.files.syncCourse("cd");
    await r.files.idle();
    const file = () => fileSourcesOf(db(r), "cd")[0]!;
    assert.deepEqual([file().status, file().ticked, bankOfFile(db(r), "cd", file().id).length], ["read", true, 3]);

    // The use "problems" taken away: the file is unticked, so no new ladder picks its problems, and the problems stay.
    setMaterial(db(r), "cd", id!, { uses: ["solutions"], sortedBy: "user" });
    r.files.syncCourse("cd");
    assert.deepEqual([file().ticked, bankOfFile(db(r), "cd", file().id).length], [false, 3]);
    // Marked as not used altogether: the row and its problems stay too, and nothing is read again.
    setMaterial(db(r), "cd", id!, { uses: [], sortedBy: "user" });
    r.files.syncCourse("cd");
    await r.files.idle();
    assert.deepEqual([fileSourcesOf(db(r), "cd").length, file().ticked, r.calls.length], [1, false, 1]);
  } finally {
    r.dispose();
  }
});

test("a file the course already has is not read twice", async () => {
  const r = await practiceRig({ file: () => goodExam() });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    await r.files.idle();
    // The same words under another name are the same source, so the course has one file and nothing new is read.
    const again = await takeText(r, "Copy of the exam.txt", EXAM);
    await r.files.idle();
    assert.deepEqual(fileSourcesOf(db(r), "cd").map((f) => f.fileId), again);
    assert.equal(r.calls.length, 1, "no call for a file the course already has");
  } finally {
    r.dispose();
  }
});

test("one saved file is read once and its problem and figure serve both courses under their own keys", async () => {
  const question = "Question 1. Use Figure 1 below to count the comparisons for node 7.";
  const bytes = await pdfOf([[question, "Figure 1 is drawn under this question."]]);
  const r = await practiceRig({
    file: (_name, _n, prompt) => {
      const skills = prompt.includes("subject code tr") ? ["trail-search"] : ["binary-search"];
      return goodExam({ problems: [problem({ statement: question, solution: null, needs: skills, practises: skills, needsFigure: true, figurePage: 1 })] });
    },
  });
  try {
    db(r).exec(`
      INSERT INTO subjects(code, name, mode, position, created_at) VALUES ('tr', 'Trails', 'taught', 2, '2026-01-01');
      INSERT INTO course_plans(subject_code, status, edits) VALUES ('tr', 'approved', '{}');
      INSERT INTO plan_concepts(subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
        SELECT 'tr', 'trail-search', note_id, position, title, depth, depth_reason, json_set(entry, '$.key', 'trail-search'), 'existing', updated_at
        FROM plan_concepts WHERE subject_code = 'cd' AND key = 'binary-search';
    `);
    const [id] = await giveFiles(r, "cd", [{ name: "Search.pdf", read: async () => bytes }]);
    await giveFiles(r, "tr", [{ name: "Routes.pdf", read: async () => bytes }]);
    await r.files.whenIdle();
    const first = fileSourcesOf(db(r), "cd")[0]!;
    const second = fileSourcesOf(db(r), "tr")[0]!;
    assert.deepEqual(r.calls, ["file:Search.pdf"]);
    assert.equal(first.id, second.id);
    assert.deepEqual([first.status, second.status, second.fileId, second.fileName], ["read", "read", id, "Search.pdf"]);
    const a = bankOfFile(db(r), "cd", first.id)[0]!;
    const b = bankOfFile(db(r), "tr", second.id)[0]!;
    assert.equal(a.id, b.id);
    assert.equal(a.figureFile, b.figureFile);
    assert.deepEqual([a.needs, b.needs], [["binary-search"], ["trail-search"]]);
    assert.deepEqual([a.statement, b.statement], [question, question]);
    assert.deepEqual([a.fileRef?.page, b.fileRef?.page], [1, 1]);
    assert.ok(a.figureFile && b.figureFile);
    setMaterial(db(r), "cd", id!, { uses: [], sortedBy: "user" });
    r.files.syncCourse("cd");
    assert.equal(usableBank(db(r), "cd").length, 0);
    assert.deepEqual(usableBank(db(r), "tr"), [b]);
  } finally {
    r.dispose();
  }
});

test("step 1 is given the bank's short index and never a problem's words; a file still being read holds the plan back", async () => {
  const r = await practiceRig({ file: () => goodExam() });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    assert.deepEqual(r.planner.setUp("cd"), { ok: false, reason: "The course's files that hold problems are still being read. Plan again when they are done, so the plan sees their problems." });
    await r.files.idle();
    assert.deepEqual(r.planner.setUp("cd"), { ok: true });
    await r.planner.idle();
    const prompt = r.model.seen.find((m) => m.prompt.includes("Plan how"))?.prompt ?? "";
    assert.match(prompt, /short index/);
    assert.match(prompt, /- exam-q1: How many comparisons \(Search exam 2024, Question 1\), difficulty 2 of 5\. Count the comparisons a halving search needs for 1,000 sorted numbers\. Practises Binary search\./);
    assert.equal(prompt.includes("halving search need to decide"), false, "step 1 never reads a problem's words");
    assert.equal(prompt.includes("the right pointer moves"), false);
  } finally {
    r.dispose();
  }
});

test("a section's ladders see the bank with where each problem is from, leave out an unticked file, and refuse a figure problem served as itself when its figure is not kept", async () => {
  const bankItem = { origin: "bank", bank: "exam-q1", name: null, url: null, like: null, insight: "Notice that the list is sorted.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
  const r = await practiceRig({
    file: () => goodExam(),
    step2: (_s, _n, prompt) => {
      const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);
      return goodStep2(entries, { "binary-search": { rungs: [{ kind: "plain", items: [bankItem] }] } });
    },
  });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    await r.files.idle();
    r.planner.setUp("cd");
    await r.planner.idle();
    // Unticked on the yes page: the file's problems are not offered to a ladder.
    const file = fileSourcesOf(db(r), "cd")[0]!;
    r.planner.setFileTicked("cd", file.id, false);
    assert.equal(usableBank(db(r), "cd").length, 0);
    assert.equal(fileIndexOf(db(r), "cd", new Map()).length, 0, "an unticked file is not in the index either");
    r.planner.setFileTicked("cd", file.id, true);
    assert.equal(usableBank(db(r), "cd").length, 3);
    assert.deepEqual(r.planner.approve("cd"), { ok: true });
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    const prompt = r.model.seen.filter((m) => m.prompt.includes("Plan the ladders"))[0]?.prompt ?? "";
    assert.match(prompt, /- exam-q1: How many comparisons, difficulty 2 of 5\. Count the comparisons .* needs \[binary-search\], practises \[binary-search\], otherWays \[\], beyond none\. \(from the learner's file "Search exam 2024", Question 1; the file has its own solution\)/);
    assert.match(prompt, /- exam-q3: .*\(from the learner's file "Search exam 2024", Question 3; the file has no solution for it; it needs a figure that is not kept, so use it only as a model\)/);
    const ladder = (await import("../src/core/practice/store.ts")).rungsOf(db(r), entryByKey(db(r), "cd", "binary-search")!.id);
    assert.equal(ladder[0]?.items[0]?.bank, "exam-q1");
    // A figure problem whose figure is not kept cannot be a ladder's item served as itself, but may be a model.
    const ctx = {
      entries: [{ key: "x", recipe: { workspaces: ["text_box"], checks: ["judge"], codeLanguage: null, microphone: false, sources: [], reason: "A typed answer is judged." } as never }],
      bank: new Map([["exam-q3", { broken: false, figureMissing: true }]]),
      brokenUrls: new Set<string>(),
      allowed: { outsideSites: true, codeBox: false, paper: true, microphone: true, languages: [] },
      sourceUrls: new Set<string>(),
    };
    const answer = (item: Answer) => ({ entries: [{ entry: "x", recipe: null, rungs: [{ kind: "plain" as const, items: [{ ...bankItem, bank: "exam-q3", ...item } as never] }], start: { rung: 1, reason: "" } }] });
    assert.match(step2Problems(answer({}), ctx).join(" | "), /needs a figure the app could not keep/);
    assert.equal(step2Problems(answer({ origin: "written", alsoUses: [], bank: null, like: "A new problem about counting comparisons in a tree.", modelledOn: "exam-q3" }), ctx).join(" | "), "");
  } finally {
    r.dispose();
  }
});

// ---- Items: served as itself, with its source and figure; the reference marked as the app's own --------------------

/** A rig whose Binary search ladder is [exam-q1 served as itself, a written variant modelled on exam-q3]. */
async function bankRig(behaviour: Parameters<typeof practiceRig>[0] = {}, options: Parameters<typeof practiceRig>[1] = {}, exam: Answer = goodExam()): Promise<PracticeRig> {
  const bankItem = (key: string) => ({ origin: "bank", bank: key, name: null, url: null, like: null, insight: "Notice that the list is sorted.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] });
  const r = await practiceRig(
    {
      file: () => exam,
      step2: (_s, _n, prompt) => {
        const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);
        return goodStep2(entries, { "binary-search": { rungs: [{ kind: "plain", items: [bankItem("exam-q1")] }, { kind: "varied", items: [{ ...bankItem("exam-q1"), origin: "written", alsoUses: [], bank: null, like: "The same idea with a longer list.", varies: "1.1", modelledOn: "exam-q1" }] }] } });
      },
      ...behaviour,
    },
    { writer: true, ...options },
  );
  await takeText(r, "Search exam 2024.txt", EXAM);
  await r.files.idle();
  await approvePlan(r);
  startConcept(r, "cd-02");
  r.planner.conceptStarted("cd-02");
  await r.planner.idle();
  await r.writer.idle();
  return r;
}

test("a bank problem is served word for word with where it came from, whatever the writer gave back; the file's own solution is its reference", async () => {
  const r = await bankRig({ item: () => goodItem({ statement: "A paraphrase the writer made of the problem, which must not reach the user.", basis: "source_solution", reference: "The writer's longer version of the solution." }) });
  try {
    const entry = entryByKey(db(r), "cd", "binary-search")!;
    const item = waitingItem(db(r), entry.id)!;
    assert.equal(item.content.statement, Q1, "word for word");
    assert.deepEqual(item.content.source, { title: "Search exam 2024", where: "Question 1", as: "itself", plain: false });
    assert.deepEqual([item.basis, item.referenceBy, item.content.reference], ["source_solution", "source", A1], "the reference is the file's own solution as it words it");
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /It is from the learner's own file "Search exam 2024", Question 1\./);
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /It is served as itself/);
    // The screens say where it came from.
    const screen = itemScreen(db(r), entryByKey(db(r), "cd", "binary-search")!, item);
    assert.deepEqual([screen.statement, screen.source, screen.hasFigure, screen.plainStatement], [Q1, 'from "Search exam 2024", Question 1', undefined, undefined]);
    const view = practicePage({ db: db(r), writer: r.writer }, { sort: "best", subjects: null });
    const row = [...view.fresh.tier2, ...view.fresh.tier1.flatMap((g) => g.rows)].find((x) => x.key === "binary-search");
    assert.equal(row?.from, 'from "Search exam 2024", Question 1', "the Practice page shows it too");
    // The yes page and the settings list the file with its problems and where each is.
    const files = practiceView(db(r), r.planner).subjects.find((s) => s.subject === "cd")!.files;
    assert.deepEqual(files[0]?.problems.map((p) => [p.key, p.where, p.hasSolution, p.skills]), [["exam-q1", "Question 1", true, ["Binary search"]], ["exam-q2", "Question 2", true, ["Two pointers"]], ["exam-q3", "Question 3", false, ["Binary search"]]]);
  } finally {
    r.dispose();
  }
});

test("a bank problem with no solution in its file gets a reference the app writes, marked as the app's own (P-9)", async () => {
  const noSolutions = goodExam({ problems: [problem({ solution: null })] });
  const r = await bankRig({ item: () => goodItem() }, {}, noSolutions);
  try {
    const entry = entryByKey(db(r), "cd", "binary-search")!;
    const item = waitingItem(db(r), entry.id)!;
    assert.deepEqual([item.referenceBy, item.basis, item.content.statement], ["app", "key_points", Q1]);
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /Its source gives no solution: write the reference yourself\. It is the app's own, not the source's\./);
    const attempt = insertAttempt(db(r), { itemId: item.id, entryId: entry.id, studyDay: "2026-11-24", phase: "climbing", rung: 1, recallBefore: null, score: 1, verdict: "Passed", countedAs: "pass", movedFsrs: false, rating: null, memoryBefore: null, rungAfter: 1, phaseAfter: "climbing" });
    const result = resultView(db(r), attempt)!;
    assert.deepEqual([result.referenceBy, result.sourceAs, result.source], ["app", "itself", 'from "Search exam 2024", Question 1']);
    assert.equal(result.basis, "the key points of a good answer");
    // A file solution makes the writer's other bases wrong for the item.
    const withSolution = await bankRig({ item: () => goodItem() });
    try {
      assert.equal(itemsOfEntry(db(withSolution), entryByKey(db(withSolution), "cd", "binary-search")!.id).length, 0, "key_points is refused when the file has a solution: the item rests on it");
      assert.match([...writeFailures(db(withSolution)).values()][0]?.message ?? "", /basis: "key_points" does not fit/);
    } finally {
      withSolution.dispose();
    }
  } finally {
    r.dispose();
  }
});

test("a problem that needs a figure keeps its page as a picture that the writer, the judge and the screens read; a PDF's statement is shown as plain text", async () => {
  const bytes = await pdfOf([["Question 1. Use Figure 1 below. How many comparisons does finding node 7 take? $5 a step."], ["Figure 1 is drawn under this question."]]);
  const statement = "Question 1. Use Figure 1 below. How many comparisons does finding node 7 take? $5 a step.";
  const exam = { summary: "Your exam.", problems: [problem({ key: "fig-q1", statement, solution: null, summary: "Count comparisons from a figure.", needsFigure: true, figurePage: 1 })], solutions: [] };
  const bankItem = { origin: "bank", bank: "fig-q1", name: null, url: null, like: null, insight: "Notice that the list is sorted.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
  const r = await practiceRig(
    { file: () => exam, step2: (_s, _n, prompt) => goodStep2([...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string), { "binary-search": { rungs: [{ kind: "plain", items: [bankItem] }] } }) },
    { writer: true },
  );
  try {
    await giveFiles(r, "cd", [{ name: "Figure exam.pdf", read: async () => bytes }]);
    await r.files.idle();
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    await r.writer.idle();
    const entry = entryByKey(db(r), "cd", "binary-search")!;
    const item = waitingItem(db(r), entry.id)!;
    assert.match(item.content.figure ?? "", /^sources\/practice\/bank\/\d+\.jpg$/);
    assert.deepEqual([item.content.source?.plain, item.content.source?.where], [true, "page 1, Question 1"]);
    const seen = r.model.seen.at(-1)!;
    assert.deepEqual(seen.attachments.map((a) => a.mediaType), ["image/jpeg"], "the writer is given the page's picture");
    assert.match(seen.prompt, /A picture of the page that shows it is attached/);
    const screen = itemScreen(db(r), entry, item);
    assert.deepEqual([screen.hasFigure, screen.plainStatement], [true, true]);
    // The judge is given the figure too.
    const { runJudge } = await import("../src/core/practice/judge.ts");
    const outcome = await runJudge({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir } } as never, item.id, "reference_only");
    assert.ok(outcome.ok || /./.test(outcome.reason));
    const judgeCall = r.model.seen.at(-1)!;
    assert.deepEqual(judgeCall.attachments.map((a) => a.mediaType), ["image/jpeg"], "the judge reads the same figure");
  } finally {
    r.dispose();
  }
});

test("a PDF's problem is shown as plain text: its dollar signs, stars and line breaks are not Markdown", () => {
  assert.equal(plainMarkdown("It costs $50 plus $2 a unit.\n(a) Find the price.\n(b) Say why."), "It costs \\$50 plus \\$2 a unit.  \n(a) Find the price.  \n(b) Say why.");
  assert.equal(plainMarkdown("a_b * c [x] <y> #1 | `z`"), "a\\_b \\* c \\[x\\] \\<y\\> \\#1 \\| \\`z\\`");
  assert.equal(sourceLine({ title: "Exam", where: "page 3, Question 4", as: "itself", plain: true }), 'from "Exam", page 3, Question 4');
  assert.equal(sourceLine({ title: "Exam", where: "", as: "model", plain: false }), 'modelled on "Exam"');
});

// ---- Variants: a number is worked out by running code ----------------------------------------------------------------

const numericSpec = (over: Partial<ItemCheckContext["spec"]> = {}): ItemCheckContext["spec"] => ({ origin: "written", bank: null, name: null, url: null, like: "A variant with new numbers.", insight: "Notice the order.", varies: null, modelledOn: "exam-q1", workspace: "text_box", checks: ["answer_key"], ...over });
const ctxOf = (over: Partial<ItemCheckContext> = {}): ItemCheckContext => ({ spec: numericSpec(), readFrom: null, hasSourceSolution: false, codeLanguage: null, reads: new PageReads(), runs: undefined, ...over });
const out = (over: Answer = {}): ItemOutput => goodItem({ answerKey: ["11"], ...over }) as unknown as ItemOutput;
const problemsFor = (o: ItemOutput, c: ItemCheckContext): string => checkItemOutput(o, c).join(" | ");

test("a number's key is worked out by running code: the basis is accepted only when a clean run backs it, and the writer's own answer is not enough for a number when the tool is there", () => {
  const clean = new CodeRuns();
  clean.attempted = 1;
  clean.succeeded = 1;
  clean.lastLines.push("11");
  const failed = new CodeRuns();
  failed.attempted = 1;
  // With the tool and a clean run, the key rests on the run.
  assert.equal(problemsFor(out({ basis: "code_run" }), ctxOf({ runs: clean })), "");
  // A run that did not finish cleanly, or no run at all, cannot back it.
  assert.match(problemsFor(out({ basis: "code_run" }), ctxOf({ runs: failed })), /none of the code you ran/);
  assert.match(problemsFor(out({ basis: "code_run" }), ctxOf({ runs: new CodeRuns() })), /did not run any code/);
  // A number is something code can work out, so the writer's own answer is refused when the tool was offered.
  assert.match(problemsFor(out({ basis: "writer_answer" }), ctxOf({ runs: clean })), /the answer key is a number, a fraction, a quantity or a matrix of numbers, which code can work out/);
  // Without a checking container there is no run: the writer's own answer stands, shown as not checked.
  assert.equal(problemsFor(out({ basis: "writer_answer" }), ctxOf({ runs: undefined })), "");
  assert.match(problemsFor(out({ basis: "code_run" }), ctxOf({ runs: undefined })), /did not run any code/);
  // An answer that is not a number may rest on the writer's own answer even with the tool.
  assert.equal(problemsFor(out({ answerKey: ["the right pointer"], basis: "writer_answer" }), ctxOf({ runs: clean })), "");
  // By its kind, a fraction, a quantity or an ordered pair is worked out too; an expression is checked with SymPy but stays the writer's.
  assert.equal(calculableKey(["1/4"], "number"), true);
  assert.equal(calculableKey(["18 km/h"], "quantity"), true);
  assert.equal(calculableKey(["(2, 3)"], "values_in_order"), true);
  assert.equal(calculableKey(["x^2 + 2x"], "expression"), false);
  assert.equal(calculableKey(["2√3"], "number"), false);
  assert.equal(calculableKey(["about a thousand"], "number"), false);
  // A matrix of numbers is worked out by code too, whatever kind it is said to be; one with a letter in it, or with words around it, is not.
  assert.equal(calculableKey(["$\\begin{bmatrix} 3 & -2 \\\\ -1 & 5 \\end{bmatrix}$"], "text"), true);
  assert.equal(calculableKey(["\\left[\\begin{array}{rr|r} 1 & 1/2 & \\frac{3}{4} \\\\ 0 & 1 & -2 \\end{array}\\right]"], "text"), true);
  assert.equal(calculableKey(["$\\begin{bmatrix} a & 0 \\\\ 0 & 1 \\end{bmatrix}$"], "expression"), false);
  assert.equal(calculableKey(["$A = \\begin{bmatrix} 1 \\end{bmatrix}$"], "text"), false);
  // A served problem with the file's solution rests on that solution only.
  assert.match(problemsFor(out({ basis: "code_run" }), ctxOf({ hasSourceSolution: true, runs: clean })), /does not fit/);
  assert.equal(problemsFor(out({ basis: "source_solution" }), ctxOf({ hasSourceSolution: true, runs: clean })), "");
});

/** A fake Docker whose runs print what the test says and finish as it says. */
function fakeBox(result: { stdout: string; exitCode?: number }): CodeChecking {
  const runner = new FakeRunner((c) => (c.args[0] === "run" ? { stdout: result.stdout, exitCode: result.exitCode ?? 0 } : undefined));
  const offer: CodeOffer = { docker: new DockerCli(runner, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc", base: "python:3.13-slim", libraries: [] }] };
  return { offerFor: async () => offer, engine: async () => "running" };
}

test("a variant of a bank problem is written like any item: its new number comes from a run, and shows as checked only when the run was clean", async () => {
  const keyed = (): Answer => goodItem({ statement: "A sorted list holds 4,000 numbers. At most how many comparisons does a halving search need? Give the number.", answerKey: ["12"], basis: "code_run" });
  const spec = (r: PracticeRig) => {
    const e = entryByKey(db(r), "cd", "two-pointers")!;
    db(r).prepare("UPDATE practice_rungs SET items = ? WHERE entry_id = ?").run(JSON.stringify([{ origin: "written", bank: null, name: null, url: null, like: "A variant of the bank problem with a longer list.", insight: "Notice the order.", varies: null, modelledOn: "exam-q1", workspace: "text_box", checks: ["answer_key"] }]), e.id);
    db(r).prepare("UPDATE practice_items SET state = 'withdrawn' WHERE entry_id = ? AND state IN ('written', 'served', 'started')").run(e.id);
    return e.id;
  };
  // A clean run: the item is kept, resting on the run, with the file named as the model.
  const clean = await writtenRig(
    {
      file: () => goodExam(),
      itemTools: async (call, prompt) => {
        if (prompt.includes("Two pointers")) assert.equal((await call("run_code", { language: "python", code: "import math\nprint(math.ceil(math.log2(4001)))" })).isError, false);
      },
      item: (title) => (title === "Two pointers" ? keyed() : goodItem()),
    },
    { codeChecking: fakeBox({ stdout: "12\n" }) },
  );
  try {
    // The bank problem the variant is modelled on.
    await takeText(clean, "Search exam 2024.txt", EXAM);
    await clean.files.idle();
    const id = spec(clean);
    const opened = await clean.writer.openItem(id);
    assert.ok(opened.ok, opened.ok ? "" : opened.message);
    const item = waitingItem(db(clean), id)!;
    assert.deepEqual([item.basis, item.referenceBy, item.content.answerKey], ["code_run", "app", ["12"]]);
    assert.deepEqual([item.content.source?.as, item.content.source?.where], ["model", "Question 1"], "the file is named as the model, not as the problem's source");
    assert.equal(item.content.figure, undefined);
    assert.match(clean.model.seen.at(-1)?.prompt ?? "", /It is modelled on the bank problem exam-q1: write a new problem and its own solution\./);
    assert.match(clean.model.seen.at(-1)?.prompt ?? "", /A PROBLEM OF THE PROBLEM BANK \[exam-q1\]/);
  } finally {
    clean.dispose();
  }
  // A run that failed: "worked out by code" is refused, the writer's own answer is refused for a number, and the item is not written.
  const failed = await writtenRig(
    {
      file: () => goodExam(),
      itemTools: async (call, prompt) => {
        if (prompt.includes("Two pointers")) await call("run_code", { language: "python", code: "raise SystemExit(1)" });
      },
      item: (title) => (title === "Two pointers" ? keyed() : goodItem()),
    },
    { codeChecking: fakeBox({ stdout: "", exitCode: 1 }) },
  );
  try {
    await takeText(failed, "Search exam 2024.txt", EXAM);
    await failed.files.idle();
    const id = spec(failed);
    const opened = await failed.writer.openItem(id);
    assert.equal(opened.ok, false);
    assert.match(!opened.ok ? opened.message : "", /none of the code you ran/);
    assert.equal(waitingItem(db(failed), id), null);
  } finally {
    failed.dispose();
  }
  // No checking container: the writer's own answer is kept and shown as not checked.
  const none = await writtenRig({ file: () => goodExam(), item: (title) => (title === "Two pointers" ? goodItem({ answerKey: ["12"], basis: "writer_answer" }) : goodItem()) }, { codeChecking: { offerFor: async () => null, engine: async () => "stopped" } });
  try {
    await takeText(none, "Search exam 2024.txt", EXAM);
    await none.files.idle();
    const id = spec(none);
    const opened = await none.writer.openItem(id);
    assert.ok(opened.ok, opened.ok ? "" : opened.message);
    const item = waitingItem(db(none), id)!;
    assert.equal(item.basis, "writer_answer");
    const screen = resultView(db(none), insertAttempt(db(none), { itemId: item.id, entryId: id, studyDay: "2026-11-24", phase: "climbing", rung: 1, recallBefore: null, score: null, verdict: "Not yet", countedAs: "miss", movedFsrs: false, rating: null, memoryBefore: null, rungAfter: 1, phaseAfter: "climbing" }))!;
    assert.equal(screen.basis, "the writer's answer, not checked");
  } finally {
    none.dispose();
  }
});

test("a variant after a miss on a bank problem follows the same path: a written problem modelled on it, with the file named as the model", async () => {
  const r = await bankRig({
    item: (_t, _n, prompt) => (prompt.includes("It is a VARIANT") ? goodItem({ statement: "A sorted list holds 5,000 names. At most how many comparisons does a halving search need? Say why." }) : goodItem({ basis: "source_solution" })),
  });
  try {
    const entry = entryByKey(db(r), "cd", "binary-search")!;
    const first = waitingItem(db(r), entry.id)!;
    assert.equal(first.content.statement, Q1);
    recordResult({ db: db(r), clock: () => r.f.now.value }, { itemId: first.id, outcome: "miss" });
    r.writer.afterResult(entry.id);
    await r.writer.idle();
    const next = waitingItem(db(r), entry.id)!;
    assert.deepEqual([next.kind, next.spec.origin, next.spec.modelledOn, next.content.source?.as], ["variant", "written", "exam-q1", "model"]);
    assert.notEqual(next.content.statement, Q1, "a variant is a new problem, never a copy");
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /It is a VARIANT/);
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /A PROBLEM OF THE PROBLEM BANK \[exam-q1\]/);
  } finally {
    r.dispose();
  }
});

test("the files that hold problems are listed with where each problem is from; a file read after the plan is flagged, and the settings offer Plan practice again", async () => {
  const r = await practiceRig({ file: () => goodExam() });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    await r.files.idle();
    r.planner.setUp("cd");
    await r.planner.idle();
    const viewOf = () => practiceView(db(r), { refining: () => false }).subjects.find((s) => s.subject === "cd")!;
    assert.deepEqual([viewOf().files.map((f) => f.afterPlan), viewOf().settings.changed], [[false], false]);
    // A second file is read after the plan was made: the plan has not seen it.
    r.f.now.value = new Date(r.f.now.value.getTime() + 60_000);
    await takeText(r, "Search exam 2025.txt", EXAM.replace("Search exam 2024", "Search exam 2025"));
    await r.files.idle();
    const view = viewOf();
    assert.deepEqual(view.files.map((f) => [f.title, f.status, f.afterPlan]), [["Search exam 2024", "read", false], ["Search exam 2025", "read", true]]);
    assert.deepEqual(bankOfFile(db(r), "cd", fileSourcesOf(db(r), "cd")[1]!.id).map((b) => b.key), ["exam-q1-2", "exam-q2-2", "exam-q3-2"], "a key the bank already has gets a number");
    assert.equal(view.settings.changed, true, "the settings offer Plan practice again");
    assert.deepEqual(view.files[0]?.problems[0], { key: "exam-q1", title: "How many comparisons", where: "Question 1", skills: ["Binary search"], difficulty: 2, hasSolution: true, needsFigure: false, figureKept: false });
    assert.equal(bankOf(db(r), "cd").every((b) => b.url === null), true, "a problem of a file has no web address");
  } finally {
    r.dispose();
  }
});

test("the file list keeps each file's problems in order and follows the concepts the course still holds", async () => {
  const r = await practiceRig({ file: () => goodExam() });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    await r.files.idle();
    await takeText(r, "Search exam 2025.txt", EXAM.replace("2024", "2025"));
    await r.files.idle();
    const files = () => practiceView(db(r)).subjects.find((s) => s.subject === "cd")!.files;
    assert.deepEqual(files().map((f) => f.problems.map((p) => p.key)), [
      ["exam-q1", "exam-q2", "exam-q3"],
      ["exam-q1-2", "exam-q2-2", "exam-q3-2"],
    ]);
    db(r).prepare("INSERT INTO practice_problem_notes (problem_id, note_id) SELECT id, 'cd-01' FROM practice_bank WHERE key = 'exam-q1'").run();
    assert.deepEqual(files()[0]?.problems[0]?.skills, ["Binary search", "Hash map"]);
    db(r).prepare("UPDATE plan_concepts SET status = 'dropped' WHERE note_id = 'cd-01'").run();
    assert.deepEqual(files()[0]?.problems[0]?.skills, ["Binary search"]);
  } finally {
    r.dispose();
  }
});

test("the app's start shows a read that was cut off as stopped", async () => {
  const r = await practiceRig({ file: () => goodExam() });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    await r.files.idle();
    const [file] = fileSourcesOf(db(r), "cd");
    db(r).prepare("UPDATE practice_sources SET read_status = 'reading' WHERE id = ?").run(file!.id);
    assert.equal(r.files.busy("cd"), true);
    r.files.start();
    const after = fileSourcesOf(db(r), "cd")[0]!;
    assert.deepEqual([after.status, after.note], ["failed", "The app was closed while this file was being read, so it stopped."]);
    assert.equal(r.files.busy("cd"), false);
  } finally {
    r.dispose();
  }
});

test("a problem found on a site may not take the key of a problem of the learner's files", async () => {
  const reads = new PageReads();
  reads.note("https://leetcode.example/problems", false);
  reads.note("https://docs.example/list", true);
  const answer = goodStep1({ bank: [{ key: "exam-q1", source: "https://leetcode.example/problems", title: "Two Sum", url: "https://leetcode.example/problems/two-sum", summary: "Find two numbers that add up to a target.", needs: ["two-pointers"], practises: ["two-pointers"], otherWays: [], beyond: null, difficulty: 1, needsFigure: false }] });
  const ctx = {
    applyKeys: ["binary-search", "two-pointers"],
    conceptKeys: new Set(["hash-map", "binary-search", "two-pointers"]),
    allowed: { outsideSites: true, codeBox: false, paper: true, microphone: true, languages: [] },
    userLinks: [],
    reads,
  };
  assert.deepEqual(step1Problems(answer as never, ctx), []);
  assert.match(step1Problems(answer as never, { ...ctx, fileKeys: new Set(["exam-q1"]) }).join(" | "), /already a problem of the learner's own files/);
});

// ---- What the user sees ---------------------------------------------------------------------------------------------

test("the yes page shows each file with its problems and where they are from, a Read again for a failed read, and a tick box", async () => {
  const renderer = await startRenderer();
  const { PracticeCard } = await renderer.load<{ PracticeCard: ComponentType<{ practice: SubjectPracticeView }> }>("src/renderer/practice/PracticeCard.tsx");
  const { setFolds } = await renderer.load<{ setFolds: (ids: readonly string[], open: boolean) => void }>("src/renderer/Fold.tsx");
  const r = await practiceRig({ file: (name) => (name === "Search exam 2024.txt" ? goodExam() : "error") });
  try {
    await takeText(r, "Search exam 2024.txt", EXAM);
    await takeText(r, "Broken scan.txt", "A scan that the reading call could not make sense of at all, however it tries.");
    await r.files.idle();
    r.planner.setUp("cd");
    await r.planner.idle();
    const [exam] = fileSourcesOf(db(r), "cd");
    const view = (): SubjectPracticeView => practiceView(db(r), { refining: () => false }).subjects.find((s) => s.subject === "cd")!;
    // A file's row expands onto its problems.
    const folds = [`practice-yes/cd/file/${exam!.id}`];
    setFolds(folds, true);
    try {
      const page = renderer.html(createElement(PracticeCard, { practice: view() }));
      // The Files tab: a row for each file with how many problems it gave, and under it a row for each problem with its place.
      assert.match(page, /Files<span class="plan-count">\(2\)<\/span><span class="plan-tab-failed">failed<\/span>/);
      assert.match(page, /Search exam 2024\.txt<\/span><span class="plan-count">\(3\)/);
      assert.match(page, /Which pointer moves[\s\S]*?<td class="plan-words-cell">Question 2<\/td>/);
      // What else is true of a problem is the note at its name.
      assert.match(page, /The file has its solution\./);
      assert.match(page, /The file has no solution for it, so the app writes one\./);
      assert.match(page, /Its figure could not be kept, so it is only a model for new problems\./);
      assert.match(page, />Reading stopped</);
      assert.match(page, /Reading this file did not work out/);
      assert.match(page, />Read again</);
      assert.doesNotMatch(page, /Read all again/);
      await takeText(r, "Another scan.txt", "Another unreadable scan with no clear questions or solutions.");
      await r.files.idle();
      assert.match(renderer.html(createElement(PracticeCard, { practice: view() })), />Read all again</);
      assert.deepEqual(r.files.readAllAgain("cd"), { ok: true });
      assert.deepEqual(view().files.map((file) => file.status), ["read", "waiting", "waiting"]);
      await r.files.idle();
      // The file's row has the box that leaves its problems out.
      assert.match(page, /aria-label="Use the problems of Search exam 2024\.txt"[^>]*checked=""/);
    } finally {
      setFolds(folds, false);
    }
  } finally {
    r.dispose();
    await renderer.close();
  }
});
