// The Goals page's record changes (milestone 2a, step 3): goals, subjects' priorities and ranks, the
// minutes for each weekday, the first run's and "Add a subject"'s goal ticks, the card after a goal's date, the
// skip line on a note, and "Show retention targets". Each change must reach the plan at the next opening (RD-17).
import { test } from "node:test";
import assert from "node:assert/strict";
import { addSubject, completeFirstRun, learnerContext } from "../src/core/learner.ts";
import { advancedOptions, setShowRetentionTargets } from "../src/core/options.ts";
import {
  addGoal,
  bringBackGoal,
  conceptSkip,
  finishGoal,
  GoalsRefused,
  goalsAfterDate,
  goalsPage,
  removeGoal,
  reorderGoals,
  reorderSubjects,
  setStudyMinutes,
  setStudyMinutesAll,
  setSubjectPriority,
  updateGoal,
} from "../src/core/review/goals.ts";
import { readGoals, readStudyTime } from "../src/core/review/inputs.ts";
import { dayPlanFor } from "../src/core/review/plan.ts";
import { skipConcept } from "../src/core/review/targets.ts";
import type { FirstRunInput, NewSubject } from "../src/shared/first-run.ts";
import { GOALS_MAX } from "../src/shared/input-caps.ts";
import { goalLevelLabel, priorityLabel } from "../src/shared/review.ts";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { goalLines } from "../src/core/librarian/sifting.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";
import { join } from "node:path";
import { addGoal as fixtureGoal, addSubject as fixtureSubject, sameMinutes, setMinutes, startConcept } from "./helpers/review-fixture.ts";

const NOW = () => new Date("2026-11-24T20:00:00Z");
const TODAY = "2026-12-15";
const algebra: NewSubject = { code: "la", name: "Linear algebra", mode: "taught" };
const history: NewSubject = { code: "his", name: "History", mode: "course" };
const firstRun = (patch: Partial<FirstRunInput> = {}): FirstRunInput => ({ aboutMe: "", goals: [], subjects: [algebra, history], ...patch });
const linksOf = (db: ReturnType<typeof tempStudy>["db"]): string[] =>
  (db.prepare("SELECT g.name AS goal, gs.subject_code AS subject FROM goal_subjects gs JOIN goals g ON g.id = gs.goal_id ORDER BY g.position, gs.subject_code").all() as { goal: string; subject: string }[]).map((r) => `${r.goal}>${r.subject}`);
const refused = (run: () => unknown, pattern: RegExp): void => assert.throws(run, (e) => e instanceof GoalsRefused && pattern.test(e.message));

// ---- The first run and "Add a subject" (RD-53) ------------------------------------------------------

test("the first run needs no goal; a goal serves only the subjects the user ticked for it, and each subject starts with the priority Medium", () => {
  const s = tempStudy();
  try {
    completeFirstRun(s.db, firstRun(), NOW);
    assert.deepEqual(learnerContext(s.db)?.goals, [], "zero goals is allowed");
    assert.deepEqual(linksOf(s.db), []);
  } finally {
    s.dispose();
  }

  const t = tempStudy();
  try {
    completeFirstRun(t.db, firstRun({ goals: [{ name: "Pass the exam", dueDate: "2027-01-10", subjects: ["la"] }, { name: "Read for fun", dueDate: "", subjects: [] }, { name: "Both", dueDate: "", subjects: ["his", "la"] }] }), NOW);
    assert.deepEqual(linksOf(t.db), ["Pass the exam>la", "Both>his", "Both>la"], "ticks only: no goal is linked to a subject nobody ticked it for");
    const page = goalsPage(t.db, "2026-11-24");
    assert.deepEqual(page.goals.map((g) => [g.name, g.dueDate, g.level, g.putFirst]), [["Pass the exam", "2027-01-10", "strong", false], ["Read for fun", null, "strong", false], ["Both", null, "strong", false]]);
    assert.deepEqual(page.subjects.map((x) => [x.code, x.priority]), [["la", "medium"], ["his", "medium"]]);
  } finally {
    t.dispose();
  }
});

test("the first run refuses a goal that names a subject that is not in its list", () => {
  const s = tempStudy();
  try {
    assert.throws(() => completeFirstRun(s.db, firstRun({ goals: [{ name: "g", dueDate: "", subjects: ["zz"] }] }), NOW), /not in your list/);
  } finally {
    s.dispose();
  }
});

