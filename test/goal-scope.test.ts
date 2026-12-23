// Practice, milestone 3 slice 7 (PD-40, PD-41, P-17, P-18): the kind and the scope of what the user prepares for (a goal in the code). The kind is a preset; the scope says which concepts of
// each subject a goal covers, and the one shared question "which goals cover this concept?" answers per concept for Review (the raise,
// "Ready today", a note's skip line) and for Practice (the upkeep target and the lists' tiers). "Describe it" is a fake
// model here: no real call is made.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { StudyDb } from "../src/core/db.ts";
import { courseSections } from "../src/core/librarian/sections.ts";
import { describeScope } from "../src/core/review/describe-scope.ts";
import { addGoal as addGoalCore, conceptSkip, passedSchedules, removeGoal, updateGoal } from "../src/core/review/goals.ts";
import { goalCovers, goalsCovering, readGoals } from "../src/core/review/inputs.ts";
import { dayPlanFor } from "../src/core/review/plan.ts";
import { goalProgress } from "../src/core/review/progress.ts";
import { loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { scopeReadProblems, scopeOfAnswer, type ScopeReadAnswer } from "../src/core/review/scope-reader.ts";
import { addDays } from "../src/core/review/days.ts";
import { learnerContext } from "../src/core/learner.ts";
import { wantsLines } from "../src/core/librarian/sifting.ts";
import { preparingWith } from "../src/core/practice/goal-scope.ts";
import { learnerLines, lessonLearner } from "../src/core/teach/learner-context.ts";
import { JOBS } from "../src/core/calls/jobs.ts";
import { entryTarget, loadTargetContext } from "../src/core/practice/targets.ts";
import { practicePage } from "../src/core/practice/lists.ts";
import { entryConceptKeys, nearestGoal } from "../src/core/practice/goal-scope.ts";
import { allEntries, insertEntry, patchEntry, replaceRungs } from "../src/core/practice/store.ts";
import { ALL_OF_IT, NOTHING_TICKED, chapterState, coveredKeysOf, scopeProblem, sectionState, tickChapter, tickConcept, tickSection, tidyScope, type ScopeSection, type SubjectScope } from "../src/shared/goal-scope.ts";
import { KIND_PRESETS } from "../src/shared/goals.ts";
import type { PlanConcept } from "../src/shared/courses.ts";
import type { Recipe } from "../src/shared/practice.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { practiceRig } from "./helpers/practice-fixture.ts";
import { addGoal, addSubject, sameMinutes, setMinutes, startConcept } from "./helpers/review-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const TODAY = "2026-12-01";
const clock = (day = TODAY) => () => new Date(`${day}T12:00:00Z`);

/**
 * A subject whose approved plan has these sections, each holding the given note numbers (cd-01, cd-02, ...). Every concept is started a long
 * time ago, so its due day and target are worked out; a concept's plan key is `k-<note id>` (the review fixture's).
 */
function courseOf(db: StudyDb, code: string, sections: Record<string, number[]>, priority: "low" | "medium" = "low"): void {
  addSubject(db, code, priority);
  const plan = { summary: "s", references: [], forwardLinks: [], sections: Object.entries(sections).map(([title, notes]) => ({ title, concepts: notes.map((n) => ({ key: `k-${code}-${String(n).padStart(2, "0")}` }) as PlanConcept) })) };
  db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits) VALUES (?, 'approved', ?, '{}')").run(code, JSON.stringify(plan));
  let position = 0;
  for (const notes of Object.values(sections)) for (const n of notes) startConcept(db, `${code}-${String(n).padStart(2, "0")}`, "2026-06-01", { subject: code, position: (position += 1) });
}
const key = (code: string, n: number): string => `k-${code}-${String(n).padStart(2, "0")}`;
const noteOf = (code: string, n: number): string => `${code}-${String(n).padStart(2, "0")}`;

/** The base target of each note, as Review works it out today. */
const targetsOf = (db: StudyDb, day = TODAY): Map<string, number> => new Map([...schedulesOf(loadScheduleContext(db, day, clock(day))).values()].map((c) => [c.noteId, c.baseTarget]));

// ---- The ticks themselves (PD-41) ----------------------------------------------------------------------

const SECTIONS: ScopeSection[] = [
  { title: "Basics", concepts: [{ key: "a", title: "A" }, { key: "b", title: "B" }, { key: "c", title: "C" }] },
  { title: "Patterns", concepts: [{ key: "d", title: "D" }, { key: "e", title: "E" }] },
];

