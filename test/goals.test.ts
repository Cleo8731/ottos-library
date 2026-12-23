// What the user changes that Review plans from (src/core/review/goals.ts): what they prepare for, the courses' priorities and ranks, the
// minutes for each weekday, the schedules whose day has passed, the skip line on a note, and "Show retention targets". Each change must
// reach the plan at the next opening (RD-17).
import { test } from "node:test";
import assert from "node:assert/strict";
import { addSubject, completeFirstRun } from "../src/core/learner.ts";
import { advancedOptions, setShowRetentionTargets } from "../src/core/options.ts";
import {
  addGoal,
  bringBackGoal,
  conceptSkip,
  finishGoal,
  GoalsRefused,
  passedSchedules,
  removeGoal,
  reviewSettings,
  setCoursePriorities,
  setStudyMinutes,
  setStudyMinutesAll,
  updateGoal,
} from "../src/core/review/goals.ts";
import { readGoals, readStudyTime } from "../src/core/review/inputs.ts";
import { dayPlanFor } from "../src/core/review/plan.ts";
import { skipConcept } from "../src/core/review/targets.ts";
import type { FirstRunInput, NewSubject } from "../src/shared/first-run.ts";
import { GOALS_MAX } from "../src/shared/input-caps.ts";
import { goalLevelLabel, priorityLabel, type Priority } from "../src/shared/review.ts";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";
import { join } from "node:path";
import { addGoal as fixtureGoal, addSubject as fixtureSubject, sameMinutes, setMinutes, startConcept } from "./helpers/review-fixture.ts";

const NOW = () => new Date("2026-11-24T20:00:00Z");
const TODAY = "2026-12-15";
const algebra: NewSubject = { code: "la", name: "Linear algebra", mode: "taught" };
const history: NewSubject = { code: "his", name: "History", mode: "course" };
const firstRun = (patch: Partial<FirstRunInput> = {}): FirstRunInput => ({ background: { known: "", style: "", toward: "" }, goals: [], subjects: [algebra, history], ...patch });
const linksOf = (db: ReturnType<typeof tempStudy>["db"]): string[] =>
  (db.prepare("SELECT g.name AS goal, gs.subject_code AS subject FROM goal_subjects gs JOIN goals g ON g.id = gs.goal_id ORDER BY g.position, gs.subject_code").all() as { goal: string; subject: string }[]).map((r) => `${r.goal}>${r.subject}`);
/** What the user prepares for and has not ended, in its order. */
const openGoals = (db: ReturnType<typeof tempStudy>["db"]) => readGoals(db).filter((g) => !g.done);
/** One course moved to a priority, as Review's settings send it: every course, the moved one at the end of its new group. */
function setPriority(db: ReturnType<typeof tempStudy>["db"], code: string, priority: Priority): void {
  const now = reviewSettings(db).subjects;
  setCoursePriorities(db, [...now.filter((c) => c.code !== code), { code, priority }]);
}
const refused = (run: () => unknown, pattern: RegExp): void => assert.throws(run, (e) => e instanceof GoalsRefused && pattern.test(e.message));

// ---- The first run and "Add a subject" (RD-53) ------------------------------------------------------

test("the first run needs nothing to prepare for; what is given is for the subjects it names only, and each subject starts with the priority Medium", () => {
  const s = tempStudy();
  try {
    completeFirstRun(s.db, firstRun(), NOW);
    assert.deepEqual(readGoals(s.db), [], "nothing to prepare for is allowed");
    assert.deepEqual(linksOf(s.db), []);
  } finally {
    s.dispose();
  }

  const t = tempStudy();
  try {
    completeFirstRun(t.db, firstRun({ goals: [{ name: "Pass the exam", dueDate: "2027-01-10", subjects: ["la"] }, { name: "Read for fun", dueDate: "", subjects: [] }, { name: "Both", dueDate: "", subjects: ["his", "la"] }] }), NOW);
    assert.deepEqual(linksOf(t.db), ["Pass the exam>la", "Both>his", "Both>la"], "only the subjects each names");
    assert.deepEqual(readGoals(t.db).map((g) => [g.name, g.dueDate, g.level]), [["Pass the exam", "2027-01-10", "strong"], ["Read for fun", null, "strong"], ["Both", null, "strong"]]);
    assert.deepEqual(reviewSettings(t.db).subjects.map((x) => [x.code, x.priority]), [["la", "medium"], ["his", "medium"]]);
  } finally {
    t.dispose();
  }
});

