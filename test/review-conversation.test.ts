// The probing conversation, the assessment, the re-teach and the end of a sitting (milestone 2a, step 5: RD-20, RD-37 to
// RD-40, RD-48, RD-52): turns saved as they happen and resumed after a restart, the assessment's checks, a re-teach that
// closes the rows it covers, the stop and the resume after an outage, "Teach me now", the end card's cases, and the question
// writer reading the kept assessments. The Teacher and the question writer are faked.
import { enterReview } from "./helpers/review-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DECLINE_TOOL } from "../src/core/calls/call.ts";
import { declineRule } from "../src/core/calls/declined.ts";
import { openDbFile, migrate } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { addDays } from "../src/core/review/days.ts";
import { openDifficulties } from "../src/core/review/difficulties.ts";
import { homeReview, endSummary } from "../src/core/review/home.ts";
import { outOfDateQuestions } from "../src/core/review/freshness.ts";
import { assessmentOf, assessmentsAbout, checkCauses, checkTurn, latestAssessment, PRACTICE_PROBE_BRIEF, PROBE_BRIEF, replyFits, turnSection, turnsOf, type ConversationContext, type StoredQuestion, type StoredTurn } from "../src/core/review/probe.ts";
import { taughtToday, dayPlanFor } from "../src/core/review/plan.ts";
import { QuestionQueue } from "../src/core/review/queue.ts";
import { checkReteach, RETEACH_SYSTEM, reteachOf } from "../src/core/review/reteach.ts";
import { ReviewSessions } from "../src/core/review/session.ts";
import { currentReviewQuestion } from "../src/core/review/question-store.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import type { CodeChecking } from "../src/core/containers/code-tool.ts";
import { DockerCli } from "../src/core/containers/docker.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";
import type { ProbeReply } from "../src/shared/probe.ts";
import type { ReviewView } from "../src/shared/review-session.ts";
import { assistantText, fakeQuery, resultError, resultOk, toolInputStream, type FakeQuery, type ScriptContext } from "./helpers/fake-query.ts";
import { writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { addQuestion, addSubject, ask, sameMinutes, setMinutes, startConcept } from "./helpers/review-fixture.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const TODAY = "2026-12-15";
const noon = (day: string): Date => new Date(`${day}T12:00:00Z`);
const TITLES: Record<string, string> = { "cd-01": "Array", "cd-05": "Binary search", "cd-09": "Halving" };

// ---- A study with a sitting at its review screen -------------------------------------------------

interface Teacher {
  query: FakeQuery;
  probePrompts: string[];
  reteachPrompts: string[];
}

type One = Record<string, unknown> | "signed_out" | "dropped";
/** One answer, or a list: the answer the model gives, then the rewrite it gives after a refusal. */
type Reply = One | One[];

interface TeacherScript {
  probe?: (call: number, prompt: string) => Reply | Promise<Reply>;
  reteach?: (call: number, prompt: string) => Reply | Promise<Reply>;
  /** Streams each probe turn's explanation in pieces. */
  stream?: boolean;
  /** What the Teacher does before it gives the re-teach (a test uses it to run code). */
  beforeReteach?: (ctx: ScriptContext) => Promise<void>;
  /** The system instructions and the tools each re-teach call was given. */
  seenReteach?: { system: string; tools: string[] }[];
}

const note = (claim: string, id = "cd-05") => ({ type: "note" as const, refs: [{ note: id, claim }] });

/** What a fake Teacher answers: the script's reply for the job, through the call layer's tool, with a rewrite when the first answer is refused. */
function teacher(script: TeacherScript): Teacher {
  const probePrompts: string[] = [];
  const reteachPrompts: string[] = [];
  const answer = async (ctx: ScriptContext, reply: Reply, tool: string): ReturnType<Parameters<typeof fakeQuery>[0]> => {
    const attempts: One[] = Array.isArray(reply) ? (reply as One[]) : [reply as One, reply as One];
    const first = attempts[0] as One;
    if (first === "signed_out") return [assistantText("Not logged in. Please run /login", "authentication_failed")];
    if (first === "dropped") return [resultError("the socket hung up")];
    let given: One = first;
    for (const attempt of attempts) {
      given = attempt;
      if (typeof attempt !== "string" && !(await ctx.callTool(attempt)).isError) break;
    }
    const stream = script.stream === true && typeof given !== "string" && typeof given["explanation"] === "string" ? toolInputStream(tool, chunks(JSON.stringify(given), 24)) : [];
    return [...stream, resultOk({ "claude-opus-5-5": { inputTokens: 900, outputTokens: 600, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
  };
  const query = fakeQuery(async (ctx) => {
    const tool = ctx.options.allowedTools?.[0] ?? "";
    if (tool.endsWith("probe_turn")) {
      probePrompts.push(ctx.prompt);
      return answer(ctx, (await script.probe?.(probePrompts.length, ctx.prompt)) ?? "signed_out", "mcp__ottos__probe_turn");
    }
    if (tool.endsWith("write_reteach")) {
      reteachPrompts.push(ctx.prompt);
      script.seenReteach?.push({ system: String(ctx.options.systemPrompt), tools: (ctx.options.allowedTools ?? []).slice(1) });
      await script.beforeReteach?.(ctx);
      return answer(ctx, (await script.reteach?.(reteachPrompts.length, ctx.prompt)) ?? "signed_out", "mcp__ottos__write_reteach");
    }
    throw new Error(`the Teacher was asked for ${tool}`);
  });
  return { query, probePrompts, reteachPrompts };
}

const chunks = (text: string, size: number): string[] => Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));

// What the fake Teacher says.
const choiceTurn = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  explanation: "Binary search needs a sorted array [1]. Each step throws half away.",
  citations: [{ number: 1, note: "cd-05", claim: "c1" }],
  next: {
    type: "choice",
    question: "Why must the array be sorted?",
    options: [
      { text: "The middle item tells you which half to keep", right: true, idea: "Sees that order is what makes throwing half away safe." },
      { text: "So that the first item is the smallest", right: false, idea: "Thinks order only matters at the ends." },
      { text: "So that there are no repeated items", right: false, idea: "Mixes up sorted with unique." },
    ],
  },
  ...over,
});
const writtenTurn = (): Record<string, unknown> => ({ explanation: "", citations: [], next: { type: "written", question: "In your own words, what does one step of binary search do?" } });
const goOnTurn = (): Record<string, unknown> => ({ explanation: "Let us look at it from the other side. Each step halves the range [1].", citations: [{ number: 1, note: "cd-05", claim: "c2" }], next: { type: "go_on" } });
const cause = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  note: "cd-05",
  knows: "That it searches an array.",
  breaks: "Does not see why the order of the array matters.",
  misconceptions: ["Thinks sorted only means the first item is smallest."],
  buildFrom: "Guessing a number between 1 and 100.",
  covers: ["cd-05", "cd-09"],
  ...over,
});
const assessmentTurn = (causes: Record<string, unknown>[] = [cause()]): Record<string, unknown> => ({ explanation: "", citations: [], next: { type: "assessment", causes } });
const unit = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  cause: 1,
  win: "You will be able to say why binary search needs a sorted array.",
  goalLine: "",
  taught: "Told it as guessing a number between 1 and 100.",
  blocks: [
    { kind: "heading", text: "Why the order matters" },
    { kind: "text", text: "Binary search finds a value in a sorted array. The middle item tells you which half to keep.", source: note("c1") },
    {
      kind: "question",
      stem: "What does the middle item tell you?",
      source: note("c2"),
      explanation: "It tells you which half to keep, because the items are in order.",
      answer: {
        format: "pick",
        options: [
          { text: "Which half to keep", right: true, feedback: "Yes: the order lets you throw half away." },
          { text: "Where the value is", right: false, feedback: "No: it only tells you which half." },
        ],
      },
    },
    { kind: "text", role: "recap", text: "Sorted order is what makes throwing half away safe.", source: note("c1") },
  ],
  ...over,
});
const reteachOut = (units: Record<string, unknown>[] = [unit()]): Record<string, unknown> => ({ units });

interface World {
  study: TempStudy;
  store: NoteStore;
  clock: { value: Date };
  teacher: Teacher;
  queue: QuestionQueue;
  sessions: ReviewSessions;
  /** The views the window would have been asked for, as JSON, each time something changed. */
  seen: string[];
  writerPrompts: string[];
}

