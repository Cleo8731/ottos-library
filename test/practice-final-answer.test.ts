// Practice, the final answer box (PD-5, PD-24, PD-27): an item answered in the app whose checks include an answer key asks for a one-line
// final answer. Code settles it alone only when it is sure (fair judging); otherwise the judge decides it by meaning. The work beside it
// (typed text, handwritten pages, photos) is the work shown: when the judge finds the final answer wrong, it says where the work first went
// wrong. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { asksFinalAnswer, compareFinal, type FinalAnswerItem } from "../src/core/practice/answer-key.ts";
import { itemSections } from "../src/core/practice/conversation.ts";
import type { ConversationRow } from "../src/core/practice/conversation-records.ts";
import { checkContest, contestPrompt, CONTEST_BRIEF, type ContestOutput } from "../src/core/practice/contest.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { itemScreen, resultView } from "../src/core/practice/item-screen.ts";
import { attemptsOf, itemById, waitingItem } from "../src/core/practice/items.ts";
import { PRACTICE_WRITER_BRIEF } from "../src/core/practice/item-writer.ts";
import { checkJudgeOutput, judgePrompt, judgeSchema, JUDGE_BRIEF, type JudgeOutput } from "../src/core/practice/judge.ts";
import { itemContext } from "../src/core/practice/item-context.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { patchWork, workOf } from "../src/core/practice/work.ts";
import { goodVerdict, writtenRig, type Answer, type Behaviour, type PracticeRig } from "./helpers/practice-fixture.ts";

const db = (r: PracticeRig) => r.f.study.db;
const judgeCalls = (r: PracticeRig): number => r.calls.filter((c) => c === "judge").length;
const png = (): Uint8Array => new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==", "base64"));

const WENT_WRONG = "In step 2 you added 5% to 1,000 once and not three times over.";
const WHY_WRONG = "1150 is not the key's 1157.63.";
/** The judge's answer for a final answer it decided: wrong, with where the work went wrong. */
const wrongVerdict = (over: Answer = {}): Answer => goodVerdict({ finalAnswer: { readAs: "1150", verdict: "wrong", why: WHY_WRONG }, wentWrong: WENT_WRONG, ...over });
/** The judge's wrong verdict on work the item does not mark: it ticks nothing and gives no reasons. */
const unmarkedWrong = (over: Answer = {}): Answer => wrongVerdict({ verdicts: [], reasons: "", ...over });

interface Made {
  r: PracticeRig;
  d: PracticeDoing;
  itemId: number;
}

/** The Two pointers text-box item, made a keyed item: its key is 1157.63, and `checks` are the given ones. */
async function keyedItem(checks: string[], behaviour: Behaviour = {}, workspace: "text_box" | "paper" = "text_box"): Promise<Made> {
  const r = await writtenRig(behaviour);
  const entry = entryByKey(db(r), "cd", "two-pointers")!;
  const item = waitingItem(db(r), entry.id)!;
  db(r).prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, workspace, checks, answerKey: ["1157.63"], answerKind: { kind: "number", several: false, form: null } }), item.id);
  const d = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
  return { r, d, itemId: item.id };
}

const lastAttempt = (m: Made) => attemptsOf(db(m.r), entryByKey(db(m.r), "cd", "two-pointers")!.id).at(-1)!;

// ---- What asks for a final answer --------------------------------------------------------------------------------------

test("an item asks for a final answer when it is answered in the app, its checks include the key, and it has one", () => {
  const base = { workspace: "text_box", checks: ["answer_key", "judge"], answerKey: ["4"] } as const;
  assert.equal(asksFinalAnswer(base), true);
  assert.equal(asksFinalAnswer({ ...base, workspace: "paper" }), true);
  assert.equal(asksFinalAnswer({ ...base, workspace: "code_box" }), false);
  assert.equal(asksFinalAnswer({ ...base, workspace: "outside_site" }), false);
  assert.equal(asksFinalAnswer({ ...base, checks: ["judge"] }), false);
  assert.equal(asksFinalAnswer({ ...base, answerKey: null }), false);
  assert.equal(asksFinalAnswer({ ...base, answerKey: [] }), false);
});

// ---- What code settles alone (fair judging) -----------------------------------------------------------------------------

/** An item asking for a final answer with the given key and kind (a number with one right answer and no form, unless given). */
const keyed = (answerKey: string[], kind: FinalAnswerItem["answerKind"] = { kind: "number", several: false, form: null }): FinalAnswerItem => ({ workspace: "text_box", checks: ["answer_key"], answerKey, answerKind: kind });

