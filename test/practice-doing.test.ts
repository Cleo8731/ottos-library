// Practice, milestone 3 slice 1 step 1c (PD-5, PD-24, PD-25, PD-28, PD-33, PD-34): doing an item. A pasted statement, the live hint and the
// first nudge, Study, Give up, "This problem is broken", the four outcomes of reporting back, the judge's partial credit at the 80% mark and
// its slower-approach rule, an outage after the report is saved, screenshots, and the result screen. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { JOBS, JOB_INFO, SETTINGS_JOBS, groupOfJob } from "../src/core/calls/jobs.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { MAX_IMAGE_BYTES, MODEL_SIDE, imageForModel, imageTypeOf } from "../src/core/practice/images.ts";
import { itemScreen, resultView } from "../src/core/practice/item-screen.ts";
import { attemptsOf, itemById, itemsOfEntry, patchItemContent, waitingItem } from "../src/core/practice/items.ts";
import { checkContest } from "../src/core/practice/contest.ts";
import { checkJudgeOutput, speedCounts, type JudgeOutput } from "../src/core/practice/judge.ts";
import { reportOutcomeHelp, reportWorkWords } from "../src/shared/practice-item.ts";
import { answersWithCode } from "../src/shared/practice-lists.ts";
import { recordResult, tooEasy } from "../src/core/practice/rules.ts";
import { bankOf, brokenOf, entryByKey } from "../src/core/practice/store.ts";
import { patchWork, workOf } from "../src/core/practice/work.ts";
import { answers, fakeCodex } from "./helpers/fake-codex.ts";
import { goodVerdict, pastedVerdict, writtenRig, type Answer, type Behaviour, type PracticeRig } from "./helpers/practice-fixture.ts";

const STATEMENT = "Given a sorted array of integers and a target, return the index of the target, or -1. Aim for O(log n) time.";
const CODE = "def search(nums, target):\n    lo, hi = 0, len(nums) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if nums[mid] == target:\n            return mid\n    return -1";

const db = (r: PracticeRig) => r.f.study.db;
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;
const judgeCalls = (r: PracticeRig): number => r.calls.filter((c) => c === "judge").length;
const hintCalls = (r: PracticeRig): number => r.calls.filter((c) => c === "hint").length;

interface Doing {
  doing: PracticeDoing;
  finished: { attemptId: number; entryId: number }[];
}

function makeDoing(r: PracticeRig): Doing {
  const finished: Doing["finished"] = [];
  const doing = new PracticeDoing({
    db: db(r),
    studyDir: r.f.study.dir,
    clock: () => r.f.now.value,
    call: { query: r.model, tempRoot: r.f.study.dir },
    writer: r.writer,
    onFinished: (info) => void finished.push(info),
  });
  return { doing, finished };
}

/** The outside item (Binary search on LeetCode, which the app cannot read) with its statement pasted. */
function outsideItem(r: PracticeRig, d: Doing, paste = true): number {
  const item = waitingItem(db(r), entry(r, "binary-search").id)!;
  assert.equal(item.content.workspace, "outside_site");
  if (paste) assert.deepEqual(d.doing.saveStatement(item.id, STATEMENT), { ok: true });
  return item.id;
}

/** Writes what the user typed and chose, as the screen does, and reports. */
async function report(d: Doing, itemId: number, work: { outcome: "site_pass" | "after_solution" | "not_solved" | "done"; code?: string; words?: string; minutes?: number; skipCheck?: boolean }) {
  assert.deepEqual(d.doing.saveWork(itemId, work), { ok: true });
  return d.doing.report(itemId);
}

/** Gives the item a reference with `n` key points, as an item the app could read would have. */
function withReference(r: PracticeRig, itemId: number, n: number): void {
  patchItemContent(db(r), itemId, { reference: "Halve the range each step.", keyPoints: Array.from({ length: n }, (_, i) => `Key point ${i + 1}.`), costs: { time: "O(log n)", space: "O(1)" } });
}

/** A judge answer for an item with `points` key points of which the first `covered` are covered. */
const verdictFor = (points: number, covered: number, over: Answer = {}): Answer =>
  goodVerdict({ verdicts: Array.from({ length: points }, (_, i) => ({ point: i + 1, covered: i < covered, why: `Reason ${i + 1}.` })), ...over });

/** The answer to a call that only writes the reference of a pasted problem: no work was read, so no verdicts. */
const referenceOnly = (): Answer => pastedVerdict({ verdicts: [], reasons: "", yours: null });

const png = (w = 20, h = 10): Uint8Array => new Uint8Array(createCanvas(w, h).toBuffer("image/png"));

async function rig(behaviour: Behaviour = {}): Promise<PracticeRig> {
  return writtenRig(behaviour);
}

// ---- The statement, hints, Study -------------------------------------------------------------------------------------

test("a pasted statement is saved on the item and its bank problem at once, with no model call, and the item starts", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const item = waitingItem(db(r), entry(r, "binary-search").id)!;
    assert.equal(item.content.statement, null);
    assert.equal(item.state, "written");
    const before = r.calls.length;
    assert.deepEqual(d.doing.saveStatement(item.id, STATEMENT), { ok: true });
    assert.equal(r.calls.length, before, "no call on the paste (P-15)");
    assert.equal(itemById(db(r), item.id)!.content.statement, STATEMENT);
    assert.equal(itemById(db(r), item.id)!.state, "started");
    assert.equal(bankOf(db(r), "cd").find((b) => b.url === item.content.url)?.statement, STATEMENT, "kept on the bank problem, so it is never asked for twice");
    // It stays the entry's next item until it is finished or set aside.
    assert.equal(waitingItem(db(r), entry(r, "binary-search").id)!.id, item.id);
    // A problem the app wrote has no statement to paste.
    const written = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(d.doing.saveStatement(written.id, "x").ok, false);
  } finally {
    r.dispose();
  }
});

test("Hint is one live call for each ask, marks the attempt assisted, and is aimed at what the user wrote; a pass after hints asks for a choice", async () => {
  const r = await rig({ hint: (n) => ({ hint: `Hint number ${n}: think about what the middle element tells you.` }) });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const first = await d.doing.hint(id, "I do not see how to avoid scanning every element");
    assert.equal(first.ok && first.hint.text.startsWith("Hint number 1"), true);
    const second = await d.doing.hint(id, "I tried the middle but cannot decide which half");
    assert.equal(second.ok, true);
    assert.equal(hintCalls(r), 2, "one live call for each ask");
    const prompt = r.model.seen.filter((s) => s.prompt.includes("WHERE THE LEARNER SAYS THEY ARE STUCK")).at(-1)!.prompt;
    assert.match(prompt, /cannot decide which half/);
    assert.match(prompt, /HINTS ALREADY GIVEN/, "a second hint is told what the first said");
    assert.match(prompt, new RegExp(STATEMENT.slice(0, 30)));
    assert.equal(workOf(db(r), id)!.hints.length, 2);
    assert.equal((await d.doing.hint(id, "   ")).ok, false, "words are needed");
    // A pass with hints counts as assisted: the result screen asks for the choice.
    const done = await report(d, id, { outcome: "site_pass", skipCheck: true });
    assert.equal(done.ok, true);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, (attempt.hints as unknown[]).length], ["assisted", 2]);
    const view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.needsChoice, view.hints, view.headline], [true, 2, "Passed, with hints"]);
    assert.deepEqual(d.doing.choose(attempt.id, "up"), { ok: true });
    assert.equal(entry(r, "binary-search").rung, 2);
    assert.equal(resultView(db(r), attempt.id)!.needsChoice, false);
  } finally {
    r.dispose();
  }
});