/** Three started Coding concepts, all due, each with a ready question; 60 minutes every day. */
async function setup(script: TeacherScript, started: readonly string[] = ["cd-05", "cd-09"], codeChecking?: CodeChecking): Promise<World> {
  const study = tempStudy();
  const clock = { value: noon(TODAY) };
  const store = await NoteStore.open(study.dir, study.db, () => clock.value);
  await writeFixtureNotes(study.dir, store);
  addSubject(study.db, "cd", "medium");
  setMinutes(study.db, sameMinutes(60));
  started.forEach((id, i) => {
    startConcept(study.db, id, addDays(TODAY, -30), { subject: "cd", position: i + 1, title: TITLES[id] as string });
    addQuestion(study.db, id, { hash: noteHash(study.dir, id) });
  });
  const writerPrompts: string[] = [];
  const writer = fakeQuery(async (ctx) => {
    writerPrompts.push(ctx.prompt);
    const id = Object.entries(TITLES).find(([, t]) => ctx.prompt.includes(`concept: "${t}"`))?.[0] ?? "cd-05";
    for (let tries = 0; tries < 2; tries++) {
      const r = await ctx.callTool({
        kind: "say what it is",
        stem: `A fresh question about ${id}?`,
        source: { type: "note", refs: [{ note: id, claim: "c1" }] },
        explanation: "The first option.",
        answer: {
          format: "pick",
          options: [
            { text: "What the note says", right: true, feedback: "Right." },
            { text: "The opposite of it", right: false, lure: "misconception", error: "Mixing the idea up.", feedback: "No." },
            { text: "Something unrelated", right: false, lure: "other", feedback: "No." },
          ],
        },
      });
      if (!r.isError) break;
    }
    return [resultOk()];
  });
  const queue = new QuestionQueue({ db: study.db, studyDir: study.dir, notes: store, clock: () => clock.value, call: { query: writer, tempRoot: study.dir }, concurrency: 1 });
  const t = teacher(script);
  const w: World = { study, store, clock, teacher: t, queue, sessions: undefined as unknown as ReviewSessions, seen: [], writerPrompts };
  w.sessions = new ReviewSessions({ db: study.db, studyDir: study.dir, queue, notes: store, call: { query: t.query, tempRoot: study.dir, ...(codeChecking === undefined ? {} : { codeChecking }) }, clock: () => clock.value, onChange: () => void w.seen.push(JSON.stringify(w.sessions.view())) });
  return w;
}

async function finish(w: World): Promise<void> {
  await w.sessions.idle();
  await w.queue.idle();
  w.study.dispose();
}

const quizOf = (v: ReviewView): Extract<ReviewView, { kind: "quiz" }> => {
  assert.equal(v.kind, "quiz", `expected the quiz, got ${v.kind}`);
  return v as Extract<ReviewView, { kind: "quiz" }>;
};

/** Misses every question of the quiz, ticks the rows named (with a note on each) and presses Continue. Returns the sitting's id and the view after Continue. */
async function toConversation(w: World, tick: readonly string[] = ["cd-05", "cd-09"]): Promise<{ sessionId: number; view: ReviewView }> {
  let view = enterReview(w.sessions);
  for (;;) {
    // A question out of date is written again when Review opens, so the quiz may first say "Writing question".
    if (view.kind === "writing") {
      await w.sessions.idle();
      view = w.sessions.view();
    }
    if (view.kind !== "quiz") break;
    view = w.sessions.submit(quizOf(view).question.answerId, { kind: "pick", choice: "o2" });
  }
  assert.equal(view.kind, "review");
  const sessionId = (view as Extract<ReviewView, { kind: "review" }>).sessionId;
  for (const id of tick) w.sessions.setTick(sessionId, id, true, `I do not get ${TITLES[id]}`);
  return { sessionId, view: w.sessions.continueReview(sessionId) };
}

const conversationOf = (v: ReviewView): Extract<ReviewView, { kind: "conversation" }>["conversation"] => {
  assert.equal(v.kind, "conversation", `expected the conversation, got ${v.kind}`);
  return (v as Extract<ReviewView, { kind: "conversation" }>).conversation;
};
const reteachViewOf = (v: ReviewView): Extract<ReviewView, { kind: "reteach" }>["reteach"] => {
  assert.equal(v.kind, "reteach", `expected the re-teach, got ${v.kind}`);
  return (v as Extract<ReviewView, { kind: "reteach" }>).reteach;
};

const CHOICE_SECOND: ProbeReply = { kind: "choice", optionId: "o2" };

// ---- The conversation ---------------------------------------------------------------------------

