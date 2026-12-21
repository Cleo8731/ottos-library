// Shell notes: a concept of an approved plan whose note is not written yet shows in the Library,
// the graph and search from the plan; the Librarian writes 10 notes ahead of the user in each course.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { NOTES_AHEAD, notesNeeded, shellsQueuedNotesNeed, shellsToRelease } from "../src/core/librarian/ahead.ts";
import { isAtOnce, notesAtOnce, WRITE_CONCURRENCY } from "../src/core/librarian/at-once.ts";
import { Librarian } from "../src/core/librarian/librarian.ts";
import { mergedHits, searchShells, shellNotes, shellView } from "../src/core/librarian/shells.ts";
import { conceptRows, setConceptState, setPause } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { advancedOptions, isLessonsAhead, setAutoLadders, setClassLessonsAhead, setLessonsAhead } from "../src/core/options.ts";
import { writingMinutes, type CoursePlan, type PlanConcept } from "../src/shared/courses.ts";
import { DEFAULT_SEARCH_SHOWS, deriveGraph, filterHits, incomingLinks } from "../src/shared/notes.ts";
import { firstRun, fixture, planFor, type Fixture } from "./helpers/librarian-fixture.ts";
import { tempStudyDir } from "./helpers/temp.ts";

/** A course of `n` concepts in chains of five: each concept needs the one before it, except every fifth, which starts a new chain. */
function bigPlan(n: number, name = "Concept"): CoursePlan {
  const base = planFor();
  const template = (base.sections[0] as { concepts: PlanConcept[] }).concepts[0] as PlanConcept;
  const concepts: PlanConcept[] = Array.from({ length: n }, (_, i) => ({
    ...template,
    key: `c${i + 1}`,
    title: `${name} ${i + 1}`,
    idea: `${name} ${i + 1} is one idea about hashing and sorting.`,
    terms: [`${name.toLowerCase()} term ${i + 1}`],
    prerequisites: i % 5 === 0 ? [] : [`c${i}`],
  }));
  return { summary: "A big test course of many small concepts.", references: base.references, sections: [{ title: "Everything", concepts }], forwardLinks: [] };
}

const big = (n: number) => ({ plan: () => bigPlan(n) });
const options = { planSize: { min: 1, max: 100 } };
const subject = (f: Fixture, code: string) => coursesView(f.study.db).subjects.find((s) => s.code === code)!;
const statuses = (f: Fixture) => conceptRows(f.study.db, "cd").map((r) => r.status);
const start = (f: Fixture, noteId: string): void => void f.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, '2026-11-24T20:00:00.000Z', '2026-11-24', 'lesson')").run(noteId);

async function approved(f: Fixture): Promise<void> {
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  f.librarian.approve("cd");
  await f.librarian.idle();
}

test("the yes writes the first 10 notes; every other concept is a shell with no file, and the course says so truthfully", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    assert.equal(f.calls.filter((c) => c.startsWith("write:")).length, NOTES_AHEAD);
    assert.deepEqual(statuses(f), [...Array(10).fill("done"), ...Array(15).fill("shell")]);
    assert.equal(f.notes.list().length, 10, "no file is written for a shell");
    assert.equal(existsSync(join(f.study.dir, "notes", "cd-11.md")), false);

    const view = subject(f, "cd");
    assert.equal(view.stage, "ahead", "nothing is being written, and some notes are not written yet");
    assert.equal(view.ahead, 10);
    assert.equal(view.writtenUnstarted, 10, "the ten written notes are for concepts not started");
    assert.equal(view.keepAhead, 10);
    assert.equal(view.queue.filter((q) => q.status === "shell").length, 15);
  } finally {
    f.dispose();
  }
});

test("starting a concept in Learn brings the next shell forward; started notes are not ahead", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    f.calls.length = 0;
    start(f, "cd-01");
    f.librarian.kick();
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["write:cd-11"]);
    start(f, "cd-02");
    start(f, "cd-03");
    f.librarian.kick();
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["write:cd-11", "write:cd-12", "write:cd-13"]);
    assert.equal(statuses(f).filter((s) => s === "shell").length, 12);
    assert.equal(subject(f, "cd").ahead, 10);
  } finally {
    f.dispose();
  }
});

