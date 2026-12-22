// The usage stop: reading the plan's windows (with fake readers and fake queries; never the real
// account), the rule that decides a stop, and what the Librarian and the lessons do with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { runModelCall } from "../src/core/calls/call.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { DEFAULT_FIVE_HOUR_STOP, DEFAULT_WEEKLY_STOP, FRESH_MS, PlanUsage, RETRY_AFTER_FAILURE_MS, UsageLimitRefused, usageWaitNote } from "../src/core/calls/plan-usage.ts";
import { saveSetting, setDefaultProvider } from "../src/core/calls/settings.ts";
import { usageState } from "../src/core/calls/usage-view.ts";
import { windowsFromEvent, windowsFromUsage, type RawUsage } from "../src/core/calls/usage-windows.ts";
import type { StudyDb } from "../src/core/db.ts";
import { Librarian } from "../src/core/librarian/librarian.ts";
import { devPlanSize, type PlanSize } from "../src/core/librarian/planner.ts";
import { conceptRows, getPause, getUsageStopped, updatePlan } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { assistantText, fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { fixture, firstRun, type Fixture } from "./helpers/librarian-fixture.ts";
import { scriptedTeacher, simpleLesson, writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { tempStudy } from "./helpers/temp.ts";

const FIVE_RESET = "2026-11-25T00:30:00.000Z";
// Far ahead of the real clock: the planner's waiting note compares the hold's end with the real time (the app
// shows real times), so a weekly reset in the past would make that note vanish in the test.
const WEEK_RESET = "2099-11-29T08:00:00.000Z";
const NOW = "2026-11-24T20:00:00.000Z";

type Limits = NonNullable<RawUsage["rate_limits"]>;

/** What the SDK's usage method answers, in the shape it has (as read on 2026-11-27). */
function raw(five: number, weekly: number, extra: Partial<Limits> = {}): RawUsage {
  return { rate_limits_available: true, rate_limits: { five_hour: { utilization: five, resets_at: FIVE_RESET }, seven_day: { utilization: weekly, resets_at: WEEK_RESET }, ...extra } };
}

/** A usage object whose reader gives `state`'s numbers and counts how often it is asked. */
function fakeUsage(study: { db: StudyDb }, clock: { value: Date }, state: { five: number; weekly: number; extra?: Partial<Limits>; fail?: boolean }) {
  let reads = 0;
  const usage = new PlanUsage({
    db: study.db,
    clock: () => clock.value,
    reader: async () => {
      reads += 1;
      if (state.fail === true) throw new Error("no sign-in");
      return raw(state.five, state.weekly, state.extra);
    },
  });
  return { usage, reads: () => reads };
}

test("the usage answer is read into windows, with a per-model weekly window named by the server", () => {
  const windows = windowsFromUsage(raw(54, 79, { model_scoped: [{ display_name: "Fable", utilization: 22, resets_at: WEEK_RESET }] }), NOW);
  assert.deepEqual(
    windows?.map((w) => [w.id, w.kind, w.family, w.percent]),
    [
      ["five_hour", "five_hour", null, 54],
      ["seven_day", "weekly", null, 79],
      ["model:fable", "weekly", "fable", 22],
    ],
  );
  assert.equal(windows?.[0]?.resetsAt, FIVE_RESET);
  // An API key has no plan limits: no windows, so no stop.
  assert.equal(windowsFromUsage({ rate_limits_available: false, rate_limits: null }, NOW), null);
});

test("a rate-limit message's utilization is a fraction of the window, read as a percent", () => {
  const info = { status: "allowed", rateLimitType: "five_hour", utilization: 0.912, resetsAt: Math.floor(Date.parse(FIVE_RESET) / 1000) } as const;
  const [w] = windowsFromEvent(info, NOW);
  assert.equal(w?.id, "five_hour");
  assert.equal(w?.percent, 91.2);
  assert.equal(w?.resetsAt, FIVE_RESET);
  // The overage windows do not say which model they cover, so they are left out.
  assert.deepEqual(windowsFromEvent({ status: "allowed", rateLimitType: "overage", utilization: 0.5 }, NOW), []);
  // The internal field with every window, when the SDK sends it.
  const all = windowsFromEvent({ status: "allowed", unifiedWindows: { five_hour: { utilization: 0.5, resetsAt: 1 }, seven_day: { utilization: 0.8, resetsAt: 2 } } } as never, NOW);
  assert.deepEqual(all.map((x) => [x.id, x.percent]), [["five_hour", 50], ["seven_day", 80]]);
});

test("the stop holds at the user's percents, for the windows that count for the model, and never for Codex", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date(NOW) };
    const state: { five: number; weekly: number; extra?: Partial<Limits> } = { five: 89.9, weekly: 96.9 };
    const { usage } = fakeUsage(study, clock, state);
    assert.deepEqual(usage.limits(), { fiveHour: DEFAULT_FIVE_HOUR_STOP, weekly: DEFAULT_WEEKLY_STOP });
    assert.equal(await usage.stopFor("claude-opus-5-5"), null, "just under both percents");

    state.five = 90;
    clock.value = new Date(clock.value.getTime() + FRESH_MS + 1);
    const five = await usage.stopFor("claude-opus-5-5");
    assert.equal(five?.window.id, "five_hour");
    assert.equal(five?.until, FIVE_RESET);
    assert.equal(await usage.stopFor("gpt-6.1-terra"), null, "a job on ChatGPT's plan is never stopped by Claude's usage");

    // Two windows over: work waits for the one that resets last.
    state.weekly = 97;
    clock.value = new Date(clock.value.getTime() + FRESH_MS + 1);
    assert.equal((await usage.stopFor("claude-opus-5-5"))?.window.id, "seven_day");

    // A per-model weekly window counts only for that model's family.
    state.five = 10;
    state.weekly = 10;
    state.extra = { model_scoped: [{ display_name: "Fable", utilization: 99, resets_at: WEEK_RESET }], seven_day_sonnet: { utilization: 98, resets_at: WEEK_RESET } };
    clock.value = new Date(clock.value.getTime() + FRESH_MS + 1);
    assert.equal((await usage.stopFor("claude-fable-5-2"))?.window.label, "weekly Fable window");
    assert.equal((await usage.stopFor("claude-sonnet-5-5"))?.window.id, "seven_day_sonnet");
    assert.equal(await usage.stopFor("claude-opus-5-5"), null);

    // The user's own percents decide.
    usage.setLimits(99.5, 99.5);
    assert.equal(await usage.stopFor("claude-fable-5-2"), null);
    assert.throws(() => usage.setLimits(0, 97), UsageLimitRefused);
    assert.throws(() => usage.setLimits(90, 101), /1 to 100/);
    assert.throws(() => usage.setLimits("90", 97), UsageLimitRefused);
    assert.deepEqual(usage.limits(), { fiveHour: 99.5, weekly: 99.5 }, "a refused change leaves the percents as they were");
  } finally {
    study.dispose();
  }
});

