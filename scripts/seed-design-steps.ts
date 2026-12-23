// The "own" steps of scripts/seed-design.ts: the states of a study folder that no seed script makes. Each runs in its own process with
// OTTO_STUDY_DIR set to one dummy folder, calls off, and writes invented data straight into that folder's database. It refuses to run
// without OTTO_STUDY_DIR, so it can never fill the user's real study folder.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openStudyDb } from "../src/core/db.ts";
import { addSubject, completeFirstRun, firstRunDone } from "../src/core/learner.ts";
import { insertMore } from "../src/core/librarian/state.ts";
import { addDays } from "../src/core/review/days.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { CoursePlan, Depth, PlanConcept, RefineMarks } from "../src/shared/courses.ts";
import type { StudyDb } from "../src/core/db.ts";
import { recordContainer } from "../src/core/containers/store.ts";
import { recordRequest, saveFind, updateRequest } from "../src/core/containers/finder-state.ts";
import { parseNote, serializeNote } from "../src/core/notes/format.ts";
import { ensureRepo, git } from "../src/core/notes/git.ts";
import { claimsPath, figureSvgPath, figuresPath, notePath, notesDirPath } from "../src/core/notes/paths.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { ensureMaterial, setCopyOf, setMaterial, setReplacedBy } from "../src/core/materials/uses.ts";
import { askSolution, fileSourceById, insertFileSource, saveFileProblems, setFileStatus } from "../src/core/practice/files-store.ts";
import type { MaterialUse } from "../src/shared/materials.ts";
import { withdrawWaiting } from "../src/core/practice/items.ts";
import { entryByKey, insertEntry, saveBankProblem, saveSource } from "../src/core/practice/store.ts";
import { itemFigures, lessonFigures, questionFigures, type FiguresFile } from "../src/shared/figures.ts";
import { keepText, type NewKeptFigure } from "../src/core/figures/kept.ts";
import { exampleLines, type Lesson } from "../src/shared/lesson.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { lessonContextFor, readyNotes } from "../src/core/review/note-context.ts";
import type { TimeFactors } from "../src/core/review/timing.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { buildLesson, type TeacherLesson } from "../src/core/teach/lesson-shape.ts";
import type { Note } from "../src/shared/notes.ts";
import { insertEntry as insertTimetableRow, setTimetable } from "../src/core/timetable/store.ts";
import { factsFiles, filesKeyOf } from "../src/core/timetable/view.ts";
import { largeLibrary, type LargeConcept } from "./design-graph-large.ts";

/** Opens the dummy folder's database, after making sure the run is aimed at a folder of its own. */
function openDummy(): StudyDb {
  if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "" || process.env["OTTO_NO_CALLS"] !== "1") {
    console.error(`Set ${STUDY_DIR_ENV} to a dummy folder and OTTO_NO_CALLS=1. These steps never use the default study folder.`);
    process.exit(1);
  }
  mkdirSync(studyDirPath(), { recursive: true });
  return openStudyDb();
}

const today = studyDayOf(new Date());
const at = (daysAgo: number): string => `${addDays(today, -daysAgo)}T10:00:00Z`;

/** The same time for every weekday, and Coding first, so the pages that show them are not empty. */
function studyTimeAndRanks(db: StudyDb, ranks: string[]): void {
  for (let d = 0; d <= 6; d++) db.prepare("INSERT OR REPLACE INTO study_time (weekday, minutes) VALUES (?, 30)").run(d);
  ranks.forEach((code, i) => db.prepare("UPDATE subjects SET priority = ?, rank = ? WHERE code = ?").run(i === 0 ? "high" : i === 1 ? "medium" : "low", i + 1, code));
}

/** Coding, System design and Data science, with one dated goal for Coding, as Practice's seed expects. No course plan is queued, so opening the window calls no model. */
function firstRunAll(): void {
  const db = openDummy();
  if (!firstRunDone(db)) {
    completeFirstRun(db, {
      background: { known: "A sample learner for screenshots.", style: "", toward: "" },
      goals: [{ name: "Test 2 on search and sorting", dueDate: addDays(today, 9), subjects: ["cd"] }],
      subjects: [
        { code: "cd", name: "Coding", mode: "taught" },
        { code: "sd", name: "System design", mode: "taught" },
        { code: "ds", name: "Data science", mode: "taught" },
      ],
    });
  }
  db.exec("DELETE FROM course_plans");
  studyTimeAndRanks(db, ["cd", "sd", "ds"]);
  db.close();
}

/** One subject and one goal, and nothing else: every page in its empty state. */
function firstRunBlank(): void {
  const db = openDummy();
  completeFirstRun(db, {
    background: { known: "A sample learner for screenshots.", style: "", toward: "" },
    goals: [{ name: "Get ready for coding interviews", dueDate: "", subjects: ["cd"] }],
    subjects: [{ code: "cd", name: "Coding", mode: "taught" }],
  });
  db.exec("DELETE FROM course_plans");
  db.close();
}

// ---- Course plans -------------------------------------------------------------------------------------------------------------

interface Seed {
  key: string;
  title: string;
  depth: Depth;
  idea: string;
  insight?: string;
  prerequisites?: string[];
}

function conceptOf(c: Seed, extra: Partial<PlanConcept> = {}): PlanConcept {
  return {
    key: c.key,
    title: c.title,
    idea: c.idea,
    terms: [c.title.toLowerCase()],
    kind: c.insight === undefined ? "idea" : "pattern",
    ...(c.insight === undefined ? {} : { keyInsight: c.insight }),
    depth: c.depth,
    depthReason: "A sample concept for screenshots: it is used often, so it is taught to the depth where you can apply it.",
    prerequisites: c.prerequisites ?? [],
    kindOf: null,
    existingNote: null,
    passages: [],
    whyHere: "A sample reason this idea matters in this course.",
    ...extra,
  };
}

const SECTIONS: Record<string, { title: string; chapter?: string; concepts: Seed[] }[]> = {
  // The first two sections are one chapter and the third stands outside a chapter, so a page shows both.
  cd: [
    {
      title: "Searching",
      chapter: "Arrays and lookups",
      concepts: [
        { key: "arrays", title: "Arrays", depth: "Understand", idea: "An array keeps items side by side so any position is read in one step." },
        { key: "binary-search", title: "Binary search", depth: "Apply", idea: "Binary search finds an item in a sorted list by halving the range.", insight: "A sorted order says which half cannot hold the item.", prerequisites: ["arrays"] },
        { key: "two-pointers", title: "Two pointers", depth: "Apply", idea: "Two pointers walk a sorted array from both ends.", insight: "In a sorted array the sum tells you which pointer to move.", prerequisites: ["arrays"] },
      ],
    },
    {
      title: "Windows and hashing",
      chapter: "Arrays and lookups",
      concepts: [
        { key: "sliding-window", title: "Sliding window", depth: "Apply", idea: "A window slides over a sequence, keeping a running answer.", insight: "Add the new item, drop the old one, never start over.", prerequisites: ["arrays"] },
        { key: "hash-map", title: "Hash map", depth: "Recognize", idea: "A hash map turns a key into a position so a lookup takes one step." },
        { key: "frequency-counting", title: "Frequency counting", depth: "Apply", idea: "Count how often each item appears, then reason about the counts.", insight: "A count table answers many questions at once.", prerequisites: ["hash-map"] },
      ],
    },
    {
      title: "Trees",
      concepts: [
        { key: "tree-traversal", title: "Tree traversal", depth: "Apply", idea: "Visit every node of a tree in a chosen order.", insight: "Pick the order by what must be known first." },
        { key: "binary-search-tree", title: "Binary search tree", depth: "Understand", idea: "A tree whose left side is smaller and right side larger.", prerequisites: ["tree-traversal", "binary-search"] },
        { key: "heap", title: "Heap", depth: "Reference", idea: "A heap keeps the smallest item at the top." },
      ],
    },
  ],
  sd: [
    {
      title: "Scaling out",
      concepts: [
        { key: "load-balancer", title: "Load balancer", depth: "Apply", idea: "A load balancer spreads requests over servers.", insight: "Choose the rule by what the servers share." },
        { key: "cache", title: "Cache", depth: "Apply", idea: "A cache keeps recent answers close to the user.", insight: "A cache is only as good as the share of requests it answers." },
        { key: "consistent-hashing", title: "Consistent hashing", depth: "Understand", idea: "Consistent hashing keeps most keys in place when servers change.", prerequisites: ["load-balancer"] },
      ],
    },
    {
      title: "Data",
      concepts: [
        { key: "sharding", title: "Database sharding", depth: "Understand", idea: "Sharding splits one big table over several databases." },
        { key: "replication", title: "Replication", depth: "Recognize", idea: "Replication keeps copies of the data on several machines." },
      ],
    },
  ],
};

/** A plan built from the sample sections of one subject, shaped as the course planner returns it. */
function planOf(subject: string, summary: string, over: Partial<CoursePlan> = {}): CoursePlan {
  return {
    summary,
    references: [
      { title: "A university syllabus for this subject", url: "https://example.edu/syllabus" },
      { title: "A textbook's table of contents", url: "https://example.org/book/contents" },
    ],
    sections: (SECTIONS[subject] ?? SECTIONS["cd"] ?? []).map((s) => ({ title: s.title, ...(s.chapter === undefined ? {} : { chapter: s.chapter }), concepts: s.concepts.map((c) => conceptOf(c)) })),
    forwardLinks: [{ earlier: "arrays", later: "binary-search", detail: "The array is indexed from 0, and the examples keep that." }],
    ...over,
  };
}

type Status = "shell" | "queued" | "writing" | "done" | "failed" | "dropped" | "existing";

