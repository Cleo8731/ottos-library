// The tool finder (milestone 2b, step 3: RD-61): the job, what it reads, the registry checks of what it names, the yes
// card's data, downloading after the yes, "Find tools again", the one-time offer, and a writer's request for a library.
// The model, Docker and the registries are all fakes: nothing is downloaded, built or asked of the network.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { JOBS, SETTINGS_JOBS, groupOfJob, JOB_INFO } from "../src/core/calls/jobs.ts";
import type { PlanUsage } from "../src/core/calls/plan-usage.ts";
import { dockerCodeChecking, openCodeTool } from "../src/core/containers/code-tool.ts";
import { ToolFinder } from "../src/core/containers/finder.ts";
import { finderPrompt, finderProblems } from "../src/core/containers/finder-job.ts";
import { PYTHON } from "../src/core/containers/languages.ts";
import { dismissOffer, getFind, getRequest, offerDismissed, recordRequest, requestsOf, totalDownloadBytes } from "../src/core/containers/finder-state.ts";
import { subjectTools, toolsView } from "../src/core/containers/finder-view.ts";
import { getContainer, listContainers } from "../src/core/containers/store.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { sizeText, type SubjectToolsView } from "../src/shared/finder.ts";
import { FakeNetwork, FakeRunner, NOT_FOUND } from "./helpers/fake-docker.ts";
import { fakeQuery, resultError, resultOk, type FakeQuery } from "./helpers/fake-query.ts";
import { firstRun, fixture, type Fixture } from "./helpers/librarian-fixture.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

// ---- Fakes ------------------------------------------------------------------------------------------------------

const DEFAULT_BASE = PYTHON.image;
const hubUrl = (tag: string, repository = "python"): string => `https://hub.docker.com/v2/repositories/library/${repository}/tags/${tag}`;
const npm = (name: string, version: string, unpackedSize: number) => ({ status: 200, json: { name, version, dist: { unpackedSize } } });
const hubTag = (bytes: number) => ({ status: 200, json: { images: [{ architecture: "amd64", os: "linux", size: bytes }, { architecture: "arm64", os: "linux", size: bytes }] } });
const pypi = (name: string, version: string, bytes: number) => ({
  status: 200,
  json: { info: { name, version }, urls: [{ filename: `${name}-${version}-py3-none-any.whl`, size: bytes, packagetype: "bdist_wheel", yanked: false }] },
});
const notFound = { status: 404, json: null };

/** The registries: Docker Hub knows python 3.13 and 3.12; PyPI knows sympy, numpy and scipy; anything else is not found, or unreachable when a name is in `down`. */
function registries(down: string[] = []): FakeNetwork {
  const table: Record<string, { status: number; json: unknown }> = {
    [hubUrl("3.13-slim")]: hubTag(43_000_000),
    [hubUrl("3.12-slim")]: hubTag(42_000_000),
    "https://pypi.org/pypi/sympy/json": pypi("sympy", "1.14.0", 6_300_000),
    "https://pypi.org/pypi/numpy/json": pypi("numpy", "2.5.5", 15_700_000),
    "https://pypi.org/pypi/scipy/json": pypi("scipy", "1.16.0", 35_000_000),
    "https://pypi.org/pypi/pandas/json": pypi("pandas", "2.3.0", 12_000_000),
    "https://pypi.org/pypi/sympyy/json": notFound,
    [hubUrl("3.99-slim")]: notFound,
    [hubUrl("24-slim", "node")]: hubTag(81_000_000),
    [hubUrl("99-slim", "node")]: notFound,
    [hubUrl("15", "gcc")]: hubTag(553_000_000),
    [hubUrl("1.26", "golang")]: hubTag(313_000_000),
    [hubUrl("4.6.2", "r-base")]: hubTag(387_000_000),
    "https://registry.npmjs.org/lodash/latest": npm("lodash", "4.17.21", 1_410_000),
    "https://registry.npmjs.org/date-fns/latest": npm("date-fns", "4.1.0", 22_000_000),
    "https://registry.npmjs.org/lodahs/latest": notFound,
  };
  for (const name of down) delete table[name];
  return new FakeNetwork(table);
}

interface DockerOptions {
  running?: boolean;
  missing?: boolean;
  has?: string[];
  pullFails?: boolean;
  buildFails?: boolean;
  /** A build of a container on this base image fails; others work. */
  buildFailsFor?: string;
  /** A pull waits for this before it finishes, so a test can look at the card while it runs. */
  pullGate?: Promise<void>;
  /** A build waits for this before it finishes. */
  buildGate?: Promise<void>;
}

/** A Docker that knows which images it has, pulls and builds them, and can be made to fail. */
function fakeDocker(options: DockerOptions = {}): { runner: FakeRunner; has: Set<string>; options: DockerOptions } {
  const has = new Set(options.has ?? []);
  const runner = new FakeRunner(async (c) => {
    const [verb, sub] = c.args;
    if (verb === "version") return options.missing === true ? NOT_FOUND : options.running === false ? { exitCode: 1, stderr: "cannot connect to the docker API" } : { stdout: "29.8.0\n" };
    if (verb === "image" && sub === "inspect") return has.has(c.args[4] ?? "") ? { stdout: "130000000\n" } : { exitCode: 1 };
    if (verb === "pull") {
      if (options.pullFails === true) return { exitCode: 1, stderr: "Error response from daemon: denied\n" };
      c.options.onLine?.("aaaaaaaaaaaa: Pull complete", "stdout");
      await options.pullGate;
      has.add(c.args[1] ?? "");
      return {};
    }
    if (verb === "build") {
      if (options.buildFails === true || (options.buildFailsFor !== undefined && (c.options.input ?? "").startsWith(`FROM ${options.buildFailsFor}\n`))) return { exitCode: 1, stderr: "ERROR: no matching distribution\n" };
      c.options.onLine?.("#5 [2/2] RUN pip install", "stdout");
      await options.buildGate;
      has.add(c.args[c.args.indexOf("--tag") + 1] ?? "");
      return {};
    }
    return undefined;
  });
  return { runner, has, options };
}

type Answer = Record<string, unknown>;

/**
 * What a good finder answer looks like: Python with sympy and numpy. `base` and `libraries` in `over` change that one Python
 * entry; `languages` replaces the whole list.
 */
const goodAnswer = (over: Answer = {}): Answer => {
  const { base, libraries, languages, ...rest } = over;
  return {
    checkable: true,
    summary: "Code can check the sums in this course.",
    languages: languages ?? [
      {
        language: "python",
        base: base ?? DEFAULT_BASE,
        libraries: libraries ?? [
          { name: "sympy", why: "Checks the algebra in Binary search." },
          { name: "numpy", why: "Checks the tables in Hash map." },
        ],
      },
    ],
    ...rest,
  };
};

/** The finder's model: each call gives the next answer ("error" is a call that fails). */
function finderModel(answers: (Answer | "error")[]): FakeQuery {
  let n = 0;
  return fakeQuery(async (ctx) => {
    const answer = answers[Math.min(n++, answers.length - 1)] ?? goodAnswer();
    if (answer === "error") return [resultError("something odd")];
    await ctx.callTool(answer);
    return [resultOk()];
  });
}

interface Rig {
  f: Fixture;
  finder: ToolFinder;
  model: FakeQuery;
  docker: ReturnType<typeof fakeDocker>;
  network: FakeNetwork;
  changes: { count: number };
  stopNowCalls: number[];
}

