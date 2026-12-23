// Practice, milestone 3 slice 1 step 1b (PD-17, PD-22, PD-36): the Practice page's lists (what joins New, the two tiers, the four sorts,
// the subject filter, All mastered skills), Home's Practice card, and its screens. The entries here are made by hand, so each row's numbers
// can be worked out on paper. Every model call is a fake.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { dayNumber, addDays } from "../src/core/review/days.ts";
import { recallOn, startMemory, type ConceptMemory } from "../src/core/review/memory.ts";
import { insertAttempt, insertItem, recordWriteFailure } from "../src/core/practice/items.ts";
import { BEST_WEIGHTS, GOAL_FADE_DAYS, CLIMB_FULL_DAYS, UPKEEP_FULL_FALL, homePractice, practicePage } from "../src/core/practice/lists.ts";
import { syncNew } from "../src/core/practice/rules.ts";
import { keepClassPace, setInClass, startClassNotes } from "../src/core/librarian/in-class.ts";
import { forgetTimetable, insertEntry as insertTopic, setTimetable, updateEntry as updateTopic } from "../src/core/timetable/store.ts";
import { entryByKey, insertEntry, patchEntry, replaceRungs, saveSectionRun, saveSource } from "../src/core/practice/store.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { filterSectionKey, filterShowsSection, filterState, rowOpens, tickFilter, type HomePractice, type PracticeFilter, type PracticePageView, type PracticeRow, type PracticeSort } from "../src/shared/practice-lists.ts";
import type { ItemSpec, Recipe } from "../src/shared/practice.ts";
import { LEETCODE, capstone, goodStep1, practiceRig, startConcept, type PracticeRig } from "./helpers/practice-fixture.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let PracticeCardView: ComponentType<{ practice: HomePractice; onOpenPractice: (id?: number) => void }>;
before(async () => {
  r = await startRenderer();
  PracticeCardView = (await r.load<{ PracticeCardView: typeof PracticeCardView }>("src/renderer/home/PracticeHomeCard.tsx")).PracticeCardView;
});
after(async () => {
  await r.close();
});

const todayOf = (rig: PracticeRig): string => studyDayOf(rig.f.now.value);
const deps = (rig: PracticeRig) => ({ db: rig.f.study.db, clock: () => rig.f.now.value });
const page = (rig: PracticeRig, sort: PracticeSort = "best", subjects: string[] | null = null): PracticePageView => practicePage(deps(rig), { sort, subjects });
const titles = (rows: readonly PracticeRow[]): string[] => rows.map((x) => x.title);

const RECIPE: Recipe = { workspaces: ["text_box"], checks: ["judge"], codeLanguage: null, microphone: false, sources: [], reason: "A typed answer fits." };
const spec = (over: Partial<ItemSpec> = {}): ItemSpec => ({ origin: "written", bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"], ...over });

interface Made {
  key: string;
  title?: string;
  subject?: string;
  phase?: "new" | "climbing" | "mastered";
  rung?: number;
  position?: number;
  /** How many rungs the ladder has; 0 leaves it unplanned. */
  rungs?: number;
  memory?: ConceptMemory;
  /** The day the entry joined New (not given: a new entry has not joined). */
  joined?: string;
  kind?: "skill" | "capstone";
  needs?: string[];
  /** The attempts it has, as days ago and how each counted, oldest first. */
  attempts?: { daysAgo: number; counted: "pass" | "assisted" | "study" | "miss" | "nothing" }[];
  /** A written, waiting item. */
  item?: { workspace?: ItemSpec["workspace"]; url?: string | null; minutes?: number };
}

/** Adds an entry the way the rules would have left it. Returns its id. */
function add(rig: PracticeRig, m: Made): number {
  const db = rig.f.study.db;
  const subject = m.subject ?? "cd";
  const id = insertEntry(db, { kind: m.kind ?? "skill", subject, section: "Basics", key: m.key, conceptKey: m.kind === "capstone" ? null : m.key, noteId: null, title: m.title ?? m.key, position: m.position ?? 1, recipe: RECIPE, needs: m.needs ?? [] }, () => rig.f.now.value);
  patchEntry(db, id, { ...(m.phase === undefined ? {} : { phase: m.phase }), ...(m.rung === undefined ? {} : { rung: m.rung }), ...(m.memory === undefined ? {} : { memory: m.memory }), ...(m.joined === undefined ? {} : { joinedNewDay: m.joined }) });
  const count = m.rungs ?? 5;
  if (count > 0) replaceRungs(db, id, Array.from({ length: count }, (_, i) => ({ number: i + 1, kind: "plain" as const, items: [spec()] })), null);
  const itemOf = (rung: number): number => insertItem(db, { entryId: id, rung, slot: 1, kind: "ladder", layer: "skill", spec: spec(), content: { workspace: "text_box", checks: ["judge"], name: null, url: null, statement: "A problem.", minutes: 5, nudge: null, reference: null, keyPoints: [], costs: null, answerKey: null, code: null }, basis: "key_points", referenceBy: "app" });
  for (const a of m.attempts ?? []) {
    const itemId = itemOf(m.rung ?? 1);
    db.prepare("UPDATE practice_items SET state = 'finished' WHERE id = ?").run(itemId);
    insertAttempt(db, { itemId, entryId: id, studyDay: addDays(todayOf(rig), -a.daysAgo), phase: "climbing", rung: m.rung ?? 1, recallBefore: null, score: null, verdict: null, countedAs: a.counted, movedFsrs: false, rating: null, memoryBefore: null, rungAfter: m.rung ?? 1, phaseAfter: "climbing" });
  }
  if (m.item !== undefined) {
    const itemId = insertItem(db, {
      entryId: id,
      rung: m.rung ?? 1,
      slot: 2,
      kind: "ladder",
      layer: "skill",
      spec: spec(),
      content: { workspace: m.item.workspace ?? "text_box", checks: ["judge"], name: null, url: m.item.url ?? null, statement: "A waiting problem.", minutes: m.item.minutes ?? 15, nudge: null, reference: null, keyPoints: [], costs: null, answerKey: null, code: null },
      basis: "key_points",
      referenceBy: "app",
    });
    void itemId;
  }
  return id;
}

/** Three subjects and two dated goals: Test 2 (in 7 days) covers Coding, and the Final (in 30 days) covers Coding and System design. Physics has no goal. */
function subjectsAndGoals(rig: PracticeRig): void {
  const db = rig.f.study.db;
  const today = todayOf(rig);
  for (const [code, name, position] of [["sd", "System design", 2], ["ph", "Physics", 3]] as const) {
    db.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES (?, ?, 'taught', ?, '2026-11-24T00:00:00Z')").run(code, name, position);
  }
  db.exec("DELETE FROM goal_subjects; DELETE FROM goals;");
  const goal = (position: number, text: string, due: string, subjects: string[]): void => {
    const id = Number(db.prepare("INSERT INTO goals (position, name, due_date, created_at) VALUES (?, ?, ?, '2026-11-24T00:00:00Z')").run(position, text, due).lastInsertRowid);
    for (const s of subjects) db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, ?)").run(id, s);
  };
  goal(1, "Test 2", addDays(today, 7), ["cd"]);
  goal(2, "Final", addDays(today, 30), ["cd", "sd"]);
}

// ---- What joins New ----------------------------------------------------------------------------------------------------

test("a skill joins New as soon as its concept is started; a capstone once every skill it needs is mastered, and stays open after that", async () => {
  const rig = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) });
  try {
    rig.planner.setUp("cd");
    await rig.planner.idle();
    assert.deepEqual(rig.planner.approve("cd"), { ok: true });
    assert.equal(page(rig).fresh.count, 0, "three entries are made, and none is on a list before its concept is started");
    startConcept(rig, "cd-02");
    assert.deepEqual(titles(page(rig).fresh.tier2), ["Binary search"]);
    startConcept(rig, "cd-03");
    assert.deepEqual(titles(page(rig).fresh.tier2), ["Binary search", "Two pointers"]);
    const db = rig.f.study.db;
    const bs = entryByKey(db, "cd", "binary-search")!;
    const tp = entryByKey(db, "cd", "two-pointers")!;
    patchEntry(db, bs.id, { phase: "mastered", memory: startMemory(0) });
    assert.deepEqual(syncNew(deps(rig)), [], "one skill mastered is not enough");
    patchEntry(db, tp.id, { phase: "mastered", memory: startMemory(0) });
    const opened = syncNew(deps(rig));
    assert.equal(opened.length, 1);
    assert.equal(entryByKey(db, "cd", "whole-searches")!.joinedNewDay, todayOf(rig));
    assert.equal(page(rig).fresh.tier2.some((x) => x.kind === "capstone" && x.title === "Whole searches"), true);
    // A skill sent back down later does not close the capstone (PD-9).
    patchEntry(db, tp.id, { phase: "climbing" });
    assert.equal(page(rig).fresh.tier2.some((x) => x.kind === "capstone"), true);
    // An entry moves to In progress after its first result.
    patchEntry(db, entryByKey(db, "cd", "whole-searches")!.id, { phase: "climbing" });
    assert.equal(page(rig).fresh.tier2.some((x) => x.kind === "capstone"), false);
    assert.equal(page(rig).inProgress.count >= 1, true);
  } finally {
    rig.dispose();
  }
});