test("a window whose reset time has passed, or whose reading is old, does not stop anything", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date(NOW) };
    const { usage, reads } = fakeUsage(study, clock, { five: 95, weekly: 10 });
    assert.ok(await usage.stopFor("claude-opus-5-5"));
    assert.equal(reads(), 1);
    // Within a minute the reading is reused, not read again.
    clock.value = new Date(clock.value.getTime() + 30_000);
    await usage.stopFor("claude-opus-5-5");
    assert.equal(reads(), 1);
    // The reading is old and cannot be refreshed: it is not trusted, and there is no stop.
    clock.value = new Date(clock.value.getTime() + FRESH_MS);
    assert.equal(usage.stopNow("claude-opus-5-5"), null);
    // After the reset time the window has reset, whatever the last reading said.
    clock.value = new Date(FIVE_RESET);
    clock.value = new Date(clock.value.getTime() + 1000);
    assert.equal(await usage.stopFor("claude-opus-5-5"), null);
  } finally {
    study.dispose();
  }
});

test("Resume now passes each window over its percent until that window resets; a window that crosses later still stops, and a restart keeps the pass", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date(NOW) };
    const state: { five: number; weekly: number; extra?: Partial<Limits> } = { five: 93, weekly: 10 };
    const { usage } = fakeUsage(study, clock, state);
    assert.equal((await usage.stopFor("claude-opus-5-5"))?.window.id, "five_hour");
    assert.equal(await usage.goOn(), 1, "only the 5-hour window is over its percent");
    assert.equal(await usage.stopFor("claude-opus-5-5"), null);
    // A restart reads the pass from the study record.
    const again = fakeUsage(study, clock, state).usage;
    assert.equal(await again.stopFor("claude-opus-5-5"), null);

    // The weekly window reaches its percent after the press: it stops work as usual.
    state.weekly = 97;
    clock.value = new Date(clock.value.getTime() + FRESH_MS + 1);
    assert.equal((await usage.stopFor("claude-opus-5-5"))?.window.id, "seven_day");
    state.weekly = 10;

    // After the 5-hour window resets the pass is over: a new window over the percent stops work again.
    clock.value = new Date(Date.parse(FIVE_RESET) + 60_000);
    state.five = 95;
    state.extra = { five_hour: { utilization: 95, resets_at: "2026-11-25T05:30:00.000Z" } };
    assert.equal((await usage.stopFor("claude-opus-5-5"))?.window.id, "five_hour");

    // A pass that cannot be read is no pass.
    study.db.prepare("UPDATE app_options SET value = 'not json' WHERE name = 'usage_go_on'").run();
    assert.equal((await usage.stopFor("claude-opus-5-5"))?.window.id, "five_hour");
    // With nothing under way past its percent, Resume now passes nothing.
    state.five = 50;
    state.extra = { five_hour: { utilization: 50, resets_at: "2026-11-25T05:30:00.000Z" } };
    clock.value = new Date(clock.value.getTime() + FRESH_MS + 1);
    assert.equal(await usage.goOn(), 0);
  } finally {
    study.dispose();
  }
});