/** A course that has had its yes (subject "cd", Taught), a finder over fakes, and the Librarian wired to start it. */
async function rig(answers: (Answer | "error")[] = [goodAnswer()], options: { docker?: DockerOptions; network?: FakeNetwork; hook?: boolean } = {}): Promise<Rig> {
  const model = finderModel(answers);
  const docker = fakeDocker(options.docker ?? { has: [DEFAULT_BASE] });
  const network = options.network ?? registries();
  const changes = { count: 0 };
  const stopNowCalls: number[] = [];
  // A plan-usage stand-in that fails a test if the usage stop is ever asked about: the finder follows the user's press.
  const usage = {
    callStarted: () => ({}),
    callEnded: async () => undefined,
    noteEvent: () => undefined,
    stopNow: () => {
      stopNowCalls.push(1);
      return { until: "2099-01-01T00:00:00.000Z" };
    },
  } as unknown as PlanUsage;
  let finder: ToolFinder | undefined;
  const f = await fixture({}, options.hook === false ? {} : { onCourseApproved: (subject: string) => void finder?.find(subject) });
  finder = new ToolFinder({ db: f.study.db, clock: () => f.now.value, call: { query: model, tempRoot: f.study.dir }, usage, network, runner: docker.runner, onChange: () => void (changes.count += 1) });
  firstRun(f);
  f.librarian.start();
  await f.librarian.idle();
  return { f, finder, model, docker, network, changes, stopNowCalls };
}

/** Waits for the Librarian's notes and the finder to finish, then closes the study folder. */
async function end(r: Rig): Promise<void> {
  await r.f.librarian.idle();
  await r.finder.idle();
  r.f.dispose();
}

