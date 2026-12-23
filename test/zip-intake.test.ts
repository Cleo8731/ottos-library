// A zip or folder of a whole course's material (the user, 2026-12-06): unpacked with Windows' tar.exe into a temporary folder that is removed
// afterwards, every file the app reads taken as a source of its own with its path in the zip or folder kept, the rest listed as left out; the
// course planners see the paths, and Describe it sees the paths of the files each concept rests on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { folderSource, openFolder, openZip, zipSource } from "../src/core/sources/bundle.ts";
import { Inbox, type TakenFile } from "../src/core/sources/inbox.ts";
import type { PageReader } from "../src/core/sources/page-reader.ts";
import { FOLDER_RULE, ownPagesOf, savedPagesOf, type OwnPage } from "../src/core/sources/own-pages.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { factsRule } from "../src/core/librarian/gap-material.ts";
import { GOALS_RULE } from "../src/core/librarian/concept-rules.ts";
import { SHARED_RULES, importedPrompt, type ImportedInput } from "../src/core/librarian/imported.ts";
import { SIFTING_RULES } from "../src/core/librarian/sifting.ts";
import { plannerPrompt, type PlannerInput } from "../src/core/librarian/planner.ts";
import { describeScope, filePathsOfConcepts } from "../src/core/review/describe-scope.ts";
import { scopeReadPrompt } from "../src/core/review/scope-reader.ts";
import { describeInboxState } from "../src/shared/inbox.ts";
import type { PlanConcept } from "../src/shared/courses.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";
import { zipBytes, type ZipEntry } from "./helpers/zip-file.ts";

const TEXT = (about: string): string => `# ${about}\n\nThis page is about ${about} and it has enough words to be read as a source of its own.\n`;

/** A folder that holds files made from the entries (a name ending in "/" is a folder). */
function writeTree(root: string, entries: readonly ZipEntry[]): void {
  for (const e of entries) {
    if (e.name.endsWith("/")) mkdirSync(join(root, e.name), { recursive: true });
    else {
      mkdirSync(join(root, e.name, ".."), { recursive: true });
      writeFileSync(join(root, e.name), e.data ?? "");
    }
  }
}

