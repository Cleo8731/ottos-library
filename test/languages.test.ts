// Languages beyond Python (milestone 2b, step 5: RD-64): the table of languages, the sealed run for each of them, the
// checking container's recipe for a language, the npm registry check, and migration 21. Docker and the registries are
// fakes: nothing is downloaded, built, run or asked of the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DockerCli } from "../src/core/containers/docker.ts";
import { buildCheckingContainer, checkingDockerfile, checkingReference, recipeProblem } from "../src/core/containers/downloads.ts";
import { DEFAULT_LANGUAGE, LANGUAGES, LANGUAGE_IDS, PYTHON, SCRATCH_DIR, indexName, languageById, libraryKey, runCommand, usesScratch, type Language } from "../src/core/containers/languages.ts";
import { parseHubImage, shortHash } from "../src/core/containers/names.ts";
import { checkNpmLibrary } from "../src/core/containers/registry.ts";
import { RUN_SCRATCH_SIZE, runSealed, sealedRunArgs } from "../src/core/containers/sealed-run.ts";
import { getFind } from "../src/core/containers/finder-state.ts";
import { getContainer, listContainers, recordContainer } from "../src/core/containers/store.ts";
import { openDbFile, schemaVersion } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { FakeNetwork, FakeRunner } from "./helpers/fake-docker.ts";
import { tempStudy } from "./helpers/temp.ts";

const docker = (runner: FakeRunner): DockerCli => new DockerCli(runner, "docker");
const fixedName = (): string => "otto-run-test";

// ---- the table ----------------------------------------------------------------------------------------------------

test("the table has a row for each language RD-64 lists, each on its official Docker Hub image, and SQL has none", () => {
  assert.deepEqual(
    LANGUAGES.map((l) => [l.id, l.image]),
    [
      ["python", "python:3.13-slim"],
      ["javascript", "node:24-slim"],
      ["java", "eclipse-temurin:25-jdk"],
      ["c", "gcc:15"],
      ["cpp", "gcc:15"],
      ["go", "golang:1.26"],
      ["rust", "rust:1-slim"],
      ["r", "r-base:4.6.2"],
      ["ruby", "ruby:3.4-slim"],
      ["bash", "bash:5"],
    ],
  );
  assert.equal(new Set(LANGUAGE_IDS).size, LANGUAGES.length, "ids are unique");
  assert.equal(languageById("sql"), null);
  for (const l of LANGUAGES) {
    assert.equal(parseHubImage(l.image)?.namespace, "library", `${l.id} uses an official image`);
    assert.ok(l.basePattern.test(l.image), `${l.id}: its own default image passes its base pattern`);
    assert.ok(l.name.length > 0 && l.hint.length > 0);
  }
  assert.equal(PYTHON.id, DEFAULT_LANGUAGE);
});

test("only Python and JavaScript and TypeScript have a library index; every other language runs its standard library only", () => {
  assert.deepEqual(
    LANGUAGES.filter((l) => l.index !== null).map((l) => [l.id, indexName(l)]),
    [["python", "PyPI"], ["javascript", "npm"]],
  );
  assert.equal(languageById("javascript")?.name, "JavaScript and TypeScript");
});

test("each language has its own time guard, set from measured runs of its own image", async () => {
  for (const l of LANGUAGES) {
    assert.ok(l.timeLimitMs > 0, l.id);
    assert.equal(l.timeMeasured, true, `${l.id}: every guard was set from timed runs`);
  }
  assert.equal(PYTHON.timeLimitMs, 20_000);
  // The limit a run uses is its language's, not a shared one.
  const slowLanguage: Language = { ...PYTHON, timeLimitMs: 7_000 };
  const runner = new FakeRunner();
  await runSealed(docker(runner), { image: "otto-check/cd:123", code: "1", language: slowLanguage }, fixedName);
  assert.equal(runner.calls[0]?.options.timeoutMs, 7_000);
});

test("a library's key is Python's normal form for Python, and starts with the language for another", () => {
  assert.equal(libraryKey(PYTHON, "Scikit_Learn"), "scikit-learn");
  assert.equal(libraryKey(languageById("javascript") as Language, "Lodash"), "javascript:lodash");
});

// ---- the sealed run for every language -------------------------------------------------------------------------------