test("with no reading to be had there is no stop, and a failed read is not tried again at every job", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date(NOW) };
    const { usage, reads } = fakeUsage(study, clock, { five: 99, weekly: 99, fail: true });
    assert.equal(await usage.stopFor("claude-opus-5-5"), null);
    assert.match(usage.lastProblem() ?? "", /could not be read/);
    assert.equal(usage.latest(), null);
    await usage.stopFor("claude-opus-5-5");
    assert.equal(reads(), 1, "no second try within the wait");
    clock.value = new Date(clock.value.getTime() + RETRY_AFTER_FAILURE_MS + 1);
    await usage.stopFor("claude-opus-5-5");
    assert.equal(reads(), 2);
  } finally {
    study.dispose();
  }
});

test("calls that need a reading at the same moment share one read", async () => {
  const study = tempStudy();
  try {
    const { usage, reads } = fakeUsage(study, { value: new Date(NOW) }, { five: 10, weekly: 10 });
    await Promise.all([usage.stopFor("claude-opus-5-5"), usage.stopFor("claude-opus-5-5"), usage.stopFor("claude-fable-5-2")]);
    assert.equal(reads(), 1);
    assert.equal(usage.latest()?.fullAt, NOW);
  } finally {
    study.dispose();
  }
});

test("the stop's sentence names the window, the reading, the percent and when work goes on", async () => {
  const study = tempStudy();
  try {
    const { usage } = fakeUsage(study, { value: new Date(NOW) }, { five: 91, weekly: 10 });
    const stop = await usage.stopFor("claude-opus-5-5");
    assert.ok(stop);
    const text = usage.describe(stop, "librarian");
    assert.match(text, /^Your Claude usage is at 91% of the 5-hour window\. The app stops starting new work at 90%, to leave room for what is running and for your own use of Claude\. Writing goes on by itself at .*\d:\d\d.*\.$/);
    assert.match(usage.describe(stop, "lesson"), /Try again after /);
  } finally {
    study.dispose();
  }
});

