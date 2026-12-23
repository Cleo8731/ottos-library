import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { existsSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { NoteStore, USER_WRITER, modelWriter } from "../src/core/notes/store.ts";
import { claimsPath, notePath, sourcePath, sourcesDirPath } from "../src/core/notes/paths.ts";
import { parseNote, serializeNote } from "../src/core/notes/format.ts";
import { indexNote, searchNotes } from "../src/core/notes/search.ts";
import { deriveGraph, incomingLinks, noteIdsIn, type NoteDraft } from "../src/shared/notes.ts";
import { completeFirstRun, renameSubject } from "../src/core/learner.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const MODEL = modelWriter({ model: "test-model", effort: "high" });
const T1 = new Date("2026-11-24T10:00:00Z");
const T2 = new Date("2026-11-25T08:30:00Z");

function draft(id: string, overrides: Partial<NoteDraft> = {}): NoteDraft {
  return {
    id,
    title: `Title of ${id}`,
    subject: "Coding",
    terms: [`term of ${id}`],
    prerequisites: [],
    followsFrom: [],
    kindOf: null,
    sources: [],
    body: `Text of ${id}.`,
    ...overrides,
  };
}

async function openStore(study: TempStudy, now: Date = T1): Promise<NoteStore> {
  return NoteStore.open(study.dir, study.db, () => now);
}

function noteText(id: string, overrides: Partial<NoteDraft> = {}): string {
  return serializeNote({ ...draft(id, overrides), author: { by: "the user", at: T1.toISOString() }, revised: [] });
}

function gitLog(study: TempStudy, ...args: string[]): string {
  return execFileSync("git", ["log", ...args], { cwd: join(study.dir, "notes"), encoding: "utf8" });
}

test("opening makes the notes folder a git repository and the sources folder", async () => {
  const study = tempStudy();
  try {
    await openStore(study);
    assert.ok(existsSync(join(study.dir, "notes", ".git")));
    assert.ok(existsSync(sourcesDirPath(study.dir)));
    assert.equal(sourcePath(study.dir, "web-01"), join(study.dir, "sources", "web-01"));
    assert.throws(() => sourcePath(study.dir, "../outside"));
    assert.equal(claimsPath(study.dir, "cd-07"), join(study.dir, "notes", "cd-07.claims.json"));
  } finally {
    study.dispose();
  }
});

test("a new note is one commit that says what, why and who, and reads back the same", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    const input = draft("cd-01", {
      title: "Binary search: halving",
      terms: ["binary search", "bisection"],
      prerequisites: ["cd-02"],
      followsFrom: [{ premises: ["cd-02", "cd-03"], basis: "each step halves the range" }],
      kindOf: "cd-04",
      sources: [{ id: "web-01", kind: "web" }],
      body: "Find a value in a sorted array.\n\n$$T(n) = T(n/2) + O(1)$$\n\n```python\nlo, hi = 0, len(a)\n```",
    });
    const result = await store.write({ draft: input, by: MODEL, what: "Add the note on binary search", why: "It is in the coding course plan." });
    assert.equal(result.created, true);
    assert.ok(result.commit);

    const read = store.read("cd-01");
    assert.ok(read);
    assert.deepEqual({ ...read, author: undefined, revised: undefined }, { ...input, author: undefined, revised: undefined });
    assert.deepEqual(read.author, { by: "test-model", effort: "high", at: "2026-11-24T10:00:00.000Z" });
    assert.deepEqual(read.revised, []);
    assert.ok(existsSync(notePath(study.dir, "cd-01")));

    assert.equal(gitLog(study, "--oneline").trim().split("\n").length, 1);
    const message = gitLog(study, "-1", "--format=%B");
    assert.match(message, /^Add the note on binary search/);
    assert.match(message, /Why: It is in the coding course plan\./);
    assert.match(message, /By: test-model, high effort/);
    assert.match(gitLog(study, "-1", "--format=%an"), /test-model \(high effort\)/);
    // The file the user could open holds the front matter and the text, nothing else.
    assert.match(readFileSync(notePath(study.dir, "cd-01"), "utf8"), /^---\nid: cd-01\n/);
  } finally {
    study.dispose();
  }
});