test("a hint needs the statement of a pasted problem, and the live call runs on the hints job at Opus 5.5 and high effort", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d, false);
    const refused = await d.doing.hint(id, "stuck");
    assert.deepEqual([refused.ok, hintCalls(r)], [false, 0]);
    assert.equal((db(r).prepare("SELECT COUNT(*) AS n FROM model_calls WHERE job = 'practice_hints'").get() as { n: number }).n, 0);
    d.doing.saveStatement(id, STATEMENT);
    assert.equal((await d.doing.hint(id, "stuck")).ok, true);
    const row = db(r).prepare("SELECT model, effort FROM model_calls WHERE job = 'practice_hints'").get() as { model: string; effort: string };
    assert.deepEqual([row.model, row.effort], ["claude-opus-5-5", "high"]);
  } finally {
    r.dispose();
  }
});

test("No idea where to start shows a written nudge at once with no call, and for a pasted problem one call writes it and keeps it; both count as hints", async () => {
  const r = await rig({ hint: () => ({ hint: "Notice what the sorted order guarantees." }) });
  try {
    const d = makeDoing(r);
    // A problem the app wrote has its first nudge already.
    const written = waitingItem(db(r), entry(r, "two-pointers").id)!;
    const shown = await d.doing.nudge(written.id);
    assert.deepEqual([shown.ok, hintCalls(r), shown.ok ? shown.hint.kind : null], [true, 0, "nudge"]);
    assert.equal(workOf(db(r), written.id)!.hints.length, 1, "it counts as a hint");
    // A pasted problem has none: one call writes it, and it is kept on the item.
    const id = outsideItem(r, d, false);
    assert.equal((await d.doing.nudge(id)).ok, false, "the statement is needed first");
    d.doing.saveStatement(id, STATEMENT);
    const made = await d.doing.nudge(id);
    assert.deepEqual([made.ok, hintCalls(r)], [true, 1]);
    assert.equal(itemById(db(r), id)!.content.nudge, "Notice what the sorted order guarantees.");
    await d.doing.nudge(id);
    assert.equal(hintCalls(r), 1, "asked once, never twice");
    assert.equal(workOf(db(r), id)!.hints.length, 2);
  } finally {
    r.dispose();
  }
});

test("Study opens the note with no call, and a pass after it counts as study: the entry stays where it is", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const before = r.calls.length;
    assert.deepEqual(d.doing.study(id), { ok: true });
    assert.equal(r.calls.length, before, "no call");
    const screen = itemScreen(db(r), entry(r, "binary-search"), itemById(db(r), id)!);
    assert.deepEqual(screen.studyNotes, [{ id: "cd-02", title: "Binary search" }]);
    assert.equal(screen.work.studied, true);
    assert.equal((await report(d, id, { outcome: "site_pass", skipCheck: true })).ok, true);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.studied, entry(r, "binary-search").rung, entry(r, "binary-search").phase], ["study", true, 1, "new"]);
    assert.match(resultView(db(r), attempt.id)!.detail ?? "", /counts as study/);
  } finally {
    r.dispose();
  }
});

// ---- Give up, broken, and what is kept ----------------------------------------------------------------------------------

test("Give up counts as not yet, shows no verdict or score, and for a pasted problem one call writes the reference, kept as the app's own", async () => {
  const r = await rig({ judge: () => referenceOnly() });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const gave = d.doing.giveUp(id);
    assert.equal(gave.ok, true);
    assert.equal(judgeCalls(r), 0, "Give up needs no call");
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.gaveUp, entry(r, "binary-search").rung, entry(r, "binary-search").phase], ["miss", true, 1, "climbing"]);
    assert.equal(d.finished.length, 1, "a backup follows a finished item");
    let view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.headline, view.score, view.points.length, view.reasons, view.outcome, view.referenceState], ["You gave up on this one", null, 0, null, "gave_up", "can_write"]);
    const written = await d.doing.writeReference(attempt.id);
    assert.equal(written.ok, true);
    view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.referenceState, view.referenceBy, view.keyPoints.length, view.costs?.reference?.time], ["have", "app", 3, "O(n)"]);
    assert.equal(itemById(db(r), id)!.basis, "outside_site");
    // The model that wrote the reference is recorded with the item, so the result screen names it.
    assert.equal(itemById(db(r), id)!.author?.model, "claude-opus-5-5");
    assert.deepEqual(view.referenceByline?.by === "model" && view.referenceByline.model, "claude-opus-5-5");
    assert.equal(judgeCalls(r), 1);
    assert.match(r.model.seen.at(-1)!.prompt, /no work to read/);
    // A problem that was never pasted has nothing to write from; pasting on the result screen allows it.
    const other = waitingItem(db(r), entry(r, "binary-search").id);
    assert.equal(other, null, "the next item is written when the user leaves the result screen");
  } finally {
    r.dispose();
  }
});

test("a problem given up with no pasted statement needs one before its reference can be written", async () => {
  const r = await rig({ judge: () => referenceOnly() });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d, false);
    assert.equal(d.doing.giveUp(id).ok, true);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.equal(resultView(db(r), attempt.id)!.referenceState, "needs_statement");
    assert.equal((await d.doing.writeReference(attempt.id)).ok, false);
    assert.equal(judgeCalls(r), 0);
    const saved = d.doing.saveResultStatement(attempt.id, STATEMENT);
    assert.equal(saved.ok && saved.result.referenceState, "can_write");
    assert.equal((await d.doing.writeReference(attempt.id)).ok, true);
    assert.equal(resultView(db(r), attempt.id)!.referenceState, "have");
  } finally {
    r.dispose();
  }
});

