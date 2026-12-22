// What the user sees on the Goals page, Home's banner after a goal's date, the goal ticks of a subject being
// added, and the skip line on a note (milestone 2a, step 3), rendered from a real record with no model.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { addGoal, finishGoal, goalsPage, setSubjectPriority } from "../src/core/review/goals.ts";
import { goalProgress } from "../src/core/review/progress.ts";
import { insertEntry } from "../src/core/practice/store.ts";
import type { AfterDateGoal } from "../src/shared/goals.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";
import { addGoal as fixtureGoal, addSubject as fixtureSubject } from "./helpers/review-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

let r: Renderer;
let GoalsView: ComponentType<Record<string, unknown>>;
let oneNumber: (days: readonly number[] | null) => number | null;
let GoalDateCard: ComponentType<Record<string, unknown>>;
let SubjectsEditor: ComponentType<Record<string, unknown>>;
let SkipLineView: ComponentType<Record<string, unknown>>;
let skipWords: (skip: { subjectName: string; target: number; normalTarget: number; liftedByGoal: boolean }, show: boolean) => string;
let reorder: { moveBy: <T>(items: readonly T[], item: T, by: -1 | 1) => T[]; moveNear: <T>(items: readonly T[], item: T, target: T, after: boolean) => T[] };

before(async () => {
  r = await startRenderer();
  GoalsView = (await r.load<{ GoalsView: typeof GoalsView }>("src/renderer/goals/GoalsView.tsx")).GoalsView;
  oneNumber = (await r.load<{ oneNumber: typeof oneNumber }>("src/renderer/review/DailyReviewTime.tsx")).oneNumber;
  GoalDateCard = (await r.load<{ GoalDateCard: typeof GoalDateCard }>("src/renderer/goals/GoalDateCards.tsx")).GoalDateCard;
  SubjectsEditor = (await r.load<{ SubjectsEditor: typeof SubjectsEditor }>("src/renderer/subjects/SubjectsEditor.tsx")).SubjectsEditor;
  const skip = await r.load<{ SkipLineView: typeof SkipLineView; skipWords: typeof skipWords }>("src/renderer/goals/SkipLine.tsx");
  SkipLineView = skip.SkipLineView;
  skipWords = skip.skipWords;
  reorder = await r.load<typeof reorder>("src/renderer/settings/reorder.ts");
});
after(async () => {
  await r.close();
});

const TODAY = "2026-12-15";
const none = (): void => undefined;
const actions = { addGoal: none, updateGoal: none, removeGoal: none, reorderGoals: none, finishGoal: none, bringBackGoal: none, setPriority: none, reorderSubjects: none, describe: () => Promise.resolve({ ok: false as const, reason: "" }) };

/** A study folder with two subjects and two goals, shown as the page. */
function page(setup: (db: Parameters<typeof goalsPage>[0]) => void = () => undefined, props: Record<string, unknown> = {}): string {
  const s = tempStudy();
  try {
    fixtureSubject(s.db, "cd", "medium");
    fixtureSubject(s.db, "sd", "high");
    fixtureGoal(s.db, { text: "Get ready for interviews", dueDate: "2027-01-14", level: "strong", putFirst: true, subjects: ["cd", "sd"] });
    fixtureGoal(s.db, { text: "Understand how databases work", dueDate: null, subjects: ["sd"] });
    setup(s.db);
    return r.html(createElement(GoalsView, { page: goalsPage(s.db, TODAY), progress: goalProgress(s.db, TODAY), showTargets: false, actions, ...props }));
  } finally {
    s.dispose();
  }
}