test("a section ticked whole stays whole, a concept unticked inside it stays unticked, and a concept ticked alone covers only itself", () => {
  let scope = tickSection(SECTIONS, NOTHING_TICKED, "Basics", true);
  assert.deepEqual([...coveredKeysOf(SECTIONS, scope)].sort(), ["a", "b", "c"]);
  scope = tickConcept(SECTIONS, scope, "Basics", "b", false);
  assert.deepEqual(scope, { kind: "part", sections: ["Basics"], ticked: [], unticked: ["b"] }, "the section stays whole; B is unticked inside it");
  assert.equal(sectionState(scope, SECTIONS[0] as ScopeSection), "some");
  // A refine adds a concept to the section: it joins, and B stays out.
  const grown: ScopeSection[] = [{ title: "Basics", concepts: [...(SECTIONS[0] as ScopeSection).concepts, { key: "z", title: "Z" }] }, SECTIONS[1] as ScopeSection];
  assert.deepEqual([...coveredKeysOf(grown, scope)].sort(), ["a", "c", "z"]);
  // A concept of a section that is not whole is a tick of its own.
  scope = tickConcept(SECTIONS, scope, "Patterns", "d", true);
  assert.deepEqual([...coveredKeysOf(SECTIONS, scope)].sort(), ["a", "c", "d"]);
  // Ticking every concept of a section one by one makes it whole, so what a refine adds joins it; unticking every one of a whole section clears it.
  const every = tickConcept(SECTIONS, tickConcept(SECTIONS, NOTHING_TICKED, "Patterns", "d", true), "Patterns", "e", true);
  assert.deepEqual(every, { kind: "part", sections: ["Patterns"], ticked: [], unticked: [] });
  assert.deepEqual(tickConcept(SECTIONS, tickConcept(SECTIONS, tickSection(SECTIONS, NOTHING_TICKED, "Patterns", true), "Patterns", "d", false), "Patterns", "e", false), NOTHING_TICKED);
  assert.deepEqual(tidyScope(SECTIONS, { kind: "part", sections: ["Basics"], ticked: ["a", "d"], unticked: ["e"] }), { kind: "part", sections: ["Basics"], ticked: ["d"], unticked: [] }, "a tick inside a whole section and an untick outside one say nothing more");
  assert.equal(scopeProblem(SECTIONS, { kind: "part", sections: ["Nope"], ticked: [], unticked: [] }) !== null, true);
  assert.equal(scopeProblem(SECTIONS, { kind: "part", sections: [], ticked: ["nope"], unticked: [] }) !== null, true);
  assert.equal(scopeProblem(SECTIONS, { kind: "part", sections: ["Basics"], ticked: ["d"], unticked: ["b"] }), null);
});

// ---- A goal's kind (PD-40) -----------------------------------------------------------------------------

test("a chapter's box ticks each of its sections, and a goal's scope is still kept by section and concept", () => {
  const sections: ScopeSection[] = [
    { title: "Searching", chapter: "Arrays", concepts: [{ key: "a", title: "A" }, { key: "b", title: "B" }] },
    { title: "Hashing", chapter: "Arrays", concepts: [{ key: "c", title: "C" }] },
    { title: "Trees", chapter: null, concepts: [{ key: "d", title: "D" }] },
  ];
  const arrays = sections.slice(0, 2);
  assert.equal(chapterState(NOTHING_TICKED, arrays), "none");
  const ticked = tickChapter(sections, NOTHING_TICKED, arrays, true);
  assert.deepEqual([...ticked.sections].sort(), ["Hashing", "Searching"], "kept as the sections ticked whole");
  assert.equal(chapterState(ticked, arrays), "all");
  assert.deepEqual([...coveredKeysOf(sections, ticked)].sort(), ["a", "b", "c"]);
  const less = tickConcept(sections, ticked, "Searching", "a", false);
  assert.equal(chapterState(less, arrays), "some", "one concept unticked: the chapter's box shows a dash");
  const off = tickChapter(sections, less, arrays, false);
  assert.equal(chapterState(off, arrays), "none");
  assert.deepEqual(coveredKeysOf(sections, off), new Set());
});

test("each kind starts at Strong, and one made with no kind is Other", () => {
  assert.deepEqual((["exam", "interview", "other"] as const).map((k) => KIND_PRESETS[k].level), ["strong", "strong", "strong"]);
  const s = tempStudy();
  try {
    addSubject(s.db, "cd");
    const exam = addGoalCore(s.db, { name: "Pass it", description: "", dueDate: "2027-01-10", level: "strong", kind: "exam", subjects: ["cd"] }, clock());
    const plain = addGoalCore(s.db, { name: "Read for fun", description: "", dueDate: null, level: "strong", subjects: ["cd"] }, clock());
    assert.deepEqual(readGoals(s.db).map((g) => [g.id, g.kind]), [[exam, "exam"], [plain, "other"]], "a goal made with no kind is Other");
    updateGoal(s.db, plain, { kind: "interview", level: "good" }, clock());
    assert.deepEqual(readGoals(s.db).map((g) => [g.kind, g.level]), [["exam", "strong"], ["interview", "good"]]);
    assert.throws(() => updateGoal(s.db, plain, { kind: "party" as never }, clock()), /Exam, Interview or Other/);
  } finally {
    s.dispose();
  }
});