test("This problem is broken sets the item aside with its reason, marks the problem broken, and writes a replacement for the same rung at once", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const entryId = entry(r, "binary-search").id;
    assert.deepEqual(d.doing.broken(id, "LeetCode Premium only"), { ok: true });
    const item = itemById(db(r), id)!;
    assert.deepEqual([item.state, item.stateReason], ["set_aside", "LeetCode Premium only"]);
    assert.equal(attemptsOf(db(r), entryId).length, 0, "nothing counts");
    assert.deepEqual(brokenOf(db(r), "cd").problems.map((p) => [p.url, p.reason]), [[item.content.url, "LeetCode Premium only"]]);
    assert.equal(d.finished.length, 0);
    await r.writer.idle();
    const replacement = waitingItem(db(r), entryId)!;
    assert.notEqual(replacement.id, id);
    assert.equal(replacement.rung, 1, "for the same rung");
    assert.equal(r.calls.at(-1), "item:Binary search:1", "written at once, with a call");
    // The writer is given the broken list, so it never picks the problem again; an outside problem is not the app's own to replace.
    assert.match(r.model.seen.at(-1)!.prompt, /PROBLEMS AND LINKS MARKED BROKEN[\s\S]*LeetCode Premium only/);
    assert.doesNotMatch(r.model.seen.at(-1)!.prompt, /THE PROBLEM THIS ONE REPLACES/);
    assert.equal(d.doing.broken(id, "again").ok, false, "a set-aside item cannot be set aside twice");
    // The reason is optional.
    const next = replacement.id;
    assert.equal(d.doing.broken(next, "  ").ok, true);
    assert.equal(itemById(db(r), next)!.stateReason, "marked broken");
    await r.writer.idle();
  } finally {
    r.dispose();
  }
});

test("the writer of a replacement for the app's own problem is given that problem and the learner's reason, to check its new one for the fault", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = textItem(r);
    const statement = itemById(db(r), id)!.content.statement as string;
    assert.deepEqual(d.doing.broken(id, "It never says whether the list may hold repeats."), { ok: true });
    await r.writer.idle();
    const replacement = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.notEqual(replacement.id, id);
    const prompt = r.model.seen.at(-1)!.prompt;
    assert.ok(prompt.includes(`THE PROBLEM THIS ONE REPLACES\n${statement}\nThe learner marked it broken. Their reason: It never says whether the list may hold repeats.`));
    assert.deepEqual((replacement.input as { replaces?: unknown }).replaces, { statement, reason: "It never says whether the list may hold repeats." }, "the stored input keeps what the writer was given");
  } finally {
    r.dispose();
  }
});

test("leaving the item keeps what was typed: the item reopens as it was, the timer only counts up, and a started item stays the entry's next", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d, false);
    // The timer's first moments do not start the item.
    d.doing.saveWork(id, { seconds: 20 });
    assert.equal(itemById(db(r), id)!.state, "written");
    d.doing.saveWork(id, { seconds: 90 });
    assert.equal(itemById(db(r), id)!.state, "started");
    d.doing.saveWork(id, { seconds: 10 });
    d.doing.saveWork(id, { code: CODE, words: "Accepted, 58 ms", outcome: "site_pass", minutes: 23 });
    d.doing.saveStatement(id, STATEMENT);
    d.doing.addImage(id, "shot", png());
    const screen = d.doing.screenOf(id);
    assert.equal(screen.ok, true);
    if (!screen.ok) return;
    assert.deepEqual([screen.item.work.seconds, screen.item.work.code, screen.item.work.words, screen.item.work.outcome, screen.item.work.minutes, screen.item.work.images.length, screen.item.statement], [90, CODE, "Accepted, 58 ms", "site_pass", 23, 1, STATEMENT]);
    assert.equal(waitingItem(db(r), entry(r, "binary-search").id)!.id, id);
    // A message that is not a real figure is ignored by the bridge; the core never lowers the timer.
    assert.equal(workOf(db(r), id)!.seconds, 90);
  } finally {
    r.dispose();
  }
});

test("Too easy on a started item keeps it as the rung's spare, unstarted, with its work", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    d.doing.saveWork(id, { code: CODE });
    assert.equal(itemById(db(r), id)!.state, "started");
    tooEasy({ db: db(r), clock: () => r.f.now.value }, entry(r, "binary-search").id);
    const item = itemById(db(r), id)!;
    assert.deepEqual([item.spare, item.state], [true, "served"]);
    assert.equal(workOf(db(r), id)!.code, CODE);
    assert.equal(waitingItem(db(r), entry(r, "binary-search").id), null);
  } finally {
    r.dispose();
  }
});

// ---- Reporting back and the judge --------------------------------------------------------------------------------------

test("Passed the site's check with the code pasted: the judge reads the approach, scores it by the key points, and a pass moves the entry up", async () => {
  const r = await rig({ judge: () => pastedVerdict() });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const done = await report(d, id, { outcome: "site_pass", code: CODE, words: "Accepted, 58 ms", minutes: 21 });
    assert.equal(done.ok, true);
    assert.equal(judgeCalls(r), 1);
    // The judge is given the statement, the code and the site's words; the reference is its own to write.
    const prompt = r.model.seen.at(-1)!.prompt;
    assert.match(prompt, new RegExp(STATEMENT.slice(0, 30)));
    assert.match(prompt, /def search\(nums, target\)/);
    assert.match(prompt, /Accepted, 58 ms/);
    assert.match(prompt, /no reference yet/);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.score, attempt.minutes, attempt.outcomeReported, entry(r, "binary-search").rung], ["pass", 1, 21, "site_pass", 2]);
    assert.deepEqual((attempt.work as { code: string }).code, CODE);
    const view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.headline, view.points.length, view.points.every((p) => p.covered), view.reasons, view.referenceState, view.basis], ["Passed", 3, true, "Your work covers the key points.", "have", "the outside site's own check"]);
    const row = db(r).prepare("SELECT model, effort FROM model_calls WHERE job = 'practice_judge'").get() as { model: string; effort: string };
    assert.deepEqual([row.model, row.effort], ["claude-opus-5-5", "high"]);
    assert.deepEqual(d.finished.map((f) => f.attemptId), [attempt.id]);
  } finally {
    r.dispose();
  }
});

test("the judge's partial credit: 80% of the key points passes, and less is not yet; the score is worked out from the ticks", async () => {
  const cases: { points: number; covered: number; pass: boolean }[] = [
    { points: 5, covered: 4, pass: true },
    { points: 5, covered: 3, pass: false },
    { points: 3, covered: 2, pass: false },
    { points: 6, covered: 5, pass: true },
  ];
  for (const c of cases) {
    const r = await rig({ judge: () => verdictFor(c.points, c.covered) });
    try {
      const d = makeDoing(r);
      const id = outsideItem(r, d);
      withReference(r, id, c.points);
      assert.equal((await report(d, id, { outcome: "site_pass", code: CODE })).ok, true);
      const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
      assert.equal(attempt.score, c.covered / c.points);
      assert.equal(attempt.countedAs, c.pass ? "pass" : "miss", `${c.covered} of ${c.points}`);
      const view = resultView(db(r), attempt.id)!;
      assert.equal(view.points.filter((p) => p.covered).length, c.covered);
      assert.equal(view.headline, c.pass ? "Passed" : "Not yet");
      assert.equal(entry(r, "binary-search").rung, c.pass ? 2 : 1);
      // The item's own key points were used: the call wrote no reference.
      assert.equal(itemById(db(r), id)!.content.keyPoints.length, c.points);
    } finally {
      r.dispose();
    }
  }
});

