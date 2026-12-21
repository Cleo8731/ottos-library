// Refining a plan (M28.1, M27): the user gives input after the plan is made (words, files, or
// both). Before the yes the planner may change anything and the page marks what changed, keeping
// the user's edits; after the yes it only adds new concepts, which go through the "more" yes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { takeFile } from "../src/core/sources/files.ts";
import { removalProblem, removeOwnSource } from "../src/core/sources/remove.ts";
import { MOVES_RULES } from "../src/core/librarian/library-index.ts";
import { carriedEdits, currentPlanJson, mergedPlan, refineMarks } from "../src/core/librarian/refine.ts";
import { clearRefineFiles, conceptRows, markGapFiles, moreRows, noEdits, planRow, refineFiles, refineRows } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import type { CoursePlan, PlanEdits } from "../src/shared/courses.ts";
import { fixture, firstRun, goodNote, planFor, type Fixture } from "./helpers/librarian-fixture.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const course = (f: Fixture, code: string) => coursesView(f.study.db, f.sources).subjects.find((s) => s.code === code)!;
const writes = (f: Fixture): string[] => f.calls.filter((c) => c.startsWith("write:"));
const notesFrom = (id: string, _n: number, prompt: string) => {
  const section = /Prerequisites \(give[^\n]*\n((?:- [^\n]*\n?)+)/.exec(prompt)?.[1] ?? "";
  return goodNote({ prerequisites: [...section.matchAll(/^- (\w+-\d+) /gm)].map((m) => m[1] as string), title: id });
};

const HEAPS = "# Heaps\n\nA heap keeps its smallest item on top, so reading the minimum takes one step.\n\nWelcome to my course: join thousands of happy students today.";
const TRIES = "# Tries\n\nA trie stores words letter by letter so that words with the same start share their path.";

/** A file given to the course as gap material and picked for the next refine: it waits for the refine. */
async function dropOnRefine(f: Fixture, subject: string, name: string, text: string): Promise<string> {
  const { record, had } = await takeFile(f.sources, subject, name, enc(text));
  // A file the course already has is not new: giving it again changes nothing.
  if (had) return record.id;
  markGapFiles(f.study.db, subject, [record.id]);
  f.librarian.pickForRefine(subject, [record.id]);
  return record.id;
}

type Json = Record<string, unknown>;

/** The Taught plan of the fixture, as a refine answer: the planner's own fields, copied, then changed by the test. */
function refinedPlan(change: (plan: { sections: { title: string; concepts: Json[] }[] } & Json) => void = () => undefined): Json {
  const plan = structuredClone(planFor()) as unknown as { sections: { title: string; concepts: Json[] }[] } & Json;
  const answer = { ...plan, whatChanged: "You asked for heaps, so a new concept was added; the rest stays.", putBack: [], newReferences: [] } as { sections: { title: string; concepts: Json[] }[] } & Json;
  delete answer["references"];
  change(answer);
  return answer;
}

const heaps = (extra: Json = {}): Json => ({
  key: "heaps",
  title: "Heaps",
  idea: "A heap keeps its smallest item on top, so reading the minimum takes one step.",
  terms: ["heap"],
  kind: "idea",
  depth: "Understand",
  depthReason: "Priority queues rest on it.",
  whyHere: "You need it for this course.",
  prerequisites: [],
  kindOf: null,
  existingNote: null,
  passages: [{ source: "web-01", startsWith: "A heap keeps its smallest item on top", about: "the heap rule" }],
  ...extra,
});

/** Plans the Taught subject "cd" and waits at its yes. */
async function readyTaught(behaviour: Parameters<typeof fixture>[0]): Promise<Fixture> {
  const f = await fixture({ note: notesFrom, ...behaviour });
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  assert.equal(course(f, "cd").stage, "ready");
  return f;
}

const keysOf = (f: Fixture, code = "cd"): string[] => course(f, code).sections.flatMap((s) => s.concepts.map((c) => c.key));

test("a refine before the yes keeps the user's edits, marks what is new and changed, and builds on the plan the last refine left", async () => {
  const f = await readyTaught({
    refine: (_s, n) =>
      n === 1
        ? refinedPlan((a) => {
            // binary-search gets a new idea sentence; heaps is new; the rest is copied.
            a.sections[0]!.concepts[1]!["idea"] = "Binary search halves a sorted range at each step, and also finds the first item that fits.";
            a.sections[0]!.concepts.push(heaps());
          })
        : refinedPlan((a) => {
            // The second refine starts from the first: it has heaps, and now removes hash-map and puts two-pointers back.
            a.sections[0]!.concepts = [a.sections[0]!.concepts[1]!, heaps()];
            a.sections[0]!.concepts[0]!["idea"] = "Binary search halves a sorted range at each step, and also finds the first item that fits.";
            a.sections[1]!.concepts[0]!["depth"] = "Understand";
            (a as Json)["putBack"] = ["two-pointers"];
          }),
  });
  try {
    // The user's edits on the yes page: a depth, and a drop.
    f.librarian.setDepth("cd", "hash-map", "Recognize");
    f.librarian.setDropped("cd", "two-pointers", true);
    const extra = await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    assert.deepEqual(refineFiles(f.study.db, "cd"), [extra]);
    assert.deepEqual(course(f, "cd").refine.files.map((p) => p.id), [extra], "the file waits on the Refine area");
    const before = keysOf(f);

    const started = f.librarian.refine("cd", "course", "Add heaps, and say more about how binary search finds a position.");
    assert.deepEqual(started, { ok: true });
    // While it runs the old plan stays on the page, the page says it is refining, and a second refine, the yes and Plan again wait.
    assert.equal(course(f, "cd").stage, "ready");
    assert.deepEqual(keysOf(f), before);
    assert.equal(course(f, "cd").refine.stage, "refining");
    assert.match(course(f, "cd").refine.blocked ?? "", /already refining/);
    assert.equal(f.librarian.refine("cd", "course", "again").ok, false);
    assert.throws(() => f.librarian.approve("cd"), /being refined/);
    f.librarian.planAgain("cd");
    await f.librarian.idle();
    assert.equal(planRow(f.study.db, "cd")?.status, "ready", "Plan again did nothing while refining");

    const first = course(f, "cd");
    assert.equal(first.refine.stage, "idle");
    assert.deepEqual(keysOf(f), ["hash-map", "binary-search", "heaps", "two-pointers"], "heaps went in after binary-search, where the planner put it");
    const mark = (key: string) => first.sections.flatMap((s) => s.concepts).find((c) => c.key === key)?.mark;
    assert.deepEqual(["hash-map", "binary-search", "heaps", "two-pointers"].map(mark), [null, "changed", "new", null]);
    assert.deepEqual(first.refined, { summary: "You asked for heaps, so a new concept was added; the rest stays.", dropped: [] });
    // The edits stay: the depth the user chose, and the concept they dropped.
    const concepts = first.sections.flatMap((s) => s.concepts);
    assert.equal(concepts.find((c) => c.key === "hash-map")?.depth, "Recognize");
    assert.equal(concepts.find((c) => c.key === "two-pointers")?.dropped, true);
    // The planner was told the plan with the user's edits, their words, the new file, and which concept was dropped.
    const prompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Refine the Coding course plan")) ?? "";
    assert.ok(String(f.model.seen.find((s) => s.prompt === prompt)?.options.systemPrompt).includes(MOVES_RULES));
    assert.match(prompt, /Add heaps, and say more about how binary search finds a position\./);
    assert.match(prompt, /yours-01 "Heaps"/);
    assert.match(prompt, /"key": "two-pointers"[\s\S]*?"droppedByLearner": true/);
    assert.match(prompt, /"key": "hash-map"[\s\S]*?"depth": "Recognize"/);
    // The file was read by the refine: it is in the plan's files and no longer waits.
    assert.deepEqual(refineFiles(f.study.db, "cd"), []);
    assert.ok(planRow(f.study.db, "cd")?.pages.includes(extra));
    // The study record keeps the input.
    const rows = refineRows(f.study.db, "cd");
    assert.deepEqual(rows.map((r) => [r.target, r.text, r.sources, r.status, r.summary]), [["plan", "Add heaps, and say more about how binary search finds a position.", [extra], "done", "You asked for heaps, so a new concept was added; the rest stays."]]);

    // A second refine builds on the first, and its marks replace the first's.
    assert.deepEqual(f.librarian.refine("cd", "course", "Drop hash maps, I know them. Bring two pointers back."), { ok: true });
    await f.librarian.idle();
    const second = course(f, "cd");
    assert.match(f.model.seen.map((s) => s.prompt).filter((p) => p.includes("Refine the Coding course plan")).at(-1) ?? "", /"key": "heaps"/, "the second refine starts from the plan the first left");
    assert.deepEqual(second.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.mark, c.dropped])), [["binary-search", null, false], ["heaps", null, false], ["two-pointers", "changed", false]]);
    assert.deepEqual(second.refined?.dropped, ["Hash map"], "the concept the refine dropped is named");
    assert.equal(refineRows(f.study.db, "cd").length, 2);

    // The yes writes what the page shows: the dropped concept is back, the refine's concepts are in.
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db, "cd").map((r) => r.key), ["binary-search", "heaps", "two-pointers"]);
  } finally {
    f.dispose();
  }
});