test("Continue with rows ticked starts the conversation: each turn is saved as it happens, the window never sees the key, and a restart resumes where it was", async () => {
  const w = await setup({ probe: (n) => (n === 1 ? choiceTurn() : n === 2 ? writtenTurn() : assessmentTurn()), reteach: () => reteachOut(), stream: true });
  try {
    const { sessionId, view } = await toConversation(w);
    assert.equal(conversationOf(view).now.state, "writing", "the first turn starts on the press, with nothing prepared before it");
    assert.deepEqual(conversationOf(view).ticked.map((t) => t.noteId), ["cd-05", "cd-09"]);
    await w.sessions.idle();

    // The first turn: saved, with its marks, a choice whose options are shuffled and carry no key.
    let c = conversationOf(w.sessions.view());
    assert.equal(c.now.state, "reply");
    assert.equal(c.turns.length, 1);
    const turn = c.turns[0];
    assert.match(turn?.explanation ?? "", /needs a sorted array \[1\]/);
    assert.deepEqual(turn?.marks, [{ n: 1, ref: { note: "cd-05", claim: "c1" } }]);
    assert.ok(turn?.citations["cd-05#c1"], "the passage is kept with the turn, for its pop-up");
    const shown = JSON.stringify(turn?.question);
    assert.ok(!shown.includes("idea") && !shown.includes('"right"'), "the window gets the words only, never the key or the idea behind a wrong option");
    assert.equal(turn?.question?.type, "choice");
    // The prompt carried the rows, the notes and the user's notes; nothing was said yet.
    const first = w.teacher.probePrompts[0] as string;
    assert.match(first, /TICKED ROW: Binary search \[concept cd-05\]/);
    assert.match(first, /I do not get Halving/);
    assert.match(first, /THE NOTE OF A TICKED CONCEPT: Binary search/);
    assert.match(first, /A NOTE A TICKED CONCEPT BUILDS ON: Array/);
    assert.match(first, /this is your first turn/);
    assert.match(first, /THE COURSE'S IDEAS THE USER HAS NOT LEARNED YET/, "the Teacher knows what is not taught yet");
    // The explanation was shown as it was written.
    const writing = w.seen.map((s) => JSON.parse(s) as ReviewView).flatMap((v) => (v.kind === "conversation" && v.conversation.now.state === "writing" ? [v.conversation.now.text] : []));
    assert.ok(writing.some((t) => t.startsWith("Binary search needs")), "the explanation so far reached the window");

    // The user answers (the second option, a wrong idea) with their thinking; that is saved, and the next turn is written from it.
    const stored = turnsOf(w.study.db, sessionId)[0];
    const wrongId = stored?.question?.type === "choice" ? stored.question.options.find((o) => !o.right)?.id : undefined;
    assert.ok(wrongId !== undefined);
    w.sessions.probeReply(sessionId, 1, { kind: "choice", optionId: wrongId }, "  I thought it was about the first item  ");
    await w.sessions.idle();
    assert.equal(turnsOf(w.study.db, sessionId)[0]?.thinking, "I thought it was about the first item");
    assert.match(w.teacher.probePrompts[1] as string, /The user picked: ".*" \(wrong\)\./);
    assert.match(w.teacher.probePrompts[1] as string, /The user's own thinking: I thought it was about the first item/);
    assert.match(w.teacher.probePrompts[1] as string, /the idea: (Thinks order only matters at the ends\.|Mixes up sorted with unique\.)/);
    c = conversationOf(w.sessions.view());
    assert.equal(c.turns.length, 2);
    assert.equal(c.turns[1]?.question?.type, "written");

    // The app is started again: a new sessions object on the same database shows the saved turn, waiting for the user.
    const again = new ReviewSessions({ db: w.study.db, studyDir: w.study.dir, queue: w.queue, notes: w.store, call: { query: w.teacher.query, tempRoot: w.study.dir }, clock: () => w.clock.value });
    const opened = conversationOf(enterReview(again));
    assert.equal(opened.now.state, "reply");
    assert.equal(opened.turns.length, 2);
    // An answer that does not fit the question is refused; a good one is kept once.
    again.probeReply(sessionId, 2, { kind: "choice", optionId: "o1" }, "");
    assert.equal(turnsOf(w.study.db, sessionId)[1]?.reply, null, "a choice does not answer a written question");
    again.probeReply(sessionId, 2, { kind: "written", text: "It looks at the middle and drops half." }, "");
    await again.idle();
    again.probeReply(sessionId, 2, { kind: "written", text: "Changed my mind." }, "");
    assert.equal((turnsOf(w.study.db, sessionId)[1]?.reply as { text: string }).text, "It looks at the middle and drops half.", "an answer is kept once");
    // The third call ended the conversation with its assessment and went on to the re-teach.
    assert.equal(w.teacher.probePrompts.length, 3);
    const reteach = reteachViewOf(again.view());
    assert.equal(reteach.state, "reading");
    // Each unit of the re-teach names the model that wrote it, from the author recorded with it.
    assert.ok(reteach.state === "reading" && reteach.units.every((u) => u.byline.by === "model" && u.byline.model === "claude-opus-5-5"));
    assert.match(w.teacher.probePrompts[2] as string, /The user wrote: It looks at the middle and drops half\./);
  } finally {
    await finish(w);
  }
});

test("no limit on the turns: a conversation goes on for as many as the Teacher asks, and a turn with no question ends with Go on", async () => {
  const w = await setup({ probe: (n) => (n === 1 ? goOnTurn() : n <= 8 ? writtenTurn() : assessmentTurn()), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    assert.equal(conversationOf(w.sessions.view()).turns[0]?.question, null);
    w.sessions.probeReply(sessionId, 1, { kind: "go_on" }, "");
    for (let n = 2; n <= 8; n++) {
      await w.sessions.idle();
      assert.equal(conversationOf(w.sessions.view()).now.state, "reply", `turn ${n} waits`);
      w.sessions.probeReply(sessionId, n, n % 2 === 0 ? { kind: "idk" } : { kind: "written", text: `Try ${n}` }, "");
    }
    await w.sessions.idle();
    assert.equal(turnsOf(w.study.db, sessionId).length, 8);
    assert.equal(w.teacher.probePrompts.length, 9, "the ninth call gave the assessment");
    assert.match(w.teacher.probePrompts[8] as string, /The user pressed "I don't know"\./);
    assert.equal(reteachViewOf(w.sessions.view()).state, "reading");
  } finally {
    await finish(w);
  }
});

// ---- A choice answered in the user's own words ("Other…") -----------------------------------------

const STORED_CHOICE: StoredQuestion = {
  type: "choice",
  question: "Why must the array be sorted?",
  options: [
    { id: "o1", text: "The middle item tells you which half to keep", right: true, idea: "Sees that order makes throwing half away safe." },
    { id: "o2", text: "So that the first item is the smallest", right: false, idea: "Thinks order only matters at the ends." },
  ],
};
const STORED_WRITTEN: StoredQuestion = { type: "written", question: "What does one step do?" };

test("a choice takes one of its options or the user's own words; a written question takes words only; an empty Other answer is refused", () => {
  assert.ok(replyFits(STORED_CHOICE, { kind: "choice", optionId: "o2" }));
  assert.ok(replyFits(STORED_CHOICE, { kind: "other", text: "Because the halves must be ordered." }));
  assert.ok(!replyFits(STORED_CHOICE, { kind: "other", text: "   " }), "no words, no answer");
  assert.ok(!replyFits(STORED_CHOICE, { kind: "other" }));
  assert.ok(!replyFits(STORED_CHOICE, { kind: "choice", optionId: "o9" }));
  assert.ok(replyFits(STORED_CHOICE, { kind: "idk" }));
  assert.ok(!replyFits(STORED_WRITTEN, { kind: "other", text: "x" }), "Other belongs to a choice");
  assert.ok(replyFits(STORED_WRITTEN, { kind: "written", text: "x" }));
  assert.ok(!replyFits(null, { kind: "other", text: "x" }));
});

const storedTurn = (question: StoredQuestion | null, reply: ProbeReply | null): StoredTurn => ({ id: 1, sessionId: 1, number: 1, explanation: "Sorted arrays [1].", marks: [], citations: {}, noteTitles: {}, question, reply, thinking: "" });

test("an Other answer is told to the Teacher as the user's own words, with the options still listed and none picked; the older replies read as before", () => {
  const other = turnSection(storedTurn(STORED_CHOICE, { kind: "other", text: "  Because each half must be ordered.  " }));
  assert.match(other, /Your question \(choice\): Why must the array be sorted\?/);
  assert.match(other, /- So that the first item is the smallest \(wrong; the idea: Thinks order only matters at the ends\.\)/, "the options stay, so the Teacher sees none was picked");
  assert.match(other, /The user picked none of your options and gave their own answer, in their own words: Because each half must be ordered\./);
  assert.doesNotMatch(other, /The user picked: /);
  assert.match(turnSection(storedTurn(STORED_CHOICE, { kind: "choice", optionId: "o2" })), /The user picked: "So that the first item is the smallest" \(wrong\)\./);
  assert.match(turnSection(storedTurn(STORED_WRITTEN, { kind: "written", text: "It halves." })), /The user wrote: It halves\./);
});

test("the Teacher may not write an Other option of its own: the app adds the row", () => {
  const ctx = { ...checkContext(), notes: new Map() as unknown as ConversationContext["notes"] };
  const turn = choiceTurn({ citations: [], next: { type: "choice", question: "Q?", options: [{ text: "Other…", right: true, idea: "x" }, { text: "Another thing", right: false, idea: "y" }] } });
  const problems = checkTurn(turn as unknown as Parameters<typeof checkTurn>[0], ctx, "turn");
  assert.ok(problems.some((p) => /do not write "Other…"/.test(p)), problems.join("; "));
});

test("both briefs make a choice the usual question, name the app's Other row, and keep written questions for where options would give the answer away", () => {
  for (const brief of [PROBE_BRIEF, PRACTICE_PROBE_BRIEF]) {
    assert.match(brief, /This is the usual kind: ask it unless options would give the answer away/);
    assert.match(brief, /the app adds two rows after your options, "Other…"/);
    assert.match(brief, /Use it only where listing options would give the answer away/);
  }
});

test("an Other answer is saved, replayed in the window with its question's options, and told to the Teacher; replies saved before still replay", async () => {
  const w = await setup({ probe: (n) => (n <= 2 ? choiceTurn() : assessmentTurn()), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    // An ordinary choice is kept in the shape it always had, so a conversation saved before "Other…" reads the same.
    w.sessions.probeReply(sessionId, 1, { kind: "choice", optionId: "o1" }, "");
    assert.equal((w.study.db.prepare("SELECT reply FROM probe_turns WHERE session_id = ? AND number = 1").get(sessionId) as { reply: string }).reply, '{"kind":"choice","optionId":"o1"}');
    await w.sessions.idle();
    assert.equal(conversationOf(w.sessions.view()).turns.length, 2);
    w.sessions.probeReply(sessionId, 2, { kind: "other", text: "   " }, "");
    assert.equal(turnsOf(w.study.db, sessionId)[1]?.reply, null, "an Other answer with no words is not kept");
    const turns = conversationOf(w.sessions.probeReply(sessionId, 2, { kind: "other", text: "Because the halves have to be in order." }, "I was not sure")).turns;
    await w.sessions.idle();
    assert.deepEqual(turns[1]?.reply, { kind: "other", text: "Because the halves have to be in order." });
    assert.equal(turns[1]?.question?.type, "choice", "the question keeps its options beside the answer");
    assert.equal(turns[1]?.thinking, "I was not sure");
    const last = w.teacher.probePrompts.at(-1) as string;
    assert.match(last, /The user picked none of your options and gave their own answer, in their own words: Because the halves have to be in order\./);
    assert.match(last, /The user picked: ".*" \((the right one|wrong)\)\./, "the older choice reply still reads as before");
  } finally {
    await finish(w);
  }
});

// ---- The assessment's checks ----------------------------------------------------------------------

/** The context the checks read: two ticked rows, a note each, and the concepts a cause may name. */
function checkContext(): Pick<ConversationContext, "rows" | "notes" | "causeIds"> {
  return {
    rows: [
      { noteId: "cd-05", title: "Binary search", note: "", answers: [] },
      { noteId: "cd-09", title: "Halving", note: "", answers: [] },
    ],
    notes: new Map(),
    causeIds: new Set(["cd-05", "cd-09", "cd-01"]),
  };
}
const asCause = (over: Record<string, unknown> = {}) => cause(over) as unknown as Parameters<typeof checkCauses>[0][number];

test("an assessment is checked: every ticked row under exactly one cause, and each cause's concept one a cause may name", () => {
  const ctx = checkContext();
  assert.deepEqual(checkCauses([asCause()], ctx), []);
  assert.deepEqual(checkCauses([asCause({ note: "cd-01", covers: ["cd-05"] }), asCause({ note: "cd-09", covers: ["cd-09"] })], ctx), [], "a prerequisite may be the cause");

  const missing = checkCauses([asCause({ covers: ["cd-05"] })], ctx);
  assert.equal(missing.length, 1);
  assert.match(missing[0] as string, /ticked concept cd-09 is in no cause's covers/);
  const twice = checkCauses([asCause({ covers: ["cd-05", "cd-09"] }), asCause({ note: "cd-01", covers: ["cd-09"] })], ctx);
  assert.match(twice.join("\n"), /cd-09 is in the covers of 2 causes/);
  const stranger = checkCauses([asCause({ note: "cd-77" })], ctx);
  assert.match(stranger.join("\n"), /cd-77 is not a ticked concept, a prerequisite of one, or a concept linked to one that has a note/);
  const notTicked = checkCauses([asCause({ covers: ["cd-05", "cd-09", "cd-01"] })], ctx);
  assert.match(notTicked.join("\n"), /cd-01 is not a ticked concept/);
  const same = checkCauses([asCause({ covers: ["cd-05"] }), asCause({ covers: ["cd-09"] })], ctx);
  assert.match(same.join("\n"), /cd-05 is the concept of two causes/);
});

test("a turn is checked: one right option, an idea behind each wrong one, citations that name a usable claim, and the assessment now after Teach me now", () => {
  const notes = new Map([["cd-05", { id: "cd-05", title: "Binary search", subject: "Coding", terms: [], prerequisites: [], body: "", sources: [], claims: { claims: [{ id: "c1", basis: { kind: "computed", detail: "x" }, status: "cited" }, { id: "c3", basis: { kind: "computed", detail: "x" }, status: "disputed" }] } }]]);
  const ctx = { ...checkContext(), notes: notes as unknown as ConversationContext["notes"] };
  const parse = (v: Record<string, unknown>) => v as unknown as Parameters<typeof checkTurn>[0];
  assert.deepEqual(checkTurn(parse(choiceTurn()), ctx, "turn"), []);
  const bad = parse(
    choiceTurn({
      citations: [{ number: 1, note: "cd-05", claim: "c3" }, { number: 1, note: "cd-05", claim: "c1" }, { number: 2, note: "cd-99", claim: "c1" }],
      next: { type: "choice", question: "q", options: [{ text: "A", right: true, idea: "" }, { text: "a.", right: false, idea: "" }, { text: "I don't know", right: true, idea: "x" }] },
    }),
  );
  const problems = checkTurn(bad, ctx, "turn").join("\n");
  assert.match(problems, /claim c3 of note cd-05 is not usable/);
  assert.match(problems, /number 1 is used twice/);
  assert.match(problems, /note cd-99 is not one of the notes you were given/);
  assert.match(problems, /exactly one right option, found 2/);
  assert.match(problems, /must name the one wrong idea/);
  assert.match(problems, /two options look the same/);
  assert.match(problems, /do not write "I don't know"/);
  assert.match(checkTurn(parse(writtenTurn()), ctx, "assess").join("\n"), /give the assessment now/);
  assert.match(checkTurn(parse({ explanation: "", citations: [], next: { type: "go_on" } }), ctx, "turn").join("\n"), /must have an explanation/);
  assert.deepEqual(checkTurn(parse({ ...writtenTurn(), explanation: "Look at arr[1] and x = [1]." }), ctx, "turn"), [], "an index in code is not taken for a citation mark");
});

test("a turn or a re-teach that needs an idea not learned yet is sent back; an assessment names none, and a cause's own concept may be taught", () => {
  const ideas = { about: ["cd-05"], learned: [{ id: "cd-01", title: "Array" }], unlearned: [{ id: "cd-07", title: "Bit tricks" }] };
  const ctx = { ...checkContext(), notes: new Map() as ConversationContext["notes"], ideas };
  const turn = (alsoUses?: string[]): string => checkTurn({ ...writtenTurn(), citations: [], alsoUses } as unknown as Parameters<typeof checkTurn>[0], ctx, "turn").join("\n");
  assert.equal(turn(["cd-01"]), "");
  assert.match(turn(["cd-07"]), /the turn needs "Bit tricks" \(cd-07\), which the user has not learned yet/);
  assert.match(turn(), /name, by id/);
  const assessment = { explanation: "", citations: [], next: { type: "assessment", causes: [asCause({ covers: ["cd-05", "cd-09"] })] } };
  assert.doesNotMatch(checkTurn(assessment as unknown as Parameters<typeof checkTurn>[0], ctx, "assess").join("\n"), /alsoUses/);

  const reteach = (cause: string): string => checkReteach({ units: [], alsoUses: ["cd-07"] } as unknown as Parameters<typeof checkReteach>[0], { causes: [{ noteId: cause }], notes: new Map(), ideas } as unknown as Parameters<typeof checkReteach>[1]).join("\n");
  assert.match(reteach("cd-05"), /the re-teach needs "Bit tricks"/);
  assert.doesNotMatch(reteach("cd-07"), /alsoUses/);
});

test("a refused assessment goes back to the Teacher once with each problem; its second try is kept", async () => {
  const w = await setup({
    probe: () => [assessmentTurn([cause({ covers: ["cd-05"] })]), assessmentTurn()],
    reteach: () => reteachOut(),
  });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    // The first answer left cd-09 out; the call layer's rewrite asks again with the problem, and the fake gives a good one the second time.
    assert.equal(w.teacher.probePrompts.length, 1, "one call, with a rewrite inside it");
    assert.equal(assessmentOf(w.study.db, sessionId).length, 1);
    assert.deepEqual(assessmentOf(w.study.db, sessionId)[0]?.covers, ["cd-05", "cd-09"]);
  } finally {
    await finish(w);
  }
});

// ---- The assessment is kept and read -----------------------------------------------------------------------

test("assessments are kept for good, and a later conversation, the question writer and the out-of-date check read them", async () => {
  const w = await setup({ probe: () => assessmentTurn(), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    const kept = assessmentOf(w.study.db, sessionId);
    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.title, "Binary search");
    // Both the cause's concept and the ticked concept it covers find it; the text carries what was found.
    assert.equal(assessmentsAbout(w.study.db, "cd-09").length, 1);
    const latest = latestAssessment(w.study.db, "cd-09");
    assert.equal(latest?.date, TODAY);
    assert.match(latest?.text ?? "", /Cause in "Binary search"/);
    assert.match(latest?.text ?? "", /Does not see why the order of the array matters/);
    assert.match(latest?.text ?? "", /Thinks sorted only means the first item is smallest/);
    assert.equal(latestAssessment(w.study.db, "cd-01"), undefined);

    // A question waiting before the conversation was written without it: it was replaced and written again, now with it.
    await w.queue.idle();
    assert.ok(w.writerPrompts.some((p) => /What the last conversation on this concept found \(2026-12-15\)/.test(p) && /Does not see why the order/.test(p)), "the question writer read the assessment");
    // A stored question that never read the newest assessment is out of date at the next opening.
    const q = currentReviewQuestion(w.study.db, "cd-09");
    assert.ok(q !== undefined);
    assert.deepEqual(outOfDateQuestions(w.study.db, w.study.dir, ["cd-09"]), []);
    w.study.db.prepare("UPDATE review_questions SET input = ? WHERE id = ?").run(JSON.stringify({ ...q.input, assessment: undefined }), q.id);
    assert.deepEqual(outOfDateQuestions(w.study.db, w.study.dir, ["cd-09"]).map((o) => o.reason), ["new_assessment"]);
  } finally {
    await finish(w);
  }
});

test("a repeated miss is taught another way: the conversation and the re-teach read the earlier assessments, the lesson's line and the earlier re-teach", async () => {
  const w = await setup({ probe: () => assessmentTurn([cause({ covers: ["cd-05"] })]), reteach: () => reteachOut() });
  try {
    // An earlier sitting's conversation on cd-05, and the re-teach that followed it.
    w.study.db.prepare("INSERT INTO review_sessions (id, study_day, began_at, step, queue, ended_at, ended_how) VALUES (1, ?, 'x', 'ended', '[]', 'x', 'continued')").run(addDays(TODAY, -5));
    w.study.db
      .prepare(
        "INSERT INTO probe_assessments (session_id, study_day, written_at, author, cause, note_id, title, knows, breaks, misconceptions, build_from, covers) VALUES (1, ?, 'x', '{}', 1, 'cd-05', 'Binary search', 'It searches.', 'Cannot say why halving works.', '[\"Halving loses items.\"]', 'Cutting a cake.', '[\"cd-05\"]')",
      )
      .run(addDays(TODAY, -5));
    const earlierUnit = { noteId: "cd-05", title: "Binary search", covers: ["cd-05"], assessmentId: 1, lesson: { conceptId: "cd-05", conceptTitle: "Binary search", subject: "Coding", win: "Old win.", goalLine: null, taught: "Told as cutting a cake in half.", blocks: [{ kind: "text", text: "Cut the cake in half again and again.", source: { type: "beyond" } }], citations: {} } };
    w.study.db.prepare("INSERT INTO reteaches (session_id, study_day, written_at, author, units, state, finished_at, finished_study_day) VALUES (1, ?, 'x', '{}', ?, 'finished', 'x', ?)").run(addDays(TODAY, -5), JSON.stringify([earlierUnit]), addDays(TODAY, -5));
    w.study.db
      .prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, finished_study_day) VALUES ('cd-05', 'h', 'x', ?, '{}', ?, 'finished', ?)")
      .run(addDays(TODAY, -30), JSON.stringify({ taught: "Told as guessing a number." }), addDays(TODAY, -30));

    await toConversation(w, ["cd-05"]);
    await w.sessions.idle();
    const probe = w.teacher.probePrompts[0] as string;
    assert.match(probe, /How its lesson taught it: Told as guessing a number\./);
    assert.match(probe, /An earlier conversation \(2026-12-10\) found: Cause in "Binary search"\. What the user knew: It searches\./);
    assert.match(probe, /An earlier re-teach \(2026-12-10\) taught it like this: Told as cutting a cake in half\./);
    assert.doesNotMatch(probe, /Cut the cake in half again and again/, "the conversation reads how it was taught, not the whole re-teach");
    // The re-teach reads the earlier re-teach itself.
    assert.match(w.teacher.reteachPrompts[0] as string, /An earlier re-teach \(2026-12-10\), in full:[\s\S]*Cut the cake in half again and again\./);
  } finally {
    await finish(w);
  }
});

// ---- The re-teach ----------------------------------------------------------------------------------------------

test("a re-teach is written once at the end, one unit for each cause, in the lesson format; it opens where the user stopped, and Finish closes the rows it covers", async () => {
  const w = await setup({
    probe: () => assessmentTurn([cause({ note: "cd-01", covers: ["cd-05"] }), cause({ note: "cd-09", covers: ["cd-09"] })]),
    reteach: () => reteachOut([unit({ cause: 2, win: "You will be able to halve a range." }), unit({ cause: 1 })]),
  });
  try {
    const { sessionId, view } = await toConversation(w);
    assert.equal(conversationOf(view).now.state, "writing");
    await w.sessions.idle();
    const r = reteachViewOf(w.sessions.view());
    assert.equal(r.state, "reading");
    if (r.state !== "reading") return;
    assert.equal(w.teacher.reteachPrompts.length, 1, "written once, in one call");
    // The units are in the order the Teacher gave: the one for cause 2 first. Each is a lesson on its cause's concept.
    assert.deepEqual(r.units.map((u) => u.noteId), ["cd-09", "cd-01"]);
    assert.deepEqual(r.units.map((u) => u.covers.map((c) => c.noteId)), [["cd-09"], ["cd-05"]]);
    assert.equal(r.units[0]?.lesson.conceptTitle, "Halving");
    assert.equal(r.units[0]?.lesson.blocks.some((b) => b.kind === "question"), true, "a practice question is allowed");
    assert.ok(r.units[1]?.lesson.citations["cd-05#c1"], "citations are kept with the unit, as in a lesson");
    assert.match(w.teacher.reteachPrompts[0] as string, /CAUSE 1: Array \[concept cd-01\]/);
    assert.match(w.teacher.reteachPrompts[0] as string, /CAUSE 2: Halving \[concept cd-09\]/);
    assert.match(w.teacher.reteachPrompts[0] as string, /THE NOTE OF A CAUSE'S CONCEPT: Array/);

    // The user reads the first unit, answers its practice question, and leaves; it opens where they stopped.
    const stopped = { 0: { q1: { kind: "pick", choice: "o1" } } } as const;
    w.sessions.saveReteachProgress(r.reteachId, 1, stopped as never);
    const tomorrow = addDays(TODAY, 1);
    const again = new ReviewSessions({ db: w.study.db, studyDir: w.study.dir, queue: w.queue, notes: w.store, clock: () => new Date(tomorrow + "T04:01:00") });
    const day = again.overview();
    assert.equal(day.studyDay, tomorrow);
    assert.equal(day.active?.studyDay, TODAY);
    assert.equal(day.active?.number, 2);
    assert.equal(day.active?.total, 2);
    const back = reteachViewOf(again.resume(sessionId));
    assert.ok(back.state === "reading" && back.unitAt === 1 && back.answers[0]?.["q1"]?.kind === "pick");
    w.sessions.saveReteachProgress(r.reteachId, 1, { 0: { q1: { kind: "pick", choice: "o9" } } } as never);
    assert.equal((reteachOf(w.study.db, sessionId)?.answers[0] as Record<string, { choice: string }>)["q1"]?.choice, "o1", "an answer given stays; one that does not fit its question is dropped");

    // Nothing is closed until Finish.
    assert.deepEqual(openDifficulties(w.study.db).map((d) => d.noteId).sort(), ["cd-05", "cd-09"]);
    const done = w.sessions.finishReteach(r.reteachId);
    assert.equal(done.kind, "end");
    assert.deepEqual(openDifficulties(w.study.db), [], "the misses it covers are closed");
    const how = w.study.db.prepare("SELECT DISTINCT resolved_how FROM review_rows WHERE note_id IN ('cd-05', 'cd-09')").all() as { resolved_how: string }[];
    assert.deepEqual(how.map((h) => h.resolved_how), ["reteach"]);
    assert.equal(w.study.db.prepare("SELECT step, ended_how FROM review_sessions WHERE id = ?").get(sessionId)?.["step"], "ended");
    assert.equal((done as Extract<ReviewView, { kind: "end" }>).end.reteach?.units, 2);
    assert.equal(reteachOf(w.study.db, sessionId)?.state, "finished");
    // Finishing again changes nothing.
    assert.equal(w.sessions.finishReteach(r.reteachId).kind, "end");
  } finally {
    await finish(w);
  }
});

test("a re-teach with a unit missing for a cause, or a made-up cause, is refused and written again", async () => {
  const w = await setup({
    probe: () => assessmentTurn([cause({ note: "cd-01", covers: ["cd-05"] }), cause({ note: "cd-09", covers: ["cd-09"] })]),
    reteach: () => [reteachOut([unit({ cause: 1 }), unit({ cause: 5 })]), reteachOut([unit({ cause: 1 }), unit({ cause: 2 })])],
  });
  try {
    await toConversation(w);
    await w.sessions.idle();
    // The first answer is refused inside the one call; its rewrite is the one kept.
    assert.equal(w.teacher.reteachPrompts.length, 1);
    const r = reteachViewOf(w.sessions.view());
    assert.equal(r.state === "reading" && r.units.length, 2);
  } finally {
    await finish(w);
  }
});

// ---- Outages -------------------------------------------------------------------------------------------------------

test("a call that fails for a reason retrying will not fix stops the step with a notice and keeps what was done; the conversation resumes where it was saved", async () => {
  let signedOut = false;
  const w = await setup({ probe: (n) => (signedOut ? "signed_out" : n === 1 ? choiceTurn() : assessmentTurn()), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    signedOut = true;
    w.sessions.probeReply(sessionId, 1, CHOICE_SECOND, "");
    await w.sessions.idle();
    // The step stopped; the answer and the turn before it are saved; the notice says why.
    const stopped = conversationOf(w.sessions.view());
    assert.equal(stopped.now.state, "stopped");
    assert.match(stopped.now.state === "stopped" ? stopped.now.notice : "", /Claude is signed out\..*Your conversation is saved\./);
    assert.equal(turnsOf(w.study.db, sessionId).length, 1);
    assert.deepEqual(turnsOf(w.study.db, sessionId)[0]?.reply, CHOICE_SECOND);
    assert.equal(w.teacher.probePrompts.length, 2, "a sign-in problem is not tried again by itself");
    // Home shows Continue, and says a conversation waits.
    const home = homeReview({ db: w.study.db, studyDir: w.study.dir, clock: () => w.clock.value, queue: w.queue });
    assert.equal(home.active?.step, "conversation");
    assert.equal(home.active?.concepts, 2);
    assert.equal(w.sessions.overview().active?.state, "stopped");

    // After a restart (nothing in memory) it waits as paused; the user takes it up again once Claude is back.
    const again = new ReviewSessions({ db: w.study.db, studyDir: w.study.dir, queue: w.queue, notes: w.store, call: { query: w.teacher.query, tempRoot: w.study.dir }, clock: () => w.clock.value });
    assert.equal(conversationOf(enterReview(again)).now.state, "paused");
    assert.equal(w.teacher.probePrompts.length, 2, "opening Review starts no call by itself");
    signedOut = false;
    again.probeContinue(sessionId);
    await again.idle();
    assert.equal(turnsOf(w.study.db, sessionId).length, 1, "the assessment ended it: no further turn");
    assert.equal(reteachViewOf(again.view()).state, "reading");
  } finally {
    await finish(w);
  }
});

test("a finished conversation is kept: when the re-teach cannot be written the next Review resumes at Write my re-teach without redoing the conversation", async () => {
  let signedOut = true;
  const w = await setup({ probe: () => assessmentTurn(), reteach: () => (signedOut ? "signed_out" : reteachOut()) });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    assert.equal(assessmentOf(w.study.db, sessionId).length, 1, "the conversation ended and its assessment is kept");
    const stopped = reteachViewOf(w.sessions.view());
    assert.equal(stopped.state, "write");
    assert.match(stopped.state === "write" ? (stopped.notice ?? "") : "", /Claude is signed out\..*Your conversation is saved\./);
    assert.equal(homeReview({ db: w.study.db, studyDir: w.study.dir, clock: () => w.clock.value, queue: w.queue }).active?.state, "write");

    // A restart, then Claude is back: Write my re-teach writes it, and the Teacher is not asked for the conversation again.
    const again = new ReviewSessions({ db: w.study.db, studyDir: w.study.dir, queue: w.queue, notes: w.store, call: { query: w.teacher.query, tempRoot: w.study.dir }, clock: () => w.clock.value });
    assert.deepEqual(reteachViewOf(enterReview(again)), { state: "write", notice: null });
    signedOut = false;
    assert.equal(reteachViewOf(again.writeReteach(sessionId)).state, "writing");
    await again.idle();
    assert.equal(reteachViewOf(again.view()).state, "reading");
    assert.equal(w.teacher.probePrompts.length, 1, "the conversation was not redone");
    assert.equal(w.teacher.reteachPrompts.length, 2);
    assert.equal(homeReview({ db: w.study.db, studyDir: w.study.dir, clock: () => w.clock.value, queue: w.queue }).active?.state, "reading");
    // Asking again once it is written writes nothing more.
    again.writeReteach(sessionId);
    await again.idle();
    assert.equal(w.teacher.reteachPrompts.length, 2);
  } finally {
    await finish(w);
  }
});

test("a dropped connection retries a turn once by itself; a second failure stops it, and a refusal is not retried", async () => {
  const w = await setup({ probe: (n) => (n === 1 ? "dropped" : choiceTurn()), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    assert.equal(w.teacher.probePrompts.length, 2, "the dropped turn was started once more");
    assert.equal(conversationOf(w.sessions.view()).turns.length, 1);
    assert.equal(turnsOf(w.study.db, sessionId)[0]?.number, 1);
  } finally {
    await finish(w);
  }
  const twice = await setup({ probe: () => "dropped" });
  try {
    await toConversation(twice);
    await twice.sessions.idle();
    assert.equal(twice.teacher.probePrompts.length, 2, "one retry and no more");
    const stopped = conversationOf(twice.sessions.view());
    assert.equal(stopped.now.state, "stopped");
    assert.match(stopped.now.state === "stopped" ? stopped.now.notice : "", /could not be written|Your conversation is saved/);
  } finally {
    await finish(twice);
  }
});

test("a turn the Teacher cannot get past the checks stops the conversation with a notice, and is not asked again by itself", async () => {
  const bad = choiceTurn({ next: { type: "choice", question: "q", options: [{ text: "A", right: true, idea: "i" }, { text: "B", right: true, idea: "i" }] } });
  const w = await setup({ probe: () => bad });
  try {
    await toConversation(w);
    await w.sessions.idle();
    assert.equal(w.teacher.probePrompts.length, 1, "one call: a refused turn is rewritten inside it, and then it stops");
    const c = conversationOf(w.sessions.view());
    assert.equal(c.now.state, "stopped");
    assert.match(c.now.state === "stopped" ? c.now.notice : "", /did not pass the app's checks, even after a rewrite\. Your conversation is saved\./);
    assert.equal(c.turns.length, 0);
  } finally {
    await finish(w);
  }
});

test("a stopped step can be left for now: the sitting ends, the ticked rows stay open for the next review screen, and nothing else can be left", async () => {
  let signedOut = false;
  const w = await setup({ probe: (n) => (signedOut ? "signed_out" : n === 1 ? choiceTurn() : assessmentTurn()), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    // Nothing has stopped: leaving does nothing.
    assert.equal(w.sessions.leaveConversation(sessionId).kind, "conversation");
    signedOut = true;
    w.sessions.probeReply(sessionId, 1, CHOICE_SECOND, "");
    await w.sessions.idle();
    assert.equal(conversationOf(w.sessions.view()).now.state, "stopped");
    const left = w.sessions.leaveConversation(sessionId);
    assert.equal(left.kind, "end");
    assert.equal(w.study.db.prepare("SELECT step, ended_how FROM review_sessions WHERE id = ?").get(sessionId)?.["ended_how"], "conversation_skipped");
    assert.deepEqual(openDifficulties(w.study.db).map((d) => d.noteId).sort(), ["cd-05", "cd-09"], "nothing was closed");
    assert.equal(homeReview({ db: w.study.db, studyDir: w.study.dir, clock: () => w.clock.value, queue: w.queue }).active, null);
    // Their rows come back ticked, with their notes, on the next review screen.
    w.clock.value = noon(addDays(TODAY, 1));
    let view = enterReview(w.sessions);
    for (;;) {
      if (view.kind === "writing") {
        await w.sessions.idle();
        view = w.sessions.view();
      }
      if (view.kind !== "quiz") break;
      view = w.sessions.skip(quizOf(view).question.answerId).view;
    }
    assert.equal(view.kind, "review");
    if (view.kind === "review") assert.deepEqual(view.screen.carried.map((r) => [r.noteId, r.ticked, r.note]), [["cd-05", true, "I do not get Binary search"], ["cd-09", true, "I do not get Halving"]]);
  } finally {
    await finish(w);
  }
  // A re-teach that is written is kept until finished: it cannot be left.
  const kept = await setup({ probe: () => assessmentTurn(), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(kept);
    await kept.sessions.idle();
    assert.equal(kept.sessions.leaveConversation(sessionId).kind, "reteach");
    assert.equal(reteachOf(kept.study.db, sessionId)?.state, "written");
  } finally {
    await finish(kept);
  }
});

// ---- Teach me now ----------------------------------------------------------------------------------------------------------

test("Teach me now ends the conversation, writes the assessment from what was found so far and then the re-teach; a turn being written is thrown away", async () => {
  let release: () => void = () => undefined;
  const hold = new Promise<void>((resolve) => (release = resolve));
  const w = await setup({
    probe: async (n, prompt) => {
      if (prompt.includes("Teach me now")) return assessmentTurn();
      if (n > 1) await hold;
      return choiceTurn();
    },
    reteach: () => reteachOut(),
  });
  try {
    const { sessionId } = await toConversation(w);
    await w.sessions.idle();
    assert.equal(conversationOf(w.sessions.view()).turns.length, 1);
    // The user answers, and while the Teacher writes the next turn they press Teach me now.
    w.sessions.probeReply(sessionId, 1, CHOICE_SECOND, "");
    assert.equal(conversationOf(w.sessions.view()).now.state, "writing");
    const view = w.sessions.teachMeNow(sessionId);
    assert.equal(reteachViewOf(view).state, "writing");
    release();
    await w.sessions.idle();
    assert.equal(reteachViewOf(w.sessions.view()).state, "reading");
    assert.equal(assessmentOf(w.study.db, sessionId).length, 1, "the assessment was written from what was found so far");
    assert.match(w.teacher.probePrompts.at(-1) as string, /The user pressed "Teach me now", so the conversation ends\./);
    const row = w.study.db.prepare("SELECT conversation_end FROM review_sessions WHERE id = ?").get(sessionId) as { conversation_end: string };
    assert.equal(row.conversation_end, "teach_me_now");
    assert.equal(turnsOf(w.study.db, sessionId).length, 1, "the turn that came back after the press was thrown away");
    assert.equal((w.study.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'probe_turn_discarded'").get() as { n: number }).n, 1);
  } finally {
    await finish(w);
  }
});

test("Teach me now before any turn is answered still writes the assessment and the re-teach", async () => {
  const w = await setup({ probe: () => assessmentTurn(), reteach: () => reteachOut() });
  try {
    const { sessionId } = await toConversation(w);
    w.sessions.teachMeNow(sessionId);
    await w.sessions.idle();
    assert.equal(reteachViewOf(w.sessions.view()).state, "reading");
    assert.match(w.teacher.reteachPrompts[0] as string, /pressed "Teach me now" before any turn was answered/);
    // The conversation and the re-teach each ran once: a stray turn that came back after the press was dropped.
    assert.equal(assessmentOf(w.study.db, sessionId).length, 1);
    assert.equal(w.study.db.prepare("SELECT COUNT(*) AS n FROM reteaches").get()?.["n"], 1);
  } finally {
    await finish(w);
  }
});

// ---- RD-20: help stays help --------------------------------------------------------------------------------------------------

test("a concept shown on a review screen today as a carried row has its quiz question cut today, and stays due for the next morning", async () => {
  const w = await setup({}, ["cd-05", "cd-09", "cd-01"]);
  try {
    // cd-01 was missed two days ago and never seen on a screen. Today its question is skipped, so the screen shows its carried row.
    ask(w.study.db, "cd-01", addDays(TODAY, -2), "miss");
    assert.deepEqual([...taughtToday(w.study.db, TODAY)], []);
    let view = enterReview(w.sessions);
    for (;;) {
      if (view.kind === "writing") {
        await w.sessions.idle();
        view = w.sessions.view();
      }
      if (view.kind !== "quiz") break;
      view = quizOf(view).question.noteId === "cd-01" ? w.sessions.skip(quizOf(view).question.answerId).view : w.sessions.submit(quizOf(view).question.answerId, { kind: "pick", choice: "o1" });
    }
    assert.equal(view.kind, "review");
    if (view.kind !== "review") return;
    assert.deepEqual(view.screen.carried.map((r) => r.noteId), ["cd-01"]);
    assert.ok(taughtToday(w.study.db, TODAY).has("cd-01"), "the carried row's concept was shown today");
    // A second visit that day does not ask it either.
    const plan = dayPlanFor({ db: w.study.db, studyDir: w.study.dir, clock: () => w.clock.value }, TODAY);
    assert.ok(plan.ready && !plan.plan.order.includes("cd-01"));
    // Tomorrow it is asked again: it is still due.
    const tomorrow = dayPlanFor({ db: w.study.db, studyDir: w.study.dir, clock: () => noon(addDays(TODAY, 1)) }, addDays(TODAY, 1));
    assert.ok(tomorrow.ready && tomorrow.plan.order.includes("cd-01"));
  } finally {
    await finish(w);
  }
});

test("a re-teach's cause and the concepts it covers are cut from today's quiz once it is written", async () => {
  const w = await setup({ probe: () => assessmentTurn([cause({ note: "cd-01", covers: ["cd-05", "cd-09"] })]), reteach: () => reteachOut([unit({ cause: 1 })]) }, ["cd-01", "cd-05", "cd-09"]);
  try {
    const { sessionId } = await toConversation(w, ["cd-05", "cd-09"]);
    await w.sessions.idle();
    assert.ok(reteachOf(w.study.db, sessionId) !== undefined);
    assert.deepEqual([...taughtToday(w.study.db, TODAY)].sort(), ["cd-01", "cd-05", "cd-09"].sort());
    // And from the next study day it is not counted.
    assert.deepEqual([...taughtToday(w.study.db, addDays(TODAY, 1))], []);
  } finally {
    await finish(w);
  }
});

// ---- The end card and Home -------------------------------------------------------------------------------------------------------

test("the end card after a finished re-teach says what is left: questions left today, Keep going, or nothing", async () => {
  // The Teacher names the ticked concepts it is told about, whichever two the quiz asked first.
  const ticked = (prompt: string): string[] => /Their concept ids: ([^.]+)\./.exec(prompt)?.[1]?.split(", ") ?? [];
  const w = await setup({ probe: (_n, prompt) => assessmentTurn([cause({ note: ticked(prompt)[0], covers: ticked(prompt) })]), reteach: () => reteachOut() });
  try {
    // Two concepts are asked; a third is due and waits in today's plan.
    startConcept(w.study.db, "cd-01", addDays(TODAY, -30), { subject: "cd", position: 3, title: "Array" });
    addQuestion(w.study.db, "cd-01", { hash: noteHash(w.study.dir, "cd-01") });
    let view = enterReview(w.sessions);
    const asked = [quizOf(view).question.noteId];
    view = w.sessions.submit(quizOf(view).question.answerId, { kind: "pick", choice: "o2" });
    const sessionId = quizOf(view).sessionId;
    asked.push(quizOf(view).question.noteId);
    view = w.sessions.submit(quizOf(view).question.answerId, { kind: "pick", choice: "o2" });
    view = w.sessions.finishForNow(sessionId);
    assert.equal(view.kind, "review");
    for (const id of asked) w.sessions.setTick(sessionId, id, true, "");
    w.sessions.continueReview(sessionId);
    await w.sessions.idle();
    const r = reteachViewOf(w.sessions.view());
    assert.ok(r.state === "reading");
    if (r.state !== "reading") return;
    const end = w.sessions.finishReteach(r.reteachId);
    assert.equal(end.kind, "end");
    if (end.kind !== "end") return;
    assert.equal(end.end.how, "finished");
    assert.equal(end.end.answered, 2);
    assert.equal(end.end.reteach?.units, 1);
    assert.equal(end.end.left.questions, 1, "one question is still left today: Continue quiz and Done");
    assert.equal(end.end.keepGoing, null);
  } finally {
    await finish(w);
  }
});

test("the end card's other cases: the sitting ended at Continue with nothing ticked, due reviews left out by the limit, and nothing left", async () => {
  const w = await setup({});
  try {
    // Nothing ticked: the sitting ends at Continue, with no re-teach line.
    let view = enterReview(w.sessions);
    while (view.kind === "quiz") view = w.sessions.submit(quizOf(view).question.answerId, { kind: "pick", choice: "o1" });
    assert.equal(view.kind, "review");
    const ended = w.sessions.continueReview((view as Extract<ReviewView, { kind: "review" }>).sessionId);
    assert.equal(ended.kind, "end");
    if (ended.kind === "end") {
      assert.equal(ended.end.how, "finished");
      assert.equal(ended.end.reteach, null);
      assert.equal(ended.end.left.questions, 0);
      assert.equal(ended.end.keepGoing, null);
    }
    // The limit left a due review out: Keep going is offered (RD-21).
    w.study.db.prepare("UPDATE study_time SET minutes = 0").run();
    startConcept(w.study.db, "cd-01", addDays(TODAY, -30), { subject: "cd", position: 3, title: "Array" });
    addQuestion(w.study.db, "cd-01", { hash: noteHash(w.study.dir, "cd-01") });
    const limited = endSummary({ db: w.study.db, studyDir: w.study.dir, clock: () => w.clock.value, queue: w.queue }, view.sessionId);
    assert.equal(limited.reteach, null);
    assert.equal(limited.keepGoing?.available, 1);
    assert.equal(limited.left.questions, 0);
  } finally {
    await finish(w);
  }
});

// ---- The migration -------------------------------------------------------------------------------------------------------------------

test("migration 18 keeps the sittings, answers and review rows that were already there and adds the conversation's tables", () => {
  const s = tempStudy();
  try {
    const db = openDbFile(`${s.dir}/older.db`, MIGRATIONS.filter((m) => m.version <= 17));
    db.prepare("INSERT INTO review_sessions (id, study_day, began_at, step, queue) VALUES (1, '2026-12-01', 'x', 'conversation', '[]')").run();
    db.prepare("INSERT INTO review_answers (id, note_id, session_id, study_day, shown_at, planned_minutes, time_factors, outcome) VALUES (1, 'cd-05', 1, '2026-12-01', 'x', 1, '{}', 'miss')").run();
    db.prepare("INSERT INTO review_rows (answer_id, note_id, session_id, seen_at, ticked, updated_at) VALUES (1, 'cd-05', 1, 'x', 1, 'x')").run();
    migrate(db, MIGRATIONS);
    const sitting = db.prepare("SELECT step, ticked_rows, conversation_ended_at, conversation_end FROM review_sessions WHERE id = 1").get();
    assert.deepEqual({ ...sitting }, { step: "conversation", ticked_rows: null, conversation_ended_at: null, conversation_end: null });
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM review_answers").get() as { n: number }).n, 1);
    assert.equal((db.prepare("SELECT shown_day FROM review_rows WHERE answer_id = 1").get() as { shown_day: string | null }).shown_day, null);
    for (const table of ["probe_turns", "probe_assessments", "reteaches"]) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0);
    db.close();
  } finally {
    s.dispose();
  }
});

// ---- The code tool in the re-teach (milestone 2b, step 2: RD-60) ---------------------------------------------------

const checkedUnit = (): Record<string, unknown> =>
  unit({
    blocks: [
      { kind: "heading", text: "Why the order matters" },
      { kind: "text", text: "A range of 1024 items takes 10 halvings.", source: { type: "computed", how: "2**10 = 1024", checked: true } },
      ...(unit()["blocks"] as Record<string, unknown>[]).slice(2),
    ],
  });
const SYSTEM_TAIL = `\n\nGive your answer by calling the write_reteach tool, once. Do not answer in plain text. ${declineRule(DECLINE_TOOL)}`;

test("a re-teach for one course gets run_code once and a clean run lets its worked-out line say checked", async () => {
  const runner = new FakeRunner((c) => (c.args[0] === "run" ? { stdout: "1024\n", exitCode: 0 } : undefined));
  const asked: string[] = [];
  const codeChecking: CodeChecking = {
    offerFor: async (subject) => {
      asked.push(subject);
      return { docker: new DockerCli(runner, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc", base: "python:3.13-slim", libraries: [{ name: "sympy", version: "1.13.3" }] }] };
    },
  };
  const seenReteach: { system: string; tools: string[] }[] = [];
  const w = await setup(
    { probe: () => assessmentTurn(), reteach: () => reteachOut([checkedUnit()]), beforeReteach: async (ctx) => void (await ctx.callAppTool("run_code", { language: "python", code: "print(2**10)" })), seenReteach },
    ["cd-05", "cd-09"],
    codeChecking,
  );
  try {
    await toConversation(w);
    await w.sessions.idle();
    const r = reteachViewOf(w.sessions.view());
    assert.equal(r.state, "reading");
    if (r.state !== "reading") return;
    assert.deepEqual(asked, ["cd"]);
    assert.deepEqual(seenReteach[0]?.tools, ["mcp__ottos__run_code", "mcp__ottos__ask_for_library", "mcp__ottos__decline"]);
    assert.ok(seenReteach[0]?.system.startsWith(RETEACH_SYSTEM), "the usual instructions come first, unchanged");
    assert.match(seenReteach[0]?.system ?? "", /run_code/);
    assert.match(seenReteach[0]?.system ?? "", /sympy 1\.13\.3/);
    const text = r.units[0]?.lesson.blocks.find((b) => b.kind === "text");
    assert.deepEqual(text?.kind === "text" ? text.source : null, { type: "computed", how: "2**10 = 1024", checked: true });
    assert.equal(runner.verbs()[0], "run");
  } finally {
    await finish(w);
  }
});

test("a re-teach on a note two courses hold asks each of them for checking tools", async () => {
  const asked: string[] = [];
  const w = await setup(
    { probe: () => assessmentTurn([cause({ covers: ["cd-05"] })]), reteach: () => reteachOut() },
    ["cd-05"],
    { offerFor: async (subject) => (asked.push(subject), null) },
  );
  try {
    const { db } = w.study;
    addSubject(db, "cp");
    for (const [i, subject] of ["cd", "cp"].entries()) {
      db.prepare("INSERT OR IGNORE INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, 'search', 'cd-05', ?, 'Search', 'Understand', 'r', '{}', 'existing', 'x')").run(subject, i + 1);
    }
    await toConversation(w, ["cd-05"]);
    await w.sessions.idle();
    assert.equal(reteachViewOf(w.sessions.view()).state, "reading");
    assert.deepEqual(asked, ["cd", "cp"]);
  } finally {
    await finish(w);
  }
});

test("with no code tool the re-teach's instructions and tools are exactly as before, and a claim of checked is refused when no run was clean", async () => {
  // No container: the call is unchanged. The unit that says "checked" is not refused for that, since the format without the tool has no such field and drops it.
  const none: { system: string; tools: string[] }[] = [];
  const plain = await setup({ probe: () => assessmentTurn(), reteach: () => reteachOut([checkedUnit()]), seenReteach: none }, ["cd-05", "cd-09"], { offerFor: async () => null });
  try {
    await toConversation(plain);
    await plain.sessions.idle();
    assert.equal(none[0]?.system, `${RETEACH_SYSTEM}${SYSTEM_TAIL}`);
    assert.deepEqual(none[0]?.tools, ["mcp__ottos__decline"]);
    const r = reteachViewOf(plain.sessions.view());
    const text = r.state === "reading" ? r.units[0]?.lesson.blocks.find((b) => b.kind === "text") : undefined;
    assert.deepEqual(text?.kind === "text" ? text.source : null, { type: "computed", how: "2**10 = 1024" }, "the claim never reaches the lesson");
  } finally {
    await finish(plain);
  }

  // With the tool but no run: the claim is sent back once, then the rewrite without it is kept.
  const runner = new FakeRunner();
  const offered: CodeChecking = { offerFor: async () => ({ docker: new DockerCli(runner, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc", base: "python:3.13-slim", libraries: [] }] }) };
  const unchecked = unit({ blocks: [{ kind: "heading", text: "Why" }, { kind: "text", text: "A range of 1024 items takes 10 halvings.", source: { type: "computed", how: "2**10 = 1024" } }, ...(unit()["blocks"] as Record<string, unknown>[]).slice(2)] });
  const w = await setup({ probe: () => assessmentTurn(), reteach: () => [reteachOut([checkedUnit()]), reteachOut([unchecked])] }, ["cd-05", "cd-09"], offered);
  try {
    await toConversation(w);
    await w.sessions.idle();
    const r = reteachViewOf(w.sessions.view());
    assert.equal(r.state, "reading");
    const row = w.study.db.prepare("SELECT attempts, outcome FROM model_calls WHERE job = 'reteach'").get();
    assert.deepEqual({ ...row }, { attempts: 2, outcome: "ok" });
    assert.equal(runner.calls.length, 0, "nothing ran");
  } finally {
    await finish(w);
  }
});