test("a rate-limit message from a running call updates its window and the rest of the reading stays", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date(NOW) };
    const { usage } = fakeUsage(study, clock, { five: 50, weekly: 60 });
    await usage.refresh();
    clock.value = new Date(clock.value.getTime() + 20_000);
    const event = { type: "rate_limit_event", rate_limit_info: { status: "allowed", rateLimitType: "five_hour", utilization: 0.55, resetsAt: Math.floor(Date.parse(FIVE_RESET) / 1000) } } as unknown as SDKMessage;
    const shape = defineShape({ name: "give_answer", description: "Answer.", schema: z.object({ a: z.string().min(1).describe("Anything.") }) });
    const fake = fakeQuery(async ({ callTool }) => {
      await callTool({ a: "x" });
      return [event, assistantText("done"), resultOk()];
    });
    // The call hands each message to the usage; at its end a full read replaces them (here it reads 50 again).
    const told: unknown[] = [];
    const noteEvent = usage.noteEvent.bind(usage);
    usage.noteEvent = (info) => {
      told.push(info.utilization);
      noteEvent(info);
    };
    await runModelCall({ db: study.db, clock: () => clock.value, query: fake, tempRoot: study.dir, usage }, { job: "teacher", system: "s", prompt: "p", shape });
    assert.deepEqual(told, [0.55]);
    // The message alone updates its window and leaves the others as read.
    usage.noteEvent({ status: "allowed", rateLimitType: "five_hour", utilization: 0.55, resetsAt: Math.floor(Date.parse(FIVE_RESET) / 1000) });
    const reading = usage.latest();
    assert.equal(reading?.windows.find((w) => w.id === "five_hour")?.percent, 55);
    assert.equal(reading?.windows.find((w) => w.id === "seven_day")?.percent, 60);
    const view = usageState(usage);
    assert.deepEqual(view.limits, { fiveHour: 90, weekly: 97 });
    assert.deepEqual(view.windows.map((w) => w.label), ["5-hour window", "weekly window"]);
  } finally {
    study.dispose();
  }
});

test("what a call costs: three calls at a time, each one's rise divided by how many ran with it", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date(NOW) };
    const state = { five: 10, weekly: 50 };
    const { usage } = fakeUsage(study, clock, state);
    await usage.refresh();
    const shape = defineShape({ name: "give_answer", description: "Answer.", schema: z.object({ a: z.string().min(1).describe("Anything.") }) });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const fake = fakeQuery(async ({ callTool }) => {
      await gate;
      await callTool({ a: "x" });
      return [assistantText("done"), resultOk()];
    });
    const call = () => runModelCall({ db: study.db, clock: () => clock.value, query: fake, tempRoot: study.dir, usage }, { job: "note_writer", system: "s", prompt: "p", shape });
    const all = Promise.all([call(), call(), call()]);
    // A minute later the three have together used 3 points of the 5-hour window and none of the weekly one.
    await new Promise((r) => setTimeout(r, 20));
    clock.value = new Date(clock.value.getTime() + 60_000);
    state.five = 13;
    release();
    await all;
    const [cost] = usage.costs();
    assert.equal(cost?.job, "note_writer");
    assert.equal(cost?.calls, 3);
    assert.equal(cost?.fiveHour?.calls, 3);
    assert.equal(cost?.fiveHour?.percent, 1, "3 points shared by 3 calls");
    assert.equal(cost?.weekly?.percent, null, "too little to measure");
    const shown = usageState(usage).costs;
    assert.equal(shown[0]?.label, "A note");
  } finally {
    study.dispose();
  }
});