test("a concept the user dropped stays dropped through a refine, and a depth they chose stays, unless the words ask for it back", async () => {
  const f = await readyTaught({ refine: (_s, n) => refinedPlan((a) => void ((a as Json)["putBack"] = n === 2 ? ["two-pointers"] : [])) });
  try {
    f.librarian.setDropped("cd", "two-pointers", true);
    f.librarian.setDepth("cd", "binary-search", "Recognize");
    f.librarian.refine("cd", "course", "Nothing special.");
    await f.librarian.idle();
    let concepts = course(f, "cd").sections.flatMap((s) => s.concepts);
    assert.equal(concepts.find((c) => c.key === "two-pointers")?.dropped, true);
    assert.equal(concepts.find((c) => c.key === "binary-search")?.depth, "Recognize");
    assert.deepEqual(concepts.map((c) => c.mark), [null, null, null], "an answer that copies the plan marks nothing");

    f.librarian.refine("cd", "course", "Bring two pointers back, please.");
    await f.librarian.idle();
    concepts = course(f, "cd").sections.flatMap((s) => s.concepts);
    assert.equal(concepts.find((c) => c.key === "two-pointers")?.dropped, false);
    assert.equal(concepts.find((c) => c.key === "binary-search")?.depth, "Recognize");
  } finally {
    f.dispose();
  }
});

