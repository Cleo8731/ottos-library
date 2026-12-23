// Fills a study folder that `npm run seed:dev` has filled with a Review day, so the quiz, the review screen and Home's
// Review card can be photographed (scripts/capture-screens.ts). No model is called: the questions are written here by
// hand, and the folder must be named in OTTO_STUDY_DIR, so this never touches the default study folder.
//
//   OTTO_NO_CALLS=1 OTTO_STUDY_DIR=C:\temp\otto-review npm run seed:dev
//   OTTO_NO_CALLS=1 OTTO_STUDY_DIR=C:\temp\otto-review node scripts/seed-review.ts
//
// The day it makes: six concepts of Coding and System design are due, with questions in pick, select-all, order and match
// formats. Binary search was missed at its last review (so a second miss comes ticked), Cache was missed two days ago and
// ticked (a carried row; its new question "could not be written", so Home shows that notice), and Binary search takes
// logarithmic time was skipped before (so it comes up with the corner notice).
import { mkdirSync } from "node:fs";
import { NO_CALLS_ENV } from "../src/core/calls/no-calls.ts";
import { openStudyDb } from "../src/core/db.ts";
import { completeFirstRun, firstRunDone } from "../src/core/learner.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { addDays } from "../src/core/review/days.ts";
import { factorsOf } from "../src/core/review/timing.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { Citation, Question, QuestionBody } from "../src/shared/lesson.ts";
import type { WrittenReviewQuestion } from "../src/shared/review.ts";

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "" || process.env[NO_CALLS_ENV] !== "1") {
  console.error(`Set ${STUDY_DIR_ENV} to a seeded study folder and ${NO_CALLS_ENV}=1. This script never uses the default study folder.`);
  process.exit(1);
}
const studyDir = studyDirPath();
mkdirSync(studyDir, { recursive: true });
const db = openStudyDb();
const today = studyDayOf(new Date());

if (!firstRunDone(db)) {
  completeFirstRun(db, {
    background: { known: "A sample learner for screenshots.", style: "", toward: "" },
    goals: [
      { name: "Get ready for interviews", dueDate: addDays(today, 40), subjects: ["cd", "sd"] },
      { name: "Understand how databases work", dueDate: "", subjects: ["sd"] },
    ],
    subjects: [
      { code: "cd", name: "Coding", mode: "taught" },
      { code: "sd", name: "System design", mode: "taught" },
    ],
  });
}
// So that opening the window calls no model: the first run queued a course plan for each subject.
db.prepare("DELETE FROM course_plans").run();
for (let d = 0; d <= 6; d++) db.prepare("INSERT OR REPLACE INTO study_time (weekday, minutes) VALUES (?, 30)").run(d);
db.prepare("UPDATE subjects SET priority = 'high', rank = 1 WHERE code = 'sd'").run();
db.prepare("UPDATE subjects SET priority = 'medium', rank = 2 WHERE code = 'cd'").run();

// ---- The concepts ---------------------------------------------------------------------

const TITLES: Record<string, string> = {
  "cd-01": "Array",
  "cd-02": "Hash map",
  "cd-05": "Binary search",
  "cd-06": "Halving a range",
  "cd-07": "Binary search takes logarithmic time",
  "sd-01": "Load balancer",
  "sd-02": "Cache",
  "sd-03": "Consistent hashing",
};
let position = 0;
for (const [id, title] of Object.entries(TITLES)) {
  position += 1;
  db.prepare(
    `INSERT OR REPLACE INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Understand', 'sample', '{}', 'done', ?)`,
  ).run(id.slice(0, 2), `k-${id}`, id, position, title, today);
}
// Binary search takes logarithmic time and Halving a range stay to be learned (cd-06 is the next lesson on Home); the rest are started 30 days ago.
const started = ["cd-01", "cd-02", "cd-05", "cd-07", "sd-01", "sd-02", "sd-03"];
for (const id of started) db.prepare("INSERT OR REPLACE INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, ?, ?, 'lesson')").run(id, `${addDays(today, -30)}T10:00:00Z`, addDays(today, -30));

// ---- The questions --------------------------------------------------------------------

const quoteCitation = (note: string, claim: string, noteTitle: string, sourceId: string, sourceTitle: string, text: string, claimText: string): [string, Citation] => [
  `${note}#${claim}`,
  { ref: { note, claim }, noteTitle, mark: `(web: ${sourceTitle})`, basis: "quote", claimText, quote: { sourceId, sourceTitle, text, before: "", after: "" } },
];

function pick(note: string, stem: string, kind: Question["kind"], options: [string, boolean, string][], source: Question["source"], explanation: string): Question {
  return {
    id: `rq-${note}`,
    stem,
    ...(kind === undefined ? {} : { kind }),
    source,
    explanation,
    body: { format: "pick", options: options.map(([text, right, feedback], i) => ({ id: `o${i + 1}`, text, right, feedback, ...(right ? {} : { lure: "misconception" as const, error: "A look-alike idea." }) })) },
  };
}