test("code calls a final answer right only when it is the key as written, or the same plain number to the same decimal places", () => {
  const right = (item: FinalAnswerItem, answer: string): void => assert.equal(compareFinal(item, answer, false), "right", answer);
  const judge = (item: FinalAnswerItem, answer: string, why: string): void => assert.equal(compareFinal(item, answer, false), "judge", `${answer}: ${why}`);
  right(keyed(["1157.63"]), "1157.63");
  right(keyed(["1157.63"]), " 1,157.63 ");
  right(keyed(["0.999"]), ".999");
  right(keyed(["-0.50"]), "-0.50");
  right(keyed(["Co"], { kind: "text", several: false, form: null }), "Co");
  // The whole box is compared: nothing after an "=" or ":" is taken out of it.
  judge(keyed(["2"]), "x = 3 or x = 2", "two answers");
  judge(keyed(["2"]), "1:2", "a ratio");
  judge(keyed(["2"]), "2x = 2", "an equation");
  judge(keyed(["2"]), "My guess: 2", "a hedge");
  judge(keyed(["2"]), "x = 2", "an equation the judge reads");
  // Capitals and marks count.
  judge(keyed(["Co"], { kind: "text", several: false, form: null }), "CO", "carbon monoxide");
  judge(keyed(["5 ms"], { kind: "quantity", several: false, form: null }), "5 Ms", "a billion times more");
  judge(keyed(["x"], { kind: "expression", several: false, form: null }), "x'", "a derivative");
  judge(keyed(["7.50"]), "$7.50", "a dollar sign the problem may not ask for");
  // Other decimal places, other notations: a form the problem may forbid.
  judge(keyed(["0.500"]), "0.5", "fewer places");
  judge(keyed(["0.5"]), "0.5000", "more places");
  judge(keyed(["0.00001"]), "1e-5", "scientific notation");
  judge(keyed(["0.5"]), "1/2", "a fraction");
  // Long numbers are compared digit by digit, never as the computer's rounded numbers.
  assert.equal(compareFinal(keyed(["9007199254740992"]), "9007199254740993", false), "wrong", "a different whole number");
  right(keyed(["9007199254740993"]), "9007199254740993");
  assert.equal(compareFinal(keyed(["0.30000000000000001"]), "0.30000000000000002", false), "wrong", "same places, different digits");
});

test("code compares several values entry by entry, in the key's order, or in any order when they may come in any order", () => {
  const anyOrder = { kind: "values_any_order", several: false, form: null } as const;
  const inOrder = { kind: "values_in_order", several: false, form: null } as const;
  assert.equal(compareFinal(keyed(["-2", "2"], anyOrder), "2, -2", false), "right");
  assert.equal(compareFinal(keyed(["-2", "2"], anyOrder), "-2 and 2", false), "right");
  assert.equal(compareFinal(keyed(["2", "3"], inOrder), "3, 2", false), "judge", "the order matters");
  assert.equal(compareFinal(keyed(["2", "3"], anyOrder), "2,,3", false), "judge", "an empty entry");
  assert.equal(compareFinal(keyed(["2", "3"], anyOrder), "2", false), "judge", "a value missing");
  assert.equal(compareFinal(keyed(["1.0", "1.04"], anyOrder), "1.04, 1.0", false), "right");
  assert.equal(compareFinal(keyed(["1", "2"], null), "2, 1", false), "right", "an item from before the kinds was told any order");
  // A number with its thousands marked is one value, never the values its commas part.
  assert.equal(compareFinal(keyed(["1", "0"], anyOrder), "1,000", false), "judge", "1,000 is not the values 1 and 0");
  assert.equal(compareFinal(keyed(["1000", "5"], anyOrder), "1000, 5", false), "right");
});

test("line breaks in a final answer count: an answer on lines matches a key on lines, and never a key on one line for sure", () => {
  const text = { kind: "text", several: false, form: null } as const;
  assert.equal(compareFinal(keyed(["1 2\n3 4"], text), "1 2\n3 4", false), "right");
  assert.equal(compareFinal(keyed(["1 2\n3 4"], text), "  1  2 \n\n 3 4\n", false), "right", "spaces at the ends and empty lines do not count");
  assert.equal(compareFinal(keyed(["1 2 3 4"], text), "1 2\n3 4", false), "judge", "the judge reads an answer set out on lines");
});

test("the item screen hides the skill's name on a disguised or mixed rung, and gives the line on entering the answer and the work to show", async () => {
  const m = await keyedItem(["answer_key", "judge"]);
  try {
    const entry = entryByKey(db(m.r), "cd", "two-pointers")!;
    const item = itemById(db(m.r), m.itemId)!;
    db(m.r).prepare("UPDATE practice_items SET content = json_set(content, '$.handIn', 'Enter a matrix with Formula or Table.', '$.showWork', 'how the pointers meet') WHERE id = ?").run(m.itemId);
    let screen = itemScreen(db(m.r), entry, itemById(db(m.r), m.itemId)!);
    assert.deepEqual([screen.title, screen.handIn, screen.showWork], [entry.title, "Enter a matrix with Formula or Table.", "how the pointers meet"]);
    db(m.r).prepare("UPDATE practice_rungs SET kind = 'disguised' WHERE entry_id = ? AND number = ?").run(entry.id, item.rung);
    screen = itemScreen(db(m.r), entry, itemById(db(m.r), m.itemId)!);
    assert.equal(screen.title, "Practice problem");
    // An item that does not mark the method shows no work to show, whatever its content holds.
    db(m.r).prepare("UPDATE practice_items SET content = json_set(content, '$.checks', json('[\"answer_key\"]')) WHERE id = ?").run(m.itemId);
    screen = itemScreen(db(m.r), entry, itemById(db(m.r), m.itemId)!);
    assert.deepEqual([screen.handIn, screen.showWork], ["Enter a matrix with Formula or Table.", null]);
  } finally {
    m.r.dispose();
  }
});

