import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClaimsFile } from "../src/shared/claims.ts";
import type { ItemSpec } from "../src/shared/practice.ts";
import { NoteStore, USER_WRITER, modelWriter } from "../src/core/notes/store.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { keptLesson } from "../src/core/teach/outline.ts";
import { currentReviewQuestion, setReviewQuestionState } from "../src/core/review/question-store.ts";
import { writeAndKeepQuestion } from "../src/core/review/question-service.ts";
import { QuestionQueue } from "../src/core/review/queue.ts";
import { outOfDateQuestions } from "../src/core/review/freshness.ts";
import { PracticeWriter } from "../src/core/practice/writer-queue.ts";
import { insertEntry, patchEntry, replaceRungs } from "../src/core/practice/store.ts";
import { itemById, spareItem, waitingItem } from "../src/core/practice/items.ts";
import { weakOfAttempt } from "../src/core/practice/weak.ts";
import { patchWork, workOf } from "../src/core/practice/work.ts";
import { recordResult, tooEasy } from "../src/core/practice/rules.ts";
import { scriptedTeacher, simpleLesson } from "./helpers/lesson-fixtures.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { goodItem } from "./helpers/practice-fixture.ts";
import { addSubject } from "./helpers/review-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const minimum = "The smallest priority is at the root.";
const shape = "A heap is a complete tree.";
const body = `${minimum}⟦c1⟧ ${shape}⟦c2⟧ Read the root to find the minimum.⟦c3⟧`;
const claims: ClaimsFile = { claims: [
  { id: "c1", status: "cited", basis: { kind: "computed", detail: "Compare the priorities." } },
  { id: "c2", status: "cited", basis: { kind: "computed", detail: "Fill by level." } },
  { id: "c3", status: "cited", basis: { kind: "reasoned", from: ["c1"] } },
] };
const spec: ItemSpec = { origin: "written", bank: null, url: null, name: null, like: "Find a route.", insight: "Choose the nearest vertex.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
const draft = { id: "lib-01", subject: "AA", title: "Heap", terms: ["heap"], body, prerequisites: [], followsFrom: [], kindOf: null, sources: [] };
const edit = { by: USER_WRITER, what: "Edit the heap note", why: "Make the rule precise." };

async function setup() {
  const study = tempStudy();
  const { db, dir: studyDir } = study;
  const notes = await NoteStore.open(studyDir, db);
  const entries: number[] = [];
  await notes.write({ ...edit, draft, claims });
  for (const subject of ["aa", "bb"]) {
    addSubject(db, subject);
    const noteId = subject + "-01";
    await notes.write({ ...edit, draft: { ...draft, id: noteId, subject: subject.toUpperCase(), title: "Dijkstra", prerequisites: [draft.id], body: "Visit the nearest vertex.⟦c1⟧" }, claims: { claims: claims.claims.slice(0, 1) } });
    const add = db.prepare(`INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'For routes', '{}', ?, '2026-10-05')`);
    add.run(subject, "heap", draft.id, 1, "Heap", "Apply", "existing");
    add.run(subject, "route", noteId, 2, "Dijkstra", subject === "aa" ? "Understand" : "Apply", "done");
    const entryId = insertEntry(db, { kind: "skill", subject, key: "heap", section: "Routes", position: 1, conceptKey: "heap", noteId: draft.id, title: "Heap", task: subject === "aa" ? "Build a heap" : "Prove the heap property", recipe: null });
    patchEntry(db, entryId, { joinedNewDay: "2026-10-05" });
    replaceRungs(db, entryId, [{ number: 1, kind: "plain", items: [spec] }], null);
    entries.push(entryId);
  }
  return { db, studyDir, notes, a: entries[0]!, b: entries[1]!, dispose: study.dispose };
}

function question(claim: string) {
  return {
    kind: "say what it is", stem: "Which rule holds?", explanation: "The first rule is the heap invariant.",
    source: { type: "note", refs: [{ note: draft.id, claim }] },
    answer: { format: "pick", options: [
      { text: "The first rule", right: true, feedback: "Correct." },
      { text: "The second rule", right: false, feedback: "No.", lure: "misconception", error: "Confusing the rules." },
      { text: "Neither", right: false, feedback: "No.", lure: "other" },
    ] },
  };
}

test("a heap correction rewrites only Dijkstra questions using the changed claim, including a claim reasoned from it", async () => {
  const s = await setup();
  try {
    const { db, studyDir, notes } = s;
    const q = scriptedTeacher([question("c3"), question("c2"), question("c2")]);
    for (const id of ["aa-01", "bb-01"]) {
      const written = await writeAndKeepQuestion({ ...s, call: { query: q, tempRoot: studyDir } }, id);
      assert.ok(written.ok, JSON.stringify(written));
    }
    const check = () => outOfDateQuestions(db, studyDir, ["aa-01", "bb-01"]).map((r) => r.noteId);
    assert.deepEqual(check(), []);
    const first = currentReviewQuestion(db, "aa-01")!;
    const uses = () => db.prepare("SELECT note_uses FROM review_questions WHERE id = ?").get(first.id)!.note_uses;
    const before = uses();
    assert.deepEqual(Object.keys(JSON.parse(String(before))[draft.id].claims).sort(), ["c1", "c3"]);
    db.prepare("UPDATE review_questions SET note_uses = NULL WHERE id = ?").run(first.id);
    await NoteStore.open(studyDir, db);
    assert.equal(uses(), before);

    const clearer = body.replace(minimum, "The root has the smallest priority.");
    await notes.write({ ...edit, draft: { ...draft, body: clearer }, meaningChanged: false });
    assert.notEqual(uses(), before);
    assert.equal(currentReviewQuestion(db, "aa-01")?.id, first.id);
    assert.deepEqual(check(), []);
    await notes.write({ ...edit, draft: { ...draft, body: clearer.replace("smallest", "largest") } });
    assert.equal(notes.read(draft.id)?.revised.at(-1)?.meaningChanged, true);
    assert.deepEqual(check(), ["aa-01"]);
    // A later edit of wording cannot make the outstanding correction disappear.
    await notes.write({ ...edit, draft: { ...draft, body: clearer.replace("smallest", "largest").replace("priority", "**priority**") }, meaningChanged: false });
    assert.deepEqual(check(), ["aa-01"]);
    const otherQuestion = currentReviewQuestion(db, "bb-01")!;
    const queue = new QuestionQueue({ ...s, call: { query: q, tempRoot: studyDir } });
    const prepared = await queue.prepareForOpening(["aa-01", "bb-01"]);
    assert.deepEqual(prepared.outcomes.map((r) => [r.noteId, r.ok]), [["aa-01", true]]);
    assert.equal(currentReviewQuestion(db, "bb-01")?.id, otherQuestion.id);
    assert.deepEqual(check(), []);
  } finally {
    s.dispose();
  }
});

test("only a change of meaning replaces unstarted Practice problems for the skill and its capstone", async () => {
  const s = await setup();
  const { db, studyDir, notes, a, b } = s;
  // The route problem quotes its prerequisite. Only the heap skills and capstone rest on it.
  const query = scriptedTeacher([goodItem(), goodItem(), goodItem({ reference: minimum }), goodItem(), goodItem(), goodItem()]);
  const writer = new PracticeWriter({ ...s, call: { query, tempRoot: studyDir }, concurrency: 1 });
  try {
    const course = { subject: "bb", section: "Routes", recipe: null };
    const route = insertEntry(db, { ...course, kind: "skill", key: "route", position: 2, conceptKey: "route", noteId: "bb-01", title: "Dijkstra" });
    const capstone = insertEntry(db, { ...course, kind: "capstone", key: "paths", position: 3, conceptKey: null, noteId: null, title: "Find paths", needs: ["route", "heap"] });
    for (const id of [route, capstone]) {
      patchEntry(db, id, { joinedNewDay: "2026-10-05" });
      replaceRungs(db, id, [{ number: 1, kind: "plain", items: [spec] }], null);
    }
    const entries = [a, b, route, capstone];
    for (const outcome of await writer.writeNow(entries)) assert.ok(outcome.ok, JSON.stringify(outcome));
    const waiting = () => [waitingItem(db, a)!.id, waitingItem(db, b)!.id, waitingItem(db, route)!.id, waitingItem(db, capstone)!.id] as const;
    const before = waiting();
    const [first, started, other, combined] = before;
    assert.ok((await writer.openItem(a)).ok);
    patchWork(db, started, { code: "Unsent answer" });

    const clearer = body.replace(minimum, "The root has the smallest priority.");
    await notes.write({ ...edit, draft: { ...draft, body: clearer }, meaningChanged: false });
    await writer.idle();
    assert.deepEqual(waiting(), before);
    assert.equal(query.seen.length, 4);

    await notes.write({ ...edit, draft: { ...draft, body: clearer.replace("smallest", "largest") } });
    await writer.idle();
    for (const id of [first, combined]) assert.equal(itemById(db, id)?.state, "withdrawn");
    assert.notEqual(waitingItem(db, a)!.id, first);
    assert.notEqual(waitingItem(db, capstone)!.id, combined);
    assert.equal(waitingItem(db, b)?.id, started);
    assert.equal(workOf(db, started)?.code, "Unsent answer");
    assert.equal(waitingItem(db, route)?.id, other);
    assert.equal(query.seen.length, 6);
    for (const call of query.seen.slice(4)) assert.match(call.prompt, /largest priority/);
  } finally {
    await writer.idle();
    s.dispose();
  }
});

test("a correction keeps work on a spare and carries the capstone's finding to the replacement problem", async () => {
  const s = await setup();
  const { db, studyDir, notes, a } = s;
  const query = scriptedTeacher([goodItem(), goodItem(), goodItem(), goodItem()]);
  const writer = new PracticeWriter({ ...s, call: { query, tempRoot: studyDir } });
  try {
    const first = await writer.openItem(a);
    assert.ok(first.ok);
    patchWork(db, first.item.id, { finalAnswer: "8" });
    tooEasy({ db }, a);
    const capstone = insertEntry(db, { kind: "capstone", subject: "aa", key: "paths", section: "Routes", position: 2, conceptKey: null, noteId: null, title: "Find paths", recipe: null, needs: ["heap"] });
    replaceRungs(db, capstone, [{ number: 1, kind: "plain", items: [spec] }], null);
    writer.enqueue([capstone]);
    await writer.idle();
    const weak = { key: "heap", rung: 1, why: "Check the root before removing it." };
    const result = recordResult({ db }, { itemId: waitingItem(db, capstone)!.id, outcome: "miss", weak: [weak] });
    const finding = () => weakOfAttempt(db, result.attemptId)[0]!;
    writer.enqueue(result.weakEntryIds);
    await writer.idle();
    const problem = waitingItem(db, a)!;
    assert.equal(finding().answeredBy, problem.id);

    await notes.write({ ...edit, draft: { ...draft, body: body.replace("smallest", "largest") } });
    await writer.idle();
    assert.equal(spareItem(db, a, 1)?.id, first.item.id);
    assert.equal(workOf(db, first.item.id)?.finalAnswer, "8");
    assert.equal(itemById(db, problem.id)?.state, "withdrawn");
    assert.equal(finding().answeredBy, waitingItem(db, a)!.id);
    assert.ok(query.seen.at(-1)!.prompt.includes(weak.why));
  } finally {
    await writer.idle();
    s.dispose();
  }
});

test("a correction while Practice writes a problem makes the writer use the revised skill note", async () => {
  const s = await setup();
  try {
    const prompts: string[] = [];
    const query = fakeQuery(async ({ callTool, prompt }) => {
      prompts.push(prompt);
      const first = prompts.length === 1;
      if (first) await s.notes.write({ ...edit, draft: { ...draft, body: body.replace("smallest", "largest") } });
      const reply = await callTool(goodItem({ reference: first ? "Compare the values." : "Take the largest priority." }));
      assert.equal(reply.isError, false, reply.text);
      return [resultOk()];
    });
    const writer = new PracticeWriter({ ...s, call: { query, tempRoot: s.studyDir } });
    const result = await writer.openItem(s.a);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.item.content.reference, "Take the largest priority.");
    assert.equal(prompts.length, 2);
    assert.match(prompts[1]!, /largest priority/);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM practice_items").get()?.n, 1);
  } finally {
    s.dispose();
  }
});

