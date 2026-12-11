// Practice, the final answer box (PD-5, PD-24, PD-27): an item answered in the app whose checks include an answer key asks for a one-line
// final answer, compared alone with the key by code. The work beside it (typed text, handwritten pages, photos) is the work shown: when the
// final answer is wrong and there is work, the judge reads it and says where it first went wrong. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { asksFinalAnswer, finalAnswerMatched } from "../src/core/practice/answer-key.ts";
import { itemSections } from "../src/core/practice/conversation.ts";
import type { ConversationRow } from "../src/core/practice/conversation-records.ts";
import { contestPrompt } from "../src/core/practice/contest.ts";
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
const wrongVerdict = (over: Answer = {}): Answer => goodVerdict({ wentWrong: WENT_WRONG, ...over });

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
  db(r).prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, workspace, checks, answerKey: ["1157.63"] }), item.id);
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
  assert.equal(finalAnswerMatched(base, "4.0"), true);
  assert.equal(finalAnswerMatched(base, "5"), false);
  assert.equal(finalAnswerMatched(base, "  "), undefined, "nothing typed yet");
  assert.equal(finalAnswerMatched({ ...base, checks: ["judge"] }, "4"), undefined, "an item that asks for none");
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
    assert.deepEqual(noAnswer, { ok: false, reason: "Write your final answer in the box beside Submit.", saved: false });
    m.d.saveWork(m.itemId, { code: "", finalAnswer: "   " });
    assert.equal((await m.d.submit(m.itemId)).ok, false, "spaces are no answer");
    m.d.saveWork(m.itemId, { finalAnswer: "1157.63" });
    const noWork = await m.d.submit(m.itemId);
    assert.deepEqual(noWork, { ok: false, reason: "Show your work too: this problem is marked on how you got the answer as well as the answer.", saved: false });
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

test("a wrong final answer with no work is a miss at once, with no call", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => wrongVerdict() });
  try {
    m.d.saveWork(m.itemId, { finalAnswer: "1150" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 0);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["miss", "Not yet: the answer does not match the key"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.finalAnswer, view.wentWrong, view.canContest], [false, "1150", null, true]);
    assert.match(view.detail ?? "", /does not match the answer key/);
  } finally {
    m.r.dispose();
  }
});

test("a wrong final answer with work runs the judge, keeps where it went wrong, and is a miss even with every key point covered", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: () => wrongVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "1000 * 1.05 = 1050, then 1050 + 50 + 50 = 1150.", finalAnswer: "1150" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 1);
    const prompt = m.r.model.seen.at(-1)!.prompt;
    assert.match(prompt, /THE LEARNER'S FINAL ANSWER\n1150\nThe answer key: 1157\.63\..*did NOT match the key/);
    assert.match(prompt, /first step where it went wrong/);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.score, attempt.verdict], ["miss", 1, "Not yet: the answer does not match the key"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.finalAnswer, view.wentWrong, view.points.length], [false, "1150", WENT_WRONG, 3]);
    assert.match(view.detail ?? "", /judge read your work to find where it went wrong/);
  } finally {
    m.r.dispose();
  }
});

test("a wrong final answer with work runs the judge even when the checks do not list it, and a handwritten page counts as work", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => wrongVerdict({ read: "1000 x 1.05" }) }, "paper");
  try {
    m.d.saveWork(m.itemId, { finalAnswer: "1150" });
    assert.equal(m.d.addImage(m.itemId, "page.png", png()).ok, true);
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 1);
    assert.equal(lastAttempt(m).countedAs, "miss");
  } finally {
    m.r.dispose();
  }
});

test("a right final answer passes at once with no call when the checks do not include the judge", async () => {
  const m = await keyedItem(["answer_key"], { judge: () => goodVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "Some working.", finalAnswer: "$1157.63" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.equal(judgeCalls(m.r), 0);
    const attempt = lastAttempt(m);
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["pass", "Passed: the answer matches the key"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.keyMatched, view.finalAnswer, view.wentWrong], [true, "$1157.63", null]);
  } finally {
    m.r.dispose();
  }
});

