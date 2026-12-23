// Practice, milestone 3 slice 2 (PD-4, PD-5, PD-9, PD-27, PD-28, PD-38, PD-39): written work and paper with photos, the judge for written
// work, the reveal with the user's own ticks, a capstone's climb, and weaknesses flowing down from a capstone to its skills (findings,
// Recent trouble, due for upkeep, the item written again, "Back to rung N"). Every model call is a fake.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { createCanvas } from "@napi-rs/canvas";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { itemScreen, resultView } from "../src/core/practice/item-screen.ts";
import { attemptsOf, itemsOfEntry, waitingItem, wordsOf } from "../src/core/practice/items.ts";
import { PRACTICE_WRITER_BRIEF } from "../src/core/practice/item-writer.ts";
import { PRACTICE_SYSTEM } from "../src/core/practice/step1.ts";
import { SECTION_SYSTEM } from "../src/core/practice/step2.ts";
import { JUDGE_BRIEF, checkJudgeOutput, judgeSchema, weakCandidates, type JudgeOutput } from "../src/core/practice/judge.ts";
import { practicePage } from "../src/core/practice/lists.ts";
import { backToRung, knowThis, recordResult, tooEasy, undoKnowThis } from "../src/core/practice/rules.ts";
import { step2Problems } from "../src/core/practice/shapes.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { weakById } from "../src/core/practice/weak.ts";
import { workOf } from "../src/core/practice/work.ts";
import { dayNumber } from "../src/core/review/days.ts";
import { afterRating } from "../src/core/review/memory.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { ItemScreen, ResultView } from "../src/shared/practice-item.ts";
import { capstone, goodItem, goodStep1, goodStep2, goodVerdict, approvePlan, practiceRig, recipe, startConcept, type Answer, type Behaviour, type PracticeRig } from "./helpers/practice-fixture.ts";
import { OFFICE_REL, zip } from "./helpers/office-zip.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let rendering: Renderer;
before(async () => {
  rendering = await startRenderer();
});
after(async () => {
  await rendering.close();
});

const db = (r: PracticeRig) => r.f.study.db;
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;
const deps = (r: PracticeRig) => ({ db: db(r), clock: () => r.f.now.value });
const png = (w = 40, h = 30): Uint8Array => new Uint8Array(createCanvas(w, h).toBuffer("image/png"));
/** A spreadsheet of a learner's working: a number and the formula that worked from it. */
const WORKING = zip({
  "xl/workbook.xml": `<workbook xmlns:r="${OFFICE_REL}"><sheets><sheet name="Range" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${OFFICE_REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1"><v>64</v></c><c r="B1"><f>LOG(A1,2)</f><v>6</v></c></row></sheetData></worksheet>`,
});
const today = (r: PracticeRig): string => studyDayOf(r.f.now.value);
const dayLater = (r: PracticeRig, days: number): void => void (r.f.now.value = new Date(r.f.now.value.getTime() + days * 86_400_000));

// ---- A capstone to work on ---------------------------------------------------------------------------------------------

/** A design problem done on paper, judged by key points or checked by the user's own ticks. */
const sketchItem = (like: string): Answer => ({ origin: "written", alsoUses: [], bank: null, name: null, url: null, like, insight: "Choose which kind of search fits each part.", varies: null, modelledOn: null, workspace: "paper", checks: ["judge", "ticks"] });

const SIX = ["Names the parts of the service.", "Says how a request finds the right shard.", "Puts a cache in front of the index.", "Keeps the index sorted so it can be halved.", "Handles two users searching for the same name.", "Says what happens when a shard is down."];
let designs = 0;
// Each design names its own size, as a real writer's variant would: the app refuses a variant that copies the problem it varies.
const designItem = (): Answer => goodItem({ statement: `Design a search service for ${10 + designs++} million documents. State your requirements, draw the parts, and say what you would cache.`, keyPoints: SIX, reference: "Split the index across shards, cache hot queries, keep each shard sorted so a halving search finds a name." });

/** A judge answer for the capstone's six key points of which the first `covered` are covered. */
const verdict6 = (covered: number, over: Answer = {}): Answer => goodVerdict({ verdicts: SIX.map((_, i) => ({ point: i + 1, covered: i < covered, why: `Reason ${i + 1}.` })), ...over });

interface Seen {
  prompt: string;
  images: number;
}

interface Made {
  r: PracticeRig;
  d: PracticeDoing;
  /** What every judge call was given. */
  judged: Seen[];
  finished: { attemptId: number; entryId: number }[];
}

/**
 * A course whose capstone "Whole searches" needs the skills named in `needs`, done on paper (judged, or checked by ticks). The skills in
 * `master` are mastered by Too easy, so the capstone opens; its first item is then written.
 */
async function capstoneRig(o: { needs?: string[]; start?: string[]; master?: string[]; judge?: (n: number, prompt: string) => Answer | "error" } = {}): Promise<Made> {
  const needs = o.needs ?? ["binary-search", "two-pointers"];
  const judged: Seen[] = [];
  const behaviour: Behaviour = {
    step1: () => goodStep1({ capstones: [capstone({ needs, recipe: recipe({ workspaces: ["text_box", "paper"], checks: ["judge", "ticks"] }) })], noCapstones: null }),
    step2: (_section, _n, prompt) => {
      const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);
      return goodStep2(entries, { "whole-searches": { rungs: [{ kind: "plain", items: [sketchItem("A small whole search service.")] }, { kind: "harder", items: [sketchItem("The same service at ten times the size.")] }] } });
    },
    item: (title) => (title === "Whole searches" ? designItem() : goodItem()),
    judge: (n, prompt, images) => {
      judged.push({ prompt, images });
      return o.judge?.(n, prompt) ?? (prompt.includes("THIS IS A CAPSTONE") ? verdict6(6) : goodVerdict());
    },
  };
  const r = await practiceRig(behaviour, { writer: true });
  await approvePlan(r);
  for (const note of o.start ?? ["cd-02", "cd-03"]) {
    startConcept(r, note);
    r.planner.conceptStarted(note);
  }
  await r.planner.idle();
  await r.writer.idle();
  for (const key of o.master ?? ["binary-search", "two-pointers"]) {
    tooEasy(deps(r), entry(r, key).id);
    tooEasy(deps(r), entry(r, key).id);
  }
  r.writer.rescan();
  await r.writer.idle();
  const finished: Made["finished"] = [];
  const d = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer, onFinished: (info) => void finished.push(info) });
  return { r, d, judged, finished };
}

