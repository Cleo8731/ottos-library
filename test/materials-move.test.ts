// The one-time move of Practice's files into the one store (milestone 5b, step 4), on a study record laid out the old way: the
// two folders hold a different yours-01, one file sits in both, a note quotes a course file, and a problem has a figure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { movePracticeFiles } from "../src/core/materials/move-practice-files.ts";
import { materialRow, readableBy, setMaterial } from "../src/core/materials/uses.ts";
import { practiceFilesPath } from "../src/core/notes/paths.ts";
import { bankOfFile, fileSourcesOf, insertFileSource, saveFileProblems, setFigureFile, setFileStatus, setFileTicked, type FileProblem } from "../src/core/practice/files-store.ts";
import { saveBankFigure } from "../src/core/practice/images.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const LECTURE = "# Lecture 3\n\nBinary search halves a sorted range at each step, so it needs the list to be sorted first.";
const EXAM = "Search exam 2024\n\nQuestion 1. How many comparisons does binary search need for 1,000 sorted items?\n\nAnswers\n\n1. 10 comparisons, because 2^10 is at least 1,000.";
const HOMEWORK = "Homework 2\n\nQuestion 1. Look at Figure 1 and say how many comparisons finding the node 7 takes.";
const PAGE = "Binary search, on the web: it compares the target with the middle item of a sorted range.";

const problem = (key: string, statement: string, solution: string | null): FileProblem => ({ key, title: key, summary: "A problem of the file.", statement, solution, needs: [], practises: [], otherWays: [], beyond: null, difficulty: 2, needsFigure: false, ref: { page: null, label: "Question 1" } });

/** A study record as it was before the move: course files in sources/, practice files in sources/practice/files/ with their rows and problems. */
async function oldLayout(): Promise<{ study: TempStudy; course: SourceStore; practice: SourceStore; rows: { exam: number; homework: number; lecture: number } }> {
  const study = tempStudy();
  study.db.exec("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Coding', 'taught', 0, 'now')");
  const course = new SourceStore(study.dir);
  const practice = new SourceStore(study.dir, undefined, practiceFilesPath(study.dir));
  await takeFile(course, "cd", "lecture.md", enc(LECTURE));
  course.add({ text: PAGE, original: enc(PAGE), originalExtension: "html", url: "https://docs.example/bs", title: "Binary search", short: "Search docs", subject: "cd", contentType: "text/html" });
  // The practice folder counts its own ids, so its first file is yours-01 too.
  const exam = (await takeFile(practice, "cd", "Search exam 2024.txt", enc(EXAM))).record.id;
  const homework = (await takeFile(practice, "cd", "Homework 2.txt", enc(HOMEWORK))).record.id;
  const lecture = (await takeFile(practice, "cd", "lecture.md", enc(LECTURE))).record.id;
  assert.deepEqual([exam, homework, lecture], ["yours-01", "yours-02", "yours-03"]);

  const row = (fileId: string, fileName: string): number => insertFileSource(study.db, "cd", { fileId, fileName, title: fileName });
  const rows = { exam: row(exam, "Search exam 2024.txt"), homework: row(homework, "Homework 2.txt"), lecture: row(lecture, "lecture.md") };
  const source = (id: number) => fileSourcesOf(study.db, "cd").find((f) => f.id === id)!;
  saveFileProblems(study.db, "cd", source(rows.exam), [problem("exam-q1", "Question 1. How many comparisons does binary search need for 1,000 sorted items?", "1. 10 comparisons, because 2^10 is at least 1,000.")]);
  setFileStatus(study.db, rows.exam, { status: "read", offers: "Your 2024 search exam, with its answers at the end." });
  const [figure] = saveFileProblems(study.db, "cd", source(rows.homework), [{ ...problem("hw-q1", "Question 1. Look at Figure 1 and say how many comparisons finding the node 7 takes.", null), needsFigure: true }]);
  setFigureFile(study.db, figure!.id, saveBankFigure(study.dir, figure!.id, new Uint8Array([1, 2, 3])));
  setFileStatus(study.db, rows.homework, { status: "read", offers: "Your second homework." });
  // The user had unticked the homework on Practice's yes page.
  setFileTicked(study.db, "cd", rows.homework, false);
  setFileStatus(study.db, rows.lecture, { status: "failed", note: "The call did not work out." });
  // A note of the course quotes the lecture by its id.
  mkdirSync(join(study.dir, "notes"), { recursive: true });
  writeFileSync(join(study.dir, "notes", "cd-01.claims.json"), JSON.stringify({ claims: [{ id: "c1", basis: { kind: "quote", source: "yours-01", quote: "Binary search halves a sorted range" } }] }));
  return { study, course, practice, rows };
}