test("code calls a final answer wrong only for two plain numbers to the same places on a problem with one right number answer and no work", () => {
  assert.equal(compareFinal(keyed(["0.999"]), "0.998", false), "wrong");
  assert.equal(compareFinal(keyed(["0.999"]), "0.998", true), "judge", "work shown: the judge says where it went wrong");
  assert.equal(compareFinal(keyed(["11"], { kind: "number", several: true, form: null }), "13", false), "judge", "another right answer may be");
  assert.equal(compareFinal(keyed(["11"], null), "13", false), "judge", "an item from before the kinds may have several");
  assert.equal(compareFinal(keyed(["0.999"]), "0.99", false), "judge", "other places");
  assert.equal(compareFinal(keyed(["4"]), "", false), "judge", "nothing typed");
});

test("migration 32 adds the final answer column to the work, empty for work saved before it", async () => {
  assert.ok(MIGRATIONS.some((m) => m.version === 32));
  const r = await writtenRig();
  try {
    const cols = db(r).prepare("PRAGMA table_info(practice_work)").all() as { name: string; notnull: number; dflt_value: string | null }[];
    const col = cols.find((c) => c.name === "final_answer");
    assert.deepEqual([col?.notnull, col?.dflt_value], [1, "''"]);
  } finally {
    r.dispose();
  }
});

test("the item screen says whether a final answer is asked for and whether the method is marked too, and keeps what was typed", async () => {
  const m = await keyedItem(["answer_key", "judge"]);
  try {
    const entry = entryByKey(db(m.r), "cd", "two-pointers")!;
    let screen = itemScreen(db(m.r), entry, itemById(db(m.r), m.itemId)!);
    assert.deepEqual([screen.asksFinalAnswer, screen.marksWork, screen.work.finalAnswer], [true, true, ""]);
    assert.deepEqual(m.d.saveWork(m.itemId, { finalAnswer: "1157.63" }), { ok: true });
    screen = itemScreen(db(m.r), entry, itemById(db(m.r), m.itemId)!);
    assert.equal(screen.work.finalAnswer, "1157.63");
    db(m.r).prepare("UPDATE practice_items SET content = json_set(content, '$.checks', json('[\"answer_key\"]')) WHERE id = ?").run(m.itemId);
    screen = itemScreen(db(m.r), entry, itemById(db(m.r), m.itemId)!);
    assert.deepEqual([screen.asksFinalAnswer, screen.marksWork], [true, false]);
  } finally {
    m.r.dispose();
  }
});

// ---- Submit's refusals ---------------------------------------------------------------------------------------------------

test("Submit refuses an empty final answer, and refuses no shown work when the method is marked too", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: () => goodVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "Some working." });
    const noAnswer = await m.d.submit(m.itemId);
    assert.deepEqual(noAnswer, { ok: false, reason: "Give your final answer first, on the Final answer tab.", saved: false });
    m.d.saveWork(m.itemId, { code: "", finalAnswer: "   " });
    assert.equal((await m.d.submit(m.itemId)).ok, false, "spaces are no answer");
    m.d.saveWork(m.itemId, { finalAnswer: "1157.63" });
    const noWork = await m.d.submit(m.itemId);
    assert.deepEqual(noWork, { ok: false, reason: "Show your work too: this problem is marked on how you got the answer as well as the answer.", saved: false });
    db(m.r).prepare("UPDATE practice_items SET content = json_set(content, '$.showWork', 'how the yearly interest builds up.') WHERE id = ?").run(m.itemId);
    assert.deepEqual(await m.d.submit(m.itemId), { ok: false, reason: "Show your work too: this problem marks how the yearly interest builds up.", saved: false });
    assert.equal(judgeCalls(m.r), 0);
    assert.equal(attemptsOf(db(m.r), entryByKey(db(m.r), "cd", "two-pointers")!.id).length, 0);
  } finally {
    m.r.dispose();
  }
});

test("a problem marked on its answer alone may be submitted with a final answer and no work", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => goodVerdict() });
  try {
    m.d.saveWork(m.itemId, { finalAnswer: "1157.63" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 0);
  } finally {
    m.r.dispose();
  }
});