test("a right final answer with the judge in the checks: the judge is told it matched, passes by its score, and says nothing of where it went wrong", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: () => goodVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "1000 x 1.05 x 1.05 x 1.05.", finalAnswer: "1157.63" });
    assert.equal((await m.d.submit(m.itemId)).ok, true);
    assert.match(m.r.model.seen.at(-1)!.prompt, /the final answer MATCHED the key/);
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

test("the judge's check requires where it went wrong exactly when the final answer did not match", () => {
  const out = (wentWrong: string): JudgeOutput => judgeSchema.parse({ ...goodVerdict(), wentWrong });
  const ctx = { existing: ["a", "b", "c"], mode: "judge", referenceCosts: false } as const;
  assert.deepEqual(checkJudgeOutput(out(""), ctx), [], "an item that asks for no final answer");
  assert.deepEqual(checkJudgeOutput(out(""), { ...ctx, finalAnswerMatched: true }), []);
  assert.match(checkJudgeOutput(out("A step."), { ...ctx, finalAnswerMatched: true })[0] ?? "", /^wentWrong: /);
  assert.match(checkJudgeOutput(out("A step."), ctx)[0] ?? "", /^wentWrong: /);
  assert.match(checkJudgeOutput(out(""), { ...ctx, finalAnswerMatched: false })[0] ?? "", /^wentWrong: .*did not match/);
  assert.match(checkJudgeOutput(out("   "), { ...ctx, finalAnswerMatched: false })[0] ?? "", /^wentWrong: /);
  assert.deepEqual(checkJudgeOutput(out("In step 2 the rate was added, not multiplied."), { ...ctx, finalAnswerMatched: false }), []);
  const { wentWrong: _omitted, ...left } = goodVerdict();
  assert.equal(judgeSchema.parse(left).wentWrong, "", "an answer that leaves it out is read as empty");
});

test("the judge's request has a section for the final answer, and the brief says how to use it", async () => {
  const m = await keyedItem(["answer_key", "judge"]);
  try {
    m.d.saveWork(m.itemId, { code: "Working.", finalAnswer: "1150" });
    const ctx = itemContext(db(m.r), m.itemId)!;
    const wrong = judgePrompt(ctx, "judge");
    assert.match(wrong, /THE WORK THE LEARNER SHOWED \(typed; may be empty\)\nWorking\./);
    assert.match(wrong, /THE LEARNER'S FINAL ANSWER\n1150\nThe answer key: 1157\.63\. Code compared the two: the final answer did NOT match the key\./);
    assert.match(wrong, /say in wentWrong/);
    m.d.saveWork(m.itemId, { finalAnswer: "1157.63" });
    const right = judgePrompt(itemContext(db(m.r), m.itemId)!, "judge");
    assert.match(right, /the final answer MATCHED the key/);
    assert.match(right, /leave wentWrong empty/);
    assert.doesNotMatch(judgePrompt(ctx, "reference_only"), /FINAL ANSWER/);
    assert.match(JUDGE_BRIEF, /final answer/);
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

test("the Practice conversation is told the final answer, whether it matched, and where the judge found the work went wrong", async () => {
  const m = await keyedItem(["answer_key", "judge"], { judge: () => wrongVerdict() });
  try {
    m.d.saveWork(m.itemId, { code: "1000 * 1.05 = 1050, then 1050 + 50 + 50 = 1150.", finalAnswer: "1150" });
    await m.d.submit(m.itemId);
    const attempt = lastAttempt(m);
    const conv = { entryId: attempt.entryId, findingId: null, label: "find" } as unknown as ConversationRow;
    const text = itemSections(db(m.r), conv, attempt).join("\n");
    assert.match(text, /THE LEARNER'S FINAL ANSWER[^\n]*\n1150/);
    assert.match(text, /The final answer was compared with the key by code: it did not match\./);
    assert.match(text, new RegExp(`Where the judge found the work first went wrong: ${WENT_WRONG}`));
  } finally {
    m.r.dispose();
  }
});

test("the item writer is told to end a keyed in-app statement by saying what form the final answer takes", () => {
  assert.match(PRACTICE_WRITER_BRIEF, /final answer[^\n]*unit, how to round it/);
});