/** Lets what a test started in the background run as far as it can before it waits on something. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const approve = async (r: Rig, subject = "cd"): Promise<void> => {
  r.f.librarian.approve(subject);
  await r.finder.idle();
};

// ---- The job -------------------------------------------------------------------------------------------------------

test("the tool finder is its own job: Opus 5.5 at high effort, labelled Tool finder, in Settings' Library group", () => {
  assert.deepEqual({ model: JOBS.tool_finder.model, effort: JOBS.tool_finder.effort }, { model: "claude-opus-5-5", effort: "high" });
  assert.ok((SETTINGS_JOBS as readonly string[]).includes("tool_finder"));
  assert.equal(groupOfJob("tool_finder"), "library");
  assert.equal(JOB_INFO.tool_finder.label, "Tool finder");
});

test("migrations 20 and 21 make the finder's tables", async () => {
  assert.ok(MIGRATIONS.some((m) => m.version === 20) && MIGRATIONS.some((m) => m.version === 21));
  const r = await rig();
  try {
    const tables = r.f.study.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => (t as { name: string }).name);
    for (const t of ["tool_finds", "tool_offers_dismissed", "library_requests"]) assert.ok(tables.includes(t), t);
  } finally {
    await end(r);
  }
});

test("the finder is told the subject, its kind and each concept's idea, may search the web, and is held to Python images and real names", async () => {
  const r = await rig();
  try {
    await approve(r);
    const seen = r.model.seen[0];
    assert.match(seen?.prompt ?? "", /Subject: Coding/);
    assert.match(seen?.prompt ?? "", /planned from the web/);
    assert.match(seen?.prompt ?? "", /- Binary search: Binary search finds an item in a sorted list by halving the range at each step\./);
    assert.ok(seen?.options.allowedTools?.includes("WebSearch"), "it has web search");
    assert.match(finderPrompt({ subjectName: "Notes", mode: "course", concepts: [] }), /made from the learner's own pages/);

    const entry = { language: "python", base: "python:3.13-slim", libraries: [{ name: "sympy", why: "y" }] };
    const answer = { checkable: true, summary: "x", languages: [entry] };
    assert.deepEqual(finderProblems(answer), []);
    const withEntry = (over: Record<string, unknown>) => ({ ...answer, languages: [{ ...entry, ...over }] });
    assert.match(finderProblems(withEntry({ base: "node:22" }))[0] ?? "", /languages\.0\.base: "node:22" is not an official Python image/);
    assert.match(finderProblems(withEntry({ base: "python:3.13-alpine" }))[0] ?? "", /not an official Python image/);
    assert.match(finderProblems(withEntry({ libraries: [{ name: "sym py!", why: "y" }] }))[0] ?? "", /not a library name on PyPI/);
    assert.match(finderProblems(withEntry({ libraries: [{ name: "sympy", why: "y" }, { name: "SymPy", why: "z" }] }))[0] ?? "", /named twice/);
    assert.match(finderProblems({ ...answer, checkable: false })[0] ?? "", /has no languages/);
    assert.match(finderProblems({ ...answer, languages: [] })[0] ?? "", /needs at least one language/);
  } finally {
    await end(r);
  }
});

// ---- After the yes -------------------------------------------------------------------------------------------------

test("the plan's yes starts the finder in the background, past the usage stop, and the yes does not wait for it", async () => {
  const r = await rig();
  try {
    r.f.librarian.approve("cd");
    // approve returned at once; the finder has only started.
    assert.equal(getFind(r.f.study.db, "cd")?.status, "finding");
    await r.finder.idle();
    const row = getFind(r.f.study.db, "cd");
    assert.equal(row?.status, "picked");
    assert.equal(r.stopNowCalls.length, 0, "the usage stop was never asked about");
    // The other subject has had no yes, so the finder has not run for it.
    assert.equal(getFind(r.f.study.db, "sd"), null);
    assert.equal(r.model.seen.length, 1);
  } finally {
    await end(r);
  }
});

test("every name is checked in the registries: the pick carries versions and sizes, a name not found is dropped and listed, the base falls back to the default", async () => {
  const r = await rig([goodAnswer({ base: "python:3.99-slim", libraries: [{ name: "sympy", why: "Checks algebra." }, { name: "sympyy", why: "A typo." }, { name: "numpy", why: "Tables." }] })]);
  try {
    await approve(r);
    const pick = getFind(r.f.study.db, "cd")?.pick;
    const python = pick?.languages[0];
    assert.equal(python?.language, "python");
    assert.equal(python?.base.name, DEFAULT_BASE);
    assert.equal(python?.base.downloadBytes, 43_000_000);
    assert.equal(python?.base.present, true, "Docker already has the base");
    assert.deepEqual(
      python?.libraries.map((l) => [l.name, l.version, l.downloadBytes, l.why, l.ticked]),
      [
        ["sympy", "1.14.0", 6_300_000, "Checks algebra.", true],
        ["numpy", "2.5.5", 15_700_000, "Tables.", true],
      ],
    );
    assert.deepEqual(pick?.notFound.map((n) => [n.name, n.kind]), [["python:3.99-slim", "container"], ["sympyy", "library"]]);
    // The total leaves out a base Docker already has.
    assert.equal(pick === undefined || pick === null ? null : totalDownloadBytes(pick), 22_000_000);
    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.equal(view.stage, "pick");
    assert.equal(view.pick?.totalBytes, 22_000_000);
    assert.deepEqual(view.pick?.notFound.map((n) => n.name), ["python:3.99-slim", "sympyy"]);
    assert.deepEqual(view.pick?.languages.map((l) => [l.language, l.name, l.indexName, l.ticked]), [["python", "Python", "PyPI", true]]);
    const events = r.f.study.db.prepare("SELECT kind, data FROM events WHERE kind LIKE 'tool_finder_%' ORDER BY id").all() as { kind: string; data: string }[];
    assert.deepEqual(events.map((e) => e.kind), ["tool_finder_started", "tool_finder_picked"]);
    assert.deepEqual(JSON.parse(events[1]?.data ?? "{}").notFound, ["python:3.99-slim", "sympyy"]);
  } finally {
    await end(r);
  }
});

test("a registry that cannot be reached fails the find with Try again; it never drops a good name as not found", async () => {
  const r = await rig([goodAnswer()], { network: registries(["https://pypi.org/pypi/numpy/json"]) });
  try {
    await approve(r);
    const row = getFind(r.f.study.db, "cd");
    assert.equal(row?.status, "failed");
    assert.match(row?.note ?? "", /PyPI could not be reached.*Check your internet connection\.$/);
    assert.equal(row?.pick, null);
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").stage, "failed");
  } finally {
    await end(r);
  }
});

test("a finder call that fails shows on the card with Try again, and pressing it asks again; nothing starts by itself", async () => {
  const r = await rig(["error", goodAnswer()]);
  try {
    await approve(r);
    assert.equal(getFind(r.f.study.db, "cd")?.status, "failed");
    assert.match(getFind(r.f.study.db, "cd")?.note ?? "", /^Looking for the checking tools did not work out/);
    assert.equal(r.model.seen.length, 1, "no second call by itself");
    assert.equal(r.finder.find("cd"), true);
    await r.finder.idle();
    assert.equal(getFind(r.f.study.db, "cd")?.status, "picked");
    assert.equal(r.model.seen.length, 2);
    assert.equal(r.stopNowCalls.length, 0);
  } finally {
    await end(r);
  }
});

test("a course that no code would check gets a plain line and nothing to download; no registry is asked", async () => {
  const r = await rig([{ checkable: false, summary: "This course is plain facts, so no code would check any of it.", languages: [] }]);
  try {
    await approve(r);
    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.equal(view.stage, "nothing");
    assert.match(view.note ?? "", /plain facts/);
    assert.equal(view.pick, null);
    assert.equal(r.network.requested.length, 0);
  } finally {
    await end(r);
  }
});

test("Python alone is a fine pick: a checkable course with no libraries still offers the base", async () => {
  const r = await rig([goodAnswer({ libraries: [] })]);
  try {
    await approve(r);
    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.equal(view.stage, "pick");
    assert.deepEqual(view.pick?.languages[0]?.libraries, []);
  } finally {
    await end(r);
  }
});

test("the finder does not run for a course with no yes, nor while it or a download is already at work", async () => {
  const r = await rig([goodAnswer()], { hook: false });
  try {
    assert.equal(r.finder.find("cd"), false, "the plan has not had its yes");
    r.f.librarian.approve("cd");
    assert.equal(getFind(r.f.study.db, "cd"), null, "a Librarian with no hook starts nothing");
    assert.equal(r.finder.find("cd"), true);
    assert.equal(r.finder.find("cd"), false, "already at work");
    await r.finder.idle();
    assert.equal(r.model.seen.length, 1);
  } finally {
    await end(r);
  }
});

// ---- The yes ------------------------------------------------------------------------------------------------------

test("the user's yes builds the checking container from the ticked libraries only, records it for the subject, and keeps the card's pick", async () => {
  const r = await rig();
  try {
    await approve(r);
    r.finder.setTicked("cd", "python", "numpy", false);
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").pick?.totalBytes, 6_300_000);
    assert.deepEqual(await r.finder.download("cd"), { ok: true });
    assert.equal(getFind(r.f.study.db, "cd")?.status, "downloading");
    await r.finder.idle();
    const row = getFind(r.f.study.db, "cd");
    assert.equal(row?.status, "ready");
    assert.ok(row?.references.python?.startsWith("otto-check/python:"));
    const container = getContainer(r.f.study.db, row?.references.python ?? "");
    assert.deepEqual(container?.recipe, { language: "python", base: DEFAULT_BASE, libraries: [{ name: "sympy", version: "1.14.0" }] });
    assert.equal(container?.language, "python");
    assert.deepEqual(container?.subjects, ["cd"]);
    const build = r.docker.runner.calls.find((c) => c.args[0] === "build");
    assert.match(build?.options.input ?? "", /sympy==1\.14\.0/);
    assert.ok(!(build?.options.input ?? "").includes("numpy"), "the unticked library is not installed");
    assert.ok(!r.docker.runner.verbs().includes("pull"), "the base was already in Docker, so nothing was pulled");
    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.equal(view.stage, "ready");
    assert.deepEqual(view.containers.map((c) => [c.language, c.languageName, c.libraries]), [["python", "Python", [{ name: "sympy", version: "1.14.0" }]]]);
    const kinds = (r.f.study.db.prepare("SELECT kind FROM events WHERE kind LIKE 'tool_%' OR kind = 'checking_container_built' ORDER BY id").all() as { kind: string }[]).map((e) => e.kind);
    assert.deepEqual(kinds, ["tool_finder_started", "tool_finder_picked", "tool_download_started", "tool_base_ready", "checking_container_built"]);
  } finally {
    await end(r);
  }
});

test("a base Docker lacks is pulled first, with its progress shown on the card while it runs", async () => {
  let release = (): void => undefined;
  const pullGate = new Promise<void>((resolve) => (release = resolve));
  const r = await rig([goodAnswer()], { docker: { has: [], pullGate } });
  try {
    await approve(r);
    assert.equal(getFind(r.f.study.db, "cd")?.pick?.languages[0]?.base.present, false);
    // The base counts toward the total when Docker lacks it.
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").pick?.totalBytes, 43_000_000 + 6_300_000 + 15_700_000);
    await r.finder.download("cd");
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").stage, "downloading");
    await settle();
    // The terminal box shows each stage as it starts, with Docker's own lines under it.
    const during = subjectTools(r.f.study.db, r.finder, "cd").log ?? [];
    release();
    assert.deepEqual([during[0]?.tone, during[0]?.text], ["step", "Downloading the Python base, python:3.13-slim"]);
    assert.ok(during.slice(1).every((l) => l.tone === "out"), JSON.stringify(during));
    await r.finder.idle();
    assert.deepEqual(r.docker.runner.verbs().filter((v) => v === "pull" || v === "build"), ["pull", "build"]);
    assert.equal(getFind(r.f.study.db, "cd")?.status, "ready");
    // The lines stay after the download, and the last one says it is ready.
    const log = subjectTools(r.f.study.db, r.finder, "cd").log ?? [];
    assert.equal(log.filter((l) => l.tone === "step").length, 2);
    assert.equal(log.at(-1)?.tone, "ok");
    assert.match(log.at(-1)?.text ?? "", /^Python checking container ready/);
  } finally {
    await end(r);
  }
});

test("when Docker is missing or not running, Download waits and says so; nothing changes", async () => {
  for (const docker of [{ missing: true }, { running: false }] as DockerOptions[]) {
    const r = await rig([goodAnswer()], { docker });
    try {
      await approve(r);
      const result = await r.finder.download("cd");
      assert.equal(result.ok, false);
      assert.match(!result.ok ? result.reason : "", /Docker Desktop did not start\. Open it from the Start menu, then try again\./);
      assert.equal(getFind(r.f.study.db, "cd")?.status, "picked");
      assert.equal(listContainers(r.f.study.db).length, 0);
      const view = await toolsView(r.f.study.db, r.finder, async () => (docker.missing === true ? "missing" : "stopped"));
      assert.equal(view.docker, docker.missing === true ? "missing" : "stopped");
    } finally {
      await end(r);
    }
  }
});

test("a failed download or build keeps the card, with the reason, and Try again goes on", async () => {
  const r = await rig([goodAnswer()], { docker: { has: [DEFAULT_BASE], buildFails: true } });
  try {
    await approve(r);
    await r.finder.download("cd");
    await r.finder.idle();
    const row = getFind(r.f.study.db, "cd");
    assert.equal(row?.status, "picked", "the card stays");
    assert.match(row?.note ?? "", /no matching distribution/);
    assert.deepEqual(row?.references, {});
    assert.deepEqual(listContainers(r.f.study.db).map((c) => c.kind), ["image"], "only the base is recorded; no checking container was built");
    // Try again: the fake reads its options when a command runs, so this build works.
    r.docker.options.buildFails = false;
    assert.deepEqual(await r.finder.download("cd"), { ok: true });
    await r.finder.idle();
    assert.equal(getFind(r.f.study.db, "cd")?.status, "ready");
    assert.equal(getFind(r.f.study.db, "cd")?.note, null);
  } finally {
    await end(r);
  }

  const r2 = await rig([goodAnswer()], { docker: { has: [], pullFails: true } });
  try {
    await approve(r2);
    await r2.finder.download("cd");
    await r2.finder.idle();
    assert.match(getFind(r2.f.study.db, "cd")?.note ?? "", /denied/);
    assert.equal(getFind(r2.f.study.db, "cd")?.status, "picked");
    assert.ok(!r2.docker.runner.verbs().includes("build"), "no build after a failed pull");
  } finally {
    await end(r2);
  }
});

test("Not now puts the pick aside; a closed app leaves a stopped find or download as a card to press again", async () => {
  const r = await rig();
  try {
    await approve(r);
    r.finder.decline("cd");
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").stage, "declined");
    // A find and a download that were running when the app closed.
    const db = r.f.study.db;
    db.prepare("UPDATE tool_finds SET status = 'finding' WHERE subject_code = 'cd'").run();
    r.finder.start();
    assert.equal(getFind(db, "cd")?.status, "failed");
    assert.match(getFind(db, "cd")?.note ?? "", /app was closed/);
    db.prepare("UPDATE tool_finds SET status = 'downloading' WHERE subject_code = 'cd'").run();
    r.finder.start();
    assert.equal(getFind(db, "cd")?.status, "picked");
    await r.finder.idle();
  } finally {
    await end(r);
  }
});

// ---- Find tools again, and the one-time offer ----------------------------------------------------------------------

test("Find tools again replaces the card with a new pick; the built container stays the subject's until the new one is downloaded", async () => {
  const r = await rig([goodAnswer(), goodAnswer({ libraries: [{ name: "scipy", why: "Checks the stats." }] }), goodAnswer()]);
  try {
    await approve(r);
    await r.finder.download("cd");
    await r.finder.idle();
    const first = getFind(r.f.study.db, "cd")?.references.python ?? "";
    assert.ok(first.startsWith("otto-check/python:"));

    assert.equal(r.finder.find("cd"), true);
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").stage, "finding");
    assert.equal(getFind(r.f.study.db, "cd")?.references.python, first, "still the old container while it looks");
    await r.finder.idle();
    let view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.equal(view.stage, "pick");
    assert.deepEqual(view.pick?.languages[0]?.libraries.map((l) => l.name), ["scipy"], "the new pick replaced the old card");
    assert.deepEqual(view.containers[0]?.libraries.map((l) => l.name), ["sympy", "numpy"], "the old container is still shown as the one in use");

    await r.finder.download("cd");
    await r.finder.idle();
    const second = getFind(r.f.study.db, "cd")?.references.python ?? "";
    assert.notEqual(second, first);
    view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.deepEqual(view.containers[0]?.libraries.map((l) => l.name), ["scipy"]);

    // The code tool uses the subject's current container, not the oldest one it has.
    const offer = await dockerCodeChecking(r.f.study.db, r.docker.runner).offerFor("cd");
    assert.equal(offer?.languages[0]?.image, second);

    // Going back to the first recipe makes the first container current again, though it is the older one.
    r.finder.find("cd");
    await r.finder.idle();
    await r.finder.download("cd");
    await r.finder.idle();
    assert.equal(getFind(r.f.study.db, "cd")?.references.python, first);
    assert.equal((await dockerCodeChecking(r.f.study.db, r.docker.runner).offerFor("cd"))?.languages[0]?.image, first);
  } finally {
    await end(r);
  }
});

test("a course approved before the finder existed gets a one-time offer; pressing it runs the finder, dismissing hides it for good", async () => {
  const r = await rig([goodAnswer()], { hook: false });
  try {
    // The two planners use the same fixture. Keep different concepts so both courses can be confirmed independently.
    r.f.librarian.setDropped("cd", "hash-map", true);
    r.f.librarian.setDropped("sd", "binary-search", true);
    r.f.librarian.setDropped("sd", "two-pointers", true);
    r.f.librarian.approve("cd");
    r.f.librarian.approve("sd");
    // Two approved courses with no finder row: both are offered, with no card shown for a plan that is not approved.
    const view = await toolsView(r.f.study.db, r.finder, async () => "running");
    assert.deepEqual(view.subjects.map((s) => [s.subject, s.stage]), [["cd", "offer"], ["sd", "offer"]]);
    assert.equal(view.docker, null, "Docker is not looked for when no card needs it");

    r.finder.dismissOffer("sd");
    assert.equal(offerDismissed(r.f.study.db, "sd"), true);
    assert.equal(subjectTools(r.f.study.db, r.finder, "sd").stage, "idle");
    // The dismissal is in the database, so it holds after a restart; "Find tools again" is still there for the course.
    assert.equal(r.finder.find("sd"), true);
    await r.finder.idle();
    assert.equal(getFind(r.f.study.db, "sd")?.status, "picked");

    assert.equal(r.finder.find("cd"), true);
    await r.finder.idle();
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").stage, "pick");
    assert.equal(offerDismissed(r.f.study.db, "cd"), false);
    dismissOffer(r.f.study.db, "cd");
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").stage, "pick", "a pick shows whatever the offer's state");
  } finally {
    await end(r);
  }
});

// ---- A writer asks for a library ---------------------------------------------------------------------------------

/** The tools a writer gets for subject "cd" once its checking container is built. */
async function writerTools(r: Rig) {
  await approve(r);
  await r.finder.download("cd");
  await r.finder.idle();
  const opened = await openCodeTool({ db: r.f.study.db, clock: () => r.f.now.value, codeChecking: dockerCodeChecking(r.f.study.db, r.docker.runner, () => r.finder.requestAsked()) }, "cd", "teacher");
  assert.ok(opened !== null);
  const ask = opened.tools.find((t) => t.name === "ask_for_library");
  assert.ok(ask !== undefined);
  return { opened, ask };
}