test("the entries that have not joined New are listed by section: a skill with its note for Take the lesson, a capstone with the skills it waits for", async () => {
  const rig = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) });
  try {
    rig.planner.setUp("cd");
    await rig.planner.idle();
    assert.deepEqual(rig.planner.approve("cd"), { ok: true });
    const rows = (view: PracticePageView) => view.waiting.flatMap((g) => g.rows);
    const before = page(rig);
    assert.equal(before.fresh.count, 0);
    assert.deepEqual(
      rows(before).map((x) => [x.kind, x.title]),
      [
        ["skill", "Binary search"],
        ["skill", "Two pointers"],
        ["capstone", "Whole searches"],
      ],
      "every entry of the plan is on the waiting page before any lesson",
    );
    assert.equal(before.waiting.every((g) => g.subject === "cd" && g.subjectName.length > 0), true);
    assert.equal(rows(before).filter((x) => x.kind === "skill").every((x) => x.noteId !== null && x.needs.length === 0), true, "a skill offers its lesson");
    assert.deepEqual(rows(before).find((x) => x.kind === "capstone")?.needs, ["Binary search", "Two pointers"]);
    assert.equal(rows(before).find((x) => x.kind === "capstone")?.noteId, null);
    assert.deepEqual(page(rig, "best", ["sd"]).waiting, [], "the subject filter applies");

    startConcept(rig, "cd-02");
    assert.deepEqual(rows(page(rig)).map((x) => x.title), ["Two pointers", "Whole searches"], "a started skill leaves the waiting page for New");
    const db = rig.f.study.db;
    patchEntry(db, entryByKey(db, "cd", "binary-search")!.id, { phase: "mastered", memory: startMemory(0) });
    assert.deepEqual(rows(page(rig)).find((x) => x.kind === "capstone")?.needs, ["Two pointers"], "a capstone names only the skills not mastered yet");
    startConcept(rig, "cd-03");
    patchEntry(db, entryByKey(db, "cd", "two-pointers")!.id, { phase: "mastered", memory: startMemory(0) });
    assert.deepEqual(page(rig).waiting, [], "nothing waits once the capstone has joined");
  } finally {
    rig.dispose();
  }
});