test("an item that asks for no final answer still needs its work (the old refusals)", async () => {
  const m = await keyedItem(["judge"], { judge: () => goodVerdict() });
  try {
    assert.deepEqual(await m.d.submit(m.itemId), { ok: false, reason: "Type your answer, write it on the pad or upload a photo or file of it first.", saved: false });
    m.d.saveWork(m.itemId, { finalAnswer: "7" });
    assert.equal((await m.d.submit(m.itemId)).ok, false, "a final answer alone is not work for an item that does not ask for one");
  } finally {
    m.r.dispose();
  }
  const p = await keyedItem(["judge"], { judge: () => goodVerdict() }, "paper");
  try {
    assert.deepEqual(await p.d.submit(p.itemId), { ok: false, reason: "Write your work on the pad, type it or upload a photo or file of it first.", saved: false });
  } finally {
    p.r.dispose();
  }
});

// ---- Settling ---------------------------------------------------------------------------------------------------------------

test("a final answer that is plainly another number, with no work, is a miss at once, with no call", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => wrongVerdict() });
  try {
    m.d.saveWork(m.itemId, { finalAnswer: "1157.60" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 0);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["miss", "Not yet: the answer does not match the key"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.finalAnswer, view.finalWhy, view.wentWrong, view.canContest], [false, "1157.60", null, null, true]);
    assert.match(view.detail ?? "", /does not match the answer key/);
  } finally {
    m.r.dispose();
  }
});

test("a final answer code cannot settle, with no work, is decided by the judge: no key points, its reason beside the answer", async () => {
  const bare = (verdict: "right" | "wrong"): Answer => goodVerdict({ verdicts: [], reasons: "", finalAnswer: { readAs: "1150", verdict, why: verdict === "right" ? "It is the key's amount." : WHY_WRONG }, wentWrong: verdict === "right" ? "" : "Its value is not the key's." });
  const m = await keyedItem(["answer_key"], { judge: () => bare("wrong") });
  try {
    m.d.saveWork(m.itemId, { finalAnswer: "1150" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 1);
    const prompt = m.r.model.seen.at(-1)!.prompt;
    assert.match(prompt, /Code could not settle whether the final answer is right \(as plain numbers, it and the key differ\)\. Decide it in finalAnswer/);
    assert.match(prompt, /No work was shown beside it: leave verdicts, reasons and wentWrong empty\./);
    assert.match(prompt, /THE KEY POINTS \(for reference only: tick none\)/);
    assert.match(prompt, /Decide the learner's final answer\. Tick no key points\.$/);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["miss", "Not yet: the answer is wrong"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.finalWhy, view.wentWrong, view.points, view.reasons, view.detail, view.canContest], [false, WHY_WRONG, null, [], null, null, true]);
  } finally {
    m.r.dispose();
  }
  const k = await keyedItem(["answer_key"], { judge: () => bare("right") });
  try {
    k.d.saveWork(k.itemId, { finalAnswer: "$1,157.63 in all" });
    assert.equal((await k.d.submit(k.itemId)).ok, true);
    const attempt = lastAttempt(k);
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["pass", "Passed: the answer is right"]);
    assert.deepEqual([resultView(db(k.r), attempt.id)!.keyMatched, resultView(db(k.r), attempt.id)!.finalWhy], [true, "It is the key's amount."]);
  } finally {
    k.r.dispose();
  }
});

test("a final answer the judge finds right passes whatever unmarked work scored; marked work needs its key points too", async () => {
  const right = (covered: number | null): Answer => goodVerdict({ verdicts: covered === null ? [] : [1, 2, 3].map((point) => ({ point, covered: point <= covered, why: "x" })), ...(covered === null ? { reasons: "" } : {}), finalAnswer: { readAs: "1157.63 dollars", verdict: "right", why: "The same amount." } });
  for (const [checks, covered, counted] of [[["answer_key"], null, "pass"], [["answer_key", "judge"], 1, "miss"], [["answer_key", "judge"], 3, "pass"]] as const) {
    const m = await keyedItem([...checks], { judge: () => right(covered) });
    try {
      m.d.saveWork(m.itemId, { code: "Some working.", finalAnswer: "1157.63 dollars" });
      assert.equal((await m.d.submit(m.itemId)).ok, true);
      assert.equal(lastAttempt(m).countedAs, counted, `${checks.join(" and ")}, ${covered} of 3 points`);
    } finally {
      m.r.dispose();
    }
  }
});

test("a wrong final answer with work runs the judge, keeps where it went wrong, and is a miss even with every key point covered", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: () => wrongVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "1000 * 1.05 = 1050, then 1050 + 50 + 50 = 1150.", finalAnswer: "1150" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 1);
    const prompt = m.r.model.seen.at(-1)!.prompt;
    assert.match(prompt, /THE LEARNER'S FINAL ANSWER\n1150\n\nTHE ANSWER KEY\n1157\.63\nThe answer is a number\.\nThe problem asks for no particular form: any correct form is right\.\n\nCode could not settle/);
    assert.match(prompt, /The work shown is marked too: tick each key point by it\. When the final answer is wrong, say in wentWrong where it went wrong\./);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.score, attempt.verdict], ["miss", 1, "Not yet: the answer is wrong"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.finalAnswer, view.finalWhy, view.wentWrong, view.points.length, view.detail], [false, "1150", WHY_WRONG, WENT_WRONG, 3, null]);
  } finally {
    m.r.dispose();
  }
});