test("the first run refuses something to prepare for that names a subject that is not in its list", () => {
  const s = tempStudy();
  try {
    assert.throws(() => completeFirstRun(s.db, firstRun({ goals: [{ name: "g", dueDate: "", subjects: ["zz"] }] }), NOW), /not in your list/);
  } finally {
    s.dispose();
  }
});

test("a new course is saved together with what the user prepares for in it, or not at all", () => {
  const s = tempStudy();
  try {
    completeFirstRun(s.db, firstRun({ subjects: [algebra], goals: [{ name: "Pass the exam", dueDate: "", subjects: ["la"] }, { name: "Read for fun", dueDate: "", subjects: [] }] }), NOW);

    addSubject(s.db, history, undefined, NOW);
    assert.deepEqual(linksOf(s.db), ["Pass the exam>la"], "nothing written for it: the new course has none");

    const stats: NewSubject = { code: "st", name: "Statistics", mode: "taught" };
    addSubject(s.db, stats, [{ name: "Understand p-values", description: "", dueDate: "2027-02-01", level: "good" }], NOW);
    assert.deepEqual(linksOf(s.db), ["Pass the exam>la", "Understand p-values>st"]);
    const made = readGoals(s.db).find((g) => g.name === "Understand p-values");
    assert.deepEqual([made?.dueDate, made?.level], ["2027-02-01", "good"]);

    // A refused course saves nothing of it: the same name again.
    const before = readGoals(s.db).length;
    assert.throws(() => addSubject(s.db, { ...stats, code: "stx" }, [{ name: "Never saved", description: "", dueDate: null, level: "strong" }], NOW), /already have a course/);
    assert.equal(readGoals(s.db).length, before);
    // One with no name or a past date is refused, and the course is not saved.
    assert.throws(() => addSubject(s.db, { code: "ph", name: "Physics", mode: "taught" }, [{ name: "  ", description: "", dueDate: null, level: "strong" }], NOW), /needs a name/);
    assert.throws(() => addSubject(s.db, { code: "ph", name: "Physics", mode: "taught" }, [{ name: "x", description: "", dueDate: "2026-11-01", level: "strong" }], NOW), /passed/);
    assert.equal(s.db.prepare("SELECT 1 FROM subjects WHERE code = 'ph'").get(), undefined);
  } finally {
    s.dispose();
  }
});

// ---- What the user prepares for ---------------------------------------------------------------------------------------

function twoSubjects() {
  const s = tempStudy();
  fixtureSubject(s.db, "cd", "medium");
  fixtureSubject(s.db, "sd", "medium");
  return s;
}
const clockOf = (day: string) => () => new Date(`${day}T12:00:00Z`);

test("a goal is added at the end with its subjects; it needs words, a real date that is not past, and subjects that exist", () => {
  const s = twoSubjects();
  try {
    const clock = clockOf(TODAY);
    const first = addGoal(s.db, { name: "  Interviews  ", description: "", dueDate: "2027-01-14", level: "strong", subjects: ["cd", "sd", "cd"] }, clock);
    const second = addGoal(s.db, { name: "Read papers", description: "", dueDate: null, level: "strong", subjects: [] }, clock);
    assert.deepEqual(readGoals(s.db).map((g) => [g.id, g.name, [...g.subjects].sort()]), [[first, "Interviews", ["cd", "sd"]], [second, "Read papers", []]]);

    refused(() => addGoal(s.db, { name: " ", description: "", dueDate: null, level: "good", subjects: [] }, clock), /needs a name/);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: "2026-12-14", level: "good", subjects: [] }, clock), /already passed/);
    addGoal(s.db, { name: "Today is fine", description: "", dueDate: TODAY, level: "good", subjects: [] }, clock);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: "soon", level: "good", subjects: [] }, clock), /real date/);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: null, level: "huge" as never, subjects: [] }, clock), /how well/);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: null, level: "good", subjects: ["nope"] }, clock), /not in your list/);
    refused(() => addGoal(s.db, { name: "x".repeat(501), description: "", dueDate: null, level: "good", subjects: [] }, clock), /name can have at most 500/);
    refused(() => addGoal(s.db, { name: "x", description: "y".repeat(3001), dueDate: null, level: "good", subjects: [] }, clock), /covers can have at most 3,000/);
  } finally {
    s.dispose();
  }
});

