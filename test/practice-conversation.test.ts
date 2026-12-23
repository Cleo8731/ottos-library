// Practice, milestone 3 slice 3 (PD-11, PD-19, PD-21, PD-28, PD-30, PD-31, PD-39): the probing conversation and the re-teach in Practice, the ladder's
// next step from the assessment (stay, step down, an earlier skill weak, Back to rung N), two clean passes a rung after a miss, the variant after a
// miss, Teach me after Give up, contests, and the mode on Review's shared tables. Every model call is a fake.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { PracticeConversations } from "../src/core/practice/conversation.ts";
import { conversationBySession, openConversation } from "../src/core/practice/conversation-records.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { resultView } from "../src/core/practice/item-screen.ts";
import { attemptsOf, itemsOfEntry, movingResults, waitingItem, wordsOf } from "../src/core/practice/items.ts";
import { homePractice, practicePage } from "../src/core/practice/lists.ts";
import { replayEntry } from "../src/core/practice/replay.ts";
import { recordResult, tooEasy } from "../src/core/practice/rules.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { currentPracticeFit } from "../src/core/practice/theta.ts";
import { addDays, dayNumber } from "../src/core/review/days.ts";
import { afterRating } from "../src/core/review/memory.ts";
import { assessmentOf, latestAssessment, PRACTICE_PROBE_BRIEF, PROBE_BRIEF, checkCauses, type ConversationContext } from "../src/core/review/probe.ts";
import { PRACTICE_RETEACH_BRIEF, RETEACH_BRIEF, reteachOf } from "../src/core/review/reteach.ts";
import { openSitting } from "../src/core/review/sittings.ts";
import { checkLadder } from "../src/core/review/practice-seam.ts";
import { checkContest } from "../src/core/practice/contest.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { ConversationEnd, PracticeConversationView } from "../src/shared/practice-conversation.ts";
import type { ResultView } from "../src/shared/practice-item.ts";
import { assessmentTurn, changeAnswer, goodItem, goodReteach, goodVerdict, keepAnswer, ladderStep, writtenTurn, writtenRig, type Answer, type Behaviour, type PracticeRig } from "./helpers/practice-fixture.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

// The window's components are loaded through Vite, as the other screen tests do.
type Component<P> = (props: P) => import("react").ReactElement | null;
let rendering: Renderer;
let PracticeCardView: Component<{ practice: unknown; onOpenPractice: () => void; onOpenConversation: () => void }>;
let savedLine: (saved: { step: "conversation" | "write_reteach" | "reteach"; title: string }) => string;
let EndCard: Component<{ end: ConversationEnd; onNext: () => void; onBack: () => void }>;
let ResultScreen: Component<{ result: ResultView; onNext: () => void; onBack: () => void; onChange: () => void; onConversation: () => void }>;
before(async () => {
  rendering = await startRenderer();
  const card = await rendering.load<{ PracticeCardView: typeof PracticeCardView; savedLine: typeof savedLine }>("src/renderer/home/PracticeHomeCard.tsx");
  PracticeCardView = card.PracticeCardView;
  savedLine = card.savedLine;
  EndCard = (await rendering.load<{ EndCard: typeof EndCard }>("src/renderer/practice/PracticeConversation.tsx")).EndCard;
  ResultScreen = (await rendering.load<{ ResultScreen: typeof ResultScreen }>("src/renderer/practice/ResultScreen.tsx")).ResultScreen;
});
after(async () => {
  await rendering.close();
});

const db = (r: PracticeRig) => r.f.study.db;
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;
const deps = (r: PracticeRig) => ({ db: db(r), clock: () => r.f.now.value });
/** Time moves on a minute, so the record's order is the order things happened in. */
const tick = (r: PracticeRig, minutes = 1): void => void (r.f.now.value = new Date(r.f.now.value.getTime() + minutes * 60_000));
const dayLater = (r: PracticeRig, days: number): void => void (r.f.now.value = new Date(r.f.now.value.getTime() + days * 86_400_000));

/** A judge answer that covers only the first of the three key points: 33%, not yet. */
const missVerdict = (): Answer => goodVerdict({ verdicts: [1, 2, 3].map((point) => ({ point, covered: point === 1, why: `Point ${point}.` })), reasons: "Only the first point is covered." });

interface Made {
  r: PracticeRig;
  d: PracticeDoing;
  c: PracticeConversations;
  /** The prompts the item writer, the Teacher and the judge were given, in order. */
  items: { title: string; prompt: string }[];
  probes: { prompt: string; images: number }[];
  reteaches: string[];
  contests: string[];
}

/**
 * A course with Two pointers and Binary search started and their items written. `judge` says how each judge call goes: a list of "miss" and
 * "pass" in order (every call after the list passes).
 */
