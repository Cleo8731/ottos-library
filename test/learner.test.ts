import { test } from "node:test";
import assert from "node:assert/strict";
import { addSubject, background, completeFirstRun, firstRunDone, firstRunGoalOf, firstRunProblem, learnerContext, renameSubject, setBackground, setPurpose } from "../src/core/learner.ts";
import { readStudyTime } from "../src/core/review/inputs.ts";
import { purposeProblem, type FirstRunGoal, type FirstRunInput, type NewSubject } from "../src/shared/first-run.ts";
import { subjectCodeFor } from "../src/shared/subject-codes.ts";
import { NO_BACKGROUND } from "../src/shared/background.ts";
import { readGoals } from "../src/core/review/inputs.ts";
import { schemaVersion } from "../src/core/db.ts";
import { tempStudy } from "./helpers/temp.ts";

const NOW = () => new Date("2026-11-24T20:00:00Z");
const algebra: NewSubject = { code: "la", name: "Linear algebra", mode: "taught" };
const history: NewSubject = { code: "his", name: "History", mode: "course" };
const input = (patch: Partial<FirstRunInput> = {}): FirstRunInput => ({ background: { known: "", style: "", toward: "" }, goals: [{ name: "Pass the exam", dueDate: "" }], subjects: [algebra], ...patch });

test("before the first run there is no learner context; the first run saves the background, what the user prepares for and every subject they added", () => {
  const study = tempStudy();
  try {
    assert.ok(schemaVersion(study.db) >= 3);
    assert.equal(firstRunDone(study.db), false);
    assert.equal(learnerContext(study.db), null);

    completeFirstRun(
      study.db,
      {
        background: { known: "  I know a little statistics.  ", style: "", toward: "" },
        goals: [
          { name: " Pass the exam ", dueDate: "2026-12-24" },
          { name: "   ", dueDate: "" },
          { name: "Read research papers", dueDate: "" },
        ],
        subjects: [algebra, history],
      },
      NOW,
    );
    assert.equal(firstRunDone(study.db), true);
    const context = learnerContext(study.db);
    assert.ok(context);
    assert.equal(context.aboutMe, "I know a little statistics.");
    // The order is kept, a blank row is dropped, and a date is optional.
    assert.deepEqual(readGoals(study.db).map((g) => [g.name, g.dueDate]), [["Pass the exam", "2026-12-24"], ["Read research papers", null]]);
    assert.deepEqual(context.subjects, [
      { code: "la", name: "Linear algebra", mode: "taught", inClass: false, purpose: "" },
      { code: "his", name: "History", mode: "course", inClass: false, purpose: "" },
    ]);
    // A course plan is queued for each subject.
    const plans = study.db.prepare("SELECT subject_code, status FROM course_plans ORDER BY subject_code").all();
    assert.deepEqual(plans.map((p) => ({ ...p })), [
      { subject_code: "his", status: "queued" },
      { subject_code: "la", status: "queued" },
    ]);
    // The first run happens once.
    assert.throws(() => completeFirstRun(study.db, input(), NOW));
  } finally {
    study.dispose();
  }
});

test("what the user prepares for is saved with its description, kind and level; left out, the usual ones", () => {
  const study = tempStudy();
  try {
    completeFirstRun(
      study.db,
      input({
        goals: [
          { name: "Finance final", description: " The final tests only Part 4. ", kind: "exam", dueDate: "2026-12-10", level: "amazing" },
          { name: "Read research papers", dueDate: "" },
        ],
      }),
      NOW,
    );
    const rows = study.db.prepare("SELECT name, description, kind, due_date, level FROM goals ORDER BY position").all();
    assert.deepEqual(rows.map((r) => ({ ...r })), [
      { name: "Finance final", description: "The final tests only Part 4.", kind: "exam", due_date: "2026-12-10", level: "amazing" },
      { name: "Read research papers", description: "", kind: "other", due_date: null, level: "strong" },
    ]);
    // A course's planner is never told of it: what the user wants from the course leads that, and a schedule covers skills.
    assert.doesNotMatch(JSON.stringify(learnerContext(study.db)), /Part 4/);
  } finally {
    study.dispose();
  }
  const problem = (goal: Partial<FirstRunInput["goals"][number]>) => firstRunProblem(input({ goals: [{ name: "Exam", dueDate: "", ...goal }] }), "2026-11-24");
  assert.equal(problem({ kind: "quiz" as never }), "Exam: Choose Exam, Interview or Other.");
  assert.equal(problem({ level: "perfect" as never }), "Exam: Choose how well prepared you want to be.");
});