test("a writer's request is recorded, looked up with PyPI and shown as a small yes card; asking again, or for what the container has, shows nothing twice", async () => {
  const r = await rig();
  try {
    const { opened, ask } = await writerTools(r);
    assert.deepEqual(opened.tools.map((t) => t.name), ["run_code", "ask_for_library"]);
    assert.match(opened.rules, /ask_for_library/);

    const reply = await ask.run({ language: "python", name: "scipy", why: "Checks the t-test in Hash map." });
    assert.match(reply.text, /not in the Python box in this call/);
    assert.notEqual(reply.isError, true, "never fails the call");
    // It does nothing at once: no new container, and the lookup runs in the background.
    assert.equal(listContainers(r.f.study.db).filter((c) => c.kind === "checking").length, 1);
    await r.finder.idle();

    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.deepEqual(view.requests.map((q) => [q.name, q.version, q.downloadBytes, q.why]), [["scipy", "1.16.0", 35_000_000, "Checks the t-test in Hash map."]]);

    // The same library asked for again (even spelled differently, even by another job) is not a second card.
    await ask.run({ language: "python", name: "SciPy", why: "again" });
    // One the container already has is not recorded at all.
    const have = await ask.run({ language: "python", name: "sympy", why: "I forgot it is there" });
    assert.match(have.text, /already in the Python box/);
    assert.deepEqual(requestsOf(r.f.study.db, "cd", ["asked", "ready"]).map((q) => q.name), ["scipy"]);
    await r.finder.idle();
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").requests.length, 1);

    const events = (r.f.study.db.prepare("SELECT kind FROM events WHERE kind LIKE 'library_%' ORDER BY id").all() as { kind: string }[]).map((e) => e.kind);
    assert.deepEqual(events, ["library_requested", "library_request_ready"]);
  } finally {
    await end(r);
  }
});

