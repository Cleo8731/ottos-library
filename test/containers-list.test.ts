// Settings' container list and Remove (milestone 2b, step 4: RD-62), and the removal a later "delete a subject" or
// "turn a subject Off" will call. Docker is a fake that knows which images it has: nothing real is read or removed.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { DockerCli } from "../src/core/containers/docker.ts";
import { buildCheckingContainer } from "../src/core/containers/downloads.ts";
import { dockerCodeChecking } from "../src/core/containers/code-tool.ts";
import { containerList, containersOnlyForSubject, removeListed, removeSubjectContainers } from "../src/core/containers/list.ts";
import { getFind, saveFind, type FinderPick } from "../src/core/containers/finder-state.ts";
import { forgetContainer, getContainer, listContainers, recordContainer } from "../src/core/containers/store.ts";
import type { StudyDb } from "../src/core/db.ts";
import type { ContainersView } from "../src/shared/checking.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";
import { tempStudy } from "./helpers/temp.ts";

const BASE = "python:3.13-slim";
const SYMPY = { name: "sympy", version: "1.14.0" };

/** A Docker that has the given images (name to size in bytes), and removes one when asked. */
function fakeDocker(images: Record<string, number>): { docker: DockerCli; runner: FakeRunner; images: Record<string, number> } {
  const runner = new FakeRunner((c) => {
    const [verb, sub] = c.args;
    if (verb === "image" && sub === "inspect") {
      const size = images[c.args[4] ?? ""];
      return size === undefined ? { exitCode: 1, stderr: "Error: No such image" } : { stdout: `${size}\n` };
    }
    if (verb === "image" && sub === "rm") {
      const name = c.args[2] ?? "";
      if (images[name] === undefined) return { exitCode: 1, stderr: `Error response from daemon: No such image: ${name}` };
      delete images[name];
      return {};
    }
    return undefined;
  });
  return { docker: new DockerCli(runner, "docker"), runner, images };
}

function addSubject(db: StudyDb, code: string, name: string, position: number): void {
  db.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES (?, ?, 'taught', ?, '2026-11-30T00:00:00Z')").run(code, name, position);
}

const pick = (presentBase: boolean, libraries = [{ name: "sympy", version: "1.14.0", downloadBytes: 6_000_000, why: "w", ticked: true }]): FinderPick => ({
  summary: "s",
  languages: [{ language: "python", base: { name: BASE, downloadBytes: 43_000_000, present: presentBase }, libraries, ticked: true }],
  notFound: [],
});

/** Two courses, each with a base and a ready checking container; the first also has an older one a rebuild left behind. */
function seed(db: StudyDb): void {
  addSubject(db, "CD", "Calculus", 1);
  addSubject(db, "LC", "Leetcoding", 2);
  recordContainer(db, { reference: BASE, kind: "image", sizeBytes: 130_000_000 }, "CD");
  recordContainer(db, { reference: BASE, kind: "image", sizeBytes: 130_000_000 }, "LC");
  recordContainer(db, { reference: "otto-check/cd:old", kind: "checking", recipe: { language: "python", base: BASE, libraries: [] }, sizeBytes: 131_000_000 }, "CD");
  recordContainer(db, { reference: "otto-check/cd:new", kind: "checking", recipe: { language: "python", base: BASE, libraries: [SYMPY] }, sizeBytes: 200_000_000 }, "CD");
  recordContainer(db, { reference: "otto-check/lc:one", kind: "checking", recipe: { language: "python", base: BASE, libraries: [] }, sizeBytes: 131_000_000 }, "LC");
  saveFind(db, "CD", { status: "ready", pick: pick(true), references: { python: "otto-check/cd:new" } });
  saveFind(db, "LC", { status: "ready", pick: pick(true, []), references: { python: "otto-check/lc:one" } });
}

const allImages = (): Record<string, number> => ({ [BASE]: 130_000_000, "otto-check/cd:old": 131_000_000, "otto-check/cd:new": 201_000_000, "otto-check/lc:one": 131_000_000 });

// ---- the list

