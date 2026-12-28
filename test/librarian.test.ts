import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { saveSetting } from "../src/core/calls/settings.ts";
import { UNKNOWN_RESET_WAIT_MS } from "../src/core/calls/outage.ts";
import { Librarian, WRITE_CONCURRENCY } from "../src/core/librarian/librarian.ts";
import { devPlanSize, type PlanSize } from "../src/core/librarian/planner.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { conceptRows, getPause, insertMore, insertRefine, moreRows, refineRows, updateMore, updateRefine } from "../src/core/librarian/state.ts";
import { isReady, type ClaimsFile } from "../src/shared/claims.ts";
import { failedTurn, fakeCodex } from "./helpers/fake-codex.ts";
import { RESET, fixture, firstRun, goodNote, planFor, type Fixture } from "./helpers/librarian-fixture.ts";

const after = (f: Fixture, iso: string): void => void (f.now.value = new Date(iso));
const subject = (f: Fixture, code: string) => coursesView(f.study.db).subjects.find((s) => s.code === code)!;
const claimsOf = (f: Fixture, id: string): ClaimsFile => JSON.parse(readFileSync(join(f.study.dir, "notes", `${id}.claims.json`), "utf8")) as ClaimsFile;

/** Plans both subjects and waits for the plans' yes page. */
async function planned(f: Fixture): Promise<void> {
  firstRun(f);
  f.librarian.start();
  await f.librarian.idle();
}

test("each subject is planned once, saved pages become sources, and the plan waits for the yes", async () => {
  const f = await fixture();
  try {
    await planned(f);
    assert.deepEqual(f.calls.sort(), ["plan:cd", "plan:sd"]);
    for (const code of ["cd", "sd"]) {
      const view = subject(f, code);
      assert.equal(view.stage, "ready");
      assert.deepEqual(view.sections.map((s) => s.title), ["Basics", "Patterns"]);
      assert.deepEqual(view.sections.flatMap((s) => s.concepts.map((c) => c.key)), ["hash-map", "binary-search", "two-pointers"]);
      assert.equal(view.sections[1]?.concepts[0]?.prerequisites[0], "Binary search");
      assert.equal(view.sections[0]?.concepts[1]?.neededBy[0], "Two pointers");
    }
    // The page both planners saved is one source, serving both subjects.
    assert.deepEqual(f.sources.list().map((r) => [r.id, r.short, r.subjects]), [["web-01", "Search docs", ["cd", "sd"]]]);
    // Nothing is written before the yes.
    assert.equal(f.notes.list().length, 0);
    assert.equal(conceptRows(f.study.db).length, 0);
  } finally {
    f.dispose();
  }
});

test("after the yes, notes are written in teaching order and committed with their claims", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.setDepth("cd", "binary-search", "Understand");
    f.librarian.setDropped("cd", "hash-map", true);
    assert.equal(subject(f, "cd").sections[0]?.concepts[0]?.dropped, true);
    assert.equal(subject(f, "cd").sections[0]?.concepts[1]?.depth, "Understand");
    f.calls.length = 0;
    f.librarian.approve("cd");
    await f.librarian.idle();

    assert.deepEqual(f.calls, ["write:cd-01", "write:cd-02"]);
    assert.deepEqual(f.changes.committed, ["cd-01", "cd-02"]);
    const rows = conceptRows(f.study.db, "cd");
    assert.deepEqual(rows.map((r) => [r.key, r.noteId, r.depth, r.status]), [
      ["binary-search", "cd-01", "Understand", "done"],
      ["two-pointers", "cd-02", "Apply", "done"],
    ]);
    assert.equal(subject(f, "cd").stage, "done");

    const second = f.notes.read("cd-02");
    assert.ok(second);
    assert.equal(second.title, "Two pointers");
    assert.equal(second.subject, "Coding");
    assert.deepEqual(second.prerequisites, ["cd-01"]);
    assert.deepEqual(second.sources, [{ id: "web-01", kind: "web" }]);
    assert.equal(second.author.by, "claude-opus-5-5");
    const file = claimsOf(f, "cd-02");
    assert.equal(isReady(file), true);
    assert.deepEqual(Object.keys(file), ["claims"]);
    assert.deepEqual(file.claims.map((c) => [c.id, c.status, c.basis.kind]), [
      ["c1", "cited", "quote"],
      ["c2", "cited", "quote"],
      ["c3", "cited", "quote"],
      ["c4", "cited", "computed"],
    ]);
    const quote = file.claims[0]?.basis;
    assert.ok(quote?.kind === "quote");
    assert.equal(quote.source, "web-01");
    assert.equal(quote.quote, "Binary search finds an item in a sorted list by halving the range at each step.", "the claim keeps the quote as the writer gave it");
    assert.ok(existsSync(join(f.study.dir, "notes", "cd-01.md")));
    // The note's commit says who wrote it and why.
    const history = await f.notes.history("cd-02");
    assert.match(history[0]?.what ?? "", /Add the note on Two pointers/);

    // The second note was given the first note's text and the detail it sets up (M28.3).
    const prompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Write the note cd-02"));
    assert.ok(prompt);
    assert.match(prompt, /builds on a detail an earlier note set up/);
    assert.match(prompt, /the halving of a sorted range, written as lo and hi/);
    assert.match(prompt, /- cd-01 "Binary search":/);
    // It has the first note as the learner has it, its example and traps too, and only once though the plan names it twice.
    const read = (f.notes.read("cd-01")?.body ?? "").replace(/⟦c\d+⟧/g, "").trim().split("\n").filter((l) => l !== "");
    for (const line of read) assert.ok(prompt.includes(`  > ${line}`), `the writer reads "${line.slice(0, 60)}"`);
    assert.equal(prompt.split(`  > ${read.at(-1)}`).length, 2);
    const first = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Write the note cd-01"));
    assert.match(first ?? "", /deliberately set up details/);
  } finally {
    f.dispose();
  }
});

