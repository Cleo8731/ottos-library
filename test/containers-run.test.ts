// The sealed run, the downloads and removals, the store of containers, and Settings' "Checking code".
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { checkingStateOf, DockerCli, findDocker } from "../src/core/containers/docker.ts";
import { buildCheckingContainer, checkingDockerfile, checkingReference, pullImage, removeContainer, type Progress } from "../src/core/containers/downloads.ts";
import { LANGUAGES, PYTHON, languageById, runCommand, usesScratch } from "../src/core/containers/languages.ts";
import { RUN_OUTPUT_LIMIT_BYTES, RUN_SCRATCH_SIZE, runSealed, sealedRunArgs } from "../src/core/containers/sealed-run.ts";
import { spawnRunner } from "../src/core/containers/command-runner.ts";
import { containersOfSubject, containersOnlyUsedBy, forgetContainer, getContainer, listContainers, recordContainer, releaseSubject } from "../src/core/containers/store.ts";
import { checkingMessage, DOCKER_DOWNLOAD_URL, type CheckingState } from "../src/shared/checking.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";
import { tempStudy } from "./helpers/temp.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";

const docker = (runner: FakeRunner): DockerCli => new DockerCli(runner, "docker");
const fixedName = (): string => "otto-run-test";

// ---- the sealed run's arguments

test("a sealed run has no network, no mounts, a read-only root, no powers, a plain user, and limits", () => {
  const args = sealedRunArgs("otto-run-abc", "otto-check/cd:123", PYTHON);
  const flag = (name: string): string | undefined => args[args.indexOf(name) + 1];
  assert.equal(args[0], "run");
  assert.equal(flag("--network"), "none");
  assert.equal(flag("--name"), "otto-run-abc", "named, so it can be killed by name");
  assert.ok(args.includes("--read-only"));
  assert.match(flag("--tmpfs") ?? "", /^\/tmp:rw,noexec,nosuid,size=\d+m$/);
  assert.equal(flag("--cap-drop"), "ALL");
  assert.equal(flag("--security-opt"), "no-new-privileges");
  assert.equal(flag("--user"), "65534:65534");
  assert.equal(flag("--pull"), "never", "a run never downloads an image");
  assert.ok(flag("--memory") !== undefined && flag("--memory-swap") === flag("--memory"), "memory is limited and swap is not extra");
  assert.ok(flag("--cpus") !== undefined);
  assert.ok(Number(flag("--pids-limit")) > 0);
  assert.ok(args.includes("--rm"));
  for (const forbidden of ["-v", "--volume", "--mount", "--privileged", "--network=host", "--device", "--cap-add", "-p", "--publish", "--add-host"]) assert.ok(!args.includes(forbidden), forbidden);
  assert.ok(!args.some((a) => a.includes("Users") || a.includes("Otto's Library")), "no path of the user's appears");
  assert.deepEqual(args.slice(-4), ["otto-check/cd:123", "python", "-u", "-"], "the image, then the program that reads the code from standard input");
});

// ---- the sealed run itself

test("a run that works: the code goes in on standard input, the output comes back, and nothing is cleaned up because Docker removed the container", async () => {
  const runner = new FakeRunner(() => ({ stdout: "42\n", exitCode: 0, durationMs: 800 }));
  const result = await runSealed(docker(runner), { image: "otto-check/cd:123", code: "print(6 * 7)" }, fixedName);
  assert.deepEqual(result, { stdout: "42\n", stderr: "", exitCode: 0, timedOut: false, outputCut: false, startError: null, durationMs: 800, containerLeftBehind: false });
  assert.deepEqual(runner.verbs(), ["run"]);
  const call = runner.calls[0];
  assert.equal(call?.options.input, "print(6 * 7)");
  assert.equal(call?.options.timeoutMs, PYTHON.timeLimitMs);
  assert.equal(call?.options.maxOutputBytes, RUN_OUTPUT_LIMIT_BYTES);
  assert.ok(call?.args.includes("otto-run-test"));
});

test("code that fails: its error text and exit code come back, and the container is removed to be sure", async () => {
  const runner = new FakeRunner((c) => (c.args[0] === "run" ? { exitCode: 1, stderr: "ZeroDivisionError" } : { stderr: "Error: No such container: otto-run-test", exitCode: 1 }));
  const result = await runSealed(docker(runner), { image: "otto-check/cd:123", code: "1/0" }, fixedName);
  assert.equal(result.exitCode, 1);
  assert.equal(result.stderr, "ZeroDivisionError");
  assert.equal(result.containerLeftBehind, false, "'no such container' means Docker had already removed it");
  assert.deepEqual(runner.verbs(), ["run", "rm"]);
});

