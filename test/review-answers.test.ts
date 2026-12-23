// What each Review answer keeps (milestone 2a, step 2): the prediction before it, the recall the plan used, the
// due day it set; and the database at migration 16 (a database at 15 gets it, with the design's defaults).
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { addSubject as addLearnerSubject, completeFirstRun } from "../src/core/learner.ts";
import { answerQuestion, heldMinutes, showQuestion, skipQuestion } from "../src/core/review/answers.ts";
import { dayNumber } from "../src/core/review/days.ts";
import { memoryOf, loadHistories } from "../src/core/review/history.ts";
import { recallOn, startMemory } from "../src/core/review/memory.ts";
import { dayPlanFor } from "../src/core/review/plan.ts";
import { loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { factorsOf } from "../src/core/review/timing.ts";
import { addQuestion, addSubject, ask, pickQuestion, sameMinutes, setMinutes, startConcept } from "./helpers/review-fixture.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";
import { join } from "node:path";

const D1 = "2026-12-20";
const D2 = "2026-12-21";

test("an answer keeps the recall the model predicted just before it, the recall the day's plan used, and the due day it set", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    startConcept(s.db, "cd-01", "2026-11-01", { subject: "cd", position: 1 });
    setMinutes(s.db, sameMinutes(30));
    const planned = dayPlanFor({ db: s.db, studyDir: s.dir }, D1);
    assert.ok(planned.ready);
    const trace = planned.plan.trace.find((t) => t.noteId === "cd-01");
    assert.ok(trace !== undefined);

    const id = ask(s.db, "cd-01", D1, "pass");
    const row = s.db.prepare("SELECT * FROM review_answers WHERE id = ?").get(id) as Record<string, string | number | null>;
    assert.equal(row["outcome"], "pass");
    // The prediction is the recall of the state before the answer (the lesson's), at θ = 0 as no answer had moved it.
    assert.equal(row["predicted_recall"], recallOn(startMemory(dayNumber("2026-11-01")), dayNumber(D1), 0));
    assert.ok((row["predicted_recall"] as number) < 0.85, "the concept was due");
    assert.equal(recallOn(memoryOf(loadHistories(s.db).get("cd-01")!), dayNumber(D1), 0), 1, "after the answer it has moved today, so it reads 1");
    assert.equal(row["planned_recall"], trace.recall, "the recall the day's plan used when it chose the question");
    assert.ok(typeof row["due_day"] === "string" && (row["due_day"] as string) > D1, "the due day this answer set");
    assert.equal(typeof row["due_basis"], "string");
    assert.ok(typeof row["submitted_at"] === "string");
    assert.ok(row["planned_minutes"] !== null);
    assert.equal(heldMinutes(s.db, D1), row["planned_minutes"]);

    // The kept due day is the one the schedule reads back.
    assert.equal(schedulesOf(loadScheduleContext(s.db, D2)).get("cd-01")?.dueDay, row["due_day"]);

    // A second answer on the same day moves nothing: it predicts recall 1 and sets no due day.
    const second = ask(s.db, "cd-01", D1, "miss");
    const again = s.db.prepare("SELECT predicted_recall, due_day FROM review_answers WHERE id = ?").get(second) as Record<string, number | string | null>;
    assert.equal(again["predicted_recall"], 1);
    assert.equal(again["due_day"], null);
    assert.equal(schedulesOf(loadScheduleContext(s.db, D2)).get("cd-01")?.dueDay, row["due_day"], "the due day stands");

    // A miss is due the next day.
    const miss = ask(s.db, "cd-01", row["due_day"] as string, "miss");
    assert.equal((s.db.prepare("SELECT due_day FROM review_answers WHERE id = ?").get(miss) as { due_day: string }).due_day > (row["due_day"] as string), true);
  } finally {
    s.dispose();
  }
});

test("a question shown holds its minutes whether it is answered or not; a skip moves nothing; an answer needs a started concept and comes once", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    startConcept(s.db, "cd-01", "2026-11-01");
    const q = pickQuestion("cd-01").question;
    const factors = factorsOf(q, "cd", "Understand");
    const shown = showQuestion(s.db, { noteId: "cd-01", questionId: addQuestion(s.db, "cd-01"), studyDay: D1, minutes: 1.25, factors });
    assert.equal(heldMinutes(s.db, D1), 1.25);
    assert.equal(heldMinutes(s.db, D2), 0);
    skipQuestion(s.db, shown);
    assert.equal(heldMinutes(s.db, D1), 1.25, "a skipped question was shown: it still holds its minutes");
    assert.equal(loadHistories(s.db).get("cd-01")?.answers.length, 0, "and moves nothing");
    assert.throws(() => skipQuestion(s.db, shown), /not waiting/);
    assert.throws(() => answerQuestion(s.db, shown, { outcome: "pass" }), /already skipped/);

    const orphan = showQuestion(s.db, { noteId: "cd-77", questionId: addQuestion(s.db, "cd-77"), studyDay: D1, minutes: 1, factors });
    assert.throws(() => answerQuestion(s.db, orphan, { outcome: "pass" }), /no lesson start/);
    assert.throws(() => answerQuestion(s.db, 9999, { outcome: "pass" }), /no shown question/);

    const open = showQuestion(s.db, { noteId: "cd-01", questionId: addQuestion(s.db, "cd-01"), studyDay: D1, minutes: 1, factors });
    answerQuestion(s.db, open, { outcome: "idk", response: { kind: "idk" } });
    assert.throws(() => answerQuestion(s.db, open, { outcome: "pass" }), /already idk/);
    assert.equal(loadHistories(s.db).get("cd-01")?.answers[0]?.result, "miss", "\"I don't know\" is a miss to the model");
  } finally {
    s.dispose();
  }
});

