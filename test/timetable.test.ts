// A course's timetable (milestone 5b, step 6): it is read from the course's files of course facts once the plan has its yes, no
// date of a file is used before the user says the files are their own class's, an exam becomes a practice schedule or is linked to one (never
// a second one), and what the user did stays through a later read. In a course learned in class a topic's notes start once the
// class has covered the topic; "Start now" and "Covered through here" say where the class really is. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { classWaits, startClassNotes, startedEarly } from "../src/core/librarian/in-class.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { setMaterial } from "../src/core/materials/uses.ts";
import { addGoal, finishGoal, removeGoal, updateGoal } from "../src/core/review/goals.ts";
import { readGoals } from "../src/core/review/inputs.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { shiftForMark, type PacedTopic } from "../src/core/timetable/pace.ts";
import { timetableReadProblems, type TimetableReadAnswer } from "../src/core/timetable/read.ts";
import { entriesOf, timetableOf } from "../src/core/timetable/store.ts";
import { examScheduleName, Timetables } from "../src/core/timetable/timetables.ts";
import { timetableNeeds, timetableView } from "../src/core/timetable/view.ts";
import { addDays, type TimetableView } from "../src/shared/timetable.ts";
import { fakeQuery, resultError, resultOk, type FakeQuery, type ScriptContext } from "./helpers/fake-query.ts";
import { fixture, firstRun, type Fixture } from "./helpers/librarian-fixture.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const SYLLABUS = "Algorithms, autumn term\n\nWeek 1: hash maps. Week 2: binary search. Week 3: two pointers.\nMidterm on 14 December, covering the Basics. Final exam in exam week.";

type Topic = TimetableReadAnswer["topics"][number];
type Exam = TimetableReadAnswer["exams"][number];

interface Rig {
  f: Fixture;
  timetables: Timetables;
  reader: FakeQuery;
  today: string;
  /** The id of the syllabus the course has. */
  syllabus: string;
  /** What the fake reader answers next; "error" for a call that goes wrong. */
  answer: { value: TimetableReadAnswer | "error" };
  /** The notes the class's pace started, in the order it reported them. */
  started: string[];
  view(): TimetableView;
  /** Gives the course one more file of course facts and waits for the read it starts. */
  giveFacts(name: string, text: string): Promise<string>;
}

const topic = (source: string, title: string, over: Partial<Topic> = {}): Topic => ({ title, when: "", date: null, dateEnd: null, week: null, source, passage: `${title}.`, concepts: [], ...over });
const exam = (source: string, title: string, over: Partial<Exam> = {}): Exam => ({ title, when: "", date: null, dateEnd: null, week: null, source, passage: `${title}.`, covers: "", coverage: "unknown", sections: [], concepts: [], leftOut: [], ...over });

/** Saves a file of course facts for "cd". */
function addFacts(f: Fixture, name: string, text: string): string {
  const id = f.sources.add({ kind: "yours", text, original: enc(text), originalExtension: "md", url: "", fileName: name, title: name, short: name, subject: "cd", contentType: "text/markdown" }).record.id;
  setMaterial(f.study.db, "cd", id, { uses: ["facts"], kind: "Syllabus", sortedBy: "app" });
  return id;
}

/** The course "cd" with its plan confirmed and a syllabus, and a Timetables whose reader answers as `answer` says. */
async function rig(first?: (syllabus: string, today: string) => TimetableReadAnswer): Promise<Rig> {
  const f = await fixture();
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  f.librarian.approve("cd");
  await f.librarian.idle();
  const today = studyDayOf(f.now.value);
  const syllabus = addFacts(f, "syllabus.md", SYLLABUS);
  const answer: Rig["answer"] = {
    value:
      first?.(syllabus, today) ??
      ({
        topics: [
          topic(syllabus, "Hash maps", { when: "9 November", date: addDays(today, -7), concepts: ["hash-map"] }),
          topic(syllabus, "Binary search", { when: "16 to 20 November", date: today, dateEnd: addDays(today, 4), concepts: ["binary-search"] }),
          topic(syllabus, "Two pointers", { when: "Week 3", week: 3, concepts: ["two-pointers"] }),
        ],
        exams: [
          exam(syllabus, "Midterm", { when: "14 December", date: addDays(today, 20), covers: "The Basics", coverage: "part", sections: ["Basics"] }),
          exam(syllabus, "Final exam", { when: "Exam week" }),
        ],
      } satisfies TimetableReadAnswer),
  };
  const reader = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    assert.ok(((ctx.options as Options).allowedTools ?? []).some((t) => t.endsWith("give_timetable")));
    if (answer.value === "error") return [resultError("something odd")];
    const reply = await ctx.callTool(answer.value);
    assert.ok(!reply.isError, reply.text);
    return [resultOk()];
  });
  const started: string[] = [];
  const timetables = new Timetables({ db: f.study.db, sources: f.sources, clock: () => f.now.value, call: { query: reader, tempRoot: f.study.dir }, onConceptsStarted: (ids) => void started.push(...ids),
    // The app hands this to Practice, which also reads and plans; here only what the user prepares for is saved.
    makeSchedule: (fields, scopes) => {
      try {
        return { ok: true, goalId: addGoal(f.study.db, { ...fields, scopes }, () => f.now.value) };
      } catch (e) {
        return { ok: false, reason: (e as Error).message };
      }
    },
  });
  return {
    f,
    timetables,
    reader,
    today,
    syllabus,
    answer,
    started,
    view: () => timetableView({ db: f.study.db, sources: f.sources, reading: (s) => timetables.reading(s) }, "cd", today)!,
    async giveFacts(name, text) {
      const id = addFacts(f, name, text);
      timetables.sync("cd");
      await timetables.idle();
      return id;
    },
  };
}