test("a later change keeps the first author, adds a revised entry and makes its own commit", async () => {
  const study = tempStudy();
  try {
    let store = await openStore(study, T1);
    await store.write({ draft: draft("cd-01"), by: MODEL, what: "Add cd-01", why: "first" });

    store = await openStore(study, T2);
    const changed = draft("cd-01", { body: "A better text." });
    const result = await store.write({ draft: changed, by: USER_WRITER, what: "Reword cd-01", why: "clearer", meaningChanged: false });
    assert.equal(result.created, false);
    assert.ok(result.commit);

    const note = store.read("cd-01");
    assert.ok(note);
    assert.equal(note.body, "A better text.");
    assert.equal(note.author.by, "test-model");
    assert.deepEqual(note.revised, [{ by: "the user", at: "2026-11-25T08:30:00.000Z", meaningChanged: false }]);

    const history = await store.history("cd-01");
    assert.deepEqual(history.map((h) => [h.what, h.by]), [["Reword cd-01", "the user"], ["Add cd-01", "test-model (high effort)"]]);
    assert.match(gitLog(study, "-1", "--format=%B"), /Meaning changed: no/);

    // Writing the same note again changes nothing and makes no commit.
    const again = await store.write({ draft: changed, by: USER_WRITER, what: "Reword again", why: "none" });
    assert.equal(again.commit, null);
    assert.equal(gitLog(study, "--oneline").trim().split("\n").length, 2);
  } finally {
    study.dispose();
  }
});

test("read, list, scan and graph share file reads and pick up edits and removals", async (t) => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    const first = notePath(study.dir, "cd-01");
    const second = notePath(study.dir, "cd-02");
    writeFileSync(second, noteText("cd-02"));
    writeFileSync(first, noteText("cd-01", { title: "Heap" }));
    utimesSync(first, T1, T1);

    const reads = t.mock.method(fs, "readFileSync");
    syncBuiltinESMExports();
    try {
      assert.equal(store.read("cd-02")?.title, "Title of cd-02");
      assert.deepEqual(store.list().map((n) => n.id), ["cd-01", "cd-02"]);
      assert.equal(store.read("cd-01")?.title, "Heap");
      assert.equal(store.graph().notes[0]?.title, "Heap");
      assert.equal(reads.mock.callCount(), 2);

      // An edit of the same length, then a longer edit with the same modification time.
      writeFileSync(first, noteText("cd-01", { title: "Trie" }));
      utimesSync(first, T2, T2);
      assert.equal(store.scan().notes[0]?.title, "Trie");
      assert.equal(store.read("cd-01")?.title, "Trie");
      writeFileSync(first, noteText("cd-01", { title: "Radix tree" }));
      utimesSync(first, T2, T2);
      assert.equal(store.read("cd-01")?.title, "Radix tree");
      assert.equal(store.graph().notes[0]?.title, "Radix tree");
      assert.equal(reads.mock.callCount(), 4);

      // Replacing a file can preserve both its size and its modification time.
      const replacement = join(study.dir, "replacement.md");
      writeFileSync(replacement, noteText("cd-01", { title: "Parse tree" }));
      utimesSync(replacement, T2, T2);
      renameSync(replacement, first);
      assert.equal(store.read("cd-01")?.title, "Parse tree");

      rmSync(first);
      assert.deepEqual(store.list().map((n) => n.id), ["cd-02"]);
      assert.equal(store.read("cd-01"), null);
      assert.equal(reads.mock.callCount(), 5);
    } finally {
      reads.mock.restore();
      syncBuiltinESMExports();
    }
  } finally {
    study.dispose();
  }
});

test("changing a returned note or its nested fields cannot change another read", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    const note = {
      ...draft("cd-02", {
        prerequisites: ["cd-01"],
        followsFrom: [{ premises: ["cd-01"], basis: "by definition" }],
        sources: [{ id: "web-01", kind: "web" }],
      }),
      author: { by: "test-model", at: T1.toISOString() },
      revised: [{ by: "the user", at: T2.toISOString(), meaningChanged: true }],
    };
    writeFileSync(notePath(study.dir, note.id), serializeNote(note));
    const read = store.read(note.id);
    assert.ok(read);
    read.title = "Edited";
    read.terms.push("more");
    read.prerequisites.pop();
    read.followsFrom[0]!.premises.push("cd-03");
    read.followsFrom[0]!.basis = "another reason";
    read.sources[0]!.id = "web-02";
    read.author.by = "someone else";
    read.revised[0]!.meaningChanged = false;
    const listed = store.list()[0];
    assert.deepEqual(listed, note);
    listed.sources.pop();
    listed.followsFrom.pop();
    listed.revised.pop();
    assert.deepEqual(store.read(note.id), note);
  } finally {
    study.dispose();
  }
});