/** An approved course: its plan, and its concepts as rows of the writing queue in the given statuses (the first row gets the first status, and so on; the rest are "shell"). */
function approvedCourse(db: StudyDb, subject: string, plan: CoursePlan, statuses: Status[], problems: Record<number, string> = {}): void {
  db.prepare("DELETE FROM course_plans WHERE subject_code = ?").run(subject);
  db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits, planned_at, approved_at) VALUES (?, 'approved', ?, '{}', ?, ?)").run(subject, JSON.stringify(plan), at(20), at(19));
  let n = 0;
  for (const section of plan.sections) {
    for (const c of section.concepts) {
      const status = statuses[n] ?? "shell";
      n += 1;
      db.prepare(
        `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, attempts, problem, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(subject, c.key, `${subject}-${String(n).padStart(2, "0")}`, n, c.title, c.depth, c.depthReason, JSON.stringify(c), status, status === "failed" ? 2 : 0, problems[n - 1] ?? null, at(1));
    }
  }
}

/**
 * Seven subjects, one for each stage a course can be in. With calls off the app tries the queued ones at once and shows each failure;
 * with calls left waiting it shows each in progress.
 */
function courses(): void {
  const db = openDummy();
  completeFirstRun(db, {
    background: { known: "A sample learner for screenshots.", style: "", toward: "" },
    goals: [{ name: "Get ready for coding interviews", dueDate: addDays(today, 30), subjects: ["cd", "sd"] }],
    subjects: [
      { code: "cd", name: "Coding", mode: "taught" },
      { code: "sd", name: "System design", mode: "taught" },
      { code: "ds", name: "Data science", mode: "taught" },
      { code: "hi", name: "History", mode: "taught" },
      { code: "bi", name: "Biology", mode: "taught" },
      { code: "ma", name: "Maths", mode: "taught" },
      { code: "ph", name: "Physics", mode: "taught" },
      { code: "ch", name: "Chemistry", mode: "course" },
    ],
  });
  studyTimeAndRanks(db, ["cd", "sd", "ds", "hi", "bi", "ma", "ph", "ch"]);

  // Coding: the plan waits for the yes, with a depth changed, a concept dropped and one concept marked as the refine's.
  const cd = planOf("cd", "This course covers 9 concepts in 3 sections: searching, windows and hashing, and trees. It is the size of a first course on interview problems.");
  // The planner marked the first section studied before, from the learner's words (M27).
  (cd.sections[0] as CoursePlan["sections"][number]).studiedBefore = "You said you finished an algorithms course last year, and searching was its first part.";
  const marks: RefineMarks = { added: ["heap"], changed: ["hash-map"], dropped: ["Recursion"], summary: "Added Heap, which your files use. Hash map is now taught to Recognize depth. Recursion was dropped: your files do not use it." };
  db.prepare("UPDATE course_plans SET status = 'ready', plan = ?, edits = ?, marks = ?, planned_at = ? WHERE subject_code = 'cd'").run(
    JSON.stringify(cd),
    JSON.stringify({ depth: { "binary-search-tree": "Recognize" }, dropped: ["heap"], added: [], taught: [] }),
    JSON.stringify(marks),
    at(0),
  );

  // System design: the plan waits for the yes, and the app repaired the planner's answer: one repair changes the order, so the page
  // shows it, and one is the app's own correction, which it does not (repair-kinds.ts).
  const sd = planOf("sd", "This course covers 5 concepts in 2 sections.");
  const orderRepair = 'The Study first links formed a loop (Database sharding -> Replication -> Database sharding). The app removed "Database sharding" from the Study first list of "Replication".';
  db.prepare("UPDATE course_plans SET status = 'ready', plan = ?, repairs = ?, planned_at = ? WHERE subject_code = 'sd'").run(
    JSON.stringify(sd),
    JSON.stringify({ problems: [orderRepair, '"Cache" listed the same concept twice under Study first. The app kept one.'], fixed: ["replication", "cache"], told: { problems: [orderRepair], fixed: ["replication"] } }),
    at(0),
  );

  // Data science: planning stopped.
  db.prepare("UPDATE course_plans SET status = 'failed', note = ? WHERE subject_code = 'ds'").run("The planner's answer did not pass the checks even after a rewrite (the concepts had no teaching order). Press Plan again to try once more.");

  // History: writing notes (three written, one being written, two waiting, one failed, the rest not released).
  approvedCourse(db, "hi", planOf("cd", "A sample course in progress."), ["done", "done", "done", "writing", "queued", "queued", "failed"], { 6: "The model's answer was refused twice (it did not follow the note's format). Press Try again." });
  // Biology: the written-ahead stage (nothing is being written; some notes wait to be released).
  approvedCourse(db, "bi", planOf("sd", "A sample course resting."), ["done", "done", "done"]);
  // Its first section is studied before (the planner's mark), so its three written notes are started with no lesson (M27).
  db.prepare("INSERT INTO studied_sections (subject_code, section, studied, why, set_by, set_at) VALUES ('bi', 'Scaling out', 1, ?, 'planner', ?)").run("Your goal says the exam tests only the later parts, so you studied scaling out for an earlier one.", at(19));
  for (const id of ["bi-01", "bi-02", "bi-03"]) db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, 'studied', NULL)").run(id, at(19), addDays(today, -19));
  // Maths: every note written.
  approvedCourse(db, "ma", planOf("sd", "A sample finished course."), ["done", "done", "done", "done", "done"]);
  // Physics: still queued for its plan (the app tries it at once).

  // The checking tools of the courses that have had their yes: History waits for the yes to a pick (two languages, libraries, a name
  // the registry did not have) and has a library a writer asked for; Biology's finder did not work out; Maths has its container built.
  // Chemistry is an imported course that has had its yes; pages added later brought a plan for new concepts that waits for the yes,
  // with a recommended addition, a passage the planner is unsure about, a note on the first concept, and a concept that is the
  // general idea of a note Maths already has (a note to split).
  approvedCourse(db, "ch", planOf("sd", "A sample imported course."), ["done", "done", "done", "done", "done"]);
  const more: CoursePlan = {
    summary: "Your new pages bring 3 concepts the course does not have yet.",
    references: [],
    sections: [{ title: "Reactions", concepts: [conceptOf({ key: "redox", title: "Redox reactions", depth: "Understand", idea: "A redox reaction moves electrons from one substance to another." }, { passages: [] }), conceptOf({ key: "titration", title: "Titration", depth: "Apply", idea: "A titration finds a concentration by adding a known solution until the reaction is complete.", insight: "Stop at the colour change." }), conceptOf({ key: "rates", title: "Rates of change", depth: "Understand", idea: "A rate says how fast one amount changes as another one does." }, { passages: [], splitFrom: "ma-03" })] }],
    forwardLinks: [],
    additions: [{ ...conceptOf({ key: "moles", title: "The mole", depth: "Understand", idea: "A mole is a fixed count of particles, used to compare amounts." }), reason: "Your pages count particles in moles but never explain the unit." }],
    unsure: [{ key: "lab-safety", source: "yours-01", startsWith: "Before you start any experiment", summary: "A page of lab rules before the first experiment.", reason: "It may be a school's own rules, not part of the subject.", concept: "titration" }],
  };
  db.prepare("INSERT INTO course_more (subject_code, status, pages, plan, edits, text) VALUES ('ch', 'ready', '[]', ?, '{}', '')").run(JSON.stringify(more));

  saveFind(db, "hi", {
    status: "picked",
    note: null,
    foundAt: at(0),
    pick: {
      summary: "Code can check dates and totals in this subject: a short Python or JavaScript program can add up what a note claims.",
      languages: [
        { language: "python", base: { name: "python:3.13-slim", downloadBytes: 48_000_000, present: true }, libraries: [{ name: "numpy", version: "2.3.1", downloadBytes: 16_000_000, why: "For sums and averages over many values.", ticked: true }, { name: "pandas", version: "2.3.0", downloadBytes: 12_000_000, why: "For tables of dates and events.", ticked: false }], ticked: true },
        { language: "javascript", base: { name: "node:22-slim", downloadBytes: 72_000_000, present: false }, libraries: [], ticked: true },
      ],
      notFound: [{ name: "histlib", kind: "library", language: "python", reason: "PyPI has no library called histlib." }],
    },
  });
  recordRequest(db, { subject: "hi", language: "python", name: "matplotlib", why: "A lesson on population change wanted to draw its chart.", job: "teacher" });
  updateRequest(db, 1, { status: "ready", version: "3.10.1", sizeBytes: 8_400_000 });
  saveFind(db, "bi", { status: "failed", note: "The tool finder did not work out (the model could not be reached). Press Try again to look once more." });
  recordContainer(db, { reference: "python:3.13-slim", kind: "checking", recipe: { language: "python", base: "python:3.13-slim", libraries: [] }, sizeBytes: 48_000_000, alreadyThere: true }, "ma");
  saveFind(db, "ma", { status: "ready", note: null, foundAt: at(2), pick: null, references: { python: "python:3.13-slim" } });
  db.close();
}

/** What the full folder still lacks after the seeds: shell notes for the Library, and the next lessons waiting on Home. */
function fullExtras(): void {
  const db = openDummy();
  // Shells (notes not written yet), each in a section of its course's plan, so the graph draws them inside their course's region.
  const shells: { subject: string; section: string; key: string; noteId: string; title: string; depth: Depth; idea: string; status: Status; prerequisites: string[] }[] = [
    { subject: "cd", section: "Trees", key: "trie", noteId: "cd-30", title: "Trie", depth: "Understand", idea: "A trie stores words letter by letter, sharing their beginnings.", status: "shell", prerequisites: ["cd-01"] },
    { subject: "cd", section: "Graphs", key: "graphs", noteId: "cd-31", title: "Graphs", depth: "Apply", idea: "A graph is nodes joined by edges.", status: "shell", prerequisites: ["cd-01", "cd-30"] },
    { subject: "sd", section: "Scaling out", key: "queues", noteId: "sd-30", title: "Message queue", depth: "Understand", idea: "A queue passes work between services.", status: "shell", prerequisites: ["sd-01"] },
    { subject: "sd", section: "Scaling out", key: "cdn", noteId: "sd-31", title: "Content delivery network", depth: "Recognize", idea: "A CDN keeps copies of files near the user.", status: "shell", prerequisites: ["sd-02"] },
  ];
  const plans = new Map<string, CoursePlan>();
  for (const row of db.prepare("SELECT subject_code, plan FROM course_plans WHERE status = 'approved'").all() as { subject_code: string; plan: string }[]) {
    plans.set(row.subject_code, JSON.parse(row.plan) as CoursePlan);
  }
  let position = 100;
  for (const s of shells) {
    position += 1;
    const entry: PlanConcept = conceptOf({ key: s.key, title: s.title, depth: s.depth, idea: s.idea, prerequisites: s.prerequisites });
    db.prepare(
      `INSERT OR REPLACE INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, attempts, problem, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
    ).run(s.subject, s.key, s.noteId, position, s.title, s.depth, entry.depthReason, JSON.stringify(entry), s.status, at(1));
    const plan = plans.get(s.subject);
    if (plan === undefined) continue;
    let section = plan.sections.find((x) => x.title === s.section);
    // A section the shells add joins the chapter of the plan's last section, when that section has one.
    const lastChapter = plan.sections.at(-1)?.chapter ?? null;
    if (section === undefined) plan.sections.push((section = { title: s.section, ...(lastChapter === null ? {} : { chapter: lastChapter }), concepts: [] }));
    section.concepts.push(entry);
  }
  for (const [subject, plan] of plans) db.prepare("UPDATE course_plans SET plan = ? WHERE subject_code = ?").run(JSON.stringify(plan), subject);
  db.close();
}