test("a course is done only when every concept is written", async () => {
  const f = await fixture(big(12), options);
  try {
    await approved(f);
    assert.equal(subject(f, "cd").stage, "ahead");
    start(f, "cd-01");
    start(f, "cd-02");
    f.librarian.kick();
    await f.librarian.idle();
    assert.equal(subject(f, "cd").stage, "done");
  } finally {
    f.dispose();
  }
});

test("Write now puts a shell, with the shells it builds on, at the front of the queue", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    f.calls.length = 0;
    // c23 is the third of its chain: c21 and c22 are shells it builds on.
    f.librarian.writeNow("cd", "c23");
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["write:cd-21", "write:cd-22", "write:cd-23"]);
    assert.equal(f.notes.read("cd-23")?.title, "Concept 23");
    assert.equal(statuses(f).filter((s) => s === "shell").length, 12, "the ten ahead stay, and nothing else was released");
  } finally {
    f.dispose();
  }
});

test("a concept ticked as studied before is written with the shells it builds on, so its course finishes writing", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    f.calls.length = 0;
    // c23 is the third of its chain: its note is written for the user to look over, and c21 and c22 come first.
    f.librarian.setConceptStudiedBefore("cd", "c23", true);
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["write:cd-21", "write:cd-22", "write:cd-23"]);
    assert.equal(statuses(f).filter((s) => s === "queued").length, 0, "nothing is left waiting");
    assert.equal(subject(f, "cd").stage, "ahead");
  } finally {
    f.dispose();
  }
});

test("Write more now releases the next shells in teaching order on top of the ten ahead, and the ten ahead release nothing more meanwhile", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    f.calls.length = 0;
    f.librarian.writeMore("cd", 4);
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["write:cd-11", "write:cd-12", "write:cd-13", "write:cd-14"]);
    assert.equal(statuses(f).filter((s) => s === "shell").length, 11);
    assert.equal(subject(f, "cd").ahead, 14);
    // Starting one concept leaves 13 ahead, still past ten: nothing more is released.
    start(f, "cd-1");
    f.librarian.writeMore("cd", 0);
    await f.librarian.idle();
    assert.equal(statuses(f).filter((s) => s === "shell").length, 11);
    // "All" writes every shell left, and asking for more than are left is the same.
    f.librarian.writeMore("cd", 500);
    await f.librarian.idle();
    assert.equal(statuses(f).filter((s) => s === "shell").length, 0);
    assert.equal(subject(f, "cd").stage, "done");
  } finally {
    f.dispose();
  }
});

test("each Write more now press adds the next notes to those asked for, and Put them back returns the ones not started", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    // A pause holds every note, so the asked notes stay waiting and can be seen and put back.
    setPause(f.study.db, { until: null, why: "unreachable", text: "Writing is paused." });
    f.calls.length = 0;
    f.librarian.writeMore("cd", 3);
    f.librarian.writeMore("cd", 3);
    await f.librarian.idle();
    assert.deepEqual(f.calls, [], "nothing starts during the pause");
    const asked = () => subject(f, "cd").queue.filter((q) => q.status === "queued" && q.asked).map((q) => q.noteId);
    assert.deepEqual(asked(), ["cd-11", "cd-12", "cd-13", "cd-14", "cd-15", "cd-16"], "the second press asked for the next three, not the same three");

    assert.equal(f.librarian.putBackMore("cd"), 6);
    assert.deepEqual(asked(), []);
    assert.equal(statuses(f).filter((s) => s === "shell").length, 15, "the ten ahead are written, so nothing else is released");
    assert.equal(f.librarian.putBackMore("cd"), 0);
    await f.librarian.idle();
  } finally {
    f.dispose();
  }
});

