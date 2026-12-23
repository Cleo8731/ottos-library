// What extra reading adds to written notes: the planner of later files names it, the note writer adds it with no yes, the note's own
// text stays as it was, and the user can take any of it out again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { additionProblems, improvedNote, nextClaim, withPieces, withoutPieces, type AdditionToNote } from "../src/core/librarian/improve-note.ts";
import { additionRows } from "../src/core/librarian/note-additions.ts";
import { conceptRows, markGapFiles, openMore, moreRows } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import type { WriterCheckContext } from "../src/core/librarian/writer.ts";
import { materialsView } from "../src/core/materials/view.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { fixture, firstRun, notesFrom, type Behaviour, type Fixture } from "./helpers/librarian-fixture.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const course = (f: Fixture, code: string) => coursesView(f.study.db, f.sources, f.notes).subjects.find((s) => s.code === code)!;

const PROOFS = [
  "# Proofs about search",
  "The loop of binary search always ends, because each step leaves a strictly shorter range and a range cannot have fewer than zero items.",
  "Adding the two ends before halving can overflow, so write lo plus half of the difference.",
].join("\n\n");
const ENDS = { source: "yours-01", startsWith: "The loop of binary search always ends", about: "why the loop ends" };
const OVERFLOW = { source: "yours-01", startsWith: "Adding the two ends before halving", about: "the overflow slip" };

/** What the note writer adds: one paragraph after the definition, and one more trap. */
const ADDED: AdditionToNote = {
  pieces: [
    { after: "Definition. Look at the middle item", text: "**Why it ends.** Each step leaves a strictly shorter range, so the loop cannot go on for ever.⟦c5⟧" },
    { after: "Searching an unsorted list. Correction", text: "- Adding both ends before halving, which can overflow.⟦c6⟧ Correction: add half of the difference to the lower end." },
  ],
  claims: [
    { id: "c5", basis: { kind: "quote", source: "yours-01", quote: "each step leaves a strictly shorter range" } },
    { id: "c6", basis: { kind: "quote", source: "yours-01", quote: "Adding the two ends before halving can overflow" } },
  ],
  said: "It now shows why the loop always ends, and warns about an overflow.",
};
const improves = (concept: string, passages = [ENDS, OVERFLOW]) => ({ concept, passages, adds: "It proves why the loop always ends, which your note only states." });
const nothingNew = (list: unknown[]) => ({ summary: "The file brings no new concept, and adds to a note.", sections: [], improves: list });

/** A course of three written notes, then a file of extra reading given to it on its Refine area. */
async function written(behaviour: Behaviour): Promise<Fixture> {
  const f = await fixture({ note: notesFrom, ...behaviour });
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  f.librarian.approve("cd");
  await f.librarian.idle();
  return f;
}

async function giveReading(f: Fixture): Promise<string> {
  const { record } = await takeFile(f.sources, "cd", "proofs.md", enc(PROOFS));
  markGapFiles(f.study.db, "cd", [record.id]);
  f.librarian.pickForRefine("cd", [record.id]);
  assert.deepEqual(f.librarian.refine("cd", "course", ""), { ok: true });
  await f.librarian.idle();
  return record.id;
}

const list = (f: Fixture) =>
  materialsView({ db: f.study.db, sources: f.sources, notes: f.notes, taking: () => [], sorting: () => false, sortProblem: () => null, partOf: () => null }, "cd")!.additions;

// ---- Where a piece goes ---------------------------------------------------------------------

const BODY = [
  "A first statement that holds always.⟦c1⟧",
  "",
  "**Example.** Take $x = 2$.",
  "$$",
  "x^2 = 4",
  "",
  "x^3 = 8",
  "$$",
  "",
  "```python",
  "def f(x):",
  "",
  "    return x",
  "```",
  "",
  "**Traps.**",
  "- One slip.",
  "  It goes on here.",
  "- Another slip.",
].join("\n");