test("a failed commit restores the old note even when the draft is read during the write", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    const request = { draft: draft("cd-01"), by: MODEL, what: "Add cd-01", why: "first" };
    await store.write(request);
    const original = store.read("cd-01");
    writeFileSync(join(study.dir, "notes", ".git", "HEAD.lock"), "");
    const writing = store.write({ ...request, draft: draft("cd-01", { body: "A draft." }), what: "Edit cd-01" });
    await Promise.resolve(); // Let the queued write reach its first git call.
    const during = store.read("cd-01");
    await assert.rejects(writing, /git commit failed/);
    assert.equal(during?.body, "A draft.");
    assert.deepEqual(store.read("cd-01"), original);
    assert.deepEqual(store.list(), [original]);
  } finally {
    study.dispose();
  }
});

test("claims written with a note go in the same commit, beside it", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    await store.write({ draft: draft("cd-01"), by: MODEL, what: "Add cd-01", why: "x", claims: { claims: [] } });
    assert.ok(existsSync(claimsPath(study.dir, "cd-01")));
    const files = execFileSync("git", ["show", "--name-only", "--format=", "HEAD"], { cwd: join(study.dir, "notes"), encoding: "utf8" });
    assert.match(files, /cd-01\.md/);
    assert.match(files, /cd-01\.claims\.json/);
    // A claims file is not a note.
    assert.deepEqual(store.list().map((n) => n.id), ["cd-01"]);
  } finally {
    study.dispose();
  }
});

test("the next free id follows the subject's highest number and is never reused", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    assert.equal(store.nextId("cd"), "cd-01");
    await store.write({ draft: draft("cd-01"), by: MODEL, what: "a", why: "b" });
    await store.write({ draft: draft("cd-07"), by: MODEL, what: "a", why: "b" });
    await store.write({ draft: draft("sd-03", { subject: "System design" }), by: MODEL, what: "a", why: "b" });
    assert.equal(store.nextId("cd"), "cd-08");
    assert.equal(store.nextId("sd"), "sd-04");
    assert.equal(store.nextId("la"), "la-01");

    // Even with the file gone, the number is not given out again.
    rmSync(notePath(study.dir, "cd-07"));
    assert.equal(store.nextId("cd"), "cd-08");
    assert.throws(() => store.nextId("Coding"));
  } finally {
    study.dispose();
  }
});

test("the graph holds each kind of link, and leaves out links to notes that do not exist", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    await store.write({ draft: draft("cd-01"), by: MODEL, what: "a", why: "b" });
    await store.write({ draft: draft("cd-02", { prerequisites: ["cd-01"] }), by: MODEL, what: "a", why: "b" });
    await store.write({ draft: draft("cd-03", { kindOf: "cd-01" }), by: MODEL, what: "a", why: "b" });
    await store.write({
      draft: draft("cd-04", {
        prerequisites: ["cd-99"],
        followsFrom: [{ premises: ["cd-01", "cd-02"], basis: "together" }, { premises: ["cd-77"], basis: "missing" }],
      }),
      by: MODEL,
      what: "a",
      why: "b",
    });

    const graph = store.graph();
    assert.deepEqual(graph.notes.map((n) => [n.id, n.term]), [["cd-01", "term of cd-01"], ["cd-02", "term of cd-02"], ["cd-03", "term of cd-03"], ["cd-04", "term of cd-04"]]);
    assert.deepEqual(graph.prerequisites, [{ from: "cd-01", to: "cd-02" }]);
    assert.deepEqual(graph.kindOf, [{ child: "cd-03", parent: "cd-01" }]);
    assert.deepEqual(graph.arguments, [{ id: "cd-04#1", conclusion: "cd-04", premises: ["cd-01", "cd-02"], basis: "together" }]);

    const into01 = incomingLinks(graph, "cd-01");
    assert.deepEqual(into01.neededFor, ["cd-02"]);
    assert.deepEqual(into01.kinds, ["cd-03"]);
    assert.deepEqual(into01.usedIn.map((a) => a.conclusion), ["cd-04"]);
  } finally {
    study.dispose();
  }
});