const flags = (args: string[], name: string): string[] => args.flatMap((a, i) => (a === name ? [args[i + 1] ?? ""] : []));

test("every language's run keeps every seal: no network, read-only root, no powers, nobody, limits, no mounts", () => {
  for (const language of LANGUAGES) {
    const args = sealedRunArgs("otto-run-abc", "otto-check/cd:123", language);
    const one = (name: string): string | undefined => args[args.indexOf(name) + 1];
    assert.equal(one("--network"), "none", language.id);
    assert.ok(args.includes("--read-only"), language.id);
    assert.equal(one("--cap-drop"), "ALL", language.id);
    assert.equal(one("--security-opt"), "no-new-privileges", language.id);
    assert.equal(one("--user"), "65534:65534", language.id);
    assert.equal(one("--pull"), "never", language.id);
    assert.ok(one("--memory") !== undefined && one("--memory-swap") === one("--memory"), language.id);
    assert.ok(one("--cpus") !== undefined && Number(one("--pids-limit")) > 0, language.id);
    assert.ok(flags(args, "--tmpfs").some((t) => /^\/tmp:rw,noexec,nosuid,size=\d+m$/.test(t)), `${language.id}: /tmp can never run a program`);
    for (const forbidden of ["-v", "--volume", "--mount", "--privileged", "--network=host", "--device", "--cap-add", "-p", "--publish", "--add-host"]) assert.ok(!args.includes(forbidden), `${language.id} ${forbidden}`);
  }
});

test("only a language that writes its code to a file gets the extra scratch space, and it is the only place a program may run from", () => {
  for (const language of LANGUAGES) {
    const args = sealedRunArgs("otto-run-abc", "otto-check/cd:123", language);
    const scratch = flags(args, "--tmpfs").filter((t) => t.startsWith(`${SCRATCH_DIR}:`));
    const workdir = args[args.indexOf("--workdir") + 1];
    if (usesScratch(language)) {
      assert.equal(scratch.length, 1, language.id);
      assert.equal(scratch[0], `${SCRATCH_DIR}:rw,exec,nosuid,nodev,size=${RUN_SCRATCH_SIZE},uid=65534,gid=65534,mode=0700`, language.id);
      assert.equal(workdir, SCRATCH_DIR, language.id);
    } else {
      assert.deepEqual(scratch, [], `${language.id} has no scratch space`);
      assert.equal(workdir, "/tmp", language.id);
    }
  }
  // Python keeps exactly the flags it had.
  const python = sealedRunArgs("n", "img", PYTHON);
  assert.deepEqual(flags(python, "--env"), ["HOME=/tmp", "PYTHONUNBUFFERED=1", "PYTHONDONTWRITEBYTECODE=1", "OMP_NUM_THREADS=1", "OPENBLAS_NUM_THREADS=1", "MPLCONFIGDIR=/tmp"]);
  assert.deepEqual(flags(python, "--tmpfs").length, 1);
  assert.deepEqual(python.slice(-4), ["img", "python", "-u", "-"]);
});