// ---- Migration 16 -----------------------------------------------------------------------------------

test("a database at migration 15 gets migration 16 with the design's defaults: Medium priority, subjects ranked in their order; and its goals become what the app has today", () => {
  const dir = tempStudyDir();
  try {
    const path = join(dir.dir, "study.db");
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version <= 15));
    old.prepare("INSERT INTO learner (id, about_me, created_at) VALUES (1, 'me', 'x')").run();
    old.prepare("INSERT INTO goals (position, text, due_date, created_at) VALUES (1, 'Pass the interview', '2027-01-14', 'x'), (2, 'Learn more', NULL, 'x')").run();
    old.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('lip', 'Leetcoding in Python', 'taught', 1, 'x'), ('ssd', 'SWE System Design', 'taught', 2, 'x')").run();
    old.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES ('lip-01', '2026-11-28T10:00:00Z', '2026-11-28', 'lesson')").run();
    old.close();

    const db = openDbFile(path, MIGRATIONS);
    assert.deepEqual(
      db.prepare("SELECT code, priority, rank FROM subjects ORDER BY position").all().map((r) => ({ ...r })),
      [{ code: "lip", priority: "medium", rank: 1 }, { code: "ssd", priority: "medium", rank: 2 }],
    );
    assert.deepEqual(
      db.prepare("SELECT level, done_at IS NULL AS open FROM goals ORDER BY position").all().map((r) => ({ ...r })),
      [{ level: "strong", open: 1 }, { level: "strong", open: 0 }],
      "the dated goal is a schedule at Strong; the other only said what is wanted from the courses",
    );
    assert.deepEqual(db.prepare("SELECT purpose FROM subjects ORDER BY position").all().map((r) => r["purpose"]), ["Pass the interview\nLearn more", "Pass the interview\nLearn more"]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get()?.["n"], 4, "the current goals cover both subjects (2 goals x 2 subjects)");
    assert.deepEqual({ ...db.prepare("SELECT due_day, due_spread, due_basis FROM concept_starts").get() }, { due_day: null, due_spread: null, due_basis: null });
    for (const table of ["study_time", "memory_fit", "concept_targets", "review_answers", "review_plans", "review_question_failures"]) {
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.["n"], 0, `${table} starts empty`);
    }
    assert.throws(() => db.prepare("UPDATE subjects SET priority = 'top' WHERE code = 'lip'").run(), /CHECK/);

    // The existing started concept gets its first due day the first time the schedule reads it, and keeps it.
    const first = schedulesOf(loadScheduleContext(db, "2026-12-01")).get("lip-01");
    assert.ok(first !== undefined && first.dueDay > "2026-11-28");
    assert.equal(first.target, 0.9, "the existing dated goal lifts Strong (0.90) until its day (RD-11)");
    assert.equal((db.prepare("SELECT due_day FROM concept_starts").get() as { due_day: string }).due_day, first.dueDay);
    db.close();
  } finally {
    dir.remove();
  }
});

test("the first run and \"Add a subject\" start a subject at Medium, ranked in order, serving only the goals the user ticked (none here)", () => {
  const s = tempStudy();
  try {
    completeFirstRun(s.db, { background: { known: "me", style: "", toward: "" }, goals: [{ name: "One", dueDate: "" }, { name: "Two", dueDate: "2999-01-01" }], subjects: [{ code: "cd", name: "Coding", mode: "taught" }] });
    addLearnerSubject(s.db, { code: "sd", name: "System design", mode: "taught" });
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get()?.["n"], 0, "no tick, no link");
    assert.deepEqual(
      s.db.prepare("SELECT code, priority, rank, position FROM subjects ORDER BY position").all().map((r) => ({ ...r })),
      [{ code: "cd", priority: "medium", rank: 1, position: 1 }, { code: "sd", priority: "medium", rank: 2, position: 2 }],
    );
  } finally {
    s.dispose();
  }
});