test("a final answer code cannot settle runs the judge even when the checks do not list it, and a handwritten page counts as work", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => unmarkedWrong({ read: "1000 x 1.05" }) }, "paper");
  try {
    m.d.saveWork(m.itemId, { finalAnswer: "1150" });
    assert.equal(m.d.addImage(m.itemId, "page.png", png()).ok, true);
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 1);
    assert.match(m.r.model.seen.at(-1)!.prompt, /The work shown is not marked: read it only to find where a wrong final answer went wrong, and say that in wentWrong\. Leave verdicts and reasons empty\./);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.score], ["miss", null], "unmarked work has no score");
    assert.deepEqual([resultView(db(m.r), attempt.id)!.points, resultView(db(m.r), attempt.id)!.wentWrong], [[], WENT_WRONG]);
  } finally {
    m.r.dispose();
  }
});

test("a right final answer passes at once with no call when the checks do not include the judge", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => goodVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "Some working.", finalAnswer: "1,157.63" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 0);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["pass", "Passed: the answer matches the key"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.finalAnswer, view.wentWrong], [true, "1,157.63", null]);
  } finally {
    m.r.dispose();
  }
});

test("a right final answer with the judge in the checks: the judge is told code found it right, passes by its score, and says nothing of where it went wrong", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: () => goodVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "1000 x 1.05 x 1.05 x 1.05.", finalAnswer: "1157.63" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.match(m.r.model.seen.at(-1)!.prompt, /Code found the final answer is the key's answer, so it is right/);
    const attempt = lastAttempt(m);
    assert.equal(attempt.countedAs, "pass");
    assert.equal(resultView(db(m.r), attempt.id)!.wentWrong, null);
  } finally {
    m.r.dispose();
  }
});

test("a judge that explains a right answer as wrong is asked again, and a changed final answer takes a kept judge answer away", async () => {
  let n = 0;
  const m = await keyedItem(["answer_key", "judge"], { judge: () => (++n === 1 ? wrongVerdict() : goodVerdict()) });
  try {
    m.d.saveWork(m.itemId, { code: "1000 x 1.05 x 1.05 x 1.05.", finalAnswer: "1157.63" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(n, 2, "the first answer named a wrong step in a right answer and was sent back");
    assert.equal(resultView(db(m.r), lastAttempt(m).id)!.wentWrong, null);
  } finally {
    m.r.dispose();
  }
  const k = await keyedItem(["answer_key", "judge"], { judge: () => wrongVerdict() });
  try {
    k.d.saveWork(k.itemId, { code: "Some working.", finalAnswer: "1150" });
    patchWork(db(k.r), k.itemId, { judge: { record: null, score: 1 } });
    k.d.saveWork(k.itemId, { finalAnswer: "1150" });
    assert.notEqual(workOf(db(k.r), k.itemId)!.judge, null, "the same answer again keeps it");
    k.d.saveWork(k.itemId, { finalAnswer: "1157.63" });
    assert.equal(workOf(db(k.r), k.itemId)!.judge, null, "a different final answer changes what the judge read");
  } finally {
    k.r.dispose();
  }
});

test("when the judge cannot run for a wrong final answer with work, the answer is saved: try again counts it", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: (n) => (n === 1 ? "limit" : wrongVerdict()) });
  try {
    m.d.saveWork(m.itemId, { code: "Some working.", finalAnswer: "1150" });
    const first = await m.d.submit(m.itemId);
    assert.deepEqual([first.ok, !first.ok && first.saved], [false, true]);
    assert.equal(workOf(db(m.r), m.itemId)!.finalAnswer, "1150");
    assert.equal((await m.d.retryJudge(m.itemId, "again")).ok, true);
    assert.equal(lastAttempt(m).countedAs, "miss");
  } finally {
    m.r.dispose();
  }
});

// ---- The words the core says ---------------------------------------------------------------------------------------------