test("the number of notes at a time given with Write more now holds for its course while notes asked for are left, and no longer", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    assert.equal(WRITE_CONCURRENCY, 4);
    assert.equal(subject(f, "cd").atOnce, 4, "with no number of the user's, the app's own");
    assert.equal(subject(f, "cd").atOnceOwn, false);
    // A pause holds every note, so the asked notes stay waiting.
    setPause(f.study.db, { until: null, why: "unreachable", text: "Writing is paused." });
    f.librarian.writeMore("cd", 3, 9);
    await f.librarian.idle();
    assert.equal(subject(f, "cd").atOnce, 9);
    assert.equal(subject(f, "cd").atOnceOwn, true);
    assert.equal(notesAtOnce(f.study.db, "cd", 2), 9, "the user's number, whatever the app's own is");
    f.librarian.writeMore("cd", 3, 2);
    assert.equal(subject(f, "cd").atOnce, 2, "the latest press's number holds for the course's notes");
    assert.equal(f.librarian.putBackMore("cd"), 6);
    assert.equal(subject(f, "cd").atOnce, 4, "no note asked for is left");
    // The number is forgotten, so a note asked for in another way later does not bring it back.
    const key = conceptRows(f.study.db, "cd").find((r) => r.status === "shell")!.key;
    f.study.db.prepare("UPDATE plan_concepts SET status = 'queued', asked = 1 WHERE subject_code = 'cd' AND key = ?").run(key);
    assert.equal(subject(f, "cd").atOnce, 4);
    assert.equal(isAtOnce(0) || isAtOnce(2.5) || isAtOnce("4") || isAtOnce(undefined), false);
    assert.ok(isAtOnce(1) && isAtOnce(500), "any whole number from 1 up: the box has no upper bound");
    await f.librarian.idle();
  } finally {
    f.dispose();
  }
});

test("the writer starts as many notes at once as the user's number says, where the notes' order allows", async () => {
  // 50 concepts in chains of five. The yes writes the first two chains; of the eight left, eight notes could be written at once.
  const f = await fixture({ ...big(50), hold: true }, options);
  try {
    await approved(f);
    assert.ok(f.peak() <= 4, `by itself the app writes at most four at once: ${f.peak()}`);
    f.librarian.writeMore("cd", 500, 6);
    await f.librarian.idle();
    assert.equal(statuses(f).filter((s) => s !== "done").length, 0);
    assert.equal(f.peak(), 6, "six at once after the user asked for six, and never more");
    assert.equal(subject(f, "cd").atOnce, 4, "the app's own number again once the notes are written");
  } finally {
    f.dispose();
  }
});

test("two courses given their own numbers with Write more now write side by side, each at its own number", async () => {
  // Both courses have 50 concepts in chains of five; after the yes, eight chains are left in each, so more than six notes could start.
  // Each course's concepts have names of their own, so the second yes finds nothing alike in the Library and confirms at once.
  const f = await fixture({ plan: (code: string) => bigPlan(50, code === "cd" ? "Concept" : "Design idea"), hold: true }, options);
  try {
    firstRun(f, { cd: "taught", sd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.ok(f.peak() <= 4, `by itself the app writes at most four at once over both courses: ${f.peak()}`);
    f.calls.length = 0;
    // The second course asks for fewer at a time than the first: its notes still start beside the first course's (the user, 2026-12-20).
    f.librarian.writeMore("cd", 500, 6);
    f.librarian.writeMore("sd", 500, 2);
    assert.deepEqual([subject(f, "cd").atOnce, subject(f, "sd").atOnce], [6, 2]);
    await f.librarian.idle();
    assert.equal(conceptRows(f.study.db).filter((r) => r.status !== "done").length, 0);
    assert.equal(f.peak(), 8, "six of the first course's notes and two of the second's at once, and never more");
    const firstSd = f.calls.findIndex((c) => c.startsWith("write:sd-"));
    const lastCd = f.calls.findLastIndex((c) => c.startsWith("write:cd-"));
    assert.ok(firstSd >= 0 && firstSd < lastCd, "the second course's notes did not wait for the first course's to finish");
    assert.deepEqual([subject(f, "cd").atOnce, subject(f, "sd").atOnce, subject(f, "cd").atOnceOwn], [4, 4, false]);
  } finally {
    f.dispose();
  }
});

test("the time a batch of notes takes follows the number at a time and the notes' order", () => {
  const alone = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, after: [] as string[] }));
  assert.equal(writingMinutes(alone(10), 4), 3, "three rounds of about a minute");
  assert.equal(writingMinutes(alone(10), 10), 1);
  assert.equal(writingMinutes(alone(10), 1), 10);
  const chain = Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, after: i === 0 ? [] : [`k${i - 1}`] }));
  assert.equal(writingMinutes(chain, 10), 5, "notes that build on one another are written one after another");
  assert.equal(writingMinutes([{ key: "a", after: ["written-already"] }], 4), 1, "a note outside the batch is not waited for");
});