test("an accepted but slower approach is not a pass yet: both costs show, and the reference is kept back so the user is told a faster approach exists, not what it is", async () => {
  const r = await rig({ judge: () => verdictFor(3, 3, { yours: { time: "O(n)", space: "O(1)" }, slower: true, reasons: "A faster approach exists: yours is O(n) and the reference is O(log n)." }) });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    withReference(r, id, 3);
    assert.equal((await report(d, id, { outcome: "site_pass", code: CODE })).ok, true);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.score, entry(r, "binary-search").rung], ["miss", 1, 1]);
    const view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.headline, view.hideReference, view.costs?.slower, view.costs?.yours?.time, view.costs?.reference?.time], ["Not yet", true, true, "O(n)", "O(log n)"]);
    assert.match(view.detail ?? "", /faster approach exists/);
    // The same code with the same score but no slower approach passes.
    assert.equal(resultView(db(r), attempt.id)!.outcome, "miss");
  } finally {
    r.dispose();
  }
});

test("Passed the site's check with nothing pasted asks for the code; Skip the approach check counts the site's verdict alone with no judge call", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const asked = await report(d, id, { outcome: "site_pass" });
    assert.deepEqual([asked.ok, !asked.ok && asked.saved, !asked.ok && asked.reason], [false, true, "Paste your code so the approach can be checked, or skip the approach check."]);
    assert.equal(judgeCalls(r), 0);
    assert.notEqual(workOf(db(r), id)!.reportedAt, null, "the report is saved");
    assert.equal(attemptsOf(db(r), entry(r, "binary-search").id).length, 0);
    const skipped = await d.doing.retryJudge(id, "skip");
    assert.equal(skipped.ok, true);
    assert.equal(judgeCalls(r), 0);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.score, entry(r, "binary-search").rung], ["pass", null, 2]);
    assert.match(resultView(db(r), attempt.id)!.detail ?? "", /approach was not checked/);
  } finally {
    r.dispose();
  }
});

// ---- An outside item whose answer is not code -------------------------------------------------------------------------------

/** A judge answer for a pasted problem whose reference has no costs: speed is not part of the skill. */
const noCostsVerdict = (over: Answer = {}): Answer =>
  pastedVerdict({ reference: { solution: "Work it out step by step.", keyPoints: ["Reads the question.", "Works step by step.", "Gives the answer."], costs: null }, yours: null, ...over });

test("an outside item whose answer is not code is reported with words or a screenshot alone: no code is asked for, and the judge is told it reads an answer", async () => {
  const words = await rig({ judge: () => noCostsVerdict() });
  try {
    const d = makeDoing(words);
    const id = outsideItem(words, d);
    reshape(words, id, { codeAnswer: false });
    assert.equal(itemScreen(db(words), entry(words, "binary-search"), itemById(db(words), id)!).codeAnswer, false);
    const done = await report(d, id, { outcome: "site_pass", words: "The past tense of 'to go' is 'went'." });
    assert.equal(done.ok, true, "words alone are the work to read");
    assert.equal(judgeCalls(words), 1);
    const prompt = words.model.seen.at(-1)!.prompt;
    assert.match(prompt, /on an outside site, which checks the answer itself/);
    assert.match(prompt, /THE LEARNER'S ANSWER OR WORK/);
    assert.doesNotMatch(prompt, /checks the code itself|THE LEARNER'S CODE OR WORK/);
    assert.equal(attemptsOf(db(words), entry(words, "binary-search").id)[0]!.countedAs, "pass");
  } finally {
    words.dispose();
  }
  const shot = await rig({ judge: (_n, _p, images) => (images === 1 ? noCostsVerdict() : "error") });
  try {
    const d = makeDoing(shot);
    const id = outsideItem(shot, d);
    reshape(shot, id, { codeAnswer: false });
    assert.equal(d.doing.addImage(id, "answer.png", png(300, 200)).ok, true);
    assert.equal((await report(d, id, { outcome: "site_pass" })).ok, true, "a screenshot alone is the work to read");
  } finally {
    shot.dispose();
  }
  const empty = await rig();
  try {
    const d = makeDoing(empty);
    const id = outsideItem(empty, d);
    reshape(empty, id, { codeAnswer: false });
    const asked = await report(d, id, { outcome: "site_pass" });
    assert.deepEqual([asked.ok, !asked.ok && asked.saved, !asked.ok && asked.reason], [false, true, reportWorkWords(false).refusal]);
    assert.doesNotMatch(!asked.ok ? asked.reason : "", /code/);
    assert.equal(judgeCalls(empty), 0);
  } finally {
    empty.dispose();
  }
});

test("a coding outside item still asks for code or a screenshot, and words alone do not count; an item that does not say counts as a coding item", async () => {
  assert.deepEqual([answersWithCode({}), answersWithCode({ codeAnswer: true }), answersWithCode({ codeAnswer: false })], [true, true, false]);
  assert.match(reportOutcomeHelp("site_pass", true), /reads your code/);
  assert.doesNotMatch(reportOutcomeHelp("site_pass", false), /code/);
  for (const field of [undefined, true]) {
    const r = await rig();
    try {
      const d = makeDoing(r);
      const id = outsideItem(r, d);
      if (field !== undefined) reshape(r, id, { codeAnswer: field });
      assert.equal(itemScreen(db(r), entry(r, "binary-search"), itemById(db(r), id)!).codeAnswer, true);
      const asked = await report(d, id, { outcome: "site_pass", words: "Accepted, in 52 ms." });
      assert.deepEqual([asked.ok, !asked.ok && asked.reason], [false, "Paste your code so the approach can be checked, or skip the approach check."]);
      assert.equal(judgeCalls(r), 0);
    } finally {
      r.dispose();
    }
  }
});

// ---- Speed counts only when the skill has costs ----------------------------------------------------------------------------

test("a judge answer that says slower on an item with no costs passes on its key points: the record drops it, and the judge is told speed is not part of the skill", async () => {
  const r = await rig({ judge: () => verdictFor(3, 3, { yours: { time: "O(n)", space: "O(1)" }, slower: true, reasons: "A faster approach exists." }) });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    patchItemContent(db(r), id, { reference: "Look at each item.", keyPoints: ["Key point 1.", "Key point 2.", "Key point 3."], costs: null });
    assert.equal((await report(d, id, { outcome: "site_pass", code: CODE })).ok, true);
    assert.match(r.model.seen.at(-1)!.prompt, /Speed is not part of this skill/);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.score, entry(r, "binary-search").rung], ["pass", 1, 2]);
    const record = attempt.judge as { slower: boolean; yours: unknown };
    assert.deepEqual([record.slower, record.yours], [false, null]);
    const view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.headline, view.hideReference, view.costs], ["Passed", false, null]);
  } finally {
    r.dispose();
  }
});

