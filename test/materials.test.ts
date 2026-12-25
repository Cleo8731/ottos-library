// A course's Materials (milestone 5b, step 4): what follows from a file given to a course. A drop is recorded, its new files are
// sorted in one call and each goes on by its uses; a file with a known name and other words waits for the user's word; the user's
// own choice of uses stands; and a course's first plan sorts its files in the planner's own call. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { gapFileIds, planRow, refineFiles } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { intakesOf, recordIntake } from "../src/core/materials/intakes.ts";
import { Materials, type MaterialsRoutes } from "../src/core/materials/materials.ts";
import { SORT_BATCH, sortingLines, USES_RULES } from "../src/core/materials/sort.ts";
import { materialRow, readableBy, settledRoles, usesInForce } from "../src/core/materials/uses.ts";
import { materialNeeds, materialsView } from "../src/core/materials/view.ts";
import { Inbox } from "../src/core/sources/inbox.ts";
import { removalProblem } from "../src/core/sources/remove.ts";
import type { MaterialUse, SortedFile } from "../src/shared/materials.ts";
import { fakeQuery, resultError, resultOk, type FakeQuery, type ScriptContext } from "./helpers/fake-query.ts";
import { fixture, firstRun, planFor, type Fixture } from "./helpers/librarian-fixture.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const LECTURE = "# Lecture 3\n\nBinary search halves a sorted range at each step, so it needs the list to be sorted first.";
const EXTRA = "# Further reading\n\nInterpolation search guesses where a key is from its value, which helps when the keys are spread evenly.";
const EXAM = "# Past exam 2024\n\nQuestion 1. How many comparisons does a halving search need for 1,000 sorted numbers? Give the number.";
const KEY = "# Answer key 2024\n\nQuestion 1: 10 comparisons, because two to the power of ten is at least one thousand.";
const SYLLABUS = "# Syllabus\n\nWeek 1 covers binary search. Week 2 covers heaps. The final exam is on the last day of term.";

/** What the fake sorter says of a file, by the file's name. */
const SORTED: Record<string, { kind: string; uses: MaterialUse[] }> = {
  "lecture.md": { kind: "Lecture notes, week 3", uses: ["teach"] },
  "extra.md": { kind: "Further reading", uses: ["gaps"] },
  "exam.md": { kind: "Past exam 2024", uses: ["problems"] },
  "key.md": { kind: "Answer key 2024", uses: ["solutions"] },
  "syllabus.md": { kind: "Syllabus", uses: ["facts"] },
};

interface Rig {
  f: Fixture;
  materials: Materials;
  inbox: Inbox;
  sorter: FakeQuery;
  /** What Materials sent on, in order: "pagesAdded cd", "pick cd yours-02", "unpick cd yours-02", "problems cd". */
  sent: string[];
  give(files: Record<string, string>): Promise<void>;
  uses(id: string): readonly MaterialUse[];
}