/** Makes several sample notes "not started", so Learn lists them as the next lessons (the lesson seed starts every other note). */
function learnNext(): void {
  const db = openDummy();
  const unstart = db.prepare("DELETE FROM concept_starts WHERE note_id = ?");
  for (const id of ["cd-03", "cd-06", "cd-08", "cd-09", "sd-04", "sd-05", "sd-06"]) unstart.run(id);
  db.close();
}

/**
 * Four started concepts turned into ones marked Studied before (M27), for Learn's second tab: their starts say 'studied' and their
 * finished lessons are set aside, as if the concepts had never had one. Run after "learn-next".
 */
function learnStudied(): void {
  const db = openDummy();
  for (const id of ["cd-01", "cd-02", "sd-01", "sd-02"]) {
    db.prepare("UPDATE concept_starts SET how = 'studied', lesson_id = NULL WHERE note_id = ?").run(id);
    db.prepare("UPDATE lessons SET state = 'replaced', finished_at = NULL, finished_study_day = NULL WHERE note_id = ?").run(id);
  }
  db.close();
}

/**
 * Finished lessons for Learn's History and its Course outline (M22.10): each concept a lesson started gets a short finished lesson,
 * one or two a day over the last ten days, and the Review day before yesterday gets a finished re-teach of two units. The first
 * lesson cites its note's first claim in words the note no longer has, so reading it again shows what changed. Run after the seeds
 * that start the concepts.
 */
async function learnHistory(): Promise<void> {
  const db = openDummy();
  const studyDir = studyDirPath();
  const notes = await NoteStore.open(studyDir, db);
  const started = (db.prepare("SELECT note_id FROM concept_starts WHERE how = 'lesson' ORDER BY note_id").all() as { note_id: string }[]).map((r) => r.note_id);
  const ready = readyNotes({ studyDir, notes }, started);
  const lessonFor = (noteId: string): Lesson | null => {
    const note = ready.get(noteId);
    const claim = note?.claims.claims[0]?.id;
    if (note === undefined || claim === undefined) return null;
    const cite = { type: "note" as const, refs: [{ note: noteId, claim }] };
    const out = {
      win: `You will be able to say what ${note.title.toLowerCase()} is and when to use it.`,
      goalLine: "",
      taught: "A short sample lesson.",
      blocks: [
        { kind: "heading", text: `What ${note.title.toLowerCase()} is` },
        { kind: "text", text: note.body.split("\n").find((l) => l.trim() !== "" && !l.startsWith("#"))?.replace(/⟦c\d+⟧/g, "").trim() ?? note.title, source: cite },
        {
          kind: "question",
          stem: `Which of these best describes ${note.title.toLowerCase()}?`,
          source: cite,
          explanation: "The first choice is what the note says.",
          answer: { format: "pick", options: [{ text: "What the note says", right: true, feedback: "Right." }, { text: "Something else", right: false, feedback: "Not quite." }] },
        },
      ],
    };
    return buildLesson(out as unknown as TeacherLesson, lessonContextFor(studyDir, note, ready));
  };
  const insert = db.prepare(
    `INSERT INTO lessons (note_id, note_hash, written_at, study_day, call_id, author, lesson, state, opened_at, answers, finished_at, finished_study_day)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 'finished', ?, ?, ?, ?)`,
  );
  const author = JSON.stringify({ model: "claude-opus-5-5", effort: "high", at: at(10) });
  const hours = ["09:17", "13:40", "20:05", "16:47", "11:02", "18:20"];
  let made = 0;
  for (const noteId of started) {
    const lesson = lessonFor(noteId);
    if (lesson === null) continue;
    if (made === 0) {
      const first = Object.values(lesson.citations)[0];
      if (first !== undefined) first.claimText = "An older wording of this claim, from before the note was written again.";
    }
    const daysAgo = Math.floor(made / 2) + (made % 3 === 0 ? 0 : 1);
    const day = addDays(today, -daysAgo);
    const finishedAt = `${day}T${hours[made % hours.length]}:00Z`;
    const hash = made === 0 ? "an older note" : noteHash(studyDir, noteId);
    const saved = insert.run(noteId, hash, finishedAt, day, author, JSON.stringify(lesson), finishedAt, JSON.stringify({ q1: { kind: "pick", choice: "o1" } }), finishedAt, day);
    db.prepare("UPDATE concept_starts SET lesson_id = ? WHERE note_id = ?").run(Number(saved.lastInsertRowid), noteId);
    made += 1;
  }
  const units = ["cd-05", "cd-07"].flatMap((noteId) => {
    const lesson = lessonFor(noteId);
    return lesson === null ? [] : [{ noteId, title: lesson.conceptTitle, covers: [noteId], assessmentId: 0, lesson }];
  });
  // A re-teach belongs to a Review sitting: the Review seed's first one stands in for the sitting it came from.
  const sitting = db.prepare("SELECT id FROM review_sessions ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (units.length > 0 && sitting !== undefined) {
    const day = addDays(today, -2);
    db.prepare(
      `INSERT INTO reteaches (session_id, study_day, written_at, author, units, answers, unit_at, state, finished_at, finished_study_day)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'finished', ?, ?)`,
    ).run(sitting.id, day, `${day}T15:00:00Z`, author, JSON.stringify(units), JSON.stringify(Object.fromEntries(units.map((_, i) => [i, { q1: { kind: "pick", choice: "o1" } }]))), units.length, `${day}T15:30:00Z`, day);
  }
  db.close();
}

/**
 * A lesson that goes deeper, for Learn's "Deeper" tag: the finished lessons take the course and depth they were written for, and
 * System design reuses one finished Coding note in its first section at Apply, deeper than its lesson taught it. Run after
 * "learn-history".
 */
function learnDeeper(): void {
  const db = openDummy();
  db.exec(`UPDATE lessons SET
    course = (SELECT pc.subject_code FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
              WHERE pc.note_id = lessons.note_id AND pc.status <> 'dropped' ORDER BY pc.position, s.position LIMIT 1),
    depth = (SELECT pc.depth FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
             WHERE pc.note_id = lessons.note_id AND pc.status <> 'dropped' ORDER BY pc.position, s.position LIMIT 1)
    WHERE course IS NULL`);
  const taught = db
    .prepare("SELECT l.note_id AS noteId, pc.title AS title FROM lessons l JOIN plan_concepts pc ON pc.note_id = l.note_id AND pc.subject_code = 'cd' WHERE l.state = 'finished' AND l.depth IN ('Recognize', 'Understand') ORDER BY l.id LIMIT 1")
    .get() as { noteId: string; title: string } | undefined;
  const sd = db.prepare("SELECT plan FROM course_plans WHERE subject_code = 'sd'").get() as { plan: string } | undefined;
  if (taught === undefined || sd === undefined) throw new Error("The full folder has no finished Coding lesson below Apply, or no System design plan.");
  const plan = JSON.parse(sd.plan) as { sections: { concepts: { key: string }[] }[] };
  const first = plan.sections[0];
  const firstKey = first?.concepts[0]?.key;
  if (first === undefined || firstKey === undefined) throw new Error("System design's plan has no first section.");
  const at = (db.prepare("SELECT position FROM plan_concepts WHERE subject_code = 'sd' AND key = ?").get(firstKey) as { position: number }).position;
  db.prepare("UPDATE plan_concepts SET position = position + 1 WHERE subject_code = 'sd' AND position >= ?").run(at);
  const key = "reused-deeper";
  first.concepts.splice(1, 0, { key });
  db.prepare("UPDATE course_plans SET plan = ? WHERE subject_code = 'sd'").run(JSON.stringify(plan));
  db.prepare(
    `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
     VALUES ('sd', ?, ?, ?, ?, 'Apply', 'You use it to size a design.', ?, 'existing', ?)`,
  ).run(key, taught.noteId, at + 1, taught.title, JSON.stringify({ key, title: taught.title, whyHere: "You use it to size a design." }), new Date().toISOString());
  db.close();
}

/** Removes the written questions of the Review day, so the app has to write them when Review opens. */
function reviewUnwritten(): void {
  const db = openDummy();
  db.exec("DELETE FROM review_questions WHERE state = 'ready'");
  db.exec("DELETE FROM review_question_failures");
  db.close();
}

/**
 * Practice with three problems not written yet (Tree traversal and Cache in New, Sliding window in In progress): with the usage stop
 * faked over its percent (OTTO_FAKE_USAGE), the item writer is held and the rows say Paused. Run after "seed-practice".
 */
function practiceUnwritten(): void {
  const db = openDummy();
  for (const [subject, key] of [["cd", "tree-traversal"], ["sd", "cache"], ["cd", "sliding-window"]] as const) {
    const entry = entryByKey(db, subject, key);
    if (entry === null) throw new Error(`The Practice seed has no ${subject}/${key}.`);
    withdrawWaiting(db, entry.id, "design dummy: not written yet", true);
  }
  db.close();
}

/**
 * Practice with entries waiting to join New: the Trees skills' lessons not taken yet (their concepts not started, so Learn lists them
 * next), and a Trees capstone that waits for both. The New column then ends with "Waiting to join New". Run after "seed-practice".
 */