/** A rig whose timetable is read, and confirmed as the user's own class's. */
async function readRig(first?: (syllabus: string, today: string) => TimetableReadAnswer): Promise<Rig> {
  const r = await rig(first);
  r.timetables.sync("cd");
  await r.timetables.idle();
  assert.deepEqual(r.timetables.answerOwn("cd", true), { ok: true });
  return r;
}

const needs = (r: Rig) => timetableNeeds(r.f.study.db, "cd", r.today);
const examOf = (r: Rig, title: string) => r.view().exams.find((e) => e.title === title)!;
const goalsOf = (r: Rig) => readGoals(r.f.study.db).filter((g) => g.subjects.includes("cd"));

test("the timetable is read in one call once the plan is confirmed, and no date is used before the user's word", async () => {
  const r = await rig();
  try {
    assert.equal(r.view().stage, "made", "a confirmed course with a syllabus has a timetable to read");
    r.timetables.sync("cd");
    assert.equal(r.timetables.reading("cd"), true);
    await r.timetables.idle();
    assert.equal(r.reader.seen.length, 1);
    const prompt = r.reader.seen[0]?.prompt ?? "";
    assert.match(prompt, /THE FILES \(1\)/);
    assert.match(prompt, new RegExp(`=== ${r.syllabus} "syllabus\\.md"[\\s\\S]*Midterm on 14 December`));
    assert.match(prompt, /THE COURSE PLAN[\s\S]*Section: Basics[\s\S]*- binary-search: Binary search\./);
    assert.doesNotMatch(prompt, /THE TIMETABLE AS IT IS NOW/);
    assert.equal((r.f.study.db.prepare("SELECT job FROM model_calls ORDER BY id DESC LIMIT 1").get() as { job: string }).job, "timetable_reader");

    // The same files are not read twice.
    r.timetables.sync("cd");
    await r.timetables.idle();
    assert.equal(r.reader.seen.length, 1);

    const before = r.view();
    assert.deepEqual([before.askOwn, before.own, before.reading, before.failure], [true, null, false, null]);
    assert.deepEqual(before.topics.map((t) => [t.title, t.date, t.file]), [["Hash maps", addDays(r.today, -7), "syllabus.md"], ["Binary search", r.today, "syllabus.md"], ["Two pointers", null, "syllabus.md"]]);
    assert.deepEqual(before.exams.map((e) => [e.title, e.state, e.wouldCover]), [["Midterm", "ask", "Basics"], ["Final exam", "later", "The whole course"]], "one exam is asked about at a time");
    // An exam is asked about only once the timetable itself is confirmed.
    assert.deepEqual(needs(r), { confirm: true, exams: 0, dates: 0, failure: null });
    assert.deepEqual(coursesView(r.f.study.db, r.f.sources).subjects.find((s) => s.code === "cd")?.timetable, needs(r));

    // "No": the rows stay, without the files' dates.
    r.timetables.answerOwn("cd", false);
    const no = r.view();
    assert.deepEqual(no.topics.map((t) => t.date), [null, null, null]);
    assert.deepEqual(no.exams.map((e) => [e.date, e.when]), [[null, "14 December"], [null, "Exam week"]]);
    assert.deepEqual(needs(r), { confirm: false, exams: 1, dates: 0, failure: null });

    // "Yes": the dates are used; a file that numbers a week without a day asks which day week 1 starts.
    r.timetables.answerOwn("cd", true);
    const yes = r.view();
    assert.deepEqual([yes.askOwn, yes.askWeekOne], [false, true]);
    assert.equal(needs(r).confirm, true);
    assert.deepEqual(r.timetables.setWeekOne("cd", "not a day"), { ok: false, reason: "Pick a real day for week 1." });
    r.timetables.setWeekOne("cd", addDays(r.today, -7));
    const dated = r.view();
    assert.deepEqual(dated.topics.map((t) => [t.title, t.date, t.dateEnd, t.fromWeek]), [
      ["Hash maps", addDays(r.today, -7), null, false],
      ["Binary search", r.today, addDays(r.today, 4), false],
      ["Two pointers", addDays(r.today, 7), null, true],
    ]);
    assert.deepEqual(needs(r), { confirm: false, exams: 1, dates: 0, failure: null });
  } finally {
    r.f.dispose();
  }
});