test("a piece goes after the paragraph, formula, code or list item it names, and comes out again exactly", () => {
  const pieces = [
    { after: "A first statement that", text: "Its reason, in one line." },
    { after: "Example. Take $x = 2$", text: "Another example." },
    { after: "def f(x):", text: "What the code shows." },
    { after: "One slip", text: "- A slip in between." },
    { after: "Traps.", text: "Words after the whole list." },
  ];
  const { body, placed, problems } = withPieces(BODY, pieces);
  assert.deepEqual(problems, []);
  assert.match(body, /holds always\.⟦c1⟧\n\nIts reason, in one line\.\n\n\*\*Example/);
  assert.match(body, /x\^3 = 8\n\$\$\n\nAnother example\.\n\n```python/, "a formula with a blank line in it is one block");
  assert.match(body, /return x\n```\n\nWhat the code shows\.\n\n\*\*Traps/, "so is code");
  assert.match(body, /It goes on here\.\n- A slip in between\.\n- Another slip\.\n\nWords after the whole list\.$/);
  assert.equal(withoutPieces(body, placed), BODY);
  assert.equal(withoutPieces(body.replace("Its reason, in one line", "Its reason, in my words"), placed), null, "a piece the user changed is not taken out");
});

test("a place that is not in the note, or is in it twice, is said to the writer", () => {
  assert.match(withPieces(BODY, [{ after: "Nothing starts so", text: "More words here." }]).problems[0] ?? "", /No paragraph, list item or block/);
  assert.match(withPieces("The same start here.\n\nThe same start there.", [{ after: "The same start", text: "More words here." }]).problems[0] ?? "", /More than one part/);
});

// ---- The checks -----------------------------------------------------------------------------

test("an addition must quote the extra reading, number its claims after the note's own, and break nothing the note did not break already", async () => {
  const f = await written({});
  try {
    const { record } = await takeFile(f.sources, "cd", "proofs.md", enc(PROOFS));
    const note = f.notes.read("cd-02")!;
    const claims = f.notes.claimsOf("cd-02");
    assert.equal(nextClaim(claims, note.body), 5);
    assert.equal(nextClaim(null, note.body), 5, "an anchor in the text counts, although no claim is listed for it");
    const input = { note, claims, figures: null, passages: [{ source: record.id, short: "Proofs", about: "why it ends", text: PROOFS }] };
    const ctx: WriterCheckContext = {
      noteId: note.id, notes: f.notes, sources: f.sources, mayCite: () => true, plannedPrerequisites: note.prerequisites,
      subjectCodes: new Set(["cd"]), subjectName: note.subject, title: note.title, subjectCode: "cd",
    };
    assert.deepEqual(additionProblems(ADDED, input, ctx), []);
    assert.deepEqual(additionProblems({ pieces: [], claims: [], said: "Your note proves it already." }, input, ctx), []);
    const problems = (over: Partial<AdditionToNote>): string => additionProblems({ ...ADDED, ...over }, input, ctx).join("\n");
    assert.match(problems({ claims: [{ id: "c4", basis: ADDED.claims[0]!.basis }, ADDED.claims[1]!] }), /c4 has a number the note uses/);
    assert.match(problems({ claims: ADDED.claims.map((c) => ({ ...c, basis: { kind: "reasoned" as const, from: ["c1"] } })) }), /No new claim quotes the extra reading/);
    assert.match(problems({ claims: [ADDED.claims[0]!] }), /c6/, "an anchor with no claim is caught by the note writer's own checks");
    // The note itself is made to break a check: that is not the addition's fault.
    const broken = { ...note, body: `${note.body}\n- A stray anchor.⟦c9⟧` };
    assert.deepEqual(additionProblems(ADDED, { ...input, note: broken, claims: { claims: [...claims!.claims, { id: "c4", status: "cited", basis: { kind: "computed", detail: "1 + 1 = 2" } }] } }, ctx).filter((p) => /c9/.test(p)), []);
    const made = improvedNote(ADDED, note, claims, f.sources);
    assert.deepEqual(made.change.sources, [{ id: record.id, kind: "yours" }]);
    assert.deepEqual(made.claims.claims.map((c) => c.id), ["c1", "c2", "c3", "c4", "c5", "c6"]);
  } finally {
    f.dispose();
  }
});

// ---- Through the Librarian --------------------------------------------------------------------