function practiceWaiting(): void {
  const db = openDummy();
  const unstart = db.prepare("DELETE FROM concept_starts WHERE note_id = ?");
  const unjoin = db.prepare("UPDATE practice_entries SET joined_new_day = NULL WHERE id = ?");
  let position = 0;
  for (const key of ["tree-traversal", "binary-search-tree"]) {
    const entry = entryByKey(db, "cd", key);
    if (entry === null || entry.noteId === null) throw new Error(`The Practice seed has no cd/${key} with a note.`);
    unstart.run(entry.noteId);
    unjoin.run(entry.id);
    position = Math.max(position, entry.position);
  }
  const recipe = entryByKey(db, "cd", "binary-search-tree")?.recipe ?? null;
  insertEntry(db, { kind: "capstone", subject: "cd", section: "Trees", key: "whole-trees", conceptKey: null, noteId: null, title: "Whole tree problems", position: position + 1, recipe, needs: ["tree-traversal", "binary-search-tree"] });
  db.close();
  // Learn opens only a note whose claims check is done (a claims file), so Take the lesson can open these two (an empty check is enough here).
  for (const id of ["cd-17", "cd-18"]) writeFileSync(claimsPath(studyDirPath(), id), `${JSON.stringify({ claims: [] }, null, 2)}\n`);
}

/**
 * Coding as a course learned in class (made from the class's pages, taught by the class), with its Trees skills not started: Tree
 * traversal's note is written, so the app's start starts it with no lesson and its skill joins New; Binary search tree's note waits to be
 * written, so it waits on the "Waiting to join New" page for its note, with no Take the lesson. Run after "seed-practice".
 */
function practiceImported(): void {
  const db = openDummy();
  db.prepare("UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'cd'").run();
  for (const key of ["tree-traversal", "binary-search-tree"]) {
    const entry = entryByKey(db, "cd", key);
    if (entry === null || entry.noteId === null) throw new Error(`The Practice seed has no cd/${key} with a note.`);
    db.prepare("DELETE FROM concept_starts WHERE note_id = ?").run(entry.noteId);
    db.prepare("UPDATE practice_entries SET joined_new_day = NULL WHERE id = ?").run(entry.id);
    if (key === "binary-search-tree") db.prepare("UPDATE plan_concepts SET status = 'queued' WHERE subject_code = 'cd' AND key = ?").run(key);
    // Learn lists a note once its claims check is done (a claims file); an empty check is enough to show Tree traversal there.
    else writeFileSync(claimsPath(studyDirPath(), entry.noteId), `${JSON.stringify({ claims: [] }, null, 2)}\n`);
  }
  db.close();
}

/**
 * The large library for the graph (M36.2, scripts/design-graph-large.ts): about 300 notes in Coding, System design and Data science,
 * each course in plan sections, a few notes two courses hold, some general notes, and a third of the notes not written yet. The written
 * notes are files in one commit; the course plans and their concept rows are written straight into the database.
 */
async function graphLarge(): Promise<void> {
  const db = openDummy();
  const studyDir = studyDirPath();
  const library = largeLibrary();
  const courseName = new Map(library.courses.map((c) => [c.code, c.name]));
  const slug = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const at = (daysAgo: number): string => `${addDays(today, -daysAgo)}T10:00:00Z`;

  // The written notes: one file each, with a short body that names its prerequisites, in a single commit.
  const dir = notesDirPath(studyDir);
  await ensureRepo(dir);
  const title = new Map(library.concepts.map((c) => [c.id, c.title]));
  for (const c of library.concepts.filter((x) => x.written)) {
    const leans = c.prerequisites.map((id) => `[${title.get(id) ?? id}](${id})`);
    const note: Note = {
      id: c.id,
      title: c.title,
      subject: courseName.get(c.course) ?? "General",
      terms: [c.title.toLowerCase()],
      prerequisites: c.prerequisites,
      followsFrom: c.followsFrom,
      kindOf: c.kindOf,
      sources: [],
      author: { by: "claude-opus-5-5", effort: "high", at: at(20) },
      revised: [],
      body: `${c.title} is one idea of ${courseName.get(c.course) ?? "the library"}, written as sample text for the screenshots.${leans.length === 0 ? "" : ` It builds on ${leans.join(" and ")}.`}`,
    };
    writeFileSync(notePath(studyDir, c.id), serializeNote(note), "utf8");
  }
  await git(dir, ["add", "--", "."]);
  await git(dir, ["commit", "--quiet", "--author=claude-opus-5-5 <model@otto.local>", "-m", "Add the large sample library\n\nWhy: sample notes for the Library's graph screenshots.\nBy: claude-opus-5-5"]);

  // The course plans and their concept rows. A note a second course holds has a row there too, with the status "existing".
  const insertRow = db.prepare(
    `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, attempts, problem, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Understand', 'A sample concept for screenshots.', ?, ?, 0, NULL, ?)`,
  );
  const entryOf = (c: LargeConcept, key: string, existing: boolean): PlanConcept =>
    conceptOf({ key, title: c.title, depth: "Understand", idea: `${c.title} is one idea of the sample library.`, prerequisites: c.prerequisites }, { kindOf: c.kindOf, existingNote: existing ? c.id : null });
  for (const course of library.courses) {
    db.prepare("DELETE FROM course_plans WHERE subject_code = ?").run(course.code);
    let position = 0;
    const sections: CoursePlan["sections"] = [];
    for (const section of course.sections) {
      const held = [
        ...library.concepts.filter((c) => c.course === course.code && c.section === section.title).map((c) => ({ c, existing: false })),
        ...library.concepts.filter((c) => c.also.some((a) => a.course === course.code && a.section === section.title)).map((c) => ({ c, existing: true })),
      ];
      const concepts = held.map(({ c, existing }) => {
        const key = slug(c.title);
        position += 1;
        const entry = entryOf(c, key, existing);
        insertRow.run(course.code, key, c.id, position, c.title, JSON.stringify(entry), existing ? "existing" : c.written ? "done" : "shell", at(1));
        return entry;
      });
      sections.push({ title: section.title, concepts });
    }
    const plan: CoursePlan = { summary: `A sample course of ${position} concepts in ${sections.length} sections.`, references: [], sections, forwardLinks: [] };
    db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits, planned_at, approved_at) VALUES (?, 'approved', ?, '{}', ?, ?)").run(course.code, JSON.stringify(plan), at(20), at(19));
  }

  // About a third of the written notes are started, some a few days ago and some weeks ago, so the dots show a spread of recall.
  // Each has a review due day too: the older starts are due now and the newer ones in a few days, so some dots show a chance of recall.
  const start = db.prepare("INSERT OR REPLACE INTO concept_starts (note_id, started_at, study_day, how, due_day, due_spread, due_basis) VALUES (?, ?, ?, 'lesson', ?, 0, 'sample')");
  for (const c of library.concepts) if (c.written && c.startedDaysAgo !== null) start.run(c.id, at(c.startedDaysAgo), addDays(today, -c.startedDaysAgo), addDays(today, 18 - c.startedDaysAgo));
  db.close();
}

/**
 * Coding as a course whose plan is approved and whose concepts rest on files that came from a zip of a course in four parts: each source
 * keeps its path in the zip (Algorithms/Algorithms course/Part 1/Week 1/arrays.md), so the zip-intake tour has paths to show, and Describe
 * it has paths to read. Run after "first-run-all".
 */
function zipIntake(): void {
  const db = openDummy();
  const store = new SourceStore(studyDirPath());
  const files: { part: number; path: string; title: string; text: string; concepts: string[] }[] = [
    { part: 1, path: "Week 1/arrays.md", title: "Arrays", text: "# Arrays\n\nAn array keeps items side by side, so any position is read in one step.", concepts: ["arrays"] },
    { part: 1, path: "Week 2/searching.txt", title: "Searching", text: "Searching\n\nBinary search finds an item in a sorted list by halving the range. Two pointers walk a sorted array.", concepts: ["binary-search", "two-pointers"] },
    { part: 2, path: "Week 3/sliding-windows.html", title: "Sliding windows", text: "# Sliding windows\n\nA window slides over a sequence and keeps a running answer.", concepts: ["sliding-window"] },
    { part: 3, path: "Week 5/counting.md", title: "Counting", text: "# Counting\n\nA hash map turns a key into a position. Count how often each item appears.", concepts: ["hash-map", "frequency-counting"] },
    { part: 4, path: "Week 6/trees.md", title: "Trees", text: "# Trees\n\nVisit every node of a tree in a chosen order. A binary search tree keeps smaller items on the left.", concepts: ["tree-traversal", "binary-search-tree"] },
    { part: 4, path: "Week 7/heaps.pdf", title: "Heaps", text: "Heaps\n\nA heap keeps the smallest item at the top of the tree.", concepts: ["heap"] },
  ];
  const sourceOf = new Map<string, string[]>();
  for (const file of files) {
    const added = store.add({
      kind: "yours",
      text: file.text,
      original: new TextEncoder().encode(file.text),
      originalExtension: "txt",
      url: "",
      fileName: file.path.split("/").at(-1) as string,
      path: `Algorithms/Algorithms course/Part ${file.part}/${file.path}`,
      title: file.title,
      short: file.title,
      subject: "cd",
      contentType: "text/plain",
    });
    for (const key of file.concepts) sourceOf.set(key, [...(sourceOf.get(key) ?? []), added.record.id]);
  }
  const plan = planOf("cd", "This course covers 9 concepts in 3 sections, from your four parts of lectures.");
  for (const section of plan.sections) {
    for (const c of section.concepts) c.passages = (sourceOf.get(c.key) ?? []).map((source) => ({ source, startsWith: "A", about: "where the lectures teach it" }));
  }
  approvedCourse(db, "cd", plan, ["done", "done", "done"]);
  db.close();
}

/**
 * Coding's Materials at every state a file can be in, for the Materials page. Run after "zip-intake", which gives Coding an
 * approved plan and six files from a zip. This adds: what the zip left out and could not read; files given alone, one for each use;
 * a file with a long name whose read for problems stopped; files nobody has sorted; a file that is not used; a changed copy that
 * waits for the user's word and a file a newer version replaced; a file that could not be read at all; saved web pages; practice
 * sites; a solution whose problem is not clear; and three written notes that cite the files and pages.
 */
