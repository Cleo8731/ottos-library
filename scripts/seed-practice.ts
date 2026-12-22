// Fills a study folder with a Practice day, so the Practice page, Home's Practice card, the course card's Practice block, the Practice
// settings and the practice plan's yes page can be photographed (scripts/capture-screens.ts). No model is called: everything is made here by
// hand, and the folder must be named in OTTO_STUDY_DIR, so this never touches the default study folder.
//
//   OTTO_NO_CALLS=1 OTTO_STUDY_DIR=C:\temp\otto-practice node scripts/seed-practice.ts
//
// What it makes (all dates are relative to today's study day):
// - Coding (cd): an approved course and an approved practice plan with its ladders, one dated goal ("Test 2", 9 days away) covering it.
//   Binary search is mastered and overdue for upkeep, Two pointers is mastered and not due; Sliding window, Hash map and Frequency
//   counting are being climbed; Tree traversal and the capstone "Whole searches" are new; Binary search tree is started but its
//   ladder is not planned yet.
// - System design (sd): an approved course and practice plan with no goal: Load balancer is being climbed, Cache is new, Consistent
//   hashing is mastered.
// - Data science (ds): an approved course whose practice plan waits for the user's yes.
// - Doing an item (step 1c): Sliding window's item is a LeetCode problem with no statement pasted yet; Frequency counting's has its
//   statement, two hints and a reference; Hash map's has a saved report (code, the site's words, a screenshot) and the judge's answer, so
//   its result opens with a score and no model call; Tree traversal's has a hint and a report that skips the approach check, so its
//   result asks for the choice after a pass with hints. The notes of Binary search, Sliding window and Frequency counting are written.
// - Items answered in the app: Cache's item is a text-box problem checked by its answer key alone (so the work shown is optional), with its
//   work started and a two-line example in the empty final answer box. Binary search's upkeep item is a code box item
//   (Python) with code typed and the judge's answer kept. It is a real code item (slice 5): a test program with three example tests and four
//   hidden ones, a data file, a starting file and a reference solution; its Run and Submit run in Docker's python:3.13-slim, which the seed
//   records as the course's checking container. With every test passing, Submit uses the kept judge answer, so no model is called.
// - Written work (slice 2): Load balancer's item is a design done on paper with nothing added yet, so Done reveals the reference and its
//   key points to tick (no model call); the capstone Whole searches' item is a design on paper with words typed and the judge's answer
//   kept (5 of 6 key points, two skills named weak), so Submit opens its result with no model call, and its two skills (both mastered)
//   offer Back to rung N.
// - Your own problem material (slice 6): Coding has a practice file, "Search exam 2024", read into three bank problems (two with the file's
//   own solution, one with no solution that needs a figure it could not keep); Two pointers' upkeep item is its Question 2 served word for
//   word, with its source. System design has "Scaling homework 2024": Cache's item is a variant of its Question 1 with a numeric key worked
//   out by running code (shown as checked), and Consistent hashing's is its Question 2, a problem from a PDF page, with the picture of that
//   page kept as its figure and no solution in the file (the reference is the app's own).
// - Goals (slice 7): "Test 2" is an Exam that covers only part of Coding (the section Searching but not Arrays, and Tree traversal on its
//   own); "Test 1" (an Exam) and "Phone screens" (an Interview) are past their dates, so Home asks each kind's question; plus an Interview
//   with a date ahead, an Other goal with a date and an Other goal with none.
// - Probing and contests (slice 3): Hash map's saved judge answer is now a "not yet" (2 of 6 key points), so its result shows Find what
//   went wrong first and Contest this verdict; Sliding window has a finished miss and a Practice conversation waiting on a choice question
//   with its "Other…" row (its next item waits for the conversation), so Home's card and the Practice page show "Continue" and the conversation screen opens on it.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { NO_CALLS_ENV } from "../src/core/calls/no-calls.ts";
import { openStudyDb } from "../src/core/db.ts";
import { completeFirstRun, firstRunDone } from "../src/core/learner.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { addDays, dayNumber } from "../src/core/review/days.ts";
import { startMemory } from "../src/core/review/memory.ts";
import { NoteStore, modelWriter } from "../src/core/notes/store.ts";
import type { AuthorTag } from "../src/core/calls/author.ts";
import { insertAttempt, insertItem, insertWord, withdrawWaiting } from "../src/core/practice/items.ts";
import { insertConversation } from "../src/core/practice/conversation-records.ts";
import { patchWork } from "../src/core/practice/work.ts";
import { bankOfFile, fileSourcesOf, insertFileSource, saveFileProblems, setFigureFile, setFileStatus, type FileProblem } from "../src/core/practice/files-store.ts";
import { saveBankFigure } from "../src/core/practice/images.ts";
import { setMaterial } from "../src/core/materials/uses.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { insertEntry, patchEntry, replaceRungs, saveBankProblem, saveSectionRun, saveSource, setPlannedStart, startPlan, updatePlan, type NewEntry } from "../src/core/practice/store.ts";
import type { CoursePlan, PlanConcept } from "../src/shared/courses.ts";
import type { ItemSpec, PracticePlanAnswer, Recipe, RungKind } from "../src/shared/practice.ts";
import type { HintRecord, JudgeRecord } from "../src/shared/practice-item.ts";
import type { InkDoc, InkStroke } from "../src/shared/ink.ts";
import type { Basis, CodeParts, ItemContent } from "../src/shared/practice-lists.ts";
import { recordContainer } from "../src/core/containers/store.ts";
import { insertGoal, updateGoal } from "../src/core/review/goals.ts";
import type { GoalKind } from "../src/shared/goals.ts";

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "" || process.env[NO_CALLS_ENV] !== "1") {
  console.error(`Set ${STUDY_DIR_ENV} to a seeded study folder and ${NO_CALLS_ENV}=1. This script never uses the default study folder.`);
  process.exit(1);
}
mkdirSync(studyDirPath(), { recursive: true });
const db = openStudyDb();
const today = studyDayOf(new Date());
const ago = (days: number): string => addDays(today, -days);
const at = (days: number): string => `${ago(days)}T10:00:00Z`;

if (!firstRunDone(db)) {
  completeFirstRun(db, {
    aboutMe: "A sample learner for screenshots.",
    goals: [{ name: "Test 2 on search and sorting", dueDate: addDays(today, 9), subjects: ["cd"] }],
    subjects: [
      { code: "cd", name: "Coding", mode: "taught" },
      { code: "sd", name: "System design", mode: "taught" },
      { code: "ds", name: "Data science", mode: "taught" },
    ],
  });
}
// So that opening the window calls no model: the first run queued a course plan for each subject.
db.exec("DELETE FROM course_plans");
for (let d = 0; d <= 6; d++) db.prepare("INSERT OR REPLACE INTO study_time (weekday, minutes) VALUES (?, 30)").run(d);
db.prepare("UPDATE subjects SET priority = 'high', rank = 1 WHERE code = 'cd'").run();
db.prepare("UPDATE subjects SET priority = 'medium', rank = 2 WHERE code = 'sd'").run();
db.prepare("UPDATE subjects SET priority = 'low', rank = 3 WHERE code = 'ds'").run();

// ---- The courses ---------------------------------------------------------------------------------------

type Depth = PlanConcept["depth"];
interface Concept {
  key: string;
  title: string;
  depth: Depth;
  idea: string;
  insight?: string;
}

function conceptOf(c: Concept, prerequisites: string[]): PlanConcept {
  return {
    key: c.key,
    title: c.title,
    idea: c.idea,
    terms: [c.title.toLowerCase()],
    kind: c.depth === "Apply" ? "pattern" : "idea",
    ...(c.insight === undefined ? {} : { keyInsight: c.insight }),
    depth: c.depth,
    depthReason: "A sample concept for screenshots.",
    prerequisites,
    kindOf: null,
    existingNote: null,
    passages: [],
  };
}