test("a new concept that is an old one under another key is sent back inside the call; a concept the plan has is reused", async () => {
  const f = await readyTaught({
    refine: (_s, n) =>
      n === 1
        ? refinedPlan((a) => void a.sections[0]!.concepts.push(heaps({ key: "hash-table", title: "hash MAP" })))
        : refinedPlan((a) => void a.sections[0]!.concepts.push(heaps())),
  });
  try {
    f.librarian.refine("cd", "course", "Add the data structures I may be missing.");
    await f.librarian.idle();
    assert.equal(f.calls.filter((c) => c === "refine:cd").length, 1, "one call; the first answer was refused inside it");
    assert.deepEqual(keysOf(f), ["hash-map", "binary-search", "heaps", "two-pointers"]);
  } finally {
    f.dispose();
  }
});

test("a refine needs words or a file, waits while the course is being planned, and a failed refine leaves the plan as it was", async () => {
  const f = await fixture({ note: notesFrom, refine: () => "error" });
  try {
    firstRun(f, { cd: "taught" });
    const early = f.librarian.refine("cd", "course", "Add heaps");
    assert.equal(early.ok, false);
    assert.match(early.ok ? "" : early.reason, /still being planned/);
    f.librarian.start();
    await f.librarian.idle();
    assert.deepEqual(f.librarian.refine("cd", "course", "   "), { ok: false, reason: "Write what should change, or add a file, first." });

    f.librarian.setDropped("cd", "hash-map", true);
    assert.deepEqual(f.librarian.refine("cd", "course", "Add heaps"), { ok: true });
    await f.librarian.idle();
    const view = course(f, "cd");
    assert.equal(view.refine.stage, "failed");
    assert.match(view.refine.note ?? "", /did not work out.*plan is as it was/);
    assert.equal(view.stage, "ready");
    assert.equal(view.sections.flatMap((s) => s.concepts).find((c) => c.key === "hash-map")?.dropped, true, "the user's edits are kept");
    assert.equal(f.calls.filter((c) => c === "refine:cd").length, 1, "a failed refine is not started again by itself");
    // The yes is not blocked by a refine that failed, and clears it.
    assert.equal(view.refine.blocked, null);
    f.librarian.retryRefine("cd", "course");
    await f.librarian.idle();
    assert.equal(course(f, "cd").refine.stage, "failed");
    f.librarian.dismissRefine("cd", "course");
    assert.equal(course(f, "cd").refine.stage, "idle");
  } finally {
    f.dispose();
  }
});