async function materials(): Promise<void> {
  const db = openDummy();
  const studyDir = studyDirPath();
  const text = (words: string): Uint8Array => new TextEncoder().encode(words);
  /** Saves one of Coding's own files, given `daysAgo` days ago. */
  const give = (daysAgo: number, fileName: string, words: string, path?: string): string => {
    const store = new SourceStore(studyDir, () => new Date(at(daysAgo)));
    const title = fileName.replace(/\.[a-z]+$/, "");
    return store.add({ kind: "yours", text: words, original: text(words), originalExtension: "txt", url: "", fileName, ...(path === undefined ? {} : { path }), title, short: title, subject: "cd", contentType: "text/plain" }).record.id;
  };
  const sorted = (id: string, kind: string, uses: MaterialUse[], by: "app" | "user" = "app"): void => setMaterial(db, "cd", id, { uses, kind, sortedBy: by });

  // The zip's own files: sorted by the app, and listed under the zip with what it left out and could not read.
  const zipped = new SourceStore(studyDir).forSubject("cd").filter((r) => r.kind === "yours");
  const kinds = ["Lecture notes, week 1", "Lecture notes, week 2", "Lecture notes, week 3", "Lecture notes, week 5", "Lecture notes, week 6", "Lecture slides, week 7"];
  zipped.forEach((r, i) => sorted(r.id, kinds[i] ?? "Lecture notes", i === 1 ? ["teach", "problems"] : ["teach"]));
  db.prepare("INSERT INTO material_intakes (subject_code, name, what, path, taken, already, refused, skipped, notes, sources, at) VALUES ('cd', ?, 'zip', ?, ?, ?, ?, ?, '[]', ?, ?)").run(
    "Algorithms course.zip",
    "C:\\Users\\sample\\Downloads\\Algorithms course.zip",
    zipped.length,
    2,
    JSON.stringify([{ name: "Part 2/Week 4/sorting-scan.pdf", reason: "The PDF has no text in it: it is a scan of pages. Give a copy with text in it." }]),
    JSON.stringify([
      { path: "Algorithms/Algorithms course/Part 1/Week 1/lecture-recording.mp4", reason: "A video" },
      { path: "Algorithms/Algorithms course/Part 3/Week 5/whiteboard.heic", reason: "A picture" },
      { path: "Algorithms/Algorithms course/.DS_Store", reason: "A file the computer made, not a course file" },
    ]),
    JSON.stringify(zipped.map((r) => r.id)),
    at(12),
  );
  const zipProblems = zipped[1];
  if (zipProblems !== undefined) {
    const row = insertFileSource(db, "cd", { fileId: zipProblems.id, fileName: zipProblems.fileName ?? zipProblems.title, title: zipProblems.title });
    setFileStatus(db, row, { status: "read", offers: "Two exercises at the end of the notes" });
    const source = fileSourceById(db, "cd", row);
    if (source !== null) {
      saveFileProblems(db, "cd", source, [
        { key: "week2-ex1", title: "Exercise 1", summary: "Search a sorted list", statement: "Find 7 in the sorted list 1, 3, 4, 7, 9, 12 by halving the range.", solution: null, needs: ["binary-search"], practises: ["binary-search"], otherWays: [], beyond: null, difficulty: 1, needsFigure: false, ref: { page: null, label: "Exercise 1" } },
        { key: "week2-ex2", title: "Exercise 2", summary: "Two pointers", statement: "Find two numbers in a sorted array that add up to 16.", solution: null, needs: ["two-pointers"], practises: ["two-pointers"], otherWays: [], beyond: null, difficulty: 2, needsFigure: false, ref: { page: null, label: "Exercise 2" } },
      ]);
    }
  }

  // Files given alone, one for each use.
  const set1 = give(9, "problem-set-1.pdf", "Problem set 1\n\n1. Search a rotated array.\n2. Count pairs with a given sum.\n3. Find the longest window with no repeated letter.");
  sorted(set1, "Problem set, weeks 1 to 3", ["problems"]);
  const set1Row = insertFileSource(db, "cd", { fileId: set1, fileName: "problem-set-1.pdf", title: "problem-set-1" });
  setFileStatus(db, set1Row, { status: "read", offers: "Three problems on searching and windows" });
  const set1Source = fileSourceById(db, "cd", set1Row);
  if (set1Source !== null) {
    saveFileProblems(db, "cd", set1Source, [
      { key: "set1-q1", title: "Search in a rotated array", summary: "Search a rotated array", statement: "A sorted array was rotated at an unknown point. Find a given value in it in O(log n) steps.", solution: null, needs: ["binary-search"], practises: ["binary-search"], otherWays: [], beyond: null, difficulty: 3, needsFigure: false, ref: { page: 1, label: "Question 1" } },
      { key: "set1-q2", title: "Pairs with a given sum", summary: "Count pairs with a given sum", statement: "Count the pairs of numbers in a sorted array that add up to k.", solution: "Walk two pointers from both ends.", needs: ["two-pointers"], practises: ["two-pointers"], otherWays: [], beyond: null, difficulty: 2, needsFigure: false, ref: { page: 1, label: "Question 2" } },
      { key: "set1-q3", title: "Longest run with no repeated letter", summary: "Longest window with no repeat", statement: "Find the length of the longest run of letters in a string in which no letter repeats.", solution: null, needs: ["sliding-window"], practises: ["sliding-window"], otherWays: [], beyond: null, difficulty: 3, needsFigure: false, ref: { page: 2, label: "Question 3" } },
    ]);
  }
  const answers = give(9, "problem-set-1-solutions.pdf", "Solutions to problem set 1\n\n1. Halve the range and keep the sorted half in view.");
  sorted(answers, "Worked solutions to problem set 1", ["solutions"]);
  const answersRow = insertFileSource(db, "cd", { fileId: answers, fileName: "problem-set-1-solutions.pdf", title: "problem-set-1-solutions" });
  setFileStatus(db, answersRow, { status: "read", offers: "Solutions to problem set 1" });
  // A solution the app is not sure about: its number is the problem's, its words are about something else.
  askSolution(db, "cd", answersRow, { label: "3", about: "The longest run of letters with no repeat", solution: "Keep a window and a set of the letters in it. Move the right end one letter at a time; while the new letter is in the set, drop letters from the left end. The answer is the widest window seen." }, "set1-q3");
  sorted(give(8, "syllabus-autumn-2026.docx", "Algorithms, autumn 2026\n\nWeek 1 arrays. Week 2 searching. Midterm on 14 October."), "Course outline with dates and the exam's topics", ["facts"]);
  sorted(give(8, "grades.csv", "student,score\na,71\nb,64"), "Data set for problem set 2", ["needed"]);
  const marking = give(7, "midterm-2025-marking-scheme.pdf", "Marking scheme\n\nQuestion 1: 4 marks for the invariant, 2 for the bound.");
  sorted(marking, "Marking guide for last year's midterm", ["marking"]);
  setFileStatus(db, insertFileSource(db, "cd", { fileId: marking, fileName: "midterm-2025-marking-scheme.pdf", title: "midterm-2025-marking-scheme" }), { status: "read", offers: "Marks for each step of four questions" });
  sorted(give(6, "extra-reading-amortised-analysis.md", "# Amortised analysis\n\nThe cost of a run of operations, shared out over them."), "Background reading", ["gaps"], "user");
  sorted(give(6, "old-timetable.xlsx", "Monday 9:00 lecture. Thursday 14:00 lab."), "A timetable from another term", [], "user");

  // A long name, and a read for problems that stopped.
  const long = give(5, "CS2040 Data Structures and Algorithms - Lecture 07 - Balanced search trees and their rotations (annotated, final v3).pdf", "Balanced search trees\n\nA rotation keeps the order and changes the height.\n\nExercise: rotate the tree left at its root.");
  sorted(long, "Lecture slides with exercises, week 7", ["teach", "problems"]);
  const longRow = insertFileSource(db, "cd", { fileId: long, fileName: "CS2040 Data Structures and Algorithms - Lecture 07 - Balanced search trees and their rotations (annotated, final v3).pdf", title: "Lecture 07" });
  setFileStatus(db, longRow, { status: "failed", note: "The model's answer was cut off part-way through the file. Press Read again to carry on from where it stopped." });

  // Two files nobody has sorted yet.
  give(3, "reading-list.txt", "Reading list\n\nIntroduction to Algorithms, chapters 2 and 6.");
  give(3, "lab-2-starter.py", "def search(items, wanted):\n    pass");

  // A file a newer version replaced, and a changed copy that waits for the user's word.
  const week0 = give(11, "week-0-overview.md", "# Overview\n\nThis course has four parts.");
  const week0New = give(4, "week-0-overview-v2.md", "# Overview\n\nThis course has four parts and a project.");
  sorted(week0, "Course overview", ["teach"]);
  sorted(week0New, "Course overview", ["teach"]);
  setReplacedBy(db, "cd", week0, week0New);
  const outline = give(10, "exam-topics.txt", "Exam topics\n\nSearching, windows, hashing.");
  sorted(outline, "List of the exam's topics", ["facts"]);
  const outlineNew = give(1, "exam-topics.txt", "Exam topics\n\nSearching, windows, hashing, trees.");
  ensureMaterial(db, "cd", outlineNew, []);
  setCopyOf(db, "cd", outlineNew, outline);

  // A file given alone that could not be read.
  db.prepare("INSERT INTO material_intakes (subject_code, name, what, path, taken, already, refused, skipped, notes, sources, at) VALUES ('cd', ?, 'file', ?, 0, 0, ?, '[]', '[]', '[]', ?)").run(
    "chapter-3-scan.pdf",
    "C:\\Users\\sample\\Downloads\\chapter-3-scan.pdf",
    JSON.stringify([{ name: "chapter-3-scan.pdf", reason: "The PDF has no text in it: it is a scan of pages. Give a copy with text in it." }]),
    at(2),
  );

  // The web pages the app saved for the course's notes.
  const web = new SourceStore(studyDir, () => new Date(at(15)));
  const page = (url: string, title: string, short: string, words: string): string =>
    web.add({ kind: "web", text: words, original: text(words), originalExtension: "html", url, title, short, subject: "cd", contentType: "text/html" }).record.id;
  const pages = [
    page("https://en.wikipedia.org/wiki/Binary_search", "Binary search - Wikipedia", "Wikipedia, Binary search", "Binary search compares the target value to the middle element of the array."),
    page("https://cp-algorithms.com/others/two_pointers.html", "The two pointers method - Algorithms for Competitive Programming", "CP-Algorithms, Two pointers", "Two pointers walk the array from both ends."),
    page("https://docs.python.org/3/library/bisect.html", "bisect - Array bisection algorithm - Python 3.13 documentation", "Python docs, bisect", "This module keeps a list in sorted order."),
  ];

  // The sites Practice finds problems on: two the app found, one the learner gave.
  const leet = saveSource(db, "cd", { url: "https://leetcode.com/problemset/", title: "LeetCode", origin: "found", offers: "Interview problems with tests", checksAnswers: true, account: "sign_in", canRead: "yes" }, true);
  saveSource(db, "cd", { url: "https://cses.fi/problemset/", title: "CSES Problem Set", origin: "found", offers: "A graded list of classic problems", checksAnswers: true, account: "sign_in", canRead: "yes" }, true);
  const own = saveSource(db, "cd", { url: "https://example.edu/cs2040/practice", title: "Course practice page", origin: "user", offers: "The course's own practice list", checksAnswers: false, account: "none", canRead: "unknown" }, true);
  db.prepare("UPDATE practice_sources SET origin = 'user' WHERE id = ?").run(own);
  for (const [key, title] of [["lc-704", "Binary Search"], ["lc-167", "Two Sum II"], ["lc-3", "Longest Substring Without Repeating Characters"]] as const) {
    saveBankProblem(db, "cd", { key, source: "https://leetcode.com/problemset/", title, url: `https://leetcode.com/problems/${key}`, summary: title, needs: ["binary-search"], practises: ["binary-search"], otherWays: [], beyond: null, difficulty: 2, needsFigure: false }, leet);
  }
  db.close();

  // Three written notes that cite the files and the pages, so the page shows what each gave.
  const dir = notesDirPath(studyDir);
  await ensureRepo(dir);
  const cite = (ids: (string | undefined)[], kind: "yours" | "web"): Note["sources"] => ids.flatMap((id) => (id === undefined ? [] : [{ id, kind }]));
  const notes: [string, string, Note["sources"]][] = [
    ["cd-01", "Arrays", cite([zipped[0]?.id], "yours")],
    ["cd-02", "Binary search", [...cite([zipped[1]?.id, long], "yours"), ...cite([pages[0], pages[2]], "web")]],
    ["cd-03", "Two pointers", [...cite([zipped[1]?.id], "yours"), ...cite([pages[1]], "web")]],
  ];
  for (const [id, title, sources] of notes) {
    const note: Note = { id, title, subject: "Coding", terms: [title.toLowerCase()], prerequisites: [], followsFrom: [], kindOf: null, sources, author: { by: "claude-opus-5-5", effort: "high", at: at(5) }, revised: [], body: `${title} is one of the course's first ideas.` };
    writeFileSync(notePath(studyDir, id), serializeNote(note), "utf8");
    // The reader names a note's sources once its claims check is done (a claims file); an empty check is enough here.
    writeFileSync(claimsPath(studyDir, id), `${JSON.stringify({ claims: [] }, null, 2)}\n`);
  }
  await git(dir, ["add", "--", "."]);
  await git(dir, ["commit", "--quiet", "--author=claude-opus-5-5 <model@otto.local>", "-m", "Add Coding's sample notes\n\nWhy: notes that cite the course's files and pages, for the Materials page.\nBy: claude-opus-5-5"]);
}