test("a goal can be changed part by part; a date that has already passed may stay while other parts change, but a past date cannot be picked", () => {
  const s = twoSubjects();
  try {
    const clock = clockOf(TODAY);
    const id = fixtureGoal(s.db, { dueDate: "2026-12-01", level: "good", subjects: ["cd"] });
    updateGoal(s.db, id, { name: "New words", description: "", level: "amazing", subjects: ["sd"] }, clock);
    const g = readGoals(s.db)[0];
    assert.deepEqual([g?.name, g?.dueDate, g?.level, g?.subjects], ["New words", "2026-12-01", "amazing", ["sd"]]);
    refused(() => updateGoal(s.db, id, { dueDate: "2026-12-10" }, clock), /already passed/);
    updateGoal(s.db, id, { dueDate: "2027-03-01" }, clock);
    updateGoal(s.db, id, { dueDate: null }, clock);
    assert.equal(readGoals(s.db)[0]?.dueDate, null);
    refused(() => updateGoal(s.db, id, { name: "" }, clock), /needs a name/);
    refused(() => updateGoal(s.db, 999, { name: "x" }, clock), /not there any more/);
    assert.equal(readGoals(s.db)[0]?.name, "New words", "a refused change leaves it as it was");
  } finally {
    s.dispose();
  }
});

test("goals are removed (the last one too), marked Done and brought back at the end", () => {
  const s = twoSubjects();
  try {
    const [a, b, c] = [fixtureGoal(s.db, { dueDate: null, text: "A" }), fixtureGoal(s.db, { dueDate: null, text: "B" }), fixtureGoal(s.db, { dueDate: null, text: "C" })] as [number, number, number];
    const order = (): string[] => openGoals(s.db).map((g) => g.name);
    finishGoal(s.db, a, clockOf(TODAY));
    assert.deepEqual(order(), ["B", "C"]);
    bringBackGoal(s.db, a);
    assert.deepEqual(order(), ["B", "C", "A"], "a goal brought back goes to the end");

    for (const id of [a, b, c]) removeGoal(s.db, id);
    assert.deepEqual(readGoals(s.db), [], "none is allowed");
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get()?.["n"], 0, "its subject links go with it");
    refused(() => removeGoal(s.db, a), /not there any more/);
  } finally {
    s.dispose();
  }
});

test("at most GOALS_MAX schedules run at once, a guard against a broken message; one that is ended or whose day has passed does not count", () => {
  const s = twoSubjects();
  try {
    for (let i = 0; i < GOALS_MAX; i++) addGoal(s.db, { name: `g${i}`, description: "", dueDate: null, level: "good", subjects: [] }, clockOf(TODAY));
    refused(() => addGoal(s.db, { name: "one more", description: "", dueDate: null, level: "good", subjects: [] }, clockOf(TODAY)), /at most 30 schedules at once/);
    finishGoal(s.db, readGoals(s.db)[0]?.id ?? 0, clockOf(TODAY));
    s.db.prepare("UPDATE goals SET due_date = '2026-12-01' WHERE id = ?").run(readGoals(s.db)[1]?.id ?? 0);
    addGoal(s.db, { name: "one more", description: "", dueDate: null, level: "good", subjects: [] }, clockOf(TODAY));
    addGoal(s.db, { name: "another", description: "", dueDate: null, level: "good", subjects: [] }, clockOf(TODAY));
    refused(() => addGoal(s.db, { name: "too many", description: "", dueDate: null, level: "good", subjects: [] }, clockOf(TODAY)), /at most 30/);
  } finally {
    s.dispose();
  }
});

// ---- A schedule whose day has passed (RD-55) ---------------------------------------------------------

