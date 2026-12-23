// The one-time backfill of the whyHere line (scripts/backfill-why-here.ts; the work is in
// src/core/librarian/backfill-why-here.ts). The model is faked: no call reaches Claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { PlanUsage } from "../src/core/calls/plan-usage.ts";
import { type StudyDb } from "../src/core/db.ts";
import { completeFirstRun } from "../src/core/learner.ts";
import { backfillWhyHere, lineProblems, type SubjectResult } from "../src/core/librarian/backfill-why-here.ts";
import { MOVES_RULES, WHY_HERE_RULE } from "../src/core/librarian/library-index.ts";
import { WHY_HERE_DESCRIPTION, conceptSchema } from "../src/core/librarian/plan.ts";
import { insertConcept } from "../src/core/librarian/state.ts";
import type { PlanConcept } from "../src/shared/courses.ts";
import { fakeQuery, resultError, resultOk, type FakeQuery, type ScriptContext } from "./helpers/fake-query.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const NOW = new Date("2026-11-24T20:00:00.000Z");

function concept(key: string, title: string, over: Partial<PlanConcept> = {}): PlanConcept {
  return {
    key,
    title,
    idea: `${title} is one idea, said in one sentence.`,
    terms: [title.toLowerCase()],
    kind: "idea",
    depth: "Understand",
    depthReason: `The course needs ${title}.`,
    prerequisites: [],
    kindOf: null,
    existingNote: null,
    passages: [],
    ...over,
  };
}

/** Puts a plan row in the study folder as an approved plan would. */
function addRow(db: StudyDb, subject: string, position: number, key: string, over: { status?: "done" | "dropped" | "existing" | "shell"; entry?: Partial<PlanConcept> } = {}): void {
  const entry = concept(key, key.toUpperCase(), over.entry ?? {});
  insertConcept(db, { subject, key, noteId: `${subject}-${String(position + 1).padStart(2, "0")}`, position, title: entry.title, depth: entry.depth, depthReason: entry.depthReason, entry, status: over.status ?? "done" }, NOW);
}

/** Two courses, `cd` with four rows and `sd` with two; the older courses have no line on any row. */
function study(): TempStudy {
  const s = tempStudy();
  completeFirstRun(
    s.db,
    {
      background: { known: "I code in Python every day.", style: "", toward: "" },
      goals: [],
      subjects: [
        { code: "cd", name: "Coding", mode: "taught", purpose: "I want to pass the coding interview." },
        { code: "sd", name: "System design", mode: "taught" },
      ],
    },
    () => NOW,
  );
  addRow(s.db, "cd", 0, "a");
  addRow(s.db, "cd", 1, "b", { entry: { whyHere: "You already have this one." } });
  addRow(s.db, "cd", 2, "c", { status: "dropped" });
  addRow(s.db, "cd", 3, "d", { status: "existing", entry: { existingNote: "sd-01" } });
  addRow(s.db, "sd", 0, "e");
  addRow(s.db, "sd", 1, "f");
  return s;
}

/** Every column of every plan row, for checking what a run did and did not change. */
const snapshot = (db: StudyDb) => db.prepare("SELECT * FROM plan_concepts ORDER BY subject_code, position").all().map((r) => ({ ...r }));
const entryOf = (db: StudyDb, subject: string, key: string) => JSON.parse((db.prepare("SELECT entry FROM plan_concepts WHERE subject_code = ? AND key = ?").get(subject, key) as { entry: string }).entry) as PlanConcept;

type Answer = { key: string; whyHere: string }[] | "give-up";

/**
 * A fake model that answers each call with `answers(subject, n)` (n counts the answers for that subject, so a
 * second answer is the rewrite after a refusal). It records what the output tool said to each answer.
 */
function model(answers: (subject: string, n: number, prompt: string) => Answer): { query: FakeQuery; replies: string[] } {
  const counts = new Map<string, number>();
  const replies: string[] = [];
  const query = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    const subject = /subject code (\w+)/.exec(ctx.prompt)?.[1] ?? "??";
    for (let attempt = 0; attempt < 2; attempt++) {
      const n = (counts.get(subject) ?? 0) + 1;
      counts.set(subject, n);
      const answer = answers(subject, n, ctx.prompt);
      if (answer === "give-up") return [resultError("something odd")];
      const reply = await ctx.callTool({ lines: answer });
      replies.push(reply.text);
      if (!reply.isError) break;
    }
    return [resultOk()];
  });
  return { query, replies };
}

const line = (key: string) => `You need ${key} to pass the coding interview.`;
const lines = (...keys: string[]) => keys.map((key) => ({ key, whyHere: line(key) }));

/** The right answer for any prompt: a line for each key the prompt lists as needing one. */
const rightAnswer = (_subject: string, _n: number, prompt: string): Answer => lines(...[...prompt.matchAll(/^- key: (\S+)$/gm)].map((m) => m[1] as string));