test("the first run needs a subject and nothing to prepare for, and says in plain words what is wrong", () => {
  const problem = (patch: Partial<FirstRunInput>, pagesOf?: (code: string) => number) => firstRunProblem(input(patch), "2026-11-24", pagesOf);
  assert.equal(problem({}), null, "the background may stay empty");
  assert.equal(problem({ goals: [] }), null, "nothing to prepare for is fine (RD-53)");
  assert.equal(problem({ goals: [{ name: "  ", dueDate: "" }] }), null, "a blank row is left out");
  assert.match(problem({ goals: [{ name: "g", dueDate: "tomorrow" }] }) ?? "", /real date/);
  assert.match(problem({ goals: [{ name: "g", dueDate: "2026-11-01" }] }) ?? "", /passed/);
  assert.equal(problem({ goals: [{ name: "g", dueDate: "2026-11-24" }] }), null, "today is not past");
  assert.match(problem({ subjects: [] }) ?? "", /at least one course/);
  assert.match(problem({ subjects: [{ ...algebra, name: "  " }] }) ?? "", /Name every course/);
  assert.match(problem({ subjects: [{ ...algebra, code: "Linear!" }] }) ?? "", /no usable code/);
  assert.match(problem({ subjects: [algebra, { ...history, code: "la" }] }) ?? "", /already have a course/);
  assert.match(problem({ subjects: [algebra, { ...history, name: "linear ALGEBRA" }] }) ?? "", /already have a course/);
  assert.match(problem({ subjects: [{ ...algebra, mode: "collected" } as never] }) ?? "", /Choose how Linear algebra is made/);
  // A subject made from the user's pages needs at least one page taken; a planned one needs none.
  const both = { subjects: [algebra, history] };
  assert.match(problem(both, () => 0) ?? "", /Give History at least one of your pages/);
  assert.equal(problem(both, (code) => (code === "his" ? 1 : 0)), null);
  assert.equal(problem({ subjects: [algebra] }, () => 0), null);

  const study = tempStudy();
  try {
    assert.throws(() => completeFirstRun(study.db, input({ goals: [{ name: "g", dueDate: "2020-01-01" }] }), NOW), /passed/);
    assert.equal(firstRunDone(study.db), false, "nothing was saved");
  } finally {
    study.dispose();
  }
});

test("a subject added later is saved after the others and gets a course plan; the same name or code is refused", () => {
  const study = tempStudy();
  try {
    assert.throws(() => addSubject(study.db, history, undefined, NOW), /first run/, "no subject before the first run");
    completeFirstRun(study.db, input(), NOW);
    addSubject(study.db, history, undefined, NOW);
    assert.deepEqual(learnerContext(study.db)?.subjects.map((s) => [s.code, s.mode]), [["la", "taught"], ["his", "course"]]);
    assert.equal((study.db.prepare("SELECT status FROM course_plans WHERE subject_code = 'his'").get() as { status: string }).status, "queued");
    assert.throws(() => addSubject(study.db, { ...history, code: "hist" }, undefined, NOW), /already have a course called "History"/);
    assert.throws(() => addSubject(study.db, { ...history, name: "Other" }, undefined, NOW), /already have a course/);
  } finally {
    study.dispose();
  }
});