test("a goal made before kinds reads as Other with nothing else changed: the same targets, every subject covered whole", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1, 2], Two: [3] });
    // A goal inserted the way every goal was before migration 29: no kind column, no scope.
    s.db.exec("INSERT INTO goals (position, name, due_date, created_at, level) VALUES (1, 'Old goal', '2027-01-10', '2026-11-01T00:00:00Z', 'amazing')");
    s.db.exec("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (1, 'cd')");
    const [goal] = readGoals(s.db);
    assert.deepEqual([goal?.kind, goal?.scopes.get("cd")?.kind, goal?.partOf.size], ["other", "all", 0]);
    assert.deepEqual([...targetsOf(s.db).values()], [0.95, 0.95, 0.95], "all three concepts are lifted to Amazing, as before");
  } finally {
    s.dispose();
  }
});

// ---- The scope changes the raise per concept (RD-11, RD-54, PD-41) --------------------------------------

test("a goal that covers only part of a subject lifts only its concepts, and only until its day", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { "Section 1": [1, 2], "Section 2": [3, 4], "Section 3": [5] });
    const id = addGoalCore(s.db, { name: "Test", description: "", dueDate: "2026-12-20", level: "amazing", kind: "exam", subjects: ["cd"], scopes: { cd: { kind: "part", sections: ["Section 2"], ticked: [key("cd", 1)], unticked: [key("cd", 4)] } } }, clock());
    const t = targetsOf(s.db);
    assert.deepEqual([1, 2, 3, 4, 5].map((n) => t.get(noteOf("cd", n))), [0.95, 0.8, 0.95, 0.8, 0.8], "concept 1 (ticked alone) and 3 (in the whole section) are lifted; 2, 4 (unticked inside it) and 5 are not");
    // After the goal's day nothing is lifted.
    assert.ok([...targetsOf(s.db, "2026-12-21").values()].every((x) => x === 0.8));
    // Changing the scope changes the targets at once.
    updateGoal(s.db, id, { scopes: { cd: ALL_OF_IT } }, clock());
    assert.ok([...targetsOf(s.db).values()].every((x) => x === 0.95));
  } finally {
    s.dispose();
  }
});

test("the semester: test 1 (sections 1 to 4), test 2 (sections 5 to 8) and the final (all of it) each raise only their part until their own day, and a concept takes the strictest of the goals that cover it", () => {
  const s = tempStudy();
  try {
    // Eight sections of two concepts each.
    courseOf(s.db, "cd", Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`Section ${i + 1}`, [i * 2 + 1, i * 2 + 2]])));
    const part = (from: number, to: number): SubjectScope => ({ kind: "part", sections: Array.from({ length: to - from + 1 }, (_, i) => `Section ${from + i}`), ticked: [], unticked: [] });
    const test1 = addGoalCore(s.db, { name: "Test 1", description: "", dueDate: "2026-12-15", level: "amazing", kind: "exam", subjects: ["cd"], scopes: { cd: part(1, 4) } }, clock());
    addGoalCore(s.db, { name: "Test 2", description: "", dueDate: "2026-12-18", level: "good", kind: "exam", subjects: ["cd"], scopes: { cd: part(5, 8) } }, clock());
    addGoalCore(s.db, { name: "Final", description: "", dueDate: "2027-01-12", level: "strong", kind: "exam", subjects: ["cd"] }, clock());
    const section = (n: number): number => noteOf("cd", n * 2 - 1) as unknown as number;
    void section;
    const at = (day: string): Record<string, number | undefined> => {
      const t = targetsOf(s.db, day);
      return { s2: t.get(noteOf("cd", 3)), s6: t.get(noteOf("cd", 11)) };
    };
    // Before test 1's day: a section 2 concept takes the stricter of test 1 (Amazing) and the final (Strong); a section 6 concept the stricter of test 2 (Good) and the final.
    assert.deepEqual(at("2026-12-10"), { s2: 0.95, s6: 0.9 });
    // After test 1's day its raise stops, and only the final reaches section 2.
    assert.deepEqual(at("2026-12-16"), { s2: 0.9, s6: 0.9 });
    // After the final too, both are back at the subject's own.
    assert.deepEqual(at("2027-01-13"), { s2: 0.8, s6: 0.8 });
    // The question itself: which goals cover a section 2 concept and a section 6 concept.
    const goals = readGoals(s.db);
    assert.deepEqual(goalsCovering(goals, "cd", [key("cd", 3)], "2026-12-10").map((g) => g.name), ["Test 1", "Final"]);
    assert.deepEqual(goalsCovering(goals, "cd", [key("cd", 11)], "2026-12-10").map((g) => g.name), ["Test 2", "Final"]);
    assert.deepEqual(goalsCovering(goals, "cd", null, "2026-12-10").map((g) => g.name), ["Final"], "a concept no plan holds is reached only by a goal that covers all of the subject");
    // Two goals only (test 1 and the final), as the design words it: a section 6 concept gets the final's alone.
    removeGoal(s.db, goals[1]!.id);
    assert.deepEqual(goalsCovering(readGoals(s.db), "cd", [key("cd", 11)], "2026-12-10").map((g) => g.name), ["Final"]);
    void test1;
  } finally {
    s.dispose();
  }
});