test("a request that is not a name, or has no reason, is turned away in words and never fails the call", async () => {
  const r = await rig();
  try {
    const { ask } = await writerTools(r);
    for (const input of [{ language: "python", name: "not a name!", why: "x" }, { language: "python", name: "scipy", why: "  " }]) {
      const reply = await ask.run(input);
      assert.equal(reply.isError, undefined);
      assert.match(reply.text, /not understood/);
    }
    assert.deepEqual(requestsOf(r.f.study.db, null, ["asked", "ready", "not_found"]), []);
  } finally {
    await end(r);
  }
});

test("a requested library PyPI does not have is dropped quietly; one that could not be looked up waits and shows nothing", async () => {
  const r = await rig([goodAnswer()], { network: registries(["https://pypi.org/pypi/scipy/json"]) });
  try {
    const { ask } = await writerTools(r);
    await ask.run({ language: "python", name: "sympyy", why: "typo" });
    await ask.run({ language: "python", name: "scipy", why: "needs the net" });
    await r.finder.idle();
    const rows = requestsOf(r.f.study.db, "cd", ["asked", "ready", "not_found"]);
    assert.deepEqual(rows.map((q) => [q.name, q.status]), [["sympyy", "not_found"], ["scipy", "asked"]]);
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").requests.length, 0, "nothing to show for either");
  } finally {
    await end(r);
  }
});

test("Confirm all adds the shown libraries in order so a later build keeps the first addition", async () => {
  const r = await rig();
  try {
    const { ask } = await writerTools(r);
    for (const name of ["scipy", "pandas"]) await ask.run({ language: "python", name, why: "Checks the data." });
    await r.finder.idle();
    const view = () => subjectTools(r.f.study.db, r.finder, "cd");
    const ids = view().requests.map((q) => q.id);
    assert.equal(ids.length, 2);
    assert.deepEqual(await r.finder.confirmLibraries("cd", ids), { ok: true });
    assert.deepEqual(view().requests, []);
    assert.deepEqual(view().containers[0]?.libraries.map((l) => l.name).sort(), ["numpy", "pandas", "scipy", "sympy"]);
  } finally {
    await end(r);
  }
});

test("Add rebuilds the subject's checking container with the library in it; the new container becomes the current one", async () => {
  let release = (): void => undefined;
  const buildGate = new Promise<void>((resolve) => (release = resolve));
  const r = await rig();
  try {
    const { ask } = await writerTools(r);
    // Only the second build (the Add) waits.
    r.docker.options.buildGate = buildGate;
    await ask.run({ language: "python", name: "scipy", why: "Checks the t-test." });
    await r.finder.idle();
    const id = requestsOf(r.f.study.db, "cd", ["ready"])[0]?.id ?? 0;
    const before = getFind(r.f.study.db, "cd")?.references.python;

    assert.deepEqual(await r.finder.addRequest(id), { ok: true });
    await settle();
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").requests[0]?.adding, true, "the Add runs");
    assert.match(subjectTools(r.f.study.db, r.finder, "cd").log?.[0]?.text ?? "", /^Building the Python checking container again, with scipy/, "its stage shows in the terminal box");
    release();
    await r.finder.idle();
    const after = getFind(r.f.study.db, "cd")?.references.python;
    assert.notEqual(after, before);
    assert.deepEqual(
      getContainer(r.f.study.db, after ?? "")?.recipe?.libraries.map((l) => `${l.name} ${l.version}`),
      ["sympy 1.14.0", "numpy 2.5.5", "scipy 1.16.0"],
    );
    assert.equal(getRequest(r.f.study.db, id)?.status, "added");
    assert.deepEqual(subjectTools(r.f.study.db, r.finder, "cd").requests, [], "no card after it is added");
    assert.equal(getFind(r.f.study.db, "cd")?.status, "ready");
    // The code tool now offers the new container.
    assert.equal((await dockerCodeChecking(r.f.study.db, r.docker.runner).offerFor("cd"))?.languages[0]?.image, after);
    // And a writer asking for it again shows nothing.
    await r.finder.idle();
    assert.equal(recordRequest(r.f.study.db, { subject: "cd", language: "python", name: "scipy", why: "again", job: "teacher" }), false);
  } finally {
    await end(r);
  }
});

test("a failed Add keeps its card with the reason; Not now hides a request for good; Add needs Docker running", async () => {
  const r = await rig();
  try {
    const { ask } = await writerTools(r);
    await ask.run({ language: "python", name: "scipy", why: "Checks the t-test." });
    await r.finder.idle();
    const id = requestsOf(r.f.study.db, "cd", ["ready"])[0]?.id ?? 0;

    r.docker.options.buildFails = true;
    await r.finder.addRequest(id);
    await r.finder.idle();
    assert.equal(getRequest(r.f.study.db, id)?.status, "ready");
    assert.match(subjectTools(r.f.study.db, r.finder, "cd").requests[0]?.problem ?? "", /no matching distribution/);

    r.docker.options.running = false;
    const stopped = await r.finder.addRequest(id);
    assert.equal(stopped.ok, false);

    r.finder.dismissRequest(id);
    assert.deepEqual(subjectTools(r.f.study.db, r.finder, "cd").requests, []);
    assert.equal(recordRequest(r.f.study.db, { subject: "cd", language: "python", name: "scipy", why: "again", job: "teacher" }), false, "turned down: never shown again");
    assert.equal((await r.finder.addRequest(id)).ok, false);
  } finally {
    await end(r);
  }
});

// ---- The card -------------------------------------------------------------------------------------------------------

let renderer: Renderer;
let ToolsCard: ComponentType<{ tools: SubjectToolsView; docker: "missing" | "stopped" | "running" | null; missing?: boolean }>;
before(async () => {
  renderer = await startRenderer();
  ToolsCard = (await renderer.load<{ ToolsCard: typeof ToolsCard }>("src/renderer/courses/ToolsCard.tsx")).ToolsCard;
});
after(async () => {
  await renderer.close();
});

const baseView = (over: Partial<SubjectToolsView> = {}): SubjectToolsView => ({ subject: "cd", stage: "pick", note: null, pick: null, log: null, containers: [], requests: [], ...over });
const pickOf = () => ({
  summary: "Code can check the sums.",
  languages: [
    {
      language: "python",
      name: "Python",
      indexName: "PyPI",
      base: { name: DEFAULT_BASE, downloadBytes: 43_000_000, present: false },
      libraries: [
        { name: "sympy", version: "1.14.0", downloadBytes: 6_300_000, why: "Checks the algebra.", ticked: true },
        { name: "numpy", version: "2.5.5", downloadBytes: 15_700_000, why: "Checks the tables.", ticked: false },
      ],
      ticked: true,
    },
  ],
  notFound: [{ name: "sympyy", kind: "library" as const }],
  totalBytes: 49_300_000,
});