test("a refine that meets a usage limit is shown as failed with Try again, and is not started again when the pause ends", async () => {
  const f = await fixture({ note: notesFrom, refine: () => "limit" });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    assert.deepEqual(f.librarian.refine("cd", "course", "Add heaps"), { ok: true });
    await f.librarian.idle();
    assert.equal(course(f, "cd").refine.stage, "failed");
    assert.match(course(f, "cd").refine.note ?? "", /usage limit.*Press Try again after the reset time/);
    // The pause ends; the refine is not started again by itself.
    f.now.value = new Date("2026-11-25T01:05:00.000Z");
    f.librarian.kick();
    await f.librarian.idle();
    assert.equal(f.calls.filter((c) => c === "refine:cd").length, 1);
    assert.equal(course(f, "cd").refine.stage, "failed");
  } finally {
    f.dispose();
  }
});

test("files on a Refine area wait for the refine, start no plan, and can be removed until the refine takes them", async () => {
  const f = await readyTaught({ refine: () => refinedPlan() });
  try {
    const id = await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    assert.equal(removalProblem(f.study.db, f.sources, "cd", id), null, "nothing has read it yet, though the plan has started");
    assert.deepEqual(course(f, "cd").refine.files.map((p) => [p.id, p.picked]), [[id, true]]);
    const other = await dropOnRefine(f, "cd", "tries.md", TRIES);
    assert.deepEqual(removeOwnSource(f.study.db, f.sources, "cd", other), { ok: true });
    assert.deepEqual(refineFiles(f.study.db, "cd"), [id]);

    // Files alone are enough for a refine.
    assert.deepEqual(f.librarian.refine("cd", "course", ""), { ok: true });
    await f.librarian.idle();
    assert.match(removalProblem(f.study.db, f.sources, "cd", id) ?? "", /already used/);
    assert.equal(refineRows(f.study.db, "cd")[0]?.text, "");
    assert.deepEqual(refineRows(f.study.db, "cd")[0]?.sources, [id]);
  } finally {
    f.dispose();
  }
});

// ---- After the yes -------------------------------------------------------------------------