/** A course "cd" whose plan waits for the yes, with a Materials whose sorter answers from SORTED (or as `answer` says). */
async function rig(answer?: (n: number, asked: { id: string; name: string }[]) => SortedFile[] | "error"): Promise<Rig> {
  const f = await fixture();
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  assert.equal(planRow(f.study.db, "cd")?.status, "ready");
  const sent: string[] = [];
  const routes: MaterialsRoutes = {
    pagesAdded: (s) => void sent.push(`pagesAdded ${s}`),
    pickForRefine: (s, ids) => {
      sent.push(`pick ${s} ${ids.join(",")}`);
      f.librarian.pickForRefine(s, ids);
    },
    unpickForRefine: (s, id) => {
      sent.push(`unpick ${s} ${id}`);
      f.librarian.unpickForRefine(s, id);
    },
    problemFilesChanged: (s) => void sent.push(`problems ${s}`),
    factsFilesChanged: () => undefined,
  };
  let n = 0;
  const sorter = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    const tool = (ctx.options as Options).allowedTools?.[0] ?? "";
    assert.ok(tool.endsWith("give_file_uses"), tool);
    const asked = [...ctx.prompt.matchAll(/^=== (yours-\d+) "(.*?)" \(/gm)].map((m) => ({ id: m[1] as string, name: m[2] as string }));
    const said = answer === undefined ? asked.map((a) => ({ source: a.id, ...(SORTED[a.name] ?? { kind: "A file", uses: [] }) })) : answer(++n, asked);
    if (said === "error") return [resultError("something odd")];
    const reply = await ctx.callTool({ files: said });
    assert.ok(!reply.isError, reply.text);
    return [resultOk()];
  });
  const materials = new Materials({ db: f.study.db, sources: f.sources, routes, clock: () => f.now.value, call: { query: sorter, tempRoot: f.study.dir } });
  const inbox = new Inbox({ store: f.sources, call: { db: f.study.db, clock: () => f.now.value }, afterDrop: (subject, entries) => materials.afterDrop(subject, entries) });
  return {
    f,
    materials,
    inbox,
    sorter,
    sent,
    async give(files) {
      inbox.add("cd", Object.entries(files).map(([name, text]) => ({ name, read: async () => enc(text) })));
      await inbox.idle();
      await materials.idle();
    },
    uses: (id) => usesInForce(materialRow(f.study.db, "cd", id)),
  };
}

/** What the course's banners count of its files. */
const needs = (r: Rig) => materialNeeds(r.f.study.db, r.f.sources, "cd", { sorting: (s, id) => r.materials.sorting(s, id), sortProblem: (s) => r.materials.sortProblem(s) });

const idOf = (r: Rig, name: string): string => r.f.sources.forSubject("cd").find((s) => s.fileName === name)?.id ?? "?";
const view = (r: Rig) => materialsView({ db: r.f.study.db, sources: r.f.sources, notes: r.f.notes, taking: () => r.inbox.items(), sorting: (s, id) => r.materials.sorting(s, id), sortProblem: (s) => r.materials.sortProblem(s), partOf: () => null }, "cd")!;

test("the file list checks the course's use of each file again when a refine reads it", async () => {
  const r = await rig();
  try {
    await r.give({ "lecture.md": LECTURE, "extra.md": EXTRA });
    const removable = () => view(r).files.map((f) => [f.name, f.removable]);
    assert.deepEqual(removable(), [["lecture.md", false], ["extra.md", true]]);
    const id = idOf(r, "extra.md");
    r.f.study.db.prepare("UPDATE course_plans SET pages = ? WHERE subject_code = 'cd'").run(JSON.stringify([id]));
    assert.deepEqual(removable(), [["lecture.md", false], ["extra.md", false]]);
  } finally {
    r.f.dispose();
  }
});