test("a reference the judge writes in the same call with no costs keeps speed out of the verdict; with costs a slower approach still fails", async () => {
  const slow = { yours: { time: "O(n^2)", space: "O(1)" }, slower: true };
  const none = await rig({ judge: () => noCostsVerdict(slow) });
  try {
    const d = makeDoing(none);
    const id = outsideItem(none, d);
    assert.equal((await report(d, id, { outcome: "site_pass", code: CODE })).ok, true);
    assert.match(none.model.seen.at(-1)!.prompt, /only when speed is part of the skill/);
    const attempt = attemptsOf(db(none), entry(none, "binary-search").id)[0]!;
    assert.equal(attempt.countedAs, "pass");
    assert.equal(itemById(db(none), id)!.content.costs, null);
    assert.equal(resultView(db(none), attempt.id)!.costs, null);
  } finally {
    none.dispose();
  }
  const timed = await rig({ judge: () => pastedVerdict(slow) });
  try {
    const d = makeDoing(timed);
    const id = outsideItem(timed, d);
    assert.equal((await report(d, id, { outcome: "site_pass", code: CODE })).ok, true);
    const attempt = attemptsOf(db(timed), entry(timed, "binary-search").id)[0]!;
    assert.equal(attempt.countedAs, "miss", "the reference has costs, so speed is part of the skill");
    assert.equal(resultView(db(timed), attempt.id)!.costs?.slower, true);
  } finally {
    timed.dispose();
  }
});

test("the checks follow the same rule: no cost of the learner's approach is asked for, and a contest's slower is ignored, when speed is not part of the skill", () => {
  const ok = goodVerdict({ slower: true }) as unknown as JudgeOutput;
  const existing = ["a", "b", "c"];
  assert.match(checkJudgeOutput(ok, { existing, mode: "judge", referenceCosts: true })[0] ?? "", /cost of the learner's approach/);
  assert.deepEqual(checkJudgeOutput(ok, { existing, mode: "judge", referenceCosts: false }), []);
  // A reference written in the same call says for itself whether it has costs.
  const noCosts = noCostsVerdict({ slower: true }) as unknown as JudgeOutput;
  assert.deepEqual(checkJudgeOutput(noCosts, { existing: [], mode: "judge", referenceCosts: false }), []);
  assert.match(checkJudgeOutput(pastedVerdict({ slower: true, yours: null }) as unknown as JudgeOutput, { existing: [], mode: "judge", referenceCosts: false })[0] ?? "", /cost of the learner's approach/);
  assert.equal(speedCounts(ok, { existing, referenceCosts: false }), false);
  assert.equal(speedCounts(pastedVerdict() as unknown as JudgeOutput, { existing: [], referenceCosts: false }), true);
  // A contest that ticks every point passes unless the reference has costs and the answer says slower.
  const change = { decision: "change" as const, reason: "r", verdicts: [1, 2, 3].map((point) => ({ point, covered: true, why: "w" })), passes: null, slower: true };
  assert.deepEqual(checkContest(change, { points: 3, speed: false }), []);
  assert.match(checkContest(change, { points: 3, speed: true })[0] ?? "", /still does not pass/);
});

test("Passed after looking at the solution and Not solved are misses with no judge call; Done with no work counts for nothing", async () => {
  const cases = [
    { outcome: "after_solution", counted: "miss", rung: 1 },
    { outcome: "not_solved", counted: "miss", rung: 1 },
    { outcome: "done", counted: "nothing", rung: 1 },
  ] as const;
  for (const c of cases) {
    const r = await rig();
    try {
      const d = makeDoing(r);
      const id = outsideItem(r, d);
      assert.equal((await report(d, id, { outcome: c.outcome, ...(c.outcome === "after_solution" ? { code: CODE } : {}) })).ok, true, c.outcome);
      const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
      assert.deepEqual([attempt.countedAs, entry(r, "binary-search").rung, attempt.outcomeReported], [c.counted, c.rung, c.outcome]);
      assert.equal(judgeCalls(r), 0, "no judge call");
      assert.equal(d.finished.length, 1);
      const view = resultView(db(r), attempt.id)!;
      if (c.outcome === "after_solution") assert.match(view.detail ?? "", /looked at the solution/);
      if (c.outcome === "done") assert.equal(view.headline, "Counted for nothing");
      else assert.equal(view.headline, "Not yet");
    } finally {
      r.dispose();
    }
  }
});

test("Done on a site with no check and some work: the judge reads it, and its score decides", async () => {
  const r = await rig({ judge: () => verdictFor(5, 5) });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    withReference(r, id, 5);
    assert.equal((await report(d, id, { outcome: "done", words: "I halved the range each time and stopped when it was empty." })).ok, true);
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.score], ["pass", 1]);
    assert.equal(judgeCalls(r), 1);
  } finally {
    r.dispose();
  }
});

test("when the judge cannot run, the work and the report are already saved: the user may try again, skip the check, or count nothing", async () => {
  const r = await rig({ judge: (n) => (n === 1 ? "limit" : n === 2 ? "error" : pastedVerdict()) });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const first = await report(d, id, { outcome: "site_pass", code: CODE, words: "Accepted", minutes: 15 });
    assert.equal(first.ok, false);
    assert.equal(!first.ok && first.saved, true);
    const kept = workOf(db(r), id)!;
    assert.deepEqual([kept.outcome, kept.code, kept.minutes, kept.reportedAt !== null, kept.judgeFailure !== null], ["site_pass", CODE, 15, true, true]);
    assert.equal(attemptsOf(db(r), entry(r, "binary-search").id).length, 0, "nothing counted yet");
    assert.equal(itemById(db(r), id)!.state, "started");
    assert.equal(d.finished.length, 0);
    // The screen reopens with the report and why the judge did not run.
    const screen = d.doing.screenOf(id);
    assert.equal(screen.ok && screen.item.work.reported && screen.item.work.judgeFailure !== null, true);
    assert.equal((await d.doing.retryJudge(id, "again")).ok, false, "a second failure");
    const ok = await d.doing.retryJudge(id, "again");
    assert.equal(ok.ok, true);
    assert.equal(workOf(db(r), id)!.judgeFailure, null);
    assert.equal(attemptsOf(db(r), entry(r, "binary-search").id)[0]!.countedAs, "pass");
  } finally {
    r.dispose();
  }
  const r2 = await rig({ judge: () => "limit" });
  try {
    const d = makeDoing(r2);
    const id = outsideItem(r2, d);
    assert.equal((await report(d, id, { outcome: "done", words: "worked it out by hand" })).ok, false);
    assert.equal((await d.doing.retryJudge(id, "nothing")).ok, true);
    assert.equal(attemptsOf(db(r2), entry(r2, "binary-search").id)[0]!.countedAs, "nothing");
  } finally {
    r2.dispose();
  }
});