/**
 * Coding's timetable as the app read it from the course's syllabus, before the user said a word on it: eight weeks of topics (three
 * of them past, the last with no day) and two exams. The midterm is on the day of the goal Coding has, so its ask offers the link;
 * the final names nothing it covers. Run after "materials", which gives the syllabus. The record names the files it was read
 * from, so opening the window starts no read.
 */
function timetable(): void {
  const db = openDummy();
  const files = factsFiles(db, new SourceStore(studyDirPath()), "cd");
  const syllabus = files.find((f) => f.fileName === "syllabus-autumn-2026.docx")?.id ?? null;
  setTimetable(db, "cd", { state: "read", filesKey: filesKeyOf(files), readAt: at(0) });
  timetableRows(db, syllabus, addDays(today, -19));
  db.close();
}

/** Coding's eight weeks of topics, week 1 starting on `weekOne`, and its two exams, as read from the file `syllabus`. */
function timetableRows(db: StudyDb, syllabus: string | null, weekOne: string): void {
  const weeks: [string, string[]][] = [
    ["Arrays and how they are stored", ["arrays"]],
    ["Binary search", ["binary-search"]],
    ["Two pointers", ["two-pointers"]],
    ["Sliding windows", ["sliding-window"]],
    ["Hash maps and counting", ["hash-map", "frequency-counting"]],
    ["Tree traversal", ["tree-traversal"]],
    ["Binary search trees", ["binary-search-tree"]],
    ["Heaps and priority queues", ["heap"]],
  ];
  weeks.forEach(([title, concepts], i) => {
    // The last week has no day in the file.
    const date = i === weeks.length - 1 ? null : addDays(weekOne, 7 * i);
    const when = date === null ? "Week 8, date to be announced" : `Week ${i + 1}`;
    insertTimetableRow(db, "cd", { kind: "topic", title, date, dateEnd: date === null ? null : addDays(date, 4), week: i + 1, when, readDate: date, passage: `${when}: ${title}.`, sourceId: syllabus, concepts });
  });
  const midterm = addDays(today, 9);
  insertTimetableRow(db, "cd", {
    kind: "exam",
    title: "Midterm",
    date: midterm,
    when: "End of week 4",
    readDate: midterm,
    passage: "Midterm at the end of week 4, in the lecture slot. It covers weeks 1 to 4: arrays, searching, two pointers and sliding windows. Closed book.",
    sourceId: syllabus,
    covers: "Weeks 1 to 4: arrays, searching, two pointers and sliding windows",
    scope: { kind: "part", sections: ["Searching"], ticked: ["sliding-window"], unticked: [] },
  });
  const final = addDays(today, 44);
  insertTimetableRow(db, "cd", { kind: "exam", title: "Final exam", date: final, when: "Exam week", readDate: final, passage: "Final exam in exam week. The room is announced in week 7.", sourceId: syllabus });
}

/**
 * Coding as a course learned in class that follows its class's timetable: the user said the syllabus is their own class's, the
 * class has covered weeks 1 to 5, and week 6 starts in two days. Tree traversal's note is written and waits for week 6, so
 * Practice lists its skill as waiting for the class; week 7's note is not written yet. The midterm is linked to the goal Coding
 * has and the final is no goal, so no exam is asked about. Run after "practice-imported".
 */
function timetableClass(): void {
  const db = openDummy();
  const words = "Algorithms, autumn 2026\n\nWeek 1 arrays. Week 2 binary search. Week 3 two pointers. Week 4 sliding windows. Midterm at the end of week 4.";
  const store = new SourceStore(studyDirPath(), () => new Date(at(34)));
  const syllabus = store.add({ kind: "yours", text: words, original: new TextEncoder().encode(words), originalExtension: "txt", url: "", fileName: "syllabus-autumn-2026.docx", title: "syllabus-autumn-2026", short: "syllabus-autumn-2026", subject: "cd", contentType: "text/plain" }).record.id;
  setMaterial(db, "cd", syllabus, { uses: ["facts"], kind: "Course outline with dates and the exam's topics", sortedBy: "app" });
  setTimetable(db, "cd", { state: "read", filesKey: filesKeyOf(factsFiles(db, new SourceStore(studyDirPath()), "cd")), own: true, readAt: at(30) });
  timetableRows(db, syllabus, addDays(today, -33));
  const goal = db.prepare("SELECT id FROM goals WHERE name = 'Test 2 on search and sorting'").get() as { id: number } | undefined;
  if (goal === undefined) throw new Error('The Practice seed has no goal "Test 2 on search and sorting".');
  db.prepare("UPDATE timetable_entries SET answer = 'goal', goal_id = ? WHERE subject_code = 'cd' AND title = 'Midterm'").run(goal.id);
  db.prepare("UPDATE timetable_entries SET answer = 'none' WHERE subject_code = 'cd' AND title = 'Final exam'").run();
  db.close();
}

/**
 * One Finance subject whose three notes show their maths as plain text, the way notes were written before the note writer wrote
 * formulas, and one note with no maths. The Library then offers the formula pass (src/core/librarian/formula-pass.ts).
 */
async function formulaNotes(): Promise<void> {
  const db = openDummy();
  completeFirstRun(db, {
    background: { known: "A sample learner for screenshots.", style: "", toward: "" },
    goals: [{ name: "Finance midterm", dueDate: "", subjects: ["fi"] }],
    subjects: [{ code: "fi", name: "Finance", mode: "taught" }],
  });
  db.exec("DELETE FROM course_plans");
  db.close();
  const studyDir = studyDirPath();
  const dir = notesDirPath(studyDir);
  await ensureRepo(dir);
  const bodies: [string, string, string][] = [
    ["fi-01", "Future value", "A sum grows by its rate each year: FV = PV × (1 + r)^t, where r is the yearly rate and t the number of years.⟦c1⟧\n\nA $1,000 deposit at 5% for 3 years grows to $1,000 × 1.05³ ≈ $1,157.63."],
    ["fi-02", "Present value", "A future amount is worth less today. Divide by the growth factor:\n\n```text\nPV = FV / (1 + r)^t\nPV = $2,000 / 1.06² ≈ $1,779.98\n```\n\nThe higher the rate r, the lower the present value.⟦c1⟧"],
    ["fi-03", "Expected return", "The expected return weighs each outcome by its chance: E(R) = Σ pᵢ × Rᵢ.⟦c1⟧ With a 60% chance of 10% and a 40% chance of −5%, E(R) = 0.6 × 10% + 0.4 × (−5%) = 4%."],
    ["fi-04", "Markets", "A market is where buyers and sellers meet and agree on a price.⟦c1⟧"],
  ];
  for (const [id, title, body] of bodies) {
    const note: Note = {
      id,
      title,
      subject: "Finance",
      terms: [title.toLowerCase()],
      prerequisites: [],
      followsFrom: [],
      kindOf: null,
      sources: [],
      author: { by: "claude-opus-5-5", effort: "high", at: at(5) },
      revised: [],
      body,
    };
    writeFileSync(notePath(studyDir, id), serializeNote(note), "utf8");
  }
  await git(dir, ["add", "--", "."]);
  await git(dir, ["commit", "--quiet", "--author=claude-opus-5-5 <model@otto.local>", "-m", "Add the Finance sample notes\n\nWhy: notes with plain-text maths for the formula pass's screenshots.\nBy: claude-opus-5-5"]);
}

