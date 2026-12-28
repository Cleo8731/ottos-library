// "Write all" (the user, 2026-12-28): the lessons of a section or chapter asked for together. They are written a few at a time, one
// whose note is still to come waits for it, a wall in front of the model holds them all, and they can be given up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { OUTAGE_WAIT_MS } from "../src/core/calls/outage.ts";
import { insertConcept, setConceptState, conceptRow, type ConceptStatus } from "../src/core/librarian/state.ts";
import { LESSONS_AT_ONCE, LessonAsks, lessonAsks, type AskedNotes, type AskedWrite } from "../src/core/teach/lesson-asks.ts";
import type { LearnEntry } from "../src/shared/learn.ts";
import { toWrite, type OutlineLesson } from "../src/shared/learn.ts";
import { fixture, firstRun, planFor } from "./helpers/librarian-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const settled = () => sleep(0);

/** The asks over a list the test holds: `notes` are listed with no lesson; `toCome` are concepts whose note is not written. */
function rig(ids: readonly string[], toCome: readonly string[] = [], notes?: AskedNotes) {
  const study = tempStudy();
  const db = study.db;
  const now = { value: new Date("2026-12-28T10:00:00Z") };
  const status = new Map<string, LearnEntry["status"]>(ids.map((id) => [id, "none"]));
  db.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Coding', 'taught', 0, 'x')").run();
  toCome.forEach((id, i) => insertConcept(db, { subject: "cd", key: `k-${id}`, noteId: id, section: "S", position: i, title: id, depth: "Apply", depthReason: "r", entry: {} as never, status: "shell" }, now.value));
  const calls: { id: string; end: (result: AskedWrite) => Promise<void> }[] = [];
  const later: { run: () => void; ms: number }[] = [];
  const deps = {
    db,
    clock: () => now.value,
    list: () => ({ entries: [...status].map(([id, s]) => ({ id, title: id, status: s }) as LearnEntry), studiedBefore: [], startedCount: 0 }),
    write: (entry: LearnEntry) =>
      new Promise<AskedWrite>((resolve) => {
        status.set(entry.id, "writing");
        calls.push({ id: entry.id, end: async (result) => { status.set(entry.id, result.ok ? "written" : "none"); resolve(result); await settled(); } });
      }),
    ...(notes === undefined ? {} : { notes }),
    onChange: () => undefined,
    schedule: (run: () => void, ms: number) => { const entry = { run, ms }; later.push(entry); return { cancel: () => void later.splice(later.indexOf(entry), 1) }; },
  };
  const asks = new LessonAsks(deps);
  return { db, study, now, status, calls, later, asks, again: () => new LessonAsks(deps), writing: () => calls.map((c) => c.id), left: () => [...lessonAsks(db)] };
}

test("the lessons are written in their order, a few at a time, and a lesson that has one or is not listed is not asked for", async () => {
  const ids = ["cd-01", "cd-02", "cd-03", "cd-04", "cd-05", "cd-06"];
  const r = rig(ids);
  try {
    r.status.set("cd-02", "written");
    r.asks.ask([...ids, "cd-99"]);
    assert.deepEqual(r.writing(), ["cd-01", "cd-03", "cd-04", "cd-05"]);
    assert.equal(LESSONS_AT_ONCE, 4);
    assert.deepEqual(r.left().map(([id]) => id), ["cd-01", "cd-03", "cd-04", "cd-05", "cd-06"]);
    await r.calls[1]!.end({ ok: true });
    assert.deepEqual(r.writing(), ["cd-01", "cd-03", "cd-04", "cd-05", "cd-06"], "the next one starts as one ends");
    for (const c of r.calls) await c.end({ ok: true });
    assert.deepEqual(r.left(), []);
  } finally {
    r.study.dispose();
  }
});