// The first course has two chapters, so the Library's contents and Learn's list show chapters over sections; the other two
// have sections only.
const COURSES: Record<string, { sections: { title: string; chapter?: string; concepts: Concept[] }[] }> = {
  cd: {
    sections: [
      {
        title: "Searching",
        chapter: "Arrays and lookups",
        concepts: [
          { key: "arrays", title: "Arrays", depth: "Understand", idea: "An array keeps items side by side so any position is read in one step." },
          { key: "binary-search", title: "Binary search", depth: "Apply", idea: "Binary search finds an item in a sorted list by halving the range.", insight: "A sorted order says which half cannot hold the item." },
          { key: "two-pointers", title: "Two pointers", depth: "Apply", idea: "Two pointers walk a sorted array from both ends.", insight: "In a sorted array the sum tells you which pointer to move." },
        ],
      },
      {
        title: "Windows and hashing",
        chapter: "Arrays and lookups",
        concepts: [
          { key: "sliding-window", title: "Sliding window", depth: "Apply", idea: "A window slides over a sequence, keeping a running answer.", insight: "Add the new item, drop the old one, never start over." },
          { key: "hash-map", title: "Hash map", depth: "Apply", idea: "A hash map turns a key into a position so a lookup takes one step.", insight: "Trade memory for a lookup that is one step." },
          { key: "frequency-counting", title: "Frequency counting", depth: "Apply", idea: "Count how often each item appears, then reason about the counts.", insight: "A count table answers many questions at once." },
        ],
      },
      {
        title: "Trees",
        chapter: "Trees and graphs",
        concepts: [
          { key: "tree-traversal", title: "Tree traversal", depth: "Apply", idea: "Visit every node of a tree in a chosen order.", insight: "Pick the order by what must be known first." },
          { key: "binary-search-tree", title: "Binary search tree", depth: "Apply", idea: "A tree whose left side is smaller and right side larger.", insight: "The tree's shape keeps search to the height." },
        ],
      },
    ],
  },
  sd: {
    sections: [
      {
        title: "Scaling out",
        concepts: [
          { key: "load-balancer", title: "Load balancer", depth: "Apply", idea: "A load balancer spreads requests over servers.", insight: "Choose the rule by what the servers share." },
          { key: "cache", title: "Cache", depth: "Apply", idea: "A cache keeps recent answers close to the user.", insight: "A cache is only as good as the share of requests it answers." },
          { key: "consistent-hashing", title: "Consistent hashing", depth: "Apply", idea: "Consistent hashing keeps most keys in place when servers change.", insight: "Place servers and keys on one ring." },
        ],
      },
    ],
  },
  ds: {
    sections: [{ title: "Tables", concepts: [{ key: "group-and-count", title: "Group and count", depth: "Apply", idea: "Group rows by a column and count each group.", insight: "Name the group first, then the number." }] }],
  },
};

/**
 * Notes another seed already wrote in this folder (scripts/seed-dev.ts, in the design dummy's "full" folder), by subject: id and title.
 * A plan concept with the same title takes that note instead of a new one, and the rest join the plan in the section EXTRA_SECTION names,
 * so each course is one plan that holds every note of the course: the graph then draws one region per course and no title twice.
 */
const EXISTING = new Map<string, { id: string; title: string }[]>();
{
  const dir = join(studyDirPath(), "notes");
  for (const file of existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).sort() : []) {
    const title = /^title: (.+)$/m.exec(readFileSync(join(dir, file), "utf8"))?.[1]?.trim();
    if (title === undefined) continue;
    const id = file.slice(0, -3);
    const subject = id.split("-")[0] as string;
    EXISTING.set(subject, [...(EXISTING.get(subject) ?? []), { id, title }]);
  }
}
/** The same idea under a plural or singular title ("Array" and "Arrays"). */
const sameTitle = (a: string, b: string): boolean => a.toLowerCase().replace(/s$/, "") === b.toLowerCase().replace(/s$/, "");
/** The section an existing note no plan concept matches joins, by its title; a title not listed joins the course's last section. */
const EXTRA_SECTION: Record<string, string> = {
  "Halving a range": "Searching",
  "Binary search takes logarithmic time": "Searching",
  Heap: "Trees",
  "Top K with a heap": "Trees",
  "Database sharding": "Data",
  Replication: "Data",
  "Cache-aside": "Data",
  "Read replicas scale reads": "Data",
};

/**
 * Writes each course's plan as approved, with its concepts done, in note ids such as cd-02. SEED_PRACTICE_NOTE_BASE (a number, 0 when
 * unset) makes the numbering of new notes start after it, so this seed can run in a folder that other seeds filled with notes cd-01 to
 * cd-09 (scripts/seed-design.ts); a concept those notes already hold takes its note (EXISTING above).
 */
const NOTE_OF = new Map<string, string>();
/** Note ids this seed took from another seed; their sample text below is not written over. */
const REUSED = new Set<string>();
const NOTE_BASE = Number(process.env["SEED_PRACTICE_NOTE_BASE"] ?? 0);
for (const [subject, course] of Object.entries(COURSES)) {
  let n = NOTE_BASE;
  const existing = EXISTING.get(subject) ?? [];
  const sections: { title: string; chapter?: string; concepts: { concept: Concept; noteId: string | null }[] }[] = course.sections.map((s) => ({
    title: s.title,
    ...(s.chapter === undefined ? {} : { chapter: s.chapter }),
    concepts: s.concepts.map((c) => ({ concept: c, noteId: null })),
  }));
  for (const s of sections) {
    for (const c of s.concepts) {
      const match = existing.find((e) => sameTitle(e.title, c.concept.title));
      if (match === undefined) continue;
      // The concept takes the note and its title, so the plan and the Library name it the same way.
      c.noteId = match.id;
      c.concept = { ...c.concept, title: match.title };
    }
  }
  // The other notes of the course join the plan as concepts of their own, under their own titles.
  const taken = new Set(sections.flatMap((s) => s.concepts.map((c) => c.noteId)));
  for (const e of existing.filter((x) => !taken.has(x.id))) {
    const title = EXTRA_SECTION[e.title];
    let section = sections.find((s) => s.title === title) ?? (title === undefined ? sections.at(-1) : undefined);
    if (section === undefined) sections.push((section = { title: title as string, concepts: [] }));
    const key = e.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    section.concepts.push({ concept: { key, title: e.title, depth: "Understand", idea: `A sample idea about ${e.title.toLowerCase()}.` }, noteId: e.id });
  }
  const plan: CoursePlan = {
    summary: "A sample course for screenshots.",
    references: [],
    sections: sections.map((s) => ({ title: s.title, ...(s.chapter === undefined ? {} : { chapter: s.chapter }), concepts: s.concepts.map((c) => conceptOf(c.concept, [])) })),
    forwardLinks: [],
  };
  db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits, planned_at, approved_at) VALUES (?, 'approved', ?, '{}', ?, ?)").run(subject, JSON.stringify(plan), at(40), at(40));
  let position = 0;
  for (const s of sections) {
    for (const c of s.concepts) {
      position += 1;
      let noteId = c.noteId;
      if (noteId === null) {
        n += 1;
        noteId = `${subject}-${String(n).padStart(2, "0")}`;
      } else REUSED.add(noteId);
      NOTE_OF.set(`${subject}/${c.concept.key}`, noteId);
      // A row another seed wrote for this note under its own key (scripts/seed-review.ts) gives way to the plan's.
      db.prepare("DELETE FROM plan_concepts WHERE note_id = ?").run(noteId);
      db.prepare(
        `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'A sample concept.', ?, 'done', ?)`,
      ).run(subject, c.concept.key, noteId, position, c.concept.title, c.concept.depth, JSON.stringify(conceptOf(c.concept, [])), at(40));
    }
  }
}
const start = (subject: string, key: string, daysAgo: number): void => {
  db.prepare("INSERT OR REPLACE INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, ?, ?, 'lesson')").run(NOTE_OF.get(`${subject}/${key}`) as string, at(daysAgo), ago(daysAgo));
};
for (const [key, d] of [["arrays", 40], ["binary-search", 38], ["two-pointers", 34], ["sliding-window", 25], ["hash-map", 22], ["frequency-counting", 14], ["tree-traversal", 5], ["binary-search-tree", 2]] as const) start("cd", key, d);
for (const [key, d] of [["load-balancer", 30], ["cache", 3], ["consistent-hashing", 36]] as const) start("sd", key, d);

// ---- Goals of each kind, one with a part scope (slice 7) -------------------------------------------------------------
// "Test 2" is an Exam that covers only part of Coding: the section Searching whole except Arrays, and Tree traversal on its own. "Test 1"
// (an Exam) and "Phone screens" (an Interview) have passed their dates, so Home shows each kind's after-the-date question. "Interviews at
// a big company" is an Interview with a date ahead, "Talk at the meetup" an Other goal, and "Understand caching" an Other goal with no date.
const test2 = (db.prepare("SELECT id FROM goals ORDER BY id LIMIT 1").get() as { id: number }).id;
updateGoal(db, test2, {
  kind: "exam",
  scopes: { cd: { kind: "part", sections: ["Searching"], ticked: ["tree-traversal"], unticked: ["arrays"] } },
});
const seedGoal = (name: string, dueDate: string | null, kind: GoalKind, subjects: string[], putFirst = false): number =>
  insertGoal(db, { name, description: "", dueDate, level: "strong", putFirst, kind }, subjects, at(30));