test("a run that is too slow is killed by name and removed, and what it printed so far is kept and shown", async () => {
  const runner = new FakeRunner((c) => (c.args[0] === "run" ? { stdout: "step 1\nstep 2\n", exitCode: null, timedOut: true } : undefined));
  const result = await runSealed(docker(runner), { image: "otto-check/cd:123", code: "while True: pass", timeoutMs: 1000 }, fixedName);
  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, null);
  assert.equal(result.stdout, "step 1\nstep 2\n");
  assert.equal(result.containerLeftBehind, false);
  assert.deepEqual(runner.calls.slice(1).map((c) => c.args), [["kill", "otto-run-test"], ["rm", "--force", "otto-run-test"]], "the container is killed by the name the run gave it, then removed");
  assert.equal(runner.calls[0]?.args[0], "run");
  assert.equal(runner.calls[0]?.options.timeoutMs, 1000, "a caller may shorten the limit");
});

test("output past the cap is cut, and the result says so", async () => {
  const runner = new FakeRunner(() => ({ stdout: "x".repeat(10), outputCut: true }));
  const result = await runSealed(docker(runner), { image: "otto-check/cd:123", code: "print('x' * 10**9)" }, fixedName);
  assert.equal(result.outputCut, true);
  assert.equal(result.exitCode, 0);
});

test("the real runner cuts runaway output at the cap and still reports how the program ended", async () => {
  const big = await spawnRunner.run(process.execPath, ["-e", "process.stdout.write('y'.repeat(300000))"], { maxOutputBytes: RUN_OUTPUT_LIMIT_BYTES });
  assert.equal(big.stdout.length, RUN_OUTPUT_LIMIT_BYTES);
  assert.equal(big.outputCut, true);
});

test("a container that cannot be removed is reported, and an image name with odd characters is refused before Docker is asked", async () => {
  const stuck = new FakeRunner((c) => (c.args[0] === "run" ? { exitCode: null, timedOut: true } : { exitCode: 1, stderr: "daemon not responding" }));
  assert.equal((await runSealed(docker(stuck), { image: "otto-check/cd:123", code: "" }, fixedName)).containerLeftBehind, true);
  const none = new FakeRunner();
  const refused = await runSealed(docker(none), { image: "python --privileged", code: "print(1)" }, fixedName);
  assert.match(refused.startError ?? "", /not an image name/);
  assert.equal(none.calls.length, 0);
});

test("when Docker will not start the run (an image that is not there), the reason comes back and nothing is downloaded", async () => {
  const runner = new FakeRunner((c) => (c.args[0] === "run" ? { exitCode: 125, stderr: "Unable to find image 'otto-check/cd:123' locally" } : { exitCode: 1, stderr: "No such container" }));
  const result = await runSealed(docker(runner), { image: "otto-check/cd:123", code: "print(1)" }, fixedName);
  assert.equal(result.exitCode, 125);
  assert.match(result.stderr, /Unable to find image/);
  assert.ok(!runner.verbs().includes("pull"));
});

// ---- the store

test("migration 19 makes the container tables", () => {
  assert.ok(MIGRATIONS.some((m) => m.version === 19));
  const study = tempStudy();
  try {
    const tables = study.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => (r as { name: string }).name);
    for (const t of ["containers", "container_subjects"]) assert.ok(tables.includes(t), t);
  } finally {
    study.dispose();
  }
});