test("a subject's code comes from its name, is two to four lowercase letters, and is never one already taken", () => {
  assert.equal(subjectCodeFor("System design", []), "sd", "the initials of several words");
  assert.equal(subjectCodeFor("Coding", []), "cod", "the first letters of one word");
  assert.equal(subjectCodeFor("  Organic Chemistry II ", []), "oci");
  assert.equal(subjectCodeFor("Éléments de géométrie", []), "edg", "accents are dropped");
  // A taken code gives way to the next try, and so on until one is free.
  assert.equal(subjectCodeFor("System design", ["sd"]), "sys");
  assert.equal(subjectCodeFor("System design", ["sd", "sys"]), "syst");
  assert.equal(subjectCodeFor("System design", ["sd", "sys", "syst", "sy"]), "ss");
  // Names with no letters still get a code.
  assert.match(subjectCodeFor("1984", []), /^[a-z]{2,4}$/);
  assert.match(subjectCodeFor("C", []), /^[a-z]{2,4}$/);
  // Many subjects with the same name never share a code.
  const codes: string[] = [];
  for (let i = 0; i < 40; i++) codes.push(subjectCodeFor("Maths", codes));
  assert.equal(new Set(codes).size, 40);
  assert.ok(codes.every((c) => /^[a-z]{2,4}$/.test(c)));
});

test("the background can be changed after the first run: the new words are what every later call reads, and nothing else changes", () => {
  const study = tempStudy();
  try {
    // Before the first run there is nothing to change.
    assert.deepEqual(background(study.db), NO_BACKGROUND);
    setBackground(study.db, { ...NO_BACKGROUND, known: "Too early." });
    assert.equal(learnerContext(study.db), null);

    completeFirstRun(study.db, input({ background: { ...NO_BACKGROUND, known: "I am a nurse." } }), NOW);
    assert.deepEqual(background(study.db), { ...NO_BACKGROUND, known: "I am a nurse." });
    const before = learnerContext(study.db);
    setBackground(study.db, { known: "  I now work in finance.\n", style: " Examples first. ", toward: "A bank's risk team." });
    assert.deepEqual(background(study.db), { known: "I now work in finance.", style: "Examples first.", toward: "A bank's risk team." });
    const after = learnerContext(study.db);
    // What they know and how they like things explained go with every call; what they work toward is told apart, for the few that may use it.
    assert.match(after?.aboutMe ?? "", /I now work in finance\.[\s\S]*Examples first\./);
    assert.doesNotMatch(after?.aboutMe ?? "", /risk team/);
    assert.equal(after?.toward, "A bank's risk team.");
    assert.deepEqual(after?.subjects, before?.subjects);
    // The words can be taken away again.
    setBackground(study.db, NO_BACKGROUND);
    assert.equal(learnerContext(study.db)?.aboutMe, "");
  } finally {
    study.dispose();
  }
});

test("what the user wants from a course is saved with it, in their words, and can be changed later but not taken away", () => {
  const study = tempStudy();
  try {
    completeFirstRun(study.db, input({ subjects: [{ ...algebra, purpose: "  Follow proofs,\nnever write one. " }] }), NOW);
    const of = (code: string): string | undefined => learnerContext(study.db)?.subjects.find((s) => s.code === code)?.purpose;
    assert.equal(of("la"), "Follow proofs,\nnever write one.");
    addSubject(study.db, { ...history, purpose: "Know what led to what." }, [{ name: "Final exam", description: "", dueDate: null, level: "strong", kind: "exam" }], NOW);
    assert.equal(of("his"), "Know what led to what.");
    assert.deepEqual(readGoals(study.db).find((g) => g.name === "Final exam")?.subjects, ["his"], "what they prepare for in it is saved with it");

    assert.deepEqual(setPurpose(study.db, "la", " Solve problems by hand. "), { ok: true });
    assert.equal(of("la"), "Solve problems by hand.");
    assert.deepEqual(setPurpose(study.db, "la", "  "), { ok: false, reason: `Please say what you want from ${algebra.name}.` });
    assert.deepEqual(setPurpose(study.db, "zz", "x"), { ok: false, reason: "That course is not there any more." });
    assert.match(purposeProblem({ name: "Maps", purpose: "a".repeat(5001) }) ?? "", /What you want from Maps is 5,001 characters long; it can have at most 5,000/);
    assert.equal(of("la"), "Solve problems by hand.");
  } finally {
    study.dispose();
  }
});