test("a concept a refine adds to a section ticked whole joins the scope; one added to a section not ticked does not", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1, 2], Two: [3] });
    addGoalCore(s.db, { name: "Test", description: "", dueDate: "2026-12-20", level: "amazing", kind: "exam", subjects: ["cd"], scopes: { cd: { kind: "part", sections: ["One"], ticked: [], unticked: [key("cd", 2)] } } }, clock());
    // A later refine brings two concepts, one into section One and one into section Two (a plan for later concepts the user said yes to).
    const more = { summary: "m", references: [], forwardLinks: [], sections: [{ title: "One", concepts: [{ key: "new-one" }] }, { title: "Two", concepts: [{ key: "new-two" }] }] };
    s.db.prepare("INSERT INTO course_more (subject_code, status, pages, plan) VALUES ('cd', 'approved', '[]', ?)").run(JSON.stringify(more));
    for (const [k, n] of [["new-one", 4], ["new-two", 5]] as const) {
      s.db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('cd', ?, ?, ?, ?, 'Understand', 'r', '{}', 'done', '2026-11-01T00:00:00Z')").run(k, noteOf("cd", n), n, k);
      s.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, '2026-06-01T10:00:00Z', '2026-06-01', 'lesson')").run(noteOf("cd", n));
    }
    const t = targetsOf(s.db);
    assert.equal(t.get(noteOf("cd", 4)), 0.95, "the new concept of the whole section is covered");
    assert.equal(t.get(noteOf("cd", 5)), 0.8, "the new concept of a section that is not ticked is not");
    assert.equal(t.get(noteOf("cd", 2)), 0.8, "the concept unticked inside the whole section stays unticked");
  } finally {
    s.dispose();
  }
});

/** Renames a section of the subject's approved plan, as a refine that renames it would. */
function renameSection(db: StudyDb, code: string, from: string, to: string): void {
  const row = db.prepare("SELECT plan FROM course_plans WHERE subject_code = ?").get(code) as { plan: string };
  const plan = JSON.parse(row.plan) as { sections: { title: string }[] };
  for (const s of plan.sections) if (s.title === from) s.title = to;
  db.prepare("UPDATE course_plans SET plan = ? WHERE subject_code = ?").run(JSON.stringify(plan), code);
}

test("a refine that renames a section ticked whole keeps its concepts covered, names the section that has gone, and the scope saves again", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1, 2, 3], Two: [4] });
    const id = addGoalCore(s.db, { name: "Test", description: "", dueDate: "2026-12-20", level: "amazing", kind: "exam", subjects: ["cd"], scopes: { cd: { kind: "part", sections: ["One"], ticked: [], unticked: [key("cd", 2)] } } }, clock());
    renameSection(s.db, "cd", "One", "Basics");
    const t = targetsOf(s.db);
    assert.equal(t.get(noteOf("cd", 1)), 0.95, "a concept of the renamed section is still covered");
    assert.equal(t.get(noteOf("cd", 3)), 0.95);
    assert.equal(t.get(noteOf("cd", 2)), 0.8, "the concept unticked inside it stays out");
    assert.equal(t.get(noteOf("cd", 4)), 0.8, "a section never ticked stays out");
    const scope = readGoals(s.db)[0]?.scopes.get("cd");
    assert.deepEqual(scope, { kind: "part", sections: [], ticked: [key("cd", 1), key("cd", 3)], unticked: [], missing: ["One"] }, "its concepts are ticked one by one, and the gone title is named");
    // The page sends back what it shows; it saves, and the note goes.
    const { missing: _gone, ...shown } = scope as SubjectScope;
    updateGoal(s.db, id, { scopes: { cd: shown } }, clock());
    assert.deepEqual(readGoals(s.db)[0]?.scopes.get("cd"), { kind: "part", sections: [], ticked: [key("cd", 1), key("cd", 3)], unticked: [] });
  } finally {
    s.dispose();
  }
});

test("a renamed section whose concepts all stay together is ticked whole again under its new name, so later concepts join it", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1, 2], Two: [3] });
    addGoalCore(s.db, { name: "Test", description: "", dueDate: "2026-12-20", level: "amazing", kind: "exam", subjects: ["cd"], scopes: { cd: { kind: "part", sections: ["One"], ticked: [], unticked: [] } } }, clock());
    renameSection(s.db, "cd", "One", "Basics");
    const scope = readGoals(s.db)[0]?.scopes.get("cd");
    assert.deepEqual(scope, { kind: "part", sections: ["Basics"], ticked: [], unticked: [], missing: ["One"] });
  } finally {
    s.dispose();
  }
});

test("a note's skip line returns to the target the goals that cover it give, not one a goal on another part gives", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1], Two: [2] });
    addGoalCore(s.db, { name: "Test", description: "", dueDate: "2026-12-20", level: "amazing", kind: "exam", subjects: ["cd"], scopes: { cd: { kind: "part", sections: ["One"], ticked: [], unticked: [] } } }, clock());
    s.db.prepare("INSERT INTO concept_targets (note_id, changed_at, study_day, kind, skip_offset) VALUES ('cd-01', '2026-11-30T10:00:00Z', '2026-11-30', 'skip', 0.03), ('cd-02', '2026-11-30T10:00:00Z', '2026-11-30', 'skip', 0.03)").run();
    assert.equal(conceptSkip(s.db, "cd-01", TODAY)?.normalTarget, 0.95);
    assert.equal(conceptSkip(s.db, "cd-02", TODAY)?.normalTarget, 0.8);
  } finally {
    s.dispose();
  }
});