test("the day after a schedule's day it comes up; a new date and ending it each answer it", () => {
  const s = twoSubjects();
  try {
    const clock = clockOf("2027-01-15");
    const id = fixtureGoal(s.db, { text: "Interviews", dueDate: "2027-01-14", level: "strong", subjects: ["cd"] });
    fixtureGoal(s.db, { text: "Later", dueDate: "2027-03-01" });
    fixtureGoal(s.db, { text: "No date", dueDate: null });
    assert.deepEqual(passedSchedules(s.db, "2027-01-14"), [], "on the day itself nothing is asked");
    assert.deepEqual(passedSchedules(s.db, "2027-01-15"), [{ goalId: id, name: "Interviews", dueDate: "2027-01-14" }]);

    refused(() => updateGoal(s.db, id, { dueDate: "2027-01-10" }, clock), /already passed/);
    updateGoal(s.db, id, { dueDate: "2027-03-01" }, clock);
    assert.deepEqual(passedSchedules(s.db, "2027-01-15"), [], "a new date answers it");
    s.db.prepare("UPDATE goals SET due_date = '2027-01-14' WHERE id = ?").run(id);
    assert.equal(passedSchedules(s.db, "2027-01-15").length, 1);
    finishGoal(s.db, id, clock);
    assert.deepEqual(passedSchedules(s.db, "2027-01-15"), [], "ending it answers it");
    assert.deepEqual(reviewSettings(s.db).subjects.map((x) => x.priority), ["medium", "medium"], "its subjects keep their priorities");
  } finally {
    s.dispose();
  }
});

// ---- Subjects: priority and rank (RD-8, RD-46) -----------------------------------------------------

test("courses are listed from Max to Off with their rank inside each group, and Review's settings save the whole list in one go", () => {
  const s = tempStudy();
  try {
    for (const code of ["aa", "bb", "cc", "dd"]) fixtureSubject(s.db, code, "medium");
    const order = (): string[] => reviewSettings(s.db).subjects.map((x) => `${x.code}:${x.priority}`);
    assert.deepEqual(order(), ["aa:medium", "bb:medium", "cc:medium", "dd:medium"]);

    setPriority(s.db, "cc", "high");
    assert.deepEqual(order(), ["cc:high", "aa:medium", "bb:medium", "dd:medium"]);
    setPriority(s.db, "aa", "high");
    assert.deepEqual(order(), ["cc:high", "aa:high", "bb:medium", "dd:medium"], "joins the end of the High group");
    setPriority(s.db, "dd", "off");
    setPriority(s.db, "bb", "very_low");
    assert.deepEqual(order(), ["cc:high", "aa:high", "bb:very_low", "dd:off"]);
    // The stored ranks follow the list as shown, so a higher group ranks above a lower one.
    const ranks = (s.db.prepare("SELECT code, rank FROM subjects ORDER BY rank").all() as { code: string; rank: number }[]).map((r) => `${r.code}=${r.rank}`);
    assert.deepEqual(ranks, ["cc=1", "aa=2", "bb=3", "dd=4"]);

    const list = [["aa", "high"], ["cc", "high"], ["bb", "very_low"], ["dd", "off"]].map(([code, priority]) => ({ code, priority }));
    setCoursePriorities(s.db, list);
    assert.deepEqual(order(), ["aa:high", "cc:high", "bb:very_low", "dd:off"]);
    refused(() => setCoursePriorities(s.db, list.slice(1)), /changed under you/);
    refused(() => setCoursePriorities(s.db, [...list.slice(1), { code: "zz", priority: "high" }]), /changed under you/);
    refused(() => setCoursePriorities(s.db, [...list.slice(1), { code: "aa", priority: "urgent" }]), /six priorities/);
    assert.deepEqual(order(), ["aa:high", "cc:high", "bb:very_low", "dd:off"], "a refused list changes nothing");
  } finally {
    s.dispose();
  }
});

// ---- Daily study time (RD-13) --------------------------------------------------------------------------