test("the store records each container with its size, time and subjects, and lists them by subject", () => {
  const study = tempStudy();
  try {
    const at = (iso: string) => () => new Date(iso);
    recordContainer(study.db, { reference: "python:3.13-slim", kind: "image", sizeBytes: 130_000_000 }, "cd", at("2026-12-01T09:00:00Z"));
    recordContainer(study.db, { reference: "python:3.13-slim", kind: "image", sizeBytes: 131_000_000 }, "ma", at("2026-12-02T09:00:00Z"));
    recordContainer(study.db, { reference: "otto-check/cd:abc", kind: "checking", recipe: { language: "python", base: "python:3.13-slim", libraries: [{ name: "numpy", version: "2.5.5" }] }, sizeBytes: 400_000_000 }, "cd", at("2026-12-03T09:00:00Z"));

    const all = listContainers(study.db);
    assert.deepEqual(all.map((c) => [c.reference, c.kind, c.sizeBytes, c.subjects, c.addedAt]), [
      ["python:3.13-slim", "image", 131_000_000, ["cd", "ma"], "2026-12-01T09:00:00.000Z"],
      ["otto-check/cd:abc", "checking", 400_000_000, ["cd"], "2026-12-03T09:00:00.000Z"],
    ]);
    assert.deepEqual(all[1]?.recipe, { language: "python", base: "python:3.13-slim", libraries: [{ name: "numpy", version: "2.5.5" }] });
    assert.deepEqual(containersOfSubject(study.db, "ma").map((c) => c.reference), ["python:3.13-slim"]);
    // What only one subject uses is what deleting that subject can offer to remove.
    assert.deepEqual(containersOnlyUsedBy(study.db, "cd").map((c) => c.reference), ["otto-check/cd:abc"]);
    assert.deepEqual(containersOnlyUsedBy(study.db, "ma"), []);

    releaseSubject(study.db, "cd");
    assert.deepEqual(getContainer(study.db, "python:3.13-slim")?.subjects, ["ma"]);
    forgetContainer(study.db, "python:3.13-slim");
    assert.equal(getContainer(study.db, "python:3.13-slim"), null);
    assert.deepEqual(listContainers(study.db).map((c) => c.reference), ["otto-check/cd:abc"]);
  } finally {
    study.dispose();
  }
});

// ---- downloads, the checking container and removal

const present = (refs: string[], size = 123_456_789) => (c: { args: readonly string[] }): { exitCode: number; stdout?: string } | undefined =>
  c.args[0] === "image" && c.args[1] === "inspect" ? (refs.includes(c.args[4] ?? "") ? { exitCode: 0, stdout: `${size}\n` } : { exitCode: 1 }) : undefined;

test("a download pulls into Docker's store, reports its layers, and records the size for the subject", async () => {
  const study = tempStudy();
  try {
    let pulled = false;
    const lines = ["3.13-slim: Pulling from library/python", "aaaaaaaaaaaa: Pulling fs layer", "bbbbbbbbbbbb: Pulling fs layer", "aaaaaaaaaaaa: Pull complete", "bbbbbbbbbbbb: Pull complete", "Status: Downloaded newer image"];
    const runner = new FakeRunner((c) => {
      if (c.args[0] === "pull") {
        pulled = true;
        for (const l of lines) c.options.onLine?.(l, "stdout");
        return { exitCode: 0 };
      }
      return present(pulled ? ["python:3.13-slim"] : [])(c);
    });
    const seen: Progress[] = [];
    const result = await pullImage(docker(runner), study.db, "python:3.13-slim", "cd", "python", (p) => seen.push(p));
    assert.deepEqual(result, { ok: true, reference: "python:3.13-slim", sizeBytes: 123_456_789, alreadyThere: false });
    assert.deepEqual(runner.calls.find((c) => c.args[0] === "pull")?.args, ["pull", "python:3.13-slim"]);
    assert.deepEqual(seen.map((p) => [p.layersTotal, p.layersDone]), [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [2, 2]]);
    assert.deepEqual(listContainers(study.db).map((c) => [c.reference, c.sizeBytes, c.subjects, c.alreadyThere]), [["python:3.13-slim", 123_456_789, ["cd"], false]]);
  } finally {
    study.dispose();
  }
});

test("an image already in Docker is not downloaded again, and removing it later leaves the user's own copy alone", async () => {
  const study = tempStudy();
  try {
    const runner = new FakeRunner(present(["python:3.13-slim"]));
    const result = await pullImage(docker(runner), study.db, "python:3.13-slim", "cd", "python");
    assert.equal(result.ok && result.alreadyThere, true);
    assert.ok(!runner.verbs().includes("pull"));
    assert.deepEqual(await removeContainer(docker(runner), study.db, "python:3.13-slim"), { ok: true, left: true });
    assert.ok(runner.calls.every((c) => !(c.args[0] === "image" && c.args[1] === "rm")), "no `image rm` was run");
    assert.deepEqual(listContainers(study.db), []);
  } finally {
    study.dispose();
  }
});