test("the note writer can open another note of the Library while it writes", async () => {
  const f = await fixture({ writerReads: (noteId) => (noteId === "cd-02" ? ["cd-01"] : []) });
  try {
    await planned(f);
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.match(f.noteReads[0] ?? "", /^cd-01: /);
    assert.match(f.noteReads[0] ?? "", /\*\*Traps\.\*\*/);
  } finally {
    f.dispose();
  }
});

test("independent writers share a source list and the dependent writer reads it afresh", async () => {
  const f = await fixture();
  try {
    await planned(f);
    const events: string[] = [];
    const forSubject = f.sources.forSubject.bind(f.sources);
    f.sources.forSubject = (subject) => {
      events.push(subject);
      return forSubject(subject);
    };
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.deepEqual(events, ["cd", "cd"]);
    assert.deepEqual(f.changes.committed, ["cd-01", "cd-02", "cd-03"]);
  } finally {
    f.dispose();
  }
});

test("notes that do not depend on each other are written together, up to three, and a dependent one waits", async () => {
  const f = await fixture({ hold: true });
  try {
    await planned(f);
    f.calls.length = 0;
    f.librarian.approve("sd");
    // While writing, the progress view says what is being written and what waits.
    await new Promise((r) => setTimeout(r, 10));
    const midway = subject(f, "sd").queue;
    assert.deepEqual(midway.map((q) => q.status), ["writing", "writing", "queued"]);
    assert.deepEqual(midway[2]?.waitingFor, ["Binary search"]);
    await f.librarian.idle();

    assert.equal(f.peak(), 2, "hash map and binary search ran together; two pointers waited for binary search");
    const writes = f.calls.filter((c) => c.startsWith("write:"));
    assert.deepEqual(new Set(writes.slice(0, 2)), new Set(["write:sd-01", "write:sd-02"]));
    assert.equal(writes[2], "write:sd-03");
    const last = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Write the note sd-03"));
    assert.match(last ?? "", /builds on a detail an earlier note set up/, "two pointers started only after binary search was committed, so it was given that note's text");
  } finally {
    f.dispose();
  }
});

test("a writer's claim from a source that was never saved goes back inside the call once; if the rewrite is refused too, the note is shown as failed at once, with no second start", async () => {
  const f = await fixture({ note: (id, n) => (id === "cd-01" && n === 1 ? goodNote({ unsavedSource: true }) : goodNote({ prerequisites: id === "cd-02" ? ["cd-01"] : [] })) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.deepEqual(f.calls.filter((c) => c.startsWith("write:")), ["write:cd-01"], "a refused answer would meet the same wall again, so it is not started again by itself");
    const rows = f.study.db.prepare("SELECT outcome, attempts, error FROM model_calls WHERE job = 'note_writer' ORDER BY id").all() as { outcome: string; attempts: number; error: string | null }[];
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.outcome, "refused_shape");
    assert.equal(rows[0]?.attempts, 2);
    assert.match(rows[0]?.error ?? "", /has not been saved/);
    assert.equal(subject(f, "cd").queue[0]?.status, "failed");
    assert.equal(conceptRows(f.study.db, "cd")[0]?.attempts, 1);
  } finally {
    f.dispose();
  }
});