test("a refine after the yes only adds: new concepts are shown for a yes, then join after the written ones, and refines build on each other", async () => {
  const f = await readyTaught({
    more: (_s, n) =>
      n === 1
        ? { summary: "Heaps are new, so one concept is added.", sections: [{ title: "More", concepts: [heaps()] }] }
        : { summary: "Tries are new.", sections: [{ title: "More", concepts: [heaps({ key: "tries", title: "Tries", idea: "A trie stores words letter by letter so that words share their start.", passages: [{ source: "web-01", startsWith: "A hash map finds an item by turning", about: "stand-in passage" }] })] }] },
  });
  try {
    f.librarian.approve("cd");
    await f.librarian.idle();
    const written = writes(f);
    assert.equal(written.length, 3);
    const before = conceptRows(f.study.db, "cd").map((r) => [r.key, r.status]);

    // The Refine area on the course's card: only adding is possible, and the card says so.
    assert.equal(course(f, "cd").refine.addsOnly, true);
    assert.equal(course(f, "cd").refine.blocked, null);
    const heapsFile = await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    f.calls.length = 0;
    assert.deepEqual(f.librarian.refine("cd", "course", "Go deeper: I also want heaps."), { ok: true });
    // The plan for later concepts is made at once, from the words and the file; nothing already written changes.
    assert.equal(course(f, "cd").refine.blocked !== null, true, "another refine waits while this one is planned");
    await f.librarian.idle();
    const more = course(f, "cd").more;
    assert.equal(more?.stage, "ready");
    assert.equal(more?.text, "Go deeper: I also want heaps.");
    assert.deepEqual(more?.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.mark])), [["heaps", null]]);
    assert.deepEqual(conceptRows(f.study.db, "cd").map((r) => [r.key, r.status]), before, "nothing is written before the yes");
    assert.deepEqual(writes(f), []);
    const prompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Extend the Coding course")) ?? "";
    const rules = String(f.model.seen.find((s) => s.prompt === prompt)?.options.systemPrompt);
    assert.ok(rules.includes(MOVES_RULES));
    assert.match(rules, /second telling of the same facts adds nothing.*add a concept for that new material.*existing concept's key under prerequisites/);
    assert.match(prompt, /- hash-map: Hash map\..*\(note cd-01\)/);
    assert.match(prompt, /Go deeper: I also want heaps\./);
    assert.match(prompt, /yours-01 "Heaps"/);
    assert.match(prompt, /- hash-map: Hash map\. /, "the planner is told what the course has");

    // The refine can also be refined before its yes: it is a plan that waits, like the course's.
    assert.equal(more?.refine.addsOnly, false);
    assert.equal(more?.refine.blocked, null);

    f.librarian.approve("cd", "more");
    await f.librarian.idle();
    assert.deepEqual(writes(f), ["write:cd-04"]);
    assert.deepEqual(conceptRows(f.study.db, "cd").map((r) => r.key), ["hash-map", "binary-search", "two-pointers", "heaps"]);
    assert.equal(course(f, "cd").more, null);

    // Each refine starts from the course as it is now, including the earlier refine.
    f.calls.length = 0;
    assert.deepEqual(f.librarian.refine("cd", "course", "And tries."), { ok: true });
    await f.librarian.idle();
    assert.match(f.model.seen.map((s) => s.prompt).filter((p) => p.includes("Extend the Coding course")).at(-1) ?? "", /- heaps: Heaps\. /);
    f.librarian.approve("cd", "more");
    await f.librarian.idle();
    assert.deepEqual(writes(f), ["write:cd-05"]);
    assert.deepEqual(refineRows(f.study.db, "cd").map((r) => [r.target, r.text, r.status]), [["new", "Go deeper: I also want heaps.", "done"], ["new", "And tries.", "done"]]);
    assert.deepEqual(refineRows(f.study.db, "cd")[0]?.sources, [heapsFile]);
    assert.equal(moreRows(f.study.db, "cd").length, 2);
  } finally {
    f.dispose();
  }
});

test("the plan for new concepts can itself be refined before its yes: it may change, but never repeats a concept of the course", async () => {
  const more = (extra: Json[]) => ({ summary: "New concepts.", sections: [{ title: "More", concepts: [heaps(), ...extra] }] });
  const f = await readyTaught({
    more: () => more([]),
    refine: (_s, n) => ({
      summary: "The new concepts, with tries added.",
      whatChanged: "You asked for tries as well, so they are in the new concepts now.",
      // The first answer plans a concept the course already has; it is sent back inside the call.
      sections: [{ title: "More", concepts: [heaps({ idea: "A heap keeps the smallest item on top, so the minimum is read in one step." }), n === 1 ? heaps({ key: "hash-map", title: "Hash maps again" }) : heaps({ key: "tries", title: "Tries", terms: ["trie"], idea: "A trie shares the prefixes of words along paths." })] }],
      forwardLinks: [{ earlier: "heaps", later: "tries", detail: "Use the same root and child labels in both drawings." }],
      putBack: [],
      newReferences: [],
    }),
  });
  try {
    f.librarian.approve("cd");
    await f.librarian.idle();
    f.librarian.refine("cd", "course", "More data structures.");
    await f.librarian.idle();
    assert.equal(course(f, "cd").more?.stage, "ready");
    // The course's card cannot refine again while its new concepts wait for a yes; the new concepts' own area can.
    assert.match(course(f, "cd").refine.blocked ?? "", /waiting to be confirmed/);
    f.calls.length = 0;
    assert.deepEqual(f.librarian.refine("cd", "more", "Add tries too."), { ok: true });
    await f.librarian.idle();
    assert.equal(f.calls.filter((c) => c === "refine:cd").length, 1);
    const view = course(f, "cd").more;
    assert.deepEqual(view?.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.mark])), [["heaps", "changed"], ["tries", "new"]]);
    assert.equal(view?.refined?.summary, "You asked for tries as well, so they are in the new concepts now.");
    assert.deepEqual(refineRows(f.study.db, "cd").map((r) => [r.target, r.status]), [["new", "done"], ["more", "done"]]);
    f.librarian.approve("cd", "more");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db, "cd").map((r) => r.key), ["hash-map", "binary-search", "two-pointers", "heaps", "tries"]);
    const writer = f.model.seen.find((call) => call.prompt.includes("Write the note cd-05"));
    assert.match(writer?.prompt ?? "", /builds on a detail an earlier note set up/);
    assert.match(writer?.prompt ?? "", /same root and child labels/);
  } finally {
    f.dispose();
  }
});