/**
 * Figures in a sample note (the note on consistent hashing): one drawn, one not drawn yet and one that could not be drawn, so
 * the note's reader shows each state. The drawing is a figure from the drawing test of 2026-12-12, on an invented example. The
 * note is written in the note writer's order of parts (core/librarian/writer.ts), so its page shows an outline and the breaks
 * between parts.
 */
async function figures(): Promise<void> {
  const db = openDummy();
  const studyDir = studyDirPath();
  const id = "sd-03";
  const note = parseNote(readFileSync(notePath(studyDir, id), "utf8"));
  const example =
    "**Example.** A ring has positions 0 to 359. Server S1 is at 40, S2 at 130, S3 at 220 and S4 at 310. Key k1 at 10 belongs to S1, k2 at 75 to S2, k3 at 140 and k4 at 200 to S3, and k5 at 250 to S4. Key k6 at 330 passes 359, starts again at 0 and reaches S1 at 40.";
  const [opening, ...rest] = note.body.trim().split("\n\n");
  const body = [
    `${opening} It holds when servers and keys are hashed onto one ring; it does not even out the load by itself.`,
    "**Why it matters.** A cache or a database that grows one server at a time keeps almost all of its data where it is.",
    `**Definition.** ${rest.join("\n\n")}`,
    example,
    "![The ring with four servers and six keys, each key joined to the next server clockwise](figure:f1)",
    "When S2 leaves, only the keys between S1 and S2 move, and they move to S3.",
    "![The same ring after S2 has left](figure:f2)",
    "A server with more room can take several places on the ring, so that it gets a larger share of the keys.",
    "![A ring where one server holds three places](figure:f3)",
    "**Key insight.** A key's server depends only on its neighbours on the ring, so a change touches one stretch of it.",
    "**Traps.**\n- Thinking the keys spread evenly by themselves. Correction: give each server several places on the ring.\n- Hashing servers and keys with different functions. Correction: both must land on the same ring.",
  ].join("\n\n");
  writeFileSync(notePath(studyDir, id), serializeNote({ ...note, body }), "utf8");
  const file: FiguresFile = {
    figures: [
      { id: "f1", shows: "The ring with four servers and six keys, each key joined to the next server clockwise", notice: "Each key belongs to the next server clockwise. S3 holds two keys. k6 wraps past position 0 to S1.", claims: [], details: "S1 40, S2 130, S3 220, S4 310; k1 10, k2 75, k3 140, k4 200, k5 250, k6 330", drawn: { tikz: "\\begin{tikzpicture}\n\\end{tikzpicture}", by: "claude-fable-5-2", effort: "high", at: at(2) } },
      { id: "f2", shows: "The same ring after S2 has left", notice: "Only k2 moves, to S3.", claims: [], details: "S1 40, S3 220, S4 310; k2 75" },
      { id: "f3", shows: "A ring where one server holds three places", notice: "The server with three places gets about three times the keys.", claims: [], details: "" },
    ],
  };
  writeFileSync(figuresPath(studyDir, id), `${JSON.stringify(file, null, 2)}\n`, "utf8");
  writeFileSync(figureSvgPath(studyDir, id, "f1"), readFileSync(join(import.meta.dirname, "design-figure-ring.svg"), "utf8").trim(), "utf8");
  db.prepare("INSERT OR REPLACE INTO figure_work (owner, figure_id, starts, problem, updated_at) VALUES (?, 'f3', 2, ?, ?)").run(id, "The figure writer's drawing did not compile, twice.", at(1));
  db.close();
  const dir = notesDirPath(studyDir);
  await git(dir, ["add", "--", "."]);
  await git(dir, ["commit", "--quiet", "--author=claude-fable-5-2 <model@otto.local>", "-m", "Add figures to the sample note on consistent hashing\n\nWhy: a drawn, a waiting and a failed figure for the screenshots.\nBy: claude-fable-5-2"]);
}

/**
 * Figures in what the folder has of a lesson, a Review question and a Practice problem, kept as the app keeps them. The lesson
 * gets a drawn figure, one not drawn yet and one that could not be drawn; the question and the problem get drawn ones. The
 * row of boxes is drawn by hand for these pictures.
 */
function textFigures(): void {
  const db = openDummy();
  const row = readFileSync(join(import.meta.dirname, "design-figure-row.svg"), "utf8").trim();
  const drawn = { tikz: "\\begin{tikzpicture}\\end{tikzpicture}", by: "claude-opus-5-5", effort: "high", at: at(1) };
  const figure = (id: string, shows: string, notice: string, svg?: string): NewKeptFigure => ({ figure: { id, shows, notice, claims: [], details: "", ...(svg === undefined ? {} : { drawn }) }, ...(svg === undefined ? {} : { svg }) });
  const line = (id: string, shows: string): string => `![${shows}](figure:${id})`;
  const ROW = "A sorted row of eight numbers with the middle one marked";

  const lesson = db.prepare("SELECT id, lesson FROM lessons WHERE state = 'written' ORDER BY id LIMIT 1").get() as { id: number; lesson: string } | undefined;
  if (lesson !== undefined) {
    const built = JSON.parse(lesson.lesson) as Lesson;
    const HALF = "The same row with the left half greyed out";
    const UNSORTED = "The same numbers out of order, with the middle one marked";
    let texts = 0;
    for (const block of built.blocks) {
      if (block.kind === "text" && texts++ === 0) block.text += `\n\n${line("f1", ROW)}`;
      if (block.kind === "example") {
        const second = exampleLines(block)[1];
        if (second !== undefined) second.text += `\n\n${line("f2", HALF)}`;
      }
      if (block.kind === "reveal") block.answer.text += `\n\n${line("f3", UNSORTED)}`;
    }
    db.prepare("UPDATE lessons SET lesson = ? WHERE id = ?").run(JSON.stringify(built), lesson.id);
    const owner = lessonFigures(lesson.id);
    keepText(db, owner, { subject: "cd", title: built.conceptTitle, about: "A lesson.", text: "" }, [
      figure("f1", ROW, "The middle item is compared first.", row),
      figure("f2", HALF, "Half of the row is thrown away."),
      figure("f3", UNSORTED, "The middle item says nothing about the halves."),
    ]);
    db.prepare("INSERT OR REPLACE INTO figure_work (owner, figure_id, starts, problem, updated_at) VALUES (?, 'f3', 2, ?, ?)").run(owner, "The figure writer's drawing did not compile, twice.", at(1));
  }

  // The question on arrays is one of the Review seed's day.
  const question = db.prepare("SELECT id, question FROM review_questions WHERE note_id = 'cd-01' AND state = 'ready' ORDER BY id LIMIT 1").get() as { id: number; question: string } | undefined;
  if (question !== undefined) {
    const ARRAY = "An array of eight items with the item at position 3 marked";
    const written = JSON.parse(question.question) as { question: { stem: string } };
    written.question.stem = `${line("f1", ARRAY)}\n\n${written.question.stem}`;
    db.prepare("UPDATE review_questions SET question = ? WHERE id = ?").run(JSON.stringify(written), question.id);
    keepText(db, questionFigures(question.id), { subject: "cd", title: "Array", about: "A Review question.", text: "" }, [figure("f1", ARRAY, "The items stand one after another.", row.replace(">middle<", ">position 3<"))]);
  }

  // The problem on a cache has an answer key, so a wrong final answer shows its result, with the solution, without a model call.
  const item = db
    .prepare("SELECT i.id, i.content FROM practice_items i JOIN practice_entries e ON e.id = i.entry_id WHERE e.title = 'Cache' AND i.state IN ('written', 'started') AND i.spare = 0 ORDER BY i.id LIMIT 1")
    .get() as { id: number; content: string } | undefined;
  if (item !== undefined) {
    const content = JSON.parse(item.content) as { statement: string; reference: string | null };
    const SLOTS = "A cache drawn as a row of eight slots, with the slot of the key marked";
    const AFTER = "The same row after the write";
    content.statement += `\n\n${line("f1", SLOTS)}`;
    const figures = [figure("f1", SLOTS, "The key has one slot.", row.replace(">middle<", ">the key<"))];
    if (content.reference !== null) {
      content.reference += `\n\n${line("f2", AFTER)}`;
      figures.push(figure("f2", AFTER, "Only the key's slot changed.", row.replace(">middle<", ">written<")));
    }
    db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify(content), item.id);
    keepText(db, itemFigures(item.id), { subject: "sd", title: "Cache", about: "A Practice problem.", text: "" }, figures);
  }
  db.close();
}

/**
 * "Update automatically" turned off, saved where the app keeps it (updates.json in the app's settings folder, which a design run
 * points at the folder's own userdata): the app then opens at once, and an update found shows only the title strip's Update button.
 */
function updatesOff(): void {
  const userData = process.env["OTTO_USER_DATA_DIR"];
  if (userData === undefined || userData === "") throw new Error("updates-off needs OTTO_USER_DATA_DIR, the folder's own settings folder.");
  mkdirSync(userData, { recursive: true });
  writeFileSync(join(userData, "updates.json"), `${JSON.stringify({ auto: false }, null, 2)}\n`, "utf8");
}