test("the list shows every container with its size from Docker, its courses, its libraries, and marks a replaced one", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const { docker } = fakeDocker(allImages());
    const view = await containerList(study.db, docker, "running");
    assert.equal(view.rows.length, 4);
    const row = (ref: string) => view.rows.find((r) => r.reference === ref)!;
    assert.equal(row("otto-check/cd:new").sizeBytes, 201_000_000, "Docker's size wins over the one noted");
    assert.equal(row("otto-check/cd:new").sizeFrom, "docker");
    assert.deepEqual(row("otto-check/cd:new").libraries, [SYMPY]);
    assert.deepEqual(row("otto-check/cd:new").courses, ["Calculus"]);
    assert.equal(row("otto-check/cd:new").unused, false);
    assert.equal(row("otto-check/cd:old").unused, true, "an older one no course uses is marked");
    assert.deepEqual(row("otto-check/cd:old").courses, []);
    assert.deepEqual(row(BASE).courses.sort(), ["Calculus", "Leetcoding"]);
    assert.equal(row(BASE).builtOn, 3);
    assert.match(row(BASE).removeSentence, /3 checking containers built on it keep working/);
  } finally {
    study.dispose();
  }
});

test("with Docker not running the noted size is shown and nothing is claimed about whether Docker has it", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const view = await containerList(study.db, null, "stopped");
    const base = view.rows.find((r) => r.reference === BASE)!;
    assert.equal(base.sizeBytes, 130_000_000);
    assert.equal(base.sizeFrom, "recorded");
    assert.equal(base.presence, "unknown");
  } finally {
    study.dispose();
  }
});

test("a container the user removed by hand shows as gone, and Remove clears its record", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const fake = fakeDocker(allImages());
    delete fake.images["otto-check/lc:one"];
    const view = await containerList(study.db, fake.docker, "running");
    const gone = view.rows.find((r) => r.reference === "otto-check/lc:one")!;
    assert.equal(gone.presence, "gone");
    assert.equal(gone.sizeBytes, null);
    assert.match(gone.removeSentence, /Docker no longer has this container/);
    assert.match(gone.removeSentence, /Leetcoding will have no checking/);
    const result = await removeListed(fake.docker, study.db, "otto-check/lc:one");
    assert.deepEqual(result, { ok: true, left: false });
    assert.equal(getContainer(study.db, "otto-check/lc:one"), null);
  } finally {
    study.dispose();
  }
});

// ---- Remove

test("removing a subject's current checking container sends its card back to the yes card with Download", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const fake = fakeDocker(allImages());
    const sentence = (await containerList(study.db, fake.docker, "running")).rows.find((r) => r.reference === "otto-check/cd:new")!.removeSentence;
    assert.match(sentence, /Remove the checking container for Calculus \(201 MB\)\?/);
    assert.match(sentence, /Calculus will have no checking by running code until you download its tools again/);
    const result = await removeListed(fake.docker, study.db, "otto-check/cd:new");
    assert.equal(result.ok, true);
    assert.equal(fake.images["otto-check/cd:new"], undefined, "gone from Docker");
    assert.equal(getContainer(study.db, "otto-check/cd:new"), null, "and from the record");
    const find = getFind(study.db, "CD")!;
    assert.equal(find.status, "picked", "the pick comes back, so the card offers Download");
    assert.deepEqual(find.references, {});
    assert.ok(getContainer(study.db, "otto-check/cd:old"), "other containers stay");
    assert.equal(getFind(study.db, "LC")?.status, "ready", "other courses are untouched");
  } finally {
    study.dispose();
  }
});

test("removing a course's container when it has no pick clears its row, so its card offers Find tools again", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    saveFind(study.db, "LC", { pick: null });
    const fake = fakeDocker(allImages());
    await removeListed(fake.docker, study.db, "otto-check/lc:one");
    assert.equal(getFind(study.db, "LC"), null);
  } finally {
    study.dispose();
  }
});

test("removing an older, replaced container changes no course's card", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const fake = fakeDocker(allImages());
    const before = getFind(study.db, "CD");
    assert.equal((await removeListed(fake.docker, study.db, "otto-check/cd:old")).ok, true);
    assert.deepEqual(getFind(study.db, "CD"), before);
  } finally {
    study.dispose();
  }
});

test("removing a base image removes only its name from Docker; checking containers built on it stay recorded, and picks say it must be downloaded again", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const fake = fakeDocker(allImages());
    const result = await removeListed(fake.docker, study.db, BASE);
    assert.deepEqual(result, { ok: true, left: false });
    assert.deepEqual(fake.runner.calls.filter((c) => c.args[1] === "rm").map((c) => c.args), [["image", "rm", BASE]], "removed by name, never by id and never forced");
    assert.ok(getContainer(study.db, "otto-check/cd:new"), "its checking containers stay recorded");
    assert.deepEqual(getFind(study.db, "CD")?.references, { python: "otto-check/cd:new" }, "and still current");
    assert.equal(getFind(study.db, "CD")?.pick?.languages[0]?.base.present, false, "the card's size counts the base again");
  } finally {
    study.dispose();
  }
});