test("extra reading is added to a written note with no yes: the note's own text stays, and the course says so", async () => {
  const f = await written({ more: () => nothingNew([improves("binary-search")]), improve: () => ADDED });
  try {
    const before = f.notes.read("cd-02")!;
    const claims = f.notes.claimsOf("cd-02")!;
    await giveReading(f);
    assert.deepEqual(f.calls.slice(-2), ["more:cd", "improve:cd-02"]);
    const after = f.notes.read("cd-02")!;
    assert.match(after.body, /three halvings leave one item\.⟦c4⟧\n\n\*\*Why it ends\.\*\* [^\n]*⟦c5⟧\n\n\*\*Traps/);
    assert.match(after.body, /use another method\.\n- Adding both ends before halving, which can overflow\.⟦c6⟧/);
    for (const line of before.body.split("\n")) assert.ok(after.body.includes(line), line);
    assert.deepEqual(f.notes.claimsOf("cd-02")!.claims.slice(0, 4), claims.claims);
    assert.deepEqual(after.sources.map((s) => s.id), ["web-01", "yours-01"]);
    assert.equal(after.revised.at(-1)?.meaningChanged, false, "lessons and questions made from the note stay as they are");
    assert.ok(f.changes.committed.includes("cd-02"));

    // Nothing waits for the user: there is no plan to confirm and nothing to say yes to, only a list to look over.
    assert.equal(openMore(f.study.db, "cd"), null);
    assert.equal(moreRows(f.study.db, "cd").at(-1)?.status, "dismissed");
    assert.equal(course(f, "cd").materials.additions, 1);
    assert.deepEqual(list(f).map((a) => [a.noteTitle, a.state, a.words, a.files, a.claim, a.fresh]), [["Binary search", "added", ADDED.said, ["proofs.md"], "c5", true]]);
    f.librarian.additionsSeen("cd");
    assert.equal(course(f, "cd").materials.additions, 0);

    // The request holds the note, the passage with what stands around it, and what the course needs from the note.
    const prompt = f.model.seen.map((s) => s.prompt).find((p) => p.startsWith("Add to the note cd-02"))!;
    assert.match(prompt, /What the passages add, as it was found: It proves why/);
    assert.match(prompt, /--- yours-01 "[^"]*", for: why the loop ends\nThe loop of binary search always ends, because/);
    assert.match(prompt, /Concepts that build on this note[^\n]*\n- Two pointers \(Coding\)/);
    assert.match(prompt, /Number the new anchors from c5 on\./);
  } finally {
    f.dispose();
  }
});

test("one taken out leaves the note as it was, and is put back without a call", async () => {
  const f = await written({ more: () => nothingNew([improves("binary-search")]), improve: () => ADDED });
  try {
    const before = f.notes.read("cd-02")!;
    const claims = f.notes.claimsOf("cd-02")!;
    await giveReading(f);
    const grown = f.notes.read("cd-02")!;
    const [row] = list(f);
    assert.deepEqual(await f.librarian.strikeAddition("cd", row!.id), { ok: true });
    const out = f.notes.read("cd-02")!;
    assert.equal(out.body, before.body);
    assert.deepEqual(out.sources, before.sources);
    assert.deepEqual(f.notes.claimsOf("cd-02"), claims);
    assert.deepEqual(list(f).map((a) => [a.state, a.claim]), [["struck", null]]);

    const calls = f.calls.length;
    assert.deepEqual(await f.librarian.addAgain("cd", row!.id), { ok: true });
    await f.librarian.idle();
    assert.equal(f.calls.length, calls);
    assert.equal(f.notes.read("cd-02")!.body, grown.body);
    assert.equal(list(f)[0]!.state, "added");
  } finally {
    f.dispose();
  }
});

test("one is not taken out when the note's text changed there since, or when another part builds on it, and the reason is said", async () => {
  const later: AdditionToNote = {
    pieces: [{ after: "Why it ends.", text: "So it needs at most as many steps as the range has items.⟦c7⟧ The book says so too.⟦c8⟧" }],
    claims: [{ id: "c7", basis: { kind: "reasoned", from: ["c5"] } }, { id: "c8", basis: { kind: "quote", source: "yours-01", quote: "a range cannot have fewer than zero items" } }],
    said: "It now says how many steps that makes.",
  };
  const f = await written({ more: () => nothingNew([improves("binary-search")]), improve: (_id, n) => (n === 1 ? ADDED : later) });
  try {
    await giveReading(f);
    const first = list(f)[0]!;
    // A second addition to the same note reasons from the first one's claim.
    const { insertAddition } = await import("../src/core/librarian/note-additions.ts");
    insertAddition(f.study.db, "cd", "cd-02", { adds: "It counts the steps.", passages: [ENDS] }, f.now.value);
    f.librarian.kick();
    await f.librarian.idle();
    assert.equal(list(f).length, 2);
    assert.match(((await f.librarian.strikeAddition("cd", first.id)) as { reason: string }).reason, /builds on this/);
    assert.equal(list(f)[0]!.state, "added");
    assert.deepEqual(await f.librarian.strikeAddition("cd", list(f)[1]!.id), { ok: true });
    assert.deepEqual(await f.librarian.strikeAddition("cd", first.id), { ok: true });
    await f.librarian.addAgain("cd", first.id);

    const note = f.notes.read("cd-02")!;
    const { author: _a, revised: _r, ...fields } = note;
    await f.notes.write({ draft: { ...fields, body: note.body.replace("cannot go on for ever", "has to stop") }, by: { by: "user" }, what: "Reword", why: "My words" });
    assert.match(((await f.librarian.strikeAddition("cd", first.id)) as { reason: string }).reason, /text has changed there since/);
    assert.equal(list(f)[0]!.state, "added");
  } finally {
    f.dispose();
  }
});