test("a report needs an outcome, and a report back is only for an outside item", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const none = await d.doing.report(id);
    assert.deepEqual([none.ok, !none.ok && none.reason], [false, "Say how it went first."]);
    const written = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal((await d.doing.report(written.id)).ok, false);
  } finally {
    r.dispose();
  }
});

test("the judge's answer is checked: one verdict for every key point, a reference only when the problem has none, and costs when slower", () => {
  const ok = goodVerdict() as unknown as JudgeOutput;
  assert.deepEqual(checkJudgeOutput(ok, { existing: ["a", "b", "c"], mode: "judge", referenceCosts: true }), []);
  assert.equal(checkJudgeOutput({ ...ok, verdicts: ok.verdicts.slice(0, 2) }, { existing: ["a", "b", "c"], mode: "judge", referenceCosts: true }).length, 1, "a point left out");
  assert.equal(checkJudgeOutput({ ...ok, verdicts: ok.verdicts.map((v) => ({ ...v, point: 1 })) }, { existing: ["a", "b", "c"], mode: "judge", referenceCosts: true }).length, 1, "the same point three times");
  assert.match(checkJudgeOutput(ok, { existing: [], mode: "judge", referenceCosts: true })[0] ?? "", /no reference yet/);
  assert.match(checkJudgeOutput(pastedVerdict() as unknown as JudgeOutput, { existing: ["a", "b", "c"], mode: "judge", referenceCosts: true })[0] ?? "", /already has a reference/);
  assert.match(checkJudgeOutput({ ...ok, slower: true }, { existing: ["a", "b", "c"], mode: "judge", referenceCosts: true })[0] ?? "", /cost of the learner's approach/);
  assert.match(checkJudgeOutput(pastedVerdict() as unknown as JudgeOutput, { existing: [], mode: "reference_only", referenceCosts: true })[0] ?? "", /verdicts must be empty/);
});

// ---- Screenshots ------------------------------------------------------------------------------------------------------------

test("a screenshot is saved as taken under sources/practice, goes to the judge as an image, and counts as work to read", async () => {
  const r = await rig({ judge: (_n, _p, images) => (images === 1 ? pastedVerdict() : "error") });
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    const bytes = png(300, 200);
    const added = d.doing.addImage(id, "my code.png", bytes);
    assert.deepEqual(added.ok && added.images, [{ id: 1, name: "my code.png" }]);
    const file = join(r.f.study.dir, "sources", "practice", `item-${id}`, "1.png");
    assert.equal(existsSync(file), true);
    assert.deepEqual(new Uint8Array(readFileSync(file)), bytes, "stored as taken");
    assert.match(d.doing.imageData(id, 1) ?? "", /^data:image\/png;base64,/);
    // A screenshot of the code is enough for the approach check: no code was pasted.
    assert.equal((await report(d, id, { outcome: "site_pass" })).ok, true);
    assert.equal(attemptsOf(db(r), entry(r, "binary-search").id)[0]!.countedAs, "pass");
    const work = (attemptsOf(db(r), entry(r, "binary-search").id)[0]!.work as { images: string[] }).images;
    assert.deepEqual(work, [`sources/practice/item-${id}/1.png`]);
  } finally {
    r.dispose();
  }
});

test("a picture is checked by its first bytes, taken off before the report, and refused when it is not a picture or too big", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    assert.equal(d.doing.addImage(id, "notes.txt", new TextEncoder().encode("hello")).ok, false);
    assert.equal(d.doing.addImage(id, "empty", new Uint8Array(0)).ok, false);
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const refused = d.doing.addImage(id, "huge.png", big);
    assert.equal(!refused.ok && /biggest the app takes/.test(refused.reason), true);
    assert.equal(d.doing.addImage(id, "a.png", png()).ok, true);
    assert.equal(d.doing.addImage(id, "b.png", png()).ok, true);
    const removed = d.doing.removeImage(id, 1);
    assert.deepEqual(removed.ok && removed.images, [{ id: 2, name: "b.png" }]);
    assert.equal(existsSync(join(r.f.study.dir, "sources", "practice", `item-${id}`, "1.png")), false);
    assert.equal(imageTypeOf(png()), "image/png");
  } finally {
    r.dispose();
  }
});

test("the copy a model reads is scaled down to what it accepts; a picture that already fits is sent as it is", async () => {
  const small = png(400, 300);
  const same = await imageForModel(small);
  assert.deepEqual([same?.mediaType, same ? [...same.data].length : 0], ["image/png", small.length]);
  const wide = await imageForModel(png(3200, 1000));
  assert.equal(wide?.mediaType, "image/jpeg");
  const scaled = await loadImage(Buffer.from(wide!.data));
  assert.deepEqual([scaled.width, scaled.height], [MODEL_SIDE, Math.round(1000 * (MODEL_SIDE / 3200))]);
  assert.equal(await imageForModel(new Uint8Array([1, 2, 3])), null);
});

// ---- Mastering, and the result's state --------------------------------------------------------------------------------------

test("passing the top rung says so on the result screen", async () => {
  const r = await rig();
  try {
    tooEasy({ db: db(r), clock: () => r.f.now.value }, entry(r, "binary-search").id);
    r.writer.afterResult(entry(r, "binary-search").id);
    await r.writer.idle();
    const item = waitingItem(db(r), entry(r, "binary-search").id)!;
    assert.equal(item.rung, 2);
    const effect = recordResult({ db: db(r), clock: () => r.f.now.value }, { itemId: item.id, outcome: "pass" });
    const view = resultView(db(r), effect.attemptId)!;
    assert.deepEqual([view.mastered, view.phase, entry(r, "binary-search").phase, view.rungCount], [true, "mastered", "mastered", 2]);
  } finally {
    r.dispose();
  }
});

test("the rules' choice still works from the result screen's own call, and refuses a second choice", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    await d.doing.hint(id, "stuck here");
    await report(d, id, { outcome: "site_pass", skipCheck: true });
    const attempt = attemptsOf(db(r), entry(r, "binary-search").id)[0]!;
    assert.equal(d.doing.choose(attempt.id, "same").ok, true);
    assert.equal(entry(r, "binary-search").rung, 1);
    assert.equal(d.doing.choose(attempt.id, "up").ok, false);
    // Leaving the result screen writes the entry's next item.
    d.doing.leaveResult(entry(r, "binary-search").id);
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "binary-search").id)?.rung, 1);
    assert.equal(itemsOfEntry(db(r), entry(r, "binary-search").id).length, 2);
  } finally {
    r.dispose();
  }
});