test("a lesson that cannot be written keeps its reason and holds up no other; the user's next press clears it", async () => {
  const r = rig(["cd-01", "cd-02"]);
  try {
    r.asks.ask(["cd-01", "cd-02"]);
    await r.calls[0]!.end({ ok: false, message: "The lesson did not pass the app's checks." });
    await r.calls[1]!.end({ ok: true });
    assert.deepEqual(r.left(), [["cd-01", "The lesson did not pass the app's checks."]]);
    assert.equal(r.calls.length, 2, "it is not tried again by itself");
    r.asks.ask(["cd-01"]);
    assert.equal(r.calls.length, 3);
    await r.calls[2]!.end({ ok: false, message: "Again." });
    r.asks.takeOver("cd-01");
    assert.deepEqual(r.left(), []);
  } finally {
    r.study.dispose();
  }
});

test("when the model cannot be reached every lesson waits, the page says so, and they go on by themselves or at a press", async () => {
  const r = rig(["cd-01", "cd-02", "cd-03", "cd-04", "cd-05"]);
  const outage = { ok: false, message: "m", outage: { why: "unreachable", detail: "ECONNRESET" } } as const;
  try {
    r.asks.ask(["cd-01", "cd-02", "cd-03", "cd-04", "cd-05"]);
    await r.calls[0]!.end(outage);
    assert.equal(r.calls.length, 4, "nothing starts while the wall stands");
    assert.match(r.asks.pausedText ?? "", /could not be reached\. .* The app will try again at /);
    assert.deepEqual(r.left().map(([, problem]) => problem), [null, null, null, null, null]);
    for (const c of r.calls.slice(1)) await c.end(outage);
    assert.equal(r.later.length, 1);
    assert.equal(r.later[0]!.ms, OUTAGE_WAIT_MS);
    r.now.value = new Date(r.now.value.getTime() + OUTAGE_WAIT_MS);
    r.later[0]!.run();
    assert.equal(r.calls.length, 8);
    assert.equal(r.asks.pausedText, null);

    await r.calls[4]!.end({ ok: false, message: "m", outage: { why: "usage_limit", detail: "limit", resetsAt: "2026-12-28T15:00:00.000Z" } });
    assert.match(r.asks.pausedText ?? "", /usage limit\. It resets at .* Writing continues by itself after that\./);
    assert.equal(r.later.at(-1)?.ms, Date.parse("2026-12-28T15:00:00.000Z") - r.now.value.getTime());
    r.asks.resume();
    assert.equal(r.calls.length, 9, "Try again now asks at once");
  } finally {
    r.study.dispose();
  }
});

test("what was asked for goes on after the app was closed", async () => {
  const r = rig(["cd-01", "cd-02"]);
  try {
    r.asks.ask(["cd-01", "cd-02"]);
    r.asks.close();
    await r.calls[0]!.end({ ok: true });
    assert.equal(r.left().length, 2, "a closed app saves nothing");
    r.status.set("cd-02", "none");
    r.again().kick();
    assert.deepEqual(r.writing(), ["cd-01", "cd-02", "cd-02"]);
    assert.deepEqual(r.left().map(([id]) => id), ["cd-02"], "the one that was written meanwhile is done");
  } finally {
    r.study.dispose();
  }
});