test("minutes are set for one weekday at a time; the first one saved makes every other weekday 0, so Review has a plan", () => {
  const s = tempStudy();
  try {
    assert.equal(reviewSettings(s.db).minutes, null);
    setStudyMinutes(s.db, 1, 30);
    assert.deepEqual(readStudyTime(s.db), [0, 30, 0, 0, 0, 0, 0]);
    setStudyMinutes(s.db, 0, 45);
    setStudyMinutes(s.db, 1, 0);
    assert.deepEqual(reviewSettings(s.db).minutes, [45, 0, 0, 0, 0, 0, 0]);
    refused(() => setStudyMinutes(s.db, 7, 10), /day of the week/);
    refused(() => setStudyMinutes(s.db, 1, -1), /whole number/);
    refused(() => setStudyMinutes(s.db, 1, 1.5), /whole number/);
    refused(() => setStudyMinutes(s.db, 1, 1441), /0 to 1,440/);
    refused(() => setStudyMinutes(s.db, 1, "30"), /whole number/);
  } finally {
    s.dispose();
  }
});

test("one call sets all seven weekdays at once, from nothing or over different days, and refuses bad minutes", () => {
  const s = tempStudy();
  try {
    setStudyMinutesAll(s.db, 25);
    assert.deepEqual(readStudyTime(s.db), [25, 25, 25, 25, 25, 25, 25]);
    setStudyMinutes(s.db, 3, 60);
    setStudyMinutesAll(s.db, 0);
    assert.deepEqual(reviewSettings(s.db).minutes, [0, 0, 0, 0, 0, 0, 0]);
    refused(() => setStudyMinutesAll(s.db, -1), /whole number/);
    refused(() => setStudyMinutesAll(s.db, 1.5), /whole number/);
    refused(() => setStudyMinutesAll(s.db, 1441), /0 to 1,440/);
    refused(() => setStudyMinutesAll(s.db, "30"), /whole number/);
    assert.deepEqual(readStudyTime(s.db), [0, 0, 0, 0, 0, 0, 0], "a refused call changes nothing");
  } finally {
    s.dispose();
  }
});

// ---- RD-17, RD-54: the plan sees each change ---------------------------------------------------------

function planned() {
  const s = tempStudy();
  fixtureSubject(s.db, "cd", "medium");
  fixtureSubject(s.db, "sd", "medium");
  for (const code of ["cd", "sd"]) for (let i = 1; i <= 3; i++) startConcept(s.db, `${code}-0${i}`, "2026-10-01", { subject: code, position: i });
  setMinutes(s.db, sameMinutes(10));
  const goal = fixtureGoal(s.db, { text: "Interviews", dueDate: "2027-01-14", level: "good", subjects: ["cd"] });
  const deps = { db: s.db, studyDir: s.dir, clock: clockOf(TODAY) };
  return { s, deps, goal };
}

test("the next Review opening plans again after each change that bears on it (RD-17)", () => {
  const { s, deps, goal } = planned();
  try {
    const planId = (): number => (dayPlanFor(deps, TODAY) as { planId: number }).planId;
    let last = planId();
    assert.equal(planId(), last, "nothing changed: the same plan");
    const changes: [string, () => void][] = [
      ["a goal's level", () => updateGoal(s.db, goal, { level: "amazing" }, deps.clock)],
      ["a goal's date", () => updateGoal(s.db, goal, { dueDate: "2027-02-01" }, deps.clock)],
      ["a goal's subjects", () => updateGoal(s.db, goal, { subjects: ["cd", "sd"] }, deps.clock)],
      ["a new goal", () => void addGoal(s.db, { name: "More", description: "", dueDate: "2027-05-01", level: "strong", subjects: ["sd"] }, deps.clock)],
      ["a goal marked Done", () => finishGoal(s.db, goal, deps.clock)],
      ["a goal brought back", () => bringBackGoal(s.db, goal)],
      ["a goal removed", () => removeGoal(s.db, goal)],
      ["a subject's priority", () => setPriority(s.db, "sd", "high")],
      ["a subject moved back to Medium", () => setPriority(s.db, "sd", "medium")],
      ["a subject's rank", () => setCoursePriorities(s.db, [{ code: "sd", priority: "medium" }, { code: "cd", priority: "medium" }])],
      ["today's minutes", () => setStudyMinutes(s.db, 2, 5)],
    ];
    for (const [what, change] of changes) {
      change();
      const now = planId();
      assert.notEqual(now, last, `${what} makes a new plan`);
      last = now;
    }
    // Another weekday's minutes are not part of today's plan.
    setStudyMinutes(s.db, 4, 5);
    assert.equal(planId(), last);
  } finally {
    s.dispose();
  }
});