test("one struck before or while it is written never reaches its note, and the note that needs nothing is not on the list", async () => {
  let strike: () => Promise<unknown> = async () => undefined;
  const f = await written({
    more: () => nothingNew([improves("binary-search"), improves("hash-map", [ENDS])]),
    improve: async (id) => {
      if (id === "cd-01") return { pieces: [], claims: [], said: "Your note says all of it already." };
      await strike();
      return ADDED;
    },
  });
  try {
    const before = f.notes.read("cd-02")!.body;
    strike = () => f.librarian.strikeAddition("cd", list(f).find((a) => a.noteId === "cd-02")!.id);
    await giveReading(f);
    assert.equal(f.notes.read("cd-02")!.body, before);
    assert.deepEqual(list(f).map((a) => [a.noteId, a.state]), [["cd-02", "struck"]]);
    assert.deepEqual(additionRows(f.study.db, "cd").map((a) => a.status), ["struck", "nothing"]);
    // Put back, it has nothing to put back yet, so it is written now.
    strike = async () => undefined;
    await f.librarian.addAgain("cd", list(f)[0]!.id);
    await f.librarian.idle();
    assert.equal(list(f)[0]!.state, "added");
    assert.match(f.notes.read("cd-02")!.body, /Why it ends/);
  } finally {
    f.dispose();
  }
});

test("a refused addition is shown as failed and can be tried again; the note is untouched meanwhile", async () => {
  const bad = { ...ADDED, claims: [] };
  const f = await written({ more: () => nothingNew([improves("binary-search")]), improve: (_id, n) => (n <= 2 ? bad : ADDED) });
  try {
    const before = f.notes.read("cd-02")!.body;
    await giveReading(f);
    assert.equal(f.notes.read("cd-02")!.body, before);
    const [row] = list(f);
    assert.equal(row!.state, "failed");
    assert.match(row!.problem ?? "", /did not pass the app's checks/);
    assert.equal(course(f, "cd").materials.failedAdditions, 1);
    await f.librarian.addAgain("cd", row!.id);
    await f.librarian.idle();
    assert.equal(list(f)[0]!.state, "added");
    assert.equal(course(f, "cd").materials.failedAdditions, 0);
  } finally {
    f.dispose();
  }
});

test("an idea whose note is not written yet gets the passages in its plan, with no call of its own", async () => {
  const f = await fixture({ note: notesFrom, more: () => nothingNew([improves("two-pointers", [ENDS])]) });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    // The note is taken back to "not released yet", as the later ideas of a long course are.
    const row = conceptRows(f.study.db, "cd").find((r) => r.key === "two-pointers")!;
    const { unlinkSync } = await import("node:fs");
    const { notePath } = await import("../src/core/notes/paths.ts");
    unlinkSync(notePath(f.study.dir, row.noteId));
    f.study.db.prepare("UPDATE plan_concepts SET status = 'failed' WHERE key = 'two-pointers'").run();
    await giveReading(f);
    assert.deepEqual(additionRows(f.study.db, "cd"), []);
    const entry = conceptRows(f.study.db, "cd").find((r) => r.key === "two-pointers")!.entry;
    assert.deepEqual(entry.passages.at(-1), ENDS);
    assert.equal(entry.passages.length, row.entry.passages.length + 1);
  } finally {
    f.dispose();
  }
});