test("a note whose output is refused is shown as failed; Try again writes it fresh, and a note that waited goes on", async () => {
  const f = await fixture({ note: (id, n) => (id === "cd-01" && n <= 1 ? goodNote({ unsavedSource: true }) : undefined) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();

    assert.equal(f.notes.read("cd-01"), null, "a refused note is not committed");
    const queue = subject(f, "cd").queue;
    assert.equal(queue[0]?.status, "failed");
    assert.match(queue[0]?.problem ?? "", /did not pass the app's checks/);
    assert.equal(queue[1]?.status, "queued");
    assert.deepEqual(queue[1]?.waitingFor, ["Binary search"]);
    assert.equal(subject(f, "cd").stage, "writing");

    // Sent back for another try: a fresh write, then the note that waited for it.
    f.calls.length = 0;
    f.librarian.retryNote("cd", "binary-search");
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["write:cd-01", "write:cd-02"]);
    assert.deepEqual(subject(f, "cd").queue.map((q) => q.status), ["done", "done"]);
  } finally {
    f.dispose();
  }
});

test("a note's model call that fails twice is shown as failed with the reason, not as a program error", async () => {
  const f = await fixture({ note: (id) => (id === "cd-01" ? "error" : undefined) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    const first = subject(f, "cd").queue[0];
    assert.equal(first?.status, "failed");
    assert.match(first?.problem ?? "", /model call failed/);
    assert.equal(conceptRows(f.study.db, "cd")[0]?.attempts, 2, "the note was started twice by itself");
  } finally {
    f.dispose();
  }
});

test("a note that meets a passing failure is started once more by itself and then written", async () => {
  const f = await fixture({ note: (id, n) => (id === "cd-01" && n === 1 ? "error" : undefined) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.deepEqual(f.calls.filter((c) => c.startsWith("write:")), ["write:cd-01", "write:cd-01", "write:cd-02"]);
    assert.deepEqual(subject(f, "cd").queue.map((q) => q.status), ["done", "done"]);
  } finally {
    f.dispose();
  }
});

test("a note the model declines is started only once, and its failure names the model, its reason and where another model is chosen", async () => {
  const f = await fixture({ note: (id) => (id === "cd-01" ? "declined" : undefined) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.deepEqual(f.calls.filter((c) => c.startsWith("write:")), ["write:cd-01"], "never sent again by itself");
    const first = subject(f, "cd").queue[0];
    assert.equal(first?.status, "failed");
    assert.equal(
      first?.problem,
      'Opus 5.5 declined to do this: "I will not write this note." The same model will most likely decline it again. To go ahead, choose another model for Note writing in Settings > LLM, under Models by job.',
    );
  } finally {
    f.dispose();
  }
});

test("dropping a failed concept lets the notes that waited for it go on without it", async () => {
  const f = await fixture({ note: (id) => (id === "cd-01" ? "error" : undefined) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    f.librarian.dropNote("cd", "binary-search");
    await f.librarian.idle();
    assert.deepEqual(subject(f, "cd").queue.map((q) => q.status), ["dropped", "done"]);
    const note = f.notes.read("cd-02");
    assert.deepEqual(note?.prerequisites, [], "the dropped note is not a prerequisite");
    assert.doesNotMatch(f.model.seen.map((s) => s.prompt).find((p) => p.includes("Write the note cd-02")) ?? "", /builds on a detail/);
  } finally {
    f.dispose();
  }
});

test("at the plan's usage limit the queue pauses, says so, and goes on after the reset; the pause survives a reopen", async () => {
  const f = await fixture({ note: (id, n) => (id === "cd-02" && n === 1 ? "limit" : goodNote({ prerequisites: id === "cd-02" ? ["cd-01"] : [] })) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();

    // cd-01 was written; cd-02 hit the limit and is waiting, not failed.
    assert.deepEqual(f.changes.committed, ["cd-01"]);
    const pause = getPause(f.study.db);
    assert.equal(pause?.why, "usage_limit");
    assert.equal(pause?.until, RESET);
    const view = coursesView(f.study.db);
    assert.match(view.pause?.text ?? "", /usage limit/);
    assert.equal(view.subjects.find((s) => s.code === "cd")?.queue[1]?.status, "queued");
    const callsAtPause = f.calls.length;

    // Before the reset nothing starts, even when the Librarian is poked; a reopened app (a new Librarian) holds too.
    f.librarian.kick();
    await f.librarian.idle();
    assert.equal(f.calls.length, callsAtPause);
    const reopened = new Librarian({ db: f.study.db, notes: f.notes, sources: f.sources, call: { query: f.model, tempRoot: f.study.dir }, clock: () => f.now.value, page: { fetch: undefined as never }, planSize: devPlanSize("3") as PlanSize, schedule: () => ({ cancel: () => undefined }) });
    reopened.start();
    await reopened.idle();
    assert.equal(f.calls.length, callsAtPause);

    // After the reset time the reopened app carries on and finishes the course.
    after(f, "2026-11-25T01:05:00.000Z");
    reopened.kick();
    await reopened.idle();
    assert.equal(getPause(f.study.db), null);
    assert.deepEqual(subject(f, "cd").queue.map((q) => q.status), ["done", "done"]);
    assert.deepEqual(f.calls.filter((c) => c.startsWith("write:")), ["write:cd-01", "write:cd-02", "write:cd-02"]);
    reopened.stop();
  } finally {
    f.dispose();
  }
});

test("work that was in flight when the app closed goes back in the queue and is done again", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.equal(subject(f, "cd").stage, "done");

    // The app was closed in the middle of writing a note: it was left "writing".
    f.study.db.prepare("UPDATE plan_concepts SET status = 'writing' WHERE note_id = 'cd-02'").run();
    f.calls.length = 0;
    const reopened = new Librarian({ db: f.study.db, notes: f.notes, sources: f.sources, call: { query: f.model, tempRoot: f.study.dir }, clock: () => f.now.value, page: { fetch: undefined as never }, planSize: devPlanSize("3") as PlanSize, schedule: () => ({ cancel: () => undefined }) });
    reopened.start();
    await reopened.idle();
    // cd-02 is written again over its old note (an identical note changes nothing).
    assert.deepEqual(f.calls, ["write:cd-02"]);
    assert.equal(subject(f, "cd").queue[1]?.status, "done");
    reopened.stop();
  } finally {
    f.dispose();
  }
});

test("a plan that was being made when the app closed is shown as stopped, and is not started again by itself", async () => {
  const f = await fixture();
  try {
    await planned(f);
    // The app was closed in the middle of three long jobs: a course plan, a plan for new pages and a refine.
    f.study.db.prepare("UPDATE course_plans SET status = 'planning' WHERE subject_code = 'sd'").run();
    const moreId = insertMore(f.study.db, "cd", []);
    updateMore(f.study.db, moreId, { status: "planning" });
    const refineId = insertRefine(f.study.db, { subject: "cd", target: "plan", moreId: null, text: "Add heaps", sources: [], status: "queued" }, f.now.value);
    updateRefine(f.study.db, refineId, { status: "running" });
    f.calls.length = 0;
    const reopened = new Librarian({ db: f.study.db, notes: f.notes, sources: f.sources, call: { query: f.model, tempRoot: f.study.dir }, clock: () => f.now.value, page: { fetch: undefined as never }, planSize: devPlanSize("3") as PlanSize, schedule: () => ({ cancel: () => undefined }) });
    reopened.start();
    await reopened.idle();
    assert.deepEqual(f.calls, [], "nothing was started again by itself");
    assert.equal(subject(f, "sd").stage, "failed");
    assert.match(subject(f, "sd").note ?? "", /app was closed.*so it stopped\.$/);
    assert.equal(moreRows(f.study.db)[0]?.status, "failed");
    assert.match(moreRows(f.study.db)[0]?.note ?? "", /app was closed.*so it stopped\.$/);
    assert.equal(refineRows(f.study.db)[0]?.status, "failed");
    assert.match(refineRows(f.study.db)[0]?.note ?? "", /app was closed.*so it stopped\.$/);
    // The user presses Plan again, and the plan is made.
    reopened.planAgain("sd");
    await reopened.idle();
    assert.equal(subject(f, "sd").stage, "ready");
    reopened.stop();
  } finally {
    f.dispose();
  }
});

test("a plan that meets a usage limit is shown as failed with the reset time and Plan again, while the queue pauses and the plan is not started again", async () => {
  const f = await fixture({ plan: (code) => (code === "sd" ? "limit" : planFor()) });
  try {
    await planned(f);
    const sd = subject(f, "sd");
    assert.equal(sd.stage, "failed");
    assert.match(sd.note ?? "", /usage limit/);
    assert.match(sd.note ?? "", /usage limit\. It resets at .*\.$/);
    assert.equal(getPause(f.study.db)?.why, "usage_limit");
    // After the reset the Librarian wakes, but the plan stays as it was until the user presses Plan again.
    after(f, "2026-11-25T01:05:00.000Z");
    f.calls.length = 0;
    f.librarian.kick();
    await f.librarian.idle();
    assert.deepEqual(f.calls, []);
    assert.equal(subject(f, "sd").stage, "failed");
  } finally {
    f.dispose();
  }
});

test("a plan that fails is shown as failed at once, with no second start, and Plan again starts it over", async () => {
  const f = await fixture({ plan: (code, n) => (code === "sd" && n <= 1 ? "error" : planFor()) });
  try {
    await planned(f);
    assert.equal(subject(f, "cd").stage, "ready");
    assert.equal(subject(f, "sd").stage, "failed");
    assert.match(subject(f, "sd").note ?? "", /did not work out/);
    f.librarian.planAgain("sd");
    await f.librarian.idle();
    assert.equal(subject(f, "sd").stage, "ready");
  } finally {
    f.dispose();
  }
});

test("a plan cannot be changed or approved when it is not waiting for the yes", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.approve("cd");
    assert.throws(() => f.librarian.approve("cd"), /not waiting to be confirmed/);
    assert.throws(() => f.librarian.setDropped("cd", "hash-map", true), /not waiting to be confirmed/);
    await f.librarian.idle();
  } finally {
    f.dispose();
  }
});

test("a usage limit with no reset time waits half an hour, and says it does not know when it ends", async () => {
  const f = await fixture({ noReset: true, note: (_id, n) => (n === 1 ? "limit" : goodNote()) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "two-pointers", true);
    f.librarian.setDropped("cd", "binary-search", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    const pause = getPause(f.study.db);
    assert.equal(pause?.why, "usage_limit");
    assert.equal(pause?.until, new Date(f.now.value.getTime() + UNKNOWN_RESET_WAIT_MS).toISOString());
    assert.match(pause?.text ?? "", /does not know when it resets/);
    assert.equal(subject(f, "cd").queue[0]?.status, "queued");

    after(f, new Date(f.now.value.getTime() + UNKNOWN_RESET_WAIT_MS + 1000).toISOString());
    f.librarian.kick();
    await f.librarian.idle();
    assert.equal(subject(f, "cd").stage, "done");
  } finally {
    f.dispose();
  }
});

test("the user can try again now instead of waiting out a pause", async () => {
  const f = await fixture({ note: (_id, n) => (n === 1 ? "limit" : goodNote()) });
  try {
    await planned(f);
    f.librarian.setDropped("cd", "two-pointers", true);
    f.librarian.setDropped("cd", "binary-search", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.ok(getPause(f.study.db));
    f.librarian.resumeNow();
    await f.librarian.idle();
    assert.equal(subject(f, "cd").stage, "done");
  } finally {
    f.dispose();
  }
});

test("a yes given while another course's notes are being written starts at once", async () => {
  const f = await fixture({
    hold: true,
    plan: (subject) => {
      const plan = planFor();
      if (subject === "sd") for (const c of plan.sections.flatMap((s) => s.concepts)) {
        c.title = `Distributed ${c.title}`;
        c.terms = [c.title];
      }
      return plan;
    },
  });
  try {
    await planned(f);
    f.calls.length = 0;
    f.librarian.approve("cd");
    await new Promise((r) => setTimeout(r, 5));
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.ok(f.calls.some((c) => /^write:sd-/.test(c)), `sd's first note started while cd's notes were still being written: ${f.calls.join(", ")}`);
    assert.equal(f.peak(), WRITE_CONCURRENCY, "the writing slots were all used");
  } finally {
    f.dispose();
  }
});

test("a note writer on Codex that hits the ChatGPT usage limit pauses the queue the same way, in Codex's words", async () => {
  const codex = fakeCodex(async () => [failedTurn("You've hit your usage limit. Upgrade to Pro, or try again later.")]);
  const f = await fixture({ codex });
  try {
    saveSetting(f.study.db, "note_writer", "gpt-6.1-terra", "high");
    await planned(f);
    f.librarian.setDropped("cd", "two-pointers", true);
    f.librarian.setDropped("cd", "binary-search", true);
    f.librarian.approve("cd");
    await f.librarian.idle();

    assert.equal(codex.seen.length, 1, "the writer ran on Codex, and the queue stopped at the limit");
    assert.deepEqual(f.calls.filter((c) => c.startsWith("write:")), [], "Claude wrote nothing");
    const pause = getPause(f.study.db);
    assert.equal(pause?.why, "usage_limit");
    assert.match(pause?.text ?? "", /ChatGPT plan's usage limit for Codex/);
    assert.equal(subject(f, "cd").queue[0]?.status, "queued", "the note waits; it is not failed");
  } finally {
    f.dispose();
  }
});