test("lessons written ahead starts at 2 (0 in courses learned in class) and takes any whole number from 0", async () => {
  const f = await fixture(big(12), options);
  try {
    assert.deepEqual(advancedOptions(f.study.db), { lessonsAhead: 2, classLessonsAhead: 0, showRetentionTargets: false, autoLadders: true });
    assert.equal(setLessonsAhead(f.study.db, 0).lessonsAhead, 0);
    assert.equal(setLessonsAhead(f.study.db, 7).lessonsAhead, 7);
    assert.deepEqual(setClassLessonsAhead(f.study.db, 3), { lessonsAhead: 7, classLessonsAhead: 3, showRetentionTargets: false, autoLadders: true }, "each count is kept apart");
    assert.equal(isLessonsAhead(-1) || isLessonsAhead(1.5) || isLessonsAhead("3"), false);
    // Planning Practice ladders automatically is on until the user turns it off.
    assert.equal(setAutoLadders(f.study.db, false).autoLadders, false);
    assert.equal(advancedOptions(f.study.db).autoLadders, false);
    assert.equal(setAutoLadders(f.study.db, true).autoLadders, true);
  } finally {
    f.dispose();
  }
});

test("a pause holds a note that was asked for, and the reader's view says so", async () => {
  const f = await fixture(big(25), options);
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    setPause(f.study.db, { until: null, why: "unreachable", text: "Writing is paused." });
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.deepEqual(f.calls.filter((c) => c.startsWith("write:")), [], "nothing is written while paused");
    const none = new Set<string>();
    const released = shellView(f.study.db, "cd-01", none);
    assert.equal(released?.status, "queued");
    assert.equal(released?.held, "Writing is paused.");
    const shell = shellView(f.study.db, "cd-20", none);
    assert.equal(shell?.status, "shell");
    assert.equal(shell?.held, null);
    f.librarian.writeNow("cd", "c20");
    await f.librarian.idle();
    assert.equal(shellView(f.study.db, "cd-20", none)?.status, "queued");
    assert.equal(shellView(f.study.db, "cd-20", none)?.held, "Writing is paused.");
    assert.deepEqual(shellView(f.study.db, "cd-20", none)?.waitingFor, ["Concept 19"]);
  } finally {
    f.dispose();
  }
});

test("Try all again releases every failed writer as asked and leaves unrelated shells alone", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    for (const key of ["c16", "c21"]) setConceptState(f.study.db, "cd", key, { status: "failed", problem: "Stopped", attempts: 2 }, f.now.value);
    f.librarian.retryFailedNotes("cd");
    const retried = conceptRows(f.study.db, "cd").filter((r) => r.asked);
    assert.deepEqual(retried.map((r) => [r.key, r.attempts, r.problem]), [["c16", 0, null], ["c21", 0, null]]);
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db, "cd").slice(20, 22).map((r) => r.status), ["done", "shell"]);
  } finally {
    f.dispose();
  }
});