test("a lesson whose note is not written yet waits for it, and giving it up puts back only the notes it brought forward", () => {
  const seen: { back: unknown[]; keep: readonly string[] }[] = [];
  const brought: string[][] = [];
  const r = rig(["cd-01"], ["cd-07", "cd-08"], {
    bringForward: (ids) => (brought.push([...ids]), new Map(ids.map((id) => [id, [{ subject: "cd", key: `k-${id}` }]]))),
    putBack: (back, keep) => void seen.push({ back: [...back], keep }),
  });
  try {
    r.asks.ask(["cd-01", "cd-07", "cd-08"]);
    assert.deepEqual(brought, [["cd-07", "cd-08"]]);
    assert.deepEqual(r.writing(), ["cd-01"]);
    // The note is there: Learn lists the concept, and the next look writes its lesson.
    setConceptState(r.db, "cd", "k-cd-07", { status: "done" }, r.now.value);
    r.status.set("cd-07", "none");
    r.asks.kick();
    assert.deepEqual(r.writing(), ["cd-01", "cd-07"]);
    r.asks.giveUp(["cd-01", "cd-07", "cd-08"]);
    assert.deepEqual(r.left().map(([id]) => id), ["cd-01", "cd-07"], "the two being written are finished");
    assert.deepEqual(seen, [{ back: [{ subject: "cd", key: "k-cd-08" }], keep: ["cd-01", "cd-07"] }]);
    // A concept no course holds any more is waited for no longer.
    r.asks.ask(["cd-08"]);
    setConceptState(r.db, "cd", "k-cd-08", { status: "dropped" }, r.now.value);
    r.asks.kick();
    assert.deepEqual(r.left().map(([id]) => id), ["cd-01", "cd-07"]);
  } finally {
    r.study.dispose();
  }
});

test("the notes of asked lessons go to the front with what they build on, and go back unless another asked lesson needs them", async () => {
  const f = await fixture({ plan: () => planFor() });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.stop();
    const db = f.study.db;
    db.prepare("UPDATE course_plans SET status = 'approved' WHERE subject_code = 'cd'").run();
    const entry = (prerequisites: string[]) => ({ prerequisites, kindOf: null, splitFrom: null }) as never;
    const add = (key: string, position: number, needs: string[], status: ConceptStatus = "shell") =>
      insertConcept(db, { subject: "cd", key, noteId: `cd-9${position}`, section: "S", position, title: key, depth: "Apply", depthReason: "r", entry: entry(needs), status }, f.now.value);
    db.prepare("DELETE FROM plan_concepts").run();
    add("base", 1, []);
    add("one", 2, ["base"]);
    add("two", 3, ["base"]);
    add("other", 4, []);
    const states = () => ["base", "one", "two", "other"].map((key) => { const r = conceptRow(db, "cd", key)!; return `${r.status}${r.asked ? " asked" : ""}`; });

    const first = f.librarian.bringNotesForward(["cd-92"]);
    assert.deepEqual([...first].map(([id, refs]) => [id, refs.map((r) => r.key).sort()]), [["cd-92", ["base", "one"]]]);
    const second = f.librarian.bringNotesForward(["cd-93"]);
    assert.deepEqual(second.get("cd-93")?.map((r) => r.key), ["two"], "base was asked for already");
    assert.deepEqual(states(), ["queued asked", "queued asked", "queued asked", "shell"]);

    f.librarian.putNotesBack(first.get("cd-92")!, ["cd-93"]);
    assert.deepEqual(states(), ["queued asked", "shell", "queued asked", "shell"], "base stays for the other lesson");
  } finally {
    f.dispose();
  }
});

test("Write all asks for a lesson not written yet, its note written or not, and for no other", () => {
  const lesson = (over: Partial<OutlineLesson>): OutlineLesson => ({ id: "a", title: "A", state: "listed", finished: null, entry: null, startedBy: null, started: false, noteState: null, asked: false, ...over });
  const entry = (status: LearnEntry["status"]) => ({ status }) as LearnEntry;
  assert.deepEqual(
    [
      lesson({ entry: entry("none") }), lesson({ noteState: "waiting" }), lesson({ noteState: "writing" }),
      lesson({ entry: entry("written") }), lesson({ entry: entry("writing") }), lesson({ entry: entry("in_progress") }), lesson({ entry: entry("none"), asked: true }),
      lesson({ noteState: "failed" }), lesson({ noteState: "unchecked" }), lesson({ finished: { lessonId: 1, at: "x", day: "x" } }), lesson({ started: true }),
    ].map(toWrite),
    [true, true, true, false, false, false, false, false, false, false, false],
  );
});