test("lines are written only where missing: a row with a line and a dropped row are left alone, and nothing else about a row changes", async () => {
  const s = study();
  try {
    const before = snapshot(s.db);
    const m = model(rightAnswer);
    const results: SubjectResult[] = [];
    const all = await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir }, onResult: (r) => results.push(r) }, { dryRun: false });
    assert.deepEqual(all, results, "each result was reported as it was known");
    assert.deepEqual(
      all.map((r) => [r.subject, r.status, r.status === "written" ? r.written : null]),
      [["cd", "written", 2], ["sd", "written", 2]],
    );
    assert.equal(m.query.seen.length, 2, "one call for each subject");

    // The call for cd: the learner lines, the two rows that need a line, the row that has one as context, no dropped row.
    const prompt = m.query.seen[0]!.prompt;
    assert.match(prompt, /Coding course \(subject code cd\)/);
    assert.match(prompt, /I code in Python every day\./);
    assert.match(prompt, /What the learner wants from this course, in their own words:\nI want to pass the coding interview\./);
    assert.deepEqual([...prompt.matchAll(/^- key: (\S+)$/gm)].map((x) => x[1]), ["a", "d"]);
    assert.match(prompt, /- b: B\. Its line: You already have this one\./);
    assert.doesNotMatch(prompt, /\bc\b.*C is one idea/s, "a dropped row is not shown");
    assert.match(prompt, /idea: A is one idea, said in one sentence\./);
    assert.match(prompt, /depth: Understand\n {2}why that depth: The course needs A\./);

    assert.equal(entryOf(s.db, "cd", "a").whyHere, line("a"));
    assert.equal(entryOf(s.db, "cd", "b").whyHere, "You already have this one.", "a line already there is kept");
    assert.equal(entryOf(s.db, "cd", "c").whyHere, undefined, "a dropped row gets none");
    assert.equal(entryOf(s.db, "cd", "d").whyHere, line("d"));
    assert.equal(entryOf(s.db, "sd", "e").whyHere, line("e"));

    // Every other column and every other field of the entry is as it was.
    const after = snapshot(s.db);
    for (let i = 0; i < before.length; i++) {
      const { entry: oldEntry, ...oldRest } = before[i] as Record<string, unknown>;
      const { entry: newEntry, ...newRest } = after[i] as Record<string, unknown>;
      assert.deepEqual(newRest, oldRest);
      const { whyHere: _w, ...newFields } = JSON.parse(newEntry as string) as Record<string, unknown>;
      const { whyHere: _o, ...oldFields } = JSON.parse(oldEntry as string) as Record<string, unknown>;
      assert.deepEqual(newFields, oldFields);
    }

    // The call is saved like the app's other model calls, on the course planner's job.
    const logged = s.db.prepare("SELECT job, outcome FROM model_calls ORDER BY id").all().map((r) => ({ ...r }));
    assert.deepEqual(logged, [{ job: "course_planner", outcome: "ok" }, { job: "course_planner", outcome: "ok" }]);

    // A second run is safe: nothing is missing, so it makes no call and writes nothing.
    const again = await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir } }, { dryRun: false });
    assert.deepEqual(again.map((r) => r.status), ["nothing-to-do", "nothing-to-do"]);
    assert.equal(m.query.seen.length, 2, "no new call");
    assert.deepEqual(snapshot(s.db), after);
  } finally {
    s.dispose();
  }
});

test("a dry run makes the call and gives the lines but writes nothing; one subject can be named", async () => {
  const s = study();
  try {
    const before = snapshot(s.db);
    const m = model(rightAnswer);
    const [only, ...rest] = await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir } }, { dryRun: true, subject: "sd" });
    assert.equal(rest.length, 0);
    assert.equal(only?.status, "dry-run");
    if (only?.status !== "dry-run") return;
    assert.deepEqual(only.lines.map((l) => [l.key, l.title, l.whyHere]), [["e", "E", line("e")], ["f", "F", line("f")]]);
    assert.equal(only.written, 0);
    assert.deepEqual(snapshot(s.db), before);
    assert.equal(m.query.seen.length, 1, "only the named subject was called");
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM model_calls").get() as { n: number }).n, 1, "the dry run's call is saved too");
    await assert.rejects(backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir } }, { dryRun: true, subject: "zz" }), /no plan rows/);
  } finally {
    s.dispose();
  }
});

