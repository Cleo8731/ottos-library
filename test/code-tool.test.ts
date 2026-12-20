// The code tool (milestone 2b, step 2: RD-60): the run_code tool, when it is offered, the rules it adds to a writer's
// instructions, the "checked by running code" claim and how it is held to the runs of the call, the record of each run,
// and the pop-up's wording. Docker and the model are faked; nothing is downloaded and no model is called.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import * as z from "zod/v4";
import { DECLINE_TOOL, runModelCall } from "../src/core/calls/call.ts";
import { declineRule } from "../src/core/calls/declined.ts";
import { RUN_CODE_TOOL, CodeRuns, checkedClaimProblem, codeToolRules, dockerCodeChecking, makeRunCodeTool, openCodeTool, runReply, withCodeRules, type CodeChecking, type CodeOffer } from "../src/core/containers/code-tool.ts";
import { DockerCli, ENGINE_WAKE_POLL_MS, ENGINE_WAKE_TIMEOUT_MS, lookAtImage } from "../src/core/containers/docker.ts";
import { recordContainer } from "../src/core/containers/store.ts";
import { PYTHON } from "../src/core/containers/languages.ts";
import { RUN_OUTPUT_LIMIT_BYTES, type SealedRunResult } from "../src/core/containers/sealed-run.ts";
import { checkReteach, reteachSchema, reteachSchemaWithCode, reteachShape, writeReteach, type ReteachContext } from "../src/core/review/reteach.ts";
import { checkReviewQuestion, reviewQuestionSchema, reviewQuestionSchemaWithCode, reviewQuestionShape, writeReviewQuestion, type WrittenQuestion } from "../src/core/review/questions.ts";
import { REVIEW_WRITER_BRIEF } from "../src/core/review/writer-brief.ts";
import { buildLesson, checkLesson, lessonSchema, lessonSchemaWithCode, lessonShape, type LessonContext, type TeacherLesson } from "../src/core/teach/lesson-shape.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { TEACHER_SKILL } from "../src/core/teach/skill.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import type { ReviewWriterInput } from "../src/shared/review.ts";
import type { Lesson } from "../src/shared/lesson.ts";
import { buildCiteIndex, citesOf } from "../src/renderer/learn/citations.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";
import { FakeRunner, type Reply } from "./helpers/fake-docker.ts";
import { assistantText, fakeQuery, resultOk, type FakeQuery, type ScriptContext } from "./helpers/fake-query.ts";
import { SOURCE_TEXT, goodLesson, noteContext, writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { tempStudy } from "./helpers/temp.ts";
import { addSubject } from "./helpers/review-fixture.ts";
import type { StudyDb } from "../src/core/db.ts";
import { model, picture, rig } from "./helpers/figures-rig.ts";

const NOW = new Date("2026-11-30T20:15:00Z");

// ---- Fakes -----------------------------------------------------------------------------------------------------

const BASE = "python:3.13-slim";
const LIBRARIES = [
  { name: "numpy", version: "2.1.0" },
  { name: "sympy", version: "1.13.3" },
];

/** A Docker whose runs are answered from `answer` (a quiet success by default). */
function fakeDocker(answer: (verb: string) => Reply = () => undefined): { runner: FakeRunner; offer: CodeOffer } {
  const runner = new FakeRunner((c) => answer(c.args[0] ?? ""));
  return { runner, offer: { docker: new DockerCli(runner, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc123", base: BASE, libraries: LIBRARIES }] } };
}

/** A decision that offers the tool for subject "cd" only, and counts how often it was asked. */
function offering(offer: CodeOffer): CodeChecking & { asked: string[] } {
  const asked: string[] = [];
  return { asked, offerFor: async (subject) => (asked.push(subject), subject === "cd" ? offer : null) };
}

const result = (over: Partial<SealedRunResult> = {}): SealedRunResult => ({ stdout: "", stderr: "", exitCode: 0, timedOut: false, outputCut: false, startError: null, durationMs: 400, containerLeftBehind: false, ...over });

const computed = (how = "2**10 = 1024, so log2(1024) = 10", checked?: boolean) => ({ type: "computed" as const, how, ...(checked === undefined ? {} : { checked }) });

// ---- What the model reads of a run ---------------------------------------------------------------------------------

test("a run's reply says plainly what happened: success, nothing printed, an error, a timeout, cut output, and a run that never started", () => {
  const ok = runReply(result({ stdout: "1024\n" }), PYTHON.timeLimitMs);
  assert.equal(ok.isError, false);
  assert.match(ok.text, /The code ran and finished \(exit code 0\)/);
  assert.match(ok.text, /What it printed:\n1024/);

  const quiet = runReply(result(), PYTHON.timeLimitMs);
  assert.match(quiet.text, /printed nothing/);
  assert.equal(quiet.isError, false);

  const warned = runReply(result({ stdout: "3\n", stderr: "DeprecationWarning: x\n" }), PYTHON.timeLimitMs);
  assert.match(warned.text, /Error output \(the code still finished\):\nDeprecationWarning/);
  assert.equal(warned.isError, false, "a warning is not a failure");

  const failed = runReply(result({ exitCode: 1, stderr: "ZeroDivisionError: division by zero\n", stdout: "partial\n" }), PYTHON.timeLimitMs);
  assert.equal(failed.isError, true);
  assert.match(failed.text, /The code failed \(exit code 1\)/);
  assert.match(failed.text, /Error output:\nZeroDivisionError/);
  assert.match(failed.text, /What it printed:\npartial/);

  const slow = runReply(result({ exitCode: null, timedOut: true, stdout: "step 1\n" }), PYTHON.timeLimitMs);
  assert.equal(slow.isError, true);
  assert.match(slow.text, new RegExp(`longer than ${PYTHON.timeLimitMs / 1000} seconds and was stopped \\(timed out\\)`));
  assert.match(slow.text, /step 1/, "what it printed before the stop is kept");

  const cut = runReply(result({ stdout: "x".repeat(20), outputCut: true }), PYTHON.timeLimitMs);
  assert.equal(cut.isError, true, "a run with cut output does not count as having worked");
  assert.match(cut.text, new RegExp(`Some output was cut: only the first ${RUN_OUTPUT_LIMIT_BYTES / 1024} KB`));
  assert.match(cut.text, /does not count as checked/);

  const noStart = runReply(result({ exitCode: null, startError: "No such image: otto-check/cd:abc123" }), PYTHON.timeLimitMs);
  assert.equal(noStart.isError, true);
  assert.match(noStart.text, /could not be run \(No such image/);
});

// ---- The tool itself ---------------------------------------------------------------------------------------------------

test("run_code runs the code in the subject's container, notes each run, and logs only its measures: no code and no output", async () => {
  const study = tempStudy();
  try {
    const { runner, offer } = fakeDocker((verb) => (verb === "run" ? { stdout: "1024\n", stderr: "warn\n", exitCode: 0, durationMs: 730 } : undefined));
    const runs = new CodeRuns();
    const tool = makeRunCodeTool(offer, { db: study.db, clock: () => NOW, job: "teacher", subject: "cd" }, runs);
    assert.equal(tool.name, RUN_CODE_TOOL);

    const reply = await tool.run({ language: "python", code: "print(2**10)  # SECRET-CODE-MARKER" });
    assert.match(reply.text, /1024/);
    assert.deepEqual({ attempted: runs.attempted, succeeded: runs.succeeded }, { attempted: 1, succeeded: 1 });
    const run = runner.calls[0];
    assert.equal(run?.options.input, "print(2**10)  # SECRET-CODE-MARKER", "the code goes in on standard input");
    assert.ok(run?.args.includes("otto-check/cd:abc123"));

    const rows = study.db.prepare("SELECT kind, data FROM events WHERE kind = 'code_run'").all() as { kind: string; data: string }[];
    assert.equal(rows.length, 1);
    assert.deepEqual(JSON.parse(rows[0]?.data ?? "{}"), {
      job: "teacher",
      subject: "cd",
      language: "python",
      image: "otto-check/cd:abc123",
      durationMs: 730,
      exitCode: 0,
      timedOut: false,
      outputCut: false,
      startFailed: false,
      clean: true,
      outputBytes: 10,
      containerLeftBehind: false,
    });
    assert.doesNotMatch(rows[0]?.data ?? "", /SECRET-CODE-MARKER|1024/);

    // A failed run is an ordinary reply the model reads, and is logged too; only clean runs count.
    const failing = fakeDocker((verb) => (verb === "run" ? { exitCode: 1, stderr: "NameError: x\n" } : { exitCode: 1, stderr: "no such container" }));
    const failRuns = new CodeRuns();
    const failTool = makeRunCodeTool(failing.offer, { db: study.db, clock: () => NOW, job: "review_writer", subject: "cd" }, failRuns);
    const failed = await failTool.run({ language: "python", code: "x" });
    assert.equal(failed.isError, true);
    assert.deepEqual({ attempted: failRuns.attempted, succeeded: failRuns.succeeded }, { attempted: 1, succeeded: 0 });
    assert.equal((study.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'code_run'").get() as { n: number }).n, 2);
    // A clean run's last printed line is kept, so a key can be matched to it; a failed run's is not. A new call forgets them all.
    assert.deepEqual(runs.lastLines, ["1024"]);
    assert.deepEqual(failRuns.lastLines, []);
    runs.clear();
    assert.deepEqual({ attempted: runs.attempted, succeeded: runs.succeeded, lastLines: runs.lastLines }, { attempted: 0, succeeded: 0, lastLines: [] });

    // Empty code is turned away before Docker is asked.
    const before = runner.calls.length;
    assert.equal((await tool.run({ language: "python", code: "  \n" })).isError, true);
    assert.equal(runner.calls.length, before);
  } finally {
    study.dispose();
  }
});

test("a run that times out or is cut is logged as such, and does not count as clean", async () => {
  const study = tempStudy();
  try {
    const slow = fakeDocker((verb) => (verb === "run" ? { exitCode: null, timedOut: true, stdout: "a" } : undefined));
    const runs = new CodeRuns();
    const reply = await makeRunCodeTool(slow.offer, { db: study.db, job: "teacher", subject: "cd" }, runs).run({ language: "python", code: "while True: pass" });
    assert.equal(reply.isError, true);
    assert.equal(runs.succeeded, 0);
    const cut = fakeDocker((verb) => (verb === "run" ? { stdout: "xxxx", outputCut: true } : undefined));
    const cutRuns = new CodeRuns();
    await makeRunCodeTool(cut.offer, { db: study.db, job: "teacher", subject: "cd" }, cutRuns).run({ language: "python", code: "print('x' * 10**9)" });
    assert.equal(cutRuns.succeeded, 0);
    const data = (study.db.prepare("SELECT data FROM events WHERE kind = 'code_run' ORDER BY id").all() as { data: string }[]).map((r) => JSON.parse(r.data) as Record<string, unknown>);
    assert.deepEqual(data.map((d) => [d["timedOut"], d["outputCut"], d["clean"]]), [[true, false, false], [false, true, false]]);
  } finally {
    study.dispose();
  }
});

// ---- When the tool is offered ------------------------------------------------------------------------------------------

test("the tool is offered only when Docker's engine runs and the subject has a ready checking container", async () => {
  const study = tempStudy();
  try {
    const recipe = { language: "python" as const, base: BASE, libraries: LIBRARIES };
    const answer = (state: "running" | "stopped", imagePresent: boolean) =>
      new FakeRunner((c) => {
        if (c.args[0] === "version") return state === "running" ? { stdout: "27.3.1\n" } : { exitCode: 1, stderr: "cannot connect to the Docker daemon" };
        if (c.args[0] === "image") return imagePresent ? { stdout: "123456789\n" } : { exitCode: 1, stderr: "No such image" };
        return undefined;
      });

    // No container recorded for the subject: no offer, and Docker is not even asked.
    const idle = answer("running", true);
    assert.equal(await dockerCodeChecking(study.db, idle).offerFor("cd"), null);
    assert.equal(idle.calls.length, 0);

    recordContainer(study.db, { reference: "otto-check/cd:abc123", kind: "checking", recipe, sizeBytes: 1 }, "cd", () => NOW);
    // A plain image the app downloaded is not a checking container.
    recordContainer(study.db, { reference: "python:3.13-slim", kind: "image", sizeBytes: 1 }, "xy", () => NOW);

    const running = answer("running", true);
    const offer = await dockerCodeChecking(study.db, running).offerFor("cd");
    assert.deepEqual(offer?.languages, [{ language: "python", image: "otto-check/cd:abc123", base: BASE, libraries: LIBRARIES }]);

    assert.equal(await dockerCodeChecking(study.db, answer("stopped", true)).offerFor("cd"), null, "the engine is not running");
    assert.equal(await dockerCodeChecking(study.db, answer("running", false)).offerFor("cd"), null, "the container was removed from Docker by hand");
    assert.equal(await dockerCodeChecking(study.db, answer("running", true)).offerFor("xy"), null, "another subject has no checking container");
    assert.equal(await dockerCodeChecking(study.db, new FakeRunner(() => ({ exitCode: null, startError: "ENOENT" }))).offerFor("cd"), null, "no Docker at all");
  } finally {
    study.dispose();
  }
});

/** A clock that moves only when the look pauses, so a wait of minutes runs at once. */
function fakeWait(timeoutMs?: number) {
  let at = 0;
  const pauses: number[] = [];
  return {
    pauses,
    wait: {
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      now: () => at,
      sleep: async (ms: number) => {
        pauses.push(ms);
        at += ms;
      },
    },
  };
}

const UNREACHABLE: Reply = { exitCode: 1, stderr: "error during connect: Get \"http://%2F%2F.%2Fpipe%2FdockerDesktopLinuxEngine/_ping\": open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified." };

test("a look at an image waits for an engine that is waking, and tells a missing image from no answer", async () => {
  // Waking: the first two looks cannot reach the engine, the third is answered. The first look may take the whole wait.
  let looks = 0;
  const waking = new FakeRunner((c) => (c.args[0] === "image" ? (++looks < 3 ? UNREACHABLE : { stdout: "123456789\n" }) : undefined));
  const w = fakeWait();
  assert.deepEqual(await lookAtImage(new DockerCli(waking, "docker"), "otto-check/cd:abc123", w.wait), { kind: "present", sizeBytes: 123456789 });
  assert.equal(waking.calls.length, 3);
  assert.deepEqual(w.pauses, [ENGINE_WAKE_POLL_MS, ENGINE_WAKE_POLL_MS]);
  assert.equal(waking.calls[0]?.options.timeoutMs, ENGINE_WAKE_TIMEOUT_MS);
  assert.equal(ENGINE_WAKE_TIMEOUT_MS, 5 * 60_000);

  // Docker answers that the image is not there: one look, no waiting.
  const gone = new FakeRunner(() => ({ exitCode: 1, stderr: "Error response from daemon: No such image: otto-check/cd:abc123" }));
  assert.deepEqual(await lookAtImage(new DockerCli(gone, "docker"), "otto-check/cd:abc123", fakeWait().wait), { kind: "absent" });
  assert.equal(gone.calls.length, 1);

  // An engine that never comes up: the look stops at the end of the wait and says so.
  const asleep = new FakeRunner(() => UNREACHABLE);
  const long = fakeWait(10_000);
  assert.deepEqual(await lookAtImage(new DockerCli(asleep, "docker"), "otto-check/cd:abc123", long.wait), { kind: "unknown", said: "Docker's engine did not answer within 10 s" });
  assert.equal(long.pauses.reduce((a, b) => a + b, 0), 10_000);

  // A look that runs out its time while the engine wakes is no answer, not a missing image.
  const slow = new FakeRunner(() => ({ exitCode: null, timedOut: true }));
  assert.equal((await lookAtImage(new DockerCli(slow, "docker"), "otto-check/cd:abc123", fakeWait().wait)).kind, "unknown");
});

test("an engine that Docker Desktop says is asleep is woken before the code tool is offered; an awake one is left alone", async () => {
  const study = tempStudy();
  try {
    recordContainer(study.db, { reference: "otto-check/cd:abc123", kind: "checking", recipe: { language: "python", base: BASE, libraries: LIBRARIES }, sizeBytes: 1 }, "cd", () => NOW);
    const docker = (status: string | null) =>
      new FakeRunner((c) => {
        if (c.args[0] === "version") return { stdout: "29.8.0\n" };
        if (c.args[0] === "desktop") return status === null ? { exitCode: 1, stderr: "unknown command: docker desktop" } : { stdout: JSON.stringify({ SessionID: "s", Status: status }) };
        if (c.args[0] === "image") return { stdout: "1\n" };
        return undefined;
      });

    const asleep = docker("stopped");
    assert.notEqual(await dockerCodeChecking(study.db, asleep).offerFor("cd", "teacher"), null);
    assert.deepEqual(asleep.verbs(), ["version", "image", "desktop", "create", "rm"]);
    const create = asleep.calls.find((c) => c.args[0] === "create");
    assert.ok(create?.args.includes("otto-check/cd:abc123") && create.args.includes("--pull") && create.args.includes("none"));
    assert.equal(create?.options.timeoutMs, ENGINE_WAKE_TIMEOUT_MS);

    for (const status of ["running", null]) {
      const awake = docker(status);
      assert.notEqual(await dockerCodeChecking(study.db, awake).offerFor("cd", "teacher"), null);
      assert.deepEqual(awake.verbs(), ["version", "image", "desktop"], `Docker Desktop says ${String(status)}`);
    }
  } finally {
    study.dispose();
  }
});

test("a subject with a checking container that gets no tool is logged with the job and the reason", async () => {
  const study = tempStudy();
  try {
    recordContainer(study.db, { reference: "otto-check/cd:abc123", kind: "checking", recipe: { language: "python", base: BASE, libraries: LIBRARIES }, sizeBytes: 1 }, "cd", () => NOW);
    const leftOut = () => (study.db.prepare("SELECT data FROM events WHERE kind = 'code_tool_left_out' ORDER BY id").all() as { data: string }[]).map((r) => JSON.parse(r.data));

    const stopped = new FakeRunner((c) => (c.args[0] === "version" ? { exitCode: 1, stderr: "cannot connect to the Docker daemon" } : undefined));
    assert.equal(await dockerCodeChecking(study.db, stopped).offerFor("cd", "review_writer"), null);

    const asleep = new FakeRunner((c) => (c.args[0] === "version" ? { stdout: "29.8.0\n" } : UNREACHABLE));
    assert.equal(await dockerCodeChecking(study.db, asleep, undefined, undefined, fakeWait(10_000).wait).offerFor("cd", "teacher"), null);

    // Offered: nothing is logged. A subject with no checking container is not logged either: it never had the tool.
    const running = new FakeRunner((c) => (c.args[0] === "version" ? { stdout: "29.8.0\n" } : { stdout: "1\n" }));
    assert.notEqual(await dockerCodeChecking(study.db, running).offerFor("cd", "teacher"), null);
    assert.equal(await dockerCodeChecking(study.db, running).offerFor("xy", "teacher"), null);

    assert.deepEqual(leftOut(), [
      { subject: "cd", job: "review_writer", why: "Docker's engine is not running" },
      { subject: "cd", job: "teacher", why: "Docker's engine did not answer within 10 s" },
    ]);
  } finally {
    study.dispose();
  }
});

test("a call with no decision, or a decision of no, gets no tool and no rule text", async () => {
  const study = tempStudy();
  try {
    assert.equal(await openCodeTool({ db: study.db }, "cd", "teacher"), null);
    assert.equal(await openCodeTool({ db: study.db, codeChecking: { offerFor: async () => null } }, "cd", "teacher"), null);
    assert.equal(withCodeRules(TEACHER_SKILL, null), TEACHER_SKILL, "the instructions are unchanged to the letter");
    const { offer } = fakeDocker();
    const opened = await openCodeTool({ db: study.db, codeChecking: offering(offer) }, "cd", "teacher");
    assert.ok(opened !== null);
    assert.equal(withCodeRules(TEACHER_SKILL, opened), `${TEACHER_SKILL}\n${opened.rules}`);
  } finally {
    study.dispose();
  }
});

// ---- The rules passage --------------------------------------------------------------------------------------------------

test("the passage says: use it only by choice, no internet and no files, the pinned libraries, short code that prints, and when to say checked", () => {
  const text = codeToolRules({ languages: [{ language: "python", image: "x", base: BASE, libraries: LIBRARIES }] });
  assert.match(text, /^## Running code/);
  assert.match(text, /run_code/);
  assert.match(text, /Use it only when you choose to: no check requires it/);
  assert.match(text, /no internet and none of the user's files/);
  assert.match(text, new RegExp(`ends after ${PYTHON.timeLimitMs / 1000} seconds`));
  assert.match(text, /numpy 2\.1\.0, sympy 1\.13\.3/);
  assert.match(text, /python:3\.13-slim/);
  assert.match(text, /Keep the code short.*print the result/);
  assert.match(text, /set "checked" to true/);
  assert.match(text, /Never set it for working you did not run, or whose run failed/);
  assert.match(codeToolRules({ languages: [{ language: "python", image: "x", base: BASE, libraries: [] }] }), /no extra libraries/);
  // The Practice item writer's basis rules say when it must run code, and its items have no "checked" field.
  const practice = codeToolRules({ languages: [{ language: "python", image: "x", base: BASE, libraries: LIBRARIES }] }, "practice_writer");
  assert.match(practice, /The basis rules above say when you must use it\./);
  assert.match(practice, /A run that failed is no basis for a key\./);
  assert.doesNotMatch(practice, /no check requires it|"checked"/);
});

// ---- "Checked" is held to the runs of the call ---------------------------------------------------------------------------

test("a claim of checked stands only when a run of the same call finished cleanly", () => {
  const none = new CodeRuns();
  assert.match(checkedClaimProblem(none, "blocks.1.source") ?? "", /^blocks\.1\.source: .*you did not run any code in this call/);
  assert.match(checkedClaimProblem(undefined, "p") ?? "", /did not run any code/);
  const failed = new CodeRuns();
  failed.attempted = 2;
  assert.match(checkedClaimProblem(failed, "p") ?? "", /none of the code you ran in this call finished without an error/);
  const worked = new CodeRuns();
  worked.attempted = 2;
  worked.succeeded = 1;
  assert.equal(checkedClaimProblem(worked, "p"), null);
});

// ---- The lesson: format, checks, and the building of the lesson -----------------------------------------------------------

const cd05 = noteContext("cd-05", "Binary search", { prerequisites: ["cd-01"] });
const cd01 = noteContext("cd-01", "Array");
const lessonCtx: LessonContext = {
  concept: cd05,
  notes: new Map([
    ["cd-05", cd05],
    ["cd-01", cd01],
  ]),
  readSource: (id) => (id === "web-01" ? SOURCE_TEXT : null),
};

/** The good lesson with its reveal's answer worked out by code. */
function lessonWithComputed(checked?: boolean): TeacherLesson {
  const lesson = goodLesson();
  const blocks = lesson.blocks.map((b) => (b.kind === "reveal" ? { ...b, answer: { ...b.answer, source: computed("2**10 = 1024, so log2(1024) = 10", checked) } } : b));
  return { ...lesson, blocks } as TeacherLesson;
}

test("the lesson format has the checked field only in a call that has the tool", () => {
  const without = JSON.stringify(z.toJSONSchema(lessonSchema, { unrepresentable: "any" }));
  const withTool = JSON.stringify(z.toJSONSchema(lessonSchemaWithCode, { unrepresentable: "any" }));
  assert.doesNotMatch(without, /"checked":/, "the Teacher's request is unchanged without the tool");
  assert.match(withTool, /"checked":/);
  assert.doesNotMatch(JSON.stringify(z.toJSONSchema(lessonShape(lessonCtx).schema, { unrepresentable: "any" })), /"checked":/);
  assert.match(JSON.stringify(z.toJSONSchema(lessonShape(lessonCtx, undefined, new CodeRuns()).schema, { unrepresentable: "any" })), /"checked":/);
  // Without the tool, a claim of checked is dropped by the format, so it can never reach a lesson.
  const parsed = lessonSchema.safeParse(lessonWithComputed(true));
  assert.ok(parsed.success);
  assert.doesNotMatch(JSON.stringify(parsed.data), /"checked":/);
});

test("checkLesson refuses checked without a clean run, and passes it with one; a computed line that does not claim it is never refused", () => {
  const none = new CodeRuns();
  assert.match(checkLesson(lessonWithComputed(true), lessonCtx, { codeRuns: none }).join("\n"), /blocks\.2\.answer\.source: the working is marked "checked", but you did not run any code/);
  assert.deepEqual(checkLesson(lessonWithComputed(), lessonCtx, { codeRuns: none }), []);
  assert.deepEqual(checkLesson(lessonWithComputed(false), lessonCtx, { codeRuns: none }), []);
  const worked = new CodeRuns();
  worked.attempted = 1;
  worked.succeeded = 1;
  assert.deepEqual(checkLesson(lessonWithComputed(true), lessonCtx, { codeRuns: worked }), []);
  // A question's key may be worked out too.
  const lesson = lessonWithComputed();
  const q = lesson.blocks.findIndex((b) => b.kind === "question");
  const keyed = { ...lesson, blocks: lesson.blocks.map((b, i) => (i === q && b.kind === "question" ? { ...b, source: computed("by code", true) } : b)) } as TeacherLesson;
  assert.match(checkLesson(keyed, lessonCtx, { codeRuns: none }).join("\n"), new RegExp(`blocks\\.${q}\\.source: the working is marked "checked"`));
});

test("the built lesson keeps checked only where it was claimed, and a lesson saved before it still draws as before", () => {
  const built = buildLesson(lessonWithComputed(true), lessonCtx);
  const reveal = built.blocks.find((b) => b.kind === "reveal");
  assert.deepEqual(reveal?.kind === "reveal" ? reveal.answer.source : null, { type: "computed", how: "2**10 = 1024, so log2(1024) = 10", checked: true });
  const plain = buildLesson(lessonWithComputed(), lessonCtx);
  const plainReveal = plain.blocks.find((b) => b.kind === "reveal");
  assert.deepEqual(plainReveal?.kind === "reveal" ? plainReveal.answer.source : null, { type: "computed", how: "2**10 = 1024, so log2(1024) = 10" }, "no checked key at all");
  // A lesson row saved before the flag existed is plain JSON with a computed source and no flag; it draws as "worked out".
  const saved = JSON.parse(JSON.stringify(plain)) as Lesson;
  const index = buildCiteIndex(saved);
  assert.equal(citesOf({ type: "computed", how: "old" }, index)[0]?.title, "Worked out in this lesson");
});

// ---- The evidence panel --------------------------------------------------------------------------------------------------------

let r: Renderer;
let CiteMarks: ComponentType<Record<string, unknown>>;
let EvidenceView: ComponentType<Record<string, unknown>>;
before(async () => {
  r = await startRenderer();
  CiteMarks = (await r.load<{ CiteMarks: typeof CiteMarks }>("src/renderer/learn/Cites.tsx")).CiteMarks;
  EvidenceView = (await r.load<{ EvidenceView: typeof EvidenceView }>("src/renderer/evidence/EvidencePanel.tsx")).EvidenceView;
});
after(async () => {
  await r.close();
});

test("a working's panel shows the working and says 'Checked by running code' only for a checked one", () => {
  const index = buildCiteIndex(buildLesson(lessonWithComputed(true), lessonCtx));
  const panel = (source: Parameters<typeof citesOf>[0]): string => r.html(createElement(EvidenceView, { cite: citesOf(source, index)[0] }));
  assert.match(r.html(createElement(CiteMarks, { cites: citesOf({ type: "computed", how: "2 + 2 = 4", checked: true }, index) })), />\[calc\]<\/button>/);
  const checked = panel({ type: "computed", how: "2 + 2 = 4", checked: true });
  assert.match(checked, /Worked out in this lesson/);
  assert.match(checked, /Checked by running code/);
  assert.match(checked, /2 \+ 2 = 4/);
  const plain = panel({ type: "computed", how: "2 + 2 = 4" });
  assert.match(plain, /Worked out in this lesson/);
  assert.doesNotMatch(plain, /Checked by running code/);
});

// ---- The lesson service ------------------------------------------------------------------------------------------------

/** A Teacher who runs `code` (or not) and then gives these lessons in turn, going on to the next when the call layer refuses one. */
function teacherWhoRuns(lessons: readonly unknown[], run: ((ctx: ScriptContext) => Promise<void>) | null): FakeQuery {
  const queue = [...lessons];
  return fakeQuery(async (ctx) => {
    await run?.(ctx);
    while (queue.length > 0) {
      const reply = await ctx.callTool(queue.shift() as Record<string, unknown>);
      if (!reply.isError) break;
    }
    return [assistantText("done"), resultOk({ "claude-opus-5-5": { inputTokens: 900, outputTokens: 1800, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
  });
}

const SYSTEM_TAIL = `\n\nGive your answer by calling the write_lesson tool, once. Do not answer in plain text. ${declineRule(DECLINE_TOOL)}`;

async function serviceWith(query: FakeQuery, codeChecking?: CodeChecking) {
  const study = tempStudy();
  const store = await NoteStore.open(study.dir, study.db, () => NOW);
  await writeFixtureNotes(study.dir, store);
  const service = new LessonService({ db: study.db, studyDir: study.dir, notes: store, clock: () => NOW, tempRoot: study.dir, query, ...(codeChecking === undefined ? {} : { codeChecking }) });
  return { study, service, store };
}

const revealSource = (lesson: Lesson): unknown => {
  const reveal = lesson.blocks.find((b) => b.kind === "reveal");
  return reveal?.kind === "reveal" ? reveal.answer.source : null;
};

test("a lesson written with the tool: the tool and the rules are offered, a clean run lets 'checked' stand, and the run is logged", async () => {
  const { runner, offer } = fakeDocker((verb) => (verb === "run" ? { stdout: "1024\n" } : undefined));
  const decision = offering(offer);
  const query = teacherWhoRuns([lessonWithComputed(true)], async (ctx) => void (await ctx.callAppTool("run_code", { language: "python", code: "print(2**10)" })));
  const { study, service } = await serviceWith(query, decision);
  try {
    const written = await service.write("cd-05");
    assert.ok(written.ok, JSON.stringify(written));
    assert.deepEqual(decision.asked, ["cd"], "asked once, before the call, for the note's subject");
    const options = query.seen[0]?.options;
    assert.deepEqual(options?.allowedTools?.slice(1), ["mcp__ottos__run_code", "mcp__ottos__ask_for_library", "mcp__ottos__decline"]);
    const system = String(options?.systemPrompt);
    assert.ok(system.startsWith(TEACHER_SKILL), "the usual instructions come first, unchanged");
    assert.match(system, /## Running code/);
    assert.match(system, /numpy 2\.1\.0, sympy 1\.13\.3/);
    const row = study.db.prepare("SELECT lesson FROM lessons").get() as { lesson: string };
    assert.deepEqual(revealSource(JSON.parse(row.lesson) as Lesson), { type: "computed", how: "2**10 = 1024, so log2(1024) = 10", checked: true });
    assert.equal(runner.verbs()[0], "run");
    const logged = study.db.prepare("SELECT data FROM events WHERE kind = 'code_run'").all() as { data: string }[];
    assert.equal(logged.length, 1);
    assert.equal((JSON.parse(logged[0]?.data ?? "{}") as { job: string }).job, "teacher");
  } finally {
    study.dispose();
  }
});

test("a claim of checked with no run, or only a failed run, is sent back once; the rewrite without it is kept", async () => {
  for (const failedRun of [false, true]) {
    const { offer } = fakeDocker((verb) => (verb === "run" ? { exitCode: 1, stderr: "Boom\n" } : { exitCode: 1, stderr: "no such container" }));
    const query = teacherWhoRuns([lessonWithComputed(true), lessonWithComputed()], failedRun ? async (ctx) => void (await ctx.callAppTool("run_code", { language: "python", code: "boom()" })) : null);
    const { study, service } = await serviceWith(query, offering(offer));
    try {
      const written = await service.write("cd-05");
      assert.ok(written.ok, JSON.stringify(written));
      const call = study.db.prepare("SELECT attempts, outcome FROM model_calls").get();
      assert.deepEqual({ ...call }, { attempts: 2, outcome: "ok" });
      const row = study.db.prepare("SELECT lesson FROM lessons").get() as { lesson: string };
      assert.deepEqual(revealSource(JSON.parse(row.lesson) as Lesson), { type: "computed", how: "2**10 = 1024, so log2(1024) = 10" }, "the claim did not reach the saved lesson");
    } finally {
      study.dispose();
    }
  }
});

test("a lesson that claims checked twice with no run fails like any lesson that cannot pass its checks, and nothing else breaks", async () => {
  const { offer } = fakeDocker();
  const query = teacherWhoRuns([lessonWithComputed(true), lessonWithComputed(true)], null);
  const { study, service } = await serviceWith(query, offering(offer));
  try {
    const written = await service.write("cd-05");
    assert.equal(written.ok, false);
    assert.equal((study.db.prepare("SELECT outcome FROM model_calls").get() as { outcome: string }).outcome, "refused_shape");
  } finally {
    study.dispose();
  }
});

test("with no tool the Teacher's request is exactly as before: no tool, the same instructions, and nothing fails", async () => {
  const forOtherSubject: CodeChecking = { offerFor: async (subject) => (subject === "zz" ? fakeDocker().offer : null) };
  for (const codeChecking of [undefined, { offerFor: async () => null } satisfies CodeChecking, forOtherSubject]) {
    const query = teacherWhoRuns([goodLesson()], null);
    const { study, service } = await serviceWith(query, codeChecking);
    try {
      const written = await service.write("cd-05");
      assert.ok(written.ok, JSON.stringify(written));
      const options = query.seen[0]?.options;
      assert.deepEqual(options?.allowedTools?.slice(1), ["mcp__ottos__decline"], "only the output tool and the decline tool");
      assert.equal(options?.systemPrompt, `${TEACHER_SKILL}${SYSTEM_TAIL}`);
      assert.equal((study.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'code_run'").get() as { n: number }).n, 0);
    } finally {
      study.dispose();
    }
  }
});

// ---- The Review question writer ----------------------------------------------------------------------------------------

const writerNote = (n: typeof cd05): ReviewWriterInput["concept"] => ({ ...n, terms: [...n.terms], prerequisites: [...n.prerequisites], sources: [...n.sources] });

const reviewInput = (): ReviewWriterInput => ({
  concept: writerNote(cd05),
  depth: "Recognize",
  prerequisites: [writerNote(cd01)],
  linkedFull: [],
  linkedSummaries: [],
  linkedShells: [],
  history: [],
  aboutMe: "",
  goal: "",
});

function question(source: unknown): WrittenQuestion {
  return {
    kind: "say what it is",
    stem: "What does a range of 1024 items need?",
    source,
    explanation: "About 10 halvings, because 2 to the 10 is 1024.",
    answer: {
      format: "pick",
      options: [
        { text: "About 10 halvings", right: true, feedback: "Right: log2(1024) = 10." },
        { text: "About 512 halvings", right: false, lure: "misconception", error: "Halving once, not repeatedly.", feedback: "That is one halving." },
        { text: "About 1024 halvings", right: false, lure: "other", feedback: "That is a linear scan." },
      ],
    },
  } as WrittenQuestion;
}

const sharedLenses: NonNullable<ReviewWriterInput["lenses"]> = [
  { subject: "py", course: "Counting", depth: "Apply", depthReason: "Write Python loops.", whyHere: null },
  { subject: "cp", course: "Ranges", depth: "Understand", depthReason: "Read a C++ loop.", whyHere: null },
];

function sharedChecking() {
  const python = fakeDocker();
  const cpp = fakeDocker();
  const asked: string[] = [];
  const checking: CodeChecking = {
    async offerFor(subject) {
      asked.push(subject);
      if (subject === "py") return python.offer;
      if (subject === "cp") return { docker: cpp.offer.docker, languages: [{ language: "cpp", image: "otto-check/cpp:one", base: "gcc:15", libraries: [] }] };
      return null;
    },
  };
  return { checking, asked, python: python.runner, cpp: cpp.runner };
}

const cppCheck = { language: "cpp", code: "int main() { return (1 << 10) != 1024; }" };

/** Both courses hold the note: py places it first. */
function holdBoth(db: StudyDb, noteId: string, order: readonly string[] = ["py", "cp"]): void {
  for (const [i, subject] of order.entries()) {
    addSubject(db, subject);
    db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, 'search', ?, ?, 'Search', 'Understand', 'r', '{}', 'existing', 'x')").run(subject, noteId, i + 1);
  }
}

test("a shared Review question may check its work in any holder's box, each language with the course that offered it, and its figure gets the general instructions", async () => {
  const study = tempStudy();
  try {
    const { checking, asked, python, cpp } = sharedChecking();
    holdBoth(study.db, "cd-05");
    const notes = await NoteStore.open(study.dir, study.db);
    const m = model((id) => picture(id));
    const { figures } = rig(study, notes, m);
    figures.setCourseWords("py", "Use square boxes.");
    figures.setCourseWords("cp", "Use round boxes.");
    const q = {
      ...question(computed("2**10 = 1024", true)),
      stem: "![A range of items](figure:f1)\n\nHow many halvings does a C++ loop need for 1024 items?",
      figures: [{ id: "f1", notice: "The range before the loop.", hidden: "The number of steps.", details: "1024 items." }],
    };
    const query = teacherWhoRuns([q], async (ctx) => {
      const reply = await ctx.callAppTool("run_code", cppCheck);
      assert.equal(reply.isError, false, reply.text);
    });
    const done = await writeReviewQuestion({ db: study.db, query, tempRoot: study.dir, codeChecking: checking }, { ...reviewInput(), lenses: sharedLenses }, undefined, figures);
    assert.ok(done.ok, JSON.stringify(done));
    assert.deepEqual(asked, ["py", "cp"]);
    assert.deepEqual(python.verbs(), []);
    assert.deepEqual(cpp.verbs(), ["run"]);
    assert.equal(study.db.prepare("SELECT json_extract(data, '$.subject') AS course FROM events WHERE kind = 'code_run'").get()?.course, "cp");
    assert.equal(done.figures?.text.subject, "");
    const prompt = m.query.seen.at(-1)?.prompt ?? "";
    assert.ok(!prompt.includes("Use square boxes.") && !prompt.includes("Use round boxes."), "a shared note's figure has no one course's instructions");
  } finally {
    study.dispose();
  }
});

test("a shared lesson and a re-teach can check C++ work even when Python has the deepest lens and the first cause", async () => {
  const { checking, asked, cpp } = sharedChecking();
  const run = async (ctx: ScriptContext) => {
    const reply = await ctx.callAppTool("run_code", cppCheck);
    assert.equal(reply.isError, false, reply.text);
  };
  const lesson = lessonWithComputed(true);
  const { study, service, store } = await serviceWith(teacherWhoRuns([lesson], run), checking);
  try {
    const { db } = study;
    for (const l of sharedLenses) {
      addSubject(db, l.subject);
      db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, 'search', 'cd-05', 2, 'Search', ?, ?, '{}', 'existing', 'x')").run(l.subject, l.depth, l.depthReason);
    }
    db.exec("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('py', 'list', 'cd-01', 1, 'List', 'Understand', 'r', '{}', 'existing', 'x')");
    const written = await service.write("cd-05");
    assert.ok(written.ok, JSON.stringify(written));
    assert.equal(db.prepare("SELECT course FROM lessons").get()?.course, "py");
    const rows = ["cd-01", "cd-05"].map((noteId) => ({ noteId, title: noteId, note: "", answerIds: [] }));
    db.prepare("INSERT INTO review_sessions (id, study_day, began_at, step, queue, ticked_rows) VALUES (1, '2026-12-02', 'x', 'conversation', '[]', ?)").run(JSON.stringify(rows));
    for (const [i, row] of rows.entries()) {
      db.prepare("INSERT INTO probe_assessments (session_id, study_day, written_at, author, cause, note_id, title, knows, breaks, misconceptions, build_from, covers) VALUES (1, '2026-12-02', 'x', '{}', ?, ?, ?, 'Lists', 'Halving', '[]', 'Counting', ?)").run(i + 1, row.noteId, row.title, JSON.stringify([row.noteId]));
    }
    const query = fakeQuery(async (ctx) => {
      await run(ctx);
      await ctx.callTool({ units: [{ cause: 1, ...lesson }, { cause: 2, ...lesson }] });
      return [resultOk()];
    });
    const taught = await writeReteach({ db, notes: store, studyDir: study.dir, call: { query, tempRoot: study.dir, codeChecking: checking } }, 1);
    assert.ok(taught.ok, JSON.stringify(taught));
    assert.deepEqual(asked, ["py", "cp", "py", "cp"]);
    assert.deepEqual(cpp.verbs(), ["run", "run"]);
  } finally {
    study.dispose();
  }
});

test("Practice stays with its entry's course and a named language, and a shared note's library request goes to the course that offered the language", async () => {
  const study = tempStudy();
  try {
    const { checking, asked } = sharedChecking();
    const deps = { db: study.db, codeChecking: checking };
    assert.equal(await openCodeTool(deps, "py", "practice_writer", { language: "cpp", tests: true }), null);
    assert.deepEqual((await openCodeTool(deps, "cp", "practice_writer", { language: "cpp", tests: true }))?.languages, ["cpp"]);
    assert.equal(await openCodeTool(deps, "py", "practice_judge", { language: "cpp", later: true }), null);
    assert.deepEqual(asked, ["py", "cp", "py"]);
    holdBoth(study.db, "lib-01", ["cp", "py"]);
    const open = await openCodeTool(deps, ["lib-01"], "teacher");
    assert.deepEqual(open?.languages.sort(), ["cpp", "python"]);
    const ask = open?.tools.find((t) => t.name === "ask_for_library")!;
    await ask.run({ language: "python", name: "scipy", why: "Check the curve." });
    assert.equal(study.db.prepare("SELECT subject_code FROM library_requests").get()?.subject_code, "py");
  } finally {
    study.dispose();
  }
});

test("the question writer is offered the tool for its concept's subject, and a clean run lets its key say checked", async () => {
  const study = tempStudy();
  try {
    const { runner, offer } = fakeDocker((verb) => (verb === "run" ? { stdout: "10.0\n" } : undefined));
    const decision = offering(offer);
    const query = teacherWhoRuns([question(computed("log2(1024) = 10", true))], async (ctx) => void (await ctx.callAppTool("run_code", { language: "python", code: "import math; print(math.log2(1024))" })));
    // The question writer's tool is named write_review_question; the fake finds it as the first allowed tool.
    const done = await writeReviewQuestion({ db: study.db, query, tempRoot: study.dir, clock: () => NOW, codeChecking: decision }, reviewInput());
    assert.ok(done.ok, JSON.stringify(done));
    assert.deepEqual(decision.asked, ["cd"]);
    assert.deepEqual(query.seen[0]?.options.allowedTools?.slice(1), ["mcp__ottos__run_code", "mcp__ottos__ask_for_library", "mcp__ottos__decline"]);
    const system = String(query.seen[0]?.options.systemPrompt);
    assert.ok(system.startsWith(REVIEW_WRITER_BRIEF));
    assert.match(system, /## Running code/);
    assert.deepEqual(done.written.question.source, { type: "computed", how: "log2(1024) = 10", checked: true });
    assert.equal(runner.verbs()[0], "run");
    const logged = JSON.parse((study.db.prepare("SELECT data FROM events WHERE kind = 'code_run'").get() as { data: string }).data) as { job: string };
    assert.equal(logged.job, "review_writer");
  } finally {
    study.dispose();
  }
});

test("the question writer's claim of checked is refused with no clean run; without the tool the field does not exist and its request is unchanged", async () => {
  const study = tempStudy();
  try {
    const { offer } = fakeDocker();
    const refusedOnce = teacherWhoRuns([question(computed("by hand", true)), question(computed("by hand"))], null);
    const retry = await writeReviewQuestion({ db: study.db, query: refusedOnce, tempRoot: study.dir, codeChecking: offering(offer) }, reviewInput());
    assert.ok(retry.ok);
    assert.equal(retry.refusals.length, 1);
    assert.match(retry.refusals[0]?.[0] ?? "", /source: the working is marked "checked", but you did not run any code/);
    assert.deepEqual(retry.written.question.source, { type: "computed", how: "by hand" });

    // No tool: the request is as before, and the strict format refuses a "checked" it never offered.
    const plain = teacherWhoRuns([question(computed("by hand"))], null);
    const done = await writeReviewQuestion({ db: study.db, query: plain, tempRoot: study.dir }, reviewInput());
    assert.ok(done.ok);
    assert.equal(plain.seen[0]?.options.systemPrompt, `${REVIEW_WRITER_BRIEF}\n\nGive your answer by calling the write_review_question tool, once. Do not answer in plain text. ${declineRule(DECLINE_TOOL)}`);
    assert.deepEqual(plain.seen[0]?.options.allowedTools?.slice(1), ["mcp__ottos__decline"]);
    assert.doesNotMatch(JSON.stringify(z.toJSONSchema(reviewQuestionSchema, { unrepresentable: "any" })), /"checked":/);
    assert.match(JSON.stringify(z.toJSONSchema(reviewQuestionSchemaWithCode, { unrepresentable: "any" })), /"checked":/);
    assert.equal(reviewQuestionShape(lessonCtx).schema.safeParse(question(computed("x", true))).success, false);
  } finally {
    study.dispose();
  }
});

test("checkReviewQuestion holds a checked key to the runs", () => {
  const worked = new CodeRuns();
  worked.attempted = 1;
  worked.succeeded = 1;
  assert.match(checkReviewQuestion(question(computed("x", true)), lessonCtx).join("\n"), /marked "checked"/);
  assert.deepEqual(checkReviewQuestion(question(computed("x", true)), lessonCtx, worked), []);
});

// ---- The re-teach (the whole path is in review-conversation.test.ts) ---------------------------------------------------

test("the re-teach's format has checked only with the tool, and its units are held to the runs as lessons are", () => {
  assert.doesNotMatch(JSON.stringify(z.toJSONSchema(reteachSchema, { unrepresentable: "any" })), /"checked":/);
  assert.match(JSON.stringify(z.toJSONSchema(reteachSchemaWithCode, { unrepresentable: "any" })), /"checked":/);
  const lesson = lessonWithComputed(true);
  const reteach = { units: [{ cause: 1, win: lesson.win, goalLine: "", taught: lesson.taught, blocks: lesson.blocks }] } as never;
  const ctx = { causes: [{}], notes: lessonCtx.notes } as unknown as Pick<ReteachContext, "causes" | "notes">;
  assert.match(checkReteach(reteach, ctx, new CodeRuns()).join("\n"), /^units\.0\.blocks\.2\.answer\.source: the working is marked "checked"/);
  const worked = new CodeRuns();
  worked.attempted = 1;
  worked.succeeded = 1;
  assert.deepEqual(checkReteach(reteach, ctx, worked), []);
  assert.ok(reteachShape(ctx).schema !== reteachShape(ctx, undefined, worked).schema);
});

// ---- The call layer serves the tool to both providers ----------------------------------------------------------------------

test("run_code is an ordinary app tool: the call layer serves it, and a failed run is a reply, not a failed call", async () => {
  const study = tempStudy();
  try {
    const { offer } = fakeDocker((verb) => (verb === "run" ? { exitCode: 2, stderr: "SyntaxError\n" } : { exitCode: 1, stderr: "no such container" }));
    const opened = await openCodeTool({ db: study.db, codeChecking: offering(offer) }, "cd", "teacher");
    assert.ok(opened !== null);
    let reply = { text: "", isError: false };
    const query = fakeQuery(async (ctx) => {
      reply = await ctx.callAppTool("run_code", { language: "python", code: "def" });
      return [resultOk()];
    });
    const out = await runModelCall(
      { db: study.db, query, tempRoot: study.dir },
      { job: "smoke_test", system: "s", prompt: "p", shape: { name: "give", description: "d", schema: z.object({ ok: z.boolean() }) }, tools: [opened.tool] },
    );
    assert.equal(out.ok, false, "this fake never answers; the point is the tool");
    assert.equal(reply.isError, true);
    assert.match(reply.text, /The code failed \(exit code 2\)/);
  } finally {
    study.dispose();
  }
});

// ---- The real engine (only with OTTO_DOCKER_TESTS=1, and only with python:3.13-slim already in Docker; nothing is pulled) ----

test("with the real engine: run_code gives back what Python printed, a plain error reply for broken code, and counts the runs", { skip: process.env["OTTO_DOCKER_TESTS"] !== "1" && "set OTTO_DOCKER_TESTS=1 to run against the real Docker engine" }, async () => {
  const study = tempStudy();
  try {
    const { spawnRunner } = await import("../src/core/containers/command-runner.ts");
    const { findDocker, dockerCliOf } = await import("../src/core/containers/docker.ts");
    const docker = dockerCliOf(spawnRunner, await findDocker(spawnRunner));
    assert.ok(docker !== null, "Docker's engine must be running");
    const runs = new CodeRuns();
    const tool = makeRunCodeTool({ docker, languages: [{ language: "python", image: BASE, base: BASE, libraries: [] }] }, { db: study.db, job: "teacher", subject: "cd" }, runs);
    const good = await tool.run({ language: "python", code: "print(2**10)" });
    assert.match(good.text, /1024/);
    assert.equal(good.isError, false);
    const bad = await tool.run({ language: "python", code: "print(1/0)" });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /ZeroDivisionError/);
    assert.deepEqual({ attempted: runs.attempted, succeeded: runs.succeeded }, { attempted: 2, succeeded: 1 });
  } finally {
    study.dispose();
  }
});

// ---- More than one language (RD-64) ---------------------------------------------------------------------------------------

const GO_IMAGE = "otto-check/cd:go111";
const JS_IMAGE = "otto-check/cd:js222";

/** A subject with a Python container, a JavaScript one with lodash, and a Go one: the offer a call would get. */
function threeLanguages(answer: (verb: string) => Reply = () => undefined): { runner: FakeRunner; offer: CodeOffer } {
  const runner = new FakeRunner((c) => answer(c.args[0] ?? ""));
  return {
    runner,
    offer: {
      docker: new DockerCli(runner, "docker"),
      languages: [
        { language: "python", image: "otto-check/cd:abc123", base: BASE, libraries: LIBRARIES },
        { language: "javascript", image: JS_IMAGE, base: "node:24-slim", libraries: [{ name: "lodash", version: "4.17.21" }] },
        { language: "go", image: GO_IMAGE, base: "golang:1.26", libraries: [] },
      ],
    },
  };
}

test("run_code has a language field that offers exactly the ready languages, and a run goes to that language's container with its own program", async () => {
  const study = tempStudy();
  try {
    const { runner, offer } = threeLanguages((verb) => (verb === "run" ? { stdout: "hi\n" } : undefined));
    const runs = new CodeRuns();
    const tool = makeRunCodeTool(offer, { db: study.db, clock: () => NOW, job: "teacher", subject: "cd" }, runs);
    const fields = z.object(tool.fields);
    const language = z.toJSONSchema(fields).properties?.["language"] as { enum: string[] } | undefined;
    assert.deepEqual(language?.enum, ["python", "javascript", "go"]);
    assert.equal(fields.safeParse({ language: "rust", code: "x" }).success, false, "a language with no ready box cannot be asked for");

    await tool.run({ language: "go", code: "package main\nfunc main() {}" });
    const call = runner.calls[0];
    assert.ok(call?.args.includes(GO_IMAGE));
    assert.deepEqual(call?.args.slice(-3, -1), ["sh", "-c"]);
    assert.match(call?.args.at(-1) ?? "", /go run \/work\/main\.go$/);
    assert.ok(call?.args.some((a) => a.startsWith("/work:rw,exec")), "a compiled language gets the scratch space");
    assert.equal(call?.options.input, "package main\nfunc main() {}");

    await tool.run({ language: "python", code: "print(1)" });
    assert.ok(!runner.calls[1]?.args.some((a) => a.startsWith("/work:")), "Python never does");
    const logged = (study.db.prepare("SELECT data FROM events WHERE kind = 'code_run' ORDER BY id").all() as { data: string }[]).map((r) => (JSON.parse(r.data) as { language: string }).language);
    assert.deepEqual(logged, ["go", "python"]);

    // A language that is not ready is answered in words and runs nothing.
    const none = await tool.run({ language: "ruby", code: "puts 1" });
    assert.equal(none.isError, true);
    assert.match(none.text, /No ruby box is ready/);
    assert.equal(runner.calls.length, 2);
    assert.deepEqual({ attempted: runs.attempted, succeeded: runs.succeeded }, { attempted: 2, succeeded: 2 });
  } finally {
    study.dispose();
  }
});

test("a run that times out says the language's own limit, and 'checked' counts a clean run of any language", async () => {
  const study = tempStudy();
  try {
    const { offer } = threeLanguages((verb) => (verb === "run" ? { exitCode: null, timedOut: true } : undefined));
    const runs = new CodeRuns();
    const tool = makeRunCodeTool(offer, { db: study.db, job: "teacher", subject: "cd" }, runs);
    const slow = await tool.run({ language: "go", code: "for {}" });
    assert.match(slow.text, /longer than 20 seconds/);
    assert.equal(runs.succeeded, 0);
    const ok = threeLanguages((verb) => (verb === "run" ? { stdout: "3\n" } : undefined));
    const okRuns = new CodeRuns();
    await makeRunCodeTool(ok.offer, { db: study.db, job: "teacher", subject: "cd" }, okRuns).run({ language: "javascript", code: "console.log(3)" });
    assert.equal(checkedClaimProblem(okRuns, "p"), null, "a clean JavaScript run lets a claim stand, as a Python run does");
  } finally {
    study.dispose();
  }
});

test("the rules list each ready language with its image, how to write the code, its libraries and its time, and say how SQL is checked", () => {
  const { offer } = threeLanguages();
  const text = codeToolRules(offer);
  assert.match(text, /- python \(Python\), a sealed box built on python:3\.13-slim\..*numpy 2\.1\.0, sympy 1\.13\.3/);
  assert.match(text, /- javascript \(JavaScript and TypeScript\), a sealed box built on node:24-slim\..*these libraries \(from npm\): lodash 4\.17\.21/);
  assert.match(text, /- go \(Go\), a sealed box built on golang:1\.26\..*the app cannot add libraries for Go yet/);
  assert.match(text, /compile error comes back as a failed run/, "a compiled language says what a compile error is");
  assert.match(text, /Give the language each time you call it/);
  assert.match(text, /SQL has no box of its own: to check SQL, run it in Python with the built-in sqlite3 module/);
  assert.match(text, /set "checked" to true/, "the checked rule is unchanged");
  // Without a Python box SQL cannot be run, and the rules say so instead of pointing at a box that is not there.
  const goOnly = codeToolRules({ languages: [offer.languages[2] as CodeOffer["languages"][number]] });
  assert.match(goOnly, /no Python box is ready for this subject, so SQL cannot be run here/);
  assert.doesNotMatch(goOnly, /numpy/);
});

test("a request for a library of a language with no library index is answered plainly and is not recorded; npm requests are recorded for JavaScript", async () => {
  const study = tempStudy();
  try {
    const { offer } = threeLanguages();
    const opened = await openCodeTool({ db: study.db, codeChecking: offering(offer) }, "cd", "teacher");
    assert.ok(opened !== null);
    const ask = opened.tools.find((t) => t.name === "ask_for_library");
    assert.ok(ask !== undefined);

    const go = await ask.run({ language: "go", name: "github.com/x/y", why: "A helper" });
    assert.match(go.text, /cannot add libraries for Go yet, so nothing was recorded/);
    assert.notEqual(go.isError, true);
    const absent = await ask.run({ language: "ruby", name: "nokogiri", why: "Parses." });
    assert.match(absent.text, /No ruby box is ready/);

    const js = await ask.run({ language: "javascript", name: "date-fns", why: "Checks the date sums." });
    assert.match(js.text, /Noted\. date-fns is not in the JavaScript and TypeScript box/);
    const have = await ask.run({ language: "javascript", name: "Lodash", why: "already there" });
    assert.match(have.text, /already in the JavaScript and TypeScript box/);
    const bad = await ask.run({ language: "javascript", name: "not a name!", why: "x" });
    assert.match(bad.text, /not understood/);
    const rows = study.db.prepare("SELECT language, name, name_key FROM library_requests").all() as { language: string; name: string; name_key: string }[];
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ language: "javascript", name: "date-fns", name_key: "javascript:date-fns" }]);
    // The same name for Python is its own request, not a repeat.
    await ask.run({ language: "python", name: "date-fns", why: "Hm" });
    assert.equal((study.db.prepare("SELECT count(*) AS n FROM library_requests").get() as { n: number }).n, 2);
  } finally {
    study.dispose();
  }
});

test("the offer holds one container for each language, the subject's current one first, and leaves out a language whose container is gone", async () => {
  const study = tempStudy();
  try {
    const rec = (reference: string, language: "python" | "javascript" | "go", base: string, libs: { name: string; version: string }[] = []) =>
      recordContainer(study.db, { reference, kind: "checking", recipe: { language, base, libraries: libs }, sizeBytes: 1 }, "cd", () => NOW);
    rec("otto-check/cd:py-old", "python", BASE);
    rec("otto-check/cd:py-new", "python", BASE, LIBRARIES);
    rec(JS_IMAGE, "javascript", "node:24-slim", [{ name: "lodash", version: "4.17.21" }]);
    rec(GO_IMAGE, "go", "golang:1.26");
    const has = new Set(["otto-check/cd:py-old", "otto-check/cd:py-new", JS_IMAGE, GO_IMAGE]);
    const runner = new FakeRunner((c) => {
      if (c.args[0] === "version") return { stdout: "27.3.1\n" };
      if (c.args[0] === "image") return has.has(c.args[4] ?? "") ? { stdout: "1\n" } : { exitCode: 1 };
      return undefined;
    });
    const checking = dockerCodeChecking(study.db, runner);
    // With no current container recorded the newest of a language is offered.
    let offer = await checking.offerFor("cd");
    assert.deepEqual(offer?.languages.map((l) => [l.language, l.image]), [["python", "otto-check/cd:py-new"], ["javascript", JS_IMAGE], ["go", GO_IMAGE]], "in the table's order");
    // The finder's current container for a language wins.
    study.db.prepare("INSERT INTO tool_finds (subject_code, status, references_by_language) VALUES ('cd', 'ready', ?)").run(JSON.stringify({ python: "otto-check/cd:py-old" }));
    offer = await checking.offerFor("cd");
    assert.equal(offer?.languages[0]?.image, "otto-check/cd:py-old");
    // The user removed the Go container in Docker Desktop: Go is left out, the others stay.
    has.delete(GO_IMAGE);
    offer = await checking.offerFor("cd");
    assert.deepEqual(offer?.languages.map((l) => l.language), ["python", "javascript"]);
    has.clear();
    assert.equal(await checking.offerFor("cd"), null);
  } finally {
    study.dispose();
  }
});