test("a refine after the yes that brings nothing new says so in one line, and the line can be cleared", async () => {
  const f = await readyTaught({ more: () => ({ summary: "The course already has what you asked for.", sections: [] }) });
  try {
    f.librarian.approve("cd");
    await f.librarian.idle();
    f.librarian.refine("cd", "course", "More about hash maps.");
    await f.librarian.idle();
    assert.equal(course(f, "cd").more?.stage, "nothing");
    // Another refine replaces the line.
    f.librarian.refine("cd", "course", "More about binary search.");
    await f.librarian.idle();
    assert.equal(moreRows(f.study.db, "cd").filter((m) => m.status === "dismissed").length, 1);
    assert.equal(course(f, "cd").more?.stage, "nothing");
  } finally {
    f.dispose();
  }
});

test("the old trigger still works: pages dropped later for an imported course get a plan of their own after the yes, and files for a refine do not", async () => {
  const f = await fixture({
    note: notesFrom,
    imported: () => ({
      summary: "Your page teaches one concept.",
      sections: [{ title: "Caching", concepts: [{ ...heaps({ key: "cache", title: "Cache", passages: [{ source: "yours-01", startsWith: "A cache keeps copies", about: "the cache" }] }) }] }],
      forwardLinks: [],
      additions: [],
    }),
    more: (_s, _n, prompt) => ({
      summary: "The new content teaches tries.",
      // The first plan is for the page in the Inbox panel; the second answers the refine's words with the file dropped on the Refine area.
      sections: [
        {
          title: "More",
          concepts: [prompt.includes("a request") ? heaps({ key: "heap-structure", passages: [{ source: "yours-03", startsWith: "A heap keeps its smallest item", about: "heaps" }] }) : heaps({ key: "tries", title: "Tries", passages: [{ source: "yours-02", startsWith: "A trie stores words letter", about: "tries" }] })],
        },
      ],
      additions: [],
    }),
  });
  try {
    await takeFile(f.sources, "sd", "cache.md", enc("# Caching\n\nA cache keeps copies of recent answers close to the user so that a read does not have to reach the database."));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("sd");
    await f.librarian.idle();

    // A file dropped in the Inbox panel: planned at once, for a yes.
    await takeFile(f.sources, "sd", "tries.md", enc(TRIES));
    f.librarian.pagesAdded("sd");
    await f.librarian.idle();
    assert.equal(course(f, "sd").more?.stage, "ready");
    assert.equal(course(f, "sd").more?.text, "");
    f.librarian.approve("sd", "more");
    await f.librarian.idle();

    // A file dropped on the Refine area waits for the refine's words: no plan starts.
    f.calls.length = 0;
    const waiting = await dropOnRefine(f, "sd", "heaps.md", HEAPS);
    assert.equal(course(f, "sd").more, null);
    assert.ok(!f.calls.some((c) => c.startsWith("more:")));
    assert.deepEqual(refineFiles(f.study.db, "sd"), [waiting]);
    assert.deepEqual(f.librarian.refine("sd", "course", "Fill in how heaps work, from this file."), { ok: true });
    await f.librarian.idle();
    assert.deepEqual(f.calls.filter((c) => c.startsWith("more:")), ["more:sd"]);
    const prompt = f.model.seen.map((s) => s.prompt).filter((p) => p.includes("a request, and perhaps new pages")).at(-1) ?? "";
    assert.match(prompt, /Fill in how heaps work, from this file\./);
    assert.match(prompt, new RegExp(`The new gap files \\(read these after any new pages\\):\\n- ${waiting} "Heaps"`));
    assert.match(prompt, /The course stands as it is\./);
    assert.deepEqual(course(f, "sd").more?.pages, ["Heaps"]);
  } finally {
    f.dispose();
  }
});