test("nothing is read before the plan's yes, or for a course with no file of course facts", async () => {
  const f = await fixture();
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    const reader = fakeQuery(async () => [resultOk()]);
    const timetables = new Timetables({ db: f.study.db, sources: f.sources, clock: () => f.now.value, call: { query: reader, tempRoot: f.study.dir } });
    const view = () => timetableView({ db: f.study.db, sources: f.sources, reading: (s) => timetables.reading(s) }, "cd", studyDayOf(f.now.value))!;
    assert.equal(view().stage, "none");
    addFacts(f, "syllabus.md", SYLLABUS);
    timetables.sync("cd");
    await timetables.idle();
    assert.equal(view().stage, "after-yes");
    assert.deepEqual(timetables.readAgain("cd"), { ok: false, reason: "The timetable is read once you confirm the course plan." });
    assert.equal(reader.seen.length, 0);
    assert.equal(timetableView({ db: f.study.db, sources: f.sources, reading: () => false }, "zz", "2026-11-24"), null);
  } finally {
    f.dispose();
  }
});

test("a read that fails says why, is not started again by itself, and Read again reads", async () => {
  const r = await rig();
  try {
    const good = r.answer.value;
    r.answer.value = "error";
    r.timetables.sync("cd");
    await r.timetables.idle();
    assert.equal(timetableOf(r.f.study.db, "cd")?.state, "failed");
    assert.match(r.view().failure ?? "", /^Reading the timetable did not work out/);
    assert.match(needs(r).failure ?? "", /^Reading the timetable did not work out/);
    const calls = r.reader.seen.length;
    r.timetables.sync("cd");
    await r.timetables.idle();
    assert.equal(r.reader.seen.length, calls, "the same files are not read again by themselves");

    r.answer.value = good;
    assert.deepEqual(r.timetables.readAgain("cd"), { ok: true });
    await r.timetables.idle();
    assert.deepEqual([r.view().failure, r.view().topics.length, r.view().exams.length], [null, 3, 2]);

    // A read the app was closed in the middle of is one that did not work out.
    r.f.study.db.prepare("UPDATE timetables SET state = 'reading' WHERE subject_code = 'cd'").run();
    r.timetables.start();
    await r.timetables.idle();
    assert.match(r.view().failure ?? "", /closed while it was reading/);
    assert.equal(r.view().topics.length, 3, "the rows of the last good read stay");
  } finally {
    r.f.dispose();
  }
});

test("the reader's answer is checked against the files, the plan and the timetable as it is", () => {
  const input = {
    subject: { code: "cd", name: "Coding" } as never,
    today: "2026-11-24",
    files: [{ id: "yours-01", name: "syllabus.md", text: SYLLABUS }],
    sections: [{ title: "Basics", concepts: [{ key: "hash-map", title: "Hash map", idea: "" }] }],
    current: [{ id: 4, kind: "topic" as const, title: "Hash maps", when: "Week 1" }],
  };
  const problems = timetableReadProblems(
    {
      topics: [
        topic("yours-09", "Hash maps", { date: "14 December", concepts: ["heaps"], sameAs: 4 }),
        topic("yours-01", "Hashing again", { date: "2026-12-01", dateEnd: "2026-11-30", sameAs: 4 }),
      ],
      exams: [exam("yours-01", "Midterm", { dateEnd: "2026-12-14", coverage: "part", sections: ["Advanced"], sameAs: 4 })],
    },
    input,
  );
  const said = problems.join("\n");
  assert.match(said, /topics\.0\.source: "yours-09" is not one of the files/);
  assert.match(said, /topics\.0\.date: "14 December" is not a day written as YYYY-MM-DD/);
  assert.match(said, /topics\.0\.concepts: "heaps" is not a concept key/);
  assert.match(said, /topics\.1\.dateEnd: the last day is before the first day/);
  assert.match(said, /topics\.1\.sameAs: two rows continue the row 4/);
  assert.match(said, /exams\.0\.dateEnd: a last day needs a first day/);
  assert.match(said, /exams\.0\.sameAs: 4 is not the id of an exam/);
  assert.match(said, /exams\.0\..*Advanced/);
  assert.deepEqual(timetableReadProblems({ topics: [topic("yours-01", "Hash maps", { date: "2026-12-01", concepts: ["hash-map"], sameAs: 4 })], exams: [exam("yours-01", "Midterm", { coverage: "part", sections: ["Basics"] })] }, input), []);
});