test("Practice's files move into the one store under new ids, and everything that names them follows", async () => {
  const { study, course, rows } = await oldLayout();
  try {
    const bankBefore = study.db.prepare("SELECT id, key, source_id, statement, solution, figure_file FROM practice_bank ORDER BY id").all();
    assert.deepEqual(movePracticeFiles(study.db, study.dir), { moved: 2, merged: 1 });

    // The course's own files keep their ids, so the note's quote still finds its words.
    assert.equal(course.record("yours-01")?.fileName, "lecture.md");
    assert.ok(course.text("yours-01")?.includes("Binary search halves a sorted range"));
    assert.equal(course.record("web-01")?.short, "Search docs");

    // Each practice file has a new id, its text and its original, and its record says which id it had.
    const files = new Map(fileSourcesOf(study.db, "cd").map((f) => [f.id, f]));
    const exam = files.get(rows.exam)!;
    const homework = files.get(rows.homework)!;
    assert.deepEqual([exam.fileId, homework.fileId], ["yours-02", "yours-03"]);
    assert.equal(course.text(exam.fileId), EXAM);
    assert.deepEqual([...(course.original(exam.fileId) ?? [])], [...enc(EXAM)]);
    assert.deepEqual([course.record(exam.fileId)?.practiceId, course.record(homework.fileId)?.practiceId], ["yours-01", "yours-02"]);
    assert.equal(existsSync(practiceFilesPath(study.dir)), false, "the old folder is gone");

    // The file that sat in both folders is the course's file, which now serves Practice too.
    assert.equal(files.get(rows.lecture)!.fileId, "yours-01");
    assert.equal(course.record("yours-01")?.practiceId, "yours-03");
    assert.equal(course.list().filter((r) => r.kind === "yours").length, 3, "three files, where the two folders held four");

    // The bank is as it was, to the letter: the same rows, the same file rows behind them, the same figure.
    assert.deepEqual(study.db.prepare("SELECT id, key, source_id, statement, solution, figure_file FROM practice_bank ORDER BY id").all(), bankBefore);
    assert.equal(bankOfFile(study.db, "cd", rows.homework)[0]?.figureFile, `sources/practice/bank/${bankOfFile(study.db, "cd", rows.homework)[0]?.id}.jpg`);
    assert.ok(existsSync(join(study.dir, bankOfFile(study.db, "cd", rows.homework)[0]!.figureFile!)));
    assert.deepEqual([exam.status, homework.ticked, files.get(rows.lecture)!.status], ["read", false, "failed"], "where each read stands, and the user's tick, are kept");

    // Each file's uses say what it was given for.
    assert.deepEqual(materialRow(study.db, "cd", exam.fileId)?.uses, ["problems", "solutions"]);
    assert.equal(materialRow(study.db, "cd", exam.fileId)?.kind, "Your 2024 search exam, with its answers at the end.");
    assert.deepEqual(materialRow(study.db, "cd", homework.fileId)?.uses, [], "a file the user had unticked gives no problems to new ladders");
    assert.deepEqual(materialRow(study.db, "cd", "yours-01")?.uses, ["teach", "problems"], "the lecture is still taught from");
    // So no planner or writer of notes reads the exam, though it now sits beside the lecture.
    assert.ok(!readableBy(study.db, "cd", "writer")({ id: exam.fileId, kind: "yours" }));
    assert.ok(readableBy(study.db, "cd", "writer")({ id: "yours-01", kind: "yours" }));

    // It runs once.
    assert.equal(movePracticeFiles(study.db, study.dir), null);
  } finally {
    study.dispose();
  }
});

test("a move that stopped after some files had moved carries on at the next start", async () => {
  const { study, course, practice, rows } = await oldLayout();
  try {
    // The app stopped right after the exam's folder had moved: the study record still names its old id.
    const record = practice.record("yours-01")!;
    const moved = course.adopt(join(practiceFilesPath(study.dir), "yours-01"), record, { practiceId: "yours-01" });
    assert.equal(moved.id, "yours-02");

    assert.deepEqual(movePracticeFiles(study.db, study.dir), { moved: 1, merged: 1 });
    const files = new Map(fileSourcesOf(study.db, "cd").map((f) => [f.id, f]));
    assert.deepEqual([files.get(rows.exam)!.fileId, files.get(rows.homework)!.fileId, files.get(rows.lecture)!.fileId], ["yours-02", "yours-03", "yours-01"]);
    assert.equal(course.text("yours-02"), EXAM);
  } finally {
    study.dispose();
  }
});

test("a study record with no practice files is marked as moved, and a course file's uses are left alone", async () => {
  const study = tempStudy();
  try {
    const course = new SourceStore(study.dir);
    const id = (await takeFile(course, "cd", "lecture.md", enc(LECTURE))).record.id;
    setMaterial(study.db, "cd", id, { uses: ["gaps"], sortedBy: "user" });
    assert.deepEqual(movePracticeFiles(study.db, study.dir), { moved: 0, merged: 0 });
    assert.deepEqual(materialRow(study.db, "cd", id)?.uses, ["gaps"]);
    assert.equal(movePracticeFiles(study.db, study.dir), null);
  } finally {
    study.dispose();
  }
});