test("a refine before the yes of an imported course reads the new page with the old ones, reuses what overlaps, keeps the earlier sifting, and the files it read are not planned again", async () => {
  let firstPlan = true;
  const cache = (passages: Json[]): Json => heaps({ key: "cache", title: "Cache", passages });
  const f = await fixture({
    note: notesFrom,
    imported: () => {
      firstPlan = false;
      return {
        summary: "Your page teaches caching.",
        sections: [{ title: "Caching", concepts: [cache([{ source: "yours-01", startsWith: "A cache keeps copies", about: "the cache" }])] }],
        forwardLinks: [],
        additions: [],
        padding: [{ source: "yours-01", startsWith: "Buy my course today", about: "course promotion" }],
        unsure: [{ key: "story", source: "yours-01", startsWith: "Once upon a time", summary: "A story about a slow site.", reason: "It may show why caching matters.", concept: "cache" }],
      };
    },
    refine: () => ({
      summary: "Your pages teach caching and tries.",
      whatChanged: "The new page also teaches caching, so you got its passage on the cache; tries is new.",
      sections: [
        {
          title: "Caching",
          concepts: [
            cache([
              { source: "yours-01", startsWith: "A cache keeps copies", about: "the cache" },
              { source: "yours-02", startsWith: "A trie stores words letter", about: "the second page, which repeats the idea" },
            ]),
            heaps({ key: "tries", title: "Tries", passages: [{ source: "yours-02", startsWith: "A trie stores words letter", about: "tries" }] }),
          ],
        },
      ],
      forwardLinks: [],
      additions: [],
      putBack: [],
      padding: [{ source: "yours-02", startsWith: "Join thousands of students", about: "promotion" }],
      unsure: [],
    }),
  });
  try {
    await takeFile(f.sources, "sd", "cache.md", enc("# Caching\n\nA cache keeps copies of recent answers close to the user so that a read does not have to reach the database."));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    assert.equal(firstPlan, false);
    f.librarian.setUnsureTicked("sd", "story", true);

    await dropOnRefine(f, "sd", "tries.md", TRIES);
    assert.deepEqual(f.librarian.refine("sd", "course", "Use this page to fill gaps."), { ok: true });
    await f.librarian.idle();
    const view = course(f, "sd");
    assert.deepEqual(view.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.mark, c.fromPages])), [["cache", "changed", ["Caching", "Tries"]], ["tries", "new", ["Tries"]]]);
    assert.equal(view.unsure[0]?.ticked, true, "the user's tick on the earlier unsure passage stays");
    const stored = planRow(f.study.db, "sd");
    assert.deepEqual(stored?.plan?.padding?.map((p) => p.source), ["yours-01", "yours-02"], "the earlier padding is kept and the new file's is added");
    assert.deepEqual(stored?.pages, ["yours-01", "yours-02"]);
    // The new page is a read page now: pages dropped later still get a plan of their own, and this one does not.
    f.librarian.pagesAdded("sd");
    assert.equal(course(f, "sd").more, null);
    const prompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Refine the System design course plan")) ?? "";
    assert.ok(String(f.model.seen.find((s) => s.prompt === prompt)?.options.systemPrompt).includes(MOVES_RULES));
    assert.match(prompt, /new gap files \(read these in full, first\):\n- yours-02 "Tries"/i);
    assert.match(prompt, /Gap material\. The learner dropped the gap files on this plan's Refine area/);
    assert.match(prompt, /earlier pages[^\n]*\n- yours-01 "Caching"/);
  } finally {
    f.dispose();
  }
});

