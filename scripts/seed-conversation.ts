// Fills a study folder that `npm run seed:dev` and `node scripts/seed-review.ts` have filled with a sitting that has reached the
// probing conversation or the re-teach, so those screens can be photographed (scripts/capture-screens.ts). No model is called:
// the Teacher's turns, the assessment and the re-teach are written here by hand, straight into the database. The folder must be
// named in OTTO_STUDY_DIR, so this never touches the default study folder.
//
//   OTTO_NO_CALLS=1 OTTO_STUDY_DIR=C:\temp\otto-review node scripts/seed-conversation.ts <where>
//
// <where> says how far the sitting got:
//   choice    the first turn is waiting for the user's answer (a choice question with its "Other…" row, with a pop-up mark in its explanation);
//   other     the first turn was answered in the user's own words through "Other…" and the second asks for a written answer;
//   written   the first turn was answered (with the user's thinking) and the second asks for a written answer;
//   paused    both turns were answered and nothing is running: "Your conversation is saved";
//   write     the conversation ended with its assessment and the re-teach is not written yet ("Write my re-teach");
//   reteach   the re-teach is written (two units) and waits to be read.
// The sitting's rows are Binary search and Binary search takes logarithmic time, both missed today and ticked.
import { mkdirSync } from "node:fs";
import { NO_CALLS_ENV } from "../src/core/calls/no-calls.ts";
import { openStudyDb } from "../src/core/db.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { lessonContextFor, readyNotes } from "../src/core/review/note-context.ts";
import { factorsOf } from "../src/core/review/timing.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { buildLesson, citationFor, type TeacherLesson } from "../src/core/teach/lesson-shape.ts";
import { citationKey, type Question } from "../src/shared/lesson.ts";
import type { ProbeMark } from "../src/shared/probe.ts";
import type { WrittenReviewQuestion } from "../src/shared/review.ts";

const where = process.argv[2];
const STAGES = ["choice", "other", "written", "paused", "write", "reteach"] as const;
type Stage = (typeof STAGES)[number];
if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "" || process.env[NO_CALLS_ENV] !== "1" || !STAGES.includes(where as Stage)) {
  console.error(`Set ${STUDY_DIR_ENV} to a seeded study folder and ${NO_CALLS_ENV}=1, and say how far the sitting got: ${STAGES.join(", ")}. This script never uses the default study folder.`);
  process.exit(1);
}
const stage = where as Stage;
const studyDir = studyDirPath();
mkdirSync(studyDir, { recursive: true });
const db = openStudyDb();
const notes = await NoteStore.open(studyDir, db);
const today = studyDayOf(new Date());
const at = `${today}T09:30:00Z`;
const author = JSON.stringify({ model: "claude-opus-5-5", effort: "high", at });

// ---- The sitting and its ticked rows -------------------------------------------------------------------

const TICKED = [
  { noteId: "cd-05", title: "Binary search", stem: "What does binary search need from the array it searches?", line: "I keep forgetting why the array has to be sorted" },
  { noteId: "cd-07", title: "Binary search takes logarithmic time", stem: "About how many comparisons does binary search need on 1,000 sorted items?", line: "Where does the log come from?" },
];

// Any sitting of today that was still open is closed, so this one is the one Review resumes.
db.prepare("UPDATE review_sessions SET step = 'ended', ended_at = ?, ended_how = 'closed_unfinished' WHERE step <> 'ended'").run(at);
const sessionId = Number(
  db.prepare("INSERT INTO review_sessions (study_day, began_at, step, queue, quiz_ended_at) VALUES (?, ?, 'conversation', '[]', ?)").run(today, `${today}T09:00:00Z`, at).lastInsertRowid,
);

const options = (right: string, wrong: string): WrittenReviewQuestion["question"]["body"] => ({
  format: "pick",
  options: [
    { id: "o1", text: right, right: true, feedback: "Yes." },
    { id: "o2", text: wrong, right: false, feedback: "No.", lure: "misconception", error: "A look-alike idea." },
  ],
});

