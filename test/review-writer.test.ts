// Review's question writer (milestone 2a, step 1): the question format's additions and grading, the
// writer's input and brief, the checks, the store, and the test-run script's core. Model calls are
// faked, as in milestone 1's tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { resolveSetting, saveSetting } from "../src/core/calls/settings.ts";
import { NoteStore, modelWriter } from "../src/core/notes/store.ts";
import { insertConcept } from "../src/core/librarian/state.ts";
import { setSummariesOfLinkedNotes, summariesOfLinkedNotes } from "../src/core/options.ts";
import { codexSchema } from "../src/core/calls/codex-schema.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { checkReviewQuestion, lessonContextOf, reviewQuestionSchema, reviewQuestionShape, writeReviewQuestion, type WrittenQuestion } from "../src/core/review/questions.ts";
import { REVIEW_WRITER_BRIEF, reviewWriterPrompt } from "../src/core/review/writer-brief.ts";
import { noteSummary } from "../src/core/review/note-summary.ts";
import { describePastQuestion } from "../src/core/review/past.ts";
import { currentReviewQuestion, reviewQuestionRow } from "../src/core/review/question-store.ts";
import { writeAndKeepQuestion } from "../src/core/review/question-service.ts";
import { gatherWriterInput } from "../src/core/review/writer-input.ts";
import { assertWorkingCopy, copyStudyFolder, parseRunFile, runReviewWriterTest } from "../src/core/review/writer-run.ts";
import { gradeResponse, isResponseFor, questionsOf, rightResponse, visibleBlockCount, type Lesson, type Question } from "../src/shared/lesson.ts";
import type { ReviewWriterInput, WriterNote } from "../src/shared/review.ts";
import type { PlanConcept } from "../src/shared/courses.ts";
import type { NoteDraft } from "../src/shared/notes.ts";
import type { ClaimsFile } from "../src/shared/claims.ts";
import { questionFigures } from "../src/shared/figures.ts";
import { model, picture, rig } from "./helpers/figures-rig.ts";
import { sourcePath } from "../src/core/notes/paths.ts";
import { answers as codexAnswers, fakeCodex } from "./helpers/fake-codex.ts";
import { assistantText, fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { CLAIMS, SOURCE_TEXT } from "./helpers/lesson-fixtures.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";

// ---- The question format: a saved milestone 1 lesson still opens and grades ----------------

/** A lesson as milestone 1 saved it: no kind label, no lure kinds, no other orders, no match, no heading levels or roles. */
const SAVED_LESSON = {
  conceptId: "cd-05",
  conceptTitle: "Binary search",
  subject: "Coding",
  win: "You will be able to say how binary search narrows a sorted array.",
  goalLine: null,
  taught: "Told as guessing a number.",
  blocks: [
    { kind: "text", text: "Binary search finds a value in a sorted array.", source: { type: "note", refs: [{ note: "cd-05", claim: "c1" }] } },
    {
      kind: "question",
      question: {
        id: "q1",
        stem: "What must be true of the array?",
        source: { type: "note", refs: [{ note: "cd-05", claim: "c1" }] },
        explanation: "It must be sorted.",
        body: {
          format: "pick",
          options: [
            { id: "o2", text: "It has no repeats", right: false, feedback: "No." },
            { id: "o1", text: "It is sorted", right: true, feedback: "Yes." },
          ],
        },
      },
    },
    {
      kind: "question",
      question: {
        id: "q2",
        stem: "Which are true?",
        source: { type: "note-text", note: "cd-05" },
        explanation: "Halving, middle.",
        body: {
          format: "select_all",
          items: [
            { id: "i1", text: "It halves the range", in: true, why: "Yes." },
            { id: "i2", text: "It visits every item", in: false, why: "No." },
          ],
        },
      },
    },
    {
      kind: "question",
      question: {
        id: "q3",
        stem: "Order the steps.",
        source: { type: "computed", how: "by hand" },
        explanation: "Look, compare, discard.",
        body: {
          format: "order",
          pieces: [
            { id: "p2", text: "Compare" },
            { id: "p3", text: "Discard" },
            { id: "p1", text: "Look" },
          ],
          key: ["p1", "p2", "p3"],
          feedback: { right: "Yes.", wrong: "Look first." },
        },
      },
    },
  ],
  citations: {},
} as unknown as Lesson;

test("a lesson saved in milestone 1 still opens and grades: right, wrong and \"I don't know\" answers on every old format", () => {
  const [pick, selectAll, order] = questionsOf(SAVED_LESSON) as [Question, Question, Question];
  assert.deepEqual(gradeResponse(pick, { kind: "pick", choice: "o1" }), { correct: true, idk: false });
  assert.deepEqual(gradeResponse(pick, { kind: "pick", choice: "o2" }), { correct: false, idk: false });
  assert.deepEqual(gradeResponse(pick, { kind: "idk" }), { correct: false, idk: true });
  assert.equal(gradeResponse(selectAll, { kind: "select_all", chosen: ["i1"] }).correct, true);
  assert.equal(gradeResponse(selectAll, { kind: "select_all", chosen: ["i1", "i2"] }).correct, false);
  // An order with no list of other orders has only its key.
  assert.equal(gradeResponse(order, { kind: "order", order: ["p1", "p2", "p3"] }).correct, true);
  assert.equal(gradeResponse(order, { kind: "order", order: ["p1", "p3", "p2"] }).correct, false);
  assert.ok(isResponseFor(order, { kind: "order", order: ["p3", "p2", "p1"] }));
  assert.ok(!isResponseFor(pick, { kind: "match", pairs: {} }));
  // The page logic that reads a lesson is unchanged by the new fields.
  assert.equal(visibleBlockCount(SAVED_LESSON.blocks, {}), 2);
  for (const q of questionsOf(SAVED_LESSON)) assert.equal(gradeResponse(q, rightResponse(q)).correct, true);
});

test("an order may list other valid orders, and a match is graded one to one", () => {
  const order: Question = {
    id: "q1",
    stem: "s",
    source: { type: "computed", how: "x" },
    explanation: "e",
    body: { format: "order", pieces: [{ id: "p1", text: "a" }, { id: "p2", text: "b" }, { id: "p3", text: "c" }], key: ["p1", "p2", "p3"], otherOrders: [["p2", "p1", "p3"]], feedback: { right: "r", wrong: "w" } },
  };
  assert.ok(gradeResponse(order, { kind: "order", order: ["p2", "p1", "p3"] }).correct, "an other valid order passes");
  assert.ok(!gradeResponse(order, { kind: "order", order: ["p3", "p2", "p1"] }).correct);

  const match: Question = {
    id: "q2",
    stem: "s",
    source: { type: "computed", how: "x" },
    explanation: "e",
    body: {
      format: "match",
      left: [{ id: "l1", text: "array" }, { id: "l2", text: "hash map" }, { id: "l3", text: "linked list" }],
      right: [{ id: "r2", text: "O(1) on average" }, { id: "r3", text: "O(n) to find" }, { id: "r1", text: "O(1) by position" }],
      key: { l1: "r1", l2: "r2", l3: "r3" },
      feedback: { right: "r", wrong: "w" },
    },
  };
  assert.ok(gradeResponse(match, { kind: "match", pairs: { l1: "r1", l2: "r2", l3: "r3" } }).correct);
  assert.ok(!gradeResponse(match, { kind: "match", pairs: { l1: "r2", l2: "r1", l3: "r3" } }).correct, "two swapped is a miss");
  assert.ok(!gradeResponse(match, { kind: "match", pairs: { l1: "r1", l2: "r1", l3: "r3" } }).correct, "one right item used twice is a miss");
  assert.ok(gradeResponse(match, { kind: "idk" }).idk);
  assert.ok(isResponseFor(match, { kind: "match", pairs: { l1: "r1", l2: "r1", l3: "r3" } }), "a response that names real items is gradable");
  assert.ok(!isResponseFor(match, { kind: "match", pairs: { l1: "r1", l2: "r2" } }), "an item left unpaired is not a response");
  assert.ok(!isResponseFor(match, { kind: "match", pairs: { l1: "r1", l2: "r2", l3: "nope" } }));
  assert.deepEqual(rightResponse(match), { kind: "match", pairs: { l1: "r1", l2: "r2", l3: "r3" } });
});

// ---- Fixtures -----------------------------------------------------------------------------

const NOW = new Date("2026-11-29T20:15:00Z");

const CLAIMS_05 = CLAIMS["cd-05"] as ClaimsFile;
const BODY_05 =
  "Binary search finds a value in a sorted array.⟦c1⟧ Each step halves the range.⟦c2⟧ It is always the fastest search.⟦c3⟧ So it takes few steps.⟦c4⟧ A range of 1024 items takes about 10 halvings.⟦c5⟧\n\nRelated: [array](cd-01), [hash map](cd-02), cd-07.";
const BODY_02 =
  "A hash map stores pairs of a key and a value.⟦c1⟧ A lookup takes one step on average.⟦c2⟧\n\n**Why it matters.** It makes lookups fast.\n\n**Traps.**\n- Calling a lookup always constant. Correction: it is constant on average.⟦c1⟧\n\n**Related.** [array](cd-01).";

const draft = (id: string, title: string, over: Partial<NoteDraft> = {}): NoteDraft => ({
  id,
  title,
  subject: "Coding",
  terms: [title.toLowerCase()],
  prerequisites: [],
  followsFrom: [],
  kindOf: null,
  sources: [{ id: "web-01", kind: "web" }],
  body: `Text of ${id}.`,
  ...over,
});

interface Fixture {
  study: ReturnType<typeof tempStudy>;
  store: NoteStore;
}

/** cd-05 (the concept) builds on cd-01 and links to cd-02 (written) and cd-07 (a shell in the plan); cd-02's c2 is disputed. */
async function fixture(): Promise<Fixture> {
  const study = tempStudy();
  const store = await NoteStore.open(study.dir, study.db, () => NOW);
  writeFileSync(sourcePath(study.dir, "web-01"), SOURCE_TEXT, "utf8");
  const by = modelWriter({ model: "test", effort: "none" });
  const put = async (d: NoteDraft, claims: ClaimsFile): Promise<void> => void (await store.write({ draft: d, by, what: `Add ${d.id}`, why: "test", claims }));
  await put(draft("cd-01", "Array", { body: "An array keeps its items one after another in memory.⟦c1⟧" }), CLAIMS["cd-01"] as ClaimsFile);
  await put(draft("cd-02", "Hash map", { prerequisites: ["cd-01"], body: BODY_02 }), {
    claims: [
      { id: "c1", basis: { kind: "quote", source: "web-01", quote: "An array keeps its items one after another in memory." }, status: "cited" },
      { id: "c2", basis: { kind: "reasoned", from: ["c1"] }, status: "disputed" },
    ],
  });
  await put(draft("cd-05", "Binary search", { prerequisites: ["cd-01"], body: BODY_05 }), CLAIMS_05);
  const entry: PlanConcept = { key: "bit-tricks", title: "Bit tricks", idea: "Using bit operations to do small jobs quickly.", terms: ["bit tricks"], kind: "idea", depth: "Understand", depthReason: "r", prerequisites: [], kindOf: null, existingNote: null, passages: [] };
  study.db.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Coding', 'taught', 1, ?)").run(NOW.toISOString());
  insertConcept(study.db, { subject: "cd", key: "bit-tricks", noteId: "cd-07", position: 7, title: "Bit tricks", depth: "Understand", depthReason: "r", entry, status: "shell" }, NOW);
  insertConcept(study.db, { subject: "cd", key: "binary-search", noteId: "cd-05", position: 5, title: "Binary search", depth: "Recognize", depthReason: "r", entry: { ...entry, key: "binary-search", title: "Binary search", idea: "i" }, status: "done" }, NOW);
  study.db.prepare("INSERT INTO learner (id, about_me, created_at) VALUES (1, 'I code in Python.', ?)").run(NOW.toISOString());
  study.db.prepare("UPDATE subjects SET purpose = 'I want to pass the interview.' WHERE code = 'cd'").run();
  return { study, store };
}

const note = (id: string, title: string, body: string, claims: ClaimsFile): WriterNote => ({ id, title, subject: "Coding", terms: [title.toLowerCase()], prerequisites: [], body, sources: [{ id: "web-01", kind: "web" }], claims });

/** A writer input built by hand, with no database. */
function plainInput(over: Partial<ReviewWriterInput> = {}): ReviewWriterInput {
  return {
    concept: note("cd-05", "Binary search", BODY_05, CLAIMS_05),
    depth: "Recognize",
    prerequisites: [note("cd-01", "Array", "An array keeps its items one after another in memory.⟦c1⟧", CLAIMS["cd-01"] as ClaimsFile)],
    linkedFull: [],
    linkedSummaries: [],
    linkedShells: [],
    history: [],
    aboutMe: "I code in Python.",
    goal: "Pass the interview",
    ...over,
  };
}

const note05 = (claim: string) => ({ type: "note" as const, refs: [{ note: "cd-05", claim }] });

/** A question the writer might give that passes every check. */
function goodQuestion(over: Partial<WrittenQuestion> = {}): WrittenQuestion {
  return {
    kind: "say what it is",
    stem: "What must be true of the array for binary search to work?",
    source: note05("c1"),
    explanation: "The array must be sorted: the middle item only tells you which half holds the value if the items are in order.",
    answer: {
      format: "pick",
      options: [
        { text: "It is sorted", right: true, feedback: "Right: the order is what lets you throw half away." },
        { text: "It has no repeated items", right: false, lure: "misconception", error: "Thinking repeats break the halving.", feedback: "Repeats do not stop it; order does matter." },
        { text: "Its length is a power of two", right: false, lure: "dropped_condition", error: "Taking the neat example for a rule.", feedback: "Any length works." },
      ],
    },
    ...over,
  };
}

/** A fake Claude that gives these answers in turn, going on to the next when the call layer refuses one. */
function scripted(outputs: readonly unknown[]) {
  const queue = [...outputs];
  return fakeQuery(async ({ callTool }) => {
    while (queue.length > 0) {
      const reply = await callTool(queue.shift() as Record<string, unknown>);
      if (!reply.isError) break;
    }
    return [assistantText("done"), resultOk({ "claude-opus-5-5": { inputTokens: 900, outputTokens: 600, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
  });
}

// ---- The writer's brief and input ---------------------------------------------------------

test("the brief and the request carry the design's own lines, keep the history and the assessment out of the sources, and take disputed claims out", () => {
  assert.ok(REVIEW_WRITER_BRIEF.includes("Do not write a near-copy of the last questions."));
  assert.ok(REVIEW_WRITER_BRIEF.includes("Never change format only for variety."));
  assert.ok(REVIEW_WRITER_BRIEF.includes("The setting, examples and wrong options need no citation; the reason the key is right does."));
  assert.ok(REVIEW_WRITER_BRIEF.includes("A fact the note marks as disputed is never asked."));
  // A question's size: the time, no tools, head arithmetic, and the word target.
  assert.ok(REVIEW_WRITER_BRIEF.includes("A question never needs more than two minutes."));
  assert.ok(REVIEW_WRITER_BRIEF.includes("never needs a calculator, paper or a spreadsheet"));
  assert.ok(REVIEW_WRITER_BRIEF.includes("at most three easy steps on round numbers"));
  assert.ok(REVIEW_WRITER_BRIEF.includes("aim for about 120 words across the stem and the options together"));
  assert.ok(REVIEW_WRITER_BRIEF.includes("never write more than 180"));
  assert.ok(REVIEW_WRITER_BRIEF.includes("The stem and the options together are at most 180 words."));
  assert.ok(REVIEW_WRITER_BRIEF.includes("In a pick, aim for 4 options."));

  const past = describePastQuestion(
    { id: "q1", stem: "Which is sorted?", source: { type: "computed", how: "x" }, explanation: "e", kind: "tell it from a look-alike", body: { format: "pick", options: [{ id: "o1", text: "Sorted", right: true, feedback: "f" }, { id: "o2", text: "Shuffled", right: false, feedback: "f", lure: "look_alike", error: "mix-up" }] } },
    { kind: "pick", choice: "o2" },
    "2026-11-25",
  );
  assert.equal(past.grade, "wrong");
  assert.equal(past.given, "Shuffled");
  const prompt = reviewWriterPrompt(
    plainInput({
      history: [past, { ...past, grade: "idk", given: null, stem: "Another?" }],
      assessment: { date: "2026-11-26", text: "Mixes up order with speed." },
      linkedSummaries: [{ id: "cd-02", title: "Hash map", mainStatement: "A hash map stores pairs.", traps: "**Traps.** Always constant. Correction: on average." }],
      linkedShells: [{ id: "cd-07", title: "Bit tricks", idea: "Using bit operations." }],
    }),
  );
  assert.match(prompt, /What the last conversation on this concept found \(2026-11-26\)\. Not a source of facts\./);
  assert.match(prompt, /answered wrongly/);
  assert.match(prompt, /the user pressed "I don't know"/);
  assert.match(prompt, /The user gave: Shuffled/);
  assert.match(prompt, /Shuffled \(wrong, look_alike: mix-up\)/);
  assert.match(prompt, /A NEARBY NOTE, SHORT \(not citable\): Hash map/);
  assert.match(prompt, /A NEARBY CONCEPT whose note is not written yet/);
  assert.match(prompt, /Binary search finds a value in a sorted array\.⟦c1⟧/);
  assert.doesNotMatch(prompt, /always the fastest search/, "the disputed claim is never shown");
  assert.match(prompt, /About me \(the user's words\): I code in Python\./);
  // Just out of its lesson: the lesson's win and "taught" line, and its practice where the history would stand.
  const fresh = reviewWriterPrompt(plainInput({ justTaught: { win: "You will be able to narrow a sorted array.", taught: "Told as guessing a number.", practice: [past] } }));
  assert.match(fresh, /THE CONCEPT'S FINISHED LESSON[^\n]*\nIts win: You will be able to narrow a sorted array\.\nHow it taught the concept: Told as guessing a number\./);
  assert.match(fresh, /THE LESSON'S PRACTICE QUESTIONS/);
  // Later, with a Review history: the win and "taught" line stay, the lesson's practice gives way to the history.
  const later = reviewWriterPrompt(plainInput({ history: [past], justTaught: { win: "You will be able to narrow a sorted array.", taught: "Told as guessing a number.", practice: [] } }));
  assert.match(later, /How it taught the concept: Told as guessing a number\.[\s\S]*THE USER'S LAST QUESTIONS ON THIS CONCEPT/);
  assert.doesNotMatch(later, /THE LESSON'S PRACTICE QUESTIONS/);
  assert.match(reviewWriterPrompt(plainInput()), /The user has no earlier questions on this concept\./);
  assert.match(reviewWriterPrompt(plainInput({ aboutMe: "", goal: "" })), /About me: the user has not written it yet\.[\s\S]*What they want from the course: the user has not written it\./);
});

test("the writer's input is gathered from the database and the notes: prerequisites and links in full, a shell from its plan entry, the lesson's practice, About me and what is wanted from the course", async () => {
  const f = await fixture();
  try {
    // A finished lesson on cd-05, with one practice question answered wrongly.
    const lesson = JSON.parse(JSON.stringify(SAVED_LESSON)) as Lesson;
    f.study.db
      .prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, answers, finished_study_day) VALUES ('cd-05', 'h', ?, '2026-11-25', '{}', ?, 'finished', ?, '2026-11-25')")
      .run(NOW.toISOString(), JSON.stringify(lesson), JSON.stringify({ q1: { kind: "pick", choice: "o2" }, q2: { kind: "idk" } }));
    const input = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05", { assessment: { date: "2026-11-26", text: "Found a gap." } });
    assert.ok(input !== null);
    assert.equal(input.concept.id, "cd-05");
    assert.equal(input.depth, "Recognize", "the depth comes from the course plan");
    assert.deepEqual(input.prerequisites.map((n) => n.id), ["cd-01"]);
    assert.deepEqual(input.linkedFull.map((n) => n.id), ["cd-02"]);
    assert.deepEqual(input.linkedSummaries, []);
    assert.deepEqual(input.linkedShells, [{ id: "cd-07", title: "Bit tricks", idea: "Using bit operations to do small jobs quickly." }]);
    assert.deepEqual(input.history, []);
    assert.equal(input.justTaught?.taught, "Told as guessing a number.");
    assert.equal(input.justTaught?.win, "You will be able to say how binary search narrows a sorted array.");
    assert.deepEqual(input.justTaught?.practice.map((p) => [p.stem, p.grade, p.given]), [["What must be true of the array?", "wrong", "It has no repeats"], ["Which are true?", "idk", null], ["Order the steps.", "wrong", null]]);
    assert.equal(input.assessment?.text, "Found a gap.");
    assert.equal(input.aboutMe, "I code in Python.");
    assert.match(input.goal, /^[^:]+: I want to pass the interview\.$/);

    // With a Review history, the lesson's win and "taught" line are still given, its practice is not.
    const history = [describePastQuestion(questionsOf(lesson)[0] as Question, { kind: "pick", choice: "o1" }, "2026-11-27")];
    const later = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05", { history });
    assert.equal(later?.history.length, 1);
    assert.equal(later?.justTaught?.taught, "Told as guessing a number.");
    assert.deepEqual(later?.justTaught?.practice, []);

    // A lesson written for a lower depth than the course plans now give keeps Review at the depth it taught.
    f.study.db.prepare("UPDATE lessons SET depth = 'Reference' WHERE note_id = 'cd-05'").run();
    assert.equal(gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05")?.depth, "Reference");
    f.study.db.prepare("UPDATE lessons SET depth = 'Apply' WHERE note_id = 'cd-05'").run();
    assert.equal(gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05")?.depth, "Recognize", "a deeper lesson leaves the plan's depth");
    f.study.db.prepare("UPDATE lessons SET depth = NULL WHERE note_id = 'cd-05'").run();

    // "Summaries of linked notes" on: other linked notes come short, prerequisites stay in full.
    assert.equal(summariesOfLinkedNotes(f.study.db), false, "off by default");
    setSummariesOfLinkedNotes(f.study.db, true);
    const short = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05");
    assert.deepEqual(short?.prerequisites.map((n) => n.id), ["cd-01"]);
    assert.deepEqual(short?.linkedFull, []);
    assert.equal(short?.linkedSummaries[0]?.title, "Hash map");
    assert.equal(short?.linkedSummaries[0]?.mainStatement, "A hash map stores pairs of a key and a value.");
    assert.match(short?.linkedSummaries[0]?.traps ?? "", /Calling a lookup always constant/);

    // A note with no claims file is not ready: nothing is gathered.
    assert.equal(gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-99"), null);
  } finally {
    f.study.dispose();
  }
});

test("the writer reads only the first try of a lesson's question: a right later try still counts as a miss", async () => {
  const f = await fixture();
  try {
    f.study.db
      .prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, answers, finished_study_day) VALUES ('cd-05', 'h', ?, '2026-11-25', '{}', ?, 'finished', ?, '2026-11-25')")
      .run(NOW.toISOString(), JSON.stringify(SAVED_LESSON), JSON.stringify({ q1: { kind: "pick", choice: "o2", later: [{ kind: "pick", choice: "o1" }] }, q2: { kind: "idk" } }));
    const input = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05");
    const first = input?.justTaught?.practice[0];
    assert.deepEqual([first?.grade, first?.given], ["wrong", "It has no repeats"]);
  } finally {
    f.study.dispose();
  }
});

test("a note's summary is its first paragraph and its traps line, with no anchors and no disputed claim", () => {
  const n = note("cd-02", "Hash map", BODY_02, { claims: [{ id: "c1", basis: { kind: "computed", detail: "x" }, status: "cited" }, { id: "c2", basis: { kind: "computed", detail: "x" }, status: "disputed" }] });
  const s = noteSummary(n);
  assert.equal(s.mainStatement, "A hash map stores pairs of a key and a value.", "the disputed second sentence is gone");
  assert.match(s.traps ?? "", /^\*\*Traps\.\*\*/);
  assert.doesNotMatch(s.traps ?? "", /Related|Why it matters/);
  assert.equal(noteSummary(note("x-01", "T", "Only a paragraph.", { claims: [] })).traps, null);
});

// ---- What the user has learned ---------------------------------------------------------------

test("the writer is told which of the course's ideas are learned and which are not, reads the lesson the user read, and is told when there was none", async () => {
  const f = await fixture();
  try {
    const gather = (): ReviewWriterInput => {
      const input = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05");
      assert.ok(input !== null);
      return input;
    };
    // Marked as studied before: no lesson, and nothing shows that the user ever read the note.
    f.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES ('cd-05', ?, '2026-11-25', 'studied')").run(NOW.toISOString());
    const none = gather();
    assert.deepEqual(none.ideas, { about: ["cd-05"], learned: [{ id: "cd-01", title: "Array" }], unlearned: [{ id: "cd-07", title: "Bit tricks" }] }, "what the note builds on counts as learned, also when the course does not list it");
    const noLesson = reviewWriterPrompt(none);
    assert.match(noLesson, /THE USER HAD NO LESSON ON THIS CONCEPT\n[^\n]*may never have read this/);
    assert.match(noLesson, /HAS LEARNED[^\n]*\n- cd-01: Array\n/);
    assert.match(noLesson, /HAS NOT LEARNED YET[^\n]*\n- cd-07: Bit tricks/);
    assert.match(reviewWriterPrompt({ ...none, knownFrom: "studied" }), /marked it as studied before/);

    // A finished lesson is given as the user read it: the note may have been written again since.
    f.study.db
      .prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, answers, finished_study_day) VALUES ('cd-05', 'h', ?, '2026-11-25', '{}', ?, 'finished', '{}', '2026-11-25')")
      .run(NOW.toISOString(), JSON.stringify(SAVED_LESSON));
    f.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES ('cd-07', ?, '2026-11-25', 'lesson')").run(NOW.toISOString());
    const taught = gather();
    assert.deepEqual(taught.ideas?.unlearned, [], "an idea counts as learned once it is started");
    const text = taught.justTaught?.text ?? "";
    assert.ok(text.length > 100);
    const withLesson = reviewWriterPrompt(taught);
    assert.ok(withLesson.includes(text), "the whole lesson is in the request");
    assert.doesNotMatch(withLesson, /THE USER HAD NO LESSON/);
  } finally {
    f.study.dispose();
  }
});

test("a question that needs an idea the user has not learned is sent back; so is one that does not say what it needs", () => {
  const ideas = { about: ["cd-05"], learned: [{ id: "cd-01", title: "Array" }], unlearned: [{ id: "cd-07", title: "Bit tricks" }] };
  const ctx = { ...ctxOf(), ideas };
  const problems = (alsoUses: string[] | undefined): string[] => checkReviewQuestion(goodQuestion({ alsoUses }), ctx);
  assert.deepEqual(problems([]), []);
  assert.deepEqual(problems(["cd-01", "cd-05"]), [], "a learned idea, and the concept itself, are the user's to use");
  assert.match(problems(["cd-07"]).join(), /needs "Bit tricks" \(cd-07\), which the user has not learned yet/);
  assert.match(problems(undefined).join(), /name, by id, the course's other ideas/);
  assert.match(problems(["Bit tricks"]).join(), /not one of the course's other ideas/);
  assert.deepEqual(checkReviewQuestion(goodQuestion(), ctxOf()), [], "a note no course holds has no lists, and nothing is asked");
});

test("a question that names an unlearned idea is written once more in the same call", async () => {
  const f = await fixture();
  try {
    const input = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.store }, "cd-05");
    assert.ok(input !== null);
    const query = scripted([goodQuestion({ alsoUses: ["cd-07"] }), goodQuestion({ alsoUses: ["cd-01"] })]);
    const result = await writeReviewQuestion({ db: f.study.db, query }, input);
    assert.equal(result.ok, true);
    assert.equal(result.refusals.length, 1);
    assert.match(result.refusals[0]?.join() ?? "", /has not learned yet/);
    assert.equal(query.seen.length, 1, "no extra call");
  } finally {
    f.study.dispose();
  }
});

// ---- The checks -------------------------------------------------------------------------------

const ctxOf = (input = plainInput()) => lessonContextOf(input, { readSource: () => null });

test("a good question passes; each rule of RD-26 has its own plain problem", () => {
  const ctx = ctxOf();
  assert.deepEqual(checkReviewQuestion(goodQuestion(), ctx), []);
  const pick = (options: unknown[]): WrittenQuestion => goodQuestion({ answer: { format: "pick", options } as never });
  const wrong = { text: "x", right: false, feedback: "f" };
  const problems = (q: WrittenQuestion): string => checkReviewQuestion(q, ctx).join(" | ");

  assert.match(problems(goodQuestion({ source: note05("c3") })), /claim c3 of note cd-05 is not usable/);
  assert.match(problems(goodQuestion({ source: { type: "note", refs: [{ note: "cd-77", claim: "c1" }] } })), /note cd-77 is not one of the notes you were given/);
  assert.deepEqual(checkReviewQuestion(goodQuestion({ source: { type: "computed", how: "1024 halved ten times is 1" } }), ctx), [], "a worked-out key is allowed");
  assert.deepEqual(checkReviewQuestion(goodQuestion({ source: { type: "note-text", note: "cd-01" } }), ctx), [], "the note's own sentences, of a note given");

  assert.match(problems(pick([{ text: "a", right: true, feedback: "f" }, { text: "b", right: true, feedback: "f" }])), /exactly one right option, found 2/);
  assert.match(problems(pick([{ text: "a", right: true, feedback: "f" }, { ...wrong, text: "b" }])), /needs its lure kind/);
  assert.match(problems(pick([{ text: "a", right: true, feedback: "f" }, { ...wrong, text: "b", lure: "misconception" }])), /misconception option needs "error"/);
  assert.match(problems(pick([{ text: "a", right: true, feedback: "f" }, { ...wrong, text: "b", lure: "wrong_procedure" }])), /wrong_procedure option needs "error"/);
  assert.deepEqual(checkReviewQuestion(pick([{ text: "a", right: true, feedback: "f" }, { ...wrong, text: "b", lure: "look_alike" }]), ctx), [], "a look-alike needs no error");
  assert.match(problems(pick([{ text: "a", right: true, lure: "other", feedback: "f" }, { ...wrong, text: "b", lure: "other" }])), /the key has no lure kind/);
  assert.match(problems(pick([{ text: "Same.", right: true, feedback: "f" }, { ...wrong, text: "same", lure: "other" }])), /two options look the same/);
  assert.match(problems(pick([{ text: "`O(n)`", right: true, feedback: "f" }, { ...wrong, text: "$O(n)$", lure: "other" }])), /two options look the same/);
  // In code, brackets, colons and quotes change the meaning, so these are different options.
  for (const [a, b] of [["`g2 = grid`", "`g2 = grid[:]`"], ["`[row for row in grid]`", "`[row[:] for row in grid]`"], ["`(-5, b)`", "`(-5, 'b')`"]] as const) {
    assert.deepEqual(checkReviewQuestion(pick([{ text: a, right: true, feedback: "f" }, { ...wrong, text: b, lure: "look_alike" }]), ctx), [], `${a} and ${b} are different`);
  }
  assert.match(problems(pick([{ text: "a", right: true, feedback: "f" }, { ...wrong, text: "I don't know", lure: "other" }])), /must not read as "I don't know"/);

  const selectAll = (items: { text: string; in: boolean; why: string }[]): WrittenQuestion => goodQuestion({ answer: { format: "select_all", items } });
  assert.match(problems(selectAll([{ text: "a", in: false, why: "w" }, { text: "b", in: false, why: "w" }])), /at least one item that is in/);
  assert.deepEqual(checkReviewQuestion(selectAll([{ text: "a", in: true, why: "w" }, { text: "b", in: false, why: "w" }]), ctx), []);

  // The cap: the stem and what the user chooses from are at most 180 words together; feedback and the explanation are not counted.
  const stemOf = (n: number): string => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
  const sized = (stemWords: number): WrittenQuestion => ({ ...pick([{ text: "one", right: true, feedback: stemOf(300) }, { ...wrong, text: "two", lure: "look_alike" }]), stem: stemOf(stemWords), explanation: stemOf(300) });
  assert.deepEqual(checkReviewQuestion(sized(178), ctx), [], "178 words of stem and 2 of options is exactly the cap");
  assert.match(problems(sized(179)), /length: the stem and what the user chooses from are 181 words together; the most is 180 and the aim is about 120/);

  const order = (otherOrders?: number[][]): WrittenQuestion => goodQuestion({ answer: { format: "order", steps: ["look", "compare", "discard"], ...(otherOrders === undefined ? {} : { otherOrders }), feedback: { right: "r", wrong: "w" } } });
  assert.deepEqual(checkReviewQuestion(order([[2, 1, 3]]), ctx), []);
  assert.match(problems(order([[1, 2]])), /every step number from 1 to 3 exactly once/);
  assert.match(problems(order([[1, 2, 3]])), /the right order again/);
  assert.match(problems(order([[2, 1, 3], [2, 1, 3]])), /listed twice/);

  const match = (pairs: { left: string; right: string }[]): WrittenQuestion => goodQuestion({ answer: { format: "match", pairs, feedback: { right: "r", wrong: "w" } } });
  assert.deepEqual(checkReviewQuestion(match([{ left: "array", right: "by position" }, { left: "hash map", right: "by key" }]), ctx), []);
  assert.match(problems(match([{ left: "array", right: "same" }, { left: "hash map", right: "Same" }])), /two right items look the same/);
  assert.match(problems(match([{ left: "a", right: "x" }, { left: "A", right: "y" }])), /two left items look the same/);
});

test("the schema refuses a missing kind label, a field the format does not use, a missing feedback, and a pick with one option", () => {
  const shape = reviewQuestionShape(ctxOf());
  const refuse = (input: unknown): string => {
    const parsed = shape.schema.safeParse(input);
    return parsed.success ? "" : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" | ");
  };
  const { kind: _kind, ...noKind } = goodQuestion();
  assert.match(refuse(noKind), /^kind:/);
  assert.match(refuse({ ...goodQuestion(), answer: { format: "pick", options: goodQuestion().answer.format === "pick" ? [] : [], items: [] } }), /answer/);
  assert.match(refuse({ ...goodQuestion(), stem: "s", extra: 1 }), /Unrecognized key/);
  assert.match(refuse({ ...goodQuestion(), answer: { format: "order", steps: ["a", "b"], items: [], feedback: { right: "r", wrong: "w" } } }), /Unrecognized key/);
  assert.match(refuse({ ...goodQuestion(), explanation: "" }), /explanation/);
  assert.match(refuse({ ...goodQuestion(), answer: { format: "pick", options: [{ text: "a", right: true }] } }), /feedback|options/);
  assert.equal(refuse(goodQuestion()), "");
});

// ---- Writing, with a fake model -----------------------------------------------------------------

test("the writer calls Claude on the Review writing job, builds the question as shown, and logs the call", async () => {
  const study = tempStudy();
  try {
    const fake = scripted([goodQuestion()]);
    const input = plainInput({ history: [] });
    const result = await writeReviewQuestion({ db: study.db, query: fake, tempRoot: study.dir, clock: () => NOW }, input);
    assert.ok(result.ok);
    assert.deepEqual(result.refusals, []);
    assert.equal(fake.seen[0]?.options.model, "claude-opus-5-5", "the job starts on Opus 5.5");
    assert.deepEqual(resolveSetting(study.db, "review_writer"), { model: "claude-opus-5-5", effort: "high", provider: "claude" });
    for (const job of ["probe", "reteach"] as const) assert.equal(resolveSetting(study.db, job).model, "claude-opus-5-5");

    const q = result.written.question;
    assert.equal(q.id, `rq${result.callId}`);
    assert.equal(q.kind, "say what it is");
    assert.equal(q.body.format, "pick");
    if (q.body.format !== "pick") return;
    assert.deepEqual(q.body.options.map((o) => o.text).sort(), ["It has no repeated items", "It is sorted", "Its length is a power of two"]);
    const lure = q.body.options.find((o) => o.text === "It has no repeated items");
    assert.equal(lure?.lure, "misconception");
    assert.equal(lure?.error, "Thinking repeats break the halving.");
    assert.equal(q.body.options.find((o) => o.right)?.lure, undefined);
    // The key's citation is looked up as lessons do.
    assert.deepEqual(Object.keys(result.written.citations), ["cd-05#c1"]);
    assert.equal(result.written.citations["cd-05#c1"]?.basis, "quote");
    assert.equal(gradeResponse(q, rightResponse(q)).correct, true);

    const call = study.db.prepare("SELECT job, outcome, attempts FROM model_calls").get();
    assert.deepEqual({ ...call }, { job: "review_writer", outcome: "ok", attempts: 1 });
  } finally {
    study.dispose();
  }
});

test("a refused question goes back once with its problems, and the rewrite is what is kept; two refusals leave nothing", async () => {
  const study = tempStudy();
  try {
    const bad = goodQuestion({ source: note05("c3") });
    const retry = await writeReviewQuestion({ db: study.db, query: scripted([bad, goodQuestion()]), tempRoot: study.dir }, plainInput());
    assert.ok(retry.ok);
    assert.equal(retry.refusals.length, 1);
    assert.match(retry.refusals[0]?.[0] ?? "", /claim c3 of note cd-05 is not usable/);
    assert.deepEqual({ ...study.db.prepare("SELECT outcome, attempts FROM model_calls WHERE id = ?").get(retry.callId) }, { outcome: "ok", attempts: 2 });

    const twice = await writeReviewQuestion({ db: study.db, query: scripted([bad, bad]), tempRoot: study.dir }, plainInput());
    assert.ok(!twice.ok);
    assert.equal(twice.outcome, "refused_shape");
    assert.equal(twice.refusals.length, 2);

    // A schema refusal (no kind label) is kept in the problems too.
    const { kind: _kind, ...noKind } = goodQuestion();
    const schemaRefused = await writeReviewQuestion({ db: study.db, query: scripted([noKind, goodQuestion()]), tempRoot: study.dir }, plainInput());
    assert.ok(schemaRefused.ok);
    assert.match(schemaRefused.refusals[0]?.join(" ") ?? "", /kind/);
  } finally {
    study.dispose();
  }
});

test("each format is built: order is never shown in a right order, a match's right column never mirrors the left, numeric options keep their order, and the same question shuffles the same way", async () => {
  const study = tempStudy();
  try {
    const order = goodQuestion({ kind: "explain why", answer: { format: "order", steps: ["look", "compare", "discard", "repeat"], otherOrders: [[2, 1, 3, 4]], feedback: { right: "r", wrong: "w" } } });
    const match = goodQuestion({ kind: "compare", answer: { format: "match", pairs: [{ left: "array", right: "by position" }, { left: "hash map", right: "by key" }, { left: "list", right: "by walking" }], feedback: { right: "r", wrong: "w" } } });
    const numbers = goodQuestion({
      kind: "predict",
      stem: "How many halvings does 1024 need?",
      answer: { format: "pick", options: [{ text: "100", right: false, lure: "other", feedback: "f" }, { text: "10", right: true, feedback: "f" }, { text: "1,024", right: false, lure: "other", feedback: "f" }, { text: "2", right: false, lure: "other", feedback: "f" }] },
    });
    const built = [];
    for (const q of [order, match, numbers]) {
      const result = await writeReviewQuestion({ db: study.db, query: scripted([q]), tempRoot: study.dir }, plainInput());
      assert.ok(result.ok);
      built.push(result.written.question);
    }
    const [o, m, n] = built as [Question, Question, Question];
    assert.equal(o.body.format, "order");
    if (o.body.format === "order") {
      assert.deepEqual(o.body.key, ["p1", "p2", "p3", "p4"]);
      assert.deepEqual(o.body.otherOrders, [["p2", "p1", "p3", "p4"]]);
      const shown = o.body.pieces.map((p) => p.id);
      assert.ok(!gradeResponse(o, { kind: "order", order: shown }).correct, "the shown order is not a right one");
    }
    assert.equal(m.body.format, "match");
    if (m.body.format === "match") {
      assert.deepEqual(m.body.left.map((l) => l.text).sort(), ["array", "hash map", "list"]);
      assert.deepEqual(m.body.key, { l1: "r1", l2: "r2", l3: "r3" });
      const key: Record<string, string> = m.body.key;
      assert.notDeepEqual(m.body.right.map((r) => r.id), m.body.left.map((l) => key[l.id]), "the right column is not level with the left one");
      assert.equal(m.body.right.find((r) => r.id === key["l2"])?.text, "by key");
    }
    if (n.body.format === "pick") assert.deepEqual(n.body.options.map((x) => x.text), ["2", "10", "100", "1,024"], "numbers stay in order");
  } finally {
    study.dispose();
  }
});

test("through Codex: the question's schema is accepted in Codex's strict form and a Codex answer is checked the same way", async () => {
  const study = tempStudy();
  try {
    saveSetting(study.db, "review_writer", "gpt-6.2-sol", "high");
    // Codex fills every field the shape allows to be left out with null; code drops them before checking.
    const asCodex = JSON.parse(JSON.stringify(goodQuestion()), (_k, v: unknown) => v) as WrittenQuestion;
    const withNulls = {
      ...asCodex,
      answer: { ...asCodex.answer, options: (asCodex.answer as { options: Record<string, unknown>[] }).options.map((o) => ({ lure: null, error: null, ...o })) },
    };
    const codex = fakeCodex(async () => codexAnswers(withNulls));
    const result = await writeReviewQuestion({ db: study.db, codex, tempRoot: study.dir }, plainInput());
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(codex.seen[0]?.model, "gpt-6.2-sol");
    // The schema it was given is strict: every field listed as required, none extra.
    const schema = JSON.stringify(codexSchema(reviewQuestionSchema).json);
    assert.match(schema, /"additionalProperties":false/);
    assert.deepEqual({ ...study.db.prepare("SELECT job, provider, outcome FROM model_calls").get() }, { job: "review_writer", provider: "codex", outcome: "ok" });
  } finally {
    study.dispose();
  }
});

test("new review questions and earlier saved questions are readable without changing stored evidence", async () => {
  const f = await fixture();
  try {
    const stem = "Which in\u200Bdex is first?\n\u0088 Select one.";
    const fake = scripted([goodQuestion({ stem })]);
    const result = await writeAndKeepQuestion({ db: f.study.db, studyDir: f.study.dir, notes: f.store, call: { query: fake, tempRoot: f.study.dir }, clock: () => NOW }, "cd-05");
    assert.ok(result.ok);
    const raw = () => String(f.study.db.prepare("SELECT question FROM review_questions WHERE id = ?").get(result.questionId)?.question);
    const saved = JSON.parse(raw());
    assert.equal(saved.question.stem, "Which index is first?\n• Select one.");
    saved.question.stem = stem;
    f.study.db.prepare("UPDATE review_questions SET question = ? WHERE id = ?").run(JSON.stringify(saved), result.questionId);
    assert.equal(reviewQuestionRow(f.study.db, result.questionId)?.written.question.stem, "Which index is first?\n• Select one.");
    assert.equal(JSON.parse(raw()).question.stem, stem);
  } finally {
    f.study.dispose();
  }
});

// ---- The store -----------------------------------------------------------------------------------

test("a written question is stored with its note's fingerprint, its writer, its call and its input; a newer one replaces the waiting one", async () => {
  const f = await fixture();
  try {
    const fake = scripted([goodQuestion()]);
    const first = await writeAndKeepQuestion({ db: f.study.db, studyDir: f.study.dir, notes: f.store, call: { query: fake, tempRoot: f.study.dir }, clock: () => NOW }, "cd-05", { assessment: { date: "2026-11-26", text: "x" } });
    assert.ok(first.ok, JSON.stringify(first));
    const row = reviewQuestionRow(f.study.db, first.questionId);
    assert.equal(row?.state, "ready");
    assert.equal(row?.noteId, "cd-05");
    assert.equal(row?.noteHash, noteHash(f.study.dir, "cd-05"));
    assert.equal(row?.lastAnswerId, null);
    assert.equal(row?.callId, first.callId);
    assert.equal(row?.author.model, "claude-opus-5-5");
    assert.equal(row?.input.concept.id, "cd-05");
    assert.equal(row?.input.assessment?.text, "x");
    assert.equal(row?.written.question.kind, "say what it is");
    assert.equal(currentReviewQuestion(f.study.db, "cd-05")?.id, first.questionId);

    const second = await writeAndKeepQuestion({ db: f.study.db, studyDir: f.study.dir, notes: f.store, call: { query: scripted([goodQuestion()]), tempRoot: f.study.dir }, clock: () => NOW }, "cd-05", { lastAnswerId: 41 });
    assert.ok(second.ok);
    assert.equal(reviewQuestionRow(f.study.db, first.questionId)?.state, "replaced");
    assert.equal(reviewQuestionRow(f.study.db, second.questionId)?.lastAnswerId, 41);
    assert.equal(currentReviewQuestion(f.study.db, "cd-05")?.id, second.questionId);

    // The refused path stores nothing and says why.
    const refused = await writeAndKeepQuestion({ db: f.study.db, studyDir: f.study.dir, notes: f.store, call: { query: scripted([goodQuestion({ source: note05("c3") }), goodQuestion({ source: note05("c3") })]), tempRoot: f.study.dir } }, "cd-05");
    assert.ok(!refused.ok);
    assert.equal(f.study.db.prepare("SELECT COUNT(*) AS n FROM review_questions").get()?.["n"], 2);
  } finally {
    f.study.dispose();
  }
});

test("the Summaries of linked notes option is off until turned on and is kept in app_options", () => {
  const study = tempStudy();
  try {
    assert.equal(summariesOfLinkedNotes(study.db), false);
    setSummariesOfLinkedNotes(study.db, true);
    assert.equal(summariesOfLinkedNotes(study.db), true);
    assert.deepEqual({ ...study.db.prepare("SELECT name, value FROM app_options").get() }, { name: "summaries_of_linked_notes", value: "on" });
    setSummariesOfLinkedNotes(study.db, false);
    assert.equal(summariesOfLinkedNotes(study.db), false);
  } finally {
    study.dispose();
  }
});

// ---- The test-run script's core -------------------------------------------------------------------

/** A hash of every file under a folder, with its size, so a test can see that nothing changed. */
function snapshot(dir: string): string {
  const lines: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else lines.push(`${p}:${statSync(p).size}:${createHash("sha1").update(readFileSync(p)).digest("hex")}`);
    }
  };
  walk(dir);
  return lines.join("\n");
}

test("a test run copies the study folder, works only on the copy, saves one file for each concept and model with its checks, call readings and input, and writes nothing to the study folder", async () => {
  const f = await fixture();
  const out = tempStudyDir();
  const temp = tempStudyDir();
  try {
    f.study.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    f.study.db.close();
    const before = snapshot(f.study.dir);
    // Both models: Claude answers with a refused question and then a good one; Codex answers well.
    const query = scripted([goodQuestion({ source: note05("c3") }), goodQuestion(), goodQuestion()]);
    const codex = fakeCodex(async () => codexAnswers(goodQuestion({ alsoUses: [] })));
    const input = parseRunFile({
      models: [
        { id: "claude-sonnet-5-5", effort: "high" },
        { id: "gpt-6.2-sol", effort: "high" },
      ],
      concepts: [
        {
          note: "cd-05",
          history: [{ day: "2026-11-20", format: "pick", kind: "say what it is", grade: "wrong", stem: "Earlier?", key: "Sorted", options: [{ text: "Sorted", right: true }, { text: "Unsorted", right: false, lure: "misconception", error: "e" }], given: "Unsorted" }],
          assessment: { date: "2026-11-21", text: "A made-up finding." },
        },
      ],
    });
    const log: string[] = [];
    const summary = await runReviewWriterTest({ study: f.study.dir, input, out: out.dir, call: { query, codex, tempRoot: temp.dir }, tempParent: temp.dir, log: (l) => log.push(l) });

    assert.equal(snapshot(f.study.dir), before, "the study folder is untouched");
    assert.deepEqual(readdirSync(temp.dir).filter((n) => n.startsWith("otto-writer-run-")), [], "the copy is deleted");
    assert.deepEqual(readdirSync(out.dir).sort(), ["cd-05__claude-sonnet-5-5.json", "cd-05__gpt-6.2-sol.json", "summary.json", "summary.md"]);
    assert.deepEqual(summary.rows.map((r) => [r.model, r.result, r.format, r.kind]), [
      ["claude-sonnet-5-5", "passed_after_retry", "pick", "say what it is"],
      ["gpt-6.2-sol", "passed_first_time", "pick", "say what it is"],
    ]);

    const claude = JSON.parse(readFileSync(join(out.dir, "cd-05__claude-sonnet-5-5.json"), "utf8")) as {
      checks: { result: string; refusedProblems: string[][] };
      call: { seconds: number; attempts: number; outcome: string; usage: { output: number } };
      model: { id: string; effort: string };
      question: { question: { kind: string } };
      input: ReviewWriterInput;
    };
    assert.equal(claude.checks.result, "passed_after_retry");
    assert.match(claude.checks.refusedProblems[0]?.[0] ?? "", /claim c3/);
    assert.equal(claude.call.attempts, 2);
    assert.equal(claude.call.outcome, "ok");
    assert.equal(claude.call.usage.output, 600);
    assert.ok(claude.call.seconds >= 0);
    assert.deepEqual(claude.model, { id: "claude-sonnet-5-5", effort: "high" });
    assert.equal(claude.question.question.kind, "say what it is");
    // The input file's made-up history and assessment are in what the writer was given.
    assert.equal(claude.input.history[0]?.stem, "Earlier?");
    assert.equal(claude.input.assessment?.text, "A made-up finding.");
    assert.equal(claude.input.concept.id, "cd-05");
    assert.ok(log.length >= 2);
  } finally {
    out.remove();
    temp.remove();
    rmSync(f.study.dir, { recursive: true, force: true });
  }
});

test("a test run refuses to work on the real study folder or on the folder it was told to copy, and refuses an output folder inside the study folder", async () => {
  const real = join(homedir(), "Otto's Library");
  assert.throws(() => assertWorkingCopy(real, "C:\\somewhere\\else"), /Refusing to work on/);
  assert.throws(() => assertWorkingCopy(join(real, "inner"), "C:\\somewhere\\else"), /Refusing to work on/);
  const dir = tempStudyDir();
  try {
    assert.throws(() => assertWorkingCopy(dir.dir, dir.dir), /Refusing to work on/);
    assert.throws(() => assertWorkingCopy(join(dir.dir, "copy"), dir.dir), /Refusing to work on/);
    assert.doesNotThrow(() => assertWorkingCopy(join(tempStudyDir().dir, "copy"), dir.dir));
    // The copy step needs a real study folder.
    assert.throws(() => copyStudyFolder(dir.dir), /not a study folder/);

    const f = await fixture();
    try {
      const input = parseRunFile({ models: [{ id: "claude-opus-5-5", effort: "high" }], concepts: [{ note: "cd-05" }] });
      mkdirSync(join(f.study.dir, "results"));
      await assert.rejects(runReviewWriterTest({ study: f.study.dir, input, out: join(f.study.dir, "results") }), /must be separate from the study folder/);
      await assert.rejects(runReviewWriterTest({ study: f.study.dir, input, out: join(real, "results") }), /real study folder|must be separate/);
      // A note that is not in the study folder stops the run before any call.
      const stray = parseRunFile({ models: [{ id: "claude-opus-5-5", effort: "high" }], concepts: [{ note: "cd-99" }] });
      const out = tempStudyDir();
      try {
        await assert.rejects(runReviewWriterTest({ study: f.study.dir, input: stray, out: out.dir, call: { query: scripted([]) } }), /cd-99/);
      } finally {
        out.remove();
      }
    } finally {
      f.study.dispose();
    }
  } finally {
    dir.remove();
  }
});

test("the input file is checked: unknown fields, a missing model and a bad lure kind are refused in plain words", () => {
  assert.throws(() => parseRunFile({ models: [], concepts: [{ note: "cd-05" }] }), /models/);
  assert.throws(() => parseRunFile({ models: [{ id: "a", effort: "high" }], concepts: [] }), /concepts/);
  assert.throws(() => parseRunFile({ models: [{ id: "a", effort: "high" }], concepts: [{ note: "cd-05", extra: 1 }] }), /Unrecognized key/);
  const bad = { day: "d", format: "pick", kind: null, grade: "wrong", stem: "s", key: "k", options: [{ text: "t", right: false, lure: "nonsense" }], given: null };
  assert.throws(() => parseRunFile({ models: [{ id: "a", effort: "high" }], concepts: [{ note: "cd-05", history: [bad] }] }), /lure/);
  assert.ok(parseRunFile(JSON.parse(readFileSync(join(import.meta.dirname, "../scripts/review-writer-run.example.json"), "utf8"))).concepts.length > 0, "the example input file is valid");
});

test("the database has the review_questions table, and a database at the previous version gets it", () => {
  const dir = tempStudyDir();
  try {
    const path = join(dir.dir, "study.db");
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version <= 14));
    assert.equal(old.prepare("SELECT name FROM sqlite_master WHERE name = 'review_questions'").get(), undefined);
    old.close();
    const db = openDbFile(path, MIGRATIONS);
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'review_questions'").get() !== undefined);
    const columns = (db.prepare("PRAGMA table_info(review_questions)").all() as { name: string; notnull: number }[]).map((c) => [c.name, c.notnull]);
    assert.deepEqual(columns.find((c) => c[0] === "last_answer_id"), ["last_answer_id", 0], "nullable for now");
    assert.ok(existsSync(path));
    db.close();
  } finally {
    dir.remove();
  }
});

// ---- Figures -------------------------------------------------------------------------------------

const FIGURE_LINE = "![A row of eight boxes with the middle one marked](figure:f1)";
const withFigure = (): WrittenQuestion =>
  goodQuestion({
    stem: `${FIGURE_LINE}\n\nWhat must be true of the array for binary search to work?`,
    figures: [{ id: "f1", notice: "The middle box is the one compared first.", details: "8 boxes", hidden: "That the boxes are in order." }],
  });

test("a question's figure stands in its stem and is drawn before the question is kept; one that cannot be drawn is written again without it", async () => {
  const f = await fixture();
  try {
    const ctx = ctxOf();
    const can = { canDraw: true, offers: [] };
    assert.deepEqual(checkReviewQuestion(withFigure(), ctx, undefined, can), []);
    assert.match(checkReviewQuestion(withFigure(), ctx).join(" | "), /No new figure can be drawn now/, "a call with no figures service asks for none");
    assert.match(checkReviewQuestion({ ...withFigure(), explanation: `The array must be sorted.\n\n${FIGURE_LINE}` }, ctx, undefined, can).join(" | "), /A figure's line cannot stand in the explanation, an option or a feedback/);
    assert.ok(REVIEW_WRITER_BRIEF.includes("A figure is optional."));

    const m = model((figure) => picture(figure));
    const r = rig(f.study, f.store, m);
    const fake = scripted([withFigure()]);
    const kept = await writeAndKeepQuestion({ db: f.study.db, studyDir: f.study.dir, notes: f.store, call: { query: fake, tempRoot: f.study.dir }, clock: () => NOW, figures: r.figures }, "cd-05");
    assert.ok(kept.ok, JSON.stringify(kept));
    assert.match(fake.seen[0]?.prompt ?? "", /FIGURES\nA new figure can be drawn for this question\./);
    assert.deepEqual(r.figures.figuresOf(questionFigures(kept.questionId)).map((g) => [g.id, g.state]), [["f1", "drawn"]], "the question is kept with its drawing");
    assert.equal(m.counts.get("f1"), 1);
    // The figure writer reads the question with its answer, and what the figure must hide.
    const drawing = m.query.seen[0]?.prompt ?? "";
    assert.match(drawing, /This text is a Review question/);
    assert.match(drawing, /Shown after the learner answers[\s\S]*The array must be sorted/);
    assert.match(drawing, /- What must stay hidden: That the boxes are in order\./);

    // The drawing fails: the question is written once more, told that no figure can be drawn, and that one is kept.
    const failing = rig(f.study, f.store, model(() => picture("BAD")));
    const twice = scripted([withFigure(), goodQuestion({ stem: "Which property of the array does binary search rely on?" })]);
    const second = await writeAndKeepQuestion({ db: f.study.db, studyDir: f.study.dir, notes: f.store, call: { query: twice, tempRoot: f.study.dir }, clock: () => NOW, figures: failing.figures }, "cd-05");
    assert.ok(second.ok, JSON.stringify(second));
    assert.equal(twice.seen.length, 2);
    assert.match(twice.seen[1]?.prompt ?? "", /FIGURES\nNo figure can be drawn now\. Write this question without one\./);
    assert.equal(reviewQuestionRow(f.study.db, second.questionId)?.written.question.stem, "Which property of the array does binary search rely on?");
    assert.deepEqual(failing.figures.figuresOf(questionFigures(second.questionId)), []);
  } finally {
    f.study.dispose();
  }
});