/** The user leaves a result screen: the entry's next item is written. */
async function leave(m: Made, key: string): Promise<void> {
  m.d.leaveResult(entry(m.r, key).id);
  await m.r.writer.idle();
}

const resultOf = (m: Made, attemptId: number): ResultView => {
  const shown = m.d.result(attemptId);
  assert.equal(shown.ok, true);
  return (shown as { ok: true; result: ResultView }).result;
};

// ---- Written work and paper with photos --------------------------------------------------------------------------------------

test("a design on paper: photos and typed words are the work; the judge reads the photos, scores by key points (4 of 6 is not yet, 5 of 6 passes), and a capstone climbs and is mastered", async () => {
  let call = 0;
  const m = await capstoneRig({ judge: () => verdict6([4, 5, 5][call++] ?? 6) });
  const { r, d } = m;
  try {
    const cap = entry(r, "whole-searches");
    assert.equal(cap.phase, "new");
    const item = waitingItem(db(r), cap.id)!;
    assert.deepEqual([item.layer, item.content.workspace, item.content.checks], ["capstone", "paper", ["judge", "ticks"]]);
    const screen = itemScreen(db(r), cap, item);
    assert.deepEqual([screen.workspace, screen.offersTicks, screen.reveal], ["paper", true, null]);

    // Nothing typed and no photo: nothing to judge, and no call.
    const none = await d.submit(item.id);
    assert.deepEqual([none.ok, !none.ok && none.reason], [false, "Write your work on the pad, type it or upload a photo or file of it first."]);
    assert.equal(m.judged.length, 0);

    // One photo is enough. The judge is given it, told the work is on paper, and given the subject's skills to name from.
    assert.equal(d.addImage(item.id, "design.png", png()).ok, true);
    assert.equal((await d.submit(item.id)).ok, true);
    assert.equal(m.judged[0]?.images, 1);
    const prompt = m.judged[0]!.prompt;
    assert.match(prompt, /on paper or a whiteboard, with photos or files of the work added/);
    assert.match(prompt, /The learner added a photo to show their paper work; it is attached\./);
    assert.match(prompt, /\(nothing typed\)/);
    assert.match(prompt, /THIS IS A CAPSTONE/);
    assert.match(prompt, /- binary-search: Binary search; 1 plain, 2 varied/);
    assert.doesNotMatch(prompt, /- whole-searches:/, "a capstone is not a skill it can name");
    const first = attemptsOf(db(r), cap.id)[0]!;
    assert.deepEqual([first.countedAs, Math.round((first.score ?? 0) * 100), (first.work as { images: string[] }).images.length], ["miss", 67, 1]);
    const view1 = resultView(db(r), first.id)!;
    assert.deepEqual([view1.headline, view1.points.filter((p) => p.covered).length, view1.points.length, view1.added.length], ["Not yet", 4, 6, 1]);
    assert.equal(entry(r, "whole-searches").phase, "climbing", "its first result puts it In progress");
    await leave(m, "whole-searches");

    // Typed words beside two photos: 5 of 6 is 83%, a pass.
    const second = waitingItem(db(r), cap.id)!;
    assert.equal(second.id === item.id, false);
    d.addImage(second.id, "one.png", png());
    d.addImage(second.id, "two.png", png());
    d.saveWork(second.id, { code: "A cache sits in front of three shards." });
    assert.equal((await d.submit(second.id)).ok, true);
    assert.equal(m.judged[1]?.images, 2);
    assert.match(m.judged[1]!.prompt, /A cache sits in front of three shards\./);
    assert.match(m.judged[1]!.prompt, /The learner added 2 photos/);
    // The first result was a miss, so rung 1 needs two clean passes (PD-11): this is the first, and the entry stays.
    assert.deepEqual([entry(r, "whole-searches").rung, entry(r, "whole-searches").phase], [1, "climbing"]);
    await leave(m, "whole-searches");
    const again = waitingItem(db(r), cap.id)!;
    assert.deepEqual([again.rung, again.kind], [1, "variant"], "another problem on the same rung, so the two passes are two different problems");
    d.saveWork(again.id, { code: "A cache sits in front of three shards, with a sorted index in each." });
    assert.equal((await d.submit(again.id)).ok, true);
    assert.deepEqual([entry(r, "whole-searches").rung, entry(r, "whole-searches").phase], [2, "climbing"]);
    await leave(m, "whole-searches");

    // Typed only, on the top rung: the capstone is mastered like any entry, and its next item is an upkeep item.
    const third = waitingItem(db(r), cap.id)!;
    assert.equal(third.rung, 2);
    d.saveWork(third.id, { code: "The service in words: shards, a cache, a sorted index per shard." });
    assert.equal((await d.submit(third.id)).ok, true);
    assert.equal(m.judged[3]?.images, 0);
    const mastered = entry(r, "whole-searches");
    assert.deepEqual([mastered.phase, mastered.memory !== null, mastered.masteredDay], ["mastered", true, today(r)]);
    await leave(m, "whole-searches");
    assert.equal(waitingItem(db(r), cap.id)?.rung, 2, "upkeep is on the top rung");
    assert.equal(m.finished.length, 4, "a backup follows each finished item");
  } finally {
    r.dispose();
  }
});