const q: Record<string, WrittenReviewQuestion> = {
  "cd-01": {
    question: pick(
      "cd-01",
      "Why is reading the item at position `i` of an array fast, however long the array is?",
      "explain why",
      [
        ["The position is worked out by arithmetic, so it takes $O(1)$ time.", true, "Right: every item takes the same space, so its place is a calculation, not a search."],
        ["The array keeps a table that lists every position.", false, "No: nothing is looked up in a table. The place is calculated."],
        ["The computer starts in the middle and narrows down.", false, "That is binary search, a different idea."],
        ["The items are always kept in sorted order.", false, "Order does not matter for reading by position."],
      ],
      { type: "note", refs: [{ note: "cd-01", claim: "c1" }] },
      "The position is worked out by arithmetic, so reading takes one step whatever the length.",
    ),
    citations: Object.fromEntries([
      quoteCitation("cd-01", "c1", "Array", "web-03", "Arrays and searching", "the item at position i is found by arithmetic, in one step, whatever the length of the array", "Reading or writing by position takes one step."),
    ]),
  },
  "cd-02": {
    question: {
      id: "rq-cd-02",
      stem: "Which of these are true of a hash map? Choose all that apply.",
      kind: "classify",
      source: { type: "note", refs: [{ note: "cd-02", claim: "c2" }, { note: "cd-02", claim: "c3" }] },
      explanation: "A lookup takes constant time on average, and two keys can collide.",
      body: {
        format: "select_all",
        items: [
          { id: "a", text: "A lookup with `m[key]` takes $O(1)$ time on average.", in: true, why: "The position is worked out from the key." },
          { id: "b", text: "A lookup is constant time even in the worst case.", in: false, why: "When many keys collide, a lookup can take time proportional to the number of items." },
          { id: "c", text: "Two different keys can land on the same position.", in: true, why: "That is a collision, and a hash map has to handle it." },
          { id: "d", text: "The keys are kept in sorted order.", in: false, why: "A hash map has no order of its keys." },
        ],
      },
    },
    citations: Object.fromEntries([
      quoteCitation("cd-02", "c2", "Hash map", "web-01", "Hash tables", "A lookup, an insert and a delete each take constant time on average", "A lookup takes one step on average."),
      quoteCitation("cd-02", "c3", "Hash map", "web-01", "Hash tables", "Two different keys can hash to the same position.", "Two keys can land on the same position."),
    ]),
  },
  "cd-05": {
    question: {
      id: "rq-cd-05",
      stem: "Put the steps of one round of binary search in order.",
      kind: "say what it is",
      source: { type: "note", refs: [{ note: "cd-05", claim: "c2" }] },
      explanation: "Look at the middle, compare, throw away the half that cannot hold the value, then repeat.",
      body: {
        format: "order",
        pieces: [
          { id: "p3", text: "Throw away the half that cannot hold the value." },
          { id: "p1", text: "Look at the middle item of the range." },
          { id: "p4", text: "Repeat on the half that is left." },
          { id: "p2", text: "Compare the middle item with the value." },
        ],
        key: ["p1", "p2", "p3", "p4"],
        feedback: { right: "Yes: look, compare, discard, repeat.", wrong: "Each round looks at the middle, compares it with the value, discards the half that cannot hold it, and repeats on what is left." },
      },
    },
    citations: Object.fromEntries([
      quoteCitation("cd-05", "c2", "Binary search", "web-03", "Arrays and searching", "If the middle item is too large, the search continues in the left half; if it is too small, in the right half.", "The search continues in the half that can hold the value."),
    ]),
  },
  "cd-07": {
    question: pick(
      "cd-07",
      "About how many comparisons does binary search need on a sorted array of 1,000 items?",
      "predict",
      [
        ["About 10", true, "Right: 1,000 items can be halved about 10 times before one is left."],
        ["About 500", false, "That would be a search that throws away only one item at a time."],
        ["About 100", false, "That mixes up halving with dividing by ten."],
        ["1,000", false, "That is a search that looks at every item."],
      ],
      { type: "computed", how: "log2(1000) is about 9.97, rounded up to 10." },
      "Each comparison halves the range, so about log2(1000), which is 10.",
    ),
    citations: {},
  },
  "sd-01": {
    question: {
      id: "rq-sd-01",
      stem: "Pair each way a load balancer picks a server with what it does.",
      kind: "compare",
      source: { type: "note-text", note: "sd-01" },
      explanation: "Round robin takes turns, least connections picks the quietest server, and IP hash keeps a client on one server.",
      body: {
        format: "match",
        left: [
          { id: "l1", text: "Round robin" },
          { id: "l2", text: "Least connections" },
          { id: "l3", text: "IP hash" },
          { id: "l4", text: "Weighted round robin" },
        ],
        right: [
          { id: "r2", text: "Sends it to the server with the fewest open requests" },
          { id: "r4", text: "Takes turns, with more turns for a server of weight $w > 1$" },
          { id: "r3", text: "Sends the same client to the same server each time" },
          { id: "r1", text: "Sends each request to the next server in turn" },
        ],
        key: { l1: "r1", l2: "r2", l3: "r3", l4: "r4" },
        feedback: { right: "Yes: turns, the quietest server, a fixed server for each client, and turns by weight.", wrong: "Round robin takes turns, least connections picks the quietest server, IP hash keeps a client on one server, and weighted round robin gives a stronger server more turns." },
      } satisfies QuestionBody,
    },
    citations: {},
    noteTitles: { "sd-01": "Load balancer" },
  },
  "sd-03": {
    question: pick(
      "sd-03",
      "What problem does consistent hashing solve when a server is added to a cache cluster?",
      "explain why",
      [
        ["Only a small share of the keys has to move to another server.", true, "Right: most keys stay where they were."],
        ["Every key has to move, but it happens faster.", false, "That is what a plain hash and remainder does."],
        ["The new server takes over all keys at once.", false, "Keys are shared between servers, not taken over."],
        ["No key ever moves.", false, "Some keys must move to the new server."],
      ],
      { type: "note-text", note: "sd-03" },
      "Adding a server moves only a small share of the keys.",
    ),
    citations: {},
    noteTitles: { "sd-03": "Consistent hashing" },
  },
};