test("in a course learned in class a skill needs no lesson: it joins New once its note is written, and one whose note is not written waits for it, with no lesson to take", async () => {
  const rig = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) });
  try {
    const db = rig.f.study.db;
    const clock = () => rig.f.now.value;
    db.prepare("UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'cd'").run();
    // Two pointers' note is not written yet.
    db.prepare("UPDATE plan_concepts SET status = 'queued' WHERE note_id = 'cd-03'").run();
    rig.planner.setUp("cd");
    await rig.planner.idle();
    assert.deepEqual(rig.planner.approve("cd"), { ok: true });
    // The app's start starts the written notes of a course learned in class (the Librarian does the same as each note is written).
    assert.deepEqual(startClassNotes(db, clock), ["cd-01", "cd-02"]);
    const view = page(rig);
    assert.deepEqual(
      [...view.fresh.tier1.flatMap((g) => g.rows), ...view.fresh.tier2].map((x) => x.title),
      ["Binary search"],
      "the skill whose note is written is on New, with no lesson taken",
    );
    assert.equal(entryByKey(db, "cd", "binary-search")?.joinedNewDay, todayOf(rig));
    const waiting = view.waiting.flatMap((g) => g.rows);
    assert.deepEqual(
      waiting.map((x) => [x.title, x.waitsFor]),
      [
        ["Two pointers", "note"],
        ["Whole searches", "skills"],
      ],
    );
    db.prepare("UPDATE plan_concepts SET status = 'done' WHERE note_id = 'cd-03'").run();
    assert.deepEqual(startClassNotes(db, clock), ["cd-03"]);
    assert.deepEqual(
      page(rig).waiting.flatMap((g) => g.rows).map((x) => x.title),
      ["Whole searches"],
      "the skill joins once its note is written",
    );

    // The course gets its class's timetable: Two pointers is taught in three days, so its skill waits for the class, and the row
    // names the topic and the day after it.
    setTimetable(db, "cd", { state: "read", own: true });
    const later = insertTopic(db, "cd", { kind: "topic", title: "Week 2: two pointers", date: addDays(todayOf(rig), 3), concepts: ["two-pointers"] });
    assert.deepEqual(keepClassPace(db, "cd", clock), { started: [], kept: 0 });
    assert.deepEqual(
      page(rig).waiting.flatMap((g) => g.rows).map((x) => [x.title, x.waitsFor, x.topic]),
      [
        ["Two pointers", "class", { subject: "cd", id: later, title: "Week 2: two pointers", day: addDays(todayOf(rig), 4) }],
        ["Whole searches", "skills", null],
      ],
    );
    // "Start now" on the topic: the skill joins New again.
    updateTopic(db, later, { startNow: true });
    assert.deepEqual(keepClassPace(db, "cd", clock).started, ["cd-03"]);
    assert.deepEqual(page(rig).waiting.flatMap((g) => g.rows).map((x) => x.title), ["Whole searches"]);
    forgetTimetable(db, "cd");

    // Moved to a course the app teaches from the same pages, the concepts not worked on wait for their lessons again.
    assert.deepEqual(setInClass(db, "cd", false, clock), { started: [], kept: 0 });
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM concept_starts").get() as { n: number }).n, 0);
    assert.deepEqual(
      page(rig).waiting.flatMap((g) => g.rows).map((x) => [x.title, x.waitsFor]),
      [
        ["Binary search", "lesson"],
        ["Two pointers", "lesson"],
        ["Whole searches", "skills"],
      ],
    );
  } finally {
    rig.dispose();
  }
});

test("Start the topic now carries the course that owns the topic, even in another course's waiting row", async () => {
  const rig = await practiceRig();
  try {
    const db = rig.f.study.db;
    subjectsAndGoals(rig);
    db.exec(`
      UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'sd';
      INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
      VALUES ('sd', 'find', 'cd-02', 1, 'Search', 'Apply', '', '{}', 'existing', 'x');
    `);
    const id = add(rig, { key: "binary-search" });
    db.prepare("UPDATE practice_entries SET note_id = 'cd-02' WHERE id = ?").run(id);
    setTimetable(db, "sd", { state: "read", own: true });
    const topic = insertTopic(db, "sd", { kind: "topic", title: "Search", date: addDays(todayOf(rig), 3), concepts: ["find"] });
    const group = page(rig).waiting.find((g) => g.subject === "cd");
    assert.equal(group?.rows[0]?.topic?.subject, "sd");
    assert.equal(group?.rows[0]?.topic?.id, topic);
  } finally {
    rig.dispose();
  }
});

test("New has one fixed order: the goal tier, then the subject's priority, then the oldest lesson first", async () => {
  const rig = await practiceRig();
  try {
    subjectsAndGoals(rig);
    const db = rig.f.study.db;
    db.prepare("UPDATE subjects SET priority = 'high' WHERE code = 'ph'").run();
    const today = todayOf(rig);
    // Coding is in a goal's scope (Test 2): its entries come first. Physics is high priority, System design (also dated: the Final) medium.
    add(rig, { key: "cd-new", title: "Coding new", subject: "cd", joined: today, position: 1 });
    add(rig, { key: "sd-new", title: "Design new", subject: "sd", joined: today, position: 1 });
    add(rig, { key: "ph-old", title: "Physics old", subject: "ph", joined: addDays(today, -9), position: 1 });
    add(rig, { key: "ph-new", title: "Physics new", subject: "ph", joined: addDays(today, -1), position: 2 });
    const fresh = page(rig).fresh;
    assert.deepEqual(fresh.tier1.map((g) => [g.goalName, titles(g.rows)]), [["Test 2", ["Coding new"]], ["Final", ["Design new"]]], "the goal tier, the nearer date first");
    assert.deepEqual(titles(fresh.tier2), ["Physics old", "Physics new"], "oldest lesson first");
    // A second subject without a goal: the higher priority comes before the older lesson.
    db.prepare("INSERT INTO subjects (code, name, mode, position, created_at, priority) VALUES ('ma', 'Maths', 'taught', 4, '2026-11-24T00:00:00Z', 'low')").run();
    add(rig, { key: "ma-old", title: "Maths oldest", subject: "ma", joined: addDays(today, -40), position: 1 });
    assert.deepEqual(titles(page(rig).fresh.tier2), ["Physics old", "Physics new", "Maths oldest"], "priority before age");
  } finally {
    rig.dispose();
  }
});

// ---- The tiers and the four sorts ----------------------------------------------------------------------------------------