test("typed text in the text box is the work of a text-box item, and photos of work that cannot be read are refused before a call", async () => {
  const m = await capstoneRig();
  const { r, d } = m;
  try {
    const item = waitingItem(db(r), entry(r, "whole-searches").id)!;
    // A picture whose bytes are a PNG's first bytes and nothing else is a picture by its type but cannot be read.
    const broken = new Uint8Array(64);
    broken.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(d.addImage(item.id, "blur.png", broken).ok, true);
    const refused = await d.submit(item.id);
    assert.deepEqual([refused.ok, !refused.ok && /could not be read/.test(refused.reason), !refused.ok && refused.saved], [false, true, true]);
    assert.equal(m.judged.length, 0, "no call is made for work no one can read");
    assert.equal(workOf(db(r), item.id)?.images.length, 1, "the photo and the report are kept");
    // A text-box item (Two pointers) is judged from what was typed, as slice 1 did.
    const text = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(text.content.workspace, "text_box");
    assert.deepEqual(d.saveWork(text.id, { code: "Halve the range each step." }), { ok: true });
    assert.equal((await d.submit(text.id)).ok, true);
    assert.match(m.judged[0]!.prompt, /in the app, typed as text/);
    assert.match(m.judged[0]!.prompt, /THE LEARNER'S ANSWER \(typed\)/);
  } finally {
    r.dispose();
  }
});

test("a text-box item takes handwriting and photos as well as typing: either alone is work, and the judge is told where each part is", async () => {
  // The judge writes out what it read from handwritten pages before it judges, as it must when there are pages.
  const m = await capstoneRig({ judge: (_n, prompt) => (prompt.includes("by hand in the app") ? goodVerdict({ read: "Halve the range each step." }) : goodVerdict()) });
  const { r, d } = m;
  try {
    const leave = (key: string): Promise<void> => (d.leaveResult(entry(r, key).id), r.writer.idle());
    // A handwritten page alone is the work of a text-box item.
    const first = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(first.content.workspace, "text_box");
    assert.equal(d.saveInkPages(first.id, [png()]).ok, true);
    const sent = await d.submit(first.id);
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.equal(m.judged[0]?.images, 1);
    assert.match(m.judged[0]!.prompt, /in the app: typed, and handwritten on the app's pad or shown in photos or files the learner added/);
    assert.match(m.judged[0]!.prompt, /THE LEARNER'S ANSWER, TYPED \(the rest is in the pictures or files attached; may be empty\)\n\(nothing typed\)/);
    assert.match(m.judged[0]!.prompt, /The learner wrote a page by hand in the app/);
    // A photo alone is the work of the next one, called a photo of the work, not a screenshot.
    await leave("two-pointers");
    const second = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.notEqual(second.id, first.id);
    assert.equal(d.addImage(second.id, "Photo of my work", png()).ok, true);
    assert.equal((await d.submit(second.id)).ok, true);
    assert.match(m.judged[1]!.prompt, /The learner added a photo to show their work; it is attached\./);
    // A spreadsheet of the working is the work of the third: the judge reads its cells and formulas under the file's name.
    await leave("two-pointers");
    const third = waitingItem(db(r), entry(r, "two-pointers").id)!;
    const sheet = d.addImage(third.id, "working.xlsx", WORKING);
    assert.deepEqual(sheet.ok && sheet.images, [{ id: 1, name: "working.xlsx", kind: "sheet" }]);
    assert.equal(d.imageData(third.id, 1), null, "a file is not shown as a picture");
    assert.equal((await d.submit(third.id)).ok, true);
    assert.equal(m.judged[2]?.images, 0);
    assert.match(m.judged[2]!.prompt, /THE FILE "working\.xlsx" THE LEARNER ADDED \(an Excel workbook, as text: [^\n]*\)\nSheet: Range\nA1: 64 \| B1: 6 \(=LOG\(A1,2\)\)/);
    assert.match(m.judged[2]!.prompt, /The learner added the file "working\.xlsx" to show their work; it is attached\./);
  } finally {
    r.dispose();
  }
});

test("the judge is told that for open work the key points are what any good answer covers, and that a photo of paper is the work", () => {
  assert.match(JUDGE_BRIEF, /not one right answer: a different design or argument that covers them passes/);
  assert.match(JUDGE_BRIEF, /Screenshots and photos may be attached/);
  assert.match(JUDGE_BRIEF, /name in weak each listed skill the work used badly/);
});

test("the planners and the item writer are told what a capstone is and how a design on paper is checked", () => {
  assert.match(PRACTICE_SYSTEM, /capstone's items are whole problems written by the app/);
  assert.match(PRACTICE_SYSTEM, /ticks needs paper/);
  assert.match(SECTION_SYSTEM, /A capstone \(marked "a capstone" below\) is one whole piece of work/);
  assert.match(SECTION_SYSTEM, /never a bank problem or done on an outside site/);
  assert.match(PRACTICE_WRITER_BRIEF, /A capstone is a whole piece of work that needs the skills together/);
  assert.match(PRACTICE_WRITER_BRIEF, /check against their work/);
});

// ---- The reveal with the user's ticks ------------------------------------------------------------------------------------

test("Done on a sketch kept on paper reveals the reference, the ticks are kept as they go and count nothing, and they tell the writer what the next item is for", async () => {
  const m = await capstoneRig();
  const { r, d } = m;
  try {
    const cap = entry(r, "whole-searches");
    const item = waitingItem(db(r), cap.id)!;
    // The reference is not sent before Done.
    assert.equal(JSON.stringify(itemScreen(db(r), cap, item)).includes("Split the index across shards"), false);
    // Typed work or a photo gets a verdict instead: Done is refused beside work.
    d.addImage(item.id, "a.png", png());
    const refused = d.reveal(item.id);
    assert.equal(!refused.ok && /Submit it for a verdict/.test(refused.reason), true);
    d.removeImage(item.id, 1);
    const shown = d.reveal(item.id);
    assert.equal(shown.ok && shown.reveal.keyPoints.length, 6);
    assert.equal(shown.ok && shown.reveal.reference.startsWith("Split the index across shards"), true);

    // Leaving the item and coming back finds the reveal and the ticks as they were.
    assert.deepEqual(d.saveTicks(item.id, [4, 0, 4, 2, 99, -1]), { ok: true });
    const reopened = itemScreen(db(r), cap, item);
    assert.deepEqual([reopened.work.revealed, reopened.work.ticks, reopened.reveal?.keyPoints.length], [true, [0, 2, 4], 6]);
    // The reference has been seen, so a verdict can no longer be given on this item.
    const late = await d.submit(item.id);
    assert.equal(!late.ok && /seen the reference/.test(late.reason), true);

    const before = r.calls.length;
    assert.equal(d.finishTicks(item.id).ok, true);
    assert.equal(r.calls.filter((c) => c === "judge").length, 0, "no judge reads a sketch the user ticked");
    assert.equal(r.calls.length, before);
    const attempt = attemptsOf(db(r), cap.id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.score, attempt.judge], ["nothing", null, null]);
    assert.deepEqual([entry(r, "whole-searches").phase, entry(r, "whole-searches").rung], ["new", 1], "ticks count nothing: the entry does not move");
    const view = resultView(db(r), attempt.id)!;
    assert.deepEqual([view.headline, view.score, view.points, view.ticks?.filter((t) => t.covered).length, view.ticks?.length], ["Checked by your own ticks", null, [], 3, 6]);
    assert.match(view.detail ?? "", /count for nothing/);
    assert.equal(view.referenceState, "have", "the reference with its key points stays on the result");

    // The next item is written aimed by what the user ticked.
    await leave(m, "whole-searches");
    const prompt = r.model.seen.filter((s) => s.prompt.includes('the capstone "Whole searches"')).at(-1)!.prompt;
    assert.match(prompt, /checked it against the reference themselves/);
    assert.match(prompt, /Points they said their work had: Names the parts of the service\./);
    assert.match(prompt, /Points they said it lacked: Says how a request finds the right shard\./);
  } finally {
    r.dispose();
  }
});

test("Done is only for a design problem whose checks include the user's ticks", async () => {
  const m = await capstoneRig();
  const { r, d } = m;
  try {
    const text = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(itemScreen(db(r), entry(r, "two-pointers"), text).offersTicks, false);
    const refused = d.reveal(text.id);
    assert.equal(!refused.ok && /not by your own ticks/.test(refused.reason), true);
    assert.equal(d.saveTicks(text.id, [0]).ok, false, "ticks need the reveal first");
    assert.equal(d.finishTicks(text.id).ok, false);
  } finally {
    r.dispose();
  }
});

test("a ladder item with the check ticks must be done on paper", () => {
  const item = (workspace: string) => ({ origin: "written", alsoUses: [], bank: null, name: null, url: null, like: "A whole design for a service.", insight: "Choose the right parts.", varies: null, modelledOn: null, workspace, checks: ["judge", "ticks"] });
  const rec = recipe({ workspaces: ["text_box", "paper"], checks: ["judge", "ticks"] }) as never;
  const ctx = { entries: [{ key: "whole", recipe: rec }], bank: new Map(), brokenUrls: new Set<string>(), allowed: { outsideSites: true, codeBox: false, paper: true, microphone: false, languages: [] }, sourceUrls: new Set<string>() };
  const answer = (workspace: string) => ({ entries: [{ entry: "whole", recipe: null, rungs: [{ kind: "plain" as const, items: [item(workspace) as never] }], start: { rung: 1, reason: "" } }] });
  assert.deepEqual(step2Problems(answer("paper"), ctx), []);
  assert.match(step2Problems(answer("text_box"), ctx)[0] ?? "", /"ticks" needs the workspace paper/);
});

// ---- Weaknesses flow down -------------------------------------------------------------------------------------------------------

const NAMED = [
  { skill: "binary-search", rung: 2, why: "Searched the whole list instead of halving it." },
  { skill: "two-pointers", rung: 1, why: "Did not see that sorted input lets two pointers meet." },
];

/** Opens the capstone's first item with a photo, submits it, and returns its attempt. */
async function submitCapstone(m: Made): Promise<number> {
  const item = waitingItem(db(m.r), entry(m.r, "whole-searches").id)!;
  m.d.addImage(item.id, "design.png", png());
  const done = await m.d.submit(item.id);
  assert.equal(done.ok, true);
  // The items written again for the skills that were named finish before the test goes on.
  await m.r.writer.idle();
  return (done as { ok: true; attemptId: number }).attemptId;
}

test("the judge names weak skills from the subject's Practice entries only: a bad name is sent back once; each named skill gets a finding and nothing of its own moves", async () => {
  const m = await capstoneRig({ judge: (n) => (n === 1 ? verdict6(6, { weak: [{ skill: "hash-map", rung: 1, why: "A concept that is not a Practice entry." }] }) : verdict6(5, { weak: NAMED })) });
  const { r, d } = m;
  try {
    const bs = entry(r, "binary-search");
    const tp = entry(r, "two-pointers");
    const before = [bs, tp].map((e) => JSON.stringify([e.phase, e.rung, e.memory, e.masteredDay]));
    const waitingBefore = [bs.id, tp.id].map((id) => waitingItem(db(r), id)!.id);
    const attemptId = await submitCapstone(m);
    assert.equal((db(r).prepare("SELECT attempts FROM model_calls WHERE job = 'practice_judge'").get() as { attempts: number }).attempts, 2, "the bad name was sent back once, inside the call");
    assert.match(m.judged[0]!.prompt, /binary-search: Binary search/);

    // The capstone passed at 5 of 6 and still named two skills.
    const view = resultOf(m, attemptId);
    assert.equal(view.countedAs, "pass");
    assert.deepEqual(view.weak.map((w) => [w.title, w.rung, w.listed, w.phase, w.canGoBack]), [["Binary search", 2, true, "mastered", true], ["Two pointers", 1, true, "mastered", true]]);
    const stored = attemptsOf(db(r), entry(r, "whole-searches").id)[0]!;
    assert.equal((stored.weak as unknown[]).length, 2);

    // Their rung and FSRS state do not move; each has a finding.
    assert.deepEqual([entry(r, "binary-search"), entry(r, "two-pointers")].map((e) => JSON.stringify([e.phase, e.rung, e.memory, e.masteredDay])), before);
    assert.equal((db(r).prepare("SELECT COUNT(*) AS n FROM practice_weak").get() as { n: number }).n, 2);

    // Each waiting item (not started) is written again, aimed at what was found.
    await r.writer.idle();
    for (const [i, key] of (["binary-search", "two-pointers"] as const).entries()) {
      const next = waitingItem(db(r), entry(r, key).id)!;
      assert.notEqual(next.id, waitingBefore[i]);
      assert.equal(itemsOfEntry(db(r), entry(r, key).id).find((x) => x.id === waitingBefore[i])?.state, "withdrawn");
      const prompt = r.model.seen.filter((s) => s.prompt.includes(`the skill "${entry(r, key).title}"`)).at(-1)!.prompt;
      assert.match(prompt, /WHAT A LARGER PROBLEM FOUND WEAK IN THIS SKILL/);
      assert.match(prompt, new RegExp(`In "Whole searches".*${NAMED[i]!.why.slice(0, 20)}`));
      assert.equal((next.input as { weak: { why: string }[] }).weak[0]?.why, NAMED[i]!.why);
    }
    const open = db(r).prepare("SELECT COUNT(*) AS n FROM practice_weak WHERE answered_by IS NULL").get() as { n: number };
    assert.equal(open.n, 0, "the written items answered the findings");
  } finally {
    r.dispose();
  }
});

test("a mastered skill a capstone found weak is due for upkeep on the next study day, not today; I know this answers it, and Undo takes that back", async () => {
  const m = await capstoneRig({ judge: () => verdict6(6, { weak: [NAMED[1]!] }) });
  const { r } = m;
  try {
    await submitCapstone(m);
    await r.writer.idle();
    const dueTitles = (): string[] => practicePage(deps(r), { sort: "best", subjects: null }).due.tier2.map((x) => x.title);
    assert.deepEqual(dueTitles(), [], "FSRS has not brought it back yet and the finding is due the day after");
    dayLater(r, 1);
    assert.deepEqual(dueTitles(), ["Two pointers"]);
    const row = practicePage(deps(r), { sort: "best", subjects: null }).mastered.find((x) => x.title === "Two pointers")!;
    assert.equal(row.dueOn, studyDayOf(r.f.now.value), "All mastered skills shows the same day");
    // The user's word answers the finding: it is no longer due for it.
    const word = knowThis(deps(r), entry(r, "two-pointers").id);
    assert.deepEqual(dueTitles(), []);
    undoKnowThis(deps(r), word.wordId);
    assert.deepEqual(dueTitles(), ["Two pointers"], "Undo opens the finding again");
    // Practising it answers the finding too.
    recordResult(deps(r), { itemId: waitingItem(db(r), entry(r, "two-pointers").id)!.id, outcome: "pass" });
    assert.deepEqual(dueTitles(), []);
  } finally {
    r.dispose();
  }
});

test("a weak finding counts in Recent trouble, so the skill rises under that sort and in Best order", async () => {
  const m = await capstoneRig({ judge: () => verdict6(6, { weak: [NAMED[1]!] }) });
  const { r } = m;
  try {
    // Both skills are long overdue for upkeep, in the same state: Binary search comes first by teaching order.
    for (const key of ["binary-search", "two-pointers"]) db(r).prepare("UPDATE practice_entries SET fsrs = ? WHERE id = ?").run(JSON.stringify({ ...entry(r, key).memory!, moved: dayNumber(today(r)) - 400 }), entry(r, key).id);
    const sorted = (sort: "best" | "trouble"): string[] => practicePage(deps(r), { sort, subjects: null }).due.tier2.map((x) => x.title);
    assert.deepEqual(sorted("best"), ["Binary search", "Two pointers"]);
    await submitCapstone(m);
    assert.equal(sorted("trouble")[0], "Two pointers", "the finding is trouble: the skill comes first under Recent trouble");
    assert.equal(sorted("best")[0], "Two pointers", "and a quarter of Best order is recent trouble");
  } finally {
    r.dispose();
  }
});

test("a named skill that is not started is named on the result screen only: no finding, nothing brought forward", async () => {
  const m = await capstoneRig({ needs: ["binary-search"], start: ["cd-02"], master: ["binary-search"], judge: () => verdict6(6, { weak: [NAMED[1]!] }) });
  const { r } = m;
  try {
    const tp = entry(r, "two-pointers");
    assert.equal(tp.joinedNewDay, null, "Two pointers is not on a list");
    const attemptId = await submitCapstone(m);
    const view = resultOf(m, attemptId);
    assert.deepEqual(view.weak.map((w) => [w.title, w.listed, w.phase, w.canGoBack, w.findingId]), [["Two pointers", false, null, false, null]]);
    assert.equal((db(r).prepare("SELECT COUNT(*) AS n FROM practice_weak").get() as { n: number }).n, 0);
    assert.equal(waitingItem(db(r), tp.id), null);
  } finally {
    r.dispose();
  }
});

test("Back to rung N is the user's choice: the mastered skill returns to In progress on that rung with its FSRS state kept, two clean passes a rung bring it back, and the item is written for the new rung", async () => {
  const m = await capstoneRig({ judge: () => verdict6(6, { weak: [NAMED[0]!] }) });
  const { r, d } = m;
  try {
    const attemptId = await submitCapstone(m);
    await r.writer.idle();
    dayLater(r, 20);
    const bs = entry(r, "binary-search");
    const kept = JSON.stringify(bs.memory);
    const view = resultOf(m, attemptId);
    const finding = view.weak[0]!;
    assert.deepEqual([finding.canGoBack, finding.rung], [true, 2]);

    assert.deepEqual(d.backToRung(finding.findingId!), { ok: true });
    await r.writer.idle();
    // The passes that follow are later than the choice, as they would be in use.
    r.f.now.value = new Date(r.f.now.value.getTime() + 60_000);
    const back = entry(r, "binary-search");
    assert.deepEqual([back.phase, back.rung, back.backToRung, JSON.stringify(back.memory), back.twoPass], ["climbing", 2, 2, kept, { upTo: 2, passes: {} }]);
    assert.deepEqual(wordsOf(db(r), bs.id).map((w) => [w.kind, w.rung]), [["too_easy", 1], ["too_easy", 2], ["back_to_rung", 2]]);
    assert.equal(waitingItem(db(r), bs.id)?.rung, 2, "its item is written for the rung it went back to");
    assert.equal(weakById(db(r), finding.findingId!)?.settledHow, "back_to_rung");
    // It is In progress now, so it is no longer due; asking again is refused.
    assert.equal(practicePage(deps(r), { sort: "best", subjects: null }).due.tier2.some((x) => x.title === "Binary search"), false);
    assert.equal(practicePage(deps(r), { sort: "best", subjects: null }).inProgress.tier2.some((x) => x.title === "Binary search"), true);
    assert.equal(d.backToRung(finding.findingId!).ok, false);
    const after = resultOf(m, attemptId).weak[0]!;
    assert.deepEqual([after.wentBack, after.canGoBack], [true, false]);

    // Two clean passes on rung 2: the first keeps it there, the second masters it, going on from the state it kept.
    const pass = async (): Promise<void> => {
      recordResult(deps(r), { itemId: waitingItem(db(r), bs.id)!.id, outcome: "pass" });
      r.writer.afterResult(bs.id);
      await r.writer.idle();
    };
    await pass();
    assert.deepEqual([entry(r, "binary-search").phase, entry(r, "binary-search").rung, entry(r, "binary-search").twoPass], ["climbing", 2, { upTo: 2, passes: { "2": 1 } }]);
    await pass();
    const again = entry(r, "binary-search");
    assert.deepEqual([again.phase, again.twoPass, again.masteredDay], ["mastered", null, today(r)]);
    assert.equal(JSON.stringify(again.memory), JSON.stringify(afterRating(JSON.parse(kept), dayNumber(today(r)), "good")), "one Good review on the day it was mastered again");
  } finally {
    r.dispose();
  }
});

test("Back to rung N is only for a mastered skill, and Too easy still passes a rung that needs two clean passes", async () => {
  const m = await capstoneRig({ judge: () => verdict6(6, { weak: [NAMED[0]!] }) });
  const { r } = m;
  try {
    await submitCapstone(m);
    const finding = db(r).prepare("SELECT id FROM practice_weak").get() as { id: number };
    db(r).prepare("UPDATE practice_entries SET phase = 'climbing' WHERE id = ?").run(entry(r, "binary-search").id);
    assert.throws(() => backToRung(deps(r), finding.id), /Only a mastered skill/);
    db(r).prepare("UPDATE practice_entries SET phase = 'mastered' WHERE id = ?").run(entry(r, "binary-search").id);
    backToRung(deps(r), finding.id);
    assert.equal(entry(r, "binary-search").rung, 2);
    // Rung 2 is the top rung here: Too easy on it masters the skill on the user's word, and clears the two-pass rule.
    tooEasy(deps(r), entry(r, "binary-search").id);
    assert.deepEqual([entry(r, "binary-search").phase, entry(r, "binary-search").twoPass], ["mastered", null]);
  } finally {
    r.dispose();
  }
});

test("the judge's weak list is checked by code: a name from the list, once, on a rung its ladder has, and only for a capstone", async () => {
  const m = await capstoneRig();
  const { r } = m;
  try {
    const skills = weakCandidates(db(r), "cd");
    assert.deepEqual(skills.map((s) => [s.key, s.rungs]), [["binary-search", ["plain", "varied"]], ["two-pointers", ["plain", "varied"]]]);
    const out = (weak: JudgeOutput["weak"], over: Partial<JudgeOutput> = {}): JudgeOutput => judgeSchema.parse({ ...(verdict6(6) as object), weak, ...over });
    const check = (o: JudgeOutput, withList = true) => checkJudgeOutput(o, { existing: SIX, mode: "judge", referenceCosts: true, ...(withList ? { skills } : {}) });
    assert.deepEqual(check(out([{ skill: "two-pointers", rung: 2, why: "Lost the pointers." }])), []);
    assert.match(check(out([{ skill: "hash-map", rung: 1, why: "x" }]))[0] ?? "", /"hash-map" is not on the list of skills/);
    assert.match(check(out([{ skill: "two-pointers", rung: 3, why: "x" }]))[0] ?? "", /has 2 rungs, so rung 3 does not exist/);
    assert.match(check(out([{ skill: "two-pointers", rung: 1, why: "x" }, { skill: "two-pointers", rung: 2, why: "y" }]))[0] ?? "", /named twice/);
    assert.match(check(out([{ skill: "two-pointers", rung: 1, why: "x" }]), false)[0] ?? "", /not a capstone's/);
    // Without work to read there is nothing to name.
    assert.match(checkJudgeOutput(judgeSchema.parse({ ...(verdict6(0) as object), verdicts: [], reasons: "", reference: null, weak: [{ skill: "two-pointers", rung: 1, why: "x" }] }), { existing: SIX, mode: "reference_only", referenceCosts: true, skills })[0] ?? "", /weak: there is no work to read/);
    // A judge answer that leaves weak out is read as none.
    assert.deepEqual(judgeSchema.parse({ ...(verdict6(6) as object) }).weak, []);
  } finally {
    r.dispose();
  }
});

// ---- The screens ----------------------------------------------------------------------------------------------------------------------

test("the written box says what to do for a design on paper: the one line, photos, and one button that reads Finish while nothing is added; a text-box item has the same three tabs, a tall box and Submit", async () => {
  const m = await capstoneRig();
  const { r } = m;
  try {
    const { WrittenBox, SKETCH_LINE } = await rendering.load<{ WrittenBox: ComponentType<{ item: unknown; onFinished: () => void; onRevealed: () => void }>; SKETCH_LINE: string }>("src/renderer/practice/WrittenBox.tsx");
    assert.equal(SKETCH_LINE, "With nothing added, Finish shows the reference so you can check your work yourself.");
    const cap = entry(r, "whole-searches");
    const paper = rendering.html(createElement(WrittenBox, { item: itemScreen(db(r), cap, waitingItem(db(r), cap.id)!), onFinished: () => undefined, onRevealed: () => undefined }));
    assert.ok(paper.includes(SKETCH_LINE));
    assert.match(paper, /type="file"[^>]*multiple|multiple=""[^>]*type="file"/);
    // Nothing is added yet, so the one button finishes instead of submitting.
    assert.match(paper, />Finish</);
    assert.doesNotMatch(paper, />Submit</);
    const tp = entry(r, "two-pointers");
    const text = rendering.html(createElement(WrittenBox, { item: itemScreen(db(r), tp, waitingItem(db(r), tp.id)!), onFinished: () => undefined, onRevealed: () => undefined }));
    // Text box, Handwrite and Upload are on every written item (the user, 2026-12-06), so work done in another app can be handed in.
    for (const html of [paper, text]) assert.deepEqual([...html.matchAll(/role="tab"[^>]*><span class="item-work-name">([A-Za-z ]+?)<\/span>/g)].map((t) => t[1]), ["Text box", "Handwrite", "Upload"]);
    assert.match(text, /type="file"[^>]*multiple|multiple=""[^>]*type="file"/);
    assert.doesNotMatch(text, />Finish</);
    assert.match(text, />Submit</);
    assert.match(text, /<textarea[^>]*rows="16"/);
  } finally {
    r.dispose();
  }
});

test("the plain final answer box shows a multiline example only as a placeholder, and an older item keeps its empty box", async () => {
  const { r } = await capstoneRig();
  try {
    const { WrittenBox } = await rendering.load<{ WrittenBox: ComponentType<{ item: ItemScreen; onFinished: () => void; onRevealed: () => void }> }>("src/renderer/practice/WrittenBox.tsx");
    const html = (item: ItemScreen) => rendering.html(createElement(WrittenBox, { item, onFinished: () => undefined, onRevealed: () => undefined }));
    const skill = entry(r, "two-pointers");
    const item = waitingItem(db(r), skill.id)!;
    const content = { ...item.content, checks: ["answer_key" as const], answerKey: ["x = 6\ny = 8"] };
    const old = itemScreen(db(r), skill, { ...item, content });
    assert.equal(old.answerExample, null);
    assert.doesNotMatch(html(old), /id="item-final"[^>]*placeholder/);
    const answerExample = "x = 3\ny = -2";
    const screen = itemScreen(db(r), skill, { ...item, content: { ...content, answerExample } });
    const empty = html(screen);
    assert.match(empty, /id="item-final"[^>]*placeholder="x = 3\ny = -2"[^>]*><\/textarea>/);
    assert.match(empty, /id="item-tab-final"[^>]*aria-selected="true"[^>]*tabindex="0"/i);
    assert.match(empty, /data-tone="wait"[^>]*>Empty</);
    assert.equal((empty.match(/role="tab"[^>]*tabindex="-1"/gi) ?? []).length, 3);
    assert.equal(empty.split(answerExample).length, 2, "shown only once");
    assert.doesNotMatch(empty, /item-hand-in|x = 6/);
    const filled = html({ ...screen, work: { ...screen.work, finalAnswer: "x = 9" } });
    assert.match(filled, /id="item-final"[^>]*>x = 9<\/textarea>/);
    assert.doesNotMatch(filled, />Empty</);
    const marked = html({ ...screen, marksWork: true });
    assert.match(marked, /id="item-tab-text"[^>]*aria-selected="true"[^>]*tabindex="0"/i);
    assert.match(marked, />Empty</);
    assert.equal(itemScreen(db(r), skill, { ...item, content: { ...item.content, answerExample } }).answerExample, null, "no final answer tab");
  } finally {
    r.dispose();
  }
});

test("the pad reopens on this problem’s sheet and stays within the remaining pages", async () => {
  const { InkPad } = await rendering.load<typeof import("../src/renderer/practice/InkPad.tsx")>("src/renderer/practice/InkPad.tsx");
  const store = await rendering.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const draw = (pageKey: string, count: number) => rendering.html(createElement(InkPad, {
    initial: { version: 2, pages: Array.from({ length: count }, () => []) },
    pageKey, onChange: () => undefined, disabled: false,
  }));
  store.setLasting("first-pad", 1, 0);
  try {
    assert.match(draw("first-pad", 2), /Page 2 of 2/);
    assert.match(draw("second-pad", 2), /Page 1 of 2/);
    assert.match(draw("first-pad", 1), /Page 1 of 1/);
  } finally {
    store.forgetLasting("first-pad");
  }
});

test("a failed notation drawing can be retried without changing the text", async () => {
  const { pictureAction } = await rendering.load<typeof import("../src/renderer/practice/TypedDrawing.tsx")>("src/renderer/practice/TypedDrawing.tsx");
  const failed = { text: "graph {}", reason: "Unavailable" };
  assert.deepEqual(pictureAction(failed, false), { label: "Try again", disabled: false });
  assert.ok(pictureAction(failed, true).disabled);
  assert.ok(pictureAction({ text: failed.text, picture: "drawn" }, false).disabled);
  assert.equal(pictureAction(null, false).disabled, false);
});

test("a failed check stays with Submit, and clearing the work leaves Finish without offering a second check", async () => {
  const { r } = await capstoneRig();
  try {
    const { WrittenBox, SKETCH_LINE } = await rendering.load<typeof import("../src/renderer/practice/WrittenBox.tsx")>("src/renderer/practice/WrittenBox.tsx");
    const entryRow = entry(r, "whole-searches");
    const screen = itemScreen(db(r), entryRow, waitingItem(db(r), entryRow.id)!);
    const draw = (code: string) => rendering.html(createElement(WrittenBox, {
      item: { ...screen, work: { ...screen.work, code, judgeFailure: "Check stopped" } },
      onFinished: () => undefined,
      onRevealed: () => undefined,
    }));
    const saved = draw("First step");
    assert.ok(!saved.includes(SKETCH_LINE));
    assert.match(saved, /bottom-bar action-row[\s\S]*>Submit<[\s\S]*role="alert"[\s\S]*Check stopped/);
    assert.match(saved, />Try again</);
    const cleared = draw("");
    assert.ok(cleared.includes(SKETCH_LINE));
    assert.match(cleared, />Finish</);
    assert.match(cleared, /<button[^>]*disabled=""[^>]*>Try again</);
    assert.match(cleared, />Count nothing and move on</);
  } finally {
    r.dispose();
  }
});

test("the result screen shows the ticks as the user's own, and the skills a capstone found weak with Back to rung N for a mastered one", async () => {
  const m = await capstoneRig({ judge: () => verdict6(5, { weak: NAMED }) });
  const { r } = m;
  try {
    const { ResultScreen } = await rendering.load<{ ResultScreen: ComponentType<{ result: ResultView; onNext: () => void; onBack: () => void; onChange: () => void }> }>("src/renderer/practice/ResultScreen.tsx");
    const draw = (v: ResultView): string => rendering.html(createElement(ResultScreen, { result: v, onNext: () => undefined, onBack: () => undefined, onChange: () => undefined }));
    const attemptId = await submitCapstone(m);
    const page = draw(resultOf(m, attemptId));
    assert.match(page, /Skills to revisit/);
    assert.match(page, /bottom-bar action-row[\s\S]*>Done<[\s\S]*>Next problem</);
    assert.match(page, /Binary search/);
    assert.match(page, /Searched the whole list instead of halving it\./);
    assert.match(page, />Back to rung 2</);
    assert.match(page, />Back to rung 1</);
    assert.match(page, /due for upkeep on the next study day/);
    // A skill's buttons stand in one row, under the line that says what happens to it.
    assert.match(page, /due for upkeep on the next study day\.<\/p><div class="button-row"><button[^>]*>(<span class="work-face">)?Find what went wrong(<\/span>)?<\/button><button[^>]*>(<span class="work-face">)?Back to rung /);
    assert.match(page, /5 of 6 key points/);
    // On an upkeep result Done stands at the left end beside the conversation's filled button, and is the filled button when it is alone.
    const upkeep: ResultView = { ...resultOf(m, attemptId), phase: "mastered", mastered: false, weak: [] };
    const asked = draw({ ...upkeep, conversation: { label: "Find what went wrong", first: true, started: "none" } });
    assert.match(asked, /class="quiet row-start">Done<[\s\S]*class="work-button primary"[\s\S]*Find what went wrong/);
    assert.doesNotMatch(asked, />Next problem</);
    assert.match(draw({ ...upkeep, conversation: { label: null, first: false, started: "none" } }), /class="primary">Done</);
    // A key of several lines stands under its name, so its lines start in one place.
    const keyed = draw({ ...upkeep, answerKey: ["A = 0.999\nB = 0.996"], finalAnswer: null, keyMatched: null });
    assert.match(keyed, /The answer key: <div class="item-final-text lesson-prose">/);
    // A design the user ticked themselves.
    await leave(m, "whole-searches");
    const item = waitingItem(db(r), entry(r, "whole-searches").id)!;
    m.d.reveal(item.id);
    m.d.saveTicks(item.id, [0, 1]);
    const done = m.d.finishTicks(item.id);
    const ticked = draw(resultOf(m, (done as { attemptId: number }).attemptId));
    assert.match(ticked, /Checked by your own ticks/);
    assert.match(ticked, /2 of 6 key points ticked/);
    assert.match(ticked, /they choose your next problem, and do not count as a pass or a miss/);
    assert.doesNotMatch(ticked, /Its key points/);
    assert.doesNotMatch(ticked, /80% passes/);
  } finally {
    r.dispose();
  }
});

test("migration 26 adds the reveal's columns to the work and the weak findings table", async () => {
  const m = await capstoneRig();
  try {
    const cols = (table: string): string[] => (db(m.r).prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    assert.deepEqual(["revealed_at", "ticks"].filter((c) => !cols("practice_work").includes(c)), []);
    assert.deepEqual(["entry_id", "attempt_id", "rung", "why", "answered_by", "settled_at", "settled_how"].filter((c) => !cols("practice_weak").includes(c)), []);
  } finally {
    m.r.dispose();
  }
});