test("the Goals page shows Your goals, then Subjects, with the goals in their order and each goal's words, subjects and date", () => {
  const html = page();
  assert.deepEqual([...html.matchAll(/<h2 class="tray-head">([^<]*)</g)].map((m) => m[1]), ["Your goals", "Courses"]);
  assert.match(html, /Home shows your goals in this order\. The first goal wins when a course plan has to choose\./);
  const goals = [...html.matchAll(/<span class="goal-title goal-title-text"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(goals, ["Get ready for interviews", "Understand how databases work"]);
  // Each goal's subject ticks: the first serves both, the second only System design (SD).
  const items = html.split('<li data-reorder-row="true" data-fold-group="goals" class="goal-item').slice(1);
  assert.equal(items.length, 2);
  assert.equal((items[0]?.match(/type="checkbox" id="goal-\d+-(cd|sd)" checked=""/g) ?? []).length, 2);
  assert.equal((items[1]?.match(/type="checkbox" id="goal-\d+-(cd|sd)" checked=""/g) ?? []).length, 1);
  assert.match(html, /Add a goal/);
});

test("the open goal shows recall with its outstanding lesson and skill, even before a ladder is planned", () => {
  const html = page((db) => {
    db.exec(`INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
      VALUES ('cd', 'tiles', 'cd-01', 1, 'Tiles', 'Apply', '', '{}', 'done', '2026-12-14')`);
    insertEntry(db, { kind: "skill", subject: "cd", key: "tiles", noteId: "cd-01", conceptKey: "tiles", section: "Patterns", title: "Lay tiles", recipe: null, position: 1 });
  });
  const [first, second] = html.split('class="goal-body"').slice(1);
  assert.match(first!, /Ready today: 0%/);
  assert.match(first!, /Lessons to take \(1\)/);
  assert.match(first!, /Practice to reach \(1\)/);
  assert.doesNotMatch(second!, /Ready today|Lessons to take|Practice to reach/);
});

test("'Has a date' opens the date, the level with the design's words and 'Put it first each day'; an undated goal shows none of them and has a Done button", () => {
  const html = page();
  const items = html.split('<li data-reorder-row="true" data-fold-group="goals" class="goal-item').slice(1);
  const [dated, undated] = items as [string, string];
  assert.match(dated, /<input type="checkbox" checked=""\/><span>Has a date<\/span>/);
  assert.match(dated, /type="date" min="2026-12-15" value="2027-01-14"/);
  assert.match(dated, /How well do you want to know it by the date\?/);
  for (const words of ["You&#x27;ll remember most of it on the day\\.", "You&#x27;ll remember nearly all of it\\.", "You&#x27;ll remember almost everything\\. This takes a lot more reviews\\."]) assert.match(dated, new RegExp(words));
  assert.match(dated, /<input type="radio" name="goal-\d+-level" checked="" value="strong"\/>/, "Strong is chosen");
  assert.match(dated, /Put it first each day/);
  assert.match(dated, /<input type="checkbox" checked=""\/><span>Put it first each day/, "put first is ticked");
  assert.ok(!/Done<\/button>/.test(dated), "a dated goal whose day is ahead has no Done button");

  assert.match(undated, /<input type="checkbox"\/><span>Has a date<\/span>/);
  assert.ok(!/How well do you want to know it/.test(undated) && !/Put it first each day/.test(undated));
  assert.match(undated, /Done<\/button>/);
});

test("no number shows beside a goal level or a priority until 'Show retention targets' is on", () => {
  const off = page();
  assert.ok(!/%/.test(off), "no percentage anywhere");
  const on = page(undefined, { showTargets: true });
  for (const text of ["Good (85%)", "Strong (90%)", "Amazing (95%)", "High (90%)", "Medium (85%)", "Low (80%)", "Very Low (75%)"]) assert.ok(on.includes(text), text);
  assert.ok(on.includes("<option value=\"off\">Off</option>"), "Off has no number");
});

test("a goal whose day has passed says so and gets a Done button", () => {
  const html = page((db) => db.prepare("UPDATE goals SET due_date = '2026-12-10' WHERE position = 1").run());
  assert.match(html, /has passed, so it lifts nothing now\. Home asks what to do with it\./);
  const first = html.split('<li data-reorder-row="true" data-fold-group="goals" class="goal-item').slice(1)[0] as string;
  assert.match(first, /Done<\/button>/);
});

test("with no goals the page says each subject is scheduled by its priority alone; Past goals folds the finished ones, with their count", () => {
  const empty = page((db) => {
    db.prepare("DELETE FROM goal_subjects").run();
    db.prepare("DELETE FROM goals").run();
  });
  assert.match(empty, /No goals\. Each course is scheduled by its priority alone\./);
  assert.ok(!/Past goals/.test(empty));
  const withPast = page((db) => finishGoal(db, (db.prepare("SELECT id FROM goals ORDER BY position LIMIT 1").get() as { id: number }).id));
  assert.match(withPast, /<span class="fold-title">Past goals<\/span><span class="fold-meta">1 goal<\/span>/);
  assert.match(withPast, /aria-expanded="false"/, "folded");
});

test("subjects sit in groups from Max to Off, each subject with its priority picker; only a group with a subject shows", () => {
  const html = page((db) => {
    fixtureSubject(db, "ph", "medium");
    setSubjectPriority(db, "ph", "very_low");
    fixtureSubject(db, "ar", "medium");
    setSubjectPriority(db, "ar", "off");
  });
  // A group's heading is its name; the two groups that work differently explain themselves behind a question mark there.
  const groups = [...html.matchAll(/<div class="subject-group"><h3 class="tray-group-title with-tip">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(groups, ["High", "Medium", "Very Low", "Off"]);
  assert.match(html, /Asked only when everything else fits in the day\./);
  assert.match(html, /Nothing is scheduled\. The record is kept/);
  const picker = /<select id="priority-sd"[\s\S]*?<\/select>/.exec(html)?.[0] ?? "";
  assert.deepEqual([...picker.matchAll(/<option value="(\w+)"/g)].map((m) => m[1]), ["max", "high", "medium", "low", "very_low", "off"]);
  assert.match(picker, /<option value="high" selected="">High<\/option>/);
  // A group with one subject has nothing to drag.
  assert.match(html, /<button type="button" class="grip"[^>]*disabled=""/);
});

test("the daily review time is one number: the days' shared one, or, for days saved differently before, the one on the most days, the largest on a tie", () => {
  assert.equal(oneNumber([15, 15, 15, 15, 15, 15, 15]), 15);
  assert.equal(oneNumber([30, 30, 30, 0, 0, 45, 45]), 30);
  assert.equal(oneNumber([0, 0, 60, 60, 20, 20, 20]), 20);
  assert.equal(oneNumber([0, 0, 60, 60, 20, 20, 30]), 60, "a tie takes the largest of the tied numbers");
  assert.equal(oneNumber([10, 20, 30, 40, 50, 60, 70]), 70, "all different: every number is tied");
  assert.equal(oneNumber(null), null, "no minutes set yet");
});

// ---- Home's card after a goal's date (RD-55) ----------------------------------------------------------

const goal: AfterDateGoal = { id: 7, name: "Interviews", kind: "other", dueDate: "2027-01-14", subjects: [{ code: "cd", name: "Coding", priority: "high" }, { code: "sd", name: "System design", priority: "medium" }] };
const card = (props: Record<string, unknown> = {}): string =>
  r.html(createElement(GoalDateCard, { goal, today: "2027-01-15", showTargets: false, actions: { finish: none, setDate: none, setPriority: none }, onClose: none, ...props }));

test("the card says 'Goal: Interviews expired on <date>.' and offers Set new date, Retire goal and an X (the user, 2026-12-04)", () => {
  const html = card();
  // The date is written in the user's own language and order ("14 January 2027" or "January 14, 2027").
  assert.match(html, /Goal: Interviews expired on (14 January 2027|January 14, 2027)\./);
  assert.deepEqual([...html.matchAll(/<button type="button" class="quiet"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]), ["Set new date", "Retire goal"]);
  assert.match(html, /aria-label="Keep it with no date"/);
});

test("the banner is the line and its answers: no grey lead line and no link to the Goals page, whatever the kind", () => {
  for (const kind of ["exam", "interview", "other"]) {
    const html = card({ goal: { ...goal, kind } });
    assert.ok(!/extra reviews have stopped/.test(html), `${kind}: no lead line`);
    assert.ok(!/Open Goals and time/.test(html), `${kind}: no link`);
    assert.ok(!/<h2/.test(html), `${kind}: one line, not a card with a heading`);
    assert.equal((html.match(/<button/g) ?? []).length, 3, `${kind}: Set new date, Retire goal and the X`);
  }
});

test("after Retire goal the card offers to change its subjects' priorities, which stay as they were until changed", () => {
  const html = card({ startAt: { kind: "priorities", subjects: goal.subjects } });
  assert.match(html, /It moved to Past goals, and it no longer shapes new plans or lessons\. Its courses keep their priorities\./);
  assert.match(html, /<select id="after-priority-7-cd"[\s\S]*?<option value="high" selected="">High<\/option>/);
  assert.match(html, /<select id="after-priority-7-sd"[\s\S]*?<option value="medium" selected="">Medium<\/option>/);
  assert.match(html, /Keep them as they are/);
  assert.match(card({ startAt: { kind: "priorities", subjects: [] } }), /It served no course, so there is nothing to change\./);
  assert.match(card({ startAt: { kind: "date" } }), /<input id="new-date-7" type="date" min="2027-01-15"/);
});

// ---- The goal ticks of a subject being added (RD-53) ---------------------------------------------------

const editor = (goals: Record<string, unknown> | undefined): string =>
  r.html(createElement(SubjectsEditor, { subjects: [{ code: "st", name: "Statistics", mode: "taught" }], onChange: none, saved: {}, items: [], ...(goals === undefined ? {} : { goals }) }));

test("a subject being added asks 'Which goals does this serve?' with none ticked; at the first run only when a goal has been typed", () => {
  const picker = { choices: [{ key: "1", text: "Pass the exam" }, { key: "2", text: "Read papers" }], ticked: {}, onTick: none };
  const html = editor(picker);
  assert.match(html, /Which goals does this serve\?/);
  assert.equal((html.match(/<input type="checkbox"\/>/g) ?? []).length, 2, "a tick for each goal, none ticked");
  assert.ok(!/New goal/.test(html), "no 'New goal' at the first run");
  assert.equal((editor({ ...picker, ticked: { st: ["2"] } }).match(/<input type="checkbox" checked=""\/>/g) ?? []).length, 1);
  // No goal typed: nothing is asked.
  assert.ok(!/Which goals/.test(editor({ ...picker, choices: [] })));
  assert.ok(!/Which goals/.test(editor(undefined)));
});

test("on Home the question ends with 'New goal', whose fields are the Goals page's, and is there even with no goals", () => {
  const picker = { choices: [], ticked: {}, onTick: none, newGoals: { drafts: {}, onChange: none, today: TODAY, showTargets: false } };
  assert.match(editor(picker), /Which goals does this serve\?[\s\S]*New goal<\/button>/);
  const withDraft = editor({ ...picker, newGoals: { ...picker.newGoals, drafts: { st: [{ name: "Understand p-values", description: "", dueDate: "2027-02-01", level: "good", putFirst: true }] } } });
  assert.match(withDraft, /New goal \(saved with this course\)/);
  assert.match(withDraft, /value="Understand p-values"/);
  assert.match(withDraft, /<span>Has a date<\/span>/);
  assert.match(withDraft, /checked="" value="good"/);
  assert.match(withDraft, /Put it first each day/);
});

// ---- The skip line on a note (RD-57) -------------------------------------------------------------------

test("the skip line names no target unless 'Show retention targets' is on, and says whether the goal's or the subject's is what it returns to", () => {
  const skip = { subjectName: "System Design", target: 0.79, normalTarget: 0.85, liftedByGoal: false };
  assert.equal(skipWords(skip, false), "You skipped this before, so it comes up less often than the rest of System Design.");
  assert.equal(skipWords(skip, true), "You skipped this before, so it comes up less often than the rest of System Design. Its target is 79%; the course's is 85%.");
  assert.match(skipWords({ ...skip, target: 0.84, normalTarget: 0.9, liftedByGoal: true }, true), /Its target is 84%; the goal's is 90%\./);
  const html = r.html(createElement(SkipLineView, { skip, showTargets: false, onBack: none }));
  assert.match(html, /Back to normal schedule<\/button>/);
});

// ---- Reordering ------------------------------------------------------------------------------------------

test("a row moves one place with the arrow keys, or next to the row it is dropped on", () => {
  const { moveBy, moveNear } = reorder;
  assert.deepEqual(moveBy([1, 2, 3], 2, -1), [2, 1, 3]);
  assert.deepEqual(moveBy([1, 2, 3], 2, 1), [1, 3, 2]);
  assert.deepEqual(moveBy([1, 2, 3], 1, -1), [1, 2, 3], "the top row cannot go higher");
  assert.deepEqual(moveBy([1, 2, 3], 3, 1), [1, 2, 3]);
  assert.deepEqual(moveNear([1, 2, 3, 4], 1, 3, false), [2, 1, 3, 4], "dropped above 3");
  assert.deepEqual(moveNear([1, 2, 3, 4], 1, 3, true), [2, 3, 1, 4], "dropped below 3");
  assert.deepEqual(moveNear([1, 2, 3, 4], 4, 1, false), [4, 1, 2, 3]);
  assert.deepEqual(moveNear([1, 2, 3], 2, 2, true), [1, 2, 3]);
});

test("adding a goal on the page needs nothing saved until the user presses Add this goal", () => {
  // The record itself: nothing but the typed goal is added, with its subjects.
  const s = tempStudy();
  try {
    fixtureSubject(s.db, "cd", "medium");
    const id = addGoal(s.db, { name: "Interviews", description: "", dueDate: "2027-01-14", level: "strong", putFirst: true, subjects: ["cd"] }, () => new Date(`${TODAY}T12:00:00Z`));
    assert.deepEqual(goalsPage(s.db, TODAY).goals.map((g) => [g.id, g.putFirst, g.subjects]), [[id, true, ["cd"]]]);
  } finally {
    s.dispose();
  }
});
