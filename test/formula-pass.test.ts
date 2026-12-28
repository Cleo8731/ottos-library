// The formula pass (src/core/librarian/formula-pass.ts): it offers the notes that show maths as plain text, takes a backup first,
// rewrites each note's maths through the notes store only when code finds nothing else changed, and keeps a note as it was when its
// rewrite fails the checks twice. The model is faked: no call reaches Claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { PlanUsage } from "../src/core/calls/plan-usage.ts";
import { FormulaPass, showsPlainMaths, waitingNotes } from "../src/core/librarian/formula-pass.ts";
import { NoteStore, modelWriter } from "../src/core/notes/store.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { currentReviewQuestion } from "../src/core/review/question-store.ts";
import { QuestionQueue } from "../src/core/review/queue.ts";
import { scriptedTeacher, simpleLesson } from "./helpers/lesson-fixtures.ts";
import { addQuestion } from "./helpers/review-fixture.ts";
import type { NoteDraft } from "../src/shared/notes.ts";
import { fakeQuery, resultOk, type ScriptContext } from "./helpers/fake-query.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const BODIES: Record<string, string> = {
  // Plain-text maths, with money beside it.
  "fi-01": "A sum grows as FV = PV × (1 + r)^t over t years.⟦c1⟧ A $100 deposit at 5% grows to $105 in one year.",
  // Plain-text maths.
  "fi-02": "The rate is r = 0.05 for this course.⟦c1⟧",
  // No maths: never offered.
  "fi-03": "Markets set prices through trade.⟦c1⟧",
  // Already written with a formula: never offered.
  "fi-04": "The square $x^2$ grows fast.⟦c1⟧",
};

/** The right rewrite of each note offered. */
const REWRITES: Record<string, string> = {
  "fi-01": String.raw`A sum grows as $\text{FV} = \text{PV} \times (1 + r)^t$ over $t$ years.⟦c1⟧ A $100 deposit at 5% grows to $105 in one year.`,
  "fi-02": "The rate is $r = 0.05$ for this course.⟦c1⟧",
};

const draft = (id: string): NoteDraft => ({ id, title: `Note ${id}`, subject: "Finance", terms: [id], prerequisites: [], followsFrom: [], kindOf: null, sources: [], body: BODIES[id] as string });

async function study(): Promise<{ s: TempStudy; notes: NoteStore }> {
  const s = tempStudy();
  const notes = await NoteStore.open(s.dir, s.db);
  for (const id of Object.keys(BODIES)) await notes.write({
    draft: draft(id), by: modelWriter({ model: "test", effort: "none" }), what: `Add ${id}`, why: "A test note.",
    claims: { claims: [{ id: "c1", basis: { kind: "computed", detail: "By substitution." }, status: "cited" }] },
  });
  return { s, notes };
}

/** A fake model: `answer(id, n)` gives the n-th answer for a note (the second is the rewrite after a refusal). */
function model(answer: (id: string, n: number) => string) {
  const counts = new Map<string, number>();
  const replies: string[] = [];
  const query = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    const id = /the note (\w+-\d+)/.exec(ctx.prompt)?.[1] ?? "??";
    for (let attempt = 0; attempt < 2; attempt++) {
      const n = (counts.get(id) ?? 0) + 1;
      counts.set(id, n);
      const reply = await ctx.callTool({ body: answer(id, n) });
      replies.push(reply.text);
      if (!reply.isError) break;
    }
    return [resultOk()];
  });
  return { query, replies };
}

test("a note is offered when it shows maths as plain text and has no formula yet", () => {
  assert.deepEqual(
    Object.entries(BODIES).map(([id, body]) => [id, showsPlainMaths(body)]),
    [["fi-01", true], ["fi-02", true], ["fi-03", false], ["fi-04", false]],
  );
  assert.equal(showsPlainMaths("Definition.\n\n```text\nRA = RF + βA × MRP\n```"), true, "formula lines in a text block");
  assert.equal(showsPlainMaths("```python\nx = 1\n```"), false, "code is not maths");
  // A programming note speaks of its program's values, in code and beside it, and shows what the program prints.
  const program = "```cpp\nint n = 3;\n```";
  assert.equal(showsPlainMaths("Set it with `int k = 5;` first."), false, "code inside a sentence is not maths");
  assert.equal(showsPlainMaths("The loop starts with `n` = 3."), false, "nor is the value of a name of the program");
  assert.equal(showsPlainMaths(`${program}\n\nIt prints:\n\n\`\`\`text\ntotal = 7\n\`\`\``), false, "nor is what a program prints");
  assert.equal(showsPlainMaths(`${program}\n\nThe loop runs n² times.`), true, "a maths sign beside a program is maths");
});

