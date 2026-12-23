// Fills an empty study folder with a Review day across many courses, so the Review page can be photographed with one course, a
// few or a dozen: each course has its own colour, priority and number of ideas due, and some names are long. No model is called:
// the notes and questions are written here by hand, and the folder must be named in OTTO_STUDY_DIR, so this never touches the
// default study folder.
//
//   OTTO_NO_CALLS=1 OTTO_STUDY_DIR=C:\temp\otto-courses node scripts/seed-review-courses.ts [number of courses, 1 to 12]
//
// A year puts even Very Low ideas past their first due day. The twelve-course sample has about 16 minutes
// of questions, so ten minutes leaves some for Keep going. One idea is shared by the first two courses.
import { mkdirSync } from "node:fs";
import { NO_CALLS_ENV } from "../src/core/calls/no-calls.ts";
import { openStudyDb } from "../src/core/db.ts";
import { completeFirstRun, firstRunDone } from "../src/core/learner.ts";
import { NoteStore, modelWriter } from "../src/core/notes/store.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { addDays } from "../src/core/review/days.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { NoteDraft } from "../src/shared/notes.ts";
import type { Priority, WrittenReviewQuestion } from "../src/shared/review.ts";

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "" || process.env[NO_CALLS_ENV] !== "1") {
  console.error(`Set ${STUDY_DIR_ENV} to an empty study folder and ${NO_CALLS_ENV}=1. This script never uses the default study folder.`);
  process.exit(1);
}

/** The courses, in the order they are made: a code, a name, a priority, and how many ideas are due today. */
const COURSES: { code: string; name: string; priority: Priority; due: number }[] = [
  { code: "oc", name: "Organic Chemistry", priority: "high", due: 6 },
  { code: "sp", name: "Spanish Vocabulary", priority: "max", due: 9 },
  { code: "mi", name: "Introduction to Probability and Statistics", priority: "medium", due: 4 },
  { code: "cn", name: "Computer Networks", priority: "medium", due: 0 },
  { code: "mt", name: "Music Theory: Harmony and Counterpoint", priority: "low", due: 3 },
  { code: "wh", name: "World History since 1900", priority: "very_low", due: 5 },
  { code: "cb", name: "Cell Biology", priority: "high", due: 2 },
  { code: "th", name: "Thermodynamics", priority: "off", due: 4 },
  { code: "jg", name: "Japanese Grammar", priority: "medium", due: 7 },
  { code: "ml", name: "Machine Learning Foundations", priority: "low", due: 1 },
  { code: "ec", name: "Microeconomics", priority: "medium", due: 3 },
  { code: "os", name: "Operating Systems", priority: "high", due: 5 },
];
const wanted = Number(process.argv[2] ?? COURSES.length);
if (!Number.isInteger(wanted) || wanted < 1 || wanted > COURSES.length) {
  console.error(`Give a number of courses from 1 to ${COURSES.length}.`);
  process.exit(1);
}
const courses = COURSES.slice(0, wanted);

const studyDir = studyDirPath();
mkdirSync(studyDir, { recursive: true });
const db = openStudyDb();
const today = studyDayOf(new Date());
if (firstRunDone(db)) {
  console.error("This folder already has a study record; give an empty folder.");
  process.exit(1);
}
completeFirstRun(db, {
  background: { known: "A sample learner for screenshots.", style: "", toward: "" },
  goals: [{ name: "Pass the spring exams", dueDate: addDays(today, 60), subjects: courses.slice(0, 2).map((c) => c.code) }],
  subjects: courses.map((c) => ({ code: c.code, name: c.name, mode: "taught" as const })),
});
// So that opening the window calls no model: the first run queued a course plan for each course.
db.prepare("DELETE FROM course_plans").run();
for (let d = 0; d <= 6; d++) db.prepare("INSERT OR REPLACE INTO study_time (weekday, minutes) VALUES (?, 10)").run(d);
for (const c of courses) db.prepare("UPDATE subjects SET priority = ? WHERE code = ?").run(c.priority, c.code);

const store = await NoteStore.open(studyDir);
const writer = modelWriter({ model: "claude-opus-5-5", effort: "high" });
const insertConcept = db.prepare(
  `INSERT OR REPLACE INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
   VALUES (?, ?, ?, ?, ?, 'Understand', 'sample', '{}', 'done', ?)`,
);
const insertQuestion = db.prepare(
  "INSERT INTO review_questions (note_id, note_hash, last_answer_id, written_at, study_day, author, input, question, state) VALUES (?, ?, NULL, ?, ?, '{}', '{}', ?, 'ready')",
);
const started = addDays(today, -365);
let notes = 0;
for (const c of courses) {
  // A course with nothing due still has one idea, learned too recently to be due.
  const count = Math.max(c.due, 1);
  for (let i = 1; i <= count; i++) {
    const id = `${c.code}-${String(i).padStart(2, "0")}`;
    const title = `${c.name.split(":")[0]} idea ${i}`;
    const draft: NoteDraft = { id, subject: c.code, title, terms: [], prerequisites: [], followsFrom: [], kindOf: null, sources: [], body: `A sample idea of ${c.name}, number ${i}.` };
    await store.write({ draft, by: writer, what: `Add sample note ${id}`, why: "Sample note for photographing the Review page." });
    insertConcept.run(c.code, `k-${id}`, id, i, title, today);
    const startDay = c.due === 0 ? addDays(today, -1) : started;
    db.prepare("INSERT OR REPLACE INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, ?, ?, 'lesson')").run(id, `${startDay}T10:00:00Z`, startDay);
    const written: WrittenReviewQuestion = {
      question: {
        id: `rq-${id}`,
        stem: `Which statement about ${title} is right?`,
        kind: "say what it is",
        source: { type: "note-text", note: id },
        explanation: "The first statement is the sample's right answer.",
        body: {
          format: "pick",
          options: [
            { id: "o1", text: "The right statement.", right: true, feedback: "Right." },
            { id: "o2", text: "A look-alike statement.", right: false, feedback: "No.", lure: "misconception", error: "A look-alike idea." },
            { id: "o3", text: "Another wrong statement.", right: false, feedback: "No.", lure: "misconception", error: "A look-alike idea." },
          ],
        },
      },
      citations: {},
      noteTitles: { [id]: title },
    };
    insertQuestion.run(id, noteHash(studyDir, id), `${today}T06:00:00Z`, today, JSON.stringify(written));
    notes += 1;
  }
}
// The first two courses share one idea: the second course's plan also holds the first course's first note.
if (courses.length >= 2) {
  const [first, second] = courses as [(typeof courses)[0], (typeof courses)[0]];
  insertConcept.run(second.code, `k-${first.code}-01-shared`, `${first.code}-01`, 99, `${first.name.split(":")[0]} idea 1`, today);
}
console.log(`Seeded a Review day for ${today}: ${courses.length} course${courses.length === 1 ? "" : "s"}, ${notes} notes.`);
db.close();