/** A temporary place for a test's zips and unpacked folders, removed afterwards. */
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "otto-zip-test-"));
  const temp = join(dir, "unpack");
  mkdirSync(temp);
  const zipAt = (name: string, entries: readonly ZipEntry[]): string => {
    const path = join(dir, name);
    writeFileSync(path, zipBytes(entries));
    return path;
  };
  return { dir, temp, zipAt, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** What a course's zip looks like: four parts, a slide deck the app cannot read, a zip inside it, and the junk a Mac and Windows add. */
const COURSE: ZipEntry[] = [
  { name: "Course/" },
  { name: "Course/Part 2/" },
  { name: "Course/Part 2/lecture-b.md", data: TEXT("the second lecture") },
  { name: "Course/Part 1/lecture-a.txt", data: TEXT("the first lecture") },
  { name: "Course/Part 1/slides.key", data: "not readable" },
  { name: "Course/Part 3/Week 10/ten.html", data: "<html><head><title>Week ten</title></head><body><p>Week ten is the tenth week of the third part of the course.</p></body></html>" },
  { name: "Course/Part 3/Week 2/two.md", data: TEXT("week two") },
  { name: "Course/Part 4/exam-topics.md", data: TEXT("the exam topics") },
  { name: "Course/Part 4/older.zip", data: "pretend zip" },
  { name: "Course/Part 4/Thumbs.db", data: "junk" },
  { name: "Course/.DS_Store", data: "junk" },
  { name: "__MACOSX/Course/._lecture-a.txt", data: "junk" },
  { name: "__MACOSX/Course/Part 1/._slides.key", data: "junk" },
];

test("a zip is unpacked: the readable files come out in the zip's own order with their paths, and everything else is left out with a reason", async () => {
  const t = scratch();
  try {
    const opened = await openZip(t.zipAt("Biology.zip", COURSE), { tempRoot: t.temp });
    // The zip's own name is the top, because its one top folder ("Course") has another name.
    assert.deepEqual(
      opened.files.map((f) => f.path),
      [
        "Biology/Course/Part 2/lecture-b.md",
        "Biology/Course/Part 1/lecture-a.txt",
        "Biology/Course/Part 3/Week 10/ten.html",
        "Biology/Course/Part 3/Week 2/two.md",
        "Biology/Course/Part 4/exam-topics.md",
      ],
      "the order the zip holds them in, not sorted",
    );
    assert.deepEqual(opened.files.map((f) => f.name), ["lecture-b.md", "lecture-a.txt", "ten.html", "two.md", "exam-topics.md"]);
    assert.match(new TextDecoder().decode(await opened.files[0]?.read()), /the second lecture/);
    const left = Object.fromEntries(opened.skipped.map((s) => [s.path, s.reason]));
    assert.match(left["Biology/Course/Part 1/slides.key"] ?? "", /not a kind of file the app reads/);
    assert.match(left["Biology/Course/Part 4/older.zip"] ?? "", /zip inside a zip/);
    assert.match(left["Biology/Course/Part 4/Thumbs.db"] ?? "", /hidden or system file/);
    assert.match(left["Biology/Course/.DS_Store"] ?? "", /hidden or system file/);
    assert.match(left["Biology/__MACOSX/"] ?? "", /hidden or system folder \(2 files in it\)/, "a hidden folder is one line, however many files it holds");
    assert.equal(opened.skipped.length, 5);
    assert.deepEqual(opened.notes, []);
    // The unpacked files are there until the inbox is done with them, and gone after.
    assert.ok(readdirSync(t.temp).length > 0);
    await opened.cleanup();
    assert.deepEqual(readdirSync(t.temp), []);
    await opened.cleanup();
  } finally {
    t.remove();
  }
});

test("a zip whose one top folder has the zip's own name does not repeat it, and a Mac's __MACOSX folder beside it does not count as a second top folder", async () => {
  const t = scratch();
  try {
    const opened = await openZip(t.zipAt("Course.zip", COURSE), { tempRoot: t.temp });
    assert.equal(opened.files[0]?.path, "Course/Part 2/lecture-b.md");
    assert.ok(opened.skipped.some((s) => s.path === "__MACOSX/"));
    await opened.cleanup();
    // Files at the zip's top have the zip's name put before them.
    const flat = await openZip(t.zipAt("Notes.zip", [{ name: "one.md", data: TEXT("one") }, { name: "Part 1/two.md", data: TEXT("two") }]), { tempRoot: t.temp });
    assert.deepEqual(flat.files.map((f) => f.path), ["Notes/one.md", "Notes/Part 1/two.md"]);
    await flat.cleanup();
  } finally {
    t.remove();
  }
});

test("a zip with a name Windows' tar cannot read still gives the rest, and says so", async () => {
  const t = scratch();
  try {
    const opened = await openZip(t.zipAt("Mixed.zip", [{ name: "Part 1/plain.md", data: TEXT("plain") }, { name: "Part 1/日本語.md", data: TEXT("japanese") }, { name: "Part 1/café.md", data: TEXT("cafe") }]), { tempRoot: t.temp });
    const names = opened.files.map((f) => f.name);
    assert.ok(names.includes("plain.md"), "the files with ordinary names are taken");
    // On a computer whose code page holds the characters nothing is lost; on others the note says what happened.
    if (!names.includes("日本語.md")) assert.match(opened.notes.join(" "), /name that Windows' unpacking program cannot read/);
    await opened.cleanup();
    assert.deepEqual(readdirSync(t.temp), []);
  } finally {
    t.remove();
  }
});

test("a file that is not a zip is refused with the reason, and no temporary folder is left", async () => {
  const t = scratch();
  try {
    const bad = join(t.dir, "broken.zip");
    writeFileSync(bad, "this is not a zip file at all");
    await assert.rejects(() => openZip(bad, { tempRoot: t.temp }), /could not be opened as a zip/);
    assert.deepEqual(readdirSync(t.temp), []);
    await assert.rejects(() => openZip(join(t.dir, "missing.zip"), { tempRoot: t.temp }), /could not be opened as a zip/);
    assert.deepEqual(readdirSync(t.temp), []);
  } finally {
    t.remove();
  }
});

test("the guard against a hung unpack stops it and says so, and the temporary folder is still removed", async () => {
  const t = scratch();
  try {
    // One millisecond is shorter than starting the program, so tar is stopped before it unpacks anything.
    const opened = await openZip(t.zipAt("Slow.zip", COURSE), { tempRoot: t.temp, timeoutMs: 1 });
    assert.match(opened.notes.join(" "), /Unpacking took more than 1 second, so it was stopped/);
    await opened.cleanup();
    assert.deepEqual(readdirSync(t.temp), []);
  } finally {
    t.remove();
  }
});

test("a folder is read where it stands: files in name order with numbers as numbers, the same left-out rules, its own name at the top", async () => {
  const t = scratch();
  try {
    const root = join(t.dir, "Algorithms");
    writeTree(root, COURSE.filter((e) => !e.name.startsWith("__MACOSX")).map((e) => ({ ...e, name: e.name.replace(/^Course\//, "") })).filter((e) => e.name !== ""));
    writeTree(root, [{ name: "__MACOSX/._junk", data: "x" }]);
    const opened = await openFolder(root);
    assert.deepEqual(opened.files.map((f) => f.path), [
      "Algorithms/Part 1/lecture-a.txt",
      "Algorithms/Part 2/lecture-b.md",
      "Algorithms/Part 3/Week 2/two.md",
      "Algorithms/Part 3/Week 10/ten.html",
      "Algorithms/Part 4/exam-topics.md",
    ]);
    const left = Object.fromEntries(opened.skipped.map((s) => [s.path, s.reason]));
    assert.match(left["Algorithms/Part 1/slides.key"] ?? "", /not a kind of file/);
    assert.match(left["Algorithms/Part 4/older.zip"] ?? "", /zip inside a zip or folder/);
    assert.match(left["Algorithms/__MACOSX/"] ?? "", /hidden or system folder/);
    assert.equal(existsSync(join(root, "Part 1", "lecture-a.txt")), true, "nothing is copied or moved");
    await opened.cleanup();
    assert.equal(existsSync(join(root, "Part 1", "lecture-a.txt")), true, "a folder is never removed");
  } finally {
    t.remove();
  }
});

// ---- Through the inbox ------------------------------------------------------------------------------------------------------------

async function pdfOf(pages: (string | null)[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = doc.addPage([420, 300]);
    if (text !== null) page.drawText(text, { x: 24, y: 220, size: 13, font });
    else page.drawRectangle({ x: 40, y: 60, width: 160, height: 90 });
  }
  return doc.save();
}

/** A fake reader of scanned pages. */
const reader: PageReader = { read: async (request) => new Map(request.pages.map((p) => [p, { text: `Scanned page ${p} of ${request.fileName}, read out in words for the study notes.`, shown: false }])) };

test("a dropped zip, a dropped folder and a file dropped alone are taken through the same path: paths are kept (null for the single file), the left-out list is on the zip's row, and the zip's temporary folder is gone", async () => {
  const t = scratch();
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir, () => new Date("2026-12-06T10:00:00Z"));
    const scan = await pdfOf([null, null]);
    const typed = await pdfOf(["Binary search halves the range at every step of the search."]);
    const zip = t.zipAt("Biology.zip", [...COURSE, { name: "Course/Part 4/scanned-past-paper.pdf", data: scan }, { name: "Course/Part 4/typed.pdf", data: typed }]);
    const folder = join(t.dir, "Extras");
    writeTree(folder, [{ name: "Week 1/extra.md", data: TEXT("an extra") }, { name: "Week 1/chart.png", data: "png" }]);
    const hook: { subject: string; taken: TakenFile[] }[] = [];
    const states: string[] = [];
    const inbox = new Inbox({
      store,
      call: { db: study.db, tempRoot: study.dir },
      pageReader: reader,
      onChange: () => states.push(inbox.items().map((i) => describeInboxState(i.state)).join(" | ")),
      afterDrop: (subject, entries) => void hook.push({ subject, taken: entries.flatMap((e) => e.taken) }),
    });
    inbox.addDrop("bi", [
      { type: "bundle", bundle: zipSource(zip, { tempRoot: t.temp }) },
      { type: "bundle", bundle: folderSource(folder) },
      { type: "file", file: { name: "alone.md", read: async () => new TextEncoder().encode(TEXT("a file dropped alone")) } },
    ]);
    await inbox.idle();

    const items = inbox.items();
    // The zip's row, its files right under it, then the folder's row and its file, then the single file.
    assert.deepEqual(items.map((i) => [i.name, i.path, i.bundle === null ? null : items.find((r) => r.id === i.bundle)?.name]), [
      ["Biology.zip", null, null],
      ["lecture-b.md", "Biology/Course/Part 2/lecture-b.md", "Biology.zip"],
      ["lecture-a.txt", "Biology/Course/Part 1/lecture-a.txt", "Biology.zip"],
      ["ten.html", "Biology/Course/Part 3/Week 10/ten.html", "Biology.zip"],
      ["two.md", "Biology/Course/Part 3/Week 2/two.md", "Biology.zip"],
      ["exam-topics.md", "Biology/Course/Part 4/exam-topics.md", "Biology.zip"],
      ["scanned-past-paper.pdf", "Biology/Course/Part 4/scanned-past-paper.pdf", "Biology.zip"],
      ["typed.pdf", "Biology/Course/Part 4/typed.pdf", "Biology.zip"],
      ["Extras", null, null],
      ["extra.md", "Extras/Week 1/extra.md", "Extras"],
      ["alone.md", null, null],
    ]);
    const row = items[0]?.state;
    assert.equal(row?.kind, "unpacked");
    if (row?.kind !== "unpacked") return;
    assert.deepEqual([row.what, row.found, row.taken, row.refused], ["zip", 7, 7, 0]);
    assert.equal(row.skipped.length, 5);
    assert.equal(describeInboxState(row), "7 files taken, 5 left out");
    const folderRow = items[8]?.state;
    assert.equal(folderRow?.kind === "unpacked" ? folderRow.skipped.map((s) => s.path).join() : "", "Extras/Week 1/chart.png");

    // Every source keeps its path; the file dropped alone has none. A scanned PDF went through the page reader like any other.
    const records = store.list();
    assert.equal(records.length, 9);
    assert.deepEqual(records.map((r) => [r.fileName, r.path ?? null]), [
      ["lecture-b.md", "Biology/Course/Part 2/lecture-b.md"],
      ["lecture-a.txt", "Biology/Course/Part 1/lecture-a.txt"],
      ["ten.html", "Biology/Course/Part 3/Week 10/ten.html"],
      ["two.md", "Biology/Course/Part 3/Week 2/two.md"],
      ["exam-topics.md", "Biology/Course/Part 4/exam-topics.md"],
      ["scanned-past-paper.pdf", "Biology/Course/Part 4/scanned-past-paper.pdf"],
      ["typed.pdf", "Biology/Course/Part 4/typed.pdf"],
      ["extra.md", "Extras/Week 1/extra.md"],
      ["alone.md", null],
    ]);
    assert.match(store.text("yours-06") ?? "", /Scanned page 1 of scanned-past-paper\.pdf/);
    assert.equal(hook.length, 1, "the hook is called once for the whole drop");
    assert.equal(hook[0]?.taken.length, 9);
    assert.ok(states.some((s) => s.startsWith("Opening the zip")), "the zip shows it is being opened");
    assert.ok(states.some((s) => s.startsWith("Taking 7 files from the zip")));

    assert.deepEqual(readdirSync(t.temp), [], "the zip's temporary folder is removed");
    // The saved pages and the planner's pages carry the paths too, null for the file given alone.
    assert.deepEqual(savedPagesOf(store, "bi").map((p) => p.path).slice(-2), ["Extras/Week 1/extra.md", null]);
    assert.deepEqual(ownPagesOf(store, "bi").map((p) => p.path).slice(-2), ["Extras/Week 1/extra.md", null]);

    inbox.clearFinished("bi");
    assert.deepEqual(inbox.items(), []);
  } finally {
    study.dispose();
    t.remove();
  }
});

test("a zip that cannot be opened is one refused row with the reason, and the files dropped with it are still taken", async () => {
  const t = scratch();
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const bad = join(t.dir, "broken.zip");
    writeFileSync(bad, "not a zip");
    const inbox = new Inbox({ store, call: { db: study.db } });
    inbox.addDrop("cd", [
      { type: "bundle", bundle: zipSource(bad, { tempRoot: t.temp }) },
      { type: "file", file: { name: "ok.md", read: async () => new TextEncoder().encode(TEXT("fine")) } },
    ]);
    await inbox.idle();
    assert.deepEqual(inbox.items().map((i) => i.state.kind), ["refused", "taken"]);
    assert.match(describeInboxState(inbox.items()[0]!.state), /"broken\.zip" could not be opened as a zip/);
    assert.deepEqual(readdirSync(t.temp), []);
  } finally {
    study.dispose();
    t.remove();
  }
});

test("the same file given again inside a zip tells its source where it sits; a source with no path reads as null", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const first = await takeFile(store, "cd", "one.md", new TextEncoder().encode(TEXT("one")));
    assert.equal(first.record.path, undefined);
    assert.equal(ownPagesOf(store, "cd")[0]?.path, null, "a source saved before paths existed has no path");
    const again = await takeFile(store, "cd", "one.md", new TextEncoder().encode(TEXT("one")), {}, "Course/Part 1/one.md");
    assert.equal(again.duplicate, true);
    assert.equal(store.record(first.record.id)?.path, "Course/Part 1/one.md");
    // A path already there is kept.
    await takeFile(store, "cd", "one.md", new TextEncoder().encode(TEXT("one")), {}, "Other/one.md");
    assert.equal(store.record(first.record.id)?.path, "Course/Part 1/one.md");

    const loose = await takeFile(store, "cd", "two.md", new TextEncoder().encode(TEXT("two")));
    const bundled = await takeFile(store, "bi", "copy.md", new TextEncoder().encode(TEXT("two")), {}, "Plants/copy.md");
    assert.equal(bundled.record.id, loose.record.id);
    assert.equal(bundled.record.fileName, "two.md");
    assert.equal(store.record(loose.record.id, "cd")?.path, "Plants/copy.md");
  } finally {
    study.dispose();
  }
});

// ---- What the planners and Describe it are told ----------------------------------------------------------------------------------

const page = (id: string, path: string | null): OwnPage => ({ id, short: id.toUpperCase(), title: id.toUpperCase(), path, characters: 1200, pages: null, headings: "", forGaps: false });

function importedInput(pages: OwnPage[]): ImportedInput {
  return {
    learner: { aboutMe: "A student.", toward: "", subjects: [] } as unknown as ImportedInput["learner"],
    subject: { code: "bi", name: "Biology", mode: "course" } as ImportedInput["subject"],
    index: [],
    pages,
    size: { min: 1, max: 150 },
  };
}

test("the course planner's prompt gives each page's file path and says the folders may shape the sections without binding them; with no paths it says nothing about folders", () => {
  const withPaths = importedPrompt(importedInput([page("yours-01", "Biology/Part 4/Week 2/lecture.pdf"), page("yours-02", null)]));
  assert.match(withPaths, /- yours-01 "YOURS-01", file path "Biology\/Part 4\/Week 2\/lecture\.pdf" \(1,200 characters\)/);
  assert.match(withPaths, /- yours-02 "YOURS-02" \(1,200 characters\)/, "a file given alone has no path in its line");
  assert.ok(withPaths.includes(FOLDER_RULE));
  assert.match(FOLDER_RULE, /a part, a unit or a week is often a section/);
  assert.match(FOLDER_RULE, /you are not bound by them/);
  const none = importedPrompt(importedInput([page("yours-01", null)]));
  assert.ok(!none.includes(FOLDER_RULE));
  assert.ok(!none.includes("file path"));
  // The planner of a taught course that was given files sees the same.
  const taught = plannerPrompt({ learner: { aboutMe: "x" }, subject: { code: "cd", name: "Coding", mode: "taught" }, index: [], size: { min: 1, max: 150 }, ownPages: [page("yours-01", "Course/Part 1/a.md")] } as unknown as PlannerInput);
  assert.match(taught, /file path "Course\/Part 1\/a\.md"/);
  assert.ok(taught.includes(FOLDER_RULE));
});

test("a course's first plan is built on its syllabus: the file is listed apart from the pages to teach from, with the rule that its topics and order shape the plan", () => {
  const lecture = page("yours-01", null);
  const syllabus: OwnPage = { ...page("yours-02", null), facts: true };
  // A course made from the learner's pages: a topic nobody teaches is offered as a recommended addition.
  const first = importedPrompt(importedInput([lecture, syllabus]));
  assert.match(first, /Their pages \(the only sources you read\):\n- yours-01 "YOURS-01" \(1,200 characters\)\n\n/, "the syllabus is not among the pages to teach from");
  assert.match(first, /These files hold facts about the learner's course itself \(read them first, for the course's topics and their order\):\n- yours-02 /);
  assert.ok(first.includes(factsRule(false)));
  assert.match(factsRule(false), /no concept comes from it, and a concept's passages never name it/);
  assert.match(factsRule(false), /cover every topic it lists, put the sections in its order/);
  assert.match(factsRule(false), /give its main concepts as recommended additions/);
  // The rule is given too while a file waits to be sorted, since it may be a syllabus; with neither, it is left out.
  assert.ok(importedPrompt({ ...importedInput([lecture]), sortFiles: ["yours-01"] }).includes(factsRule(false)));
  assert.ok(!importedPrompt(importedInput([lecture])).includes("Course facts."));
  // A plan that has had its yes only grows: pages added later are read on their own, and a syllabus among them is one of them.
  const later = importedPrompt({ ...importedInput([lecture, syllabus]), soFar: { concepts: [], leftOut: [] } });
  assert.ok(!later.includes("Course facts."));
  assert.match(later, /The new pages \(read these\):\n- yours-01 [^\n]*\n- yours-02 /);

  // A course the app teaches plans such a topic from the web.
  const taught = plannerPrompt({ learner: { aboutMe: "x" }, subject: { code: "cd", name: "Coding", mode: "taught" }, index: [], size: { min: 1, max: 150 }, ownPages: [lecture, syllabus] } as unknown as PlannerInput);
  assert.match(taught, /read them before you search the web\):\n- yours-01 "YOURS-01" \(1,200 characters\)\n\n/);
  assert.match(taught, /These files hold facts about the learner's course itself[^\n]*\n- yours-02 /);
  assert.ok(taught.includes(factsRule(true)));
  assert.match(factsRule(true), /is planned from the web, like any other/);
});

test("words about part of a course made from the user's pages do not shrink the course: every idea is planned, at a depth their words set", () => {
  const base = importedInput([page("yours-01", "Finance/Part 4/lecture.pdf")]);
  const prompt = importedPrompt({ ...base, subject: { ...base.subject, purpose: "The final only tests Part 4, and I want to pass it." } });
  assert.match(prompt, /What the learner wants from this course, in their own words:\nThe final only tests Part 4, and I want to pass it\./);
  assert.match(prompt, /These words decide how deep each idea goes and what is stressed\. They leave nothing out: plan the whole of what the pages teach/);
  assert.match(SHARED_RULES, /do not make the rest padding and do not shrink the course: plan every idea the pages teach/);
  assert.ok(SHARED_RULES.includes(GOALS_RULE), "how the learner's words set the depths is the same rule in every planner");
  // A class the learner takes now is a fact beside those words: only there are its homework and exams theirs to do.
  assert.ok(!prompt.includes("in a class now"));
  const inClass = importedInput([page("yours-01", "Finance/Part 4/lecture.pdf")]);
  assert.match(importedPrompt({ ...inClass, subject: { ...inClass.subject, inClass: true } }), /taking this course in a class now, so its homework and exams are work they have to do there/);
  assert.match(SIFTING_RULES, /Padding is a kind of passage, never a matter of scope/);
});

/** A subject "bi" with an approved plan of two sections; each concept rests on the saved sources named by `passages`. */
function biologyCourse(study: ReturnType<typeof tempStudy>, store: SourceStore, passages: Record<string, string[]>): void {
  const db = study.db;
  db.prepare("INSERT INTO learner (id, about_me, created_at) VALUES (1, 'me', '2026-11-01T00:00:00Z')").run();
  db.prepare("INSERT INTO subjects (code, name, mode, position, rank, priority, created_at) VALUES ('bi', 'Biology', 'course', 1, 1, 'medium', '2026-11-01T00:00:00Z')").run();
  const concept = (key: string, title: string): PlanConcept => ({
    key,
    title,
    idea: `${title} is one idea.`,
    terms: [title],
    kind: "idea",
    depth: "Understand",
    depthReason: "x",
    prerequisites: [],
    kindOf: null,
    existingNote: null,
    passages: (passages[key] ?? []).map((source) => ({ source, startsWith: "This page", about: "where it is taught" })),
  });
  const sections = [
    { title: "Cells", concepts: [concept("cell-wall", "The cell wall"), concept("nucleus", "The nucleus")] },
    { title: "Genes", concepts: [concept("dna", "DNA")] },
  ];
  db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits) VALUES ('bi', 'approved', ?, '{}')").run(JSON.stringify({ summary: "s", references: [], forwardLinks: [], sections }));
  let position = 0;
  for (const s of sections) {
    for (const c of s.concepts) {
      position += 1;
      db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('bi', ?, ?, ?, ?, 'Apply', 'x', ?, 'shell', '2026-11-02T00:00:00Z')").run(c.key, `bi-0${position}`, position, c.title, JSON.stringify(c));
    }
  }
  void store;
}

test("Describe it gives each concept the paths of the files its passages come from, so 'only Part 4' can match them; nothing is saved by the call", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const drop = async (name: string, path: string | null) => (await takeFile(store, "bi", name, new TextEncoder().encode(TEXT(name)), {}, path)).record.id;
    const part1 = await drop("cells.md", "Biology/Part 1/cells.md");
    const part4a = await drop("nucleus.md", "Biology/Part 4/Week 1/nucleus.md");
    const part4b = await drop("dna.md", "Biology/Part 4/Week 2/dna.md");
    const alone = await drop("alone.md", null);
    biologyCourse(study, store, { "cell-wall": [part1, alone], nucleus: [part4a, part4a], dna: [part4b, part4a] });

    const paths = filePathsOfConcepts(study.db, store, "bi");
    assert.deepEqual(Object.fromEntries(paths), {
      "cell-wall": ["Biology/Part 1/cells.md"],
      nucleus: ["Biology/Part 4/Week 1/nucleus.md"],
      dna: ["Biology/Part 4/Week 2/dna.md", "Biology/Part 4/Week 1/nucleus.md"],
    });

    const model = fakeQuery(async (ctx) => {
      await ctx.callTool({ summary: "Your test covers Part 4 of the course.", sections: [], concepts: ["nucleus", "dna"], leftOut: [], onlyExplained: [], notInCourse: [] });
      return [resultOk()];
    });
    const before = (study.db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get() as { n: number }).n;
    const result = await describeScope({ db: study.db, sources: store, call: { query: model } }, { subject: "bi", text: "Only Part 4 is on the test", file: null });
    assert.ok(result.ok);
    // DNA is the only concept of its section, so the ticks say the section whole (the way the tick boxes read).
    assert.deepEqual(result.scope, { kind: "part", sections: ["Genes"], ticked: ["nucleus"], unticked: [] });
    const prompt = model.seen[0]?.prompt ?? "";
    assert.match(prompt, /- cell-wall: The cell wall\. The cell wall is one idea\. Files: "Biology\/Part 1\/cells\.md"\n/);
    assert.match(prompt, /- nucleus: The nucleus\. .* Files: "Biology\/Part 4\/Week 1\/nucleus\.md"\n/);
    assert.match(prompt, /- dna: DNA\. .* Files: "Biology\/Part 4\/Week 2\/dna\.md", "Biology\/Part 4\/Week 1\/nucleus\.md"\n/);
    assert.match(prompt, /Only Part 4 is on the test/);
    assert.equal((study.db.prepare("SELECT COUNT(*) AS n FROM goal_subjects").get() as { n: number }).n, before, "nothing was saved");
    assert.match(model.seen[0]?.options.systemPrompt?.toString() ?? "", /tick the concepts whose files are in it/);

    // Without the saved sources, or for a concept with no file path, the line has no Files part.
    const plain = scopeReadPrompt({ subject: { code: "bi", name: "Biology" }, sections: [{ title: "S", concepts: [{ key: "k", title: "K", idea: "An idea." }] }], explained: [], description: "x", file: null });
    assert.ok(!plain.includes("Files:"));
  } finally {
    study.dispose();
  }
});