test("the yes card names the base, each library with its version, size and why, the total, what was not found, and Download with Not now", () => {
  const html = renderer.html(createElement(ToolsCard, { tools: baseView({ pick: pickOf() }), docker: "running" }));
  for (const text of [DEFAULT_BASE, "43 MB", "sympy 1.14.0", "6.3 MB", "Checks the algebra.", "numpy 2.5.5", "16 MB", "about 49 MB", "Not found, so left out: sympyy", "Not now"]) assert.ok(html.includes(text), text);
  assert.match(html, /<input type="checkbox" checked=""[^>]*\/>[\s\S]*sympy/);
  assert.match(html, /<button type="button" class="primary">Download<\/button>/);
});

test("when Docker is missing the card points to Settings, which installs it, and holds Download; when it is stopped Download starts it first", () => {
  const missing = renderer.html(createElement(ToolsCard, { tools: baseView({ pick: pickOf() }), docker: "missing" }));
  assert.ok(missing.includes("not installed"));
  assert.ok(missing.includes("Settings &gt; Checking code"));
  assert.match(missing, /<button type="button" class="primary" disabled="">Download<\/button>/);
  assert.match(missing, /Checking code can install it\.<\/p><button type="button" class="quiet small">Open<\/button>/, "with the way there");
  const stopped = renderer.html(createElement(ToolsCard, { tools: baseView({ pick: pickOf() }), docker: "stopped" }));
  assert.ok(stopped.includes("The app starts it first"));
  assert.match(stopped, /<button type="button" class="primary">Download<\/button>/);
  assert.doesNotMatch(stopped, />Open</, "a stopped Docker needs nothing from Settings");
});

test("in the Library's settings window the missing Docker is named with no button, which would close a window that holds changes", async () => {
  const { CourseFromSettings } = await renderer.load<typeof import("../src/renderer/courses/course-links.ts")>("src/renderer/courses/course-links.ts");
  const html = renderer.html(createElement(CourseFromSettings.Provider, { value: () => undefined }, createElement(ToolsCard, { tools: baseView({ pick: pickOf() }), docker: "missing" })));
  assert.ok(html.includes("Checking code can install it."));
  assert.doesNotMatch(html, />Open</);
});

test("a failed download keeps the card with its reason and a Try again; the other stages say what is going on", () => {
  const failed = renderer.html(createElement(ToolsCard, { tools: baseView({ pick: pickOf(), note: "ERROR: no matching distribution." }), docker: "running" }));
  assert.ok(failed.includes("no matching distribution"));
  assert.match(failed, /class="primary">Try again<\/button>/);

  const html = (tools: Partial<SubjectToolsView>): string => renderer.html(createElement(ToolsCard, { tools: baseView(tools), docker: null }));
  assert.ok(html({ stage: "offer" }).includes("Find checking tools"));
  assert.ok(html({ stage: "offer" }).includes("No thanks"));
  assert.ok(html({ stage: "finding" }).includes("looking for the tools"));
  assert.doesNotMatch(html({ stage: "finding" }), /use the app meanwhile/);
  const terminal = html({ stage: "downloading", log: [{ at: "2026-12-14T10:00:00.000Z", text: "Downloading the Python base, python:3.13-slim", tone: "step" }, { at: "2026-12-14T10:00:01.000Z", text: "3f9c1a2b4d5e: Pull complete", tone: "out" }] });
  assert.match(terminal, /role="log"[^>]*aria-live="polite"/);
  assert.match(terminal, /<p class="term-line term-step">==&gt; Downloading the Python base, python:3\.13-slim<\/p><p class="term-line term-out">3f9c1a2b4d5e: Pull complete<span class="term-cursor"/);
  assert.match(html({ stage: "failed", note: "The model could not be reached." }), /<b>Checking tools could not be found<\/b><\/p><p>The model could not be reached\.<\/p>.*Try again/);
  assert.ok(html({ stage: "ready", containers: [{ language: "python", languageName: "Python", base: DEFAULT_BASE, libraries: [{ name: "sympy", version: "1.14.0" }], sizeBytes: 190_000_000 }] }).includes("sympy 1.14.0"));
  assert.ok(html({ stage: "nothing", note: "Plain facts." }).includes("Nothing is downloaded"));
});

test("Find tools again is offered only when the course has no tools, or the code box found one gone", () => {
  const python = { language: "python", languageName: "Python", base: DEFAULT_BASE, libraries: [], sizeBytes: 190_000_000 };
  const html = (tools: Partial<SubjectToolsView>, missing = false): string => renderer.html(createElement(ToolsCard, { tools: baseView(tools), docker: null, missing }));
  assert.ok(html({ stage: "ready", containers: [] }).includes("Find tools again"), "past its yes, with no container left");
  assert.ok(html({ stage: "declined" }).includes("Find tools again"), "the user said not now");
  assert.ok(!html({ stage: "ready", containers: [python] }).includes("Find tools again"), "nothing is missing");
  assert.ok(!html({ stage: "nothing", note: "Plain facts." }).includes("Find tools again"), "running code would check nothing");
  assert.ok(!html({ pick: pickOf() }).includes("Find tools again"), "the yes card is waiting");
  assert.ok(html({ stage: "ready", containers: [python] }, true).includes("Find tools again"), "the code box could not find the container");
});

test("a writer's request is a small yes card with the name, size, why and Add / Not now", () => {
  const html = renderer.html(createElement(ToolsCard, { tools: baseView({ stage: "ready", requests: [{ id: 3, languageName: "Python", name: "scipy", version: "1.16.0", downloadBytes: 35_000_000, why: "Checks the t-test.", adding: false, problem: null }] }), docker: "running" }));
  for (const text of ["scipy", "1.16.0", "35 MB", "Checks the t-test.", "Add to the checking container", "Not now"]) assert.ok(html.includes(text), text);
});

test("library requests share one Docker notice and show the library being added", () => {
  const requests = ["charts", "statistics", "tables"].map((name, id) => ({
    id, languageName: "Python", name, version: "1", downloadBytes: 1000, why: "For graphs.", adding: id === 2, problem: null,
  }));
  const tools = baseView({ stage: "ready", requests });
  const html = renderer.html(createElement(ToolsCard, { tools, docker: "missing" }));
  assert.equal(html.match(/Docker Desktop is not installed/g)?.length, 1);
  const withPick = renderer.html(createElement(ToolsCard, { tools: baseView({ requests, pick: pickOf() }), docker: "missing" }));
  assert.equal(withPick.match(/Docker Desktop is not installed/g)?.length, 1);
  assert.match(html, /data-destination="libraries".*Please confirm 2 libraries.*Confirm all/);
  assert.match(html, /Adding tables…/);
  assert.doesNotMatch(html, /A writer asked/);
});

test("sizes are written in plain units", () => {
  assert.equal(sizeText(null), "size not known");
  assert.equal(sizeText(850_000), "850 KB");
  assert.equal(sizeText(6_300_000), "6.3 MB");
  assert.equal(sizeText(130_000_000), "130 MB");
  assert.equal(sizeText(2_400_000_000), "2.4 GB");
});

// ---- More than one language (RD-64) --------------------------------------------------------------------------------------------

