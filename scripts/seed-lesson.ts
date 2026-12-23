// Writes one sample lesson (on the sample note "Binary search") into a study folder that
// `npm run seed:dev` has filled, and answers its first question, so the lesson page can be
// photographed part-way. The lesson is made by a scripted stand-in for the Teacher, so no
// model is called. It also finishes the first run when that is not done, so the window opens
// on the main screen. The folder must be named in OTTO_STUDY_DIR; this never uses the
// default study folder.
//
//   OTTO_STUDY_DIR=C:\temp\otto-dev npm run seed:dev
//   OTTO_STUDY_DIR=C:\temp\otto-dev node scripts/seed-lesson.ts [--all]
//
// With --all every question is answered, so the page shows the whole lesson.
import { mkdirSync } from "node:fs";
import { openStudyDb } from "../src/core/db.ts";
import { completeFirstRun, firstRunDone } from "../src/core/learner.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { questionsOf, rightResponse, type Answers } from "../src/shared/lesson.ts";
import { timestamp } from "../src/core/clock.ts";
import { lessonContextFor, readyNotes } from "../src/core/review/note-context.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { buildLesson, type NoteContext, type TeacherLesson } from "../src/core/teach/lesson-shape.ts";

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "") {
  console.error(`Set ${STUDY_DIR_ENV} to a seeded study folder. This script never uses the default study folder.`);
  process.exit(1);
}
const studyDir = studyDirPath();
mkdirSync(studyDir, { recursive: true });
const db = openStudyDb();
if (!firstRunDone(db)) {
  completeFirstRun(db, { background: { known: "A sample learner for screenshots.", style: "", toward: "" }, goals: [{ name: "Pass a coding interview", dueDate: "" }], subjects: [{ code: "cd", name: "Coding", mode: "taught" }] });
}
const notes = await NoteStore.open(studyDir, db);

const note = (claim: string, noteId = "cd-05") => ({ type: "note" as const, refs: [{ note: noteId, claim }] });
const ownWords = { type: "note-text" as const, note: "cd-05" };
// The lesson is laid out the way the Teacher's instructions ask, and shows every kind of block and every
// mark the window draws: part headings and a sub-heading, every role (key idea, definition, tip, common
// mistake, recap) with and without a title, a defined term (==term==), an example with titled steps, one with cases and one in free text, a
// prediction, questions, a table, a source excerpt, and the citation marks [1], [2] (a saved source, a note
// cited by its own words), [calc] (a computation) and [writer] (the Teacher's own knowledge).
const lesson = {
  win: "You will be able to say how binary search narrows a sorted array to one item, and why it needs the array sorted.",
  goalLine: "Interviewers ask for it all the time, and the same halving idea comes back in many harder problems.",
  taught: "Told it as guessing a number between 1 and 100.",
  blocks: [
    { kind: "heading", text: "What binary search does" },
    { kind: "text", text: "Binary search finds a value in an array by looking at the middle item first. If the middle item is too large, the search goes on in the left half. If it is too small, it goes on in the right half.", source: note("c1") },
    { kind: "text", role: "definition", title: "Sorted array", text: "A ==sorted== array has its items in order, from the smallest to the largest. Binary search needs this order.", source: note("c4") },
    { kind: "text", role: "key", text: "Each comparison throws away half of the items that are left.", source: note("c3") },
    { kind: "text", text: "You then repeat the same look on the half that is left.", source: ownWords },
    { kind: "heading", text: "Seeing it work" },
    {
      kind: "example",
      title: "Finding 7 in a sorted row",
      steps: [
        { title: "Look at the middle item", text: "Look at the middle item of the whole row.", source: note("c1") },
        { title: "Pick a half", text: "If the middle item is too large, the search continues in the left half; if it is too small, in the right half.", source: note("c2") },
        { title: "Repeat", text: "Repeat on the half that is left, until the item is found or nothing is left.", source: note("c3") },
      ],
    },
    {
      kind: "example",
      title: "Three searches in the row 1, 3, 5, 7, 9",
      cases: [
        { name: "The value is in the middle", lines: [{ text: "Searching for 5: the middle item is 5, so one look finds it.", source: note("c1") }] },
        {
          name: "The value is to the left",
          lines: [
            { text: "Searching for 3.", source: note("c1") },
            { title: "Look at the middle", text: "The middle item is 5, which is too large.", source: note("c2") },
            { title: "Keep the left half", text: "The left half is 1, 3. Its middle item is 3, found on the second look.", source: note("c3") },
          ],
        },
        {
          name: "The value is missing",
          lines: [
            { text: "Searching for 4: the middle item 5 is too large, so the left half 1, 3 stays.", source: note("c2") },
            { text: "3 is too small and nothing is left to its right, so 4 is not in the row.", source: note("c3") },
          ],
        },
      ],
    },
    {
      kind: "example",
      title: "How many looks a row of 5 needs",
      // Free text, with its formula on one line as writers often put it: the screens set it apart all the same.
      text: "Each look halves what is left, so a row of 5 items needs at most three looks:\n$$\\lceil \\log_2 (5 + 1) \\rceil = 3$$\nSearching for 8 shows it: the looks land on 5, then 7, then 9, and then nothing is left.",
      source: { type: "computed" as const, how: "log2 of 6 is about 2.58, which rounds up to 3." },
    },
    { kind: "reveal", prompt: "Before reading on, guess: what goes wrong if the array is not sorted? Write it down, then press reveal.", answer: { text: "Binary search only works on sorted data.", source: note("c4") } },
    {
      kind: "question",
      stem: "What must be true of the array for binary search to work?",
      source: note("c4"),
      explanation: "The array must be sorted, because the middle item only tells you which half holds the value if the items are in order.",
      answer: {
        format: "pick",
        options: [
          { text: "It is sorted", right: true, feedback: "Right: the order is what lets you throw half away." },
          { text: "It has no repeated items", right: false, feedback: "Repeats do not stop it; order does matter.", hint: "Picture a sorted row with a value twice: does the middle still say which half to keep?" },
          { text: "It has an even length", right: false, feedback: "Length does not matter.", hint: "Try a row of 5 items: can you still find its middle?" },
        ],
      },
    },
    { kind: "heading", text: "Where it goes wrong" },
    { kind: "heading", level: 2, text: "When the order is missing" },
    {
      kind: "text",
      role: "mistake",
      title: "Running it on unsorted data",
      text: "Running binary search on an array that is not sorted. The middle item then says nothing about which half holds the value, so throwing a half away can throw the answer away. Sort the array first, or use a plain search from the start.",
      source: note("c4"),
    },
    { kind: "text", role: "tip", title: "Say it out loud", text: "In an interview, say that the array is sorted before you start. It shows that you know why the method works.", source: { type: "beyond" as const } },
    { kind: "heading", level: 2, text: "How fast it is" },
    { kind: "excerpt", note: "cd-05", claim: "c2" },
    {
      kind: "text",
      text: "How fast it is follows from the halving. Compare the number of looks with the size of the array:\n\n| Items in the array | Most looks needed |\n| --- | --- |\n| 8 | 3 |\n| 1,024 | 10 |\n| 1,000,000 | 20 |",
      source: { type: "computed" as const, how: "The most looks is the number of times the size can be halved: log2 of the size, rounded up." },
    },
    {
      kind: "question",
      stem: "Which of these are true of each step? Choose all that apply.",
      source: note("c3"),
      explanation: "Each step looks at the middle and discards half of what remains.",
      answer: {
        format: "select_all",
        items: [
          { text: "It discards half of the remaining items", in: true, why: "Yes: that is why it is fast." },
          { text: "It looks at the middle item", in: true, why: "Yes: the middle decides which half stays." },
          { text: "It visits every item", in: false, why: "No: half is thrown away without being visited." },
        ],
      },
    },
    {
      kind: "question",
      stem: "About how many looks does an array of one million items need, at most?",
      source: note("c2"),
      explanation: "One million items can be halved about 20 times before one is left, so 20 looks are enough.",
      answer: {
        format: "pick",
        options: [
          { text: "About 20", right: true, feedback: "Right: halving a million 20 times leaves one item." },
          { text: "About 1,000", right: false, feedback: "That is far too many: each look discards half." },
          { text: "About 500,000", right: false, feedback: "That would be a look at every second item, not a halving." },
        ],
      },
    },
    { kind: "text", role: "recap", text: "- Binary search needs a sorted array.\n- It looks at the middle item and throws half of the rest away.\n- It repeats on what is left, so it needs very few looks.", source: note("c1") },
  ],
};