// ---- Ready today (RD-45) -------------------------------------------------------------------------------

test("Ready today counts only the concepts the goal's scope covers", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1, 2], Two: [3, 4, 5, 6] });
    setMinutes(s.db, sameMinutes(30));
    addGoalCore(s.db, { name: "Whole", description: "", dueDate: "2027-01-10", level: "strong", subjects: ["cd"] }, clock());
    addGoalCore(s.db, { name: "Part", description: "", dueDate: "2027-01-10", level: "strong", kind: "exam", subjects: ["cd"], scopes: { cd: { kind: "part", sections: ["One"], ticked: [], unticked: [] } } }, clock());
    const lines = goalProgress(s.db, TODAY, clock());
    const counts = Object.fromEntries(lines.map((l) => [l.name, (l.dated?.ready ?? 0) + (l.dated?.needReviews ?? 0) + (l.dated?.notStarted ?? 0)]));
    assert.deepEqual(counts, { Whole: 6, Part: 2 });
  } finally {
    s.dispose();
  }
});

// ---- Practice reads the same answer (PD-21, PD-22) --------------------------------------------------------

const RECIPE: Recipe = { workspaces: ["text_box"], checks: ["judge"], codeLanguage: null, microphone: false, sources: [], reason: "A typed answer fits." };