test("In progress has two tiers (the entries under a dated goal, the nearer date winning, then the rest) and Best order scores each row on the user's weights", async () => {
  const rig = await practiceRig();
  try {
    subjectsAndGoals(rig);
    const today = todayOf(rig);
    // Under Test 2 (7 days away) and the Final: the nearer date wins. G has no trouble and was touched today; H has two misses and was touched 14 days ago.
    add(rig, { key: "g", title: "G", subject: "cd", phase: "climbing", rung: 2, attempts: [{ daysAgo: 0, counted: "pass" }] });
    add(rig, { key: "h", title: "H", subject: "cd", phase: "climbing", rung: 2, position: 2, attempts: [{ daysAgo: 14, counted: "miss" }, { daysAgo: 14, counted: "miss" }] });
    // Under the Final only.
    add(rig, { key: "i", title: "I", subject: "sd", phase: "climbing", rung: 1, attempts: [{ daysAgo: 1, counted: "pass" }] });
    // No goal: Physics.
    add(rig, { key: "d", title: "D", subject: "ph", phase: "climbing", rung: 2, position: 1, attempts: [{ daysAgo: 20, counted: "pass" }] });
    add(rig, { key: "e", title: "E", subject: "ph", phase: "climbing", rung: 2, position: 2, attempts: [{ daysAgo: 9, counted: "pass" }, { daysAgo: 8, counted: "pass" }, { daysAgo: 6, counted: "miss" }, { daysAgo: 4, counted: "miss" }, { daysAgo: 2, counted: "miss" }] });
    add(rig, { key: "f", title: "F", subject: "ph", phase: "climbing", rung: 2, position: 3, attempts: [{ daysAgo: 12, counted: "pass" }, { daysAgo: 11, counted: "pass" }, { daysAgo: 10, counted: "miss" }] });

    const best = page(rig, "best").inProgress;
    assert.equal(best.count, 6, "every entry is shown");
    assert.deepEqual(best.tier1.map((g) => [g.goalName, g.dueDate, titles(g.rows)]), [
      ["Test 2", addDays(today, 7), ["H", "G"]],
      ["Final", addDays(today, 30), ["I"]],
    ]);
    // H: goal 1 - 7/56 = 0.875, trouble 2 misses of its 2 attempts = 2/5, untouched 14 of 21 days = 0.667: 0.5 × 0.875 + 0.25 × 0.4 + 0.25 × 0.667.
    // G: goal 0.875, no trouble, untouched 0. H beats G.
    const hScore = BEST_WEIGHTS.goal * (1 - 7 / GOAL_FADE_DAYS) + BEST_WEIGHTS.trouble * (2 / 5) + BEST_WEIGHTS.time * (14 / CLIMB_FULL_DAYS);
    const gScore = BEST_WEIGHTS.goal * (1 - 7 / GOAL_FADE_DAYS);
    assert.ok(hScore > gScore);
    // The rest, in Best order: D (20 days untouched: 0.25 × 20/21 = 0.238), E (3 misses in its last 5: 0.15 + a little time), F (1 miss + 10 days of 21: 0.05 + 0.119).
    assert.deepEqual(titles(best.tier2), ["D", "E", "F"]);
    // The three other sorts, inside each tier.
    assert.deepEqual(titles(page(rig, "untouched").inProgress.tier2), ["D", "F", "E"], "the longest since last practised first");
    assert.deepEqual(titles(page(rig, "trouble").inProgress.tier2), ["E", "F", "D"], "the most misses in the last five attempts first");
    assert.deepEqual(titles(page(rig, "goal").inProgress.tier2), ["D", "E", "F"], "no dates in the second tier: Best order");
    assert.deepEqual(page(rig, "goal").inProgress.tier1.map((g) => g.goalName), ["Test 2", "Final"], "the nearer goal date first");
    // Recent trouble looks at the last five attempts only: E's two earliest passes and an older miss do not matter, and a long ago miss falls out of the window.
    add(rig, { key: "j", title: "J", subject: "ph", phase: "climbing", rung: 2, position: 4, attempts: [{ daysAgo: 30, counted: "miss" }, { daysAgo: 29, counted: "miss" }, { daysAgo: 5, counted: "pass" }, { daysAgo: 4, counted: "pass" }, { daysAgo: 3, counted: "pass" }, { daysAgo: 2, counted: "pass" }, { daysAgo: 1, counted: "pass" }] });
    assert.equal(titles(page(rig, "trouble").inProgress.tier2).at(-1), "J", "its two misses are outside the last five attempts");
  } finally {
    rig.dispose();
  }
});

test("a subject's priority raises a climbing entry's time factor, and the filter takes any number of subjects", async () => {
  const rig = await practiceRig();
  try {
    subjectsAndGoals(rig);
    const db = rig.f.study.db;
    db.prepare("UPDATE subjects SET priority = 'max' WHERE code = 'ph'").run();
    // Two entries untouched for 10 days with no goal: Physics at Max (0.95/0.85 of the medium figure) comes before Maths at medium.
    db.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('ma', 'Maths', 'taught', 4, '2026-11-24T00:00:00Z')").run();
    add(rig, { key: "ma", title: "Maths skill", subject: "ma", phase: "climbing", rung: 1, position: 1, attempts: [{ daysAgo: 10, counted: "pass" }] });
    add(rig, { key: "ph", title: "Physics skill", subject: "ph", phase: "climbing", rung: 1, position: 1, attempts: [{ daysAgo: 10, counted: "pass" }] });
    assert.deepEqual(titles(page(rig).inProgress.tier2), ["Physics skill", "Maths skill"]);
    assert.deepEqual(titles(page(rig, "best", ["ma"]).inProgress.tier2), ["Maths skill"]);
    assert.deepEqual(titles(page(rig, "best", ["ma", "ph"]).inProgress.tier2), ["Physics skill", "Maths skill"]);
    assert.equal(page(rig, "best", []).inProgress.count, 2, "no subject picked shows every subject");
  } finally {
    rig.dispose();
  }
});