test("a typed final answer counts as work for the reveal, and the refusals about ticks say Finish", async () => {
  const m = await keyedItem(["answer_key", "ticks"], {}, "paper");
  try {
    patchWork(db(m.r), m.itemId, {});
    const ticks = m.d.saveTicks(m.itemId, [0]);
    assert.deepEqual(ticks, { ok: false, reason: "Press Finish first, so the reference is shown." });
    const finish = m.d.finishTicks(m.itemId);
    assert.deepEqual(finish, { ok: false, reason: "Press Finish on your work first.", saved: false });
    m.d.saveWork(m.itemId, { finalAnswer: "1157.63" });
    const reveal = m.d.reveal(m.itemId);
    assert.equal(reveal.ok, false, "a final answer is work: Submit it");
  } finally {
    m.r.dispose();
  }
});

// ---- The judge's answer and prompts ------------------------------------------------------------------------------------

test("the judge's check: a decision on the final answer exactly when asked, and where it went wrong exactly when it is wrong", () => {
  const decision = (verdict: "right" | "wrong") => ({ readAs: "1150", verdict, why: "Because." });
  const out = (wentWrong: string, finalAnswer: ReturnType<typeof decision> | null = null): JudgeOutput => judgeSchema.parse({ ...goodVerdict(), wentWrong, finalAnswer });
  const ctx = { existing: ["a", "b", "c"], mode: "judge", referenceCosts: false } as const;
  assert.deepEqual(checkJudgeOutput(out(""), ctx), [], "an item that asks for no final answer");
  assert.match(checkJudgeOutput(out("", decision("right")), ctx)[0] ?? "", /^finalAnswer: .*asks for no final answer/);
  assert.match(checkJudgeOutput(out("A step."), ctx)[0] ?? "", /^wentWrong: /);
  // Code found the final answer right: the judge reads the work only.
  assert.deepEqual(checkJudgeOutput(out(""), { ...ctx, final: "right" }), []);
  assert.match(checkJudgeOutput(out("", decision("right")), { ...ctx, final: "right" })[0] ?? "", /^finalAnswer: code already found/);
  assert.match(checkJudgeOutput(out("A step."), { ...ctx, final: "right" })[0] ?? "", /^wentWrong: /);
  // The judge decides it.
  assert.match(checkJudgeOutput(out(""), { ...ctx, final: "decide" })[0] ?? "", /^finalAnswer: decide/);
  assert.deepEqual(checkJudgeOutput(out("", decision("right")), { ...ctx, final: "decide" }), []);
  assert.match(checkJudgeOutput(out("A step.", decision("right")), { ...ctx, final: "decide" })[0] ?? "", /^wentWrong: .*not wrong/);
  assert.match(checkJudgeOutput(out("", decision("wrong")), { ...ctx, final: "decide" })[0] ?? "", /^wentWrong: you decided/);
  assert.match(checkJudgeOutput(out("   ", decision("wrong")), { ...ctx, final: "decide" })[0] ?? "", /^wentWrong: /);
  assert.deepEqual(checkJudgeOutput(out("In step 2 the rate was added, not multiplied.", decision("wrong")), { ...ctx, final: "decide" }), []);
  // With no work shown there are no verdicts and no reasons to give.
  const bare = (verdicts: JudgeOutput["verdicts"]): JudgeOutput => judgeSchema.parse({ ...goodVerdict(), verdicts, reasons: "", finalAnswer: decision("right") });
  assert.deepEqual(checkJudgeOutput(bare([]), { ...ctx, final: "decide", noWork: true }), []);
  assert.match(checkJudgeOutput(bare(goodVerdict().verdicts as JudgeOutput["verdicts"]), { ...ctx, final: "decide", noWork: true })[0] ?? "", /^verdicts: no work/);
  const { wentWrong: _omitted, finalAnswer: _none, ...left } = goodVerdict() as JudgeOutput;
  assert.equal(judgeSchema.parse(left).wentWrong, "", "an answer that leaves it out is read as empty");
  assert.equal(judgeSchema.parse(left).finalAnswer, null, "and its decision as none");
});