test("'Add a subject' links the goals the user ticked, none by default, and saves a 'New goal' only together with the subject", () => {
  const s = tempStudy();
  try {
    completeFirstRun(s.db, firstRun({ subjects: [algebra], goals: [{ name: "Pass the exam", dueDate: "", subjects: ["la"] }, { name: "Read for fun", dueDate: "", subjects: [] }] }), NOW);
    const [pass, fun] = goalsPage(s.db, "2026-11-24").goals.map((g) => g.id) as [number, number];

    addSubject(s.db, history, undefined, NOW);
    assert.deepEqual(linksOf(s.db), ["Pass the exam>la"], "nothing ticked: the new subject serves no goal");

    const stats: NewSubject = { code: "st", name: "Statistics", mode: "taught" };
    addSubject(s.db, stats, { goalIds: [fun], newGoals: [{ name: "Understand p-values", description: "", dueDate: "2027-02-01", level: "good", putFirst: true }] }, NOW);
    assert.deepEqual(linksOf(s.db), ["Pass the exam>la", "Read for fun>st", "Understand p-values>st"]);
    const made = goalsPage(s.db, "2026-11-24").goals.find((g) => g.name === "Understand p-values");
    assert.deepEqual([made?.dueDate, made?.level, made?.putFirst], ["2027-02-01", "good", true]);

    // A refused subject saves no goal: the same name again, with a new goal.
    const before = goalsPage(s.db, "2026-11-24").goals.length;
    assert.throws(() => addSubject(s.db, { ...stats, code: "stx" }, { goalIds: [], newGoals: [{ name: "Never saved", description: "", dueDate: null, level: "strong", putFirst: false }] }, NOW), /already have a course/);
    assert.equal(goalsPage(s.db, "2026-11-24").goals.length, before);
    // A new goal with no words, a past date or a goal ticked that is gone is refused, and the subject is not saved.
    assert.throws(() => addSubject(s.db, { code: "ph", name: "Physics", mode: "taught" }, { goalIds: [], newGoals: [{ name: "  ", description: "", dueDate: null, level: "strong", putFirst: false }] }, NOW), /needs a name/);
    assert.throws(() => addSubject(s.db, { code: "ph", name: "Physics", mode: "taught" }, { goalIds: [], newGoals: [{ name: "x", description: "", dueDate: "2026-11-01", level: "strong", putFirst: false }] }, NOW), /passed/);
    assert.throws(() => addSubject(s.db, { code: "ph", name: "Physics", mode: "taught" }, { goalIds: [pass + 99], newGoals: [] }, NOW), /not there any more/);
    assert.equal(s.db.prepare("SELECT 1 FROM subjects WHERE code = 'ph'").get(), undefined);
  } finally {
    s.dispose();
  }
});

// ---- Goals ---------------------------------------------------------------------------------------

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
    const first = addGoal(s.db, { name: "  Interviews  ", description: "", dueDate: "2027-01-14", level: "strong", putFirst: false, subjects: ["cd", "sd", "cd"] }, clock);
    const second = addGoal(s.db, { name: "Read papers", description: "", dueDate: null, level: "strong", putFirst: false, subjects: [] }, clock);
    const page = goalsPage(s.db, TODAY);
    assert.deepEqual(page.goals.map((g) => [g.id, g.name, g.subjects.sort(), g.passed]), [[first, "Interviews", ["cd", "sd"], false], [second, "Read papers", [], false]]);

    refused(() => addGoal(s.db, { name: " ", description: "", dueDate: null, level: "good", putFirst: false, subjects: [] }, clock), /needs a name/);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: "2026-12-14", level: "good", putFirst: false, subjects: [] }, clock), /already passed/);
    addGoal(s.db, { name: "Today is fine", description: "", dueDate: TODAY, level: "good", putFirst: false, subjects: [] }, clock);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: "soon", level: "good", putFirst: false, subjects: [] }, clock), /real date/);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: null, level: "huge" as never, putFirst: false, subjects: [] }, clock), /how well/);
    refused(() => addGoal(s.db, { name: "x", description: "", dueDate: null, level: "good", putFirst: false, subjects: ["nope"] }, clock), /not in your list/);
    refused(() => addGoal(s.db, { name: "x".repeat(501), description: "", dueDate: null, level: "good", putFirst: false, subjects: [] }, clock), /name can have at most 500/);
    refused(() => addGoal(s.db, { name: "x", description: "y".repeat(501), dueDate: null, level: "good", putFirst: false, subjects: [] }, clock), /description can have at most 500/);
  } finally {
    s.dispose();
  }
});