seedGoal("Test 1 on arrays", ago(1), "exam", ["cd"]);
seedGoal("Phone screens", ago(3), "interview", ["cd", "sd"]);
seedGoal("Interviews at a big company", addDays(today, 40), "interview", ["sd"], true);
seedGoal("Talk at the meetup", addDays(today, 20), "other", ["cd"]);
seedGoal("Understand caching", null, "other", ["sd"]);

// ---- Practice: sources, recipes, ladders ----------------------------------------------------------------

const LEETCODE = "https://leetcode.com/problems";
const recipeText: Recipe = { workspaces: ["text_box"], checks: ["judge"], codeLanguage: null, microphone: true, sources: [], reason: "A typed answer judged against key points fits this skill." };
const recipeSite: Recipe = { workspaces: ["outside_site", "text_box"], checks: ["outside_verdict", "judge"], codeLanguage: null, microphone: false, sources: [LEETCODE], reason: "LeetCode has many of these and checks them itself." };
const recipePaper: Recipe = { workspaces: ["paper", "text_box"], checks: ["judge", "ticks"], codeLanguage: null, microphone: true, sources: [], reason: "A design is drawn on paper, then checked against the key points." };

const written = (like: string, insight: string, over: Partial<ItemSpec> = {}): ItemSpec => ({ origin: "written", bank: null, name: null, url: null, like, insight, varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"], ...over });
const outside = (name: string, slug: string, insight: string): ItemSpec => ({ origin: "outside", bank: null, name, url: `${LEETCODE}/${slug}`, like: null, insight, varies: null, modelledOn: null, workspace: "outside_site", checks: ["outside_verdict"] });
const KINDS: RungKind[] = ["plain", "varied", "harder", "disguised", "mixed"];
const ladder = (count: number, make: (rung: number) => ItemSpec[]) => Array.from({ length: count }, (_, i) => ({ number: i + 1, kind: KINDS[Math.min(i, KINDS.length - 1)] as RungKind, items: make(i + 1) }));

const answerFor = (subject: string, recipe: (key: string) => Recipe): PracticePlanAnswer => ({
  paragraph: "You practise the searching skills on LeetCode and by typing your answers in the app. Designs are drawn on paper and checked against the key points.",
  sources: [
    { url: LEETCODE, title: "LeetCode", origin: "found", offers: "A large set of coding problems that it checks itself.", checksAnswers: true, account: "sign_in", canRead: "no" },
    { url: "https://docs.example/search", title: "Search docs list", origin: "found", offers: "A list of search problems with notes.", checksAnswers: false, account: "none", canRead: "yes" },
  ],
  bank: [{ key: "two-sum", source: LEETCODE, title: "Two Sum", url: `${LEETCODE}/two-sum`, summary: "Find two numbers that add up to a target.", needs: ["two-pointers"], practises: ["two-pointers"], otherWays: [], beyond: null, difficulty: 1, needsFigure: false }],
  recipes: COURSES[subject]!.sections.flatMap((s) => s.concepts.filter((c) => c.depth === "Apply").map((c) => ({ concept: c.key, recipe: recipe(c.key) }))),
  capstones: subject === "cd" ? [{ key: "whole-searches", title: "Whole searches", needs: ["binary-search", "two-pointers"], recipe: recipeText, why: "It asks you to choose between the two ideas on one larger problem." }] : [],
  noCapstones: subject === "cd" ? null : "These ideas are small tools; they do not combine into a whole piece of work.",
});

for (const subject of ["cd", "sd", "ds"]) {
  const recipeOf = (key: string): Recipe => (subject === "sd" ? (key === "cache" ? recipeText : recipePaper) : ["hash-map", "frequency-counting", "sliding-window"].includes(key) ? recipeSite : recipeText);
  startPlan(db, subject, {});
  const plan = answerFor(subject, recipeOf);
  if (subject === "ds") {
    // The practice plan waits for the user's yes.
    updatePlan(db, subject, { status: "ready", plan, plannedAt: new Date(`${ago(0)}T09:00:00Z`) });
    continue;
  }
  updatePlan(db, subject, { status: "approved", plan, plannedAt: new Date(at(30)), approvedAt: new Date(at(30)) });
  for (const s of plan.sources) saveSource(db, subject, s, true);
  for (const p of plan.bank) saveBankProblem(db, subject, p, null);
}

// ---- Practice files: the user's own problem material (slice 6) --------------------------------------------------

const EXAM_Q1 = "Question 1. A sorted list holds 1,000 numbers. At most how many comparisons does a halving search need to decide whether a number is in it? Give the number.";
const EXAM_Q2 = "Question 2. In a sorted array, two pointers start at both ends. The sum of the two items under them is 14 and the target is 10. Which pointer moves, and why?";
const EXAM_Q3 = "Question 3. Look at Figure 1 and say how many comparisons finding the node 7 takes.";
const EXAM_A1 = "1. 10 comparisons, because 2^10 = 1024 is at least 1,000.";
const EXAM_A2 = "2. The right pointer moves left, because the sum is too large.";
const HOMEWORK_Q1 = "Question 1. A page is read 500 times for each time it changes. The cache drops the page when it changes, and the first read after a change misses. At best, what share of reads can the cache answer? Give a number between 0 and 1 with three decimals.";
const HOMEWORK_Q2 = "Question 2. Look at the ring in Figure 2. Five servers sit on it, and one leaves. Say which keys move, and how many of the 1,000 keys that is, on average.";

const practiceStore = new SourceStore(studyDirPath(), () => new Date(at(25)));
/** Gives a subject a practice file that has been read: its saved text, its row, and its problems in the bank. */
function seedFile(subject: string, fileName: string, title: string, text: string, offers: string, problems: FileProblem[], failure?: string): number {
  const added = practiceStore.add({ kind: "yours", text, original: new TextEncoder().encode(text), originalExtension: "txt", url: "", fileName, title, short: title, subject, contentType: "text/plain" });
  const id = insertFileSource(db, subject, { fileId: added.record.id, fileName, title }, () => new Date(at(25)));
  // Its use is problems (and solutions when it holds any), so no planner or writer of notes reads it as course material.
  setMaterial(db, subject, added.record.id, { uses: problems.some((p) => p.solution !== null) ? ["problems", "solutions"] : ["problems"], sortedBy: "user", kind: offers }, () => new Date(at(25)));
  if (failure !== undefined) {
    setFileStatus(db, id, { status: "failed", note: failure }, () => new Date(at(25)));
    return id;
  }
  setFileStatus(db, id, { status: "read", offers }, () => new Date(at(25)));
  saveFileProblems(db, subject, fileSourcesOf(db, subject).find((f) => f.id === id)!, problems, () => new Date(at(25)));
  return id;
}
const fileProblem = (key: string, title: string, statement: string, summary: string, skills: string[], difficulty: number, over: Partial<FileProblem> = {}): FileProblem => ({ key, title, statement, solution: null, summary, needs: skills, practises: skills, otherWays: [], beyond: null, difficulty, needsFigure: false, ref: { page: null, label: statement.split(".")[0] ?? null }, ...over });

seedFile("cd", "Search exam 2024.txt", "Search exam 2024", `Search exam 2024\n\n${EXAM_Q1}\n\n${EXAM_Q2}\n\n${EXAM_Q3}\n\nAnswers\n${EXAM_A1}\n${EXAM_A2}\n`, "Your 2024 search exam, with its answers at the end.", [
  fileProblem("exam-q1", "How many comparisons", EXAM_Q1, "Count the comparisons a halving search needs for 1,000 sorted numbers.", ["binary-search"], 2, { solution: EXAM_A1 }),
  fileProblem("exam-q2", "Which pointer moves", EXAM_Q2, "Say which pointer moves when the sum is too large.", ["two-pointers"], 1, { solution: EXAM_A2 }),
  fileProblem("exam-q3", "Comparisons in a tree", EXAM_Q3, "Count the comparisons that finding a node takes, from a figure.", ["binary-search"], 3, { needsFigure: true }),
]);
const homeworkId = seedFile("sd", "Scaling homework 2024.pdf", "Scaling homework 2024", `Scaling homework 2024\n\n${HOMEWORK_Q1}\n\f\n${HOMEWORK_Q2}\n`, "Your scaling homework from 2024, with no solutions.", [
  fileProblem("scaling-q1", "How much a cache answers", HOMEWORK_Q1, "Work out the share of reads a cache answers when a page is read 500 times for each change.", ["cache"], 2, { ref: { page: 1, label: "Question 1" } }),
  fileProblem("scaling-q2", "Keys that move on a ring", HOMEWORK_Q2, "Say which keys move when a server leaves a ring, from a figure.", ["consistent-hashing"], 3, { needsFigure: true, ref: { page: 2, label: "Question 2" } }),
]);
// Data science: its practice plan waits for the yes, so the yes page shows a file with its tick box, and a read that failed with its button.
seedFile("ds", "Worksheet 3.txt", "Worksheet 3", "Worksheet 3\n\nQuestion 1. A table lists 12 orders, each with a customer and an amount. Group the orders by customer and say how many orders each customer has.\n", "Your worksheet on grouping and counting.", [
  fileProblem("worksheet-q1", "Orders for each customer", "Question 1. A table lists 12 orders, each with a customer and an amount. Group the orders by customer and say how many orders each customer has.", "Group orders by customer and count them.", ["group-and-count"], 1),
]);
seedFile("ds", "Past paper scan.pdf", "Past paper scan", "Past paper scan\n\nThe pages of this scan could not be read.\n", "", [], "Reading this file did not work out (the usage limit was reached). Press Read again.");
// The picture of the page that holds Figure 2 (a ring with five servers), as the reading of a PDF keeps it.
const figureFile = ((): string => {
  const canvas = createCanvas(900, 1100);
  const g = canvas.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 900, 1100);
  g.fillStyle = "#222222";
  g.font = "22px sans-serif";
  g.fillText("Scaling homework 2024", 60, 70);
  g.fillText(HOMEWORK_Q2.slice(0, 62), 60, 130);
  g.fillText(HOMEWORK_Q2.slice(62), 60, 162);
  g.strokeStyle = "#444444";
  g.lineWidth = 3;
  g.beginPath();
  g.arc(450, 560, 260, 0, Math.PI * 2);
  g.stroke();
  g.font = "bold 24px sans-serif";
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    const x = 450 + 260 * Math.cos(a);
    const y = 560 + 260 * Math.sin(a);
    g.fillStyle = "#c9d6e8";
    g.beginPath();
    g.arc(x, y, 34, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#222222";
    g.fillText(`S${i + 1}`, x - 16, y + 8);
  }
  g.font = "20px sans-serif";
  g.fillText("Figure 2. Five servers on the ring.", 270, 960);
  const row = bankOfFile(db, "sd", homeworkId).find((b) => b.key === "scaling-q2")!;
  const file = saveBankFigure(studyDirPath(), row.id, new Uint8Array(canvas.toBuffer("image/jpeg", 90)));
  setFigureFile(db, row.id, file);
  return file;
})();

// ---- The entries ------------------------------------------------------------------------------------------

interface Seeded {
  subject: string;
  key: string;
  section: string;
  phase: "new" | "climbing" | "mastered";
  rung: number;
  /** The ladder: the number of rungs, and each rung's items; null leaves it unplanned. */
  rungs: ReturnType<typeof ladder> | null;
  /** The start the ladder planner suggested, with its reason; omitted for one planned before starts were. */
  start?: { rung: number; reason: string };
  memoryMovedAgo?: number;
  masteredAgo?: number;
  joinedAgo?: number;
  recipe: Recipe;
  attempts?: { daysAgo: number; counted: "pass" | "assisted" | "study" | "miss"; rung: number }[];
  /** The waiting item, written for the entry's place on its ladder; omitted for none. */
  waiting?: {
    minutes: number;
    statement: string | null;
    name?: string;
    url?: string;
    /** What the item holds beyond its statement: a reference and key points a judge wrote, a first nudge. */
    extra?: Partial<ItemContent>;
    /** The rung's item as the planner specified it, when it is not a plain written problem or an outside one. */
    spec?: ItemSpec;
    basis?: Basis;
    referenceBy?: "source" | "app" | null;
  };
  tooEasyAgo?: number;
  kind?: "skill" | "capstone";
  needs?: string[];
  title?: string;
}

const ANAGRAM = "Given two strings s and t, return true if t is an anagram of s, and false otherwise.\n\nAn anagram is a word made by rearranging the letters of another word, using every letter exactly once.\n\n**Example.** s = `anagram`, t = `nagaram` returns true. s = `rat`, t = `car` returns false.";
const DUPLICATE = "Given an integer array `nums`, return true if any value appears at least twice in the array, and false if every element is distinct.\n\n**Example.** `[1, 2, 3, 1]` returns true. `[1, 2, 3, 4]` returns false.";
const INORDER = "Given the root of a binary tree, return the inorder traversal of its nodes' values.\n\n**Example.** The tree `[1, null, 2, 3]` returns `[1, 3, 2]`.";
const STATEMENT_BS = "A sorted list holds the numbers 3, 8, 15, 21, 34, 55, 89 and 144. Say how many comparisons a halving search needs at most to decide whether 55 is in it, and why that many.";
const TOP = (n: number) => ladder(n, (r) => [written(`A problem on rung ${r} about the idea.`, "Notice what the order tells you.")]);
const SITE = (n: number, slug: string) => ladder(n, (r) => (r % 2 === 1 ? [outside(`Problem ${r} on ${slug}`, `${slug}-${r}`, "Notice the shape of the data.")] : [written("The same idea on new numbers.", "The order, not the type, is what matters.")]));

/** Binary search's upkeep item: a real Python code box item. The test program prints the marked lines the code box reads (PD-26), and the data file is read by a hidden test. */
const BINARY_SEARCH_CODE: CodeParts = {
  language: "python",
  starter: "def search(nums, target):\n    # Return the index of target in the sorted list nums, or -1 when it is not there.\n    pass\n",
  solution: "def search(nums, target):\n    lo, hi = 0, len(nums) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if nums[mid] == target:\n            return mid\n        if nums[mid] < target:\n            lo = mid + 1\n        else:\n            hi = mid - 1\n    return -1\n",
  testProgram: [
    "import sys",
    "import solution",
    "",
    "",
    "def report(id, expected, got):",
    "    status = 'pass' if expected == got else 'fail'",
    "    print('@@OTTO-TEST@@\\t%s\\t%s\\t%r\\t%r' % (id, status, expected, got), flush=True)",
    "",
    "",
    "def run(id, nums, target, expected):",
    "    try:",
    "        got = solution.search(nums, target)",
    "    except Exception as e:",
    "        got = 'error: ' + repr(e)",
    "    report(id, expected, got)",
    "",
    "",
    "scope = sys.argv[1]",
    "run('e1', [1, 3, 5, 7], 5, 2)",
    "run('e2', [1, 3, 5, 7], 4, -1)",
    "run('e3', [], 1, -1)",
    "if scope == 'all':",
    "    run('h1', [1, 3, 5, 7], 1, 0)",
    "    run('h2', [1, 3, 5, 7], 7, 3)",
    "    run('h3', [9], 9, 0)",
    "    numbers = [int(line) for line in open('numbers.txt').read().split()]",
    "    report('h4', True, all(solution.search(numbers, n) == i for i, n in enumerate(numbers)))",
    "",
  ].join("\n"),
  exampleTests: ["search([1, 3, 5, 7], 5) returns 2.", "search([1, 3, 5, 7], 4) returns -1.", "search([], 1) returns -1."],
  hiddenTests: ["A target at the very start of the list.", "A target at the very end of the list.", "A list of one item.", "Every number of a longer list (in numbers.txt) is found at its own index."],
  dataFiles: [{ name: "numbers.txt", content: "2\n3\n5\n8\n13\n21\n34\n55\n89\n144\n233\n377\n" }],
};

/** The model recorded as the writer of each sample item whose reference the app wrote, so the byline (when switched on in Settings) reads "Written by Opus 5.5". */
const itemAuthor: AuthorTag = { model: "claude-opus-5-5", effort: "high", at: new Date().toISOString() };

const SEEDS: Seeded[] = [
  { subject: "cd", key: "binary-search", section: "Searching", phase: "mastered", rung: 5, rungs: TOP(5), memoryMovedAgo: 30, masteredAgo: 30, recipe: recipeText, attempts: [{ daysAgo: 38, counted: "pass", rung: 1 }, { daysAgo: 36, counted: "pass", rung: 2 }, { daysAgo: 35, counted: "miss", rung: 3 }, { daysAgo: 33, counted: "pass", rung: 3 }, { daysAgo: 32, counted: "pass", rung: 4 }, { daysAgo: 30, counted: "pass", rung: 5 }], waiting: { minutes: 12, statement: "Write `search(nums, target)` in Python. It takes a sorted list of integers and a target, and returns the index of the target, or -1 when it is not there. It must run in O(log n) time.", extra: { workspace: "code_box", checks: ["tests", "judge"], nudge: "What does the middle item tell you about the target?", reference: "Keep a low and a high end. Compare the middle item with the target and drop the half that cannot hold it.\n\n```python\ndef search(nums, target):\n    lo, hi = 0, len(nums) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if nums[mid] == target:\n            return mid\n        if nums[mid] < target:\n            lo = mid + 1\n        else:\n            hi = mid - 1\n    return -1\n```", keyPoints: ["Keeps a low and a high end of the range.", "Compares the middle item with the target.", "Drops the half that cannot hold the target by moving an end past the middle.", "Returns -1 when the range is empty.", "Runs in O(log n) time."], costs: { time: "O(log n)", space: "O(1)" }, code: BINARY_SEARCH_CODE } } },
  { subject: "cd", key: "two-pointers", section: "Searching", phase: "mastered", rung: 4, rungs: TOP(4), memoryMovedAgo: 3, masteredAgo: 3, recipe: recipeText, attempts: [{ daysAgo: 12, counted: "pass", rung: 1 }, { daysAgo: 9, counted: "pass", rung: 2 }, { daysAgo: 5, counted: "pass", rung: 3 }, { daysAgo: 3, counted: "pass", rung: 4 }], waiting: {
    minutes: 10,
    statement: EXAM_Q2,
    spec: { origin: "bank", bank: "exam-q2", name: null, url: null, like: null, insight: "In a sorted array the sum tells you which pointer to move.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] },
    basis: "source_solution",
    referenceBy: "source",
    extra: {
      nudge: "What does a sum that is larger than the target tell you about the item at the right end?",
      reference: EXAM_A2,
      keyPoints: ["Says the right pointer moves.", "Says it moves left, towards smaller items.", "Gives the reason: the sum is too large, and only a smaller right item can make it smaller."],
      source: { title: "Search exam 2024", where: "Question 2", as: "itself", plain: false },
    },
  } },
  { subject: "cd", key: "sliding-window", section: "Windows and hashing", phase: "climbing", rung: 3, rungs: SITE(5, "sliding-window"), recipe: recipeSite, attempts: [{ daysAgo: 12, counted: "pass", rung: 1 }, { daysAgo: 9, counted: "pass", rung: 2 }, { daysAgo: 6, counted: "miss", rung: 3 }, { daysAgo: 3, counted: "assisted", rung: 3 }], waiting: { minutes: 25, statement: null, name: "Longest Substring Without Repeating Characters", url: `${LEETCODE}/longest-substring-without-repeating-characters` } },
  { subject: "cd", key: "hash-map", section: "Windows and hashing", phase: "climbing", rung: 2, rungs: SITE(4, "hash-map"), recipe: recipeSite, attempts: [{ daysAgo: 20, counted: "pass", rung: 1 }], tooEasyAgo: 20, waiting: { minutes: 20, statement: DUPLICATE, name: "Contains Duplicate", url: `${LEETCODE}/contains-duplicate`, extra: { nudge: "What do you wish you could ask about the numbers you have already seen?", reference: "Keep the numbers you have seen in a set. Return true when the next number is already in it.", keyPoints: ["Keeps the numbers already seen in a set or map.", "Checks each number against it before adding it.", "Stops as soon as one repeats.", "Runs in one pass over the list.", "Does not sort or compare every pair.", "Handles an empty list."], costs: { time: "O(n)", space: "O(n)" } } } },
  { subject: "cd", key: "frequency-counting", section: "Windows and hashing", phase: "climbing", rung: 1, rungs: SITE(3, "frequency-counting"), recipe: recipeSite, attempts: [{ daysAgo: 3, counted: "miss", rung: 1 }, { daysAgo: 2, counted: "miss", rung: 1 }], waiting: { minutes: 25, statement: ANAGRAM, name: "Valid Anagram", url: `${LEETCODE}/valid-anagram`, extra: { nudge: "Two words are anagrams when they use the same letters the same number of times. What could you keep about each word that ignores the order?", reference: "Count the letters of each word in a table, then compare the two tables.\n\n```python\ndef is_anagram(s, t):\n    if len(s) != len(t):\n        return False\n    counts = {}\n    for a, b in zip(s, t):\n        counts[a] = counts.get(a, 0) + 1\n        counts[b] = counts.get(b, 0) - 1\n    return all(v == 0 for v in counts.values())\n```", keyPoints: ["Counts the letters of each word instead of comparing them one by one.", "Compares the two tables, or keeps one table that must end at zero.", "Rules out words of different lengths at once.", "Runs in one pass over the words."], costs: { time: "O(n)", space: "O(k) for k different letters" } } } },
  { subject: "cd", key: "tree-traversal", section: "Trees", phase: "new", rung: 2, rungs: TOP(4), start: { rung: 2, reason: "You met tree traversals in your data structures course, so the plain problem is skipped." }, joinedAgo: 5, recipe: recipeText, waiting: { minutes: 15, statement: INORDER, name: "Binary Tree Inorder Traversal", url: `${LEETCODE}/binary-tree-inorder-traversal`, extra: { nudge: "In which order must the three things at a node (left, itself, right) be visited?", reference: "Walk the left side, record the node, then walk the right side.", keyPoints: ["Visits the left subtree, then the node, then the right subtree.", "Uses recursion or a stack that follows the left edge.", "Returns the values in order."], costs: { time: "O(n)", space: "O(h)" } } } },
  { subject: "cd", key: "binary-search-tree", section: "Trees", phase: "new", rung: 1, rungs: null, joinedAgo: 2, recipe: recipeText },
  { subject: "cd", key: "whole-searches", section: "Searching", phase: "new", rung: 1, rungs: TOP(3), joinedAgo: 3, recipe: recipeText, kind: "capstone", needs: ["binary-search", "two-pointers"], title: "Whole searches", waiting: { minutes: 40, statement: "A phone book has 2 million sorted names. Design a way to answer both 'is this name there?' and 'which two names add up in length to 20?'. Say which idea you use for each, and why.", extra: { workspace: "paper", checks: ["judge", "ticks"], nudge: "Which of the two questions can use the sorted order directly, and which needs names grouped by length?", reference: "Keep the names in one sorted array. For 'is this name there?', use binary search: compare the middle name, drop the half that cannot hold it, and finish in about 21 steps for 2 million names.\n\nFor 'which two names add up in length to 20?', make a second list of the names' lengths in sorted order and use two pointers: start at the shortest and the longest, move the left one up when the sum is too small and the right one down when it is too large, and stop when they meet.", keyPoints: ["Keeps the names sorted so a halving search works.", "Uses binary search for 'is this name there?'.", "States that binary search takes about 21 steps for 2 million names.", "Uses two pointers on lengths for the second question.", "Moves the left pointer up when the sum is too small and the right one down when it is too large.", "Says why each idea fits its question."] } } },
  { subject: "sd", key: "load-balancer", section: "Scaling out", phase: "climbing", rung: 2, rungs: TOP(3), recipe: recipePaper, attempts: [{ daysAgo: 8, counted: "pass", rung: 1 }, { daysAgo: 6, counted: "assisted", rung: 2 }], waiting: { minutes: 30, statement: "Three servers have different speeds. Sketch how a load balancer shares 1,000 requests a second over them, and say what could go wrong.", extra: { workspace: "paper", checks: ["judge", "ticks"], nudge: "What does the balancer need to know about each server to be fair to the slow one?", reference: "Put the balancer in front of the three servers. Give each server a weight in proportion to its speed, and send each request to the server with the most spare weight (weighted round robin, or least connections). The balancer checks each server's health every few seconds and stops sending to one that fails.\n\nWhat could go wrong: the balancer is itself a single point of failure, so run two of them with a shared address; a slow server can still pile up requests, so cap each server's queue.", keyPoints: ["Puts the load balancer in front of the three servers.", "Shares requests by each server's speed, not equally.", "Uses weights, least connections or a similar rule.", "Checks each server's health and stops sending to a failed one.", "Names the balancer itself as a single point of failure and says how to remove it.", "Keeps a slow server from piling up requests (a cap or queue limit)."] } } },
  { subject: "sd", key: "cache", section: "Scaling out", phase: "new", rung: 1, rungs: TOP(4), joinedAgo: 3, recipe: recipeText, waiting: {
    minutes: 10,
    statement: "Between changes, page A is read 800 times and page B is read 250 times. The cache drops a page when it changes, so the first read after a change misses. At best, what share of reads can the cache answer for each page?",
    spec: written("A variant of the homework's cache problem with new numbers.", "A cache is only as good as the share of requests it answers.", { modelledOn: "scaling-q1", checks: ["answer_key"] }),
    basis: "code_run",
    referenceBy: "app",
    extra: {
      checks: ["answer_key"],
      nudge: "Which reads must miss even if the cache has room for both pages?",
      reference: "At best only the first read of each page misses. For A the share is 799 / 800 = 0.99875, which rounds to 0.999. For B it is 249 / 250 = 0.996.",
      keyPoints: ["Counts one miss per page between changes.", "Divides each page's hits by its reads.", "Gives 0.999 for A and 0.996 for B."],
      answerKey: ["A = 0.999\nB = 0.996"],
      answerKind: { kind: "values_in_order", several: false, form: "each share rounded to three decimal places" },
      answerExample: "A = 0.875\nB = 0.950",
      handIn: "Give each page's share as a decimal rounded to three decimal places, page A's on the first line and page B's on the second.",
      source: { title: "Scaling homework 2024", where: "Question 1", as: "model", plain: false },
    },
  } },
  { subject: "sd", key: "consistent-hashing", section: "Scaling out", phase: "mastered", rung: 3, rungs: TOP(3), memoryMovedAgo: 6, masteredAgo: 6, recipe: recipePaper, attempts: [{ daysAgo: 20, counted: "pass", rung: 1 }, { daysAgo: 12, counted: "pass", rung: 2 }, { daysAgo: 6, counted: "pass", rung: 3 }], waiting: {
    minutes: 15,
    statement: HOMEWORK_Q2,
    spec: { origin: "bank", bank: "scaling-q2", name: null, url: null, like: null, insight: "Place servers and keys on one ring.", varies: null, modelledOn: null, workspace: "paper", checks: ["judge", "ticks"] },
    extra: {
      workspace: "paper",
      checks: ["judge", "ticks"],
      nudge: "Which keys did the leaving server own, and who owns them once it is gone?",
      reference: "Each key belongs to the first server clockwise from it. Only the keys of the server that leaves move: they go to the next server clockwise. With five servers and 1,000 keys, each server holds 200 keys on average, so about 200 keys move and the other 800 stay.",
      keyPoints: ["Says each key belongs to the first server clockwise from it.", "Says only the leaving server's keys move.", "Says they go to the next server clockwise.", "Gives about 200 of the 1,000 keys."],
      source: { title: "Scaling homework 2024", where: "page 2, Question 2", as: "itself", plain: true },
      figure: figureFile,
    },
  } },
];

const concepts = new Map(Object.entries(COURSES).flatMap(([s, c]) => c.sections.flatMap((sec, si) => sec.concepts.map((k, ki) => [`${s}/${k.key}`, { title: k.title, position: si * 10 + ki + 1 }] as const))));

for (const s of SEEDS) {
  const meta = concepts.get(`${s.subject}/${s.key}`);
  const entry: NewEntry = {
    kind: s.kind ?? "skill",
    subject: s.subject,
    section: s.section,
    key: s.key,
    conceptKey: s.kind === "capstone" ? null : s.key,
    noteId: s.kind === "capstone" ? null : (NOTE_OF.get(`${s.subject}/${s.key}`) ?? null),
    title: s.title ?? meta?.title ?? s.key,
    position: s.kind === "capstone" ? 3.5 : (meta?.position ?? 1),
    recipe: s.recipe,
    ...(s.needs === undefined ? {} : { needs: s.needs }),
  };
  const id = insertEntry(db, entry);
  patchEntry(db, id, {
    phase: s.phase,
    rung: s.rung,
    ...(s.joinedAgo === undefined ? {} : { joinedNewDay: ago(s.joinedAgo) }),
    ...(s.memoryMovedAgo === undefined ? {} : { memory: startMemory(dayNumber(today) - s.memoryMovedAgo) }),
    ...(s.masteredAgo === undefined ? {} : { masteredDay: ago(s.masteredAgo) }),
  });
  if (s.phase !== "new") db.prepare("UPDATE practice_entries SET joined_new_day = ? WHERE id = ?").run(ago(Math.max(...(s.attempts ?? [{ daysAgo: 1 }]).map((a) => a.daysAgo), 1)), id);
  if (s.rungs !== null) replaceRungs(db, id, s.rungs, null);
  if (s.start !== undefined) setPlannedStart(db, id, s.start.rung, s.start.reason);
  const content = (c: Partial<ItemContent>): ItemContent => ({ workspace: "text_box", checks: ["judge"], name: null, url: null, statement: null, minutes: 15, nudge: "Notice what stays the same each step.", reference: "A worked reference solution.", keyPoints: ["The first point.", "The second point."], costs: null, answerKey: null, code: null, ...c });
  /** A problem on an outside site that the app cannot read has nothing but its name and link until the user pastes the statement. */
  const bare: Partial<ItemContent> = { nudge: null, reference: null, keyPoints: [] };
  for (const a of s.attempts ?? []) {
    const itemId = insertItem(db, { entryId: id, rung: a.rung, slot: 1, kind: "ladder", layer: s.kind === "capstone" ? "capstone" : "skill", spec: written("An earlier problem.", "Notice the order."), content: content({ statement: "An earlier problem." }), basis: "key_points", referenceBy: "app", author: itemAuthor });
    db.prepare("UPDATE practice_items SET state = 'finished' WHERE id = ?").run(itemId);
    insertAttempt(db, { itemId, entryId: id, studyDay: ago(a.daysAgo), phase: "climbing", rung: a.rung, recallBefore: null, score: null, verdict: null, countedAs: a.counted, movedFsrs: false, rating: null, memoryBefore: null, rungAfter: a.rung, phaseAfter: "climbing" });
  }
  if (s.tooEasyAgo !== undefined) insertWord(db, { entryId: id, kind: "too_easy", rung: 1 });
  if (s.waiting !== undefined && s.rungs !== null) {
    const w = s.waiting;
    const site = w.url !== undefined;
    const referenceBy = w.referenceBy !== undefined ? w.referenceBy : site ? (w.extra === undefined ? null : "app") : "app";
    insertItem(db, {
      entryId: id,
      rung: s.phase === "mastered" ? s.rungs.length : s.rung,
      slot: 2,
      kind: "ladder",
      layer: s.kind === "capstone" ? "capstone" : "skill",
      spec: w.spec ?? (site ? outside(w.name ?? "", "x", "Notice the shape of the data.") : written("A problem.", "Notice the order.")),
      content: content({ workspace: site ? "outside_site" : "text_box", checks: site ? ["outside_verdict"] : ["judge"], name: w.name ?? null, url: w.url ?? null, statement: w.statement, minutes: w.statement === null ? null : w.minutes, ...(site && w.extra === undefined ? bare : {}), ...(w.extra ?? {}) }),
      basis: w.basis ?? (site ? (w.extra === undefined ? "none" : "outside_site") : "key_points"),
      referenceBy,
      author: referenceBy === "app" ? itemAuthor : null,
    });
  }
}
// ---- Doing an item: what the user left on three outside items, and the notes Study opens -------------------------------------

const author = { model: "claude-opus-5-5", effort: "high", at: new Date().toISOString() };
const waitingOf = (subject: string, key: string): number =>
  (db.prepare("SELECT i.id FROM practice_items i JOIN practice_entries e ON e.id = i.entry_id LEFT JOIN practice_placements h ON h.entry_id = e.id WHERE COALESCE(h.subject_code, e.subject_code) = ? AND COALESCE(h.key, e.key) = ? AND i.state = 'written' AND i.spare = 0 ORDER BY i.id DESC LIMIT 1").get(subject, key) as { id: number }).id;
const hint = (n: number, stuck: string, text: string): HintRecord => ({ kind: "stuck", stuck, text, at: new Date(Date.now() - (3 - n) * 120_000).toISOString(), author });

// Frequency counting: the statement is pasted and the user has asked for two hints.
{
  const id = waitingOf("cd", "frequency-counting");
  patchWork(db, id, {
    seconds: 754,
    hints: [
      hint(1, "I compare the two words letter by letter, but 'listen' and 'silent' fail.", "Comparing in order fails because an anagram may put the same letters in a different order. What could you keep about each word that does not depend on the order?"),
      hint(2, "I could count how often each letter appears?", "Yes: that is the thing to notice. Now ask how you would compare the two counts, and what a count table for a word of different length would tell you at once."),
    ],
  });
}
// Hash map: a saved report with the code, the site's words and a screenshot, and the judge's answer (so its result needs no call).
{
  const id = waitingOf("cd", "hash-map");
  const dir = join(studyDirPath(), "sources", "practice", `item-${id}`);
  mkdirSync(dir, { recursive: true });
  const canvas = createCanvas(900, 420);
  const g = canvas.getContext("2d");
  g.fillStyle = "#1e2430";
  g.fillRect(0, 0, 900, 420);
  g.fillStyle = "#7bd88f";
  g.font = "bold 28px sans-serif";
  g.fillText("Accepted", 30, 56);
  g.fillStyle = "#c9d1d9";
  g.font = "20px monospace";
  g.fillText("74 / 74 test cases passed", 30, 100);
  g.fillText("Runtime 58 ms   Beats 91.4%", 30, 136);
  g.fillText("Memory 24.1 MB   Beats 63.2%", 30, 172);
  writeFileSync(join(dir, "1.png"), canvas.toBuffer("image/png"));
  const points: JudgeRecord["points"] = [
    { text: "Keeps the numbers already seen in a set or map.", covered: true, why: "You keep a set called seen." },
    { text: "Checks each number against it before adding it.", covered: true, why: "The check comes before the add." },
    { text: "Stops as soon as one repeats.", covered: false, why: "You return True inside the loop, but your reasoning does not say why that is enough." },
    { text: "Runs in one pass over the list.", covered: false, why: "The cost is not stated." },
    { text: "Does not sort or compare every pair.", covered: false, why: "Not said." },
    { text: "Handles an empty list.", covered: false, why: "The code never says what an empty list returns, though it happens to return False." },
  ];
  const record: JudgeRecord = { points, reasons: "Your set-based pass is the intended approach, but your work only shows two of the six key points: it does not say why returning early is enough, what it costs, or what an empty list gives.", yours: { time: "O(n)", space: "O(n)" }, slower: false, author, callId: null };
  patchWork(db, id, {
    seconds: 1320,
    code: "def contains_duplicate(nums):\n    seen = set()\n    for n in nums:\n        if n in seen:\n            return True\n        seen.add(n)\n    return False",
    words: "Accepted, 58 ms, beats 91.4%.",
    images: [{ id: 1, name: "LeetCode result.png", file: `sources/practice/item-${id}/1.png`, mediaType: "image/png", at: new Date().toISOString() }],
    outcome: "site_pass",
    minutes: 22,
    reportedAt: new Date().toISOString(),
    judge: { record, score: 2 / 6 },
  });
}
// Tree traversal: one hint asked, and a report that skips the approach check: a pass after a hint, which asks for the choice.
{
  const id = waitingOf("cd", "tree-traversal");
  patchWork(db, id, {
    seconds: 540,
    hints: [hint(2, "I do not know which of the three orders puts the node in the middle.", "Say the three steps out loud for one node: left, itself, right. Inorder is the order in which 'itself' sits between the other two.")],
    outcome: "site_pass",
    minutes: 9,
    skipCheck: true,
    reportedAt: new Date().toISOString(),
  });
}
// Cache has typed work and an empty final answer box. Binary search has code typed and the judge's answer kept.
{
  patchWork(db, waitingOf("sd", "cache"), {
    seconds: 410,
    code: "For each page the first read after a change is a miss.",
  });
  const code = "def search(nums, target):\n    lo, hi = 0, len(nums) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if nums[mid] == target:\n            return mid\n        if nums[mid] < target:\n            lo = mid + 1\n        else:\n            hi = mid - 1\n    return -1";
  const points: JudgeRecord["points"] = [
    { text: "Keeps a low and a high end of the range.", covered: true, why: "lo and hi." },
    { text: "Compares the middle item with the target.", covered: true, why: "The mid comparison is right." },
    { text: "Drops the half that cannot hold the target by moving an end past the middle.", covered: true, why: "mid + 1 and mid - 1, so it cannot loop for ever." },
    { text: "Returns -1 when the range is empty.", covered: true, why: "The loop ends and returns -1." },
    { text: "Runs in O(log n) time.", covered: true, why: "The range halves each pass." },
  ];
  const record: JudgeRecord = { points, reasons: "Your search is correct and halves the range each pass. I read it by hand because it was not run: I traced an empty list, a list of one item and a target at either end, and each gives the right answer.", yours: { time: "O(log n)", space: "O(1)" }, slower: false, author, callId: null };
  patchWork(db, waitingOf("cd", "binary-search"), { seconds: 780, code, minutes: 13, judge: { record, score: 1 } });
}
/**
 * Handwriting-like ink for the design dummy: a box with an arrow, then words of joined loops along lines, each number a word's width in
 * page units. It stands for a page written with a pen, so the pad and the judge's pictures look written on.
 */
function scribbleInk(lines: number[][]): InkDoc {
  const round = (v: number): number => Math.round(v * 10) / 10;
  const strokes: InkStroke[] = [];
  // The box is drawn as its four sides in short steps, as a pen would, so the smoothing keeps its corners.
  const corners = [[80, 70], [330, 70], [330, 150], [80, 150], [80, 72]] as const;
  const box: number[] = [];
  for (let c = 1; c < corners.length; c++) {
    const [ax, ay] = corners[c - 1] as readonly [number, number];
    const [bx, by] = corners[c] as readonly [number, number];
    for (let k = c === 1 ? 0 : 1; k <= 10; k++) box.push(round(ax + ((bx - ax) * k) / 10), round(ay + ((by - ay) * k) / 10), 0.6);
  }
  strokes.push({ points: box });
  strokes.push({ points: [340, 110, 0.6, 470, 110, 0.6, 452, 98, 0.6, 470, 110, 0.6, 452, 122, 0.6] });
  lines.forEach((widths, row) => {
    let x = 80;
    const base = 230 + row * 52;
    for (const w of widths) {
      const points: number[] = [];
      const n = Math.round(w / 4);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        points.push(round(x + w * t + 6 * Math.sin((t * Math.PI * w) / 14)), round(base - 16 * (0.5 + 0.5 * Math.sin((t * Math.PI * w) / 7 + 1.3)) * (0.75 + 0.25 * Math.sin(i * 1.7))), 0.6);
      }
      strokes.push({ points });
      x += w + 18;
    }
  });
  return { version: 2, pages: [strokes] };
}

// Whole searches: a design in words and on the handwriting pad, with the judge's answer kept (it says what it read from the page), naming
// two skills weak; and Load balancer's design, nothing added yet. Submit draws the pad's page into a picture; the ink is unchanged, so the
// kept answer stays and the result shows the page beside the reference with no model call.
{
  const id = waitingOf("cd", "whole-searches");
  const covered = [true, true, false, true, true, true];
  const keyPoints = ["Keeps the names sorted so a halving search works.", "Uses binary search for 'is this name there?'.", "States that binary search takes about 21 steps for 2 million names.", "Uses two pointers on lengths for the second question.", "Moves the left pointer up when the sum is too small and the right one down when it is too large.", "Says why each idea fits its question."];
  const record: JudgeRecord = {
    points: keyPoints.map((text, i) => ({ text, covered: covered[i] ?? false, why: covered[i] ? "It is in your design." : "Your design does not say how many steps the search takes." })),
    reasons: "Your design picks the right idea for each question and says why. It misses one key point: you never say how many steps the search takes. You also searched a list of lengths by walking it, which is the part of binary search you did not use.",
    yours: null,
    slower: false,
    weak: [
      { key: "binary-search", rung: 3, why: "You walked the list of lengths instead of halving it." },
      { key: "two-pointers", rung: 2, why: "You did not say which pointer moves when the sum is too large." },
    ],
    read: "Page 1:\n[a box: names (sorted)] → [binary search]\nKeep the names sorted. Is a name there? Look at the middle name, drop the half that cannot hold it.\nLengths: list them in order, one pointer at each end.\nSum under 20: move the left one up. Over 20: [unclear].\nWalk the lengths to find each pair.",
    author,
    callId: null,
  };
  patchWork(db, id, {
    seconds: 1630,
    code: "Keep the names sorted. To see if a name is there, look at the middle name and drop the half that cannot hold it (binary search). For the second question, list the lengths in order and put one pointer at each end; if the sum is under 20 move the left pointer up, if it is over 20 move the right one down. Binary search suits the first question because the list is sorted, and two pointers suit the second because a sorted list of lengths tells me which end to move.",
    minutes: 27,
    reportedAt: new Date().toISOString(),
    ink: scribbleInk([[60, 90, 40, 110, 70], [80, 50, 120, 60], [40, 100, 70, 90, 30], [110, 60, 80]]),
    judge: { record, score: 5 / 6 },
  });
}
// Sliding window: a finished miss, and a Practice conversation waiting on a choice question (with its "Other…" row). Its next item waits for the conversation (PD-19).
{
  const entryId = (db.prepare("SELECT entry_id AS id FROM practice_placements WHERE subject_code = 'cd' AND key = 'sliding-window'").get() as { id: number }).id;
  const itemId = insertItem(db, { entryId, rung: 2, slot: 1, kind: "ladder", layer: "skill", spec: written("A problem on the longest stretch with no repeats.", "Shrink the window when it stops being valid."), content: { workspace: "text_box", checks: ["judge"], name: null, url: null, statement: "Given a string, find the length of the longest stretch with no repeated letter. Say how you would do it and why it is fast.", minutes: 15, nudge: null, reference: "Keep a window with a set of the letters inside it. Move the right end one step at a time; while the new letter is already in the window, drop letters from the left. Track the longest window seen.", keyPoints: ["Keeps a window with the letters inside it.", "Moves the right end forward one step at a time.", "Shrinks the window from the left when a letter repeats.", "Tracks the longest window seen."], costs: null, answerKey: null, code: null }, basis: "key_points", referenceBy: "app", author: itemAuthor });
  db.prepare("UPDATE practice_items SET state = 'finished', finished_at = ? WHERE id = ?").run(at(0), itemId);
  const record: JudgeRecord = {
    points: [
      { text: "Keeps a window with the letters inside it.", covered: true, why: "You keep a set." },
      { text: "Moves the right end forward one step at a time.", covered: true, why: "A for loop over the string." },
      { text: "Shrinks the window from the left when a letter repeats.", covered: false, why: "You start again from the letter after the repeat instead of shrinking." },
      { text: "Tracks the longest window seen.", covered: false, why: "You only return the last window's length." },
    ],
    reasons: "You see that a set of the letters in the window is the thing to keep, but when a letter repeats you restart the window instead of shrinking it from the left, so the longest stretch is lost.",
    yours: null,
    slower: false,
    author,
    callId: null,
  };
  const attemptId = insertAttempt(db, { itemId, entryId, studyDay: today, phase: "climbing", rung: 2, recallBefore: null, score: 0.5, verdict: "Not yet: 2 of 4 key points", countedAs: "miss", movedFsrs: false, rating: null, memoryBefore: null, rungAfter: 2, phaseAfter: "climbing", work: { code: "Keep a set. Walk along the string. When a letter is already in the set, clear the set and start from the next letter.", words: "", images: [] }, hints: [], judge: record });
  db.prepare("UPDATE practice_entries SET two_pass = ? WHERE id = ?").run(JSON.stringify({ upTo: 2, passes: {} }), entryId);
  withdrawWaiting(db, entryId, "the conversation is open", false);
  const conv = insertConversation(db, { attemptId, entryId, findingId: null, label: "find" });
  // A choice, as the Teacher usually asks: the window shows it with an "Other…" row and "I don't know" after the options.
  const question = {
    type: "choice",
    question: "When the window finds a repeated letter, what should happen to the letters that are already in it?",
    options: [
      { id: "o1", text: "Drop letters from the left, one at a time, until the repeated letter is gone", right: true, idea: "Sees that the window shrinks only as far as it must, keeping the letters that are still valid." },
      { id: "o2", text: "Clear the whole window and start again from the letter after the repeat", right: false, idea: "Thinks a repeat spoils the whole window, as the work did: the longest stretch is lost." },
      { id: "o3", text: "Keep them all and leave the new letter out", right: false, idea: "Thinks the window only needs to avoid adding a repeat, so it never has to shrink." },
      { id: "o4", text: "Drop only the older copy of the repeated letter and keep the rest where they are", right: false, idea: "Thinks the window may have a gap in it." },
    ],
  };
  db.prepare(
    "INSERT INTO probe_turns (session_id, number, written_at, author, explanation, marks, citations, note_titles, question, mode) VALUES (?, 1, ?, ?, ?, '[]', '{}', '{}', ?, 'practice')",
  ).run(conv.sessionId, new Date().toISOString(), JSON.stringify(author), "Your window is the right thing to keep. Let us look at the moment a letter repeats: that is where your work and the reference part ways.", JSON.stringify(question));
}
// The code box needs a checking container for the course. The Python image is recorded as the course's container (it is there when Docker
// has it), so the code box can run the item's tests; nothing is downloaded or built here.
recordContainer(db, { reference: "python:3.13-slim", kind: "checking", recipe: { language: "python", base: "python:3.13-slim", libraries: [] }, sizeBytes: null, alreadyThere: true }, "cd");
// The notes Study opens beside an item.
{
  const store = await NoteStore.open(studyDirPath());
  const by = modelWriter({ model: "claude-opus-5-5", effort: "high" });
  const notes: { id: string; title: string; subject?: string; body: string }[] = [
    { id: NOTE_OF.get("cd/binary-search") as string, title: "Binary search", body: "Binary search finds an item in a **sorted** list by halving the range. Compare the target with the middle item; the comparison says which half cannot hold it, so that half is thrown away.\n\n**Trap.** Updating the low and high ends by `mid` instead of `mid + 1` or `mid - 1` can loop forever." },
    { id: NOTE_OF.get("cd/sliding-window") as string, title: "Sliding window", body: "A sliding window keeps a running answer over a stretch of a sequence. Add the new item at the right end and drop the old one at the left, so the answer is never started again from nothing.\n\n**Trap.** Forgetting to shrink the window when it stops being valid." },
    { id: NOTE_OF.get("cd/frequency-counting") as string, title: "Frequency counting", body: "Counting how often each item appears turns many questions into questions about a small table. Two words are anagrams when their letter counts are equal; a list has a majority item when one count is more than half.\n\nA dictionary from item to count is the usual table, and a single pass fills it.\n\n**Trap.** Counting twice for an item that is both added and removed. Keep one table and move its numbers up and down." },
  ];
  // Every other concept the plan marks as written gets a short sample note too, so no written concept is missing from the Library.
  const subjectName: Record<string, string> = { cd: "Coding", sd: "System design", ds: "Data science" };
  for (const [subject, course] of Object.entries(COURSES)) {
    for (const c of course.sections.flatMap((x) => x.concepts)) {
      const id = NOTE_OF.get(`${subject}/${c.key}`) as string;
      if (REUSED.has(id) || notes.some((x) => x.id === id)) continue;
      notes.push({ id, title: c.title, subject: subjectName[subject] ?? "Coding", body: `${c.idea}

${c.insight ?? "A sample note for screenshots."}` });
    }
  }
  for (const n of notes.filter((x) => !REUSED.has(x.id))) {
    await store.write({ draft: { id: n.id, title: n.title, subject: n.subject ?? "Coding", terms: [n.title.toLowerCase()], prerequisites: [], followsFrom: [], kindOf: null, sources: [], body: n.body }, by, what: `Add sample note ${n.id}`, why: "Sample note for screenshots." });
  }
}

// The sections whose ladders are planned, and one whose planning did not work out.
for (const [subject, section] of [["cd", "Searching"], ["cd", "Windows and hashing"], ["sd", "Scaling out"]] as const) saveSectionRun(db, subject, section, { status: "planned" });
saveSectionRun(db, "cd", "Trees", { status: "failed", note: "The ladder planner did not work out (calls are switched off here). Press Plan it now." });
db.prepare("UPDATE practice_settings SET updated_at = updated_at").run();
console.log(`Seeded Practice in ${studyDirPath()} for study day ${today}.`);
db.close();