test("an exam becomes a practice schedule with its day and what it covers, or is linked to one the user has, never a second one", async () => {
  const r = await readRig();
  try {
    r.timetables.setWeekOne("cd", addDays(r.today, -7));
    const before = goalsOf(r).length;
    const midterm = examOf(r, "Midterm");
    assert.deepEqual(r.timetables.answerExam("cd", midterm.id, { kind: "make" }), { ok: true, scheduleId: goalsOf(r).at(-1)?.id });
    const made = goalsOf(r).find((g) => g.name === "Coding Midterm")!;
    assert.deepEqual([made.dueDate, made.kind, made.level, made.description], [addDays(r.today, 20), "exam", "strong", "The Basics"]);
    assert.deepEqual([...(made.partOf.get("cd") ?? [])].sort(), ["binary-search", "hash-map"], "the schedule covers what the file says the exam covers");
    assert.deepEqual([examOf(r, "Midterm").state, examOf(r, "Midterm").schedule?.name], ["schedule", "Coding Midterm"]);
    assert.deepEqual([examOf(r, "Final exam").state, needs(r).exams], ["later", 0], "the final is asked about only once the midterm is over");

    // The user need not wait: a later exam can be given a schedule from its own row.
    const own = addGoal(r.f.study.db, { name: "Pass the course", description: "", dueDate: addDays(r.today, 40), level: "strong", kind: "exam", subjects: ["cd"], scopes: {} }, () => r.f.now.value);
    assert.deepEqual(r.view().schedules.map((g) => g.id).includes(own), true);
    assert.equal(r.view().schedules.some((g) => g.id === made.id), false, "a schedule linked to an exam is not offered to another");
    const final = examOf(r, "Final exam");
    assert.deepEqual(r.timetables.answerExam("cd", final.id, { kind: "link", goalId: made.id }), { ok: false, reason: "Another exam of this timetable is linked to that schedule." });
    assert.deepEqual(r.timetables.answerExam("cd", final.id, { kind: "link", goalId: own }), { ok: true });
    assert.equal(goalsOf(r).length, before + 2, "linking makes no schedule");
    // A linked exam's day is its schedule's day.
    assert.deepEqual([examOf(r, "Final exam").date, examOf(r, "Final exam").schedule?.id, examOf(r, "Final exam").fileDate], [addDays(r.today, 40), own, null]);
    assert.equal(needs(r).exams, 0);

    // Changing the day on the timetable changes the schedule's; changing it on the schedule changes the timetable.
    assert.deepEqual(r.timetables.saveRow("cd", { id: final.id, kind: "exam", title: "Final exam", date: addDays(r.today, 45) }), { ok: true });
    assert.equal(readGoals(r.f.study.db).find((g) => g.id === own)?.dueDate, addDays(r.today, 45));
    updateGoal(r.f.study.db, own, { dueDate: addDays(r.today, 50) }, () => r.f.now.value);
    assert.equal(examOf(r, "Final exam").date, addDays(r.today, 50));

    // A schedule that is removed leaves its exam with none; the exam can be asked about again, in its turn.
    removeGoal(r.f.study.db, own);
    assert.deepEqual([examOf(r, "Final exam").state, examOf(r, "Final exam").schedule], ["none", null]);
    r.timetables.answerExam("cd", final.id, { kind: "ask" });
    assert.equal(examOf(r, "Final exam").state, "later");
    r.timetables.answerExam("cd", final.id, { kind: "none" });
    assert.deepEqual([examOf(r, "Final exam").state, needs(r).exams], ["none", 0]);
  } finally {
    r.f.dispose();
  }
});

test("a schedule on the exam's own day is the likely link, and one on another day asks which day holds", async () => {
  const r = await readRig();
  try {
    const midterm = examOf(r, "Midterm");
    const same = addGoal(r.f.study.db, { name: "Midterm prep", description: "", dueDate: addDays(r.today, 20), level: "good", kind: "exam", subjects: ["cd"], scopes: {} }, () => r.f.now.value);
    const other = addGoal(r.f.study.db, { name: "Test 2", description: "", dueDate: addDays(r.today, 27), level: "good", kind: "exam", subjects: ["cd"], scopes: {} }, () => r.f.now.value);
    assert.equal(examOf(r, "Midterm").likely, same);

    // Linked to one on another day: the schedule keeps its day until the user says.
    r.timetables.answerExam("cd", midterm.id, { kind: "link", goalId: other });
    assert.deepEqual([examOf(r, "Midterm").date, examOf(r, "Midterm").fileDate], [addDays(r.today, 27), addDays(r.today, 20)]);
    assert.equal(needs(r).dates, 1);
    assert.deepEqual(r.timetables.answerExamDate("cd", midterm.id, true), { ok: true });
    assert.equal(readGoals(r.f.study.db).find((g) => g.id === other)?.dueDate, addDays(r.today, 20));
    assert.deepEqual([examOf(r, "Midterm").date, examOf(r, "Midterm").fileDate, needs(r).dates], [addDays(r.today, 20), null, 0]);
    assert.deepEqual(r.timetables.answerExamDate("cd", midterm.id, true), { ok: false, reason: "That question is answered already." });
  } finally {
    r.f.dispose();
  }
});