test("a failed or stalled download says why, and records nothing", async () => {
  const study = tempStudy();
  try {
    const failing = new FakeRunner((c) => (c.args[0] === "pull" ? { exitCode: 1, stderr: "Error response from daemon: manifest unknown\n" } : { exitCode: 1 }));
    assert.deepEqual(await pullImage(docker(failing), study.db, "python:nope", "cd", "python"), { ok: false, reason: "Error response from daemon: manifest unknown", stalled: false });
    const stalled = new FakeRunner((c) => (c.args[0] === "pull" ? { exitCode: null, timedOut: true } : { exitCode: 1 }));
    const result = await pullImage(docker(stalled), study.db, "python:3.13-slim", "cd", "python");
    assert.equal(!result.ok && result.stalled, true);
    assert.equal((await pullImage(docker(failing), study.db, "ghcr.io/x/y:1", "cd", "python")).ok, false);
    assert.deepEqual(listContainers(study.db), []);
  } finally {
    study.dispose();
  }
});

test("a checking container's name and Dockerfile follow its recipe, whatever the order the libraries come in", () => {
  const recipe = { language: "python" as const, base: "python:3.13-slim", libraries: [{ name: "numpy", version: "2.5.5" }, { name: "sympy", version: "1.14" }] };
  const reversed = { ...recipe, libraries: [...recipe.libraries].reverse() };
  assert.equal(checkingReference(recipe), checkingReference(reversed));
  assert.match(checkingReference(recipe), /^otto-check\/python:[0-9a-f]{12}$/);
  assert.notEqual(checkingReference(recipe), checkingReference({ ...recipe, base: "python:3.12-slim" }));
  assert.notEqual(checkingReference(recipe), checkingReference({ ...recipe, libraries: [{ name: "numpy", version: "2.5.4" }] }));
  assert.equal(
    checkingDockerfile(recipe),
    'FROM python:3.13-slim\nLABEL otto-check="1"\nRUN pip install --no-cache-dir --disable-pip-version-check --root-user-action=ignore --only-binary=:all: numpy==2.5.5 sympy==1.14\n',
  );
});

test("a checking container is built from a Dockerfile on standard input, with no folder sent, no pull, and is recorded with its recipe", async () => {
  const study = tempStudy();
  try {
    let built = false;
    const runner = new FakeRunner((c) => {
      if (c.args[0] === "build") {
        built = true;
        c.options.onLine?.("#5 pip install", "stderr");
        return { exitCode: 0 };
      }
      return present(built ? ["python:3.13-slim", checkingReference(recipe)] : ["python:3.13-slim"], 400_000_000)(c);
    });
    const recipe = { language: "python" as const, base: "python:3.13-slim", libraries: [{ name: "numpy", version: "2.5.5" }] };
    const lines: string[] = [];
    const result = await buildCheckingContainer(docker(runner), study.db, { subject: "cd", ...recipe }, (p) => lines.push(p.line));
    assert.deepEqual(result, { ok: true, reference: checkingReference(recipe), sizeBytes: 400_000_000, alreadyThere: false });
    const build = runner.calls.find((c) => c.args[0] === "build");
    assert.deepEqual(build?.args, ["build", "--pull=false", "--progress=plain", "--tag", checkingReference(recipe), "-"], "the last argument, a dash, means: no folder, the Dockerfile is on standard input");
    assert.equal(build?.options.input, checkingDockerfile(recipe));
    assert.deepEqual(lines, ["#5 pip install"]);
    const [record] = listContainers(study.db);
    assert.deepEqual([record?.kind, record?.subjects, record?.recipe], ["checking", ["cd"], recipe]);
    // The same recipe again builds nothing.
    const again = await buildCheckingContainer(docker(runner), study.db, { subject: "cd", ...recipe });
    assert.equal(again.ok && again.alreadyThere, true);
    assert.equal(runner.calls.filter((c) => c.args[0] === "build").length, 1);
  } finally {
    study.dispose();
  }
});

test("two courses agreeing to the same recipe share one build, and pinning another release makes a second box", async () => {
  const study = tempStudy();
  try {
    const base = "python:3.13-slim";
    const images = [base];
    const runner = new FakeRunner((c) => {
      if (c.args[0] === "build") images.push(c.args[c.args.indexOf("--tag") + 1]!);
      return present(images)(c);
    });
    const build = (subject: string, version: string) => buildCheckingContainer(docker(runner), study.db, { subject, language: "python", base, libraries: [{ name: "numpy", version }] });
    const [one, two] = await Promise.all([build("cd", "2.5.4"), build("ma", "2.5.4")]);
    assert.ok(one.ok && two.ok && one.reference === two.reference);
    assert.deepEqual(getContainer(study.db, one.reference)?.subjects, ["cd", "ma"]);
    const changed = await build("ma", "2.5.5");
    assert.ok(changed.ok && changed.reference !== one.reference);
    assert.deepEqual(getContainer(study.db, changed.reference)?.subjects, ["ma"]);
    assert.equal(runner.verbs().filter((v) => v === "build").length, 2);
  } finally {
    study.dispose();
  }
});