test("a goal can be changed part by part; a date that has already passed may stay while other parts change, but a past date cannot be picked", () => {
  const s = twoSubjects();
  try {
    const clock = clockOf(TODAY);
    const id = fixtureGoal(s.db, { dueDate: "2026-12-01", level: "good", subjects: ["cd"] });
    updateGoal(s.db, id, { name: "New words", description: "", level: "amazing", putFirst: true, subjects: ["sd"] }, clock);
    const g = goalsPage(s.db, TODAY).goals[0];
    assert.deepEqual([g?.name, g?.dueDate, g?.level, g?.putFirst, g?.subjects, g?.passed], ["New words", "2026-12-01", "amazing", true, ["sd"], true]);
    refused(() => updateGoal(s.db, id, { dueDate: "2026-12-10" }, clock), /already passed/);
    updateGoal(s.db, id, { dueDate: "2027-03-01" }, clock);
    updateGoal(s.db, id, { dueDate: null }, clock);
    assert.equal(goalsPage(s.db, TODAY).goals[0]?.dueDate, null);
    refused(() => updateGoal(s.db, id, { name: "" }, clock), /needs a name/);
    refused(() => updateGoal(s.db, 999, { name: "x" }, clock), /not there any more/);
    assert.equal(goalsPage(s.db, TODAY).goals[0]?.name, "New words", "a refused change leaves the goal as it was");
  } finally {
    s.dispose();
  }
});

test("goals are removed (the last one too), reordered by naming every goal, marked Done and brought back at the end", () => {
  const s = twoSubjects();
  try {
    const [a, b, c] = [fixtureGoal(s.db, { dueDate: null, text: "A" }), fixtureGoal(s.db, { dueDate: null, text: "B" }), fixtureGoal(s.db, { dueDate: null, text: "C" })] as [number, number, number];
    const order = (): string[] => goalsPage(s.db, TODAY).goals.map((g) => g.name);
    reorderGoals(s.db, [c, a, b]);
    assert.deepEqual(order(), ["C", "A", "B"]);
    refused(() => reorderGoals(s.db, [a, b]), /changed under you/);
    refused(() => reorderGoals(s.db, [a, a, b]), /changed under you/);

    finishGoal(s.db, a, clockOf(TODAY));
    assert.deepEqual(order(), ["C", "B"]);
    assert.deepEqual(goalsPage(s.db, TODAY).pastGoals.map((g) => g.name), ["A"]);
    reorderGoals(s.db, [b, c]);
    bringBackGoal(s.db, a);
    assert.deepEqual(order(), ["B", "C", "A"], "a goal brought back goes to the end");
    assert.deepEqual(goalsPage(s.db, TODAY).pastGoals, []);

    for (const id of [a, b, c]) removeGoal(s.db, id);
    assert.deepEqual(goalsPage(s.db, TODAY).goals, [], "zero goals is allowed");
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get()?.["n"], 0, "its subject links go with it");
    refused(() => removeGoal(s.db, a), /not there any more/);
  } finally {
    s.dispose();
  }
});

test("there can be at most GOALS_MAX goals, a guard against a broken message", () => {
  const s = twoSubjects();
  try {
    for (let i = 0; i < GOALS_MAX; i++) addGoal(s.db, { name: `g${i}`, description: "", dueDate: null, level: "good", putFirst: false, subjects: [] }, clockOf(TODAY));
    refused(() => addGoal(s.db, { name: "one more", description: "", dueDate: null, level: "good", putFirst: false, subjects: [] }, clockOf(TODAY)), /at most 30 goals/);
  } finally {
    s.dispose();
  }
});

test("a Done goal no longer shapes plans or lessons: the learner's goals leave it out until it is brought back", () => {
  const s = tempStudy();
  try {
    completeFirstRun(s.db, firstRun({ subjects: [algebra], goals: [{ name: "One", dueDate: "", subjects: [] }, { name: "Two", dueDate: "2027-01-01", subjects: ["la"] }] }), NOW);
    const [one, two] = goalsPage(s.db, "2026-11-24").goals.map((g) => g.id) as [number, number];
    finishGoal(s.db, two, NOW);
    assert.deepEqual(learnerContext(s.db)?.goals.map((g) => g.name), ["One"]);
    bringBackGoal(s.db, two);
    assert.deepEqual(learnerContext(s.db)?.goals.map((g) => g.name), ["One", "Two"]);
    assert.notEqual(one, two);
  } finally {
    s.dispose();
  }
});

// ---- The card after a goal's date (RD-55) ---------------------------------------------------------

