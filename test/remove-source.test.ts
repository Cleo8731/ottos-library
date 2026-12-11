// Removing one of the user's own files while nothing has used it (src/core/sources/remove.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { completeFirstRun } from "../src/core/learner.ts";
import { updatePlan } from "../src/core/librarian/state.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { Inbox } from "../src/core/sources/inbox.ts";
import { removalProblem, removeOwnSource } from "../src/core/sources/remove.ts";
import { savedPagesOf } from "../src/core/sources/own-pages.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { sourcePath } from "../src/core/notes/paths.ts";
import { tempStudy } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const CACHING = "# Caching\n\nA cache keeps copies of recent answers close to the user so that a read does not have to reach the database.";
const BALANCING = "# Load balancing\n\nA load balancer spreads requests over several servers so that no single server is overloaded.";

/** The first run is done with two subjects, so each has a queued course plan. */
function savedSubjects(db: Parameters<typeof completeFirstRun>[0]): void {
  completeFirstRun(db, {
    aboutMe: "",
    goals: [{ name: "Learn", dueDate: "" }],
    subjects: [
      { code: "sd", name: "System design", mode: "course" },
      { code: "cd", name: "Coding", mode: "taught" },
    ],
  });
}

test("a file of a subject that is not saved yet is removed with its whole folder", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    // The first-run screen: the subject only exists in the form, so no plan has seen the file.
    await takeFile(store, "sd", "caching.md", enc(CACHING));
    await takeFile(store, "sd", "load-balancing.md", enc(BALANCING));
    assert.equal(savedPagesOf(store, "sd").length, 2);

    assert.deepEqual(removeOwnSource(study.db, store, "sd", "yours-01"), { ok: true });
    assert.deepEqual(savedPagesOf(store, "sd").map((p) => p.id), ["yours-02"]);
    assert.equal(existsSync(sourcePath(study.dir, "yours-01")), false);
    assert.equal(existsSync(sourcePath(study.dir, "yours-02")), true);
  } finally {
    study.dispose();
  }
});

test("a file is still removable while its subject's first plan waits to start", async () => {
  const study = tempStudy();
  try {
    savedSubjects(study.db);
    const store = new SourceStore(study.dir);
    await takeFile(store, "sd", "caching.md", enc(CACHING));
    assert.equal(removalProblem(study.db, store, "sd", "yours-01"), null);
    assert.deepEqual(removeOwnSource(study.db, store, "sd", "yours-01"), { ok: true });
    assert.equal(store.record("yours-01"), null);
  } finally {
    study.dispose();
  }
});

test("a file that a plan has used cannot be removed, because notes cite it", async () => {
  const study = tempStudy();
  try {
    savedSubjects(study.db);
    const store = new SourceStore(study.dir);
    await takeFile(store, "sd", "caching.md", enc(CACHING));
    await takeFile(store, "cd", "balancing.md", enc(BALANCING));

    for (const status of ["planning", "ready", "approved"] as const) {
      updatePlan(study.db, "sd", { status });
      const result = removeOwnSource(study.db, store, "sd", "yours-01");
      assert.equal(result.ok, false, status);
      assert.match(removalProblem(study.db, store, "sd", "yours-01") ?? "", /already used/);
      assert.equal(existsSync(sourcePath(study.dir, "yours-01")), true);
    }
    // A plan that failed read nothing that anything cites, and another subject's files are not affected.
    updatePlan(study.db, "sd", { status: "failed" });
    assert.equal(removalProblem(study.db, store, "sd", "yours-01"), null);
    assert.deepEqual(removeOwnSource(study.db, store, "cd", "yours-02"), { ok: true });
  } finally {
    study.dispose();
  }
});

test("a file given to two subjects stays for the one that keeps it", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    await takeFile(store, "sd", "caching.md", enc(CACHING));
    // The same text dropped for another subject is the same source.
    await takeFile(store, "cd", "caching-copy.md", enc(CACHING));
    assert.deepEqual(store.record("yours-01")?.subjects, ["cd", "sd"]);

    assert.deepEqual(removeOwnSource(study.db, store, "sd", "yours-01"), { ok: true });
    assert.deepEqual(store.record("yours-01")?.subjects, ["cd"]);
    assert.equal(savedPagesOf(store, "sd").length, 0);
    assert.equal(savedPagesOf(store, "cd").length, 1);
  } finally {
    study.dispose();
  }
});

test("a removed file leaves the inbox list, and so does a copy of it dropped twice", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const inbox = new Inbox({ store, call: { db: study.db, tempRoot: study.dir } });
    const file = (name: string, text: string) => ({ name, read: async () => enc(text) });
    inbox.add("sd", [file("caching.md", CACHING), file("caching-again.md", CACHING), file("balancing.md", BALANCING)]);
    await inbox.idle();
    assert.equal(inbox.items().length, 3);

    assert.deepEqual(removeOwnSource(study.db, store, "sd", "yours-01"), { ok: true });
    inbox.forget("sd", "yours-01");
    assert.deepEqual(inbox.items().map((i) => i.name), ["balancing.md"]);
  } finally {
    study.dispose();
  }
});

test("a web page or an unknown file is not removed this way", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    store.add({ text: "A saved web page about caches and more.", original: new Uint8Array(), originalExtension: "html", url: "https://example.com/a", title: "Web", short: "Web", subject: "sd", contentType: "text/html" });
    assert.equal(removeOwnSource(study.db, store, "sd", "web-01").ok, false);
    assert.equal(removeOwnSource(study.db, store, "sd", "yours-09").ok, false);
    assert.notEqual(store.record("web-01"), null);
  } finally {
    study.dispose();
  }
});