test("the filter takes a section on its own, beside whole courses, and each course tells the sections it has Practice in", async () => {
  const rig = await practiceRig();
  try {
    subjectsAndGoals(rig);
    const db = rig.f.study.db;
    add(rig, { key: "a", title: "Basics skill", subject: "cd", phase: "climbing", rung: 1, position: 1, attempts: [{ daysAgo: 3, counted: "pass" }] });
    const trees = add(rig, { key: "b", title: "Trees skill", subject: "cd", phase: "climbing", rung: 1, position: 2, attempts: [{ daysAgo: 3, counted: "pass" }] });
    db.prepare("UPDATE practice_holds SET section = 'Trees' WHERE entry_id = ?").run(trees);
    add(rig, { key: "ph", title: "Physics skill", subject: "ph", phase: "climbing", rung: 1, position: 1, attempts: [{ daysAgo: 3, counted: "pass" }] });
    // The rows of both tiers: the entries under a dated goal, then the rest.
    const shown = (subjects: string[] | null, sections: string[] | null) => {
      const list = practicePage(deps(rig), { sort: "best", subjects, sections }).inProgress;
      return titles([...list.tier1.flatMap((g) => g.rows), ...list.tier2]).sort();
    };
    assert.deepEqual(shown(null, null), ["Basics skill", "Physics skill", "Trees skill"]);
    assert.deepEqual(shown(null, [filterSectionKey("cd", "Trees")]), ["Trees skill"]);
    assert.deepEqual(shown(["ph"], [filterSectionKey("cd", "Trees")]), ["Physics skill", "Trees skill"], "a course ticked whole and a section of another");
    assert.deepEqual(shown(null, [filterSectionKey("cd", "No such section")]), []);
    const cd = page(rig).subjects.find((s) => s.code === "cd");
    assert.deepEqual(cd?.sections.map((s) => s.title).sort(), ["Basics", "Trees"], "the sections that have Practice entries");
  } finally {
    rig.dispose();
  }
});

test("the filter's ticks: a chapter's box ticks its sections, a course with every section ticked is the course ticked whole", () => {
  const course = { code: "cd", sections: [{ title: "Searching", chapter: "Arrays" }, { title: "Hashing", chapter: "Arrays" }, { title: "Trees", chapter: null }] };
  const none: PracticeFilter = { subjects: [], sections: [] };
  assert.equal(filterState(none, course), "none");

  const arrays = tickFilter(none, course, ["Searching", "Hashing"], true);
  assert.deepEqual(arrays, { subjects: [], sections: ["cd/Searching", "cd/Hashing"] });
  assert.equal(filterState(arrays, course, ["Searching", "Hashing"]), "all", "the chapter's box is full");
  assert.equal(filterState(arrays, course), "some", "the course's box shows a dash");
  assert.ok(filterShowsSection(arrays, "cd", "Hashing") && !filterShowsSection(arrays, "cd", "Trees"));

  const whole = tickFilter(arrays, course, ["Trees"], true);
  assert.deepEqual(whole, { subjects: ["cd"], sections: [] }, "every section ticked is the course ticked whole, so a later section is shown too");
  assert.equal(filterState(whole, course, ["Trees"]), "all");

  const less = tickFilter(whole, course, ["Hashing"], false);
  assert.deepEqual(less, { subjects: [], sections: ["cd/Searching", "cd/Trees"] }, "a tick taken from a whole course leaves the others ticked");
  assert.deepEqual(tickFilter(less, course, course.sections.map((s) => s.title), false), none, "the course's box unticks all of it");
  assert.deepEqual(tickFilter({ subjects: ["ph"], sections: ["ph/x"] }, course, ["Trees"], true), { subjects: ["ph"], sections: ["ph/x", "cd/Trees"] }, "another course's ticks stay");
  // A course with no section to show is ticked and unticked as a whole.
  assert.deepEqual(tickFilter(none, { code: "ds", sections: [] }, [], true), { subjects: ["ds"], sections: [] });
});

test("Due for upkeep holds the mastered entries whose recall has fallen to their target; All mastered skills lists every one by its next upkeep day", async () => {
  const rig = await practiceRig();
  try {
    subjectsAndGoals(rig);
    const today = todayOf(rig);
    const day = (ago: number): number => dayNumber(today) - ago;
    // Medium priority: a target of 0.85, due 16 days after one Good review. Overdue (30 days ago), due today (16 days ago) and not due (3 days ago).
    add(rig, { key: "over", title: "Overdue", subject: "ph", phase: "mastered", rung: 5, memory: startMemory(day(30)), position: 1 });
    add(rig, { key: "now", title: "Due today", subject: "ph", phase: "mastered", rung: 5, memory: startMemory(day(16)), position: 2 });
    add(rig, { key: "later", title: "Not yet", subject: "ph", phase: "mastered", rung: 5, memory: startMemory(day(3)), position: 3 });
    const view = page(rig);
    assert.deepEqual(titles(view.due.tier2), ["Overdue", "Due today"], "the one whose recall fell furthest below its target comes first in Best order");
    assert.equal(view.due.count, 2);
    assert.deepEqual(titles(view.mastered), ["Overdue", "Due today", "Not yet"], "All mastered skills: by next upkeep day");
    assert.deepEqual(view.mastered.map((m) => m.dueOn! <= today), [true, true, false]);
    // The time factor of an upkeep entry is how far recall is below the target (1 at 0.15 below or more): 30 days overdue is a part of that, so the order above holds.
    const recall = recallOn(startMemory(day(30)), dayNumber(today), 0);
    assert.ok(recall < 0.85 && recall > 0.85 - UPKEEP_FULL_FALL, `recall at 30 days: ${recall}`);
    // A higher target (an Amazing goal) brings upkeep sooner: Physics under a goal at 0.95 makes "Not yet" due.
    const db = rig.f.study.db;
    const goal = Number(db.prepare("INSERT INTO goals (position, name, due_date, created_at, level) VALUES (3, 'Exam', ?, '2026-11-24T00:00:00Z', 'amazing')").run(addDays(today, 20)).lastInsertRowid);
    db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, 'ph')").run(goal);
    const raised = page(rig);
    assert.ok(raised.due.tier1.flatMap((g) => titles(g.rows)).includes("Not yet"), "the 0.95 target comes due after 3 days");
    // A subject that is Off schedules nothing: no entry of it is due.
    db.prepare("UPDATE subjects SET priority = 'off' WHERE code = 'ph'").run();
    const off = page(rig);
    assert.equal(off.due.count, 0);
    assert.equal(off.mastered.every((m) => m.dueOn === null), true);
  } finally {
    rig.dispose();
  }
});

// ---- Rows ----------------------------------------------------------------------------------------------------------------