test("the judge's request has a section for the final answer, and the brief says how to use it", async () => {
  const m = await keyedItem(["answer_key", "judge"]);
  try {
    m.d.saveWork(m.itemId, { code: "Working.", finalAnswer: "1150" });
    const ctx = itemContext(db(m.r), m.itemId)!;
    const wrong = judgePrompt(ctx, "judge");
    assert.match(wrong, /THE WORK THE LEARNER SHOWED \(typed; may be empty\)\nWorking\./);
    assert.match(wrong, /THE LEARNER'S FINAL ANSWER\n1150\n\nTHE ANSWER KEY\n1157\.63\nThe answer is a number\.\nThe problem asks for no particular form: any correct form is right\.\n\nCode could not settle whether the final answer is right \(as plain numbers, it and the key differ\)\./);
    assert.match(wrong, /say in wentWrong/);
    assert.match(wrong, /The work shown is marked too/);
    m.d.saveWork(m.itemId, { finalAnswer: "1157.63 dollars" });
    assert.doesNotMatch(judgePrompt(itemContext(db(m.r), m.itemId)!, "judge"), /as plain numbers/, "an answer that is not a plain number");
    m.d.saveWork(m.itemId, { finalAnswer: "1157.63" });
    const right = judgePrompt(itemContext(db(m.r), m.itemId)!, "judge");
    assert.match(right, /Code found the final answer is the key's answer/);
    assert.match(right, /wentWrong empty/);
    assert.doesNotMatch(judgePrompt(ctx, "reference_only"), /FINAL ANSWER/);
    assert.match(JUDGE_BRIEF, /final answer/);
    assert.match(JUDGE_BRIEF, /How the app let the learner enter the answer is never part of the form/);
    // The part of the work the problem marks, and how to answer, which every call reads as part of the problem.
    assert.doesNotMatch(right, /The problem asks the learner to show/);
    db(m.r).prepare("UPDATE practice_items SET content = json_set(content, '$.showWork', 'how the interest builds up', '$.handIn', 'Enter the amount alone.') WHERE id = ?").run(m.itemId);
    const named = judgePrompt(itemContext(db(m.r), m.itemId)!, "judge");
    assert.match(named, /The problem asks the learner to show, besides the final answer: how the interest builds up/);
    assert.match(named, /THE PROBLEM\n[^]*\n\nHOW TO ANSWER \(shown in a box of its own under the problem; what it asks of the answer is part of the problem, but the app's way of typing an answer is never a requirement of form\)\nEnter the amount alone\.\n\nTHE REFERENCE SOLUTION/);
  } finally {
    m.r.dispose();
  }
});

test("a contest is shown the learner's final answer beside the key", () => {
  const input = { title: "Compound interest", subjectName: "Finance", problem: "P", where: "In the app.", reference: "R", keyPoints: ["a"], costs: null, work: { code: "Working", words: "", photos: 0 }, verdict: { line: "Not yet", points: [], reasons: "", slower: false }, earlier: [], argument: "It is the same amount." };
  const prompt = contestPrompt({ ...input, answerKey: { key: ["1157.63"], matched: false, given: "1157.6" } });
  assert.match(prompt, /The learner's final answer: 1157\.6\nThe answer key: 1157\.63\. The learner's final answer did not match it/);
  assert.match(contestPrompt({ ...input, answerKey: { key: ["1157.63"], matched: false } }), /The learner's answer did not match it/);
});

test("a contest of a final answer the judge found wrong is decided on the answer; unmarked work is not ticked again, and a win clears the first decision", async () => {
  const change = (passes: boolean | null): Answer => ({ decision: "change", reason: "You are right: it is the same amount.", verdicts: [], passes, slower: false });
  let tries = 0;
  const m = await keyedItem(["answer_key"], { judge: () => unmarkedWrong(), contest: () => change(++tries === 1 ? null : true) });
  try {
    m.d.saveWork(m.itemId, { code: "1000 * 1.05 = 1050, then 1050 + 50 + 50 = 1150.", finalAnswer: "1150" });
    await m.d.submit(m.itemId);
    const won = await m.d.contest(lastAttempt(m).id, "My answer is right.");
    assert.equal(won.ok && won.outcome, "changed");
    assert.equal(tries, 2, "a change that does not say the answer is right is sent back");
    const prompt = m.r.model.seen.at(-1)!.prompt;
    assert.match(prompt, /You read the learner's final answer as 1150 and decided it was wrong: 1150 is not the key's 1157\.63\.\nThe answer is a number\.\nThe problem asks for no particular form/);
    assert.match(prompt, /Where you said the work went wrong: /);
    assert.match(prompt, /say in passes whether it is, by the rules for deciding a final answer\. The work is not marked: it is evidence only\.$/m);
    const after = lastAttempt(m);
    assert.deepEqual([after.countedAs, after.verdict], ["pass", "Passed: the answer is right (after a contest)"]);
    const view = resultView(db(m.r), after.id)!;
    assert.deepEqual([view.keyMatched, view.finalWhy, view.wentWrong, view.points, view.score], [null, null, null, [], null], "unmarked work shows no score");
    // The conversation after the win is told the answer was found right, not the first decision or where it said the work went wrong.
    const told = itemSections(db(m.r), { entryId: after.entryId, findingId: null, label: "find" } as unknown as ConversationRow, after).join("\n");
    assert.match(told, /After the learner's contest, the judge found the final answer right\./);
    assert.doesNotMatch(told, /found the final answer wrong|first went wrong/);
    // A won contest has the skill's next item written again.
    await m.r.writer.idle();
  } finally {
    m.r.dispose();
  }
  // Marked work: the answer must be right and the points must pass too.
  const k = await keyedItem(["answer_key", "judge"], { judge: () => wrongVerdict({ verdicts: [1, 2, 3].map((point) => ({ point, covered: point === 1, why: "x" })) }), contest: () => ({ ...change(true), verdicts: [1, 2, 3].map((point) => ({ point, covered: true, why: "y" })) }) });
  try {
    k.d.saveWork(k.itemId, { code: "Some working.", finalAnswer: "1150" });
    await k.d.submit(k.itemId);
    await k.d.contest(lastAttempt(k).id, "My answer is right.");
    assert.match(k.r.model.seen.at(-1)!.prompt, /The work is marked too: to change the verdict, also tick every key point again\./);
    assert.equal(lastAttempt(k).verdict, "Passed: 3 of 3 key points (after a contest)");
    await k.r.writer.idle();
  } finally {
    k.r.dispose();
  }
});

test("a contest answer whose fields disagree is sent back", () => {
  const answer = (over: Partial<ContestOutput>): ContestOutput => ({ decision: "keep", reason: "r", verdicts: [], passes: null, slower: false, ...over });
  // On a final answer counted wrong, a keep must still say whether the answer is right, and an answer found right cannot keep a miss alone.
  assert.match(checkContest(answer({}), { points: 0, speed: false, final: true }).join(" "), /Say so in passes/);
  assert.match(checkContest(answer({ passes: true }), { points: 0, speed: false, final: true }).join(" "), /so change it/);
  assert.deepEqual(checkContest(answer({ passes: false }), { points: 0, speed: false, final: true }), []);
  // With marked work, a right answer may still keep a miss for its points.
  assert.deepEqual(checkContest(answer({ passes: true }), { points: 3, speed: false, final: true }), []);
  assert.match(CONTEST_BRIEF, /faultyProblem/);
});

test("a contest that finds the problem faulty marks the problem it came from broken", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => unmarkedWrong(), contest: () => ({ decision: "change", reason: "The key is wrong: the amount is 1150.", verdicts: [], passes: true, slower: false, faultyProblem: "The answer key is wrong: compounding yearly gives 1150." }) });
  try {
    m.d.saveWork(m.itemId, { finalAnswer: "1150" });
    await m.d.submit(m.itemId);
    const won = await m.d.contest(lastAttempt(m).id, "The key is wrong.");
    assert.equal(won.ok && won.outcome, "changed");
    const logged = db(m.r).prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'practice_problem_faulty'").get() as { n: number };
    assert.equal(logged.n, 1);
    await m.r.writer.idle();
  } finally {
    m.r.dispose();
  }
});

test("the Practice conversation is told the final answer, what the judge decided of it, and where the judge found the work went wrong", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: () => wrongVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "1000 * 1.05 = 1050, then 1050 + 50 + 50 = 1150.", finalAnswer: "1150" });
    await m.d.submit(m.itemId);
    const attempt = lastAttempt(m);
    const conv = { entryId: attempt.entryId, findingId: null, label: "find" } as unknown as ConversationRow;
    const text = itemSections(db(m.r), conv, attempt).join("\n");
    assert.match(text, /THE LEARNER'S FINAL ANSWER[^\n]*\n1150/);
    assert.match(text, new RegExp(`The judge found the final answer wrong, reading it as 1150: ${WHY_WRONG.replace(/[.']/g, "\\$&")}`));
    assert.match(text, new RegExp(`Where the judge found the work first went wrong: ${WENT_WRONG}`));
  } finally {
    m.r.dispose();
  }
});