test("Practice's upkeep targets and tiers follow the scope: an entry of a concept outside the goal's part is not lifted and sits in the second tier; a capstone is covered when a skill it needs is", async () => {
  const rig = await practiceRig();
  try {
    const db = rig.f.study.db;
    const today = "2026-12-01";
    // The rig's course: Basics (hash-map, binary-search) and Patterns (two-pointers).
    const add = (key: string, over: { kind?: "skill" | "capstone"; needs?: string[] } = {}): number => {
      const id = insertEntry(db, { kind: over.kind ?? "skill", subject: "cd", section: "Basics", key, conceptKey: over.kind === "capstone" ? null : key, noteId: null, title: key, position: 1, recipe: RECIPE, needs: over.needs ?? [] }, () => rig.f.now.value);
      patchEntry(db, id, { phase: "climbing", rung: 1 });
      replaceRungs(db, id, [{ number: 1, kind: "plain", items: [{ origin: "written", bank: null, name: null, url: null, like: "A problem.", insight: "Notice.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] }] }], null);
      return id;
    };
    add("binary-search");
    add("two-pointers");
    add("whole-a", { kind: "capstone", needs: ["binary-search", "hash-map"] });
    add("whole-b", { kind: "capstone", needs: ["two-pointers"] });
    db.exec("DELETE FROM goal_subjects; DELETE FROM goals;");
    db.prepare("DELETE FROM goal_subjects").run();
    const id = Number(db.prepare("INSERT INTO goals (position, name, due_date, created_at, level, kind) VALUES (1, 'Test 2', ?, '2026-11-24T00:00:00Z', 'amazing', 'exam')").run(addDays(today, 7)).lastInsertRowid);
    db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, 'cd')").run(id);
    updateGoal(db, id, { scopes: { cd: { kind: "part", sections: ["Basics"], ticked: [], unticked: [] } } }, () => rig.f.now.value);

    const view = practicePage({ db, clock: () => rig.f.now.value }, { sort: "best", subjects: null });
    assert.deepEqual(view.inProgress.tier1.map((g) => [g.goalName, g.rows.map((x) => x.title).sort()]), [["Test 2", ["binary-search", "whole-a"]]], "the covered skill and the capstone that needs it sit under the goal");
    assert.deepEqual(view.inProgress.tier2.map((x) => x.title).sort(), ["two-pointers", "whole-b"], "the rest sit in the second tier");
    // The upkeep target: lifted for a covered entry only.
    const ctx = loadTargetContext(db, today);
    const entry = (k: string) => ({ subject: "cd", conceptKey: k === "whole-a" || k === "whole-b" ? null : k, needs: k === "whole-a" ? ["binary-search", "hash-map"] : k === "whole-b" ? ["two-pointers"] : [], noteId: null });
    assert.deepEqual(["binary-search", "two-pointers", "whole-a", "whole-b"].map((k) => entryTarget(ctx, entry(k))), [0.95, 0.85, 0.95, 0.85]);
    assert.deepEqual(entryConceptKeys({ conceptKey: null, needs: [] }), null);
    assert.equal(nearestGoal(goalsCovering(ctx.goals, "cd", ["two-pointers"], today)), null);
  } finally {
    rig.dispose();
  }
});

// ---- What the writers are told (PD-40, PD-41) -------------------------------------------------------------

test("a course's planner and writers follow what the user wants from that course, and are never told another course's words or an exam", () => {
  const s = tempStudy();
  try {
    s.db.prepare("INSERT INTO learner (id, about_me, style, toward, created_at) VALUES (1, 'A nurse.', 'Examples first.', 'A job in a lab', '2026-11-01T00:00:00Z')").run();
    courseOf(s.db, "cd", { Searching: [1] });
    courseOf(s.db, "la", { Vectors: [1] });
    s.db.prepare("UPDATE subjects SET name = 'Vectors', purpose = 'Follow the proofs, never write one.' WHERE code = 'la'").run();
    addGoalCore(s.db, { name: "Matrices test", description: "", dueDate: "2027-01-11", level: "strong", kind: "exam", subjects: ["la"] }, clock());

    const subjects = learnerContext(s.db)?.subjects ?? [];
    const la = wantsLines(subjects.find((x) => x.code === "la")!).join("\n");
    assert.match(la, /in their own words:\nFollow the proofs, never write one\./);
    assert.doesNotMatch(la, /Matrices test/, "an exam never changes how a course is built (the user, 2026-12-23)");
    assert.doesNotMatch(wantsLines(subjects.find((x) => x.code === "cd")!).join("\n"), /Follow the proofs/);
    assert.match(wantsLines({ ...subjects.find((x) => x.code === "la")!, inClass: true }).join("\n"), /taking this course in a class now/);

    const learner = lessonLearner(s.db, ["la"]);
    assert.match(learner.goal, /Vectors: Follow the proofs, never write one\./);
    assert.match(lessonLearner(s.db, ["la", "cd"]).goal, /Follow the proofs/, "a note two courses hold is written for both, and the one that has not said adds nothing");
    assert.equal(lessonLearner(s.db, ["cd"]).goal, "");
    const told = learnerLines(learner, "learner", "").join("\n");
    assert.match(told, /A nurse\.[\s\S]*Examples first\./);
    assert.match(told, /A job in a lab/);
    assert.doesNotMatch(told, /Matrices test/);
  } finally {
    s.dispose();
  }
});

test("a problem's writer is told what the user prepares for with that skill: each schedule not over that covers it, by its name, kind and words", async () => {
  const rig = await practiceRig();
  try {
    const db = rig.f.study.db;
    const add = (key: string): number => insertEntry(db, { kind: "skill", subject: "cd", section: "Basics", key, conceptKey: key, noteId: null, title: key, position: 1, recipe: RECIPE });
    const [search, pointers] = [add("binary-search"), add("two-pointers")] as [number, number];
    db.exec("DELETE FROM goal_subjects; DELETE FROM goals;");
    // The writer reads the real day, so the days here are far from it.
    const make = (name: string, over: Record<string, unknown>): number => addGoalCore(db, { name, description: "", dueDate: null, level: "strong", subjects: ["cd"], ...over } as never, () => new Date("2020-01-01T12:00:00Z"));
    make("Test 2", { kind: "exam", description: "On paper, no code.", dueDate: "2999-01-01", scopes: { cd: { kind: "part", sections: ["Basics"], ticked: [], unticked: [] } } });
    make("Know it by June", { kind: "other" });
    make("Last year's test", { kind: "exam", dueDate: "2020-02-01" });
    const entry = (id: number) => allEntries(db, true).find((e) => e.id === id)!;
    assert.deepEqual(preparingWith(db, entry(search)), ["Test 2 (exam): On paper, no code.", "Know it by June"]);
    assert.deepEqual(preparingWith(db, entry(pointers)), ["Know it by June"], "Test 2 does not cover it");
  } finally {
    rig.dispose();
  }
});

// ---- Saving what it covers --------------------------------------------------------------------------------

test("a goal's scope is checked against the plan and kept when its subjects change; a subject it stops serving takes its scope with it", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1, 2] });
    courseOf(s.db, "sd", { Two: [1] });
    const bad = (scopes: Record<string, SubjectScope>, subjects = ["cd"]): void => void addGoalCore(s.db, { name: "x", description: "", dueDate: null, level: "good", subjects, scopes }, clock());
    assert.throws(() => bad({ cd: { kind: "part", sections: ["Nope"], ticked: [], unticked: [] } }), /not in the course plan/);
    assert.throws(() => bad({ cd: { kind: "part", sections: [], ticked: ["nope"], unticked: [] } }), /not in the course plan/);
    assert.throws(() => bad({ sd: ALL_OF_IT }), /Tick the course first/);
    const id = addGoalCore(s.db, { name: "Test", description: "", dueDate: "2026-12-20", level: "good", kind: "exam", subjects: ["cd", "sd"], scopes: { cd: { kind: "part", sections: ["One"], ticked: [], unticked: [key("cd", 2)] }, sd: { kind: "part", sections: [], ticked: [key("sd", 1)], unticked: [] } } }, clock());
    updateGoal(s.db, id, { subjects: ["cd"] }, clock());
    assert.deepEqual([...(readGoals(s.db)[0]?.scopes ?? [])], [["cd", { kind: "part", sections: ["One"], ticked: [], unticked: [key("cd", 2)] }]], "cd keeps its scope; sd's went with it");
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM goal_scope_concepts WHERE subject_code = 'sd'").get() as { n: number }).n, 0);
    updateGoal(s.db, id, { subjects: ["cd", "sd"] }, clock());
    assert.equal(readGoals(s.db)[0]?.scopes.get("sd")?.kind ?? "all", "all", "a subject ticked again starts as all of it");
    removeGoal(s.db, id);
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM goal_scope_sections").get() as { n: number }).n, 0);
  } finally {
    s.dispose();
  }
});