test("a later read keeps what the user did: their rows, their word on an exam, and a schedule's day until they say", async () => {
  const r = await readRig();
  try {
    const db = r.f.study.db;
    const [hash, search, pointers] = r.view().topics as [TimetableView["topics"][number], TimetableView["topics"][number], TimetableView["topics"][number]];
    const midterm = examOf(r, "Midterm");
    const final = examOf(r, "Final exam");
    // The user renames a topic, adds one of their own, makes a schedule of the midterm and says the final needs none.
    r.timetables.saveRow("cd", { id: search.id, kind: "topic", title: "Binary search and bounds", date: addDays(r.today, 1) });
    assert.equal(r.view().topics.find((t) => t.id === search.id)?.dateEnd, addDays(r.today, 5), "a row of several days keeps its length when its first day moves");
    r.timetables.saveRow("cd", { id: null, kind: "topic", title: "Revision class", date: addDays(r.today, 14) });
    assert.deepEqual(r.timetables.saveRow("cd", { id: null, kind: "topic", title: "  ", date: null }), { ok: false, reason: "A topic needs a name." });
    r.timetables.answerExam("cd", midterm.id, { kind: "make" });
    r.timetables.answerExam("cd", final.id, { kind: "none" });
    const goal = goalsOf(r).find((g) => g.name === "Coding Midterm")!;

    // A new version of the syllabus: week 1 is renamed, week 2 moved, week 3 is gone, a new week is there, the midterm moved.
    r.answer.value = {
      topics: [
        topic(r.syllabus, "Hash maps and sets", { when: "Week 1", week: 1, date: addDays(r.today, -7), sameAs: hash.id }),
        topic(r.syllabus, "Binary search", { when: "Week 2", week: 2, date: addDays(r.today, 2), sameAs: search.id }),
        topic(r.syllabus, "Heaps", { when: "Week 4", week: 4, date: addDays(r.today, 21) }),
      ],
      exams: [exam(r.syllabus, "Midterm", { when: "21 December", date: addDays(r.today, 27), covers: "The Basics", coverage: "part", sections: ["Basics"], sameAs: midterm.id }), exam(r.syllabus, "Final exam", { when: "Exam week", date: addDays(r.today, 60), sameAs: final.id })],
    };
    const second = await r.giveFacts("syllabus-v2.md", `${SYLLABUS}\n\nWeek 4: heaps.`);
    assert.equal(r.reader.seen.length, 2, "a new file of course facts is read");
    assert.match(r.reader.seen[1]?.prompt ?? "", new RegExp(`THE FILES \\(2\\)[\\s\\S]*THE TIMETABLE AS IT IS NOW[\\s\\S]*- ${hash.id}: "Hash maps" \\(9 November\\)[\\s\\S]*- ${midterm.id}: "Midterm"`));
    assert.equal(timetableOf(db, "cd")?.filesKey, [r.syllabus, second].sort().join(","));

    const after = r.view();
    assert.deepEqual(after.topics.map((t) => [t.id === hash.id || t.id === search.id, t.title, t.date]), [
      [true, "Hash maps and sets", addDays(r.today, -7)],
      [true, "Binary search and bounds", addDays(r.today, 1)],
      [false, "Revision class", addDays(r.today, 14)],
      [false, "Heaps", addDays(r.today, 21)],
    ]);
    assert.equal(after.topics.some((t) => t.id === pointers.id), false, "a row the files no longer have, which the user never touched, goes");
    // The midterm's schedule keeps its day; the files' new day waits for the user's word.
    assert.deepEqual([examOf(r, "Midterm").id, examOf(r, "Midterm").date, examOf(r, "Midterm").fileDate, examOf(r, "Midterm").schedule?.id], [midterm.id, addDays(r.today, 20), addDays(r.today, 27), goal.id]);
    assert.equal(readGoals(db).find((g) => g.id === goal.id)?.dueDate, addDays(r.today, 20));
    assert.deepEqual(needs(r), { confirm: false, exams: 0, dates: 1, failure: null });
    assert.deepEqual([examOf(r, "Final exam").state, examOf(r, "Final exam").date], ["none", addDays(r.today, 60)]);
    r.timetables.answerExamDate("cd", midterm.id, false);
    assert.deepEqual([examOf(r, "Midterm").date, examOf(r, "Midterm").fileDate, needs(r).dates], [addDays(r.today, 20), null, 0]);

    // The same day at the next read asks nothing again.
    r.timetables.readAgain("cd");
    await r.timetables.idle();
    assert.equal(needs(r).dates, 0);

    // A removed row is gone; a removed linked exam leaves its schedule.
    assert.deepEqual(r.timetables.removeRow("cd", midterm.id), { ok: true });
    assert.equal(readGoals(db).some((g) => g.id === goal.id), true);
    assert.deepEqual(r.timetables.removeRow("cd", midterm.id), { ok: false, reason: "That row is not in the timetable any more." });
  } finally {
    r.f.dispose();
  }
});

test("when the course has no file of course facts any more, what was read goes and what the user did stays", async () => {
  const r = await readRig();
  try {
    const db = r.f.study.db;
    r.timetables.saveRow("cd", { id: null, kind: "exam", title: "Quiz 1", date: addDays(r.today, 3) });
    r.timetables.answerExam("cd", examOf(r, "Midterm").id, { kind: "make" });
    setMaterial(db, "cd", r.syllabus, { uses: ["teach"], kind: "Notes", sortedBy: "user" });
    r.timetables.sync("cd");
    await r.timetables.idle();
    assert.equal(r.reader.seen.length, 1, "nothing is read");
    assert.deepEqual(r.view().topics, []);
    assert.deepEqual(r.view().exams.map((e) => [e.title, e.state]), [["Quiz 1", "ask"], ["Midterm", "schedule"]]);
    assert.equal(entriesOf(db, "cd").length, 2);
  } finally {
    r.f.dispose();
  }
});