test("extra reading given in a refine of new concepts that wait for their yes is added to the written note at once; the concepts still wait", async () => {
  const heaps = {
    key: "heaps", title: "Heaps", idea: "A heap keeps its smallest item on top.", terms: ["heap"], kind: "idea", depth: "Understand", depthReason: "Priority queues rest on it.",
    whyHere: "You need it for this course.", prerequisites: [], kindOf: null, existingNote: null,
    passages: [{ source: "web-01", startsWith: "A heap keeps its smallest item on top", about: "the heap rule" }],
  };
  const more = { summary: "The file brings one new concept.", sections: [{ title: "More", concepts: [heaps] }] };
  const f = await written({
    more: () => more,
    refine: () => ({ ...more, whatChanged: "The file adds to a note you have.", forwardLinks: [], putBack: [], newReferences: [], improves: [improves("binary-search")] }),
    improve: () => ADDED,
  });
  try {
    assert.deepEqual(f.librarian.refine("cd", "course", "Heaps too."), { ok: true });
    await f.librarian.idle();
    assert.equal(course(f, "cd").more?.stage, "ready");
    const { record } = await takeFile(f.sources, "cd", "proofs.md", enc(PROOFS));
    markGapFiles(f.study.db, "cd", [record.id]);
    f.librarian.pickForRefine("cd", [record.id]);
    f.calls.length = 0;
    assert.deepEqual(f.librarian.refine("cd", "more", ""), { ok: true });
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["refine:cd", "improve:cd-02"]);
    assert.match(f.notes.read("cd-02")!.body, /Why it ends/);
    assert.equal(course(f, "cd").more?.stage, "ready", "the new concept still waits for its yes");
  } finally {
    f.dispose();
  }
});

test("a planner that names an idea the course does not have, or a file that is no extra reading, is told so and answers again", async () => {
  let answers = 0;
  const f = await written({
    more: (_s, n) => nothingNew([(answers = n) === 1 ? { ...improves("heaps"), passages: [{ ...ENDS, source: "web-01" }] } : improves("binary-search")]),
    improve: () => ADDED,
  });
  try {
    await giveReading(f);
    assert.equal(answers, 2);
    assert.equal(list(f).length, 1);
    assert.equal(f.calls.filter((c) => c === "more:cd").length, 1);
  } finally {
    f.dispose();
  }
});

test("extra reading given to a course made from files is read after the look at the files, although it teaches nothing", async () => {
  const f = await fixture({
    note: notesFrom,
    imported: () => ({ summary: "Your page teaches one idea, search.", sections: [{ title: "Search", concepts: [{ key: "search", title: "Binary search", idea: "Binary search halves a sorted range at each step.", terms: ["binary search"], kind: "idea", depth: "Understand", depthReason: "It is the base.", whyHere: "You need it here.", prerequisites: [], kindOf: null, existingNote: null, needs: null, splitFrom: null, passages: [{ source: "yours-01", startsWith: "Binary search finds an item", about: "the idea" }] }] }], additions: [], forwardLinks: [] }),
    more: () => ({ ...nothingNew([{ ...improves("search"), passages: [{ ...ENDS, source: "yours-02" }] }]), additions: [] }),
    savesPage: true,
    improve: () => ({ pieces: [ADDED.pieces[0]!], claims: [{ id: "c5", basis: { kind: "quote", source: "yours-02", quote: "each step leaves a strictly shorter range" } }], said: ADDED.said }),
  });
  try {
    await takeFile(f.sources, "sd", "search.md", enc("# Search\n\nBinary search finds an item in a sorted list by halving the range at each step."));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("sd");
    await f.librarian.idle();
    const { record } = await takeFile(f.sources, "sd", "proofs.md", enc(PROOFS));
    markGapFiles(f.study.db, "sd", [record.id]);
    f.study.db.prepare("INSERT INTO course_more (subject_code, status, pages, text) VALUES ('sd', 'files', ?, '')").run(JSON.stringify([record.id]));
    f.librarian.planFiles("sd", "more");
    await f.librarian.idle();
    assert.deepEqual(f.calls.slice(-2), ["more:sd", "improve:sd-01"]);
    assert.deepEqual(additionRows(f.study.db, "sd").map((a) => [a.status, a.problem]), [["done", null]]);
    assert.match(f.notes.read("sd-01")!.body, /Why it ends/);
  } finally {
    f.dispose();
  }
});