test("each toolchain gets the environment it needs to work on a read-only root, all pointing into the scratch space", () => {
  const env = (id: string): Record<string, string> => Object.fromEntries(flags(sealedRunArgs("n", "img", languageById(id) as Language), "--env").map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
  for (const id of ["javascript", "java", "c", "cpp", "go", "rust", "r"]) {
    assert.equal(env(id)["HOME"], SCRATCH_DIR, id);
    assert.equal(env(id)["TMPDIR"], SCRATCH_DIR, `${id}: a compiler's temporary files must be where programs may run`);
  }
  assert.equal(env("go")["GOCACHE"], "/opt/otto/go-cache", "Go reads the standard library its checking container compiled, read-only");
  assert.equal(env("go")["GOPATH"]?.startsWith(SCRATCH_DIR), true);
  assert.equal(env("go")["GOPROXY"], "off", "Go never tries the network");
  assert.equal(env("ruby")["HOME"], "/tmp");
});

test("the program that runs a language's code is fixed text: standard input for the interpreters, a file in the scratch space for the rest", () => {
  assert.deepEqual(runCommand(languageById("ruby") as Language), ["ruby", "-"]);
  assert.deepEqual(runCommand(languageById("bash") as Language), ["bash", "-s"]);
  const [sh, c, line] = runCommand(languageById("go") as Language);
  assert.deepEqual([sh, c], ["sh", "-c"]);
  assert.equal(line, `cat > ${SCRATCH_DIR}/main.go && exec go run ${SCRATCH_DIR}/main.go`);
  // The compiled languages compile first and run only when that worked, so a compile error is the run's own failed result.
  for (const id of ["java", "c", "cpp", "go", "rust"]) assert.equal((languageById(id) as Language).compiles, true, id);
  assert.match(runCommand(languageById("c") as Language)[2] ?? "", /^cat > \/work\/main\.c && gcc .* && exec \/work\/main$/);
  assert.match(runCommand(languageById("cpp") as Language)[2] ?? "", /^cat > \/work\/main\.cpp && g\+\+ -std=c\+\+23 .* && exec \/work\/main$/);
  assert.match(runCommand(languageById("javascript") as Language)[2] ?? "", /^cat > \/work\/main\.ts && exec node .*\/work\/main\.ts$/, "TypeScript is a .ts file Node strips the types from");
  assert.match(runCommand(languageById("rust") as Language)[2] ?? "", /rustc --edition 2024 .*&& exec \/work\/main$/);
  // Whatever the code says, it is only ever standard input: the arguments of one run never contain it.
  const args = sealedRunArgs("n", "img", languageById("c") as Language);
  assert.ok(!args.join(" ").includes("printf"));
});

test("a compile error is an ordinary failed run: its text comes back, the exit code is not 0, and the container is cleaned up", async () => {
  const runner = new FakeRunner((c) => (c.args[0] === "run" ? { exitCode: 1, stderr: "/work/main.c:1:1: error: unknown type name 'foo'\n" } : { exitCode: 1, stderr: "No such container" }));
  const result = await runSealed(docker(runner), { image: "otto-check/cd:123", code: "foo x;", language: languageById("c") as Language }, fixedName);
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /unknown type name/);
  assert.equal(result.startError, null);
  assert.equal(runner.calls[0]?.options.input, "foo x;", "the code goes in on standard input for every language");
  assert.deepEqual(runner.verbs(), ["run", "rm"]);
});

// ---- the checking container for a language -----------------------------------------------------------------------------------

test("a JavaScript container installs its pinned libraries with npm and no install scripts, and links them where Node looks", () => {
  const recipe = { language: "javascript" as const, base: "node:24-slim", libraries: [{ name: "lodash", version: "4.17.21" }, { name: "@types/node", version: "24.0.0" }] };
  const text = checkingDockerfile(recipe);
  const lines = text.split("\n");
  assert.equal(lines[0], "FROM node:24-slim");
  assert.equal(lines[1], 'LABEL otto-check="1"');
  assert.match(lines[2] ?? "", /^RUN mkdir -p \/opt\/otto && npm install --prefix \/opt\/otto .*--ignore-scripts .*lodash@4\.17\.21 @types\/node@24\.0\.0 && rm -rf \/tmp\/npm-cache && ln -s \/opt\/otto\/node_modules \/node_modules$/);
  assert.ok(!text.includes("pip"));
  // A language with no libraries is its base and a label.
  assert.equal(checkingDockerfile({ language: "c", base: "gcc:15", libraries: [] }), 'FROM gcc:15\nLABEL otto-check="1"\n');
  // Go's also compiles the standard library into its build cache once, with the same settings as a run.
  assert.equal(
    checkingDockerfile({ language: "go", base: "golang:1.26", libraries: [] }),
    'FROM golang:1.26\nLABEL otto-check="1"\nRUN CGO_ENABLED=0 GOTOOLCHAIN=local GOCACHE=/opt/otto/go-cache go build std && chmod -R a+rX /opt/otto/go-cache\n',
  );
  assert.equal(languageById("go")?.env.GOCACHE, "/opt/otto/go-cache");
});

test("a container's name follows its language, but Python's name is the one it had before languages existed", () => {
  const python = { language: "python" as const, base: "python:3.13-slim", libraries: [{ name: "numpy", version: "2.5.5" }] };
  const before = shortHash(JSON.stringify({ base: python.base, libraries: [["numpy", "2.5.5"]] }));
  assert.equal(checkingReference("cd", python), `otto-check/cd:${before}`);
  const c = { language: "c" as const, base: "gcc:15", libraries: [] };
  assert.notEqual(checkingReference("cd", c), checkingReference("cd", { ...c, language: "cpp" }), "C and C++ share an image but are two containers");
});