// ---- The two jobs, and images on Codex ---------------------------------------------------------------------------------------

test("Practice hints and Practice judging are Settings jobs in the Practice group, on Opus 5.5 at high effort, with the call layer's default time guard", () => {
  for (const job of ["practice_hints", "practice_judge"] as const) {
    assert.deepEqual({ model: JOBS[job].model, effort: JOBS[job].effort, hasOwnTimeout: "timeoutMs" in JOBS[job] }, { model: "claude-opus-5-5", effort: "high", hasOwnTimeout: false });
    assert.ok((SETTINGS_JOBS as readonly string[]).includes(job));
    assert.equal(groupOfJob(job), "practice");
  }
  assert.equal(JOB_INFO.practice_hints.label, "Practice hints");
  assert.equal(JOB_INFO.practice_judge.label, "Practice judging");
});

test("a Practice job set to Codex is handed the screenshots as pictures, and the hint call too", async () => {
  const r = await rig();
  try {
    saveSetting(db(r), "practice_judge", "gpt-6.2-sol", "medium");
    saveSetting(db(r), "practice_hints", "gpt-6.2-sol", "medium");
    const seenImages: number[] = [];
    const fake = fakeCodex(async ({ inv, images }) => {
      seenImages.push(images.length);
      assert.ok(inv.images.every((f) => f.endsWith(".png") || f.endsWith(".jpg")));
      return answers(inv.prompt.includes("WHERE THE LEARNER SAYS") ? { hint: "Look at the middle element." } : pastedVerdict());
    });
    const doing = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { codex: fake, tempRoot: r.f.study.dir }, writer: r.writer });
    const d: Doing = { doing, finished: [] };
    const id = outsideItem(r, d);
    doing.addImage(id, "shot", png(2400, 800));
    assert.equal((await doing.hint(id, "stuck")).ok, true);
    assert.equal((await report(d, id, { outcome: "site_pass" })).ok, true);
    assert.deepEqual(seenImages, [1, 1]);
    assert.equal((db(r).prepare("SELECT provider FROM model_calls WHERE job = 'practice_judge'").get() as { provider: string }).provider, "codex");
    assert.equal(attemptsOf(db(r), entry(r, "binary-search").id)[0]!.countedAs, "assisted");
  } finally {
    r.dispose();
  }
});

test("an answer the judge already gave is kept with the work and used again; changing what it read makes it out of date", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const id = outsideItem(r, d);
    withReference(r, id, 3);
    const record = { points: [1, 2, 3].map((n) => ({ text: `Key point ${n}.`, covered: true, why: "Covered." })), reasons: "Fine.", yours: null, slower: false, author: null, callId: null };
    d.doing.saveWork(id, { outcome: "site_pass", code: CODE });
    patchWork(db(r), id, { judge: { record, score: 1 } });
    // The screen sends the same text again when the report is handed in: the kept answer stays.
    d.doing.saveWork(id, { outcome: "site_pass", code: CODE, minutes: 12 });
    assert.notEqual(workOf(db(r), id)!.judge, null);
    assert.equal((await d.doing.report(id)).ok, true);
    assert.equal(judgeCalls(r), 0, "the kept answer was used: no call");
    assert.equal(attemptsOf(db(r), entry(r, "binary-search").id)[0]!.countedAs, "pass");
  } finally {
    r.dispose();
  }
  const r2 = await rig();
  try {
    const d = makeDoing(r2);
    const id = outsideItem(r2, d);
    patchWork(db(r2), id, { judge: { record: null, score: 1 } });
    d.doing.saveWork(id, { code: "print('a different program')" });
    assert.equal(workOf(db(r2), id)!.judge, null, "the work changed, so the answer is out of date");
  } finally {
    r2.dispose();
  }
});

// ---- Items answered in the app (a bridge until the written, paper and code box slices) ------------------------------------------

/** Changes what an item holds, as a writer's different kind of item would (a code box item, an item with an answer key). */
function reshape(r: PracticeRig, itemId: number, over: Record<string, unknown>): void {
  const item = itemById(db(r), itemId)!;
  db(r).prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, ...over }), itemId);
}

const CODE_PARTS = { language: "python", testProgram: "print('PASS t1')", exampleTests: ["Returns 3 for [1, 2, 3].", "Returns 0 for an empty list."], hiddenTests: [], dataFiles: [] };

/** The text-box item of Two pointers, which the writer wrote with three key points and the judge to read it. */
const textItem = (r: PracticeRig): number => waitingItem(db(r), entry(r, "two-pointers").id)!.id;

test("a text-box item: Submit saves the answer, the judge reads it against the key points, and 80% passes; the pass moves the entry up", async () => {
  const r = await rig({ judge: () => goodVerdict() });
  try {
    const d = makeDoing(r);
    const id = textItem(r);
    const empty = await d.doing.submit(id);
    assert.deepEqual([empty.ok, !empty.ok && empty.reason], [false, "Type your answer, write it on the pad or upload a photo or file of it first."]);
    assert.equal(judgeCalls(r), 0);
    d.doing.saveWork(id, { code: "At most 4 steps: each step halves the range, and a sorted order lets a half be dropped." });
    assert.equal((await d.doing.submit(id)).ok, true);
    assert.equal(judgeCalls(r), 1);
    assert.match(r.model.seen.at(-1)!.prompt, /in the app, typed as text/);
    assert.match(r.model.seen.at(-1)!.prompt, /At most 4 steps/);
    assert.doesNotMatch(r.model.seen.at(-1)!.prompt, /WHAT THE LEARNER REPORTED/, "an item done in the app has no report");
    const attempt = attemptsOf(db(r), entry(r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.score, attempt.outcomeReported, entry(r, "two-pointers").rung], ["pass", 1, null, 2]);
    assert.equal(d.finished.length, 1, "a backup follows");
    const view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.headline, view.points.length, view.codeRead, view.answerKey, view.keyMatched], ["Passed", 3, false, null, null]);
  } finally {
    r.dispose();
  }
});