test("a goal's scope in a subject whose plan has no concept yet covers nothing it can name", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd");
    addGoal(s.db, { dueDate: "2027-01-10", subjects: ["cd"] });
    assert.deepEqual(courseSections(s.db, "cd"), []);
    assert.equal(goalCovers(readGoals(s.db)[0]!, "cd", null), true);
  } finally {
    s.dispose();
  }
});

// ---- Describe it (PD-41, P-18) ---------------------------------------------------------------------------------

/** A study folder with a subject whose plan has two sections, and a fake model that answers Describe it with `answer`. */
function describing(answer: (prompt: string) => Record<string, unknown>) {
  const s = tempStudy();
  s.db.prepare("INSERT INTO learner (id, about_me, created_at) VALUES (1, 'me', '2026-11-01T00:00:00Z')").run();
  courseOf(s.db, "cd", { "Chapters 9 to 14": [1, 2, 3], "IS-LM": [4], Money: [5, 6] });
  s.db.exec("UPDATE plan_concepts SET depth = 'Apply'");
  // The model gives its answer, and gives it again once when the app's checks refuse it (the call layer's one rewrite).
  const model = fakeQuery(async (ctx) => {
    for (let attempt = 0; attempt < 2; attempt++) if (!(await ctx.callTool(answer(ctx.prompt))).isError) break;
    return [resultOk()];
  });
  return { s, model };
}
const good = (over: Partial<ScopeReadAnswer> = {}): Record<string, unknown> => ({ summary: "Your test covers chapters 9 to 14 without the IS-LM model.", onlyExplained: [], sections: ["Chapters 9 to 14"], concepts: [key("cd", 5)], leftOut: [key("cd", 2)], notInCourse: ["The bond market"], ...over });

test("Describe it ticks sections and concepts of the plan from the user's words, saves nothing, and runs on Haiku 5.5 by default", async () => {
  const { s, model } = describing(() => good());
  try {
    assert.deepEqual([JOBS.goal_scope.model, JOBS.goal_scope.effort], ["claude-haiku-5-5", "high"]);
    const before = s.db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get() as { n: number };
    const result = await describeScope({ db: s.db, clock: clock(), call: { query: model } }, { subject: "cd", text: "chapters 9 to 14, no IS-LM, and the money supply", file: null });
    assert.ok(result.ok);
    assert.deepEqual(result.scope, { kind: "part", sections: ["Chapters 9 to 14"], ticked: [key("cd", 5)], unticked: [key("cd", 2)] });
    assert.deepEqual(result.notInCourse, ["The bond market"]);
    assert.match(model.seen[0]?.prompt ?? "", /Section: Chapters 9 to 14[\s\S]*- k-cd-01:/, "the plan's sections and concepts are in the prompt");
    assert.match(model.seen[0]?.prompt ?? "", /chapters 9 to 14, no IS-LM/);
    assert.deepEqual((s.db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get() as { n: number }), before, "nothing was saved");
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM goal_scope_sections").get() as { n: number }).n, 0);
    assert.equal((s.db.prepare("SELECT job, model, effort FROM model_calls").get() as { job: string; model: string }).job, "goal_scope");
    assert.equal((s.db.prepare("SELECT model FROM model_calls").get() as { model: string }).model, "claude-haiku-5-5");
  } finally {
    s.dispose();
  }
});

test("Describe it reads the topic sheet the user picks from the course's files", async () => {
  const { s, model } = describing(() => good());
  try {
    const sheet = "Test 2 topics\n\nChapters 9 to 14 of the textbook, except the IS-LM model. Also the chapter on money.\n";
    const result = await describeScope({ db: s.db, clock: clock(), call: { query: model } }, { subject: "cd", text: "", file: { name: "Topics.txt", text: sheet } });
    assert.ok(result.ok);
    assert.match(model.seen[0]?.prompt ?? "", /THE TOPIC SHEET THE LEARNER GAVE \("Topics\.txt"\)[\s\S]*except the IS-LM model/);
    const empty = await describeScope({ db: s.db, clock: clock(), call: { query: model } }, { subject: "cd", text: "  ", file: null });
    assert.match(empty.ok ? "" : empty.reason, /Type what the test covers/);
  } finally {
    s.dispose();
  }
});