test("the day after a dated goal's date it comes up with its subjects; Done, a new date and 'Keep it, no date' each answer it", () => {
  const s = twoSubjects();
  try {
    const clock = clockOf("2027-01-15");
    const id = fixtureGoal(s.db, { text: "Interviews", dueDate: "2027-01-14", level: "strong", subjects: ["cd"] });
    fixtureGoal(s.db, { text: "Later", dueDate: "2027-03-01" });
    fixtureGoal(s.db, { text: "No date", dueDate: null });
    assert.deepEqual(goalsAfterDate(s.db, "2027-01-14"), [], "on the day itself there is no card");
    const cards = goalsAfterDate(s.db, "2027-01-15");
    assert.deepEqual(cards.map((c) => [c.id, c.name, c.dueDate, c.subjects.map((x) => `${x.code}:${x.priority}`)]), [[id, "Interviews", "2027-01-14", ["cd:medium"]]]);

    refused(() => updateGoal(s.db, id, { dueDate: "2027-01-10" }, clock), /already passed/);
    updateGoal(s.db, id, { dueDate: "2027-03-01" }, clock);
    assert.deepEqual(goalsAfterDate(s.db, "2027-01-15"), [], "a new date answers it");
    s.db.prepare("UPDATE goals SET due_date = '2027-01-14' WHERE id = ?").run(id);
    assert.equal(goalsAfterDate(s.db, "2027-01-15").length, 1);
    updateGoal(s.db, id, { dueDate: null }, clock);
    assert.deepEqual(goalsAfterDate(s.db, "2027-01-15"), [], "'Keep it, no date' answers it");
    assert.equal(goalsPage(s.db, "2027-01-15").goals.some((g) => g.name === "Interviews"), true, "the goal stays on the page, undated");

    s.db.prepare("UPDATE goals SET due_date = '2027-01-14' WHERE id = ?").run(id);
    finishGoal(s.db, id, clock);
    assert.deepEqual(goalsAfterDate(s.db, "2027-01-15"), [], "Done answers it");
    assert.deepEqual(goalsPage(s.db, "2027-01-15").pastGoals.map((g) => g.name), ["Interviews"]);
    assert.deepEqual(goalsPage(s.db, "2027-01-15").subjects.map((x) => x.priority), ["medium", "medium"], "its subjects keep their priorities");
  } finally {
    s.dispose();
  }
});

// ---- Subjects: priority and rank (RD-8, RD-46) -----------------------------------------------------

test("subjects are listed from Max to Off with their rank inside each group; a priority change puts the subject at the end of its new group", () => {
  const s = tempStudy();
  try {
    for (const code of ["aa", "bb", "cc", "dd"]) fixtureSubject(s.db, code, "medium");
    const order = (): string[] => goalsPage(s.db, TODAY).subjects.map((x) => `${x.code}:${x.priority}`);
    assert.deepEqual(order(), ["aa:medium", "bb:medium", "cc:medium", "dd:medium"]);

    setSubjectPriority(s.db, "cc", "high");
    assert.deepEqual(order(), ["cc:high", "aa:medium", "bb:medium", "dd:medium"]);
    setSubjectPriority(s.db, "aa", "high");
    assert.deepEqual(order(), ["cc:high", "aa:high", "bb:medium", "dd:medium"], "joins the end of the High group");
    setSubjectPriority(s.db, "dd", "off");
    setSubjectPriority(s.db, "bb", "very_low");
    assert.deepEqual(order(), ["cc:high", "aa:high", "bb:very_low", "dd:off"]);
    // The stored ranks follow the list as shown, so a higher group ranks above a lower one.
    const ranks = (s.db.prepare("SELECT code, rank FROM subjects ORDER BY rank").all() as { code: string; rank: number }[]).map((r) => `${r.code}=${r.rank}`);
    assert.deepEqual(ranks, ["cc=1", "aa=2", "bb=3", "dd=4"]);

    reorderSubjects(s.db, "high", ["aa", "cc"]);
    assert.deepEqual(order(), ["aa:high", "cc:high", "bb:very_low", "dd:off"]);
    refused(() => reorderSubjects(s.db, "high", ["aa"]), /changed under you/);
    refused(() => reorderSubjects(s.db, "high", ["aa", "bb"]), /changed under you/);
    refused(() => setSubjectPriority(s.db, "aa", "urgent"), /six priorities/);
    refused(() => setSubjectPriority(s.db, "zz", "high"), /not there any more/);
  } finally {
    s.dispose();
  }
});

// ---- Daily study time (RD-13) --------------------------------------------------------------------------