test("a build is refused when its base is not downloaded or a name is not a name; a failed build says why", async () => {
  const study = tempStudy();
  try {
    const noBase = new FakeRunner(present([]));
    const refused = await buildCheckingContainer(docker(noBase), study.db, { subject: "cd", language: "python", base: "python:3.13-slim", libraries: [{ name: "numpy", version: "2.5.5" }] });
    assert.deepEqual(refused, { ok: false, reason: "The base image python:3.13-slim is not downloaded yet.", stalled: false });
    assert.ok(!noBase.verbs().includes("build"));
    for (const library of [{ name: "numpy\nRUN evil", version: "1" }, { name: "numpy", version: "1; rm -rf /" }]) {
      const bad = await buildCheckingContainer(docker(noBase), study.db, { subject: "cd", language: "python", base: "python:3.13-slim", libraries: [library] });
      assert.equal(bad.ok, false);
    }
    const failing = new FakeRunner((c) => (c.args[0] === "build" ? { exitCode: 1, stderr: "ERROR: No matching distribution found for nope==1\n" } : present(["python:3.13-slim"])(c)));
    const result = await buildCheckingContainer(docker(failing), study.db, { subject: "cd", language: "python", base: "python:3.13-slim", libraries: [{ name: "nope", version: "1" }] });
    assert.deepEqual(result, { ok: false, reason: "ERROR: No matching distribution found for nope==1", stalled: false });
    assert.deepEqual(listContainers(study.db), []);
  } finally {
    study.dispose();
  }
});

test("removal takes an image out of Docker and out of the record; only recorded containers can be removed", async () => {
  const study = tempStudy();
  try {
    recordContainer(study.db, { reference: "otto-check/cd:abc", kind: "checking", sizeBytes: 1 }, "cd");
    const runner = new FakeRunner();
    assert.deepEqual(await removeContainer(docker(runner), study.db, "otto-check/cd:abc"), { ok: true, left: false });
    assert.deepEqual(runner.calls.map((c) => c.args), [["image", "rm", "otto-check/cd:abc"]]);
    assert.deepEqual(listContainers(study.db), []);
    const stranger = await removeContainer(docker(runner), study.db, "postgres:17");
    assert.equal(stranger.ok, false);
    assert.equal(runner.calls.length, 1, "an image the app did not record is never touched");

    recordContainer(study.db, { reference: "otto-check/cd:def", kind: "checking", sizeBytes: 1 }, "cd");
    const busy = new FakeRunner(() => ({ exitCode: 1, stderr: "conflict: unable to delete (must be forced) - image is being used\n" }));
    assert.equal((await removeContainer(docker(busy), study.db, "otto-check/cd:def")).ok, false);
    assert.equal(listContainers(study.db).length, 1, "a removal Docker refused stays on the list");
    const gone = new FakeRunner(() => ({ exitCode: 1, stderr: "Error response from daemon: No such image: otto-check/cd:def" }));
    assert.equal((await removeContainer(docker(gone), study.db, "otto-check/cd:def")).ok, true, "an image already gone is as good as removed");
    assert.deepEqual(listContainers(study.db), []);
  } finally {
    study.dispose();
  }
});

// ---- Settings' "Checking code"

let r: Renderer;
let CheckingView: ComponentType<Record<string, unknown>>;
before(async () => {
  r = await startRenderer();
  CheckingView = (await r.load<{ CheckingView: typeof CheckingView }>("src/renderer/settings/CheckingSection.tsx")).CheckingView;
});
after(async () => {
  await r.close();
});

const stateOf = (docker: CheckingState["docker"], engineVersion: string | null = null): CheckingState => ({ docker, engineVersion, downloadUrl: DOCKER_DOWNLOAD_URL });
const view = (state: CheckingState | null): string => r.html(createElement(CheckingView, { state }));