test("a base image that was in Docker before the app asked is forgotten but not deleted", async () => {
  const study = tempStudy();
  try {
    recordContainer(study.db, { reference: BASE, kind: "image", sizeBytes: 1, alreadyThere: true }, "CD");
    const fake = fakeDocker({ [BASE]: 1 });
    const view = await containerList(study.db, fake.docker, "running");
    assert.match(view.rows[0]!.removeSentence, /will not delete it/);
    assert.deepEqual(await removeListed(fake.docker, study.db, BASE), { ok: true, left: true });
    assert.equal(fake.images[BASE], 1);
    assert.deepEqual(listContainers(study.db), []);
  } finally {
    study.dispose();
  }
});

test("Remove is refused while a course's tools download, and for a container the app never recorded", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    saveFind(study.db, "CD", { status: "downloading" });
    const fake = fakeDocker(allImages());
    const busy = await removeListed(fake.docker, study.db, "otto-check/cd:new");
    assert.equal(busy.ok, false);
    assert.equal(fake.runner.calls.length, 0, "Docker was not asked");
    assert.equal((await removeListed(fake.docker, study.db, "nginx:latest")).ok, false);
  } finally {
    study.dispose();
  }
});

test("when Docker refuses a removal, the reason comes back and the record stays", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const runner = new FakeRunner((c) => (c.args[1] === "rm" ? { exitCode: 1, stderr: "Error: image is being used by a running container" } : undefined));
    const result = await removeListed(new DockerCli(runner, "docker"), study.db, "otto-check/lc:one");
    assert.deepEqual(result, { ok: false, reason: "Error: image is being used by a running container" });
    assert.ok(getContainer(study.db, "otto-check/lc:one"));
    assert.equal(getFind(study.db, "LC")?.status, "ready");
  } finally {
    study.dispose();
  }
});

// ---- what only one subject uses (nothing calls this yet)

test("what only one subject uses: its checking containers, old and current, and a base nobody else needs", () => {
  const study = tempStudy();
  try {
    seed(study.db);
    assert.deepEqual(containersOnlyForSubject(study.db, "CD").map((c) => c.reference).sort(), ["otto-check/cd:new", "otto-check/cd:old"], "the base is shared with Leetcoding, so it stays");
    forgetContainer(study.db, "otto-check/lc:one");
    recordContainer(study.db, { reference: "ubuntu:24.04", kind: "image", sizeBytes: 1 }, "LC");
    assert.ok(containersOnlyForSubject(study.db, "LC").some((c) => c.reference === "ubuntu:24.04"));
    recordContainer(study.db, { reference: "otto-check/cd:odd", kind: "checking", recipe: { language: "python", base: "ubuntu:24.04", libraries: [] }, sizeBytes: 1 }, "CD");
    assert.ok(!containersOnlyForSubject(study.db, "LC").some((c) => c.reference === "ubuntu:24.04"), "a base another subject's container is built on stays");
  } finally {
    study.dispose();
  }
});

test("removing what only one subject uses leaves the others' containers and ends its share of the base", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const fake = fakeDocker(allImages());
    const done = await removeSubjectContainers(fake.docker, study.db, "CD");
    assert.deepEqual(done.removed.sort(), ["otto-check/cd:new", "otto-check/cd:old"]);
    assert.deepEqual(done.failed, []);
    assert.deepEqual(Object.keys(fake.images).sort(), [BASE, "otto-check/lc:one"].sort(), "only Calculus's containers left Docker");
    assert.deepEqual(getContainer(study.db, BASE)?.subjects, ["LC"], "the shared base no longer lists Calculus");
    assert.deepEqual(getFind(study.db, "CD")?.references, {});
    assert.deepEqual(getFind(study.db, "LC")?.references, { python: "otto-check/lc:one" });
  } finally {
    study.dispose();
  }
});