test("two dated goals on one subject: the strictest level applies; one whose day has passed does not count (RD-54)", () => {
  const { s, deps } = planned();
  try {
    const trace = (code: string) => (dayPlanFor(deps, TODAY) as { plan: { trace: { noteId: string; target: number; part: string }[] } }).plan.trace.filter((t) => t.noteId.startsWith(code));
    // Alone, the Good goal holds cd to 0.85 (Medium's own).
    assert.deepEqual([...new Set(trace("cd").map((t) => t.target))], [0.85]);
    addGoal(s.db, { name: "Strict", description: "", dueDate: "2027-01-20", level: "amazing", subjects: ["cd"] }, deps.clock);
    assert.deepEqual([...new Set(trace("cd").map((t) => t.target))], [0.95], "the highest level among the goals covering it");
    assert.ok(trace("sd").every((t) => t.part === "rest" && t.target === 0.85), "a subject neither goal covers is unaffected");
    // From the day after the strict goal's date its level stops, and the other goal stays.
    const later = { ...deps, clock: clockOf("2027-01-21") };
    const after = (dayPlanFor(later, "2027-01-21") as { plan: { trace: { noteId: string; target: number; part: string }[] } }).plan.trace.filter((t) => t.noteId.startsWith("cd"));
    assert.deepEqual([...new Set(after.map((t) => t.target))], [0.85]);
    assert.ok(after.every((t) => t.part === "rest"));
  } finally {
    s.dispose();
  }
});

// ---- A skipped concept's note page (RD-57, Q-5) ----------------------------------------------------

test("a skipped concept shows its target now and what 'Back to normal' returns it to, lifted by a running dated goal; none without a skip", () => {
  const s = tempStudy();
  try {
    fixtureSubject(s.db, "cd", "medium");
    assert.equal(conceptSkip(s.db, "cd-01", TODAY), null, "no skip, no line");
    skipConcept(s.db, "cd-01", 0.85);
    skipConcept(s.db, "cd-01", 0.85);
    assert.deepEqual(conceptSkip(s.db, "cd-01", TODAY), { subjectName: "CD", target: 0.79, normalTarget: 0.85, liftedByGoal: false });
    fixtureGoal(s.db, { dueDate: "2027-01-14", level: "strong", subjects: ["cd"] });
    assert.deepEqual(conceptSkip(s.db, "cd-01", TODAY), { subjectName: "CD", target: 0.84, normalTarget: 0.9, liftedByGoal: true }, "two skips under a Strong goal: 0.84");
    assert.equal(conceptSkip(s.db, "cd-01", "2027-01-15")?.liftedByGoal, false, "the goal's day has passed");
    setPriority(s.db, "cd", "off");
    assert.equal(conceptSkip(s.db, "cd-01", TODAY), null, "an Off subject schedules nothing");
  } finally {
    s.dispose();
  }
});

// ---- Show retention targets (RD-56) ----------------------------------------------------------------

test("'Show retention targets' is off until turned on, and adds the number beside a goal level or a priority only then", () => {
  const s = tempStudy();
  try {
    assert.equal(advancedOptions(s.db).showRetentionTargets, false);
    assert.equal(setShowRetentionTargets(s.db, true).showRetentionTargets, true);
    assert.equal(advancedOptions(s.db).showRetentionTargets, true);
    assert.equal(setShowRetentionTargets(s.db, false).showRetentionTargets, false);
  } finally {
    s.dispose();
  }
  assert.deepEqual([goalLevelLabel("strong", false), goalLevelLabel("strong", true)], ["Strong", "Strong (90%)"]);
  assert.deepEqual([priorityLabel("high", false), priorityLabel("high", true)], ["High", "High (90%)"]);
  assert.deepEqual([priorityLabel("very_low", true), priorityLabel("off", true)], ["Very Low (75%)", "Off"], "Off has no target to show");
});

test("a goal made before names and descriptions keeps its words as its name, with an empty description", () => {
  const dir = tempStudyDir();
  try {
    const path = join(dir.dir, "study.db");
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version <= 29));
    old.prepare("INSERT INTO goals (position, text, due_date, created_at) VALUES (1, 'Test 2 on search and sorting', '2027-01-14', 'x')").run();
    old.close();
    const db = openDbFile(path, MIGRATIONS);
    assert.deepEqual(db.prepare("SELECT name, description FROM goals").all().map((r) => ({ ...r })), [{ name: "Test 2 on search and sorting", description: "" }]);
    db.close();
  } finally {
    dir.remove();
  }
});