test("a hint is shown the final answer the learner has typed so far, marked as not handed in", async () => {
  const m = await keyedItem(["answer_key"], { hint: () => ({ hint: "Check how often the interest is added." }) });
  try {
    m.d.saveWork(m.itemId, { code: "1000 * 1.05", finalAnswer: "1150" });
    assert.equal((await m.d.hint(m.itemId, "Is my conversion right?")).ok, true);
    const prompt = m.r.model.seen.at(-1)!.prompt;
    assert.match(prompt, /THE FINAL ANSWER THE LEARNER HAS TYPED SO FAR \(not handed in; it may change\)\n1150/);
  } finally {
    m.r.dispose();
  }
});

test("the item writer ends the statement with its question and puts how to answer, with the answer's requirements, in handIn", () => {
  assert.match(PRACTICE_WRITER_BRIEF, /The statement is the problem itself[^\n]*It ends with the question\. handIn, shown in a box of its own under the statement, says how to answer/);
  assert.match(PRACTICE_WRITER_BRIEF, /Never put how to answer in the statement, and never put a given or a condition of the problem in handIn\./);
  assert.match(PRACTICE_WRITER_BRIEF, /handIn holds every requirement of the subject that the answer must meet\. For a numerical final answer, it says where it matters which unit and how to round it\./);
  assert.match(PRACTICE_WRITER_BRIEF, /never put the answer or a value of the key in handIn[^\n]*a way of typing is never a requirement/);
  assert.match(PRACTICE_WRITER_BRIEF, /how the app enters an answer \(its boxes, separators, line breaks\) is never a form/);
});