// The lesson is built and saved here, the way the Teacher's answer is after a call, so no call is made (this runs with OTTO_NO_CALLS=1 too).
const conceptNotes = readyNotes({ studyDir, notes }, ["cd-01", "cd-05"]);
const lessonCtx = lessonContextFor(studyDir, conceptNotes.get("cd-05") as NoteContext, conceptNotes);
const built = buildLesson(lesson as unknown as TeacherLesson, lessonCtx);
const now = new Date();
const saved = db
  .prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, call_id, author, lesson, state, opened_at) VALUES (?, ?, ?, ?, NULL, ?, ?, 'written', ?)")
  .run("cd-05", noteHash(studyDir, "cd-05"), timestamp(now), studyDayOf(now), JSON.stringify({ model: "claude-opus-5-5", effort: "high", at: timestamp(now) }), JSON.stringify(built), timestamp(now));
const lessonId = Number(saved.lastInsertRowid);
const service = new LessonService({ db, studyDir, notes });
// The first question is answered, so the page shows part of the lesson; with --all every question is, so it shows the whole lesson.
const answers: Answers = {};
for (const q of questionsOf(built)) {
  if (Object.keys(answers).length > 0 && !process.argv.includes("--all")) break;
  answers[q.id] = rightResponse(q);
}
service.saveAnswers(lessonId, answers);
// So that opening the window calls no model: the first run queued a course plan, and opening
// Learn writes the next lessons ahead. With no queued plan and every other concept started,
// neither has anything to do.
db.prepare("DELETE FROM course_plans").run();
const startConcept = db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, ?, ?, 'lesson')");
for (const entry of service.list().entries) if (entry.id !== "cd-05") startConcept.run(entry.id, new Date().toISOString(), "2026-11-27");
console.log(`Wrote lesson ${lessonId} on cd-05 with its first question answered.`);
db.close();