test("exams are asked about one after the other: the next once the one before is over, whatever was said about it", async () => {
  const r = await readRig((syllabus, today) => ({ topics: [], exams: [exam(syllabus, "Test 1", { date: addDays(today, 5) }), exam(syllabus, "Oral exam"), exam(syllabus, "Test 2", { date: addDays(today, 20) })] }));
  try {
    const states = (day = r.today): string[] => timetableView({ db: r.f.study.db, sources: r.f.sources, reading: () => false }, "cd", day)!.exams.map((e) => `${e.title}: ${e.state}`).sort();
    assert.deepEqual(states(), ["Oral exam: later", "Test 1: ask", "Test 2: later"]);
    r.timetables.answerExam("cd", examOf(r, "Test 1").id, { kind: "none" });
    assert.deepEqual(states(), ["Oral exam: later", "Test 1: none", "Test 2: later"], "a no does not bring the next one forward");
    assert.deepEqual(states(addDays(r.today, 6)), ["Oral exam: ask", "Test 1: none", "Test 2: later"], "one with no day keeps its place in the file");
    // One with no day is over once the user wants no schedule for it, or has ended the one it has.
    r.timetables.answerExam("cd", examOf(r, "Oral exam").id, { kind: "make" });
    assert.deepEqual(states(addDays(r.today, 6)), ["Oral exam: schedule", "Test 1: none", "Test 2: later"]);
    finishGoal(r.f.study.db, goalsOf(r).at(-1)!.id, () => r.f.now.value);
    assert.deepEqual(states(addDays(r.today, 6)), ["Oral exam: schedule", "Test 1: none", "Test 2: ask"]);
    assert.deepEqual(states(addDays(r.today, 20)), ["Oral exam: schedule", "Test 1: none", "Test 2: passed"]);
  } finally {
    r.f.dispose();
  }
});

test("an exam whose day has passed is not asked about, and a schedule's name leads with the course", async () => {
  const r = await readRig((syllabus, today) => ({ topics: [], exams: [exam(syllabus, "Quiz 1", { date: addDays(today, -2) }), exam(syllabus, "Coding final", { date: addDays(today, 30) })] }));
  try {
    assert.deepEqual(r.view().exams.map((e) => [e.title, e.state]), [["Quiz 1", "passed"], ["Coding final", "ask"]]);
    assert.equal(needs(r).exams, 1);
    assert.equal(examScheduleName("Coding", "Coding final"), "Coding final");
    assert.equal(examScheduleName("Coding", "Midterm 1"), "Coding Midterm 1");
    // A schedule's day cannot be in the past.
    const said = r.timetables.answerExam("cd", examOf(r, "Quiz 1").id, { kind: "make" });
    assert.equal(said.ok, false);
  } finally {
    r.f.dispose();
  }
});

test("the day week 1 starts is worked out from the files' own dated weeks, and the user's day wins over it", async () => {
  const r = await readRig((syllabus, today) => ({
    topics: [
      topic(syllabus, "Hash maps", { when: "Week 2", week: 2, date: today }),
      topic(syllabus, "Heaps", { when: "Week 5, day to be announced", week: 5 }),
    ],
    exams: [exam(syllabus, "Quiz", { when: "Week 4", week: 4 })],
  }));
  try {
    assert.deepEqual([r.view().askWeekOne, r.view().weekOne], [false, addDays(r.today, -7)]);
    assert.deepEqual(r.view().topics.map((t) => [t.date, t.fromWeek]), [[r.today, false], [addDays(r.today, 21), true]]);
    assert.deepEqual([examOf(r, "Quiz").date, examOf(r, "Quiz").state, needs(r).confirm], [addDays(r.today, 14), "ask", false]);
    // An exam dated by its week becomes a schedule for that day.
    r.timetables.answerExam("cd", examOf(r, "Quiz").id, { kind: "make" });
    assert.equal(goalsOf(r).find((g) => g.name === "Coding Quiz")?.dueDate, addDays(r.today, 14));
    r.timetables.setWeekOne("cd", addDays(r.today, -6));
    assert.equal(r.view().topics[1]?.date, addDays(r.today, 22));
  } finally {
    r.f.dispose();
  }
});

test("an exam with no day becomes a schedule with no date, which gets its day from the timetable later", async () => {
  const r = await readRig();
  try {
    const final = examOf(r, "Final exam");
    assert.equal(final.date, null);
    assert.deepEqual(r.timetables.answerExam("cd", final.id, { kind: "make" }), { ok: true, scheduleId: goalsOf(r).at(-1)?.id });
    const goal = goalsOf(r).find((g) => g.name === "Coding Final exam")!;
    assert.deepEqual([goal.dueDate, goal.kind, goal.partOf.has("cd")], [null, "exam", false]);
    // The user types the day on the timetable: it is the schedule's day.
    assert.deepEqual(r.timetables.saveRow("cd", { id: final.id, kind: "exam", title: "Final exam", date: addDays(r.today, 30) }), { ok: true });
    assert.equal(readGoals(r.f.study.db).find((g) => g.id === goal.id)?.dueDate, addDays(r.today, 30));
    assert.equal(examOf(r, "Final exam").date, addDays(r.today, 30));
  } finally {
    r.f.dispose();
  }
});