/** A finder answer for a JavaScript course that also uses Go and C and C++: each with its base and, where there is an index, libraries. */
const manyLanguages = (over: Answer = {}): Answer =>
  goodAnswer({
    summary: "Code can check these programs.",
    languages: [
      { language: "python", base: DEFAULT_BASE, libraries: [{ name: "sympy", why: "Checks the algebra." }] },
      { language: "javascript", base: "node:99-slim", libraries: [{ name: "lodash", why: "Checks the array helpers." }, { name: "lodahs", why: "A typo." }] },
      { language: "go", base: "golang:1.26", libraries: [] },
      { language: "c", base: "gcc:15", libraries: [] },
      { language: "cpp", base: "gcc:15", libraries: [] },
    ],
    ...over,
  });

test("the finder's answer may name several languages; each is checked in the registries, with its own index, base and a fallback to the language's own image", async () => {
  const r = await rig([manyLanguages()]);
  try {
    await approve(r);
    const row = getFind(r.f.study.db, "cd");
    assert.equal(row?.status, "picked");
    const pick = row?.pick;
    assert.deepEqual(pick?.languages.map((l) => [l.language, l.base.name, l.base.downloadBytes, l.base.present]), [
      ["python", "python:3.13-slim", 43_000_000, true],
      ["javascript", "node:24-slim", 81_000_000, false],
      ["go", "golang:1.26", 313_000_000, false],
      ["c", "gcc:15", 553_000_000, false],
      ["cpp", "gcc:15", 553_000_000, false],
    ]);
    assert.deepEqual(pick?.languages.find((l) => l.language === "javascript")?.libraries.map((l) => [l.name, l.version, l.downloadBytes]), [["lodash", "4.17.21", 1_410_000]], "npm's size is the unpacked size");
    assert.deepEqual(pick?.notFound.map((n) => [n.name, n.kind, n.language]), [["node:99-slim", "container", "javascript"], ["lodahs", "library", "javascript"]]);
    // C and C++ share gcc:15, which counts once; Python's base is already in Docker.
    assert.equal(pick === undefined || pick === null ? null : totalDownloadBytes(pick), 6_300_000 + 81_000_000 + 1_410_000 + 313_000_000 + 553_000_000);
    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.deepEqual(view.pick?.languages.map((l) => [l.name, l.indexName]), [["Python", "PyPI"], ["JavaScript and TypeScript", "npm"], ["Go", null], ["C", null], ["C++", null]]);
    assert.ok(r.network.requested.includes("https://registry.npmjs.org/lodash/latest"));
    assert.ok(!r.network.requested.some((u) => u.includes("pypi.org") && u.includes("lodash")), "an npm library is never looked up on PyPI");
  } finally {
    await end(r);
  }
});