// ---- The Librarian ------------------------------------------------------------------------

/** A Librarian over the fixture's study with the usage stop switched on. */
function withUsage(f: Fixture, state: { five: number; weekly: number; extra?: Partial<Limits> }) {
  const { usage, reads } = fakeUsage(f.study, f.now, state);
  const librarian = new Librarian({
    db: f.study.db,
    notes: f.notes,
    sources: f.sources,
    call: { query: f.model, tempRoot: f.study.dir },
    clock: () => f.now.value,
    page: { fetch: undefined as never },
    planSize: devPlanSize("3") as PlanSize,
    usage,
    schedule: () => ({ cancel: () => undefined }),
  });
  return { usage, reads, librarian };
}

async function planned(f: Fixture): Promise<void> {
  firstRun(f);
  f.librarian.start();
  await f.librarian.idle();
}

test("at the user's percent the notes are not started: the Librarian pauses until the reset, says why, and goes on by itself", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.stop();
    const state = { five: 91, weekly: 40 };
    const { librarian } = withUsage(f, state);
    f.calls.length = 0;
    librarian.approve("cd");
    await librarian.idle();

    assert.deepEqual(f.calls, [], "no note was started");
    const pause = getPause(f.study.db);
    assert.equal(pause?.why, "usage_stop");
    assert.equal(pause?.until, FIVE_RESET);
    assert.match(pause?.text ?? "", /^Your Claude usage is at 91% of the 5-hour window\. The app stops starting new work at 90%/);
    assert.match(pause?.text ?? "", /Writing goes on by itself at/);
    const cd = coursesView(f.study.db).subjects.find((s) => s.code === "cd");
    assert.ok(cd?.queue.every((q) => q.status === "queued"), "the notes wait in the queue");
    assert.equal(coursesView(f.study.db).pause?.why, "usage_stop");

    // After the reset time the window has reset, and the notes are written without anyone pressing anything.
    f.now.value = new Date("2026-11-25T00:31:00.000Z");
    state.five = 5;
    librarian.kick();
    await librarian.idle();
    assert.equal(getPause(f.study.db), null);
    assert.deepEqual(coursesView(f.study.db).subjects.find((s) => s.code === "cd")?.queue.map((q) => q.status), ["done", "done", "done"]);
    librarian.stop();
  } finally {
    f.dispose();
  }
});

test("Write now starts its note, and the notes it builds on, past the usage stop; the other notes stay held", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.stop();
    const { librarian } = withUsage(f, { five: 91, weekly: 40 });
    f.calls.length = 0;
    librarian.approve("cd");
    await librarian.idle();
    assert.deepEqual(f.calls, [], "no note was started by the yes");

    // two-pointers builds on binary-search: both are written; hash-map waits for the reset.
    librarian.writeNow("cd", "two-pointers");
    await librarian.idle();
    const byKey = new Map(conceptRows(f.study.db, "cd").map((r) => [r.key, r]));
    assert.equal(byKey.get("binary-search")?.status, "done");
    assert.equal(byKey.get("two-pointers")?.status, "done");
    assert.equal(byKey.get("hash-map")?.status, "queued");
    assert.equal(f.calls.length, 2);
    // The stop still shows for the note that waits.
    assert.equal(getPause(f.study.db)?.why, "usage_stop");
    assert.match(getUsageStopped(f.study.db)["note_writer"]?.text ?? "", /^Your Claude usage is at 91%/);
    librarian.stop();
  } finally {
    f.dispose();
  }
});