test("a row says its rung, where it is done and its minutes; an item not written shows as being written, a failure and a missing ladder say so", async () => {
  const rig = await practiceRig();
  try {
    const db = rig.f.study.db;
    saveSource(db, "cd", { url: LEETCODE, title: "LeetCode", origin: "found", offers: "Problems", checksAnswers: true, account: "none", canRead: "no" }, true);
    add(rig, { key: "a", title: "Two pointers", phase: "climbing", rung: 2, rungs: 5, item: { workspace: "outside_site", url: `${LEETCODE}/two-sum`, minutes: 25 }, position: 1 });
    add(rig, { key: "b", title: "In the app", phase: "climbing", rung: 1, rungs: 3, item: { minutes: 10 }, position: 2 });
    add(rig, { key: "c", title: "Waiting", phase: "climbing", rung: 1, rungs: 3, position: 3 });
    const failed = add(rig, { key: "d", title: "Failed", phase: "climbing", rung: 1, rungs: 3, position: 4 });
    recordWriteFailure(db, failed, "timeout", "It took too long and was stopped.");
    add(rig, { key: "e", title: "No ladder", phase: "climbing", rung: 1, rungs: 0, position: 5 });
    const rows = page(rig).inProgress.tier2;
    const by = (title: string): PracticeRow => rows.find((x) => x.title === title)!;
    assert.deepEqual([by("Two pointers").rung, by("Two pointers").rungCount, by("Two pointers").where, by("Two pointers").minutes, by("Two pointers").state], [2, 5, "on LeetCode", 25, "ready"]);
    assert.deepEqual([by("In the app").where, by("In the app").minutes], ["in the app", 10]);
    assert.equal(by("Waiting").state, "being_written");
    assert.deepEqual([by("Failed").state, by("Failed").note], ["write_failed", "It took too long and was stopped."]);
    assert.equal(by("No ladder").state, "no_ladder");
    assert.equal(by("No ladder").where, null);
  } finally {
    rig.dispose();
  }
});

test("while the usage stop holds the writing, an unwritten row says Paused (the one being written stays Being written), and neither opens", async () => {
  const rig = await practiceRig();
  try {
    const db = rig.f.study.db;
    const writing = add(rig, { key: "w", title: "Being written", phase: "climbing", rung: 1, rungs: 3, position: 1 });
    add(rig, { key: "h", title: "Held", phase: "climbing", rung: 1, rungs: 3, position: 2 });
    add(rig, { key: "r", title: "Ready", phase: "climbing", rung: 1, rungs: 3, item: { minutes: 10 }, position: 3 });
    const stopText = "Your Claude usage is at 93% of the 5-hour window. Writing goes on by itself at 2:30 AM.";
    let held: { text: string } | null = { text: stopText };
    const writer = { isBusy: () => false, isWriting: (id: number) => id === writing, status: () => ({ held, waiting: 2, writing: 1 }) };
    const view = practicePage({ ...deps(rig), writer }, { sort: "best", subjects: null });
    const state = (title: string) => view.inProgress.tier2.find((x) => x.title === title)!.state;
    assert.deepEqual([state("Being written"), state("Held"), state("Ready")], ["being_written", "paused", "ready"]);
    assert.deepEqual([rowOpens("being_written"), rowOpens("paused"), rowOpens("ready")], [false, false, true]);
    assert.deepEqual(view.held, { items: 1, sections: 0, text: stopText });
    assert.deepEqual(homePractice({ ...deps(rig), writer }).held, { items: 1, sections: 0, text: stopText });

    // Ladders: the section's planning held by the stop says Ladder paused; planning now says Ladder being planned.
    add(rig, { key: "n", title: "No ladder yet", phase: "climbing", rung: 1, rungs: 0, position: 4 });
    const until = new Date(rig.f.now.value.getTime() + 60 * 60 * 1000).toISOString();
    saveSectionRun(db, "cd", "Basics", { status: "waiting", note: stopText, holdUntil: until });
    const pausedView = practicePage({ ...deps(rig), writer }, { sort: "best", subjects: null });
    assert.equal(pausedView.inProgress.tier2.find((x) => x.title === "No ladder yet")!.state, "ladder_paused");
    assert.deepEqual(pausedView.held, { items: 1, sections: 1, text: stopText });
    saveSectionRun(db, "cd", "Basics", { status: "planning" });
    assert.equal(page(rig).inProgress.tier2.find((x) => x.title === "No ladder yet")!.state, "ladder_planning");

    // The stop lifted (the reset, or Resume now): the rows are Being written again, and there is no notice.
    const known = { ...writer, status: () => ({ held: { text: stopText, known: true, until }, waiting: 2, writing: 1 }) };
    const when = new Date(until).toLocaleString([], { hour: "numeric", minute: "2-digit" });
    assert.ok(practicePage({ ...deps(rig), writer: known }, { sort: "best", subjects: null }).held?.until?.endsWith(when), "the reset time is given where it is known");
    held = null;
    const lifted = practicePage({ ...deps(rig), writer }, { sort: "best", subjects: null });
    assert.equal(lifted.inProgress.tier2.find((x) => x.title === "Held")!.state, "being_written");
    assert.equal(lifted.held, null);
  } finally {
    rig.dispose();
  }
});

// ---- Home's card -----------------------------------------------------------------------------------------------------------

test("Home's Practice card counts the three lists and opens the top entry by Best order; with no entries its box says so", async () => {
  const rig = await practiceRig();
  try {
    assert.deepEqual(homePractice(deps(rig)), { any: false, fresh: 0, inProgress: 0, due: 0, top: null, writing: 0, held: null, saved: null });
    const empty = r.html(createElement(PracticeCardView, { practice: homePractice(deps(rig)), onOpenPractice: () => undefined }));
    assert.match(empty, /<h2 class="home-box-title">Practice<\/h2>/);
    assert.match(empty, /Nothing to practise yet\./);
    assert.ok(!/<button/.test(empty), "no button when there is nothing to open");
    const today = todayOf(rig);
    const day = dayNumber(today);
    add(rig, { key: "n", title: "A new one", phase: "new", joined: today, position: 1 });
    add(rig, { key: "p", title: "Climbing", phase: "climbing", rung: 2, position: 2, attempts: [{ daysAgo: 10, counted: "pass" }], item: { workspace: "outside_site", url: `${LEETCODE}/x`, minutes: 20 } });
    add(rig, { key: "u", title: "Overdue upkeep", phase: "mastered", rung: 5, memory: startMemory(day - 60), position: 3 });
    const home = homePractice(deps(rig));
    assert.deepEqual([home.any, home.fresh, home.inProgress, home.due], [true, 1, 1, 1]);
    // Overdue upkeep: recall is far below its target, so its time factor is 1 (0.25 of the score); the climbing entry was last touched 10 of 21 days ago (0.12).
    assert.deepEqual([home.top?.title, home.top?.list], ["Overdue upkeep", "due"]);
    // With no history in either list the first of New is the top.
    const quiet = await practiceRig();
    try {
      add(quiet, { key: "n1", title: "First new", phase: "new", joined: todayOf(quiet), position: 1 });
      assert.deepEqual([homePractice(deps(quiet)).top?.title, homePractice(deps(quiet)).top?.list], ["First new", "new"]);
    } finally {
      quiet.dispose();
    }
  } finally {
    rig.dispose();
  }
});