test("a note file that cannot be read is reported and does not hide the others", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    await store.write({ draft: draft("cd-01"), by: MODEL, what: "a", why: "b" });
    const path = notePath(study.dir, "cd-02");
    writeFileSync(path, noteText("cd-02"));
    assert.equal(store.list().length, 2);
    writeFileSync(path, "no front matter here", "utf8");
    const scan = store.scan();
    assert.deepEqual(scan.notes.map((n) => n.id), ["cd-01"]);
    assert.equal(scan.unreadable[0]?.file, "cd-02.md");
    assert.throws(() => store.read("cd-02"), /no front matter/);
    assert.deepEqual(store.scan(), scan);
    writeFileSync(path, noteText("cd-03"));
    assert.match(store.scan().unreadable[0]!.reason, /does not match the file name/);
    writeFileSync(path, noteText("cd-02"));
    assert.deepEqual(store.scan().unreadable, []);
    assert.deepEqual(store.list().map((n) => n.id), ["cd-01", "cd-02"]);
  } finally {
    study.dispose();
  }
});

test("note text is kept as written, and the ids inside it can be found", () => {
  const note = { ...draft("cd-05", { body: "Uses [heap](cd-08) and cd-02, not 7cd-02 or cd-2." }), author: { by: "the user", at: "2026-11-24T10:00:00.000Z" }, revised: [] };
  const again = parseNote(serializeNote(note));
  assert.equal(again.body, note.body);
  assert.deepEqual(noteIdsIn(again.body), ["cd-08", "cd-02"]);
  assert.deepEqual(deriveGraph([again]).notes.map((n) => n.id), ["cd-05"]);
});

test("search ranks a title match above a text match, finds words while they are typed, and follows writes", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    await store.write({ draft: draft("cd-01", { title: "Sliding window", terms: ["sliding window"], body: "Keep a range over an array." }), by: MODEL, what: "a", why: "b" });
    await store.write({ draft: draft("cd-02", { title: "Two pointers", terms: ["two pointers"], body: "A sliding window is a kind of two pointers." }), by: MODEL, what: "a", why: "b" });
    await store.write({ draft: draft("sd-01", { subject: "System design", title: "Load balancer", terms: ["load balancer"], body: "Spreads requests over servers." }), by: MODEL, what: "a", why: "b" });

    // The title match comes first, though both notes mention the words.
    assert.deepEqual(searchNotes(study.db, "sliding window").map((h) => h.id), ["cd-01", "cd-02"]);
    // Each keystroke is a search: a half-typed word finds the note.
    assert.deepEqual(searchNotes(study.db, "slid").map((h) => h.id), ["cd-01", "cd-02"]);
    assert.deepEqual(searchNotes(study.db, "load bal").map((h) => h.id), ["sd-01"]);
    assert.deepEqual(searchNotes(study.db, "cd-02").map((h) => h.id), ["cd-02"]);
    assert.deepEqual(searchNotes(study.db, "   "), []);
    assert.deepEqual(searchNotes(study.db, "zebra"), []);
    // With no note holding every word, the notes holding some of them are shown.
    assert.deepEqual(searchNotes(study.db, "servers pointers").map((h) => h.id).sort(), ["cd-02", "sd-01"]);

    // A change to a note is searchable at once, and the old words stop matching.
    await store.write({ draft: draft("sd-01", { subject: "System design", title: "Reverse proxy", terms: ["reverse proxy"], body: "Spreads requests over servers." }), by: USER_WRITER, what: "Rename", why: "better name" });
    assert.deepEqual(searchNotes(study.db, "proxy").map((h) => h.id), ["sd-01"]);
    assert.deepEqual(searchNotes(study.db, "balancer"), []);

    const hit = searchNotes(study.db, "range")[0];
    assert.equal(hit?.id, "cd-01");
    assert.equal(hit?.title, "Sliding window");
    assert.match(hit?.snippet ?? "", /\u0001range\u0002/);

    // The snippet is plain words: a link in the note's text shows only its words.
    await store.write({ draft: draft("cd-03", { title: "Linked", body: "See [two pointers](cd-02) for more." }), by: MODEL, what: "a", why: "b" });
    assert.match(searchNotes(study.db, "linked")[0]?.snippet ?? "", /See two pointers for more\./);
    // A sentence's claim anchor is no part of the words either.
    const linked = store.read("cd-03");
    assert.ok(linked !== null);
    indexNote(study.db, { ...linked, body: "See [two pointers](cd-02) for more.⟦c1⟧ It is linked." });
    assert.match(searchNotes(study.db, "linked")[0]?.snippet ?? "", /for more\. It is /);
  } finally {
    study.dispose();
  }
});