async function made(o: { judge?: ("miss" | "pass")[]; probe?: Behaviour["probe"]; reteach?: Behaviour["reteach"]; contest?: Behaviour["contest"] } = {}): Promise<Made> {
  const items: Made["items"] = [];
  const probes: Made["probes"] = [];
  const reteaches: string[] = [];
  const contests: string[] = [];
  let judged = 0;
  const r = await writtenRig({
    item: (title, _n, prompt) => {
      items.push({ title, prompt });
      return goodItem();
    },
    judge: () => ((o.judge ?? [])[judged++] === "miss" ? missVerdict() : goodVerdict()),
    probe: (n, prompt, images) => {
      probes.push({ prompt, images });
      return o.probe?.(n, prompt, images) ?? assessmentTurn();
    },
    reteach: (n, prompt) => {
      reteaches.push(prompt);
      return o.reteach?.(n, prompt) ?? goodReteach();
    },
    contest: (n, prompt, images) => {
      contests.push(prompt);
      return o.contest?.(n, prompt, images) ?? keepAnswer();
    },
  });
  items.length = 0;
  const d = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
  const c = new PracticeConversations({ db: db(r), studyDir: r.f.study.dir, notes: r.f.notes, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
  return { r, d, c, items, probes, reteaches, contests };
}

/** Does the entry's waiting item with typed work, then submits it: the item is finished and its attempt id is returned. */
async function doItem(m: Made, key: string, work = "my answer"): Promise<number> {
  tick(m.r);
  const item = waitingItem(db(m.r), entry(m.r, key).id)!;
  m.d.saveWork(item.id, { code: work });
  const done = await m.d.submit(item.id);
  assert.equal(done.ok, true);
  return (done as { ok: true; attemptId: number }).attemptId;
}

const resultOf = (m: Made, attemptId: number): ResultView => resultView(db(m.r), attemptId)!;

async function leave(m: Made, key: string): Promise<void> {
  m.d.leaveResult(entry(m.r, key).id);
  await m.r.writer.idle();
}

/** Runs the conversation to its re-teach: the Teacher asks one written question, the learner answers, and the assessment comes. */
async function talkToReteach(m: Made, attemptId: number, findingId: number | null = null): Promise<PracticeConversationView> {
  const started = m.c.start(attemptId, findingId);
  assert.equal(started.ok, true, started.ok ? "" : started.reason);
  await m.c.idle();
  return m.c.view();
}

// ---- Two clean passes a rung after a miss, and the variant (PD-11, PD-19) ------------------------------------------------------

test("a miss means two clean passes before the entry moves up, each on a different problem, and the next item after a miss is a variant of the missed one", async () => {
  const m = await made({ judge: ["miss", "pass", "pass", "pass"] });
  const { r } = m;
  try {
    const first = waitingItem(db(r), entry(r, "two-pointers").id)!;
    await doItem(m, "two-pointers");
    assert.deepEqual(entry(r, "two-pointers").twoPass, { upTo: 1, passes: {} }, "a miss sets the rule");
    await leave(m, "two-pointers");
    const variant = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.deepEqual([variant.kind, variant.variantOf, variant.rung], ["variant", first.id, 1], "no conversation: the entry stays and a variant comes next");
    assert.match(m.items.at(-1)!.prompt, /It is a VARIANT/);

    // The first clean pass is counted and the entry stays; it is not enough to climb.
    await doItem(m, "two-pointers");
    assert.deepEqual([entry(r, "two-pointers").rung, entry(r, "two-pointers").twoPass?.passes], [1, { "1": 1 }]);
    await leave(m, "two-pointers");
    const second = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(second.rung, 1);
    assert.notEqual(second.id, variant.id, "two different problems");
    // The second clean pass moves it up, and the rule is gone.
    await doItem(m, "two-pointers");
    assert.deepEqual([entry(r, "two-pointers").rung, entry(r, "two-pointers").twoPass], [2, null]);
    // Then one pass a rung again.
    await leave(m, "two-pointers");
    await doItem(m, "two-pointers");
    assert.equal(entry(r, "two-pointers").phase, "mastered");
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("Too easy still passes a rung that needs two clean passes", async () => {
  const m = await made({ judge: ["miss"] });
  const { r } = m;
  try {
    await doItem(m, "two-pointers");
    assert.notEqual(entry(r, "two-pointers").twoPass, null);
    await leave(m, "two-pointers");
    tick(r);
    tooEasy(deps(r), entry(r, "two-pointers").id);
    assert.deepEqual([entry(r, "two-pointers").rung, entry(r, "two-pointers").twoPass], [2, null]);
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("the result's filled button, at the right end, is Find what went wrong on a miss, Teach me after Give up, and Next problem after a pass with hints", async () => {
  const m = await made({ judge: ["miss", "pass"] });
  const { r, d } = m;
  try {
    const missed = resultOf(m, await doItem(m, "two-pointers"));
    assert.deepEqual([missed.conversation.label, missed.conversation.first, missed.conversation.started], ["Find what went wrong", true, "none"]);
    const htmlMiss = rendering.html(createElement(ResultScreen, { result: missed, onNext: () => undefined, onBack: () => undefined, onChange: () => undefined, onConversation: () => undefined }));
    assert.ok(htmlMiss.indexOf("Next problem") < htmlMiss.indexOf("Find what went wrong"), "the conversation's button is last, at the right end");
    assert.match(htmlMiss, /<button type="button" class="work-button primary"[^>]*>(<span class="work-face">)?Find what went wrong(<\/span>)?<\/button><\/div>/, "and it is the filled one");
    assert.ok(htmlMiss.indexOf(">Done<") < htmlMiss.indexOf("Next problem"), "the way back is at the left end");
    await leave(m, "two-pointers");

    tick(r);
    const item = waitingItem(db(r), entry(r, "two-pointers").id)!;
    const gaveUp = await d.giveUp(item.id);
    const gave = resultOf(m, (gaveUp as { ok: true; attemptId: number }).attemptId);
    assert.deepEqual([gave.conversation.label, gave.conversation.first], ["Teach me", true]);
    assert.equal(gave.canContest, false, "nothing can be contested after Give up");
    const htmlGave = rendering.html(createElement(ResultScreen, { result: gave, onNext: () => undefined, onBack: () => undefined, onChange: () => undefined, onConversation: () => undefined }));
    assert.ok(htmlGave.indexOf("Next problem") < htmlGave.lastIndexOf("Teach me"));
    await leave(m, "two-pointers");

    // A pass with hints: Next problem first, Find what went wrong beside it.
    tick(r);
    const hinted = waitingItem(db(r), entry(r, "two-pointers").id)!;
    await d.hint(hinted.id, "I am not sure where to begin.");
    d.saveWork(hinted.id, { code: "my answer" });
    const done = await d.submit(hinted.id);
    const assisted = resultOf(m, (done as { ok: true; attemptId: number }).attemptId);
    assert.deepEqual([assisted.countedAs, assisted.conversation.label, assisted.conversation.first], ["assisted", "Find what went wrong", false]);
    const htmlAssisted = rendering.html(createElement(ResultScreen, { result: assisted, onNext: () => undefined, onBack: () => undefined, onChange: () => undefined, onConversation: () => undefined }));
    assert.ok(htmlAssisted.indexOf("Find what went wrong") < htmlAssisted.indexOf("Next problem"), "after a pass with hints Next problem is last");
    assert.match(htmlAssisted, /<button type="button" class="primary"[^>]*>Next problem<\/button><\/div>/, "and it is the filled one");
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

// ---- The conversation, the assessment and the ladder's step (PD-30) ---------------------------------------------------------------

test("the conversation reads the item, ends with an assessment, and 'stay' keeps the rung: the variant waits for the re-teach and is written with the assessment", async () => {
  const m = await made({ judge: ["miss"], probe: (n) => (n === 1 ? writtenTurn() : assessmentTurn()) });
  const { r, c } = m;
  try {
    const missedItem = waitingItem(db(r), entry(r, "two-pointers").id)!;
    const attemptId = await doItem(m, "two-pointers", "I would just loop over everything.");
    assert.equal(c.start(attemptId, null).ok, true);
    await c.idle();
    // The first turn is what the Teacher was given about the item.
    const prompt = m.probes[0]!.prompt;
    assert.match(prompt, /THE ITEM/);
    assert.match(prompt, /I would just loop over everything\./);
    assert.match(prompt, /THE JUDGE'S VERDICT/);
    assert.match(prompt, /1\. Covered/);
    assert.match(prompt, /THE LADDER OF "TWO POINTERS"/);
    assert.match(prompt, /EARLIER SKILLS THE ASSESSMENT MAY NAME/);
    assert.match(prompt, /- binary-search: Binary search/);
    let view = c.view();
    assert.equal(view.kind, "conversation");
    if (view.kind !== "conversation") return;
    assert.equal(view.label, "Find what went wrong");
    assert.equal(view.conversation.now.state, "reply");
    assert.match(view.conversation.intro ?? "", /Two pointers/);

    // The user leaves the result: nothing is written for the entry while the conversation is open.
    await leave(m, "two-pointers");
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id), null);
    assert.equal(r.calls.filter((x) => x.startsWith("item:Two pointers")).length, 1, "only the first item was written");

    // The learner answers; the assessment ends the conversation and the re-teach is written straight after.
    c.reply(view.sessionId, 1, { kind: "written", text: "Start at both ends." }, "");
    await c.idle();
    view = c.view();
    assert.equal(view.kind, "reteach");
    assert.equal(entry(r, "two-pointers").rung, 1, "stay: the rung is the same");
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id), null, "still nothing written: the conversation is not over");
    assert.match(m.reteaches[0]!, /THE LADDER OF "TWO POINTERS"/);
    const kept = reteachOf(db(r), (view as { sessionId: number }).sessionId)!;
    assert.equal(kept.state, "written");
    if (view.kind !== "reteach" || view.reteach.state !== "reading") throw new Error("the re-teach should be waiting to be read");
    const ended = c.finishReteach(view.reteach.reteachId);
    assert.equal(ended.kind, "end");
    await r.writer.idle();
    const variant = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.deepEqual([variant.kind, variant.variantOf, variant.rung], ["variant", missedItem.id, 1]);
    assert.match(m.items.at(-1)!.prompt, /What the last conversation on this skill found/);
    assert.match(m.items.at(-1)!.prompt, /Does not see that the order lets half the range be thrown away/);
    if (ended.kind === "end") assert.match(ended.end.stepLine ?? "", /stay on rung 1/);
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("a conversation's records carry Practice's mode, Review never finds it, and Review's question writer reads its assessment", async () => {
  const m = await made({ judge: ["miss"] });
  const { r, c } = m;
  try {
    const attemptId = await doItem(m, "two-pointers");
    await talkToReteach(m, attemptId);
    const conv = openConversation(db(r))!;
    const modes = (table: string): string[] => (db(r).prepare(`SELECT DISTINCT mode FROM ${table}`).all() as { mode: string }[]).map((x) => x.mode);
    assert.deepEqual([modes("review_sessions"), modes("probe_assessments"), modes("reteaches")], [["practice"], ["practice"], ["practice"]]);
    assert.equal(openSitting(db(r)), undefined, "Review's open sitting is not a Practice conversation");
    assert.equal(homePractice({ db: db(r), writer: r.writer }).saved?.step, "reteach");
    assert.equal(practicePage({ db: db(r), writer: r.writer }, { sort: "best", subjects: null }).saved?.title, "Two pointers");
    // The assessment is one record: the latest on the concept is what Review's question writer reads.
    assert.match(latestAssessment(db(r), "cd-03")!.text, /Does not see that the order lets half the range be thrown away/);
    assert.equal(assessmentOf(db(r), conv.sessionId).length, 1);
    // The row says why its next item is not written yet.
    const row = practicePage({ db: db(r), writer: r.writer }, { sort: "best", subjects: null }).inProgress.tier2.find((x) => x.key === "two-pointers");
    assert.equal(row?.state, "in_conversation");
    // Starting a second conversation while one is open is refused, and pressing the button for the same result reopens it.
    assert.equal(c.start(attemptId, null).ok, true);
    assert.equal(openConversation(db(r))?.id, conv.id);
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("an assessment that steps down moves the entry down, with two clean passes on each rung up to the missed one, and the next item is for the lower rung", async () => {
  const m = await made({ judge: ["miss"], probe: () => assessmentTurn({ ladder: { decision: "step_down", rung: 1, reason: "The idea of rung 1 is not solid yet." } }) });
  const { r, c } = m;
  try {
    tooEasy(deps(r), entry(r, "two-pointers").id);
    tick(r);
    assert.equal(entry(r, "two-pointers").rung, 2);
    await leave(m, "two-pointers");
    const attemptId = await doItem(m, "two-pointers");
    assert.deepEqual(entry(r, "two-pointers").twoPass, { upTo: 2, passes: {} });
    const view = await talkToReteach(m, attemptId);
    assert.equal(view.kind, "reteach");
    assert.deepEqual([entry(r, "two-pointers").rung, entry(r, "two-pointers").twoPass], [1, { upTo: 2, passes: {} }]);
    const conv = openConversation(db(r))!;
    assert.equal(conv.step?.decision, "step_down");
    if (view.kind !== "reteach" || view.reteach.state !== "reading") throw new Error("the re-teach should be written");
    const end = c.finishReteach(view.reteach.reteachId);
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id)?.rung, 1, "the next item is for rung 1");
    assert.equal(end.kind === "end" && /step down to rung 1/.test(end.end.stepLine ?? ""), true);
    // Passes on rung 1 twice, then on rung 2 twice, before the entry is mastered.
    for (let i = 0; i < 2; i++) {
      await doItem(m, "two-pointers");
      await leave(m, "two-pointers");
    }
    assert.equal(entry(r, "two-pointers").rung, 2);
    for (let i = 0; i < 2; i++) {
      await doItem(m, "two-pointers");
      await leave(m, "two-pointers");
    }
    assert.equal(entry(r, "two-pointers").phase, "mastered");
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("an assessment that names an earlier skill weak gives it a finding and has its waiting item written again, and the entry stays", async () => {
  const m = await made({
    judge: ["miss"],
    probe: () => assessmentTurn({ ladder: { decision: "earlier_skill", skills: [{ skill: "binary-search", rung: 1, why: "Halving the range is shaky." }], reason: "The gap is in an earlier skill." } }),
  });
  const { r, c } = m;
  try {
    const before = waitingItem(db(r), entry(r, "binary-search").id)!;
    const attemptId = await doItem(m, "two-pointers");
    const view = await talkToReteach(m, attemptId);
    assert.equal(entry(r, "two-pointers").rung, 1);
    const findings = db(r).prepare("SELECT entry_id, rung, why FROM practice_weak").all() as { entry_id: number; rung: number; why: string }[];
    assert.deepEqual(findings.map((f) => ({ ...f })), [{ entry_id: entry(r, "binary-search").id, rung: 1, why: "Halving the range is shaky." }]);
    assert.equal(itemsOfEntry(db(r), entry(r, "binary-search").id).find((i) => i.id === before.id)?.state, "withdrawn", "its waiting item is written again");
    assert.equal(resultOf(m, attemptId).weak[0]?.title, "Binary search");
    if (view.kind !== "reteach" || view.reteach.state !== "reading") throw new Error("the re-teach should be written");
    const end = c.finishReteach(view.reteach.reteachId);
    assert.deepEqual(end.kind === "end" ? end.end.weak.map((w) => w.title) : [], ["Binary search"]);
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("a mastered skill's conversation: a slip changes nothing, and more than a slip offers Back to rung N, which the user takes or leaves", async () => {
  const m = await made({ judge: ["miss", "miss"], probe: (n) => assessmentTurn({ ladder: n === 1 ? { decision: "more_than_slip", rung: 1, reason: "The idea itself is gone." } : { decision: "slip", reason: "A slip." } }) });
  const { r, c } = m;
  try {
    const id = entry(r, "two-pointers").id;
    tooEasy(deps(r), id);
    tooEasy(deps(r), id);
    assert.equal(entry(r, "two-pointers").phase, "mastered");
    const memory = entry(r, "two-pointers").memory;
    r.writer.rescan();
    await r.writer.idle();
    const attemptId = await doItem(m, "two-pointers");
    assert.deepEqual([resultOf(m, attemptId).conversation.label, entry(r, "two-pointers").twoPass], ["Find what went wrong", null]);
    const view = await talkToReteach(m, attemptId);
    assert.equal(entry(r, "two-pointers").phase, "mastered", "more than a slip only offers the choice");
    if (view.kind !== "reteach" || view.reteach.state !== "reading") throw new Error("the re-teach should be written");
    const end = c.finishReteach(view.reteach.reteachId);
    assert.equal(end.kind, "end");
    const offered = (end as { end: ConversationEnd }).end.back;
    assert.deepEqual([offered?.rung, offered?.rungCount, offered?.taken], [1, 2, false]);
    // The next problem (an upkeep item) is the same for a mastered skill that stays; Back to rung N sends it down.
    tick(r);
    assert.deepEqual(c.takeBack(offered!.conversationId), { ok: true });
    const back = entry(r, "two-pointers");
    assert.deepEqual([back.phase, back.rung, back.twoPass, back.backToRung, back.memory], ["climbing", 1, { upTo: 2, passes: {} }, 1, memory]);
    assert.equal(wordsOf(db(r), id).at(-1)?.kind, "back_to_rung");
    assert.deepEqual(c.takeBack(offered!.conversationId), { ok: false, reason: "You sent it back already." });
    await r.writer.idle();
    assert.equal(waitingItem(db(r), id)?.rung, 1, "the next item is written for the rung it went back to");
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("Teach me after Give up starts the same conversation under its other name, and Teach me now ends it with the assessment written from what is known", async () => {
  const m = await made();
  const { r, c, d } = m;
  try {
    tick(r);
    const item = waitingItem(db(r), entry(r, "two-pointers").id)!;
    const gaveUp = await d.giveUp(item.id);
    const attemptId = (gaveUp as { ok: true; attemptId: number }).attemptId;
    assert.equal(c.start(attemptId, null).ok, true);
    await r.writer.idle();
    const conv = openConversation(db(r))!;
    assert.equal(conv.label, "teach");
    await c.idle();
    const view = c.view();
    if (view.kind !== "reteach") throw new Error("the default Teacher gives its assessment at once");
    assert.equal(view.label, "Teach me");
    assert.match(m.probes[0]!.prompt, /gave up on the item and pressed "Teach me"/);
    // Leaving writes the next item with what was found, and nothing else is closed.
    assert.equal(c.leave(conv.sessionId).kind, "end");
    await r.writer.idle();
    assert.equal(openConversation(db(r)), null);
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id)?.kind, "variant");
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("a skill a result named weak has its own conversation about that skill, and its assessment moves that skill's ladder", async () => {
  const m = await made({ judge: ["pass"], reteach: () => goodReteach("cd-02"), probe: () => assessmentTurn({ cause: { note: "cd-02", covers: ["cd-02"] }, ladder: { decision: "more_than_slip", rung: 1, reason: "The idea is gone." } }) });
  const { r, c } = m;
  try {
    // Binary search is mastered, and a result (as a capstone's judge does) names it weak at rung 1.
    const skill = entry(r, "binary-search").id;
    tooEasy(deps(r), skill);
    tooEasy(deps(r), skill);
    assert.equal(entry(r, "binary-search").phase, "mastered");
    tick(r);
    const item = waitingItem(db(r), entry(r, "two-pointers").id)!;
    const effect = recordResult(deps(r), { itemId: item.id, outcome: "miss", weak: [{ key: "binary-search", rung: 1, why: "The range was not halved." }] });
    const finding = db(r).prepare("SELECT id FROM practice_weak WHERE entry_id = ?").get(skill) as { id: number };
    const result = resultOf(m, effect.attemptId);
    assert.deepEqual([result.weak[0]?.canFind, result.weak[0]?.found], [true, "none"]);
    await leave(m, "two-pointers");

    const started = c.start(effect.attemptId, finding.id);
    assert.equal(started.ok, true);
    await c.idle();
    const conv = openConversation(db(r))!;
    assert.deepEqual([conv.entryId, conv.findingId], [skill, finding.id]);
    assert.match(m.probes[0]!.prompt, /THE CONVERSATION IS ABOUT THE SKILL "Binary search"/);
    assert.match(m.probes[0]!.prompt, /The range was not halved./);
    assert.equal(resultOf(m, effect.attemptId).weak[0]?.found, "open");
    const view = c.view();
    if (view.kind !== "reteach" || view.reteach.state !== "reading") throw new Error("the re-teach should be written: " + JSON.stringify(view).slice(0, 600));
    const end = c.finishReteach(view.reteach.reteachId);
    const offered = end.kind === "end" ? end.end.back : null;
    assert.deepEqual([offered?.rung, entry(r, "binary-search").phase], [1, "mastered"]);
    assert.deepEqual(c.takeBack(offered!.conversationId), { ok: true });
    assert.deepEqual([entry(r, "binary-search").phase, entry(r, "binary-search").rung], ["climbing", 1]);
    assert.equal(db(r).prepare("SELECT settled_how FROM practice_weak WHERE id = ?").get(finding.id)?.["settled_how"], "back_to_rung", "the user's word answers the finding");
    assert.equal(resultOf(m, effect.attemptId).weak[0]?.found, "ended");
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("a second conversation is refused while one about another skill is open, and the refusal says which and that it can be continued", async () => {
  const m = await made({ judge: ["miss"], probe: () => writtenTurn() });
  const { r, c } = m;
  try {
    const first = await doItem(m, "two-pointers");
    await leave(m, "two-pointers");
    const gaveUp = await m.d.giveUp(waitingItem(db(r), entry(r, "binary-search").id)!.id);
    const second = (gaveUp as { ok: true; attemptId: number }).attemptId;
    assert.equal(c.start(first, null).ok, true);
    await c.idle();
    assert.deepEqual(c.start(second, null), { ok: false, reason: "Your conversation about Two pointers is still open. Only one can be open at a time.", otherOpen: true });
    const view = c.view();
    assert.equal(view.kind === "conversation" && view.title, "Two pointers", "what Continue opens");

    // On the result, Continue stands beside those words. Any other failure keeps Try again.
    const store = await rendering.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
    const result = resultOf(m, second);
    const draw = (): string => rendering.html(createElement(ResultScreen, { result, onNext: () => undefined, onBack: () => undefined, onChange: () => undefined, onConversation: () => undefined }));
    store.setLasting(`practice-result/${second}/problem`, { at: "own", reason: "Another is open.", otherOpen: true }, null);
    assert.match(draw(), /Another is open\.<\/span><button[^>]*>Continue<\/button>/);
    store.setLasting(`practice-result/${second}/problem`, { at: "own", reason: "Claude is signed out." }, null);
    assert.match(draw(), /Claude is signed out\.<\/span><button[^>]*>Try again<\/button>/);
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

// ---- Contests (PD-28) ---------------------------------------------------------------------------------------------------------------

test("a kept contest changes nothing and may be contested again with the earlier one shown; a changed one is a regrade beside the original, and the entry is worked out again", async () => {
  const m = await made({ judge: ["miss"], contest: (n) => (n === 1 ? keepAnswer("Your work never says how many steps it takes.") : changeAnswer(3, "You are right: it is in your second line.")) });
  const { r, d } = m;
  try {
    const first = waitingItem(db(r), entry(r, "two-pointers").id)!;
    const attemptId = await doItem(m, "two-pointers", "Halve it. That is about log n steps.");
    await leave(m, "two-pointers");
    const variant = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(variant.variantOf, first.id);
    assert.equal(resultOf(m, attemptId).canContest, true);

    const kept = await d.contest(attemptId, "I did say it takes log n steps.");
    assert.equal(kept.ok && kept.outcome, "kept");
    assert.equal(entry(r, "two-pointers").rung, 1);
    assert.match(m.contests[0]!, /THE LEARNER'S ARGUMENT NOW\nI did say it takes log n steps\./);
    assert.match(m.contests[0]!, /Halve it\. That is about log n steps\./);
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id)?.id, variant.id, "a kept contest leaves the waiting item alone");

    tick(r);
    const changed = await d.contest(attemptId, "Read my second line again.");
    assert.equal(changed.ok && changed.outcome, "changed");
    assert.match(m.contests[1]!, /EARLIER CONTESTS OF THIS VERDICT/);
    assert.match(m.contests[1]!, /Your work never says how many steps it takes\./);
    // The attempt is as it was; the regrade is beside it, and the attempt counts as a pass now.
    const raw = db(r).prepare("SELECT counted_as, verdict FROM practice_attempts WHERE id = ?").get(attemptId) as { counted_as: string; verdict: string };
    assert.equal(raw.counted_as, "miss");
    const [attempt] = attemptsOf(db(r), entry(r, "two-pointers").id);
    assert.deepEqual([attempt!.countedAs, attempt!.original.countedAs, attempt!.regrades.map((g) => g.outcome)], ["pass", "miss", ["kept", "changed"]]);
    // The miss that became a pass: no two-pass rule, the entry moved up, and the variant for the miss is withdrawn (it was not started).
    assert.deepEqual([entry(r, "two-pointers").rung, entry(r, "two-pointers").twoPass], [2, null]);
    assert.equal(itemsOfEntry(db(r), entry(r, "two-pointers").id).find((i) => i.id === variant.id)?.state, "withdrawn");
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id)?.rung, 2);
    const view = resultOf(m, attemptId);
    assert.deepEqual([view.headline, view.rungAfter, view.canContest, view.contests.length], ["Passed", 2, false, 2]);
    assert.match(view.originalVerdict ?? "", /Not yet/);
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

test("working an entry out from its attempts gives the state it already has, and a contest on a mastered skill's miss works its FSRS state out again", async () => {
  const m = await made({ judge: ["miss", "pass", "pass", "pass", "miss"], contest: () => changeAnswer(3) });
  const { r, d } = m;
  try {
    const id = entry(r, "two-pointers").id;
    // A climb with a miss, two clean passes on rung 1, and one on rung 2: mastered.
    for (let i = 0; i < 4; i++) {
      await doItem(m, "two-pointers");
      await leave(m, "two-pointers");
    }
    assert.equal(entry(r, "two-pointers").phase, "mastered");
    const live = entry(r, "two-pointers");
    const { after, ...replayed } = replayEntry(db(r), id)!;
    assert.deepEqual(replayed, { phase: live.phase, rung: live.rung, twoPass: live.twoPass, memory: live.memory, masteredDay: live.masteredDay, backToRung: live.backToRung, backAt: live.backAt });
    assert.equal(after.size, 4);

    // A month on, the upkeep item is missed: a lapse.
    dayLater(r, 30);
    r.writer.rescan();
    await r.writer.idle();
    const memoryBefore = entry(r, "two-pointers").memory!;
    const attemptId = await doItem(m, "two-pointers");
    const lapsed = entry(r, "two-pointers");
    assert.equal(lapsed.memory?.relearn, true);
    assert.deepEqual(replayEntry(db(r), id)!.memory, lapsed.memory, "an upkeep miss is worked out the same way");
    const tomorrow = addDays(studyDayOf(r.f.now.value), 1);
    const fit = currentPracticeFit(db(r), tomorrow);
    assert.equal(movingResults(db(r)).find((m) => m.id === attemptId)?.rating, "again");
    await leave(m, "two-pointers");

    // The contest wins: the miss becomes a pass, so the state is worked out again with a Good review that day.
    tick(r);
    const answered = await d.contest(attemptId, "My answer does cover all three points.");
    assert.equal(answered.ok && answered.outcome, "changed");
    const regraded = entry(r, "two-pointers");
    assert.deepEqual(regraded.memory, afterRating(memoryBefore, dayNumber(studyDayOf(r.f.now.value)), "good"));
    assert.equal(regraded.memory?.relearn, false);
    assert.equal(regraded.phase, "mastered");
    assert.equal(movingResults(db(r)).find((m) => m.id === attemptId)?.rating, "good");
    assert.notDeepEqual(currentPracticeFit(db(r), tomorrow), fit);
    assert.equal(db(r).prepare("SELECT rating FROM practice_attempts WHERE id = ?").get(attemptId)?.rating, "again");
    await r.writer.idle();
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});

// ---- The shared record, the briefs and the checks ----------------------------------------------------------------------------------

test("Practice's briefs are about a practice item, Review's briefs are as they were, and the assessment's checks follow the entry's phase", () => {
  assert.match(PRACTICE_PROBE_BRIEF, /practice item/);
  assert.match(PRACTICE_PROBE_BRIEF, /## The ladder's next step/);
  assert.doesNotMatch(PRACTICE_PROBE_BRIEF, /Review quiz|ticked/);
  assert.match(PROBE_BRIEF, /ticked some of the questions as unclear/);
  assert.match(PROBE_BRIEF, /Every ticked concept is in the covers of exactly one cause/);
  assert.doesNotMatch(PRACTICE_RETEACH_BRIEF, /Review questions|ticked/);
  assert.match(PRACTICE_RETEACH_BRIEF, /practice item that did not go as hoped/);
  assert.match(RETEACH_BRIEF, /missed some Review questions and ticked them as unclear/);

  const rules = { phase: "climbing" as const, rung: 3, rungKinds: ["plain", "varied", "harder"], skills: [{ key: "hash-map", title: "Hash map", rungs: ["plain", "varied"] }] };
  const step = (over: Partial<Parameters<typeof checkLadder>[0]>) => ({ decision: "stay" as const, rung: null, skills: [], reason: "x", ...over });
  assert.deepEqual(checkLadder(step({}), rules), []);
  assert.deepEqual(checkLadder(step({ decision: "step_down", rung: 2 }), rules), []);
  assert.match(checkLadder(step({ decision: "step_down", rung: 3 }), rules)[0]!, /lower rung/);
  assert.match(checkLadder(step({ decision: "step_down" }), rules)[0]!, /needs the rung/);
  assert.match(checkLadder(step({ decision: "slip" }), rules)[0]!, /being climbed/);
  assert.match(checkLadder(step({ decision: "earlier_skill" }), rules)[0]!, /needs the skills/);
  assert.match(checkLadder(step({ decision: "earlier_skill", skills: [{ skill: "nope", rung: 1, why: "x" }] }), rules)[0]!, /not on the list/);
  assert.match(checkLadder(step({ decision: "earlier_skill", skills: [{ skill: "hash-map", rung: 3, why: "x" }] }), rules)[0]!, /has 2 rungs/);
  assert.deepEqual(checkLadder(step({ decision: "earlier_skill", skills: [{ skill: "hash-map", rung: 2, why: "x" }] }), rules), []);
  const mastered = { ...rules, phase: "mastered" as const };
  assert.deepEqual(checkLadder(step({ decision: "slip" }), mastered), []);
  assert.deepEqual(checkLadder(step({ decision: "more_than_slip", rung: 2 }), mastered), []);
  assert.match(checkLadder(step({ decision: "more_than_slip", rung: 4 }), mastered)[0]!, /does not exist/);
  assert.match(checkLadder(step({ decision: "stay" }), mastered)[0]!, /mastered/);

  // One item sits under one cause or more: a cause may cover the item's concept and so may two causes; no concept is left without one.
  const ctx = { rows: [{ noteId: "cd-03", title: "Two pointers", note: "", answers: [] }], causeIds: new Set(["cd-03", "cd-02"]), practice: {} as ConversationContext["practice"] } as Pick<ConversationContext, "rows" | "causeIds" | "practice">;
  const cause = (note: string) => ({ note, knows: "a", breaks: "b", misconceptions: [], buildFrom: "c", covers: ["cd-03"] });
  assert.deepEqual(checkCauses([cause("cd-03"), cause("cd-02")], ctx), []);
  assert.match(checkCauses([cause("cd-03"), cause("cd-03")], ctx)[0]!, /two causes/);
  const { practice: _practice, ...review } = ctx;
  assert.match(checkCauses([cause("cd-03"), cause("cd-02")], review)[0]!, /exactly one/);

  // A contest changes the verdict only to a pass.
  const out = (over: Record<string, unknown>) => ({ decision: "change" as const, reason: "r", verdicts: [], passes: null, slower: false, ...over });
  assert.match(checkContest(out({}), { points: 3, speed: true })[0]!, /exactly one verdict for each of the 3/);
  assert.match(checkContest(out({ verdicts: [1, 2, 3].map((point) => ({ point, covered: point === 1, why: "w" })) }), { points: 3, speed: true })[0]!, /still does not pass/);
  assert.deepEqual(checkContest(out({ verdicts: [1, 2, 3].map((point) => ({ point, covered: true, why: "w" })) }), { points: 3, speed: true }), []);
  assert.match(checkContest(out({}), { points: 0, speed: true })[0]!, /answer key only/);
  assert.deepEqual(checkContest(out({ passes: true }), { points: 0, speed: true }), []);
  assert.deepEqual(checkContest({ ...out({}), decision: "keep" }, { points: 3, speed: true }), []);
  // A final answer counted wrong: a change says it is right, and marked work passes its points too.
  assert.match(checkContest(out({}), { points: 0, speed: false, final: true })[0]!, /final answer was counted wrong/);
  assert.deepEqual(checkContest(out({ passes: true }), { points: 0, speed: false, final: true }), []);
  assert.match(checkContest(out({ verdicts: [1, 2, 3].map((point) => ({ point, covered: true, why: "w" })) }), { points: 3, speed: false, final: true })[0]!, /final answer was counted wrong/);
  void ladderStep;
});

// ---- The screens --------------------------------------------------------------------------------------------------------------------

test("Home's card says a Practice conversation is waiting and offers Continue; the end card offers Back to rung N and the next problem", () => {
  const practice = { any: true, fresh: 1, inProgress: 1, due: 0, top: null, writing: 0, held: null, saved: { step: "conversation" as const, title: "Two pointers" } };
  const html = rendering.html(createElement(PracticeCardView, { practice, onOpenPractice: () => undefined, onOpenConversation: () => undefined }));
  assert.match(html, /Your conversation on Two pointers is waiting/);
  assert.match(html, />Continue</);
  assert.match(savedLine({ step: "reteach", title: "Two pointers" }), /re-teach on Two pointers is waiting/);

  const end: ConversationEnd = { title: "Two pointers", subject: "cd", entryId: 1, how: "finished", stepLine: "More than a slip.", back: { conversationId: 4, rung: 2, rungCount: 5, taken: false }, weak: [{ title: "Binary search", why: "Halving is shaky.", listed: true }] };
  const card = rendering.html(createElement(EndCard, { end, onNext: () => undefined, onBack: () => undefined }));
  assert.match(card, /Back to rung 2/);
  assert.match(card, /More than a slip\./);
  assert.match(card, /Binary search<\/strong>: Halving is shaky\./);
  assert.match(card, /class="page-message-title">Two pointers</);
  assert.match(card, />Done<[\s\S]*>Next problem</);
  const left = rendering.html(createElement(EndCard, { end: { ...end, how: "left", back: null, weak: [] }, onNext: () => undefined, onBack: () => undefined }));
  assert.match(left, /Conversation ended\./);
  assert.doesNotMatch(left, /Re-teach finished|Back to rung/);
});

test("a Practice conversation left open is not the day's Review: its session is not a sitting, and today's date does not matter", async () => {
  const m = await made({ judge: ["miss"] });
  const { r } = m;
  try {
    const attemptId = await doItem(m, "two-pointers");
    await talkToReteach(m, attemptId);
    dayLater(r, 3);
    assert.equal(openSitting(db(r)), undefined);
    const conv = openConversation(db(r))!;
    assert.equal(conversationBySession(db(r), conv.sessionId)?.studyDay, studyDayOf(new Date(r.f.now.value.getTime() - 3 * 86_400_000)));
  } finally {
    await r.writer.idle();
    r.dispose();
  }
});