const answerIds: Record<string, number> = {};
for (const t of TICKED) {
  const written: WrittenReviewQuestion = {
    question: { id: `rq-${t.noteId}`, stem: t.stem, kind: "say what it is", source: { type: "note-text", note: t.noteId }, explanation: "It needs a sorted array.", body: options("A sorted array", "Any array") } satisfies Question,
    citations: {},
    noteTitles: { [t.noteId]: t.title },
  };
  const questionId = Number(
    db
      .prepare("INSERT INTO review_questions (note_id, note_hash, last_answer_id, written_at, study_day, author, input, question, state) VALUES (?, ?, NULL, ?, ?, '{}', '{}', ?, 'answered')")
      .run(t.noteId, noteHash(studyDir, t.noteId), at, today, JSON.stringify(written)).lastInsertRowid,
  );
  const factors = JSON.stringify(factorsOf(written.question, t.noteId.slice(0, 2), "Understand"));
  const id = Number(
    db
      .prepare(
        "INSERT INTO review_answers (note_id, question_id, session_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, response) VALUES (?, ?, ?, ?, ?, ?, 0.5, ?, 'miss', ?)",
      )
      .run(t.noteId, questionId, sessionId, today, `${today}T09:05:00Z`, `${today}T09:05:30Z`, factors, JSON.stringify({ kind: "pick", choice: "o2" })).lastInsertRowid,
  );
  answerIds[t.noteId] = id;
  db.prepare("INSERT INTO review_rows (answer_id, note_id, session_id, seen_at, ticked, note, updated_at, shown_day) VALUES (?, ?, ?, ?, 1, ?, ?, ?)").run(id, t.noteId, sessionId, at, t.line, at, today);
}
db.prepare("UPDATE review_sessions SET ticked_rows = ? WHERE id = ?").run(
  JSON.stringify(TICKED.map((t) => ({ noteId: t.noteId, title: t.title, note: t.line, answerIds: [answerIds[t.noteId]] }))),
  sessionId,
);

// ---- The conversation ---------------------------------------------------------------------------------

const conceptNotes = readyNotes({ studyDir, notes }, ["cd-01", "cd-05", "cd-06", "cd-07"]);
const lessonCtx = lessonContextFor(studyDir, conceptNotes.get("cd-05") as never, conceptNotes);