test("Write more now asks first for the notes the app queued by itself, and they start past the usage stop", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.stop();
    const { librarian } = withUsage(f, { five: 91, weekly: 40 });
    f.calls.length = 0;
    librarian.approve("cd");
    await librarian.idle();
    assert.deepEqual(f.calls, [], "the notes the yes queued wait for the stop");

    // The next note nobody asked for is hash-map, first in teaching order and queued by the yes: it is
    // written; the other two wait.
    librarian.writeMore("cd", 1);
    await librarian.idle();
    let byKey = new Map(conceptRows(f.study.db, "cd").map((r) => [r.key, r]));
    assert.equal(byKey.get("hash-map")?.status, "done");
    assert.equal(byKey.get("binary-search")?.status, "queued");
    assert.equal(byKey.get("two-pointers")?.status, "queued");
    const queue = coursesView(f.study.db).subjects.find((s) => s.code === "cd")?.queue ?? [];
    assert.deepEqual(queue.map((q) => q.asked), [true, false, false]);

    // A second press asks for the rest: both are written, still past the stop.
    librarian.writeMore("cd", 5);
    await librarian.idle();
    byKey = new Map(conceptRows(f.study.db, "cd").map((r) => [r.key, r]));
    assert.deepEqual([...byKey.values()].map((r) => r.status), ["done", "done", "done"]);
    assert.equal(f.calls.length, 3);
    librarian.stop();
  } finally {
    f.dispose();
  }
});

test("Try again now reads the usage again and starts the work if the stop is over", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.stop();
    const state = { five: 92, weekly: 40 };
    const { librarian, reads } = withUsage(f, state);
    librarian.approve("cd");
    await librarian.idle();
    assert.equal(getPause(f.study.db)?.why, "usage_stop");
    assert.equal(reads(), 1);

    // The user presses "Try again now" with the reading still high: it is read again, and the stop holds.
    librarian.resumeNow();
    await new Promise((r) => setTimeout(r, 20));
    await librarian.idle();
    assert.equal(reads(), 2);
    assert.equal(getPause(f.study.db)?.why, "usage_stop");

    // The usage has dropped meanwhile (the user's other Claude use ended): the notes are written.
    state.five = 20;
    librarian.resumeNow();
    await new Promise((r) => setTimeout(r, 20));
    await librarian.idle();
    assert.equal(getPause(f.study.db), null);
    assert.ok(coursesView(f.study.db).subjects.find((s) => s.code === "cd")?.queue.every((q) => q.status === "done"));
    librarian.stop();
  } finally {
    f.dispose();
  }
});

test("a retry of a failed plan starts past the usage stop without releasing the other course", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.stop();
    updatePlan(f.study.db, "sd", { status: "failed", note: "Stopped" });
    const { librarian } = withUsage(f, { five: 99, weekly: 99 });
    f.calls.length = 0;
    librarian.approve("cd");
    librarian.planAgain("sd");
    await librarian.idle();
    assert.deepEqual(f.calls, ["plan:sd"]);
    librarian.stop();
  } finally {
    f.dispose();
  }
});

test("a full Fable window holds a plan back with a note on its card, while notes on Opus go on", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.stop();
    saveSetting(f.study.db, "course_planner", "claude-fable-5-2", "high");
    const state = { five: 10, weekly: 10, extra: { model_scoped: [{ display_name: "Fable", utilization: 98, resets_at: WEEK_RESET }] } as Partial<Limits> };
    const { librarian } = withUsage(f, state);
    f.calls.length = 0;
    librarian.approve("cd");
    // The user presses Plan again on the other subject while the Fable window is full.
    librarian.planAgain("sd");
    await librarian.idle();

    assert.ok(f.calls.some((c) => c.startsWith("write:cd-")), "notes (Opus) were written");
    assert.ok(!f.calls.some((c) => c.startsWith("plan:")), "the plan (Fable) was not started");
    const sd = coursesView(f.study.db).subjects.find((s) => s.code === "sd");
    assert.equal(sd?.stage, "queued", "the pressed plan stays queued");
    assert.match(sd?.note ?? "", /^Waiting for your Claude usage to come down\. This starts by itself at /);
    assert.deepEqual(Object.keys(getUsageStopped(f.study.db)), ["course_planner"]);
    assert.match(getPause(f.study.db)?.text ?? "", /weekly Fable window/);

    // Raising the percent in Settings judges the stop again at once, and the plan starts.
    librarian.stop();
    const { usage } = withUsage(f, state);
    usage.setLimits(90, 99.5);
    const again = new Librarian({ db: f.study.db, notes: f.notes, sources: f.sources, call: { query: f.model, tempRoot: f.study.dir }, clock: () => f.now.value, page: { fetch: undefined as never }, planSize: devPlanSize("3") as PlanSize, usage, schedule: () => ({ cancel: () => undefined }) });
    again.usageSettingsChanged();
    await again.idle();
    assert.ok(f.calls.some((c) => c === "plan:sd"));
    assert.equal(getPause(f.study.db), null);
    again.stop();
  } finally {
    f.dispose();
  }
});