test("a matching box with a course name is shared only after the second yes and stays until the last course releases it", async () => {
  const study = tempStudy();
  try {
    const { db } = study;
    const reference = "otto-check/aa:old";
    const recipe = { language: "python" as const, base: BASE, libraries: [SYMPY] };
    const fake = fakeDocker({ [reference]: 10 });
    addSubject(db, "aa", "Patterns", 1);
    addSubject(db, "bb", "Forms", 2);
    recordContainer(db, { reference, kind: "checking", recipe, sizeBytes: 10 }, "aa");
    saveFind(db, "aa", { status: "ready", pick: pick(true), references: { python: reference } });
    saveFind(db, "bb", { status: "picked", pick: pick(true) });
    const checking = dockerCodeChecking(db, fake.runner);
    assert.equal(await checking.laterOfferFor!("bb"), null);
    const built = await buildCheckingContainer(fake.docker, db, { subject: "bb", ...recipe });
    assert.ok(built.ok && built.alreadyThere && built.reference === reference);
    assert.ok(!fake.runner.verbs().includes("build"));
    saveFind(db, "bb", { status: "ready", references: { python: built.reference } });
    assert.deepEqual(getContainer(db, reference)?.subjects, ["aa", "bb"]);
    assert.deepEqual((await removeSubjectContainers(fake.docker, db, "aa")).removed, []);
    assert.equal(await checking.laterOfferFor!("aa"), null);
    assert.deepEqual(getFind(db, "aa")?.references, {});
    assert.equal((await checking.laterOfferFor!("bb"))?.languages[0]?.image, reference);
    assert.deepEqual((await containerList(db, fake.docker, "running")).rows[0]?.courses, ["Forms"]);
    assert.deepEqual((await removeSubjectContainers(fake.docker, db, "bb")).removed, [reference]);
    assert.deepEqual(fake.images, {});
  } finally {
    study.dispose();
  }
});

// ---- the window

let r: Renderer;
let CheckingView: ComponentType<Record<string, unknown>>;
before(async () => {
  r = await startRenderer();
  CheckingView = (await r.load<{ CheckingView: typeof CheckingView }>("src/renderer/settings/CheckingSection.tsx")).CheckingView;
});
after(async () => {
  await r.close();
});

const state = { docker: "running", engineVersion: "29.8.0", downloadUrl: "https://example.test" } as const;
const page = (containers: ContainersView | null): string => r.html(createElement(CheckingView, { state, containers, onRemove: async () => null }));

test("Settings lists each container, marks a replaced one, and gives every row a Remove", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const html = page(await containerList(study.db, fakeDocker(allImages()).docker, "running"));
    assert.match(html, /Base image python:3\.13-slim/);
    assert.match(html, /201 MB on disk/);
    assert.match(html, /with sympy 1\.14\.0/);
    assert.match(html, /Used by Calculus\./);
    assert.match(html, /No longer used: replaced by a newer one\./);
    assert.equal((html.match(/>Remove</g) ?? []).length, 4);
    assert.ok(!html.includes("remove-ask"), "the question shows only after Remove is pressed");
  } finally {
    study.dispose();
  }
});

test("with Docker stopped the list says the size is the noted one, and Remove starts Docker Desktop first", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const html = r.html(createElement(CheckingView, { state: { ...state, docker: "stopped", engineVersion: null }, containers: await containerList(study.db, null, "stopped"), onRemove: async () => null }));
    assert.equal(html.match(/Sizes are from the last download or build/g)?.length, 1);
    assert.ok(!/<button[^>]*disabled=""[^>]*>Remove<\/button>/.test(html), "Remove can be pressed");
    assert.equal(html.match(/Remove starts Docker Desktop first/g)?.length, 1);
  } finally {
    study.dispose();
  }
});

test("a gone container reads as gone, and an empty list says so", async () => {
  const study = tempStudy();
  try {
    seed(study.db);
    const fake = fakeDocker({});
    assert.match(page(await containerList(study.db, fake.docker, "running")), /Docker no longer has it/);
    assert.match(page({ docker: "running", rows: [] }), /has not downloaded or built any containers yet/);
  } finally {
    study.dispose();
  }
});

// ---- the real engine (only with OTTO_DOCKER_TESTS=1; it only reads, and never removes anything)

test("with the real engine: the list reads an image's size from Docker and finds a missing one gone", { skip: process.env["OTTO_DOCKER_TESTS"] !== "1" && "set OTTO_DOCKER_TESTS=1 to run against the real Docker engine" }, async (t) => {
  const { spawnRunner } = await import("../src/core/containers/command-runner.ts");
  const { findDocker } = await import("../src/core/containers/docker.ts");
  const found = await findDocker(spawnRunner);
  if (found.kind !== "running") return t.skip("Docker is not running");
  const cli = new DockerCli(spawnRunner, found.program);
  const study = tempStudy();
  try {
    recordContainer(study.db, { reference: BASE, kind: "image", sizeBytes: 1 }, "CD");
    recordContainer(study.db, { reference: "otto-check/not-here:0000", kind: "checking", recipe: { language: "python", base: BASE, libraries: [] }, sizeBytes: 1 }, "CD");
    const view = await containerList(study.db, cli, "running");
    const base = view.rows.find((r) => r.reference === BASE)!;
    if (base.presence === "present") assert.ok((base.sizeBytes ?? 0) > 1, "a real size from Docker, not the recorded 1");
    assert.equal(view.rows.find((r) => r.reference === "otto-check/not-here:0000")?.presence, "gone");
  } finally {
    study.dispose();
  }
});