test("minutes are set for one weekday at a time; the first one saved makes every other weekday 0, so Review has a plan", () => {
  const s = tempStudy();
  try {
    assert.equal(goalsPage(s.db, TODAY).minutes, null);
    setStudyMinutes(s.db, 1, 30);
    assert.deepEqual(readStudyTime(s.db), [0, 30, 0, 0, 0, 0, 0]);
    setStudyMinutes(s.db, 0, 45);
    setStudyMinutes(s.db, 1, 0);
    assert.deepEqual(goalsPage(s.db, TODAY).minutes, [45, 0, 0, 0, 0, 0, 0]);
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
    assert.deepEqual(goalsPage(s.db, TODAY).minutes, [0, 0, 0, 0, 0, 0, 0]);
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

test("the next Review opening plans again after each change the Goals page makes (RD-17)", () => {
  const { s, deps, goal } = planned();
  try {
    const planId = (): number => (dayPlanFor(deps, TODAY) as { planId: number }).planId;
    let last = planId();
    assert.equal(planId(), last, "nothing changed: the same plan");
    const changes: [string, () => void][] = [
      ["a goal's level", () => updateGoal(s.db, goal, { level: "amazing" }, deps.clock)],
      ["a goal's date", () => updateGoal(s.db, goal, { dueDate: "2027-02-01" }, deps.clock)],
      ["put it first", () => updateGoal(s.db, goal, { putFirst: true }, deps.clock)],
      ["a goal's subjects", () => updateGoal(s.db, goal, { subjects: ["cd", "sd"] }, deps.clock)],
      ["a new goal", () => void addGoal(s.db, { name: "More", description: "", dueDate: "2027-05-01", level: "strong", putFirst: false, subjects: ["sd"] }, deps.clock)],
      ["a goal marked Done", () => finishGoal(s.db, goal, deps.clock)],
      ["a goal brought back", () => bringBackGoal(s.db, goal)],
      ["a goal removed", () => removeGoal(s.db, goal)],
      ["a subject's priority", () => setSubjectPriority(s.db, "sd", "high")],
      ["a subject moved back to Medium", () => setSubjectPriority(s.db, "sd", "medium")],
      ["a subject's rank", () => reorderSubjects(s.db, "medium", ["sd", "cd"])],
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

test("two dated goals on one subject: the strictest level applies and put-first holds if any running goal has it; a goal whose day has passed counts for neither (RD-54)", () => {
  const { s, deps } = planned();
  try {
    const trace = (code: string) => (dayPlanFor(deps, TODAY) as { plan: { trace: { noteId: string; target: number; part: string }[] } }).plan.trace.filter((t) => t.noteId.startsWith(code));
    // Alone, the Good goal holds cd to 0.85 (Medium's own).
    assert.deepEqual([...new Set(trace("cd").map((t) => t.target))], [0.85]);
    addGoal(s.db, { name: "Strict", description: "", dueDate: "2027-01-20", level: "amazing", putFirst: true, subjects: ["cd"] }, deps.clock);
    assert.deepEqual([...new Set(trace("cd").map((t) => t.target))], [0.95], "the highest level among the goals covering it");
    assert.ok(trace("cd").every((t) => t.part === "put_first"), "put first because one of the goals says so");
    assert.ok(trace("sd").every((t) => t.part === "rest" && t.target === 0.85), "a subject neither goal covers is unaffected");
    // From the day after the strict goal's date its level and put-first stop, and the other goal stays.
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
    setSubjectPriority(s.db, "cd", "off");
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

test("a goal's description is kept and changed on its own, and a model is told the name, then the description when there is one", () => {
  const s = twoSubjects();
  try {
    const clock = clockOf(TODAY);
    const id = addGoal(s.db, { name: "Test 2", description: "  Search and sorting  ", dueDate: null, level: "good", putFirst: false, subjects: ["cd"] }, clock);
    assert.deepEqual(goalsPage(s.db, TODAY).goals.map((g) => [g.name, g.description]), [["Test 2", "Search and sorting"]]);
    updateGoal(s.db, id, { name: "Test 2 (arrays)" }, clock);
    assert.deepEqual(goalsPage(s.db, TODAY).goals.map((g) => [g.name, g.description]), [["Test 2 (arrays)", "Search and sorting"]], "a change to the name leaves the description");
    assert.equal(goalLines(readGoals(s.db), TODAY)[1], "1. Test 2 (arrays): Search and sorting");
    updateGoal(s.db, id, { description: "" }, clock);
    assert.equal(goalLines(readGoals(s.db), TODAY)[1], "1. Test 2 (arrays)", "no description, nothing added");
  } finally {
    s.dispose();
  }
});