test("a shared premise reaches each course's lesson at its own depth, with a retry and a claims-only edit", async () => {
  const s = await setup();
  try {
    const { notes, db, studyDir } = s;
    const query = scriptedTeacher([simpleLesson(draft.id, "c3"), simpleLesson(draft.id), simpleLesson("aa-01"), simpleLesson("bb-01")]);
    const learn = new LessonService({ ...s, query, tempRoot: studyDir });
    const open = async (id: string) => {
      const result = await learn.open(id, id.slice(0, 2));
      assert.ok(result.ok, JSON.stringify(result));
      return result.view;
    };
    const aa = await open("aa-01");
    const bb = await open("bb-01");
    const by = modelWriter({ model: "test", effort: "none" });
    const retry = { ...edit, draft: { ...draft, body: `## Priorities\n${body}` }, by, claims };
    assert.equal((await notes.write(retry)).note.revised.at(-1)?.meaningChanged, false);
    assert.equal((await open("aa-01")).lessonId, aa.lessonId);
    assert.equal((await open("bb-01")).lessonId, bb.lessonId);
    const disputed = { claims: claims.claims.map((c) => c.id === "c1" ? { ...c, status: "disputed" } : c) };
    const changed = await notes.write({ ...retry, claims: disputed });
    assert.equal(changed.note.revised.at(-1)?.meaningChanged, true);
    assert.equal(notes.claimsOf(draft.id)?.claims[0]?.status, "disputed");
    const next = [await open("aa-01"), await open("bb-01")];
    assert.deepEqual(next.map((v) => [v.courseCode, v.depth]), [["aa", "Understand"], ["bb", "Apply"]]);
    assert.equal(query.seen.length, 4);
    assert.deepEqual(db.prepare("SELECT id FROM lessons WHERE state = 'replaced' ORDER BY id").all().map((r) => r.id), [aa.lessonId, bb.lessonId]);
    assert.equal(db.prepare("SELECT note_hash FROM lessons WHERE id = ?").get(next[0]!.lessonId)?.note_hash, noteHash(studyDir, "aa-01"));
  } finally {
    s.dispose();
  }
});