// ---- The code that carries edits and finds the marks --------------------------------------

test("the refine sees the course's needs for a reused note and a change to those needs marks the concept", () => {
  const before = { plan: planFor(), edits: noEdits() };
  const map = before.plan.sections[0]!.concepts[0]!;
  map.existingNote = "sd-01";
  map.needs = "Explain how to find a record by key.";
  assert.match(currentPlanJson(before), /"needs": "Explain how to find a record by key\."/);
  const after = structuredClone(before.plan);
  after.sections[0]!.concepts[0]!.needs = "Trace the lookup in a bucket with two records.";
  assert.deepEqual(refineMarks(before, after, "Changed the lookup.").changed, [map.key]);
});

test("edits are carried only to what remains, and the marks name new, changed and dropped concepts", () => {
  const before = planFor();
  const edits: PlanEdits = { depth: { "hash-map": "Reference", "binary-search": "Recognize" }, dropped: ["two-pointers"], added: [], taught: [] };
  const after: CoursePlan = structuredClone(before);
  after.sections[0]!.concepts = [after.sections[0]!.concepts[1]!, { ...(after.sections[0]!.concepts[0]!), key: "hash-table", title: "Hash table" }];
  // binary-search: the planner changed its depth, but the user's own depth choice wins, so nothing visible changed.
  after.sections[0]!.concepts[0]!.depth = "Apply";
  // two-pointers gets a new prerequisite.
  after.sections[1]!.concepts[0]!.idea = "Two pointers walk a sorted array from both ends; it replaces a nested loop.";

  const marks = refineMarks({ plan: before, edits }, after, "Summary line.");
  assert.deepEqual(marks, { added: ["hash-table"], changed: ["two-pointers"], dropped: ["Hash map"], summary: "Summary line." });
  const carried = carriedEdits(edits, after, []);
  assert.deepEqual(carried, { depth: { "binary-search": "Recognize" }, dropped: ["two-pointers"], added: [], taught: [] });
  assert.deepEqual(carriedEdits(edits, after, ["two-pointers"]).dropped, []);
  assert.deepEqual(noEdits(), { depth: {}, dropped: [], added: [], taught: [] });

  // A concept the user had already dropped is not named as dropped by the refine.
  const gone = structuredClone(before);
  gone.sections[1]!.concepts = [];
  gone.sections = gone.sections.filter((s) => s.concepts.length > 0);
  assert.deepEqual(refineMarks({ plan: before, edits }, gone, "x").dropped, []);

  // An unsure passage whose concept is gone is not asked about any more; earlier references are kept.
  const withUnsure: CoursePlan = { ...before, unsure: [{ key: "story", source: "yours-01", startsWith: "Once upon", summary: "s", reason: "r", concept: "hash-map" }] };
  assert.deepEqual(mergedPlan(withUnsure, after).unsure, []);
  assert.deepEqual(mergedPlan(withUnsure, { ...after, references: [] }).references, before.references);
});

test("clearing the waiting files empties the list", async () => {
  const f = await readyTaught({ refine: () => refinedPlan() });
  try {
    await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    clearRefineFiles(f.study.db, "cd");
    assert.deepEqual(refineFiles(f.study.db, "cd"), []);
    assert.deepEqual(f.librarian.refine("cd", "course", ""), { ok: false, reason: "Write what should change, or add a file, first." });
  } finally {
    f.dispose();
  }
});

test("a retyped section title keeps the learner's choice under the refined spelling", () => {
  const before = planFor();
  before.sections[0]!.title = "The river’s ﬂow";
  const after = structuredClone(before);
  after.sections[0]!.title = "The river's flow";
  const edits = { ...noEdits(), studied: { "The river’s ﬂow": false } };
  const carried = carriedEdits(edits, after, [], before);
  assert.deepEqual(carried.studied, { "The river's flow": false });
  assert.equal(carried.studiedConcepts, undefined);
});