// ---- A class's pace (part two) ------------------------------------------------------------------------------------

/** Four weeks of one topic each, of five days, the third of which starts today: two are covered, two are not. */
const fourWeeks = (syllabus: string, today: string): TimetableReadAnswer => ({
  topics: [
    topic(syllabus, "Hash maps", { week: 1, date: addDays(today, -14), dateEnd: addDays(today, -10), concepts: ["hash-map"] }),
    topic(syllabus, "Binary search", { week: 2, date: addDays(today, -7), dateEnd: addDays(today, -3), concepts: ["binary-search"] }),
    topic(syllabus, "Two pointers", { week: 3, date: today, dateEnd: addDays(today, 4), concepts: ["two-pointers"] }),
    topic(syllabus, "Revision", { week: 4, date: addDays(today, 7), dateEnd: addDays(today, 11) }),
  ],
  exams: [],
});

/** The course as one learned in class, with its three notes started as they were written, and its timetable read but not confirmed. */
async function classRig(first: (syllabus: string, today: string) => TimetableReadAnswer = fourWeeks): Promise<Rig> {
  const r = await rig(first);
  const db = r.f.study.db;
  db.prepare("UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'cd'").run();
  assert.deepEqual(startClassNotes(db, () => r.f.now.value), ["cd-01", "cd-02", "cd-03"]);
  r.timetables.sync("cd");
  await r.timetables.idle();
  return r;
}

const startedNotes = (r: Rig): string[] => (r.f.study.db.prepare("SELECT note_id FROM concept_starts ORDER BY note_id").all() as { note_id: string }[]).map((x) => x.note_id);
const topics = (r: Rig) => r.view().topics.map((t) => [t.title, t.covered, t.notes]);
const startedTopics = (r: Rig) => r.view().topics.filter((t) => t.started).map((t) => t.title);
const topicId = (r: Rig, title: string): number => r.view().topics.find((t) => t.title === title)!.id;

test("in a course learned in class a topic's notes start once the class has covered the topic", async () => {
  const r = await classRig();
  try {
    const db = r.f.study.db;
    // Until the user says the dates are their own class's, the timetable holds nothing back.
    assert.equal(r.view().paced, false);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02", "cd-03"]);
    assert.deepEqual(r.timetables.answerOwn("cd", true), { ok: true });
    // Two pointers is taught this week: its start is taken back, and it waits for the day after the week's last day.
    assert.equal(r.view().paced, true);
    assert.deepEqual(topics(r), [
      ["Hash maps", true, 1],
      ["Binary search", true, 1],
      ["Two pointers", false, 1],
      ["Revision", false, 0],
    ]);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02"]);
    const wait = classWaits(db, r.today).get("cd-03");
    assert.deepEqual([wait?.subject, wait?.topic.title, wait?.topic.coverDay], ["cd", "Two pointers", addDays(r.today, 5)]);
    // A note written while its topic waits is not started, and neither is anything as the app opens.
    assert.deepEqual(startClassNotes(db, () => r.f.now.value), []);
    // Four days on nothing has changed; on the fifth the class has covered the topic.
    r.f.now.value = new Date(r.f.now.value.getTime() + 4 * 86_400_000);
    r.timetables.newDay();
    assert.deepEqual(r.started, []);
    r.f.now.value = new Date(r.f.now.value.getTime() + 86_400_000);
    r.timetables.newDay();
    assert.deepEqual(r.started, ["cd-03"]);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02", "cd-03"]);
  } finally {
    r.f.dispose();
  }
});

test("a timetable never holds a topic back: Start now starts it, a course taught by the app is not paced, and a no to the dates starts everything", async () => {
  const r = await classRig();
  try {
    const db = r.f.study.db;
    r.timetables.answerOwn("cd", true);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02"]);
    assert.deepEqual(r.timetables.startTopic("cd", topicId(r, "Two pointers")), { ok: true });
    assert.deepEqual(r.started, ["cd-03"]);
    // It is started, and it stays with the topics the class has not covered.
    assert.deepEqual(topics(r)[2], ["Two pointers", false, 1]);
    assert.deepEqual(startedTopics(r), ["Two pointers"]);
    assert.equal(classWaits(db, r.today).has("cd-03"), false);
    // Learn does not say that the class has covered it.
    assert.deepEqual([...startedEarly(db, r.today)], ["cd-03"]);
    // "Covered through here" on an earlier topic makes it wait again with the rest; the files' dates fit, so nothing else moves.
    assert.deepEqual(r.timetables.coveredThrough("cd", topicId(r, "Binary search")), { ok: true });
    assert.equal(r.view().shift, 0);
    assert.deepEqual(startedTopics(r), []);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02"]);
    assert.equal(startedEarly(db, r.today).size, 0);
    // The dates are not the user's class's after all: nothing waits.
    r.timetables.answerOwn("cd", false);
    assert.equal(r.view().paced, false);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02", "cd-03"]);
    // A course the app teaches does not follow a class.
    r.timetables.answerOwn("cd", true);
    db.prepare("UPDATE subjects SET in_class = 0 WHERE code = 'cd'").run();
    assert.equal(r.view().paced, false);
    assert.equal(classWaits(db, r.today).size, 0);
    assert.deepEqual(r.timetables.coveredThrough("cd", topicId(r, "Hash maps")), { ok: false, reason: "This course's notes do not follow its timetable's dates." });
  } finally {
    r.f.dispose();
  }
});