test("a drop on a course that has its plan is sorted in one call, and each file goes on by its uses", async () => {
  const r = await rig();
  try {
    await r.give({ "lecture.md": LECTURE, "extra.md": EXTRA, "exam.md": EXAM, "key.md": KEY, "syllabus.md": SYLLABUS, "form.pages": "x" });
    assert.equal(r.sorter.seen.length, 1, "one call for the whole drop, not one for each file");
    const prompt = r.sorter.seen[0]?.prompt ?? "";
    assert.match(prompt, /THE FILES TO SORT \(5\)/);
    assert.match(prompt, /=== yours-01 "lecture\.md"[\s\S]*Binary search halves a sorted range/);
    assert.equal((r.f.study.db.prepare("SELECT job FROM model_calls ORDER BY id DESC LIMIT 1").get() as { job: string }).job, "file_sorter", "sorting has a job of its own");

    const [lecture, extra, exam, key, syllabus] = ["lecture.md", "extra.md", "exam.md", "key.md", "syllabus.md"].map((n) => idOf(r, n)) as [string, string, string, string, string];
    assert.deepEqual([lecture, extra, exam, key, syllabus].map((id) => [...r.uses(id)]), [["teach"], ["gaps"], ["problems"], ["solutions"], ["facts"]]);
    assert.deepEqual([materialRow(r.f.study.db, "cd", exam)?.kind, materialRow(r.f.study.db, "cd", exam)?.sortedBy], ["Past exam 2024", "app"]);

    // A file taught from tells the Librarian; one that only fills gaps is picked for the next refine; one with problems or solutions tells Practice.
    assert.deepEqual(r.sent, [`pick cd ${extra}`, "problems cd", "pagesAdded cd"]);
    assert.deepEqual(refineFiles(r.f.study.db, "cd"), [extra]);
    const refine = coursesView(r.f.study.db, r.f.sources).subjects.find((s) => s.code === "cd")!.refine;
    assert.deepEqual(refine.files.map((x) => [x.name, x.kind, x.forGaps, x.picked]), [["lecture.md", "Lecture notes, week 3", false, false], ["extra.md", "Further reading", true, true], ["syllabus.md", "Syllabus", false, false]], "a refine could read the files a planner may read, and the gap file is picked");

    // The uses are enforced: a writer of notes never reads the exam or its key, and the problem reader never reads the lecture.
    const writer = readableBy(r.f.study.db, "cd", "writer");
    assert.deepEqual([lecture, extra, exam, key, syllabus].map((id) => writer({ id, kind: "yours" })), [true, true, false, false, false]);
    const problems = readableBy(r.f.study.db, "cd", "problems");
    assert.deepEqual([lecture, exam, key].map((id) => problems({ id, kind: "yours" })), [false, true, true]);

    // A file that could not be read is kept as a line with its reason; a file that was taken is not.
    const intakes = intakesOf(r.f.study.db, "cd");
    assert.deepEqual(intakes.map((i) => [i.name, i.what, i.taken, i.refused.length]), [["form.pages", "file", 0, 1]]);
    const shown = view(r);
    assert.deepEqual(shown.files.map((x) => [x.name, x.kind, x.uses, x.sortedBy]), [
      ["lecture.md", "Lecture notes, week 3", ["teach"], "app"],
      ["extra.md", "Further reading", ["gaps"], "app"],
      ["exam.md", "Past exam 2024", ["problems"], "app"],
      ["key.md", "Answer key 2024", ["solutions"], "app"],
      ["syllabus.md", "Syllabus", ["facts"], "app"],
    ]);
    assert.deepEqual(shown.files.find((x) => x.id === exam)?.read, { state: "after-yes" }, "the exam is read for problems once the course's plan is confirmed");
    assert.match(shown.intakes[0]?.failed[0]?.reason ?? "", /not a kind of file the app reads/);
    assert.equal(shown.pages.length, 1, "the web page the planner saved is listed too");

    // The same files given again change nothing and cost no call.
    await r.give({ "lecture.md": LECTURE, "key.md": KEY });
    assert.equal(r.sorter.seen.length, 1);
    assert.deepEqual(r.sent.length, 3);
  } finally {
    r.f.dispose();
  }
});

test("until a new file is sorted nobody reads it; a sorting that fails says why, and Sort them sorts the files", async () => {
  const r = await rig((n, asked) => (n === 1 ? "error" : asked.map((a) => ({ source: a.id, ...(SORTED[a.name] ?? { kind: "A file", uses: [] }) }))));
  try {
    await r.give({ "key.md": KEY, "lecture.md": LECTURE });
    const key = idOf(r, "key.md");
    assert.deepEqual([materialRow(r.f.study.db, "cd", key)?.uses, materialRow(r.f.study.db, "cd", key)?.sortedBy], [[], null]);
    assert.ok(!readableBy(r.f.study.db, "cd", "writer")({ id: key, kind: "yours" }), "an answer key is never read as course material while it waits to be sorted");
    assert.match(r.materials.sortProblem("cd") ?? "", /Sorting these files did not work out/);
    assert.deepEqual(r.sent, []);
    assert.equal(removalProblem(r.f.study.db, r.f.sources, "cd", key), null, "a file nobody has read can still be taken out");
    assert.equal(view(r).files.every((x) => x.sortedBy === null && x.removable), true);
    // The course's banners: two files wait to be sorted, and the sorting's own trouble is said.
    assert.deepEqual([needs(r).unsorted, needs(r).sortProblem === null, needs(r).failedFiles], [2, false, 0]);

    assert.deepEqual(r.materials.sortCourse("cd"), { ok: true });
    assert.equal(r.materials.sorting("cd", key), true);
    await r.materials.idle();
    assert.equal(r.materials.sorting("cd"), false);
    assert.equal(r.materials.sortProblem("cd"), null);
    assert.deepEqual([...r.uses(key)], ["solutions"]);
    assert.deepEqual(r.sent, ["problems cd", "pagesAdded cd"]);
    assert.deepEqual(r.materials.sortCourse("cd"), { ok: false, reason: "Every file of this course is sorted." });
    assert.deepEqual(needs(r), { copies: 0, solutions: 0, failedFiles: 0, retryableFiles: 0, failedReads: 0, sorting: false, unsorted: 0, sortProblem: null, additions: 0, failedAdditions: 0 });

    // A file the app cannot read is counted for the course's banner until its line is taken off the list.
    await r.give({ "slides.pages": "not a kind of file the app reads" });
    assert.equal(needs(r).failedFiles, 1);
    for (const intake of intakesOf(r.f.study.db, "cd").filter((i) => i.refused.length > 0)) r.materials.dismissIntake("cd", intake.id);
    assert.equal(needs(r).failedFiles, 0);
  } finally {
    r.f.dispose();
  }
});