test("goals from before become practice schedules or part of what the user wants from their courses", () => {
  const dir = tempStudyDir();
  try {
    const path = join(dir.dir, "study.db");
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version <= 73));
    old.prepare("INSERT INTO learner (id, about_me, created_at) VALUES (1, 'I know Python.', 'x')").run();
    const course = (code: string, purpose: string, plan: string): void => {
      old.prepare("INSERT INTO subjects (code, name, mode, position, rank, priority, purpose, created_at) VALUES (?, ?, 'taught', 1, 1, 'medium', ?, 'x')").run(code, code.toUpperCase(), purpose);
      old.prepare("INSERT INTO course_plans (subject_code, status) VALUES (?, ?)").run(code, plan);
    };
    course("cd", "I want to write clean code.", "approved");
    course("la", "", "approved");
    course("sd", "", "ready");
    const goal = (id: number, name: string, over: { description?: string; due?: string; kind: string; done?: boolean }, courses: string[]): void => {
      old.prepare("INSERT INTO goals (id, position, name, description, due_date, created_at, level, kind, done_at) VALUES (?, ?, ?, ?, ?, 'x', 'strong', ?, ?)").run(id, id, name, over.description ?? "", over.due ?? null, over.kind, over.done === true ? "x" : null);
      for (const c of courses) old.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, ?)").run(id, c);
    };
    goal(1, "Final exam", { description: "Every chapter.", due: "2027-01-14", kind: "exam" }, ["cd"]);
    goal(2, "Interviews", { kind: "interview" }, ["cd", "sd"]);
    goal(3, "Follow the proofs", { kind: "other" }, ["cd", "la"]);
    goal(4, "Know it by June", { due: "2027-06-01", kind: "other" }, ["la"]);
    goal(5, "An old one", { kind: "exam", done: true }, ["la"]);
    old.close();

    const db = openDbFile(path, MIGRATIONS);
    const schedules = db.prepare("SELECT goal_id, state FROM practice_schedules ORDER BY goal_id").all().map((r) => [r.goal_id, r.state]);
    assert.deepEqual(schedules, [[1, "look"], [2, "waiting"], [4, "look"]], "one whose course has no confirmed plan waits for it");
    assert.deepEqual(db.prepare("SELECT id FROM goals WHERE done_at IS NULL ORDER BY id").all().map((r) => r.id), [1, 2, 4]);
    const words = Object.fromEntries(db.prepare("SELECT code, purpose FROM subjects").all().map((r) => [r.code, r.purpose]));
    assert.deepEqual(words, {
      // The user's own words stay first, and an exam says nothing of what they want from the course.
      cd: "I want to write clean code.\nFollow the proofs",
      // A course with no words of its own was planned from all of its goals.
      la: "Follow the proofs\nKnow it by June",
      sd: "Interviews",
    });
    assert.deepEqual({ ...db.prepare("SELECT about_me, style, toward FROM learner").get() }, { about_me: "I know Python.", style: "", toward: "" });
    db.close();
  } finally {
    dir.remove();
  }
});

test("what a schedule covers is kept and changed on its own, apart from its name", () => {
  const s = twoSubjects();
  try {
    const clock = clockOf(TODAY);
    const id = addGoal(s.db, { name: "Test 2", description: "  Search and sorting  ", dueDate: null, level: "good", subjects: ["cd"] }, clock);
    const words = () => readGoals(s.db).map((g) => [g.name, g.description]);
    assert.deepEqual(words(), [["Test 2", "Search and sorting"]]);
    updateGoal(s.db, id, { name: "Test 2 (arrays)" }, clock);
    assert.deepEqual(words(), [["Test 2 (arrays)", "Search and sorting"]], "a change to the name leaves the description");
    updateGoal(s.db, id, { description: "" }, clock);
    assert.deepEqual(words(), [["Test 2 (arrays)", ""]]);
  } finally {
    s.dispose();
  }
});