/**
 * Two schedules whose goal's day has passed, for the schedule archive: "Test 1 on arrays" (yesterday) and "Phone screens" (three days
 * ago), both goals of the Practice seed. Each plan asks rung 1 of every Coding skill, so the skills past rung 1 count as reached. Run
 * after "seed-practice".
 */
function scheduleArchived(): void {
  const db = openDummy();
  const skills = db.prepare("SELECT e.id FROM practice_entries e JOIN practice_placements h ON h.entry_id = e.id WHERE h.subject_code = 'cd' AND e.kind = 'skill' ORDER BY h.position").all() as { id: number }[];
  const topics = skills.map((e) => ({ entry: e.id, lessonMinutes: null, rungMinutes: 10, good: 1, strong: 1, amazing: 1, why: "The test asks for it." }));
  const insert = db.prepare("INSERT INTO practice_schedules (goal_id, state, plan, minutes, shown, made_at, planned_at, color) VALUES (?, 'ready', ?, NULL, 0, ?, ?, ?)");
  for (const [name, color, made] of [
    ["Test 1 on arrays", "teal", 12],
    ["Phone screens", "orange", 20],
  ] as const) {
    const goal = db.prepare("SELECT id FROM goals WHERE name = ?").get(name) as { id: number } | undefined;
    if (goal === undefined) throw new Error(`The Practice seed has no goal "${name}".`);
    insert.run(goal.id, JSON.stringify({ summary: "", topics }), at(made), at(made), color);
  }
  db.close();
}

/**
 * Months of invented history for Stats: time on lessons, Review, Practice and reading notes on most days of the last thirteen months, with gaps and busy
 * weeks; a finished lesson on some of those days; and four started concepts given an older start and answers far apart, so the
 * Library's memory breakdown has young, mature and relearning notes and the retention table has every period, with a predicted recall
 * on every answer, as the app keeps. Numbers come from a fixed
 * seed, so every run draws the same pictures. Run after the seeds that start the concepts.
 */
function statsHistory(): void {
  const db = openDummy();
  let state = 20261215;
  const random = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const addTime = db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES (?, ?, ?) ON CONFLICT (study_day, activity) DO UPDATE SET seconds = seconds + excluded.seconds");
  const finished = db.prepare("INSERT INTO events (at, study_day, kind, data) VALUES (?, ?, 'lesson_finished', '{}')");
  for (let ago = 400; ago >= 0; ago -= 1) {
    const day = addDays(today, -ago);
    // A quiet stretch in the spring and fewer days at weekends, so the calendars have gaps and a rhythm.
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const chance = ago > 200 && ago < 230 ? 0.1 : weekday === 0 || weekday === 6 ? 0.45 : 0.8;
    if (random() > chance) continue;
    const scale = 0.4 + random() * 1.6;
    if (random() < 0.5) addTime.run(day, "lesson", Math.round(scale * 900 + random() * 900));
    if (random() < 0.85) addTime.run(day, "review", Math.round(scale * 600 + random() * 600));
    if (random() < 0.45) addTime.run(day, "practice", Math.round(scale * 1200 + random() * 1500));
    if (random() < 0.35) finished.run(`${day}T18:00:00Z`, day);
    if (random() < 0.4) addTime.run(day, "reading", Math.round(scale * 400 + random() * 800));
  }
  const answer = db.prepare(
    "INSERT INTO review_answers (note_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, predicted_recall) VALUES (?, ?, ?, ?, 1, ?, ?, ?)",
  );
  const started = (db.prepare("SELECT note_id FROM concept_starts ORDER BY note_id LIMIT 4").all() as { note_id: string }[]).map((r) => r.note_id);
  const histories: { start: number; answers: [number, "pass" | "miss"][] }[] = [
    { start: 300, answers: [[299, "pass"], [294, "pass"], [280, "pass"], [240, "pass"], [160, "pass"], [40, "pass"]] },
    { start: 250, answers: [[249, "pass"], [245, "miss"], [244, "pass"], [235, "pass"], [205, "pass"], [120, "pass"]] },
    { start: 90, answers: [[89, "pass"], [85, "pass"], [72, "pass"], [40, "miss"], [39, "pass"], [30, "pass"]] },
    { start: 60, answers: [[59, "pass"], [55, "pass"], [44, "pass"], [20, "pass"], [3, "miss"]] },
  ];
  started.forEach((noteId, i) => {
    const h = histories[i];
    if (h === undefined) return;
    db.prepare("UPDATE concept_starts SET study_day = ?, started_at = ? WHERE note_id = ?").run(addDays(today, -h.start), at(h.start), noteId);
    // What each question's time depends on, as the app keeps it with every answer. Later plans read it.
    const factors: TimeFactors = { words: 40, format: "pick", subject: noteId.replace(/-\d+$/, ""), level: "Understand" };
    for (const [ago, outcome] of h.answers) answer.run(noteId, addDays(today, -ago), at(ago), at(ago), JSON.stringify(factors), outcome, 0.7 + random() * 0.25);
  });
  // The app keeps the recall it predicted with every answer; the earlier seeds' answers have none, so Expected would show nothing.
  for (const { id } of db.prepare("SELECT id FROM review_answers WHERE predicted_recall IS NULL AND outcome IN ('pass', 'miss', 'idk')").all() as { id: number }[]) {
    db.prepare("UPDATE review_answers SET predicted_recall = ? WHERE id = ?").run(0.72 + random() * 0.2, id);
  }
  db.close();
}

/**
 * Two looks at files before a plan is made from them (FilesStep.tsx). Biology is a new course whose files are sorted: a term of lectures,
 * sheets with and without solutions, a textbook, a syllabus and a form. Coding got three files later. Run after "materials".
 */
function filesLook(): void {
  const db = openDummy();
  const store = new SourceStore(studyDirPath(), () => new Date(at(0)));
  const give = (subject: string, fileName: string, path?: string): string => {
    const words = `# ${fileName.replace(/\.[a-z]+$/, "")}\n\nWhat this file of the ${subject} course says, in a sentence of its own.`;
    const bytes = new TextEncoder().encode(words);
    const title = fileName.replace(/\.[a-z]+$/, "");
    return store.add({ kind: "yours", text: words, original: bytes, originalExtension: "pdf", url: "", fileName, ...(path === undefined ? {} : { path }), title, short: title, subject, contentType: "application/pdf" }).record.id;
  };
  addSubject(db, { code: "bi", name: "Cell biology", mode: "course", purpose: "I want to understand how a cell works well enough to follow a first course in medicine. The textbook is only there to look things up." });
  db.prepare("UPDATE course_plans SET status = 'files' WHERE subject_code = 'bi'").run();
  const zip = "Cell biology, autumn";
  const topics = ["The cell and its parts", "Membranes", "Proteins and enzymes", "Energy and respiration", "Photosynthesis", "The cell cycle", "DNA and its copying", "From gene to protein", "Gene control", "Cell signals", "Movement and shape", "Review"];
  topics.forEach((topic, i) => {
    const n = String(i + 1).padStart(2, "0");
    const id = give("bi", `lecture-${n}-${topic.toLowerCase().replaceAll(" ", "-")}.pdf`, `${zip}/Lectures/lecture-${n}.pdf`);
    setMaterial(db, "bi", id, { uses: i % 3 === 2 ? ["teach", "problems"] : ["teach"], kind: `Lecture slides ${i + 1}: ${topic.toLowerCase()}${i % 3 === 2 ? ", with questions" : ""}`, sortedBy: "app" });
  });
  for (let week = 1; week <= 6; week++) {
    const id = give("bi", `discussion-week-${week}-solutions.pdf`, `${zip}/Discussions/discussion-week-${week}-solutions.pdf`);
    setMaterial(db, "bi", id, { uses: ["teach", "problems", "solutions"], kind: `Discussion sheet, week ${week}, with worked solutions`, sortedBy: "app" });
  }
  const rest: [string, string, MaterialUse[]][] = [
    ["Essential Cell Biology.pdf", "Textbook, with exercises at the end of each chapter", ["gaps", "problems"]],
    ["homework-1.pdf", "Homework 1, no solutions", ["problems"]],
    ["homework-1-key.pdf", "Answer key to homework 1, answers only", ["solutions"]],
    ["midterm-2025.pdf", "Past midterm, 2025", ["problems"]],
    ["midterm-2025-marking.pdf", "Marking scheme of the 2025 midterm", ["solutions", "marking"]],
    ["syllabus.pdf", "Syllabus, with the exam dates and what each covers", ["facts"]],
    ["photo-consent-form.pdf", "A consent form for photos in class", []],
  ];
  for (const [name, kind, uses] of rest) setMaterial(db, "bi", give("bi", name), { uses, kind, sortedBy: "app" });
  const later: [string, string, MaterialUse[]][] = [
    ["lecture-heaps.pdf", "Lecture notes: heaps and priority queues", ["teach"]],
    ["heaps-worksheet.pdf", "Worksheet on heaps", ["problems"]],
    ["competitive-programming-notes.pdf", "Notes on contest problems, beyond the course", ["gaps"]],
  ];
  const ids = later.map(([name, kind, uses]) => {
    const id = give("cd", name);
    setMaterial(db, "cd", id, { uses, kind, sortedBy: "app" });
    return id;
  });
  db.prepare("UPDATE subjects SET mode = 'course' WHERE code = 'cd'").run();
  insertMore(db, "cd", ids, "", "files");
  db.close();
}

export const ownSteps: Record<string, () => void | Promise<void>> = {
  "stats-history": statsHistory,
  "formula-notes": formulaNotes,
  figures,
  "text-figures": textFigures,
  "updates-off": updatesOff,
  "schedule-archived": scheduleArchived,
  "zip-intake": zipIntake,
  materials,
  "files-look": filesLook,
  timetable,
  "timetable-class": timetableClass,
  "first-run-all": firstRunAll,
  "first-run-blank": firstRunBlank,
  courses,
  "full-extras": fullExtras,
  "learn-next": learnNext,
  "learn-studied": learnStudied,
  "learn-history": learnHistory,
  "learn-deeper": learnDeeper,
  "graph-large": graphLarge,
  "review-unwritten": reviewUnwritten,
  "practice-unwritten": practiceUnwritten,
  "practice-waiting": practiceWaiting,
  "practice-imported": practiceImported,
};
