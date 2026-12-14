// The app's first choice of how a new course is practised (practice/suggest.ts): one Practice planning call, before the course's yes,
// ticks the ways to practise and adds the sites it is sure of. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { PracticePlanner } from "../src/core/practice/planner.ts";
import { getSettings, saveSwitch, sourcesOf } from "../src/core/practice/store.ts";
import { suggestProblems, suggestPrompt, suggestStatus, type Suggestion } from "../src/core/practice/suggest.ts";
import { practiceView } from "../src/core/practice/view.ts";
import { learnerContext } from "../src/core/learner.ts";
import { planRow } from "../src/core/librarian/state.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { firstRun, fixture, type Fixture } from "./helpers/librarian-fixture.ts";

const ANSWER: Suggestion = {
  outsideSites: true,
  codeBox: true,
  paper: false,
  microphone: false,
  links: [{ url: "https://leetcode.example/problemset", line: "Its interview problems" }],
};

/** A course "cd" whose plan waits for its yes, and a planner whose model answers the suggestion with `answer`. */
async function rig(answer: () => Promise<Suggestion> = async () => ANSWER) {
  const f: Fixture = await fixture();
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  assert.equal(planRow(f.study.db, "cd")?.status, "ready");
  const tools: string[] = [];
  const model = fakeQuery(async (ctx): Promise<SDKMessage[]> => {
    tools.push(ctx.options.allowedTools?.[0] ?? "");
    await ctx.callTool(await answer());
    return [resultOk()];
  });
  const planner = new PracticePlanner({ db: f.study.db, clock: () => f.now.value, call: { query: model, tempRoot: f.study.dir } });
  return {
    f,
    planner,
    tools,
    dispose() {
      planner.stop();
      f.dispose();
    },
  };
}

test("the first showing of a course's plan ticks the ways to practise and adds the sites the model is sure of, once", async () => {
  const r = await rig();
  try {
    const db = r.f.study.db;
    assert.deepEqual([getSettings(db, "cd").paper, getSettings(db, "cd").microphone], [true, true], "every way is ticked before");
    r.planner.suggestSetup("cd");
    assert.equal(practiceView(db).subjects.find((s) => s.subject === "cd")?.settings.suggesting, true, "the tab shows the work while it runs");
    await r.planner.idle();
    const s = getSettings(db, "cd");
    assert.deepEqual([s.outsideSites, s.codeBox, s.paper, s.microphone], [true, true, false, false]);
    assert.deepEqual(sourcesOf(db, "cd").filter((x) => x.origin === "user").map((x) => [x.url, x.line]), [["https://leetcode.example/problemset", "Its interview problems"]]);
    assert.equal(suggestStatus(db, "cd"), "done");
    assert.equal(practiceView(db).subjects.find((x) => x.subject === "cd")?.settings.suggesting, false);
    // It is Practice planning's call, and it is made once.
    assert.equal((db.prepare("SELECT job FROM model_calls WHERE job <> 'course_planner'").all() as { job: string }[]).map((c) => c.job).join(), "practice_planner");
    assert.ok(r.tools[0]?.endsWith("give_practice_setup"));
    r.planner.suggestSetup("cd");
    await r.planner.idle();
    assert.equal(r.tools.length, 1);
  } finally {
    r.dispose();
  }
});

test("the user's own choice wins: no call when they changed a setting first, and an answer that comes after their change is left unused", async () => {
  const before = await rig();
  try {
    saveSwitch(before.f.study.db, "cd", "microphone", false, () => before.f.now.value);
    before.planner.suggestSetup("cd");
    await before.planner.idle();
    assert.equal(before.tools.length, 0);
    assert.equal(suggestStatus(before.f.study.db, "cd"), null);
  } finally {
    before.dispose();
  }

  let changeNow = (): void => undefined;
  const during = await rig(async () => {
    changeNow();
    return ANSWER;
  });
  try {
    const db = during.f.study.db;
    changeNow = () => {
      during.f.now.value = new Date(during.f.now.value.getTime() + 60_000);
      saveSwitch(db, "cd", "outsideSites", false, () => during.f.now.value);
    };
    during.planner.suggestSetup("cd");
    await during.planner.idle();
    const s = getSettings(db, "cd");
    assert.deepEqual([s.outsideSites, s.codeBox, s.paper, s.microphone], [false, true, true, true], "only the user's change");
    assert.equal(sourcesOf(db, "cd").length, 0);
    assert.equal(suggestStatus(db, "cd"), "done");
  } finally {
    during.dispose();
  }
});

test("the call is told the course's plan, with its Apply concepts' ideas, and its links must be web addresses given once", async () => {
  const r = await rig();
  try {
    const db = r.f.study.db;
    const learner = learnerContext(db);
    const plan = planRow(db, "cd")?.plan;
    assert.ok(learner !== null && plan != null);
    const subject = learner.subjects.find((s) => s.code === "cd");
    assert.ok(subject !== undefined);
    const prompt = suggestPrompt({ learner, subject, plan, words: "Mostly on paper." });
    assert.match(prompt, /\[APPLY\]/);
    assert.match(prompt, /Mostly on paper\./);
    assert.match(prompt, /\[Understand\]/);
  } finally {
    r.dispose();
  }
  assert.deepEqual(suggestProblems(ANSWER), []);
  const bad = suggestProblems({ ...ANSWER, links: [{ url: "leetcode", line: "" }, { url: "https://a.example/", line: "" }, { url: "https://a.example", line: "" }] });
  assert.equal(bad.length, 2);
  assert.match(bad[0] ?? "", /links\.0: "leetcode" is not a web address/);
  assert.match(bad[1] ?? "", /links\.2: .* is given twice/);
});