function turn(number: number, explanation: string, marks: ProbeMark[], question: unknown, reply: unknown, thinking = ""): void {
  const citations = Object.fromEntries(marks.map((m) => [citationKey(m.ref), citationFor(m.ref, lessonCtx)]));
  const titles = Object.fromEntries(marks.map((m) => [m.ref.note, conceptNotes.get(m.ref.note)?.title ?? m.ref.note]));
  db.prepare(
    `INSERT INTO probe_turns (session_id, number, written_at, author, explanation, marks, citations, note_titles, question, reply, thinking, replied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(sessionId, number, at, author, explanation, JSON.stringify(marks), JSON.stringify(citations), JSON.stringify(titles), question === null ? null : JSON.stringify(question), reply === null ? null : JSON.stringify(reply), thinking, reply === null ? null : at);
}

const firstTurn = (reply: unknown, thinking?: string): void =>
  turn(
    1,
    "Binary search only works when the array is sorted [1]. At each step it looks at the middle item and throws away the half that cannot hold the value [2].\n\nSo the order of the array is what makes it safe to throw half away without looking at it.",
    [
      { n: 1, ref: { note: "cd-05", claim: "c4" } },
      { n: 2, ref: { note: "cd-05", claim: "c3" } },
    ],
    {
      type: "choice",
      question: "You look at the middle item of a sorted range, and it is smaller than the value you want. What can you throw away?",
      options: [
        { id: "o1", text: "The middle item and everything to its left, about $n/2$ items", right: true, idea: "Sees that the value can only be on the right, because the items are in order." },
        { id: "o2", text: "Everything to the right of the middle, about $n/2$ items", right: false, idea: "Thinks the search always moves toward the smaller items." },
        { id: "o3", text: "Only the middle item itself", right: false, idea: "Thinks each step removes one item, as a plain search does." },
        { id: "o4", text: "Nothing yet: the next item must be checked first", right: false, idea: "Does not trust the order to rule out a whole half." },
      ],
    },
    reply,
    thinking,
  );

const secondTurn = (reply: unknown): void =>
  turn(2, "That is a common mix-up: it feels natural to keep the smaller items. But the middle item is smaller than the value, so the value is larger than everything up to and including the middle.", [], {
    type: "written",
    question: "In your own words: why can the search throw away a whole half without looking at any of it?",
  }, reply);

if (stage === "choice") firstTurn(null);
else if (stage === "other") {
  firstTurn({ kind: "other", text: "None of these: I think it has to do with the numbers being in order, but I cannot say how." }, "The options did not say what I thought.");
  secondTurn(null);
} else {
  firstTurn({ kind: "choice", optionId: "o2" }, "I thought the search always goes toward the small numbers, like looking for the first item.");
  if (stage === "written") secondTurn(null);
  else secondTurn({ kind: "written", text: "Because the items are in order, so if the middle one is smaller than my value, all the ones before it are smaller too." });
}

// ---- The assessment and the re-teach --------------------------------------------------------------------------

if (stage === "write" || stage === "reteach") {
  const causes = [
    {
      note: "cd-05",
      knows: "That binary search looks at the middle item and repeats.",
      breaks: "Does not yet see that the sorted order is what lets a whole half be thrown away.",
      misconceptions: ["Thinks the search always moves toward the smaller items."],
      buildFrom: "Their own written answer: the items before a smaller middle item are smaller too.",
      covers: ["cd-05"],
    },
    {
      note: "cd-06",
      knows: "That a range can be cut in half.",
      breaks: "Cannot say how many halvings a range allows, so the logarithm looks like magic.",
      misconceptions: [],
      buildFrom: "Halving 1,000 again and again until one item is left.",
      covers: ["cd-07"],
    },
  ];
  const assessmentIds = causes.map((c, i) =>
    Number(
      db
        .prepare(
          `INSERT INTO probe_assessments (session_id, study_day, written_at, author, cause, note_id, title, knows, breaks, misconceptions, build_from, covers)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(sessionId, today, at, author, i + 1, c.note, conceptNotes.get(c.note)?.title ?? c.note, c.knows, c.breaks, JSON.stringify(c.misconceptions), c.buildFrom, JSON.stringify(c.covers)).lastInsertRowid,
    ),
  );
  db.prepare("UPDATE review_sessions SET conversation_ended_at = ?, conversation_end = 'assessed' WHERE id = ?").run(at, sessionId);

  if (stage === "reteach") {
    const src = (note: string, claim: string) => ({ type: "note" as const, refs: [{ note, claim }] });
    const unitOne: TeacherLesson = {
      win: "You will be able to say why binary search needs a sorted array.",
      goalLine: "",
      taught: "Told as guessing a number, with the clue that it is higher or lower.",
      blocks: [
        { kind: "heading", text: "Why the order matters" },
        { kind: "text", text: "Think of guessing a number between 1 and 100, where each guess is answered with \"higher\" or \"lower\". The answer \"higher\" is only useful because the numbers are in order: it rules out every number below your guess.", source: { type: "beyond" } },
        { kind: "text", role: "key", text: "Binary search only works on sorted data. The middle item says which half can hold the value only because the items are in order.", source: src("cd-05", "c4") },
        {
          kind: "example",
          title: "Looking for 7 in a sorted row",
          steps: [
            { text: "The row is 1, 3, 5, 7, 9, 11, 13. The middle item is 7, so the search ends at once.", source: { type: "computed", how: "the middle of seven items is the fourth" } },
            { text: "Now look for 11. The middle item, 7, is smaller than 11. Everything to the left of 7 is smaller than 7, so none of it can be 11.", title: "Use the order", source: src("cd-05", "c2") },
            { text: "That is why the left half and the middle can be thrown away without being looked at.", source: src("cd-05", "c3") },
          ],
        },
        {
          kind: "question",
          stem: "The middle item is smaller than the value you want. Which part of a sorted range can still hold the value?",
          source: src("cd-05", "c2"),
          explanation: "Only the part to the right of the middle, because everything to its left is smaller than the middle item, and so smaller than the value.",
          answer: {
            format: "pick",
            options: [
              { text: "Only the part to the right of the middle", right: true, feedback: "Yes: the items on the left are smaller than the middle item, so they are smaller than the value too." },
              { text: "Only the part to the left of the middle", right: false, feedback: "That would be true if the middle item were larger than the value. Here it is smaller, so the value is further right." },
              { text: "Both parts, until the next item is checked", right: false, feedback: "No: the order already rules one half out, which is the whole point." },
            ],
          },
        },
        { kind: "text", role: "mistake", title: "An array that is not sorted", text: "On an unsorted array the middle item says nothing about which half holds the value. The search may throw away the very item it is looking for.", source: src("cd-05", "c4") },
        { kind: "text", role: "recap", text: "- Binary search needs sorted data.\n- A smaller middle item rules out the middle and everything to its left.\n- Each step throws away half of what remains.", source: src("cd-05", "c3") },
      ],
    };
    const unitTwo: TeacherLesson = {
      win: "You will be able to say how many times a range of 1,000 items can be halved.",
      goalLine: "",
      taught: "Cut 1,000 in half again and again, counting the cuts.",
      blocks: [
        { kind: "heading", text: "Counting the halvings" },
        { kind: "text", text: "After $k$ cuts, about $n / 2^k$ items remain. The range is down to one item when $n / 2^k = 1$, so $k = \\log_2 n$.", source: src("cd-06", "c1") },
        {
          kind: "example",
          title: "Halving 1,000",
          steps: [
            { text: "1,000 becomes 500, then 250, then 125, then about 62.", source: { type: "computed", how: "1000 / 2 = 500, / 2 = 250, / 2 = 125, / 2 = 62.5" } },
            { text: "Ten cuts in all leave one item, since $2^{10} = 1024$ is just above 1,000.", source: src("cd-06", "c3") },
          ],
        },
        {
          kind: "question",
          stem: "About how many halvings does it take to get from 1,000 items down to one?",
          source: src("cd-06", "c3"),
          explanation: "About 10, because $\\log_2 1000$ is about 9.97.",
          answer: {
            format: "pick",
            options: [
              { text: "About 10", right: true, feedback: "Yes: $2^{10} = 1024$, so ten halvings are enough." },
              { text: "About 100", right: false, feedback: "That divides by 10 each time, not by 2." },
              { text: "About 500", right: false, feedback: "That is a single halving, not the count of halvings." },
            ],
          },
        },
        { kind: "text", role: "recap", text: "- Each comparison halves the range.\n- A range of $n$ items halves about $\\log_2 n$ times, so binary search takes $O(\\log n)$ steps.", source: src("cd-07", "c1") },
      ],
    };
    const build = (out: TeacherLesson, noteId: string) => buildLesson(out, lessonContextFor(studyDir, conceptNotes.get(noteId) as never, conceptNotes));
    const units = [
      { noteId: "cd-05", title: "Binary search", covers: ["cd-05"], assessmentId: assessmentIds[0], lesson: build(unitOne, "cd-05") },
      { noteId: "cd-06", title: "Halving a range", covers: ["cd-07"], assessmentId: assessmentIds[1], lesson: build(unitTwo, "cd-06") },
    ];
    db.prepare("INSERT INTO reteaches (session_id, study_day, written_at, author, units, state) VALUES (?, ?, ?, ?, ?, 'written')").run(sessionId, today, at, author, JSON.stringify(units));
  }
}

console.log(`Seeded sitting ${sessionId} at "${stage}" for ${today}.`);
db.close();