// ---- more than one language (RD-64) ---------------------------------------------------------------------------------

/** A course with a Python and a Go container: each language is its own current container of the subject. */
function seedTwoLanguages(db: StudyDb): void {
  addSubject(db, "CD", "Calculus", 1);
  recordContainer(db, { reference: BASE, kind: "image", language: "python", sizeBytes: 130_000_000 }, "CD");
  recordContainer(db, { reference: "golang:1.26", kind: "image", language: "go", sizeBytes: 800_000_000 }, "CD");
  recordContainer(db, { reference: "otto-check/cd:py", kind: "checking", recipe: { language: "python", base: BASE, libraries: [SYMPY] }, sizeBytes: 200_000_000 }, "CD");
  recordContainer(db, { reference: "otto-check/cd:go", kind: "checking", recipe: { language: "go", base: "golang:1.26", libraries: [] }, sizeBytes: 800_000_000 }, "CD");
  const both: FinderPick = {
    summary: "s",
    languages: [
      { language: "python", base: { name: BASE, downloadBytes: 43_000_000, present: true }, libraries: [{ name: "sympy", version: "1.14.0", downloadBytes: 6_000_000, why: "w", ticked: true }], ticked: true },
      { language: "go", base: { name: "golang:1.26", downloadBytes: 313_000_000, present: true }, libraries: [], ticked: true },
    ],
    notFound: [],
  };
  saveFind(db, "CD", { status: "ready", pick: both, references: { python: "otto-check/cd:py", go: "otto-check/cd:go" } });
}

test("each row names its language, and a course with two languages is the current user of both containers", async () => {
  const study = tempStudy();
  try {
    seedTwoLanguages(study.db);
    const fake = fakeDocker({ [BASE]: 130_000_000, "golang:1.26": 800_000_000, "otto-check/cd:py": 200_000_000, "otto-check/cd:go": 800_000_000 });
    const view = await containerList(study.db, fake.docker, "running");
    const row = (ref: string) => view.rows.find((r) => r.reference === ref)!;
    assert.deepEqual([row("otto-check/cd:go").language, row("otto-check/cd:go").languageName], ["go", "Go"]);
    assert.deepEqual([row("golang:1.26").language, row("golang:1.26").languageName], ["go", "Go"]);
    assert.deepEqual(row("otto-check/cd:py").courses, ["Calculus"]);
    assert.deepEqual(row("otto-check/cd:go").courses, ["Calculus"]);
    assert.equal(row("otto-check/cd:go").unused, false);
    const html = page(view);
    assert.match(html, /Go checking container/);
    assert.match(html, /Python checking container/);
    assert.match(html, /Base image golang:1\.26<\/b><span class="muted"> for Go/);
  } finally {
    study.dispose();
  }
});

test("removing one language's container sends the card back to Download, and leaves the other language's container current", async () => {
  const study = tempStudy();
  try {
    seedTwoLanguages(study.db);
    const fake = fakeDocker({ [BASE]: 1, "golang:1.26": 1, "otto-check/cd:py": 1, "otto-check/cd:go": 1 });
    assert.equal((await removeListed(fake.docker, study.db, "otto-check/cd:go")).ok, true);
    const find = getFind(study.db, "CD")!;
    assert.equal(find.status, "picked");
    assert.deepEqual(find.references, { python: "otto-check/cd:py" });
    assert.equal(find.pick?.languages.length, 2, "the pick stays, so Download builds Go again");
    // The Go base image going too marks only Go's base as not downloaded.
    assert.equal((await removeListed(fake.docker, study.db, "golang:1.26")).ok, true);
    assert.deepEqual(getFind(study.db, "CD")?.pick?.languages.map((l) => [l.language, l.base.present]), [["python", true], ["go", false]]);
    // Removing what only this course uses empties its references.
    const done = await removeSubjectContainers(fake.docker, study.db, "CD");
    assert.deepEqual(done.failed, []);
    assert.deepEqual(getFind(study.db, "CD")?.references, {});
  } finally {
    study.dispose();
  }
});