test("a note not written yet names the note that could not be written which it waits on, however far down", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    // c21 could not be written; c22 builds on it and waits its turn; c23 builds on c22, and c24 on c23. c20 is in the chain before.
    setConceptState(f.study.db, "cd", "c21", { status: "failed", problem: "The model did not answer." }, new Date("2026-11-24T20:00:00.000Z"));
    setConceptState(f.study.db, "cd", "c22", { status: "queued" }, new Date("2026-11-24T20:00:00.000Z"));
    const none = new Set<string>();
    const failedFirst = (id: string) => shellView(f.study.db, id, none)?.failedFirst.map((n) => n.id);
    assert.deepEqual(failedFirst("cd-22"), ["cd-21"]);
    assert.deepEqual(failedFirst("cd-24"), ["cd-21"], "two notes down the chain");
    assert.deepEqual(failedFirst("cd-20"), []);
    f.librarian.retryPrerequisites("cd", "c24");
    assert.deepEqual(failedFirst("cd-24"), []);
    assert.equal(conceptRows(f.study.db, "cd").find((c) => c.key === "c21")?.asked, true);
    await f.librarian.idle();
  } finally {
    f.dispose();
  }
});

test("shells are in the graph with the plan's links, and a written note's link to a shell is drawn", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    const written = f.notes.list();
    const shells = shellNotes(f.study.db, new Set(written.map((n) => n.id)));
    assert.equal(shells.length, 15);
    const graph = deriveGraph(written, shells);
    assert.equal(graph.notes.length, 25);
    assert.deepEqual(graph.notes.filter((n) => n.shell === true).map((n) => n.id), shells.map((s) => s.id));
    // c12 (cd-12) needs c11 (cd-11): both shells. c11 (the first of its chain) needs nothing; c16 starts a chain too.
    assert.ok(graph.prerequisites.some((l) => l.from === "cd-11" && l.to === "cd-12"));
    assert.deepEqual(incomingLinks(graph, "cd-11").neededFor, ["cd-12"]);
    // A shell that needs a written note: c10 (cd-10) is written, c11 starts a chain, so link c10 into c11 by hand.
    const withLink = deriveGraph(written, [{ ...(shells[0] as (typeof shells)[number]), prerequisites: ["cd-10"] }]);
    assert.ok(withLink.prerequisites.some((l) => l.from === "cd-10" && l.to === "cd-11"));
    // A written note that lists a shell as a prerequisite is drawn too.
    const linked = deriveGraph([{ ...(written[0] as (typeof written)[number]), prerequisites: ["cd-11"] }], shells);
    assert.ok(linked.prerequisites.some((l) => l.from === "cd-11" && l.to === "cd-01"));
  } finally {
    f.dispose();
  }
});

test("search finds shells by title, idea, key term and id, marks them not written, and leaves written notes to the notes' own search", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    const written = new Set(f.notes.list().map((n) => n.id));
    const search = (q: string) => searchShells(f.study.db, q, written);
    assert.deepEqual(search("concept 15").map((h) => h.id), ["cd-15"], "the title");
    assert.equal(search("term 17")[0]?.id, "cd-17", "a key term");
    assert.equal(search("cd-18")[0]?.id, "cd-18", "the note's id");
    assert.ok(search("hash").length > 0, "a word of the idea, from its start");
    assert.ok(search("hash").every((h) => h.notWritten === true));
    assert.match(search("hash")[0]?.snippet ?? "", /\u0001hashing\u0002/);
    assert.ok(search("concept 3").every((h) => !written.has(h.id)), "a written note is never listed as a shell");
    // Every matching shell comes back, not only the first dozen: each of the 25 ideas mentions hashing.
    assert.equal(search("hashing").length, 25 - written.size);
    assert.ok(25 - written.size > 12);
    assert.deepEqual(search("zzzz"), []);
  } finally {
    f.dispose();
  }
});