test("retrying a drop gives each failed path once, keeping successful groups and failures with no path", async () => {
  const r = await rig();
  try {
    const db = r.f.study.db;
    const refused = ["one", "two"].map((name) => ({ name, reason: "Unreadable" }));
    const zip = { name: "Examples", what: "zip" as const, from: "examples.zip", taken: [], refused, skipped: [], notes: [] };
    recordIntake(db, "cd", zip);
    recordIntake(db, "cd", { ...zip, from: null });
    recordIntake(db, "cd", { ...zip, from: "empty.zip", refused: [], notes: ["Could not open"] });
    recordIntake(db, "cd", { ...zip, from: "kept.zip", refused: [] });
    assert.deepEqual([needs(r).failedFiles, needs(r).retryableFiles], [5, 3]);
    assert.deepEqual(r.materials.takeFailedIntakes("cd"), ["examples.zip", "empty.zip"]);
    assert.deepEqual(intakesOf(db, "cd").map((i) => i.path), [null, "kept.zip"]);
    assert.deepEqual(r.materials.takeFailedIntakes("cd"), []);
  } finally {
    r.f.dispose();
  }
});

test("a file with a known name and other words waits for the user's word: it is a new version, or both are kept", async () => {
  const r = await rig();
  try {
    await r.give({ "lecture.md": LECTURE });
    const first = idOf(r, "lecture.md");
    r.f.now.value = new Date(r.f.now.value.getTime() + 60_000);
    await r.give({ "lecture.md": `${LECTURE}\n\nA corrected line: the range must be sorted in ascending order.` });
    const second = r.f.sources.forSubject("cd").filter((s) => s.fileName === "lecture.md").map((s) => s.id).find((id) => id !== first) ?? "?";
    assert.equal(r.sorter.seen.length, 1, "the new file is not sorted while the question is open");
    assert.equal(materialRow(r.f.study.db, "cd", second)?.copyOf, first);
    assert.deepEqual([...r.uses(second)], [], "and nobody reads it");
    assert.deepEqual(view(r).files.find((x) => x.id === second)?.copyOf?.name, "lecture.md");
    assert.deepEqual([needs(r).copies, needs(r).unsorted], [1, 0], "the banner asks about the copy, and does not also offer to sort it");

    // "A new version": it takes over what the older file was used for, and the older one does no new work. Notes that cite it still open it.
    assert.deepEqual(r.materials.answerCopy("cd", second, "version"), { ok: true });
    assert.deepEqual([[...r.uses(second)], materialRow(r.f.study.db, "cd", second)?.kind, materialRow(r.f.study.db, "cd", second)?.copyOf], [["teach"], "Lecture notes, week 3", null]);
    assert.deepEqual([[...r.uses(first)], materialRow(r.f.study.db, "cd", first)?.replacedBy], [[], second]);
    assert.ok(r.f.sources.text(first)?.includes("Binary search halves"), "the older version is kept");
    assert.equal(view(r).files.find((x) => x.id === first)?.replacedBy, "lecture.md");
    assert.equal(r.sorter.seen.length, 1, "taking over the uses costs no call");
    assert.equal(needs(r).copies, 0);

    // "Keep both": the third file is a file of its own, so it is sorted like any new file.
    r.f.now.value = new Date(r.f.now.value.getTime() + 60_000);
    await r.give({ "lecture.md": `${LECTURE}\n\nAnother lecture that happens to have the same name, about heaps this time.` });
    const third = r.f.sources.forSubject("cd").filter((s) => s.fileName === "lecture.md").map((s) => s.id).find((id) => id !== first && id !== second) ?? "?";
    assert.equal(materialRow(r.f.study.db, "cd", third)?.copyOf, second, "the question is about the version in use");
    assert.deepEqual(r.materials.answerCopy("cd", third, "both"), { ok: true });
    await r.materials.idle();
    assert.deepEqual([[...r.uses(third)], materialRow(r.f.study.db, "cd", third)?.sortedBy, [...r.uses(second)]], [["teach"], "app", ["teach"]]);
    assert.equal(r.sorter.seen.length, 2);
  } finally {
    r.f.dispose();
  }
});