test("the card draws the counts, the top entry (title, subject, ~time) and a way to open it", async () => {
  const practice: HomePractice = {
    any: true,
    fresh: 12,
    inProgress: 3,
    due: 2,
    top: { entryId: 7, title: "Two pointers", subjectName: "Coding", minutes: 25, list: "in_progress", state: "ready" },
    writing: 2,
    held: { items: 2, sections: 1, text: "Your Claude usage is at 95% of the 5-hour window." },
    saved: null,
  };
  const html = r.html(createElement(PracticeCardView, { practice, onOpenPractice: () => undefined }));
  assert.match(html, /<h2 class="home-box-title">Practice<\/h2>/);
  assert.match(html, /<strong>3<\/strong> in progress/);
  assert.match(html, /<strong>2<\/strong> due for upkeep/);
  assert.match(html, /<strong>12<\/strong> new/);
  assert.match(html, /Up next · in progress/);
  assert.match(html, /<p class="home-next-title">Two pointers<\/p><p class="home-next-meta">Coding · ~25 min<\/p>/);
  assert.doesNotMatch(html, /on LeetCode/, "the place is shown in the item, not on Home");
  assert.match(html, /<button type="button" class="primary">Open it<\/button>/);
  // The usage stop's notice says what waits, and why. Items being written ahead are the app's own work: the card has no line on them.
  assert.doesNotMatch(r.html(createElement(PracticeCardView, { practice: { ...practice, held: null }, onOpenPractice: () => undefined })), /written ahead|to go/);
  assert.match(html, /Writing is paused: 2 problems wait to be written, and the ladders of 1 section wait to be planned\. Your Claude usage is at 95%/);
  // The line in view says what is held and until when, as Review's does; what is written already can still be opened.
  const line = (over: Partial<NonNullable<HomePractice["held"]>>): string => r.html(createElement(PracticeCardView, { practice: { ...practice, held: { ...practice.held!, ...over } }, onOpenPractice: () => undefined }));
  assert.match(html, />Writing problems is paused\.</, "no time is given when the reset is not known");
  assert.match(line({ until: "5:10 AM" }), />Writing problems is paused until 5:10 AM\.</);
  assert.match(line({ items: 0, until: "5:10 AM" }), />Planning ladders is paused until 5:10 AM\.</);
  // A top entry whose problem is held (or still being written) cannot be opened: its button is off, with the reason as its tooltip.
  const held = r.html(createElement(PracticeCardView, { practice: { ...practice, top: { ...practice.top!, state: "paused" } }, onOpenPractice: () => undefined }));
  assert.match(held, /<button type="button" class="primary" disabled="" title="The usage stop has paused the writing of its problem\.[^"]*">Open it<\/button>/);
  const writing = r.html(createElement(PracticeCardView, { practice: { ...practice, top: { ...practice.top!, state: "being_written" } }, onOpenPractice: () => undefined }));
  assert.match(writing, /disabled="" title="Its problem is being written\./);
  const failed = r.html(createElement(PracticeCardView, { practice: { ...practice, top: { ...practice.top!, state: "write_failed" } }, onOpenPractice: () => undefined }));
  assert.match(failed, /Problem not written/);
  assert.match(failed, />Try again</);
  const waiting = r.html(createElement(PracticeCardView, {
    practice: { ...practice, top: { ...practice.top!, state: "in_conversation" }, saved: { step: "conversation", title: practice.top!.title } },
    onOpenPractice: () => undefined,
  }));
  assert.match(waiting, /Conversation waiting/);
  assert.equal(waiting.match(/>Continue</g)?.length, 1);
  assert.match(waiting, /About the usage stop/);
  assert.match(waiting, /<strong>12<\/strong> new/, "the counts stay tiles beside two notices");
  const none = r.html(createElement(PracticeCardView, { practice: { ...practice, top: null, writing: 0, held: null }, onOpenPractice: () => undefined }));
  assert.match(none, /Nothing to practise yet\./);
});

type RowProps = { row: PracticeRow; upkeep?: string; next?: { entryId: number; targetRung: number; goalName: string }; actions: { opening: number | null; onOpen: () => void; reteach: boolean } };
const ROW = { entryId: 4, subject: "cd", subjectName: "Coding", section: "Basics", key: "d", title: "Failed", phase: "climbing", kind: "skill", rung: 1, rungCount: 3, minutes: null, state: "ready", note: null } as unknown as PracticeRow;

test("a card says its state with an icon whose name is the whole message, and has the same two lines in every state", async () => {
  const { Row } = await r.load<{ Row: ComponentType<RowProps> }>("src/renderer/practice/PracticeScreen.tsx");
  const draw = (over: Partial<PracticeRow>, props: Partial<RowProps> = {}, opening: number | null = null, reteach = false): string =>
    r.html(createElement(Row, { row: { ...ROW, ...over }, actions: { opening, onOpen: () => undefined, reteach }, ...props }));
  const marks = (html: string): string[] => [...html.matchAll(/<span class="card-mark"[^>]*data-tone="(\w+)"[^>]*aria-label="([^"]*)" tabindex="0"/g)].map((m) => `${m[1]}: ${m[2]}`);
  const acts = (html: string): string[] => [...html.matchAll(/<button type="button" class="card-act"[^>]*aria-label="([^"]*)"/g)].map((m) => m[1] ?? "");
  const words = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const PLAN = "with any other missing ladder in this section. This can take a few minutes.";
  const NO_LADDER = { rungCount: 0, state: "no_ladder" } as const;
  for (const [over, mark, act] of [
    [{}, [], []],
    [{ state: "write_failed", note: "The skill's note could not be read." }, ["bad: This problem could not be written: the skill&#x27;s note could not be read."], ["Try writing this problem again."]],
    [{ state: "write_failed", note: "Claude could not be reached. Check your internet connection, then try again." }, ["bad: This problem could not be written: Claude could not be reached. Check your internet connection, then try again."], ["Try writing this problem again."]],
    [{ state: "write_failed" }, ["bad: This problem could not be written."], ["Try writing this problem again."]],
    [{ state: "in_conversation" }, ["due: You left a conversation about this skill partway. The card opens it again."], []],
    [{ state: "being_written" }, ["wait: Its problem is being written."], []],
    [{ state: "waiting_for_skill", note: "Its next problem also uses “Trees”. It opens once you learn that concept." }, ["wait: Its next problem also uses “Trees”. It opens once you learn that concept."], []],
    [{ state: "paused" }, ["due: The usage stop has paused the writing of its problem. It goes on by itself when the usage window resets, or press Resume now."], []],
    [NO_LADDER, ["wait: Its ladder is not planned yet."], [`Plan its ladder now, ${PLAN}`]],
    [{ ...NO_LADDER, ladderFailed: true, note: "Planning these ladders took too long and was stopped." }, ["bad: Its ladder could not be planned: planning these ladders took too long and was stopped."], [`Try planning its ladder again, ${PLAN}`]],
    [{ ...NO_LADDER, state: "ladder_planning" }, ["wait: Its ladder is being planned. This can take a few minutes."], []],
    [{ ...NO_LADDER, state: "ladder_paused", note: "Your Claude usage is at 97%." }, ["due: The usage stop has paused the planning of its ladder. It goes on by itself when the usage window resets, or press Resume now."], [`Plan its ladder now, ${PLAN}`]],
    [{ kind: "capstone", state: "being_written" }, ["kind: A capstone: it pulls several skills together.", "wait: Its problem is being written."], []],
  ] as [Partial<PracticeRow>, string[], string[]][]) {
    const html = draw(over);
    assert.deepEqual([marks(html), acts(html)], [mark, act], JSON.stringify(over));
    assert.equal(words(html), "Failed Coding", "nothing but the name and the course is in words");
    // The marks and the action come after the card's own button, never inside it.
    if (html.includes("practice-row-open")) assert.match(html, /^<li[^>]*><div[^>]*><button[^>]*class="practice-row-open"(?:(?!card-).)*<\/button>/);
    assert.equal(html.includes("practice-row-open"), over.state === undefined || over.state === "in_conversation");
  }
  assert.deepEqual(marks(draw({ state: "in_conversation" }, {}, null, true)), ["due: A re-teach of this skill waits for you to read it. The card opens it."]);
  assert.deepEqual(marks(draw({}, { next: { entryId: 4, targetRung: 2, goalName: "Test 2" } })), ["next: Next on your schedule for Test 2."]);
  // A retry turns its own button until the problem opens, and the failure it tries again is no longer told.
  for (const state of ["write_failed", "being_written"] as const) {
    const retried = draw({ state, note: "It took too long." }, {}, 4);
    assert.deepEqual([marks(retried), acts(retried)], [[], ["This problem is being written. It opens when it is ready."]]);
    assert.match(retried, /aria-busy="true" aria-disabled="true"><span class="work-spinner"/);
  }
  assert.equal(words(draw({ phase: "mastered", state: "write_failed" }, { upkeep: "due now" })), "Failed Coding · due now");
});

test("a row that has not joined New is its name, with a mark for what it waits for and a button for what ends the wait", async () => {
  const { waitMark } = await r.load<typeof import("../src/renderer/practice/CardMarks.tsx")>("src/renderer/practice/CardMarks.tsx");
  const says = (waitsFor: "lesson" | "note" | "skills", over: { noteId?: string; needs?: string[] } = {}): string | undefined => waitMark({ waitsFor, noteId: over.noteId ?? null, needs: over.needs ?? [] })?.tip;
  assert.equal(says("note"), "Joins New once its note is written.");
  assert.equal(says("lesson"), "Joins New after its lesson.");
  assert.equal(says("lesson", { noteId: "cd-01" }), undefined, "the button that takes the lesson says it");
  assert.equal(says("skills", { needs: ["Trees", "Heaps"] }), "Joins New once you have mastered Trees and Heaps.");
  assert.equal(says("skills"), "Joins New once its skills are mastered.");
});

test("the shown schedule's next skill pulses only its unfilled rungs up to the target; the filled ones stay filled", async () => {
  type LadderProps = { rung: number; of: number; mastered: boolean; aim?: number };
  const { Ladder } = await r.load<{ Ladder: ComponentType<LadderProps> }>("src/renderer/practice/PracticeScreen.tsx");
  const segments = (props: LadderProps): string[] => [...r.html(createElement(Ladder, props)).matchAll(/<i( class="([a-z]+)")?><\/i>/g)].map((m) => m[2] ?? "-");
  // A new skill on rung 1 shows rung 1 filled; the schedule asking for rung 3 pulses rungs 2 and 3, and rung 1 stays filled.
  assert.deepEqual(segments({ rung: 1, of: 5, mastered: false }), ["on", "-", "-", "-", "-"]);
  assert.deepEqual(segments({ rung: 1, of: 5, mastered: false, aim: 3 }), ["on", "aim", "aim", "-", "-"]);
  assert.deepEqual(segments({ rung: 3, of: 5, mastered: false, aim: 5 }), ["on", "on", "on", "aim", "aim"]);
  // A target the skill already stands on pulses nothing, rather than turning a filled rung blue.
  assert.deepEqual(segments({ rung: 3, of: 5, mastered: false, aim: 3 }), ["on", "on", "on", "-", "-"]);
});