test("the card and its queue follow edits, new notes and completed checks in note number order", async () => {
  const { s, notes } = await study();
  try {
    const pass = new FormulaPass({ db: s.db, notes, backup: async () => ({ ok: true, error: null }) });
    assert.equal(pass.view().waiting, 2);
    const save = (id: string, body: string) => notes.write({
      draft: { ...draft(id), body }, by: modelWriter({ model: "test", effort: "none" }), what: "Set the rate", why: "Test the offer.",
    });
    await save("fi-02", REWRITES["fi-02"]!);
    await save("fi-03", "The rate is r = 0.02.");
    await save("fi-100", "The rate is r = 0.03.");
    await save("fi-12", "The rate is r = 0.04.");
    s.db.prepare("INSERT INTO formula_pass VALUES ('fi-01', 'unchanged', 'x')").run();
    assert.equal(pass.view().waiting, 3);
    assert.deepEqual(waitingNotes(s.db, notes).map((n) => n.id), ["fi-03", "fi-12", "fi-100"]);
  } finally {
    s.dispose();
  }
});

test("the pass takes a backup, rewrites only the maths, saves each note as one commit whose meaning did not change, and offers nothing after", async () => {
  const { s, notes } = await study();
  try {
    const order: string[] = [];
    // fi-01's first answer adds a word: the checks refuse it, and the second answer is right.
    const m = model((id, n) => {
      order.push(`call ${id}`);
      return id === "fi-01" && n === 1 ? (REWRITES[id] as string).replace("A sum grows", "A sum simply grows") : (REWRITES[id] as string);
    });
    const pass = new FormulaPass({ db: s.db, notes, call: { query: m.query, tempRoot: s.dir }, backup: async () => (order.push("backup"), { ok: true, error: null }) });
    assert.equal(pass.view().phase, "offer");
    assert.equal(pass.view().waiting, 2);
    assert.equal(pass.start().phase, "backing-up");
    await pass.idle();

    assert.equal(order[0], "backup", "the backup comes before any call");
    assert.ok(m.replies.some((r) => /These words are new in the text: simply/.test(r)), "the refused answer was told the problem");
    const view = pass.view();
    assert.deepEqual([view.phase, view.total, view.rewritten, view.unchanged, view.kept.length, view.waiting], ["done", 2, 2, 0, 0, 0]);
    for (const id of ["fi-01", "fi-02"]) {
      const note = notes.read(id);
      assert.equal(note?.body, REWRITES[id]);
      assert.equal(note?.revised.length, 1);
      assert.equal(note?.revised[0]?.meaningChanged, false);
    }
    assert.equal(notes.read("fi-03")?.body, BODIES["fi-03"], "a note with no maths is not touched");
    assert.match((await notes.history("fi-01"))[0]?.what ?? "", /Write the maths of fi-01 as formulas/);
    assert.deepEqual(s.db.prepare("SELECT note_id, outcome FROM formula_pass ORDER BY note_id").all().map((r) => ({ ...r })), [
      { note_id: "fi-01", outcome: "rewritten" },
      { note_id: "fi-02", outcome: "rewritten" },
    ]);
    // Closed after the run, and a later run of the app offers nothing: every note is finished.
    assert.equal(pass.dismiss().phase, "none");
    assert.equal(new FormulaPass({ db: s.db, notes, backup: async () => ({ ok: true, error: null }) }).view().phase, "none");
  } finally {
    s.dispose();
  }
});