test("the user's own choice of a file's uses stands, and says what taking a use away touches", async () => {
  const r = await rig();
  try {
    await r.give({ "extra.md": EXTRA, "exam.md": EXAM });
    const [extra, exam] = [idOf(r, "extra.md"), idOf(r, "exam.md")];
    r.sent.length = 0;

    assert.deepEqual(r.materials.setUses("cd", [{ id: extra, uses: ["teach", "gaps"] }]), { ok: false, reason: "A file is taught from, or it is extra reading. Choose one of the two." });
    // Marking the gap file as not used takes it off the next refine; the confirm would have said so.
    assert.deepEqual(r.materials.setUses("cd", [{ id: extra, uses: [] }]), { ok: true });
    assert.deepEqual([[...r.uses(extra)], materialRow(r.f.study.db, "cd", extra)?.sortedBy, materialRow(r.f.study.db, "cd", extra)?.kind], [[], "user", "Further reading"]);
    assert.deepEqual(r.sent, [`unpick cd ${extra}`]);
    assert.deepEqual(refineFiles(r.f.study.db, "cd"), []);

    // The tick on Practice's yes page is the use "Problems": the file's other uses stay.
    assert.deepEqual(r.materials.setUses("cd", [{ id: exam, uses: ["problems", "solutions"] }]), { ok: true });
    assert.deepEqual(r.materials.setProblemsUse("cd", exam, false), { ok: true });
    assert.deepEqual([...r.uses(exam)], ["solutions"]);
    assert.deepEqual(r.materials.setProblemsUse("cd", exam, true), { ok: true });
    assert.deepEqual([...r.uses(exam)], ["problems", "solutions"]);

    // A later sorting never changes what the user chose.
    r.materials.planSorted("cd", { ...planFor(), files: [{ source: extra, kind: "Reading", uses: ["teach"] }] });
    assert.deepEqual([...r.uses(extra)], []);
    assert.deepEqual(r.materials.setUses("cd", [{ id: "yours-99", uses: ["teach"] }]), { ok: false, reason: "That file is not one of this course's files." });
  } finally {
    r.f.dispose();
  }
});