test("a recipe is refused for a language the app does not run, an image that is not the language's, libraries where there is no index, and a name that is not one", () => {
  assert.equal(recipeProblem({ language: "python", base: "python:3.13-slim", libraries: [{ name: "numpy", version: "2.5.5" }] }), null);
  assert.equal(recipeProblem({ language: "javascript", base: "node:24-slim", libraries: [{ name: "lodash", version: "4.17.21" }] }), null);
  assert.match(recipeProblem({ language: "cobol" as never, base: "python:3.13-slim", libraries: [] }) ?? "", /not a language the app can run/);
  assert.match(recipeProblem({ language: "go", base: "python:3.13-slim", libraries: [] }) ?? "", /not an image the app uses for Go/);
  assert.match(recipeProblem({ language: "go", base: "golang:1.26", libraries: [{ name: "x", version: "1" }] }) ?? "", /cannot add libraries for Go yet/);
  assert.match(recipeProblem({ language: "javascript", base: "node:24-slim", libraries: [{ name: "lodash; rm -rf /", version: "1" }] }) ?? "", /not a JavaScript and TypeScript library name/);
  assert.match(recipeProblem({ language: "javascript", base: "node:24-slim", libraries: [{ name: "lodash", version: "1; rm" }] }) ?? "", /not a release number/);
});

test("a Go container is built from its base and its compiled standard library, recorded with its language, and a record from before languages reads as Python", async () => {
  const study = tempStudy();
  try {
    let built = false;
    const reference = (): string => checkingReference("cd", { language: "go", base: "golang:1.26", libraries: [] });
    const runner = new FakeRunner((c) => {
      if (c.args[0] === "build") {
        built = true;
        return { exitCode: 0 };
      }
      if (c.args[0] === "image") {
        const name = c.args[4] ?? "";
        return name === "golang:1.26" || (built && name === reference()) ? { stdout: "313000000\n" } : { exitCode: 1 };
      }
      return undefined;
    });
    const result = await buildCheckingContainer(docker(runner), study.db, { subject: "cd", language: "go", base: "golang:1.26", libraries: [] });
    assert.equal(result.ok, true);
    const record = getContainer(study.db, reference());
    assert.equal(record?.language, "go");
    assert.deepEqual(record?.recipe, { language: "go", base: "golang:1.26", libraries: [] });
    assert.equal(runner.calls.find((c) => c.args[0] === "build")?.options.input, checkingDockerfile({ language: "go", base: "golang:1.26", libraries: [] }));

    // A row from migration 19 (no language column set, a recipe with no language) reads as Python.
    study.db.prepare("INSERT INTO containers (reference, kind, recipe, size_bytes, added_at) VALUES ('otto-check/cd:old', 'checking', ?, 1, '2026-11-30T00:00:00Z')").run(JSON.stringify({ base: "python:3.13-slim", libraries: [] }));
    const old = listContainers(study.db).find((c) => c.reference === "otto-check/cd:old");
    assert.equal(old?.language, "python");
    assert.equal(old?.recipe?.language, "python");
    recordContainer(study.db, { reference: "node:24-slim", kind: "image", language: "javascript", sizeBytes: 1 }, "cd");
    assert.equal(getContainer(study.db, "node:24-slim")?.language, "javascript");
  } finally {
    study.dispose();
  }
});

// ---- the npm registry check -------------------------------------------------------------------------------------------------

const npmUrl = (path: string): string => `https://registry.npmjs.org/${path}`;