const insertQuestion = db.prepare(
  "INSERT INTO review_questions (note_id, note_hash, last_answer_id, written_at, study_day, author, input, question, state) VALUES (?, ?, ?, ?, ?, '{}', '{}', ?, ?)",
);
const questionIds = new Map<string, number>();
for (const [note, written] of Object.entries(q)) {
  const saved = insertQuestion.run(note, noteHash(studyDir, note), null, `${today}T06:00:00Z`, today, JSON.stringify(written), "ready");
  questionIds.set(note, Number(saved.lastInsertRowid));
}

// ---- Earlier answers --------------------------------------------------------------------

db.prepare("INSERT INTO review_sessions (id, study_day, began_at, step, queue, ended_at, ended_how) VALUES (1, ?, ?, 'ended', '[]', ?, 'conversation_skipped')").run(addDays(today, -2), `${addDays(today, -2)}T09:00:00Z`, `${addDays(today, -2)}T09:20:00Z`);

/** An answer from an earlier day on a question of its own (already answered). */
function earlierAnswer(note: string, day: string, stem: string): number {
  const pastQuestion: WrittenReviewQuestion = {
    question: pick(note, stem, "say what it is", [["The right option.", true, "Yes."], ["A wrong option.", false, "No."]], { type: "note-text", note }, "The right option."),
    citations: {},
    noteTitles: { [note]: TITLES[note] as string },
  };
  const questionId = Number(insertQuestion.run(note, "old", null, `${day}T06:00:00Z`, day, JSON.stringify(pastQuestion), "answered").lastInsertRowid);
  const factors = JSON.stringify(factorsOf(pastQuestion.question, note.slice(0, 2), "Understand"));
  const saved = db
    .prepare(
      "INSERT INTO review_answers (note_id, question_id, session_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, response) VALUES (?, ?, 1, ?, ?, ?, 0.5, ?, 'miss', ?)",
    )
    .run(note, questionId, day, `${day}T09:00:00Z`, `${day}T09:00:30Z`, factors, JSON.stringify({ kind: "pick", choice: "o2" }));
  return Number(saved.lastInsertRowid);
}
const binaryMiss = earlierAnswer("cd-05", addDays(today, -3), "What does binary search need from the array it searches?");
// Binary search's waiting question was written after that miss, so it is up to date.
db.prepare("UPDATE review_questions SET last_answer_id = ? WHERE id = ?").run(binaryMiss, questionIds.get("cd-05") as number);
const cacheMiss = earlierAnswer("sd-02", addDays(today, -2), "Which cache write policy writes to the database on every write?");
db.prepare("INSERT INTO review_rows (answer_id, note_id, session_id, seen_at, ticked, note, updated_at) VALUES (?, 'sd-02', 1, ?, 1, ?, ?)").run(
  cacheMiss,
  `${addDays(today, -2)}T09:15:00Z`,
  "I keep mixing up write-through and write-back",
  `${addDays(today, -2)}T09:15:00Z`,
);
// Cache's new question could not be written (the writer is switched off in this copy), so Home says so.
db.prepare("INSERT INTO review_question_failures (note_id, study_day, failed_at, outcome, message) VALUES ('sd-02', ?, ?, 'unreachable', 'sample')").run(today, `${today}T06:00:00Z`);
// Binary search takes logarithmic time was skipped before.
db.prepare("INSERT INTO concept_targets (note_id, changed_at, study_day, kind, skip_offset) VALUES ('cd-07', ?, ?, 'skip', 0.03)").run(`${addDays(today, -5)}T09:00:00Z`, addDays(today, -5));

console.log(`Seeded a Review day for ${today}: ${Object.keys(q).length} questions, ${started.length} concepts started.`);
db.close();