test("Describe it ticks only what the plan has: an unknown section or concept sends the answer back once, and the call fails when the second try is wrong too", async () => {
  // The first answer names a section and a concept that are not in the plan; the second is right.
  let tries = 0;
  const { s, model } = describing(() => (++tries === 1 ? good({ sections: ["Chapter 99"], concepts: ["k-cd-99"] }) : good()));
  try {
    const result = await describeScope({ db: s.db, clock: clock(), call: { query: model } }, { subject: "cd", text: "chapters 9 to 14", file: null });
    assert.ok(result.ok, "the second try passes");
    assert.equal(tries, 2);
    assert.equal((s.db.prepare("SELECT attempts FROM model_calls").get() as { attempts: number }).attempts, 2);
  } finally {
    s.dispose();
  }
  const never = describing(() => good({ sections: ["Chapter 99"] }));
  try {
    const result = await describeScope({ db: never.s.db, clock: clock(), call: { query: never.model } }, { subject: "cd", text: "chapters 9 to 14", file: null });
    assert.equal(result.ok, false, "nothing is ticked from an answer the plan does not hold");
    assert.match(result.ok ? "" : result.reason, /^Reading what it covers did not work out\./);
  } finally {
    never.s.dispose();
  }
});

test("Describe it's checks: every ticked id must exist in the course plan, and each is in the right list", () => {
  const sections: ScopeSection[] = courseSectionsOf();
  const answer = (over: Partial<ScopeReadAnswer>): ScopeReadAnswer => ({ summary: "A summary line.", sections: [], concepts: [], leftOut: [], onlyExplained: [], notInCourse: [], ...over });
  assert.deepEqual(scopeReadProblems(answer({ sections: ["Basics"], concepts: ["d"], leftOut: ["b"] }), sections), []);
  assert.match(scopeReadProblems(answer({ sections: ["Chapter 99"] }), sections)[0] ?? "", /not a section of this course plan/);
  assert.match(scopeReadProblems(answer({ concepts: ["zzz"] }), sections)[0] ?? "", /not a concept key/);
  assert.match(scopeReadProblems(answer({ leftOut: ["zzz"] }), sections)[0] ?? "", /not a concept key/);
  assert.match(scopeReadProblems(answer({ sections: ["Basics"], concepts: ["a"] }), sections)[0] ?? "", /listed as covered whole/);
  assert.match(scopeReadProblems(answer({ leftOut: ["a"] }), sections)[0] ?? "", /did not list under sections/);
  assert.match(scopeReadProblems(answer({ sections: ["Basics", "Basics"] }), sections)[0] ?? "", /listed twice/);
  // The ticks an answer comes to read the way the boxes do: every concept named makes the section whole.
  assert.deepEqual(scopeOfAnswer(answer({ concepts: ["d", "e"] }), sections), { kind: "part", sections: ["Patterns"], ticked: [], unticked: [] });
});
test("a copied title resolves to the plan's actual tick and never picks between look-alikes", () => {
  const [first, second] = courseSectionsOf();
  const sections = [{ ...first!, title: "The river’s ﬂow" }, second!];
  const answer = { summary: "A topic sheet.", sections: ["The river's flow"], concepts: [], leftOut: [], onlyExplained: [], notInCourse: [] };
  assert.deepEqual(scopeReadProblems(answer, sections), []);
  assert.deepEqual(scopeOfAnswer(answer, sections).sections, ["The river’s ﬂow"]);
  const ambiguous = [...sections, { ...second!, title: "The river’s flow" }];
  assert.match(scopeReadProblems(answer, ambiguous).join(), /not a section/);
});

function courseSectionsOf(): ScopeSection[] {
  return SECTIONS;
}

// ---- After the date (RD-55, PD-40) ----------------------------------------------------------------------

test("a schedule whose day has passed reaches Home's banner, and the lift has stopped", () => {
  const s = tempStudy();
  try {
    courseOf(s.db, "cd", { One: [1] });
    const id = addGoalCore(s.db, { name: "Phone screens", description: "", dueDate: "2026-12-10", level: "strong", kind: "interview", subjects: ["cd"] }, clock("2026-12-01"));
    assert.deepEqual(passedSchedules(s.db, "2026-12-10"), []);
    assert.deepEqual(passedSchedules(s.db, "2026-12-11").map((g) => g.goalId), [id]);
    const lift = (day: string): number | undefined => targetsOf(s.db, day).get("cd-01");
    assert.deepEqual([lift("2026-12-10"), lift("2026-12-11")], [0.9, 0.8], "the lift holds on the goal's day and stops the day after, whatever the answer");
    // A yes with a new date brings it back: the lift returns for the new date.
    updateGoal(s.db, id, { dueDate: "2027-01-20" }, clock("2026-12-11"));
    assert.deepEqual(passedSchedules(s.db, "2026-12-11"), []);
    assert.equal(lift("2026-12-11"), 0.9);
    assert.equal(readGoals(s.db)[0]?.kind, "interview", "the kind stays");
    // With no date nothing is raised in Review (P-17).
    updateGoal(s.db, id, { dueDate: null }, clock("2026-12-11"));
    assert.equal(lift("2026-12-11"), 0.8);
  } finally {
    s.dispose();
  }
});