test("a shell whose title holds the words is listed before written notes that only mention them", () => {
  const hit = (id: string, title: string, notWritten?: true) => ({ id, title, subject: "Coding", snippet: "", ...(notWritten === true ? { notWritten } : {}) });
  const merged = mergedHits("search", [hit("cd-01", "Sets"), hit("cd-02", "Binary search")], [hit("cd-16", "Depth-first search", true), hit("cd-17", "Graphs", true)]);
  assert.deepEqual(merged.map((h) => h.id), ["cd-02", "cd-16", "cd-01", "cd-17"]);
});

test("the search filter starts on written notes only, and says how many results of the other kind it hid", () => {
  const hit = (id: string, notWritten?: true) => ({ id, title: id, subject: "Coding", snippet: "", ...(notWritten === true ? { notWritten } : {}) });
  const hits = [hit("cd-02"), hit("cd-16", true), hit("cd-01"), hit("cd-17", true), hit("cd-18", true)];
  assert.equal(DEFAULT_SEARCH_SHOWS, "written");
  assert.deepEqual(filterHits(hits, "written"), { shown: [hits[0], hits[2]], hidden: 3 });
  assert.deepEqual(filterHits(hits, "notWritten"), { shown: [hits[1], hits[3], hits[4]], hidden: 2 });
  assert.deepEqual(filterHits(hits, "both"), { shown: hits, hidden: 0 });
});

test("the ten ahead are counted from where the user is: released shells bring the shells they need, in order", () => {
  const row = (n: number, status: string, prerequisites: string[] = []) => ({
    subject: "cd",
    key: `k${n}`,
    noteId: `cd-${String(n).padStart(2, "0")}`,
    position: n,
    title: `K${n}`,
    depth: "Understand",
    depthReason: "",
    entry: { prerequisites, kindOf: null },
    status,
    attempts: 0,
    problem: null,
    urgent: 0,
  });
  // 8 written ahead (the first started), then shells; k11 needs the later shell k14, which is released with it.
  const rows = [
    ...Array.from({ length: 9 }, (_, i) => row(i + 1, "done")),
    row(10, "shell"),
    row(11, "shell", ["k14"]),
    row(12, "shell"),
    row(13, "shell"),
    row(14, "shell"),
  ] as never;
  assert.deepEqual(shellsToRelease(rows, new Set(["cd-01"]), []), ["k10", "k14", "k11"]);
  assert.deepEqual(shellsToRelease(rows, new Set(), []), ["k10"]);
  assert.deepEqual(shellsToRelease(rows, new Set(["cd-01", "cd-02", "cd-03", "cd-04"]), []), ["k10", "k14", "k11", "k12", "k13"]);
});

test("a queued note never waits on a shell: the shells it builds on are released, in its course and in a course whose note it reuses", () => {
  const row = (subject: string, n: number, status: string, prerequisites: string[] = [], noteId = `${subject}-${String(n).padStart(2, "0")}`) => ({
    subject,
    key: `${subject}${n}`,
    noteId,
    position: n,
    title: `${subject.toUpperCase()}${n}`,
    depth: "Understand",
    depthReason: "",
    entry: { prerequisites, kindOf: null },
    status,
    attempts: 0,
    problem: null,
    urgent: 0,
  });
  // cd3 was queued by itself (ticked studied before); it builds on the shell cd2, which builds on the shell cd1. cd5 is queued and
  // builds on cd3, which is queued already. cd4 reuses sd's note sd-02, a shell in sd that builds on the shell sd1.
  const cd = [row("cd", 1, "shell"), row("cd", 2, "shell", ["cd1"]), row("cd", 3, "queued", ["cd2"]), row("cd", 4, "existing", [], "sd-02"), row("cd", 5, "queued", ["cd3", "cd4"]), row("cd", 6, "shell")] as never;
  const sd = [row("sd", 1, "shell"), row("sd", 2, "shell", ["sd1"]), row("sd", 3, "shell")] as never;
  const both = [
    { subject: "cd", rows: cd, forward: [] },
    { subject: "sd", rows: sd, forward: [] },
  ];
  const names = (refs: { subject: string; key: string }[]): string[] => refs.map((r) => `${r.subject}/${r.key}`).sort();
  assert.deepEqual(names(shellsQueuedNotesNeed(both)), ["cd/cd1", "cd/cd2", "sd/sd1", "sd/sd2"]);
  assert.deepEqual(shellsQueuedNotesNeed([{ subject: "sd", rows: sd, forward: [] }]), [], "with nothing queued, nothing is released");
  // Ticking cd4, whose note sd writes, asks for sd's note and what it builds on; Write now on cd5 takes every note it waits for.
  assert.deepEqual(names(notesNeeded(both, [{ subject: "cd", key: "cd4" }], ["shell"])), ["sd/sd1", "sd/sd2"]);
  assert.deepEqual(names(notesNeeded(both, [{ subject: "cd", key: "cd5" }], ["shell", "queued"])), ["cd/cd1", "cd/cd2", "cd/cd3", "cd/cd5", "sd/sd1", "sd/sd2"]);
});