test("a course can be renamed: only its name changes, and an empty name, one too long or one another course has is refused", () => {
  const study = tempStudy();
  try {
    completeFirstRun(study.db, input({ subjects: [algebra, history] }), NOW);
    assert.deepEqual(renameSubject(study.db, "la", "  Matrix algebra "), { ok: true, changed: true });
    const after = learnerContext(study.db);
    assert.deepEqual(after?.subjects, [
      { code: "la", name: "Matrix algebra", mode: "taught", inClass: false, purpose: "" },
      { code: "his", name: "History", mode: "course", inClass: false, purpose: "" },
    ]);
    // The same name again changes nothing, and a change of capitals alone is a change.
    assert.deepEqual(renameSubject(study.db, "la", "Matrix algebra"), { ok: true, changed: false });
    assert.deepEqual(renameSubject(study.db, "la", "Matrix Algebra"), { ok: true, changed: true });

    assert.deepEqual(renameSubject(study.db, "la", "   "), { ok: false, reason: "A course needs a name." });
    assert.deepEqual(renameSubject(study.db, "la", "a".repeat(61)), { ok: false, reason: "A course's name has at most 60 characters." });
    assert.deepEqual(renameSubject(study.db, "la", "history"), { ok: false, reason: 'You already have a course called "history".' });
    assert.deepEqual(renameSubject(study.db, "zz", "Zoology"), { ok: false, reason: "That course is not there any more." });
    assert.equal(learnerContext(study.db)?.subjects[0]?.name, "Matrix Algebra");
    // The name a course gave up is free for another course.
    addSubject(study.db, { code: "lin", name: "Linear algebra", mode: "taught" }, undefined, NOW);
    assert.equal(learnerContext(study.db)?.subjects.length, 3);
  } finally {
    study.dispose();
  }
});

test("what the user prepares for, read from what the welcome page sent, keeps every field the page offers, and one that is not what the page offers is refused", () => {
  const sent: FirstRunGoal = { name: "Chemistry final", dueDate: "2027-03-01", subjects: ["la"], description: "Only chapters 4 to 6.", kind: "exam", level: "amazing" };
  assert.deepEqual(firstRunGoalOf(sent), sent);
  // The name, the date and the courses are read as text; the other fields are left out when the page sent none.
  assert.deepEqual(firstRunGoalOf({ name: "Read papers" }), { name: "Read papers", dueDate: "", subjects: [] });
  assert.deepEqual(firstRunGoalOf(null), { name: "", dueDate: "", subjects: [] });

  const study = tempStudy();
  try {
    const bad = firstRunGoalOf({ ...sent, level: "expert" as never });
    assert.match(firstRunProblem(input({ goals: [bad] }), "2026-11-24") ?? "", /Chemistry final: Choose how well/);
    completeFirstRun(study.db, input({ goals: [firstRunGoalOf(sent)] }), NOW);
    const saved = study.db.prepare("SELECT name, description, kind, level FROM goals").all().map((g) => ({ ...g }));
    assert.deepEqual(saved, [{ name: "Chemistry final", description: "Only chapters 4 to 6.", kind: "exam", level: "amazing" }]);
  } finally {
    study.dispose();
  }
});

test("the welcome page's daily review time is saved for every day; with none typed no day has minutes, and Review asks later", () => {
  const none = tempStudy();
  const some = tempStudy();
  try {
    completeFirstRun(none.db, input({ minutes: null }), NOW);
    assert.equal(readStudyTime(none.db), null);

    assert.match(firstRunProblem(input({ minutes: 2.5 }), "2026-11-24") ?? "", /Minutes are a whole number from 0 to 1,440/);
    assert.match(firstRunProblem(input({ minutes: -5 }), "2026-11-24") ?? "", /Minutes are a whole number/);
    assert.equal(firstRunProblem(input({ minutes: 0 }), "2026-11-24"), null);
    completeFirstRun(some.db, input({ minutes: 25 }), NOW);
    assert.deepEqual(readStudyTime(some.db), [25, 25, 25, 25, 25, 25, 25]);
  } finally {
    none.dispose();
    some.dispose();
  }
});