test("opening the store again rebuilds the search index from the files", async () => {
  const study = tempStudy();
  try {
    const store = await openStore(study);
    await store.write({ draft: draft("cd-01", { title: "Heap" }), by: MODEL, what: "a", why: "b" });
    assert.equal(store.read("cd-01")?.title, "Heap");
    // A restore or an edit outside the app can replace an existing note and add another.
    writeFileSync(notePath(study.dir, "cd-01"), noteText("cd-01", { title: "Queue" }));
    writeFileSync(notePath(study.dir, "cd-02"), noteText("cd-02", { title: "Trie" }));
    assert.deepEqual(searchNotes(study.db, "trie"), []);
    const reopened = await openStore(study);
    assert.equal(reopened.read("cd-01")?.title, "Queue");
    assert.deepEqual(searchNotes(study.db, "heap"), []);
    assert.deepEqual(searchNotes(study.db, "queue").map((h) => h.id), ["cd-01"]);
    assert.deepEqual(searchNotes(study.db, "trie").map((h) => h.id), ["cd-02"]);
  } finally {
    study.dispose();
  }
});

test("after a course is renamed its notes name it as it is called now, and their files stay as they were", async () => {
  const study = tempStudy();
  try {
    completeFirstRun(study.db, { background: { known: "", style: "", toward: "" }, goals: [], subjects: [{ code: "cd", name: "Coding", mode: "taught" }, { code: "sd", name: "System design", mode: "taught" }] }, () => T1);
    const store = await openStore(study);
    await store.write({ draft: draft("cd-01", { title: "Heap" }), by: MODEL, what: "a", why: "b" });
    await store.write({ draft: draft("sd-01", { subject: "System design", title: "Queue" }), by: MODEL, what: "a", why: "b" });
    const file = readFileSync(notePath(study.dir, "cd-01"), "utf8");
    const hash = noteHash(study.dir, "cd-01");

    assert.equal(store.read("cd-01")?.subject, "Coding");
    assert.deepEqual(renameSubject(study.db, "cd", "Interview coding"), { ok: true, changed: true });
    assert.equal(store.read("cd-01")?.subject, "Interview coding");
    store.reindex();
    assert.equal(store.read("cd-01")?.subject, "Interview coding");
    assert.deepEqual(store.list().map((n) => [n.id, n.subject]), [["cd-01", "Interview coding"], ["sd-01", "System design"]]);
    assert.equal(searchNotes(study.db, "heap")[0]?.subject, "Interview coding");
    // The file is not touched, so its fingerprint keeps the note's lessons and Review questions.
    assert.equal(readFileSync(notePath(study.dir, "cd-01"), "utf8"), file);
    assert.equal(noteHash(study.dir, "cd-01"), hash);

    // A note that is written again unchanged, by a draft that still carries the old name, writes nothing.
    assert.equal((await store.write({ draft: draft("cd-01", { title: "Heap" }), by: MODEL, what: "a", why: "b" })).commit, null);
    // A draft made before the rename gets the new name in its file.
    await store.write({ draft: draft("cd-02", { title: "Trie" }), by: MODEL, what: "a", why: "b" });
    assert.match(readFileSync(notePath(study.dir, "cd-02"), "utf8"), /^subject: Interview coding$/m);

    // A general note has no course's code in its id. It keeps the name in its file while a course has that name, and
    // after that takes the name of the first course that holds it.
    await store.write({ draft: draft("lib-01", { subject: "System design", title: "Hashing" }), by: MODEL, what: "a", why: "b" });
    study.db
      .prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('sd', 'hashing', 'lib-01', 1, 'Hashing', 'Apply', '', '{}', 'done', ?)")
      .run(T1.toISOString());
    assert.equal(store.read("lib-01")?.subject, "System design");
    renameSubject(study.db, "sd", "Designing systems");
    assert.equal(store.read("lib-01")?.subject, "Designing systems");
    assert.match(readFileSync(notePath(study.dir, "lib-01"), "utf8"), /^subject: System design$/m);
  } finally {
    study.dispose();
  }
});