test("a text-box item judged below 80% is not yet, and a hint first makes a pass assisted", async () => {
  const r = await rig({ judge: () => verdictFor(3, 1) });
  try {
    const d = makeDoing(r);
    const id = textItem(r);
    d.doing.saveWork(id, { code: "I would look at every item." });
    assert.equal((await d.doing.submit(id)).ok, true);
    const attempt = attemptsOf(db(r), entry(r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, entry(r, "two-pointers").rung], ["miss", 1]);
    assert.equal(resultView(db(r), attempt.id)!.headline, "Not yet");
  } finally {
    r.dispose();
  }
  const r2 = await rig({ judge: () => goodVerdict(), hint: () => ({ hint: "Think about what halving does to the range." }) });
  try {
    const d = makeDoing(r2);
    const id = textItem(r2);
    assert.equal((await d.doing.hint(id, "I do not know where to begin")).ok, true);
    d.doing.saveWork(id, { code: "Halve the range each step." });
    assert.equal((await d.doing.submit(id)).ok, true);
    const attempt = attemptsOf(db(r2), entry(r2, "two-pointers").id)[0]!;
    assert.equal(attempt.countedAs, "assisted");
    assert.equal(resultView(db(r2), attempt.id)!.needsChoice, true);
  } finally {
    r2.dispose();
  }
});

test("a code box item with no tests to run (an older one): the judge alone reads the code, the prompt says it was not run, and the result says so", async () => {
  const r = await rig({ judge: () => verdictFor(3, 3, { yours: { time: "O(n)", space: "O(1)" } }) });
  try {
    const d = makeDoing(r);
    const id = textItem(r);
    reshape(r, id, { workspace: "code_box", checks: ["judge"], code: CODE_PARTS, costs: { time: "O(n)", space: "O(1)" } });
    const screen = d.doing.screenOf(id);
    assert.deepEqual(screen.ok && [screen.item.workspace, screen.item.language, screen.item.exampleTests.length], ["code_box", "python", 2]);
    d.doing.saveWork(id, { code: "def total(xs):\n    return sum(xs)" });
    assert.equal((await d.doing.submit(id)).ok, true);
    assert.equal(judgeCalls(r), 1);
    assert.match(r.model.seen.at(-1)!.prompt, /code box \(python\)\. The code was typed in the app and has NOT been run/);
    const attempt = attemptsOf(db(r), entry(r, "two-pointers").id)[0]!;
    assert.equal(attempt.countedAs, "pass");
    const view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.codeRead, view.costs?.yours?.time], [true, "O(n)"]);
  } finally {
    r.dispose();
  }
});

test("an answer-key item is compared by code, all or nothing, with no judge call unless its checks list the judge", async () => {
  const r = await rig({ judge: () => goodVerdict() });
  try {
    const d = makeDoing(r);
    let id = textItem(r);
    reshape(r, id, { checks: ["answer_key"], answerKey: ["4"], answerKind: { kind: "number", several: false, form: null } });
    d.doing.saveWork(id, { code: "Each step halves 12, so 12 to 6 to 3 to 2 to 1.", finalAnswer: "4" });
    assert.equal((await d.doing.submit(id)).ok, true);
    assert.equal(judgeCalls(r), 0, "the key alone decides");
    let attempt = attemptsOf(db(r), entry(r, "two-pointers").id).at(-1)!;
    assert.deepEqual([attempt.countedAs, attempt.score, entry(r, "two-pointers").rung], ["pass", null, 2]);
    let view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.answerKey, view.points.length], [true, ["4"], 0]);
    // A wrong answer is not yet: all or nothing.
    r.writer.afterResult(entry(r, "two-pointers").id);
    await r.writer.idle();
    id = waitingItem(db(r), entry(r, "two-pointers").id)!.id;
    reshape(r, id, { checks: ["answer_key"], answerKey: ["4"], answerKind: { kind: "number", several: false, form: null } });
    d.doing.saveWork(id, { finalAnswer: "5" });
    assert.equal((await d.doing.submit(id)).ok, true);
    attempt = attemptsOf(db(r), entry(r, "two-pointers").id).at(-1)!;
    assert.equal(attempt.countedAs, "miss");
    view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.headline], [false, "Not yet"]);
    assert.match(view.detail ?? "", /does not match the answer key/);
    assert.equal(judgeCalls(r), 0);
  } finally {
    r.dispose();
  }
});

test("an item whose checks list both the key and the judge: a right final answer goes on to the judge, which can still say not yet", async () => {
  const r = await rig({ judge: () => verdictFor(3, 1) });
  try {
    const d = makeDoing(r);
    const id = textItem(r);
    reshape(r, id, { checks: ["answer_key", "judge"], answerKey: ["4"] });
    d.doing.saveWork(id, { code: "Each step halves the range.", finalAnswer: "4" });
    await d.doing.submit(id);
    assert.equal(judgeCalls(r), 1, "the key matched, so the judge read the working");
    assert.match(r.model.seen.at(-1)!.prompt, /Code found the final answer is the key's answer/);
    const attempt = attemptsOf(db(r), entry(r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, resultView(db(r), attempt.id)!.keyMatched], ["miss", true]);
  } finally {
    r.dispose();
  }
});

test("when the judge cannot run after Submit, the answer is already saved: try again, or count nothing", async () => {
  const r = await rig({ judge: (n) => (n === 1 ? "limit" : goodVerdict()) });
  try {
    const d = makeDoing(r);
    const id = textItem(r);
    d.doing.saveWork(id, { code: "Halve the range each step; sorted order lets a half be dropped." });
    const first = await d.doing.submit(id);
    assert.deepEqual([first.ok, !first.ok && first.saved], [false, true]);
    const kept = workOf(db(r), id)!;
    assert.deepEqual([kept.code.startsWith("Halve"), kept.reportedAt !== null, kept.judgeFailure !== null], [true, true, true]);
    assert.equal(attemptsOf(db(r), entry(r, "two-pointers").id).length, 0);
    assert.equal(itemById(db(r), id)!.state, "started");
    const screen = d.doing.screenOf(id);
    assert.equal(screen.ok && screen.item.work.judgeFailure !== null && screen.item.work.code.startsWith("Halve"), true);
    assert.equal((await d.doing.retryJudge(id, "skip")).ok, false, "there is no site verdict to count alone");
    assert.equal((await d.doing.retryJudge(id, "again")).ok, true);
    assert.equal(attemptsOf(db(r), entry(r, "two-pointers").id)[0]!.countedAs, "pass");
  } finally {
    r.dispose();
  }
  const r2 = await rig({ judge: () => "limit" });
  try {
    const d = makeDoing(r2);
    const id = textItem(r2);
    d.doing.saveWork(id, { code: "an answer" });
    assert.equal((await d.doing.submit(id)).ok, false);
    assert.equal((await d.doing.retryJudge(id, "nothing")).ok, true);
    assert.equal(attemptsOf(db(r2), entry(r2, "two-pointers").id)[0]!.countedAs, "nothing");
  } finally {
    r2.dispose();
  }
});

test("Submit is only for an item done in the app, and Report back only for an outside item", async () => {
  const r = await rig();
  try {
    const d = makeDoing(r);
    const outsideId = outsideItem(r, d);
    assert.equal((await d.doing.submit(outsideId)).ok, false);
    assert.equal((await d.doing.report(textItem(r))).ok, false);
  } finally {
    r.dispose();
  }
});