test("a missing key is sent back once with the problem listed, and the corrected answer is written", async () => {
  const s = study();
  try {
    const m = model((subject, n, prompt) => {
      const all = rightAnswer(subject, n, prompt) as { key: string; whyHere: string }[];
      return subject === "cd" && n === 1 ? all.filter((l) => l.key !== "d") : all;
    });
    const results = await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir } }, { dryRun: false, subject: "cd" });
    assert.equal(results[0]?.status, "written");
    assert.match(m.replies[0] as string, /no line: d/, "the problem names the missing concept");
    assert.equal(entryOf(s.db, "cd", "d").whyHere, line("d"));
    assert.equal(entryOf(s.db, "cd", "a").whyHere, line("a"));
    assert.equal(m.query.seen.length, 1, "the rewrite is part of the same call");
  } finally {
    s.dispose();
  }
});

test("a repeated key is sent back, and a second failure changes nothing for that subject while the next subject goes on", async () => {
  const s = study();
  try {
    const before = snapshot(s.db);
    const m = model((subject, n, prompt) => {
      const all = rightAnswer(subject, n, prompt) as { key: string; whyHere: string }[];
      return subject === "cd" ? [...all, { key: "a", whyHere: "You use it again and again here." }] : all;
    });
    const results = await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir } }, { dryRun: false });
    assert.match(m.replies[0] as string, /more than once: a \(2 times\)/);
    assert.deepEqual(results.map((r) => [r.subject, r.status]), [["cd", "refused"], ["sd", "written"]]);
    const after = snapshot(s.db);
    assert.deepEqual(after.filter((r) => r["subject_code"] === "cd"), before.filter((r) => r["subject_code"] === "cd"), "cd is unchanged");
    assert.equal(entryOf(s.db, "sd", "e").whyHere, line("e"));
    const logged = s.db.prepare("SELECT outcome FROM model_calls ORDER BY id").all().map((r) => r["outcome"]);
    assert.deepEqual(logged, ["refused_shape", "ok"]);
  } finally {
    s.dispose();
  }
});

test("a key the prompt did not list and a line too short or blank are problems", () => {
  const ask = ["a", "b"];
  assert.deepEqual(lineProblems({ lines: lines("a", "b") }, ask), []);
  assert.match(lineProblems({ lines: lines("a", "b", "zz") }, ask).join(" "), /not among the concepts that need a line: zz/);
  assert.match(lineProblems({ lines: [...lines("a"), { key: "b", whyHere: "         " }] }, ask).join(" "), /empty line: b/);
  // The schema also refuses a line shorter than the planner's own minimum.
  assert.equal(conceptSchema.shape.whyHere.safeParse("short").success, false);
  assert.equal(conceptSchema.shape.whyHere.safeParse("You need it here.").success, true);
});

test("the instruction repeats the planner's own words for the line", async () => {
  const s = study();
  try {
    const m = model(rightAnswer);
    await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir } }, { dryRun: true, subject: "sd" });
    const system = (JSON.parse((s.db.prepare("SELECT input FROM model_calls").get() as { input: string }).input) as { system: string }).system;
    assert.ok(MOVES_RULES.includes(WHY_HERE_RULE), "the planners are told the same sentence");
    assert.ok(system.includes(WHY_HERE_RULE), "the planner's sentence is in the system prompt");
    assert.ok(system.includes(WHY_HERE_DESCRIPTION), "the planner's description of the field is in the system prompt");
  } finally {
    s.dispose();
  }
});

test("the usage stop holds the run: no call is made and the next subjects are not started", async () => {
  const s = study();
  try {
    const clock = { value: NOW };
    // 95% of the 5-hour window is over the app's 90% default.
    const usage = new PlanUsage({
      db: s.db,
      clock: () => clock.value,
      reader: async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 95, resets_at: "2026-11-24T23:00:00.000Z" }, seven_day: { utilization: 10, resets_at: "2099-11-29T08:00:00.000Z" } } }),
    });
    const m = model(rightAnswer);
    const before = snapshot(s.db);
    const results = await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir }, usage }, { dryRun: false });
    assert.deepEqual(results.map((r) => r.status), ["held"]);
    assert.match((results[0] as { reason: string }).reason, /Your Claude usage is at 95%/);
    assert.equal(m.query.seen.length, 0);
    assert.deepEqual(snapshot(s.db), before);
  } finally {
    s.dispose();
  }
});

test("a failed call (not a refused answer) stops the run, and what an earlier subject got stays written", async () => {
  const s = study();
  try {
    // The model gives nothing for sd (it never calls the output tool), so the call fails as an error.
    const m = model((subject, n, prompt) => (subject === "sd" ? "give-up" : rightAnswer(subject, n, prompt)));
    const results = await backfillWhyHere({ db: s.db, call: { query: m.query, tempRoot: s.dir } }, { dryRun: false });
    assert.deepEqual(results.map((r) => [r.subject, r.status]), [["cd", "written"], ["sd", "failed"]]);
    assert.equal(entryOf(s.db, "cd", "a").whyHere, line("a"));
    assert.equal(entryOf(s.db, "sd", "e").whyHere, undefined);
  } finally {
    s.dispose();
  }
});