test("Settings suggests installing Docker Desktop with a link when it is missing", () => {
  const html = view(stateOf("missing"));
  // The tab in Settings' row names the section, so the section has no heading of its own.
  assert.ok(!html.includes("<h2"));
  assert.match(html, /Docker Desktop, which is not installed here/);
  assert.match(html, /free for personal use/);
  assert.match(html, new RegExp(`<a href="${DOCKER_DOWNLOAD_URL}"[^>]*>Download Docker Desktop</a>`));
  // The state is said plainly, not as a fault, and Install Docker Desktop is the page's main button when the page can install it.
  assert.ok(!html.includes("problem"));
  const offered = r.html(createElement(CheckingView, { state: stateOf("missing"), onInstall: () => undefined }));
  assert.match(offered, /<button type="button" class="[^"]*\bprimary"[^>]*>Install Docker Desktop<\/button>/);
  assert.match(offered, /Windows asks for your permission/);
  // The way to install it by hand comes after the button, so the page has one main way and says how the other differs.
  const inOrder = (html: string, ...words: string[]): void => {
    const places = words.map((w) => html.indexOf(w));
    assert.ok(places.every((at, i) => at > (places[i - 1] ?? -1)), `in this order: ${words.join(" | ")} (${places.join(", ")})`);
  };
  inOrder(offered, ">Install Docker Desktop<", ">Download Docker Desktop</a> and install it yourself.");
  // An install that failed says so right under its button, before what an install involves.
  const failed = r.html(createElement(CheckingView, { state: stateOf("missing"), onInstall: () => undefined, install: { kind: "done", result: { ok: false, message: "The installer stopped." } } }));
  inOrder(failed, ">Install Docker Desktop<", "The installer stopped.", "Windows asks for your permission");
});

test("Settings says plainly when Docker Desktop is installed but not running, and when it is ready", () => {
  const stopped = view(stateOf("stopped"));
  assert.match(stopped, /Docker Desktop is installed but not running\. The app starts it by itself when it needs to run code, or you can start it now\./);
  assert.ok(!stopped.includes("<a "), "no download link once it is installed");
  const running = view(stateOf("running", "29.8.0"));
  assert.match(running, /Docker Desktop is running/);
  assert.match(running, /a sealed container, a box on your computer that has no internet and cannot see your files/);
  assert.ok(!running.includes("29.8.0"), "the engine's version changes nothing the user can do");
  assert.ok(!running.includes("problem"));
  assert.match(view(null), /Looking for Docker Desktop/);
  assert.equal(checkingMessage(stateOf("running")).showDownload, false);
});

test("the bridge turns what was found into the window's state", async () => {
  assert.deepEqual(checkingStateOf({ kind: "missing" }), stateOf("missing"));
  assert.deepEqual(checkingStateOf({ kind: "stopped", program: "docker" }), stateOf("stopped"));
  assert.deepEqual(checkingStateOf(await findDocker(new FakeRunner(() => ({ stdout: "29.8.0\n" })), () => false)), stateOf("running", "29.8.0"));
});

// ---- the real Docker engine (only with OTTO_DOCKER_TESTS=1, and only with an image already in Docker; nothing is pulled)

const realDocker = process.env["OTTO_DOCKER_TESTS"] === "1";

test("with the real engine: a sealed run of an image already downloaded has no network and leaves no container behind", { skip: !realDocker && "set OTTO_DOCKER_TESTS=1 to run against the real Docker engine" }, async (t) => {
  const state = await findDocker(spawnRunner);
  if (state.kind !== "running") return t.skip("Docker is not running");
  const cli = new DockerCli(spawnRunner, state.program);
  const image = process.env["OTTO_DOCKER_TEST_IMAGE"] ?? "python:3.13-slim";
  const probe = await cli.run(["image", "inspect", "--format", "{{.Size}}", image]);
  if (probe.exitCode !== 0) return t.skip(`${image} is not in Docker; this test never downloads it`);
  const code = [
    "import socket, os",
    "try:",
    "    socket.create_connection(('1.1.1.1', 80), timeout=2)",
    "    print('NETWORK')",
    "except OSError:",
    "    print('no network')",
    "try:",
    "    open('/probe', 'w')",
    "    print('WRITABLE ROOT')",
    "except OSError:",
    "    print('read-only root')",
    "print(os.getuid())",
  ].join("\n");
  const result = await runSealed(cli, { image, code });
  assert.equal(result.stdout, "no network\nread-only root\n65534\n", result.stderr);
  assert.equal(result.containerLeftBehind, false);
  const loop = await runSealed(cli, { image, code: "import time\nprint('started', flush=True)\nwhile True: time.sleep(0.1)", timeoutMs: 4000 });
  assert.equal(loop.timedOut, true);
  assert.match(loop.stdout, /started/);
  const left = await cli.run(["ps", "--all", "--quiet", "--filter", "label=otto-sealed-run"]);
  assert.equal(left.stdout.trim(), "", "no sealed container is left");
});