test("the shells a queued note needs are followed from course to course until nothing new turns up", () => {
  const row = (subject: string, key: string, status: string, prerequisites: string[] = [], noteId = `${subject}-${key}`) => ({
    subject,
    key,
    noteId,
    position: 1,
    title: key,
    depth: "Understand",
    depthReason: "",
    entry: { prerequisites, kindOf: null },
    status,
    attempts: 0,
    problem: null,
    urgent: 0,
  });
  // Trie (queued) needs Trees, a shell, which needs Array: cd reuses it, and sd writes it, from a shell that needs Memory.
  const cd = [row("cd", "trie", "queued", ["trees"]), row("cd", "trees", "shell", ["array"]), row("cd", "array", "existing", [], "sd-array")] as never;
  const sd = [row("sd", "memory", "shell"), row("sd", "array", "shell", ["memory"]), row("sd", "cache", "shell")] as never;
  const released = shellsQueuedNotesNeed([
    { subject: "cd", rows: cd, forward: [] },
    { subject: "sd", rows: sd, forward: [] },
  ]);
  assert.deepEqual(released.map((r) => `${r.subject}/${r.key}`).sort(), ["cd/trees", "sd/array", "sd/memory"]);
});

test("migration 12 turns queued concepts into shells and keeps every other row as it was", () => {
  const { dir, remove } = tempStudyDir();
  const file = join(dir, "study.db");
  const old = openDbFile(file, MIGRATIONS.filter((m) => m.version <= 11));
  try {
    old.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Coding', 'taught', 0, 'now')").run();
    const insert = old.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('cd', ?, ?, ?, 'T', 'Apply', 'r', '{}', ?, 'now')");
    insert.run("a", "cd-01", 0, "done");
    insert.run("b", "cd-02", 1, "queued");
    insert.run("c", "cd-03", 2, "failed");
    insert.run("d", "cd-04", 3, "queued");
  } finally {
    old.close();
  }
  const db = openDbFile(file, MIGRATIONS);
  try {
    const rows = db.prepare("SELECT key, status, urgent FROM plan_concepts ORDER BY position").all() as { key: string; status: string; urgent: number }[];
    assert.deepEqual(rows.map((r) => [r.key, r.status, r.urgent]), [["a", "done", 0], ["b", "shell", 0], ["c", "failed", 0], ["d", "shell", 0]]);
  } finally {
    db.close();
    remove();
  }
});

test("a reopened app keeps its shells as shells when ten are already written ahead", async () => {
  const f = await fixture(big(25), options);
  try {
    await approved(f);
    f.calls.length = 0;
    const reopened = new Librarian({ db: f.study.db, notes: f.notes, sources: f.sources, call: { query: f.model, tempRoot: f.study.dir }, clock: () => f.now.value, schedule: () => ({ cancel: () => undefined }), ...options });
    reopened.start();
    await reopened.idle();
    assert.deepEqual(f.calls, []);
    assert.equal(statuses(f).filter((s) => s === "shell").length, 15);
    reopened.stop();
  } finally {
    f.dispose();
  }
});