test("a course's first plan sorts its files in the planner's own call: no row and no call before it", async () => {
  // The planner is told which files to sort, and its answer says what each is.
  let materials: Materials | null = null;
  const f = await fixture(
    {
      plan: () => ({
        ...planFor(),
        files: [
          { source: "yours-01", kind: "Lecture notes, week 3", uses: ["teach"] },
          { source: "yours-02", kind: "Answer key 2024", uses: ["solutions"] },
          { source: "yours-77", kind: "A file the course does not have", uses: ["teach"] },
        ],
      }),
    },
    { onPlanReady: (subject, plan) => materials?.planSorted(subject, plan) },
  );
  try {
    const sent: string[] = [];
    materials = new Materials({
      db: f.study.db,
      sources: f.sources,
      clock: () => f.now.value,
      call: { query: fakeQuery(async () => assert.fail("no sorting call is made for a course without its plan")), tempRoot: f.study.dir },
      routes: { pagesAdded: (s) => void sent.push(`pagesAdded ${s}`), pickForRefine: () => undefined, unpickForRefine: () => undefined, problemFilesChanged: (s) => void sent.push(`problems ${s}`), factsFilesChanged: () => undefined },
    });
    const made = materials;
    const inbox = new Inbox({ store: f.sources, call: { db: f.study.db, clock: () => f.now.value }, afterDrop: (subject, entries) => made.afterDrop(subject, entries) });
    // The form that makes a course takes the files before the course exists.
    inbox.add("cd", [
      { name: "lecture.md", read: async () => enc(LECTURE) },
      { name: "key.md", read: async () => enc(KEY) },
      { name: "syllabus.md", read: async () => enc(SYLLABUS) },
    ]);
    await inbox.idle();
    await materials.idle();
    assert.equal(materialRow(f.study.db, "cd", "yours-01"), null, "no row before the first plan: the planner reads every file");
    assert.deepEqual(sent, []);

    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    const prompt = f.model.seen.find((s) => s.prompt.includes("Plan the Coding course"))?.prompt ?? "";
    assert.match(prompt, /Sort the learner's files\.[^\n]*: yours-01, yours-02, yours-03\./);
    assert.match(prompt, /- solutions: it holds the answers or worked solutions/);
    assert.deepEqual(["yours-01", "yours-02", "yours-03"].map((id) => [materialRow(f.study.db, "cd", id)?.sortedBy ?? null, [...usesInForce(materialRow(f.study.db, "cd", id))]]), [
      ["app", ["teach"]],
      ["app", ["solutions"]],
      // The planner left the syllabus out: it stays "not sorted yet", read as course material, with the button that sorts it.
      [null, ["teach"]],
    ]);
    assert.deepEqual(sent, ["problems cd"]);
    assert.equal(planRow(f.study.db, "cd")?.plan?.files?.length, 3, "the plan keeps what the planner said");
  } finally {
    f.dispose();
  }
});

test("the lines that ask a planner to sort name the files, and there are none when every file is sorted", () => {
  assert.deepEqual(sortingLines([]), []);
  assert.match(sortingLines(["yours-01", "yours-04"]).join("\n"), /say for each of these files what it is and what the app may use it for: yours-01, yours-04\./);
  assert.ok(SORT_BATCH >= 94, "one call holds the largest real course measured (94 files, 2026-12-09)");
});

test("the planner is told which files' teach or gaps the learner has chosen, and to keep it", () => {
  const roles = new Map([
    ["yours-02", "teach"],
    ["yours-03", "gaps"],
    ["yours-09", "gaps"],
  ] as const);
  const lines = sortingLines(["yours-01", "yours-02", "yours-03"], roles).join("\n");
  assert.match(lines, /The learner has already chosen teach or gaps for some of these files: yours-02 teach, yours-03 gaps\. Keep that use for each of them, and add the other uses that fit\./);
  assert.doesNotMatch(lines, /yours-09/, "a file the planner is not asked to sort is not named");
  assert.doesNotMatch(sortingLines(["yours-01"]).join("\n"), /already chosen/);
  // A book nobody asked about: teach, unless the learner's words or the file say it is extra.
  assert.match(USES_RULES, /For a whole book given beside lecture files, when neither the learner's words nor the file settle it, give teach, and say in the file's kind that it is a textbook\./);
  // A sheet that asks questions never teaches (the user, 2026-12-24); what only its worked solutions show is offered as a suggestion.
  assert.match(USES_RULES, /a sheet whose job is to ask questions \(.*homework.*a past exam\) does not teach, with worked solutions or without\./);
  assert.match(USES_RULES, /a sheet of problems whose worked solutions explain something: .* Give such a sheet gaps beside problems and solutions/);
});

test("a whole book's answer, said before the course is planned, holds through the planner's sorting", async () => {
  const f = await fixture();
  try {
    const sent: string[] = [];
    const materials = new Materials({
      db: f.study.db,
      sources: f.sources,
      clock: () => f.now.value,
      call: { query: fakeQuery(async () => assert.fail("no sorting call is made for a course without its plan")), tempRoot: f.study.dir },
      routes: { pagesAdded: (s) => void sent.push(`pagesAdded ${s}`), pickForRefine: () => undefined, unpickForRefine: () => undefined, problemFilesChanged: (s) => void sent.push(`problems ${s}`), factsFilesChanged: () => undefined },
    });
    const inbox = new Inbox({ store: f.sources, call: { db: f.study.db, clock: () => f.now.value }, afterDrop: (subject, entries) => materials.afterDrop(subject, entries) });
    // The form that makes a course takes the files before the course exists.
    inbox.add("cd", [
      { name: "lecture.md", read: async () => enc(LECTURE) },
      { name: "book.md", read: async () => enc(`${LECTURE}\n\nA heap keeps its smallest item on top.`) },
      { name: "reader.md", read: async () => enc(EXTRA) },
    ]);
    await inbox.idle();
    await materials.idle();
    const id = (name: string): string => f.sources.forSubject("cd").find((r) => r.fileName === name)?.id ?? "?";
    const [lecture, book, reader] = [id("lecture.md"), id("book.md"), id("reader.md")];
    const row = (source: string) => {
      const r = materialRow(f.study.db, "cd", source);
      return [[...usesInForce(r)], r?.sortedBy ?? null, r?.role ?? null];
    };

    assert.deepEqual(materials.setBookRole("cd", book, "teach"), { ok: true });
    assert.deepEqual(materials.setBookRole("cd", reader, "teach"), { ok: true });
    assert.deepEqual(materials.setBookRole("cd", reader, "gaps"), { ok: true }, "the learner may change the answer before the yes");
    // Each is used for its one use and stays unsorted, so the planner still sorts it.
    assert.deepEqual([row(book), row(reader)], [[["teach"], null, "teach"], [["gaps"], null, "gaps"]]);
    assert.equal(materialRow(f.study.db, "cd", lecture), null, "the other files wait for the planner as before");
    assert.deepEqual([...gapFileIds(f.study.db, "cd")], [reader], "the planner is told the extra reading is gap material");
    assert.deepEqual([...settledRoles(f.study.db, "cd")], [[book, "teach"], [reader, "gaps"]]);
    assert.deepEqual(sent, []);

    // The planner calls the book extra reading and the reader taught from, and a concept is written from a passage of the reader.
    const plan = planFor();
    const first = plan.sections[0]!.concepts[0]!;
    first.passages = [{ source: reader, startsWith: "Interpolation search guesses", about: "a gap the lecture leaves" }];
    materials.planSorted("cd", {
      ...plan,
      files: [
        { source: lecture, kind: "Lecture notes, week 3", uses: ["teach"] },
        { source: book, kind: "Textbook", uses: ["gaps", "problems"] },
        { source: reader, kind: "Further reading", uses: ["teach", "solutions"] },
      ],
    });
    // The learner's word stands, and the planner's other uses are added to it.
    assert.deepEqual([row(lecture), row(book), row(reader)], [
      [["teach"], "app", null],
      [["teach", "problems"], "app", "teach"],
      [["gaps", "solutions"], "app", "gaps"],
    ]);

    // The learner's own choice on Materials later wins, and sets the role to match.
    assert.deepEqual(materials.setUses("cd", [{ id: reader, uses: ["teach"] }]), { ok: true });
    assert.deepEqual(row(reader), [["teach"], "user", "teach"]);
    assert.deepEqual(materials.setUses("cd", [{ id: reader, uses: ["problems"] }]), { ok: true });
    assert.deepEqual(row(reader), [["problems"], "user", null]);
    assert.deepEqual(materials.setBookRole("cd", "yours-99", "teach"), { ok: false, reason: "That file is not one of this course's files." });
  } finally {
    f.dispose();
  }
});

test("removing files before the plan so that a book is the course's only file forgets the book's answer", async () => {
  const f = await fixture();
  try {
    const routes: MaterialsRoutes = { pagesAdded: () => undefined, pickForRefine: () => undefined, unpickForRefine: () => undefined, problemFilesChanged: () => undefined, factsFilesChanged: () => undefined };
    const materials = new Materials({ db: f.study.db, sources: f.sources, routes, clock: () => f.now.value });
    const inbox = new Inbox({ store: f.sources, call: { db: f.study.db, clock: () => f.now.value }, afterDrop: (subject, entries) => materials.afterDrop(subject, entries) });
    inbox.add("cd", [
      { name: "lecture.md", read: async () => enc(LECTURE) },
      { name: "book.md", read: async () => enc(`${LECTURE}\n\nA heap keeps its smallest item on top.`) },
    ]);
    await inbox.idle();
    const id = (name: string): string => f.sources.forSubject("cd").find((r) => r.fileName === name)?.id ?? "?";
    assert.deepEqual(materials.setBookRole("cd", id("book.md"), "gaps"), { ok: true });
    assert.deepEqual(materials.remove("cd", id("lecture.md")), { ok: true });
    // Left as extra reading, the course would have nothing to teach from.
    assert.equal(materialRow(f.study.db, "cd", id("book.md")), null);
    assert.deepEqual([...gapFileIds(f.study.db, "cd")], []);
  } finally {
    f.dispose();
  }
});

test("a file given to a course that has its plan is sorted as any other: its role is not asked", async () => {
  const r = await rig();
  try {
    await r.give({ "lecture.md": LECTURE });
    const id = idOf(r, "lecture.md");
    assert.deepEqual(r.materials.setBookRole("cd", id, "gaps"), { ok: false, reason: "This course is planned already. Choose what the file is used for on its Materials." });
    assert.deepEqual([[...r.uses(id)], materialRow(r.f.study.db, "cd", id)?.role], [["teach"], null]);
  } finally {
    r.f.dispose();
  }
});

test("files changed together are kept together: one plan for what they teach, and none changes when one cannot", async () => {
  const f = await fixture();
  try {
    const sent: string[][] = [];
    const materials = new Materials({
      db: f.study.db,
      sources: f.sources,
      clock: () => f.now.value,
      call: { query: fakeQuery(async () => assert.fail("no file is sorted here")), tempRoot: f.study.dir },
      routes: { pagesAdded: (_s, ids) => void sent.push([...ids]), pickForRefine: () => undefined, unpickForRefine: () => undefined, problemFilesChanged: () => undefined, factsFilesChanged: () => undefined },
    });
    const inbox = new Inbox({ store: f.sources, call: { db: f.study.db, clock: () => f.now.value } });
    inbox.add("cd", [
      { name: "sheet-1.md", read: async () => enc(LECTURE) },
      { name: "sheet-2.md", read: async () => enc(EXTRA) },
    ]);
    await inbox.idle();
    const ids = f.sources.forSubject("cd").filter((r) => r.kind === "yours").map((r) => r.id).slice(0, 2);
    assert.equal(ids.length, 2);
    assert.deepEqual(materials.setUses("cd", ids.map((id) => ({ id, uses: ["problems"] }))), { ok: true });
    sent.length = 0;
    assert.equal(materials.setUses("cd", [{ id: ids[0]!, uses: ["teach"] }, { id: "yours-99", uses: ["teach"] }]).ok, false);
    assert.deepEqual(materialRow(f.study.db, "cd", ids[0]!)?.uses, ["problems"]);
    assert.deepEqual(materials.setUses("cd", ids.map((id) => ({ id, uses: ["teach", "problems"] }))), { ok: true });
    assert.deepEqual(sent, [ids], "the course is planned further once, from both");
    for (const id of ids) assert.deepEqual([materialRow(f.study.db, "cd", id)?.uses, materialRow(f.study.db, "cd", id)?.sortedBy], [["teach", "problems"], "user"]);
  } finally {
    f.dispose();
  }
});