test("a formula pass updates fingerprints on an unfinished lesson and a waiting question without another writing", async () => {
  const { s, notes } = await study();
  try {
    const id = "fi-01";
    const query = scriptedTeacher([simpleLesson(id)]);
    const deps = { db: s.db, studyDir: s.dir, notes };
    const lessons = new LessonService({ ...deps, query, tempRoot: s.dir });
    const first = await lessons.open(id);
    assert.ok(first.ok);
    lessons.saveAnswers(first.view.lessonId, { q1: { kind: "idk" } });
    const before = noteHash(s.dir, id);
    // A question written before claim fingerprints were kept.
    const question = addQuestion(s.db, id, { hash: before });
    const row = () => s.db.prepare("SELECT note_hash, note_uses, answers FROM lessons WHERE id = ?").get(first.view.lessonId)!;
    const saved = row();
    const pass = new FormulaPass({ db: s.db, notes, call: { query: model((key) => REWRITES[key]!).query, tempRoot: s.dir }, backup: async () => ({ ok: true, error: null }) });
    pass.start();
    await pass.idle();
    const after = noteHash(s.dir, id);
    assert.notEqual(before, after);
    assert.notEqual(row().note_uses, saved.note_uses);
    assert.equal(row().note_hash, after);
    assert.equal(row().answers, saved.answers);
    assert.notEqual(saved.answers, "{}");
    assert.equal(currentReviewQuestion(s.db, id)?.noteHash, after);
    const next = await lessons.open(id);
    assert.equal(next.ok && next.view.lessonId, first.view.lessonId);
    const queue = new QuestionQueue({ ...deps, call: { query, tempRoot: s.dir } });
    assert.deepEqual(await queue.prepareForOpening([id]), { outOfDate: [], outcomes: [] });
    assert.equal(currentReviewQuestion(s.db, id)?.id, question);
    assert.equal(query.seen.length, 1);
  } finally {
    s.dispose();
  }
});

test("a note whose rewrite fails the checks twice is kept as it was, named on the card, and offered again later", async () => {
  const { s, notes } = await study();
  try {
    // fi-02's answers change its number both times.
    const m = model((id) => (id === "fi-02" ? "The rate is $r = 0.5$ for this course.⟦c1⟧" : (REWRITES[id] as string)));
    const pass = new FormulaPass({ db: s.db, notes, call: { query: m.query, tempRoot: s.dir }, backup: async () => ({ ok: true, error: null }) });
    pass.start();
    await pass.idle();
    const view = pass.view();
    assert.deepEqual([view.phase, view.rewritten, view.kept.map((k) => k.id)], ["done", 1, ["fi-02"]]);
    assert.match(view.kept[0]?.reason ?? "", /did not pass the checks twice/);
    assert.equal(notes.read("fi-02")?.body, BODIES["fi-02"]);
    assert.equal(notes.read("fi-02")?.revised.length, 0);
    assert.equal(new FormulaPass({ db: s.db, notes, backup: async () => ({ ok: true, error: null }) }).view().waiting, 1);
  } finally {
    s.dispose();
  }
});

test("a failed backup changes nothing and makes no call", async () => {
  const { s, notes } = await study();
  try {
    const m = model((id) => REWRITES[id] as string);
    const pass = new FormulaPass({ db: s.db, notes, call: { query: m.query, tempRoot: s.dir }, backup: async () => ({ ok: false, error: "the disk is full" }) });
    pass.start();
    await pass.idle();
    assert.equal(pass.view().phase, "stopped");
    assert.match(pass.view().problem ?? "", /backup before the pass failed, so no note was changed: the disk is full/);
    assert.equal(m.query.seen.length, 0);
    assert.equal(notes.read("fi-01")?.body, BODIES["fi-01"]);
  } finally {
    s.dispose();
  }
});

test("the usage stop holds the notes not started, and Go on anyway rewrites them", async () => {
  const { s, notes } = await study();
  try {
    const usage = new PlanUsage({
      db: s.db,
      clock: () => new Date("2026-11-24T20:00:00.000Z"),
      reader: async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 95, resets_at: "2026-11-24T23:00:00.000Z" }, seven_day: { utilization: 10, resets_at: "2099-11-29T08:00:00.000Z" } } }),
    });
    const m = model((id) => REWRITES[id] as string);
    const pass = new FormulaPass({ db: s.db, notes, usage, call: { query: m.query, tempRoot: s.dir }, backup: async () => ({ ok: true, error: null }) });
    pass.start();
    await pass.idle();
    assert.equal(pass.view().phase, "held");
    assert.match(pass.view().problem ?? "", /Go on anyway rewrites them now/);
    assert.equal(pass.view().waiting, 2);
    assert.equal(m.query.seen.length, 0);
    pass.start();
    await pass.idle();
    assert.deepEqual([pass.view().phase, pass.view().rewritten], ["done", 2]);
  } finally {
    s.dispose();
  }
});