test("work the usage stop holds back names the plan it waits on: the provider of the job's model", async () => {
  const study = await tempStudy();
  try {
    const until = new Date(WEEK_RESET);
    const now = new Date(NOW);
    assert.match(usageWaitNote(study.db, "course_planner", until, now), /^Waiting for your Claude usage to come down\. This starts by itself at /);
    setDefaultProvider(study.db, "codex");
    assert.match(usageWaitNote(study.db, "course_planner", until, now), /^Waiting for your ChatGPT usage to come down\. This starts by itself at /);
    assert.match(usageWaitNote(study.db, "practice_planner", until, now), /^Waiting for your ChatGPT usage/);
    setDefaultProvider(study.db, "gemini");
    assert.match(usageWaitNote(study.db, "course_planner", until, now), /^Waiting for your Gemini usage/);
  } finally {
    await study.dispose();
  }
});

test("when the usage cannot be read the Librarian works as before", async () => {
  const f = await fixture();
  try {
    await planned(f);
    f.librarian.stop();
    // A reader that fails: no reading, no stop.
    const broken = new PlanUsage({ db: f.study.db, clock: () => f.now.value, reader: async () => Promise.reject(new Error("offline")) });
    const l2 = new Librarian({ db: f.study.db, notes: f.notes, sources: f.sources, call: { query: f.model, tempRoot: f.study.dir }, clock: () => f.now.value, page: { fetch: undefined as never }, planSize: devPlanSize("3") as PlanSize, usage: broken, schedule: () => ({ cancel: () => undefined }) });
    l2.approve("cd");
    await l2.idle();
    assert.equal(getPause(f.study.db), null);
    assert.ok(coursesView(f.study.db).subjects.find((s) => s.code === "cd")?.queue.every((q) => q.status === "done"));
    l2.stop();
  } finally {
    f.dispose();
  }
});

// ---- Lessons -----------------------------------------------------------------------------

test("past the usage stop, Start and Write lesson still write the lesson the user asked for, while nothing is written ahead", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date(NOW) };
    const store = await NoteStore.open(study.dir, study.db, () => clock.value);
    await writeFixtureNotes(study.dir, store);
    const { usage } = fakeUsage(study, clock, { five: 93, weekly: 20 });
    const fake = scriptedTeacher([simpleLesson("cd-01"), simpleLesson("cd-05", "c1")]);
    const service = new LessonService({ db: study.db, studyDir: study.dir, notes: store, clock: () => clock.value, tempRoot: study.dir, query: fake, usage });
    // Nothing is written ahead.
    await service.prepareAhead();
    assert.equal(fake.seen.length, 0);
    // The user presses Start on the first concept: its lesson is written and opened.
    const opened = await service.open("cd-01");
    assert.equal(opened.ok, true);
    assert.equal(fake.seen.length, 1);
    // The user presses Write lesson on the next one: it is written too.
    assert.deepEqual(await service.write("cd-05"), { ok: true });
    assert.equal(fake.seen.length, 2);
  } finally {
    study.dispose();
  }
});