test("Covered through here moves the class by whole weeks, keeps what the user has worked on, and Follow the dates takes it back", async () => {
  const r = await classRig();
  try {
    const db = r.f.study.db;
    r.timetables.answerOwn("cd", true);
    // The user has answered a Review question on Binary search.
    db.prepare("INSERT INTO review_answers (note_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, key_wrong) VALUES ('cd-02', ?, 'x', 'x', 0.75, '{}', 'pass', 0)").run(r.today);
    // The class is a week behind: it has only covered week 1.
    assert.deepEqual(r.timetables.coveredThrough("cd", topicId(r, "Hash maps")), { ok: true });
    assert.equal(r.view().shift, 7);
    assert.deepEqual(
      topics(r).map((t) => t[1]),
      [true, false, false, false],
    );
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02"], "a concept the user has worked on stays started");
    // A week behind, week 2 is covered five days from now, and the start of week 3 a week after that.
    assert.equal(classWaits(db, r.today).get("cd-03")?.topic.coverDay, addDays(r.today, 12));
    // The class is ahead instead: it has covered week 3 already.
    assert.deepEqual(r.timetables.coveredThrough("cd", topicId(r, "Two pointers")), { ok: true });
    assert.equal(r.view().shift, -7);
    assert.deepEqual(r.started, ["cd-03"]);
    assert.deepEqual(
      topics(r).map((t) => t[1]),
      [true, true, true, false],
    );
    assert.deepEqual(r.timetables.followDates("cd"), { ok: true });
    assert.equal(r.view().shift, 0);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-02"]);
  } finally {
    r.f.dispose();
  }
});

test("a topic with no day follows the dated topic before it, a whole week ends on its seventh day, and a concept on two topics starts with the first", async () => {
  const r = await classRig((syllabus, today) => ({
    topics: [
      topic(syllabus, "Hash maps", { when: "Week 1", week: 1, date: addDays(today, -8), concepts: ["hash-map", "two-pointers"] }),
      topic(syllabus, "Guest lecture", { when: "To be announced" }),
      topic(syllabus, "Binary search", { when: "Week 2", week: 2, date: addDays(today, -1), concepts: ["binary-search"] }),
      topic(syllabus, "Two pointers again", { when: "Week 3", week: 3, concepts: ["two-pointers"] }),
    ],
    exams: [],
  }));
  try {
    r.timetables.answerOwn("cd", true);
    // Week 1 began eight days ago and stands for its whole week, so it was covered yesterday; week 2 began yesterday and is not.
    assert.deepEqual(topics(r), [
      ["Hash maps", true, 2],
      ["Guest lecture", true, 0],
      ["Binary search", false, 1],
      ["Two pointers again", false, 1],
    ]);
    assert.deepEqual(startedNotes(r), ["cd-01", "cd-03"]);
    assert.equal(classWaits(r.f.study.db, r.today).get("cd-02")?.topic.coverDay, addDays(r.today, 6));
  } finally {
    r.f.dispose();
  }
});

test("the shift for a Covered through mark: the one in force when it fits, else the next topic starts today, in whole weeks when they fit", () => {
  const day = (n: number): string => addDays("2026-12-21", n);
  const paced = (id: number, first: number | null, base: number | null): PacedTopic => ({ id, title: `T${id}`, firstDay: first === null ? null : day(first), baseDay: base === null ? null : day(base), coverDay: null, covered: false, started: false, concepts: [] });
  // Weekly topics of five days: T1 ended 12 days ago, T2 5 days ago, T3 ends in 2 days, T4 in 9.
  const weekly = [paced(1, -16, -11), paced(2, -9, -4), paced(3, -2, 3), paced(4, 5, 10)];
  assert.equal(shiftForMark(weekly, 2, day(0), 0), 0, "the mark is where the dates put it");
  assert.equal(shiftForMark(weekly, 1, day(0), 0), 7, "a week behind");
  assert.equal(shiftForMark(weekly, 3, day(0), 0), -7, "a week ahead");
  assert.equal(shiftForMark(weekly, 4, day(0), 0), -10, "the last topic: the smallest move that covers it");
  assert.equal(shiftForMark(weekly, 4, day(0), -14), -14, "a shift that already covers it stays");
  assert.equal(shiftForMark(weekly, 9, day(0), 0), null);
  // Two lectures a week: no whole week fits between them, so the next lecture is taken to be today.
  const lectures = [paced(1, -6, -5), paced(2, -4, -3), paced(3, 1, 2)];
  assert.equal(shiftForMark(lectures, 1, day(0), 0), 4);
  // A topic with no day before the first dated one: the first dated topic is taken to start today.
  const led = [paced(1, null, null), paced(2, -9, -4)];
  assert.equal(shiftForMark(led, 1, day(0), 0), 7);
});