test("an npm library that exists: its latest release and its unpacked size, asked for with one small request; a scoped name keeps its @ and has its slash written %2f", async () => {
  const network = new FakeNetwork({
    [npmUrl("lodash/latest")]: { status: 200, json: { name: "lodash", version: "4.17.21", dist: { unpackedSize: 1_410_000, tarball: "https://x" } } },
    [npmUrl("@types%2fnode/latest")]: { status: 200, json: { name: "@types/node", version: "24.0.1", dist: {} } },
    [npmUrl("lodash/4.17.20")]: { status: 200, json: { name: "lodash", version: "4.17.20", dist: { unpackedSize: 1_400_000 } } },
  });
  assert.deepEqual(await checkNpmLibrary(network, "lodash"), { status: "found", name: "lodash", version: "4.17.21", downloadBytes: 1_410_000, file: "unpacked" });
  assert.deepEqual(await checkNpmLibrary(network, "@types/node"), { status: "found", name: "@types/node", version: "24.0.1", downloadBytes: null, file: null });
  assert.equal((await checkNpmLibrary(network, "lodash", "4.17.20")).status === "found" && true, true);
  assert.deepEqual(network.requested, [npmUrl("lodash/latest"), npmUrl("@types%2fnode/latest"), npmUrl("lodash/4.17.20")]);
});

test("an npm name that does not exist, a registry that fails, and names that are not names", async () => {
  const network = new FakeNetwork({ [npmUrl("no-such-thing/latest")]: { status: 404, json: { error: "Not found" } } });
  assert.equal((await checkNpmLibrary(network, "no-such-thing")).status, "not_found");
  assert.equal((await checkNpmLibrary(new FakeNetwork({}), "lodash")).status, "unreachable");
  for (const bad of ["../etc", "lodash;rm", "a b", "", "@scope", "~tilde", "UPPER/x"]) assert.equal((await checkNpmLibrary(network, bad)).status, "invalid", bad);
  assert.equal((await checkNpmLibrary(network, "lodash", "1/../x")).status, "invalid");
});

// ---- migration 21 --------------------------------------------------------------------------------------------------------------

test("migration 21 adds a language to containers, subject containers and library requests; what was recorded before reads as Python", () => {
  assert.ok(MIGRATIONS.some((m) => m.version === 21));
  const dir = mkdtempSync(join(tmpdir(), "otto-test-"));
  try {
    const file = join(dir, "study.db");
    // A study record as it was after step 4 (migration 20), with a Python container, a subject's pick and a library request.
    const old = openDbFile(file, MIGRATIONS.filter((m) => m.version <= 20));
    assert.equal(schemaVersion(old), 20);
    old.prepare("INSERT INTO containers (reference, kind, recipe, size_bytes, added_at) VALUES ('otto-check/cd:abc', 'checking', ?, 5, '2026-11-30T00:00:00Z')").run(JSON.stringify({ base: "python:3.13-slim", libraries: [] }));
    old.prepare("INSERT INTO tool_finds (subject_code, status, pick, reference) VALUES ('CD', 'ready', ?, 'otto-check/cd:abc')").run(JSON.stringify({ summary: "s", base: { name: "python:3.13-slim", downloadBytes: 1, present: true }, libraries: [], notFound: [] }));
    old.prepare("INSERT INTO tool_finds (subject_code, status) VALUES ('LC', 'nothing')").run();
    old.prepare("INSERT INTO library_requests (subject_code, name, name_key, why, job, asked_at, status) VALUES ('CD', 'sympy', 'sympy', 'w', 'teacher', '2026-11-30T00:00:00Z', 'asked')").run();
    old.close();

    const db = openDbFile(file);
    try {
      assert.equal(schemaVersion(db), Math.max(...MIGRATIONS.map((m) => m.version)));
      assert.equal((db.prepare("SELECT language FROM containers").get() as { language: string }).language, "python");
      assert.equal((db.prepare("SELECT language FROM library_requests").get() as { language: string }).language, "python");
      const rows = db.prepare("SELECT subject_code, references_by_language FROM tool_finds ORDER BY subject_code").all() as { subject_code: string; references_by_language: string | null }[];
      assert.deepEqual(rows.map((r) => ({ ...r })), [
        { subject_code: "CD", references_by_language: '{"python":"otto-check/cd:abc"}' },
        { subject_code: "LC", references_by_language: null },
      ]);
      // A pick saved before languages existed reads as a pick of Python alone, with its container Python's.
      const find = getFind(db, "CD");
      assert.deepEqual(find?.references, { python: "otto-check/cd:abc" });
      assert.deepEqual(find?.pick?.languages.map((l) => [l.language, l.base.name, l.ticked]), [["python", "python:3.13-slim", true]]);
      assert.deepEqual(getFind(db, "LC")?.references, {});
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