test("finished lessons, answered and served keys, submissions and unsent work survive a trim", async () => {
  const s = await setup();
  try {
    const { db, studyDir, notes, a, b } = s;
    const query = scriptedTeacher([simpleLesson(draft.id), question("c1"), question("c1"), goodItem({ reference: minimum }), goodItem({ reference: minimum })]);
    const call = { query, tempRoot: studyDir };
    const learn = new LessonService({ ...s, ...call });
    const opened = await learn.open("aa-01");
    assert.ok(opened.ok);
    const lessonId = opened.view.lessonId;
    learn.saveAnswers(lessonId, { q1: { kind: "idk" }, q2: { kind: "idk" } });
    assert.ok(learn.finish(lessonId).ok);
    for (const id of ["aa-01", "bb-01"]) {
      const q = await writeAndKeepQuestion({ ...s, call }, id);
      assert.ok(q.ok, JSON.stringify(q));
      setReviewQuestionState(db, q.questionId, id === "aa-01" ? "answered" : "served");
    }
    const writer = new PracticeWriter({ ...s, call, concurrency: 1 });
    for (const result of await writer.writeNow([a, b])) assert.ok(result.ok);
    const done = waitingItem(db, a)!;
    const started = waitingItem(db, b)!;
    recordResult({ db }, { itemId: done.id, outcome: "pass" });
    patchWork(db, started.id, { code: "my unfinished proof", finalAnswer: "7" });
    const history = () => ["lessons", "review_questions", "practice_attempts"].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all());
    const before = history();
    await notes.write({ ...edit, draft: { ...draft, body: `${shape}⟦c2⟧` }, claims: { claims: [claims.claims[1]] }, meaningChanged: true });
    assert.deepEqual(history(), before);
    assert.equal(keptLesson(db, studyDir, notes, lessonId)?.changes[0]?.then, minimum);
    assert.equal(currentReviewQuestion(db, "bb-01")?.state, "served");
    assert.equal(itemById(db, done.id)?.state, "finished");
    assert.equal(waitingItem(db, b)?.id, started.id);
    assert.equal(workOf(db, started.id)?.code, "my unfinished proof");
    assert.equal(workOf(db, started.id)?.finalAnswer, "7");
  } finally {
    s.dispose();
  }
});