test("the finder is held to the table: a language that is not in it, or a library for a language with no index, is sent back and the call fails when it is not fixed", async () => {
  assert.match(finderProblems({ checkable: true, summary: "s", languages: [{ language: "cobol", base: "cobol:1", libraries: [] }] })[0] ?? "", /"cobol" is not a language the app can run\. Use one of: python, javascript, java, c, cpp, go, rust, r, ruby, bash\./);
  assert.match(finderProblems({ checkable: true, summary: "s", languages: [{ language: "go", base: "golang:1.26", libraries: [{ name: "x", why: "y" }] }] })[0] ?? "", /Go has no library index the app can use yet/);
  assert.match(finderProblems({ checkable: true, summary: "s", languages: [{ language: "go", base: "python:3.13-slim", libraries: [] }] })[0] ?? "", /not an official Go image/);
  assert.match(finderProblems({ checkable: true, summary: "s", languages: [{ language: "go", base: "golang:1.26", libraries: [] }, { language: "go", base: "golang:1.26", libraries: [] }] })[0] ?? "", /"go" is named twice/);
  assert.match(finderProblems({ checkable: true, summary: "s", languages: [{ language: "javascript", base: "node:24-slim", libraries: [{ name: "left pad", why: "y" }] }] })[0] ?? "", /not a library name on npm/);

  const r = await rig([goodAnswer({ languages: [{ language: "cobol", base: "cobol:1", libraries: [] }] })]);
  try {
    await approve(r);
    const row = getFind(r.f.study.db, "cd");
    assert.equal(row?.status, "failed");
    assert.match(row?.note ?? "", /did not pass the app's checks/);
  } finally {
    await end(r);
  }
});

test("the finder is told the table: each language's id, image and library index, and that SQL is checked in Python", async () => {
  const r = await rig();
  try {
    await approve(r);
    const system = r.model.seen[0]?.options.systemPrompt ?? "";
    const text = typeof system === "string" ? system : JSON.stringify(system);
    for (const line of ['"python": Python. Base image python:3.13-slim. Libraries from PyPI.', '"javascript": JavaScript and TypeScript. Base image node:24-slim. Libraries from npm.', '"go": Go. Base image golang:1.26. Its standard library only']) {
      assert.ok(text.includes(line), line);
    }
    assert.match(text, /SQL has no language of its own here/);
    assert.match(text, /such as maths or statistics, usually gets "python"/);
  } finally {
    await end(r);
  }
});

test("the yes builds one checking container for each ticked language and records each as the subject's current one; an unticked language is left alone", async () => {
  const r = await rig([manyLanguages()], { docker: { has: [DEFAULT_BASE] } });
  try {
    await approve(r);
    r.finder.setLanguageTicked("cd", "c", false);
    r.finder.setLanguageTicked("cd", "cpp", false);
    r.finder.setTicked("cd", "javascript", "lodash", true);
    assert.equal(subjectTools(r.f.study.db, r.finder, "cd").pick?.totalBytes, 6_300_000 + 81_000_000 + 1_410_000 + 313_000_000, "an unticked language's base and libraries leave the total");
    assert.deepEqual(await r.finder.download("cd"), { ok: true });
    await r.finder.idle();
    const row = getFind(r.f.study.db, "cd");
    assert.equal(row?.status, "ready");
    assert.deepEqual(Object.keys(row?.references ?? {}).sort(), ["go", "javascript", "python"]);
    assert.deepEqual(r.docker.runner.calls.filter((c) => c.args[0] === "pull").map((c) => c.args[1]), ["node:24-slim", "golang:1.26"], "python's base was already there; gcc was unticked");
    const builds = r.docker.runner.calls.filter((c) => c.args[0] === "build").map((c) => c.options.input ?? "");
    assert.equal(builds.length, 3);
    assert.ok(builds.some((b) => b.startsWith("FROM node:24-slim\n") && b.includes("npm install") && b.includes("lodash@4.17.21")));
    assert.ok(builds.some((b) => b.startsWith('FROM golang:1.26\nLABEL otto-check="1"\n') && b.includes("go build std")));
    assert.ok(builds.some((b) => b.includes("pip install") && b.includes("sympy==1.14.0")));
    const containers = listContainers(r.f.study.db).filter((c) => c.kind === "checking");
    assert.deepEqual(containers.map((c) => c.language).sort(), ["go", "javascript", "python"]);
    assert.deepEqual(listContainers(r.f.study.db).filter((c) => c.kind === "image").map((c) => [c.reference, c.language]).sort(), [["golang:1.26", "go"], ["node:24-slim", "javascript"], ["python:3.13-slim", "python"]]);
    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.deepEqual(view.containers.map((c) => c.languageName), ["Python", "JavaScript and TypeScript", "Go"]);
    // The code tool offers all three, each in its own container.
    const offer = await dockerCodeChecking(r.f.study.db, r.docker.runner).offerFor("cd");
    assert.deepEqual(offer?.languages.map((l) => l.language), ["python", "javascript", "go"]);
    const events = (r.f.study.db.prepare("SELECT data FROM events WHERE kind = 'checking_container_built' ORDER BY id").all() as { data: string }[]).map((e) => (JSON.parse(e.data) as { language: string }).language);
    assert.deepEqual(events, ["python", "javascript", "go"]);
  } finally {
    await end(r);
  }
});

test("with no language ticked there is nothing to download; a language that fails keeps the ones already built, says which failed, and Try again builds only the rest", async () => {
  const r = await rig([manyLanguages()], { docker: { has: [DEFAULT_BASE], buildFailsFor: "golang:1.26" } });
  try {
    await approve(r);
    for (const l of ["python", "javascript", "go", "c", "cpp"] as const) r.finder.setLanguageTicked("cd", l, false);
    const none = await r.finder.download("cd");
    assert.deepEqual(none, { ok: false, reason: "No language is ticked, so there is nothing to download." });
    for (const l of ["python", "javascript", "go"] as const) r.finder.setLanguageTicked("cd", l, true);

    await r.finder.download("cd");
    await r.finder.idle();
    const failed = getFind(r.f.study.db, "cd");
    assert.equal(failed?.status, "picked", "the card stays");
    assert.match(failed?.note ?? "", /^Go: ERROR: no matching distribution/, "the language it stopped on is named");
    assert.deepEqual(Object.keys(failed?.references ?? {}).sort(), ["javascript", "python"], "what was built before is kept");

    delete r.docker.options.buildFailsFor;
    const buildsBefore = r.docker.runner.calls.filter((c) => c.args[0] === "build").length;
    await r.finder.download("cd");
    await r.finder.idle();
    assert.equal(getFind(r.f.study.db, "cd")?.status, "ready");
    assert.deepEqual(Object.keys(getFind(r.f.study.db, "cd")?.references ?? {}).sort(), ["go", "javascript", "python"]);
    assert.equal(r.docker.runner.calls.filter((c) => c.args[0] === "build").length - buildsBefore, 1, "only Go is built: the others are already in Docker");
  } finally {
    await end(r);
  }
});

test("a writer's request for an npm library is looked up on npm and added to the JavaScript container only", async () => {
  const r = await rig([goodAnswer({ languages: [{ language: "python", base: DEFAULT_BASE, libraries: [{ name: "sympy", why: "a" }] }, { language: "javascript", base: "node:24-slim", libraries: [{ name: "lodash", why: "b" }] }] })], { docker: { has: [DEFAULT_BASE] } });
  try {
    await approve(r);
    await r.finder.download("cd");
    await r.finder.idle();
    const python = getFind(r.f.study.db, "cd")?.references.python;
    const js = getFind(r.f.study.db, "cd")?.references.javascript;
    const opened = await openCodeTool({ db: r.f.study.db, clock: () => r.f.now.value, codeChecking: dockerCodeChecking(r.f.study.db, r.docker.runner, () => r.finder.requestAsked()) }, "cd", "teacher");
    assert.ok(opened !== null);
    const ask = opened.tools.find((t) => t.name === "ask_for_library");
    assert.ok(ask !== undefined);
    await ask.run({ language: "javascript", name: "date-fns", why: "Checks the date sums." });
    await r.finder.idle();
    const view = subjectTools(r.f.study.db, r.finder, "cd");
    assert.deepEqual(view.requests.map((q) => [q.languageName, q.name, q.version, q.downloadBytes]), [["JavaScript and TypeScript", "date-fns", "4.1.0", 22_000_000]]);
    assert.ok(r.network.requested.includes("https://registry.npmjs.org/date-fns/latest"));

    const id = requestsOf(r.f.study.db, "cd", ["ready"])[0]?.id ?? 0;
    assert.deepEqual(await r.finder.addRequest(id), { ok: true });
    await r.finder.idle();
    const after = getFind(r.f.study.db, "cd")?.references;
    assert.equal(after?.python, python, "Python's container is untouched");
    assert.notEqual(after?.javascript, js);
    assert.deepEqual(getContainer(r.f.study.db, after?.javascript ?? "")?.recipe, { language: "javascript", base: "node:24-slim", libraries: [{ name: "lodash", version: "4.17.21" }, { name: "date-fns", version: "4.1.0" }] });
    assert.equal(getRequest(r.f.study.db, id)?.status, "added");
    assert.deepEqual(subjectTools(r.f.study.db, r.finder, "cd").requests, []);
  } finally {
    await end(r);
  }
});

test("the yes card shows each language with its base, its libraries and its own tick box, one total, and one Download", () => {
  const pick = {
    summary: "Code can check these programs.",
    languages: [
      { language: "python", name: "Python", indexName: "PyPI", base: { name: DEFAULT_BASE, downloadBytes: 43_000_000, present: true }, libraries: [{ name: "sympy", version: "1.14.0", downloadBytes: 6_300_000, why: "Checks the algebra.", ticked: true }], ticked: true },
      { language: "javascript", name: "JavaScript and TypeScript", indexName: "npm", base: { name: "node:24-slim", downloadBytes: 81_000_000, present: false }, libraries: [{ name: "lodash", version: "4.17.21", downloadBytes: 1_410_000, why: "Checks the helpers.", ticked: true }], ticked: true },
      { language: "go", name: "Go", indexName: null, base: { name: "golang:1.26", downloadBytes: 313_000_000, present: false }, libraries: [], ticked: false },
    ],
    notFound: [],
    totalBytes: 88_710_000,
  };
  const html = renderer.html(createElement(ToolsCard, { tools: baseView({ pick }), docker: "running" }));
  for (const text of ["Python", "JavaScript and TypeScript", "Go", "Base: node:24-slim", "81 MB", "already downloaded", "lodash 4.17.21", "from npm", "from PyPI", "about 89 MB", "Its own standard library only; the app cannot add libraries for Go yet", "unpacked size"]) assert.ok(html.includes(text), text);
  assert.equal((html.match(/class="tools-language"/g) ?? []).length, 3);
  assert.equal((html.match(/>Download</g) ?? []).length, 1, "one Download for all ticked languages");
  assert.match(html, /<input type="checkbox"[^>]*\/><span><b>Go<\/b><\/span>/);
  assert.ok(!/<input type="checkbox" checked="" [^>]*\/><span><b>Go<\/b>/.test(html), "Go is not ticked");
  const noneTicked = renderer.html(createElement(ToolsCard, { tools: baseView({ pick: { ...pick, languages: pick.languages.map((l) => ({ ...l, ticked: false })), totalBytes: null } }), docker: "running" }));
  assert.match(noneTicked, /<button type="button" class="primary" disabled="">Download<\/button>/);
  assert.ok(noneTicked.includes("nothing ticked"));
});

test("a course with more than one checking container shows each with its language", () => {
  const containers = [
    { language: "python", languageName: "Python", base: DEFAULT_BASE, libraries: [{ name: "sympy", version: "1.14.0" }], sizeBytes: 190_000_000 },
    { language: "go", languageName: "Go", base: "golang:1.26", libraries: [], sizeBytes: 800_000_000 },
  ];
  const html = renderer.html(createElement(ToolsCard, { tools: baseView({ stage: "ready", containers }), docker: null }));
  assert.ok(html.includes("<h4>Checking code answers</h4>"));
  assert.ok(html.includes("a box on this computer that has no internet and cannot see your files"), "the card says what the tools are for");
  assert.ok(html.includes("<b>Python</b>: ready. Your code can use sympy 1.14.0."));
  assert.ok(html.includes("<b>Go</b>: ready."));
  assert.ok(!html.includes("on disk") && !html.includes("golang:1.26"), "a container's name and size are in Settings, not on the course");
});
