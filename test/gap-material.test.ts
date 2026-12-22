// Gap material: a file dropped on a plan's "Refine the plan" area only fills gaps. It is marked as
// such for good, a refine and a later Plan again use it to find what the plan lacks (and never to
// shape the plan), the writer puts it first only for a concept it added, and the lists show the role.
import { test } from "node:test";
import assert from "node:assert/strict";
import { takeFile } from "../src/core/sources/files.ts";
import { removeOwnSource } from "../src/core/sources/remove.ts";
import { savedPagesOf } from "../src/core/sources/own-pages.ts";
import { migrate, openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { conceptRows, gapFileIds, markGapFiles, planRow, refineFiles } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { join } from "node:path";
import { fixture, firstRun, goodNote, planFor, type Fixture } from "./helpers/librarian-fixture.ts";
import { tempStudyDir } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const course = (f: Fixture, code: string) => coursesView(f.study.db, f.sources).subjects.find((s) => s.code === code)!;
const notesFrom = (id: string, _n: number, prompt: string) => {
  const section = /Prerequisites \(give[^\n]*\n((?:- [^\n]*\n?)+)/.exec(prompt)?.[1] ?? "";
  return goodNote({ prerequisites: [...section.matchAll(/^- (\w+-\d+) /gm)].map((m) => m[1] as string), title: id });
};

const NOTES = "# Search notes\n\nBinary search halves a sorted range at each step, so it needs the list to be sorted.";
const HEAPS = "# Heaps\n\nA heap keeps its smallest item on top, so reading the minimum takes one step.";
const TRIES = "# Tries\n\nA trie stores words letter by letter so that words with the same start share their path.";

type Json = Record<string, unknown>;

/** A file given to the course as gap material and picked for the next refine: it waits for the refine. */
async function dropOnRefine(f: Fixture, subject: string, name: string, text: string): Promise<string> {
  const { record, had } = await takeFile(f.sources, subject, name, enc(text));
  // A file the course already has is not new: giving it again changes nothing.
  if (had) return record.id;
  markGapFiles(f.study.db, subject, [record.id]);
  f.librarian.pickForRefine(subject, [record.id]);
  return record.id;
}

const heaps = (passageSource: string): Json => ({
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
  passages: [{ source: passageSource, startsWith: "A heap keeps its smallest item on top", about: "the heap rule" }],
});

/** The Taught plan as a refine answer, with heaps added from the given file. */
function refineAddingHeaps(passageSource: string): Json {
  const answer = { ...structuredClone(planFor()), whatChanged: "You gave a page on heaps, so a concept was added; the rest stays.", putBack: [], newReferences: [] } as unknown as { sections: { concepts: Json[] }[] } & Json;
  delete answer["references"];
  answer.sections[0]!.concepts.push(heaps(passageSource));
  return answer;
}

/** A Taught subject "cd" with one course file (yours-01), planned and waiting for its yes. */
async function taughtWithCourseFile(behaviour: Parameters<typeof fixture>[0]): Promise<Fixture> {
  const f = await fixture({ note: notesFrom, ...behaviour });
  await takeFile(f.sources, "cd", "notes.md", enc(NOTES));
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  assert.equal(course(f, "cd").stage, "ready");
  return f;
}

const promptsOf = (f: Fixture, starts: string): string[] => f.model.seen.map((s) => s.prompt).filter((p) => p.includes(starts));

test("a file that only fills gaps is gap material for good; a file the plan already read is not, and removing a file forgets its role", async () => {
  const f = await taughtWithCourseFile({ refine: () => refineAddingHeaps("yours-02") });
  try {
    const gap = await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    assert.deepEqual([...gapFileIds(f.study.db, "cd")], [gap]);
    // The same text as the course file, given again: the plan already read it, so it stays course material.
    await dropOnRefine(f, "cd", "notes-again.md", NOTES);
    assert.deepEqual([...gapFileIds(f.study.db, "cd")], [gap]);

    // Removing a file that waits for the refine forgets its role.
    const other = await dropOnRefine(f, "cd", "tries.md", TRIES);
    assert.ok(gapFileIds(f.study.db, "cd").has(other));
    assert.deepEqual(removeOwnSource(f.study.db, f.sources, "cd", other), { ok: true });
    assert.ok(!gapFileIds(f.study.db, "cd").has(other));

    // The refine takes the file; it no longer waits, and it is still gap material.
    assert.deepEqual(f.librarian.refine("cd", "course", "Add heaps."), { ok: true });
    await f.librarian.idle();
    assert.deepEqual(refineFiles(f.study.db, "cd"), []);
    assert.deepEqual([...gapFileIds(f.study.db, "cd")], [gap]);
  } finally {
    f.dispose();
  }
});

test("the lists show the role: the waiting files of a Refine area and the saved pages say which files are for gaps", async () => {
  const f = await taughtWithCourseFile({ refine: () => refineAddingHeaps("yours-02") });
  try {
    const gap = await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    assert.deepEqual(course(f, "cd").refine.files.map((p) => [p.id, p.forGaps]), [[gap, true]]);
    const saved = savedPagesOf(f.sources, "cd", gapFileIds(f.study.db, "cd"));
    assert.deepEqual(saved.map((p) => [p.id, p.fileName, p.forGaps]), [["yours-01", "notes.md", false], [gap, "heaps.md", true]]);
    // After the refine took it, the saved list still marks it.
    f.librarian.refine("cd", "course", "Add heaps.");
    await f.librarian.idle();
    assert.deepEqual(savedPagesOf(f.sources, "cd", gapFileIds(f.study.db, "cd")).map((p) => p.forGaps), [false, true]);
  } finally {
    f.dispose();
  }
});

test("a refine tells the planner the plan stands and the gap files only fill what it lacks; the course files are listed apart", async () => {
  const f = await taughtWithCourseFile({ refine: () => refineAddingHeaps("yours-02") });
  try {
    await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    f.librarian.refine("cd", "course", "Use this page to fill gaps.");
    await f.librarian.idle();
    const prompt = promptsOf(f, "Refine the Coding course plan")[0] ?? "";
    assert.match(prompt, /The new gap files \(read these in full, first\):\n- yours-02 "Heaps"/);
    assert.doesNotMatch(prompt, /The new files \(read these/, "no new file is course material");
    assert.match(prompt, /Gap material\. The learner dropped the gap files on this plan's Refine area[^\n]*The plan stands as it is\./);
    assert.match(prompt, /Do not reorganise, resize or reorder the plan around a gap file, and do not drop a concept because a gap file leaves it out\./);
    assert.match(prompt, /their words win/);
    assert.match(prompt, /earlier files[^\n]*\n- yours-01 "Search notes"/, "the course file the plan was made from is an earlier file");
  } finally {
    f.dispose();
  }
});

test("a refine after the yes tells the planner the course stands and the gap files only find what to add", async () => {
  const f = await taughtWithCourseFile({ more: () => ({ summary: "Heaps are new, so one concept is added.", sections: [{ title: "More", concepts: [heaps("yours-02")] }] }) });
  try {
    f.librarian.approve("cd");
    await f.librarian.idle();
    await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    f.librarian.refine("cd", "course", "Fill in heaps.");
    await f.librarian.idle();
    const prompt = promptsOf(f, "Extend the Coding course")[0] ?? "";
    assert.match(prompt, /The new gap files \(read these in full, first\):\n- yours-02 "Heaps"/);
    assert.match(prompt, /Gap material\. The learner dropped the gap files on this course's Refine area[^\n]*The course stands as it is\./);
    assert.match(prompt, /plan new concepts for that/);
  } finally {
    f.dispose();
  }
});

test("Plan again of a Taught course keeps gap files out of the course material and lists them as gap material", async () => {
  const f = await taughtWithCourseFile({});
  try {
    const gap = await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    f.librarian.planAgain("cd");
    await f.librarian.idle();
    assert.equal(planRow(f.study.db, "cd")?.status, "ready");
    const prompt = promptsOf(f, "Plan the Coding course").at(-1) ?? "";
    const courseAt = prompt.indexOf("The learner gave these files of their own");
    const gapAt = prompt.indexOf("The learner gave these gap files as extra reading");
    assert.ok(courseAt >= 0 && gapAt > courseAt, "the course files come first, then the gap files");
    assert.ok(prompt.indexOf('yours-01 "Search notes"') > courseAt && prompt.indexOf('yours-01 "Search notes"') < gapAt);
    assert.ok(prompt.indexOf(`${gap} "Heaps"`) > gapAt, "the gap file is listed only as gap material");
    assert.match(prompt, /Plan the course from the course material alone/);
    assert.match(prompt, /never leave a concept out because a gap file does not have it/);
    // Planning again reads every file, so none waits for a refine; the role stays.
    assert.deepEqual(refineFiles(f.study.db, "cd"), []);
    assert.deepEqual([...gapFileIds(f.study.db, "cd")], [gap]);
  } finally {
    f.dispose();
  }
});

test("Plan again of an imported course is made from its pages; gap files come after them, and a course with only gap files cannot be planned", async () => {
  const plan = { summary: "Your page teaches one concept.", sections: [{ title: "Search", concepts: [heaps("yours-01")] }], forwardLinks: [], additions: [] };
  const f = await fixture({ note: notesFrom, imported: () => ({ ...plan, sections: [{ title: "Search", concepts: [{ ...heaps("yours-01"), passages: [{ source: "yours-01", startsWith: "Binary search halves", about: "search" }] }] }] }) });
  try {
    await takeFile(f.sources, "sd", "notes.md", enc(NOTES));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    const gap = await dropOnRefine(f, "sd", "heaps.md", HEAPS);
    f.librarian.planAgain("sd");
    await f.librarian.idle();
    const prompt = promptsOf(f, "from the learner's own pages").at(-1) ?? "";
    assert.match(prompt, /Their pages \(the only sources you read\):\n- yours-01 "Search notes"[^\n]*\n[^\n]*\n\n/, "the course pages are listed alone");
    assert.match(prompt, new RegExp(`Their gap files \\([^\\n]*\\n- ${gap} "Heaps"`));
    assert.match(prompt, /A concept that only a gap file teaches is a concept of the course, not a recommended addition/);

    // With no course material left, an imported course has nothing to be made from.
    markGapFiles(f.study.db, "sd", ["yours-01"]);
    f.librarian.planAgain("sd");
    await f.librarian.idle();
    assert.equal(planRow(f.study.db, "sd")?.status, "failed");
    assert.match(planRow(f.study.db, "sd")?.note ?? "", /has none to teach from yet/);
  } finally {
    f.dispose();
  }
});

test("the writer puts a gap file first only for the concept it added; for the others it is a source that fills in what the course files leave out", async () => {
  const f = await taughtWithCourseFile({ refine: () => refineAddingHeaps("yours-02") });
  try {
    await dropOnRefine(f, "cd", "heaps.md", HEAPS);
    f.librarian.refine("cd", "course", "Add heaps from this page.");
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    const noteOf = (key: string): string => conceptRows(f.study.db, "cd").find((r) => r.key === key)?.noteId ?? "";
    const promptFor = (key: string): string => promptsOf(f, `Write the note ${noteOf(key)},`)[0] ?? "";
    const firstPlace = (prompt: string): string => /The user gave these files for this subject[^\n]*\n((?:[^\n]+\n)+)/.exec(prompt)?.[1] ?? "";

    // The concept the gap file added: its passage comes from the file, so the file is first place.
    const added = promptFor("heaps");
    assert.ok(added.length > 0, "the added concept was written");
    assert.match(firstPlace(added), /yours-01/);
    assert.match(firstPlace(added), /yours-02 "Heaps"/);
    assert.doesNotMatch(added, /gave these gap files as extra reading/);

    // Any other concept: the course file stays first, and the gap file is listed apart with its rule.
    const other = promptFor("hash-map");
    assert.match(firstPlace(other), /yours-01/);
    assert.doesNotMatch(firstPlace(other), /yours-02/);
    assert.match(other, /The user gave these gap files as extra reading, to fill what the course material leaves out:\n- yours-02 "Heaps"/);
    assert.match(other, /Gap files do not come first for this note\./);
    assert.match(other, /never in place of it\./);
  } finally {
    f.dispose();
  }
});

test("files that refines took before the role was stored become gap material when the database is brought up to date", () => {
  const { dir, remove } = tempStudyDir();
  const path = join(dir, "study.db");
  try {
    const before = openDbFile(path, MIGRATIONS.filter((m) => m.version < 10));
    before.exec("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Coding', 'taught', 0, 'now')");
    before.prepare("INSERT INTO course_refines (subject_code, target, text, sources, status, requested_at) VALUES ('cd', 'plan', '', ?, 'done', 'now')").run(JSON.stringify(["yours-02"]));
    before.exec("INSERT INTO refine_files (subject_code, source_id) VALUES ('cd', 'yours-03')");
    migrate(before, MIGRATIONS);
    assert.deepEqual([...gapFileIds(before, "cd")].sort(), ["yours-02", "yours-03"]);
    before.close();
  } finally {
    remove();
  }
});
