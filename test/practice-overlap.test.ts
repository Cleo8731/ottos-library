// The same note can support one performance in two courses and a different one in a third.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { addDays } from "../src/core/review/days.ts";
import { skipConcept } from "../src/core/review/targets.ts";
import { addGoal, updateGoal } from "../src/core/review/goals.ts";
import { startMemory } from "../src/core/review/memory.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { entryTarget, loadTargetContext } from "../src/core/practice/targets.ts";
import { homePractice, practicePage } from "../src/core/practice/lists.ts";
import { allEntries, applyConcepts, entryById, entryByKey, getPlan, insertEntry, localEntry, patchEntry, replaceRungs, rungsOf } from "../src/core/practice/store.ts";
import { attemptsOf, insertAttempt, insertItem, itemsOfEntry, setItemState, waitingItem } from "../src/core/practice/items.ts";
import { recordResult, syncNew, tooEasy } from "../src/core/practice/rules.ts";
import { replayEntry } from "../src/core/practice/replay.ts";
import { nextPlanOf } from "../src/core/practice/partners.ts";
import { PracticeSchedules } from "../src/core/practice/schedules.ts";
import { practiceView } from "../src/core/practice/view.ts";
import { fileSourceById, insertFileSource, saveFileProblems } from "../src/core/practice/files-store.ts";
import { bankGivenElsewhere, releaseProblem, reserveProblem, stillReserved } from "../src/core/practice/exposure.ts";
import { insertWeak, weakById, weakOfAttempt } from "../src/core/practice/weak.ts";
import { otherSkills, relatedSkills } from "../src/core/practice/overlap.ts";
import { weakCandidates } from "../src/core/practice/judge.ts";
import { PageReads, step1Problems, step2Problems, type Step1Context, type Step2Context } from "../src/core/practice/shapes.ts";
import { filterSectionKey } from "../src/shared/practice-lists.ts";
import type { ItemSpec, PracticePlanAnswer, Recipe } from "../src/shared/practice.ts";
import { approvePlan, goodStep1, goodStep2, practiceRig, recipe, startConcept, type PracticeRig } from "./helpers/practice-fixture.ts";

const deps = (r: PracticeRig) => ({ db: r.f.study.db, clock: () => r.f.now.value });
const today = (r: PracticeRig) => studyDayOf(r.f.now.value);
const way = recipe() as unknown as Recipe;
const plain: ItemSpec = { origin: "written", bank: null, name: null, url: null, like: "Trace the two markers.", insight: "Only one marker moves.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
const ladder = (count: number, item = plain) => Array.from({ length: count }, (_, i) => ({ number: i + 1, kind: i === 0 ? "plain" as const : "harder" as const, items: [{ ...item, insight: `Demand ${i + 1}. ${item.insight}` }] }));

test("migration 62 leaves progress in both courses where it was until a match is confirmed", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 62));
  try {
    for (const code of ["tr", "pr"]) {
      db.prepare(`INSERT INTO practice_entries (kind, subject_code, key, concept_key, note_id, title, phase, rung, created_at)
        VALUES ('skill', ?, 'map', 'map', 'tr-01', 'Mapping', 'climbing', ?, '2026-01-02')`).run(code, code === "tr" ? 3 : 2);
    }
    db.exec(MIGRATIONS.find((m) => m.version === 62)!.sql);
    assert.deepEqual(allEntries(db).map((e) => [e.subject, e.rung, e.phase, e.sameAs, e.relatedTo]), [
      ["pr", 2, "climbing", null, null],
      ["tr", 3, "climbing", null, null],
    ]);
  } finally {
    db.close();
  }
});

test("a new ladder has its own problem slots and replay still uses the original top for passes and Too easy", () => {
  const db = openDbFile(":memory:");
  try {
    const clock = () => new Date("2026-06-01T18:00:00Z");
    const id = insertEntry(db, { kind: "skill", subject: "tr", key: "map", section: "Trails", position: 1, conceptKey: "map", noteId: "tr-01", title: "Mapping", recipe: way }, clock);
    patchEntry(db, id, { joinedNewDay: studyDayOf(clock()) });
    replaceRungs(db, id, ladder(2), null, clock);
    const itemId = insertItem(db, {
      entryId: id, rung: 1, slot: 1, kind: "ladder", layer: "skill", spec: plain, basis: "key_points", referenceBy: "app",
      content: { workspace: "text_box", checks: ["judge"], statement: "Trace both markers.", name: null, url: null, minutes: 5, nudge: null, reference: null, keyPoints: [], costs: null, answerKey: null, code: null },
    }, clock);
    recordResult({ db, clock }, { itemId, outcome: "pass" });
    tooEasy({ db, clock }, id);
    replaceRungs(db, id, ladder(6), null, clock);
    assert.equal(replayEntry(db, id)?.phase, "mastered");
    replaceRungs(db, id, ladder(1), null, clock);
    assert.equal(nextPlanOf(db, entryById(db, id)!)?.kind, "ladder");
    assert.equal([...replayEntry(db, id)!.after.values()][0]?.phase, "climbing");
  } finally {
    db.close();
  }
});

/** Another course with its own key and placement for the note cd-03. */
function addCourse(r: PracticeRig, code = "tr", name = "Trail maps", key = "markers", how = way): number {
  const { db, clock } = deps(r);
  db.prepare("INSERT INTO subjects(code, name, mode, position, created_at) VALUES (?, ?, 'taught', 2, ?)").run(code, name, clock().toISOString());
  db.prepare(`INSERT INTO plan_concepts(subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
    SELECT ?, ?, note_id, 1, title, depth, depth_reason, json_set(entry, '$.key', ?), 'existing', updated_at FROM plan_concepts WHERE note_id = 'cd-03' AND subject_code = 'cd'`).run(code, key, key);
  const id = insertEntry(db, { kind: "skill", subject: code, key, section: "Trails", position: 1, conceptKey: key, noteId: "cd-03", title: "Trace two markers", recipe: how }, clock);
  replaceRungs(db, id, ladder(3), null, clock);
  return id;
}

function attempt(r: PracticeRig, entryId: number, rung: number, result: "pass" | "miss" | "assisted" = "pass", statement = `Walk ${rung}`) {
  const { db, clock } = deps(r);
  const itemId = insertItem(db, {
    entryId, rung, slot: 1, kind: "ladder", layer: "skill", spec: plain, basis: "key_points", referenceBy: "app",
    content: { workspace: "text_box", checks: ["judge"], statement, name: null, url: null, minutes: 5, nudge: null, reference: null, keyPoints: [], costs: null, answerKey: null, code: null },
  }, clock);
  setItemState(db, itemId, "finished", null, clock);
  return insertAttempt(db, { itemId, entryId, studyDay: today(r), phase: "climbing", rung, recallBefore: null, score: null, verdict: null, countedAs: result, movedFsrs: false, rating: null, memoryBefore: null, rungAfter: rung, phaseAfter: "climbing" }, clock);
}

const proposal = (kind: "same" | "different" | "related", id: number) => goodStep1({
  recipes: [
    { concept: "binary-search", recipe: recipe() },
    { concept: "two-pointers", recipe: recipe(), performance: kind === "different" ? "Prove the stopping condition" : "Trace both markers", match: { kind, entry: kind === "different" ? null : id } },
  ],
});

test("a learner can decline a match, and two histories stay separate on a later proposal", async () => {
  let id = 0;
  const r = await practiceRig({ step1: () => proposal("same", id) }, { autoLadders: () => false });
  try {
    const { db } = deps(r);
    id = addCourse(r);
    r.planner.setUp("cd");
    await r.planner.idle();
    r.planner.setShared("cd", "two-pointers", false);
    assert.ok(r.planner.approve("cd").ok);
    const local = localEntry(db, "cd", "two-pointers")!;
    assert.equal(local.sameAs, null);
    attempt(r, id, 1);
    attempt(r, local.id, 1, "miss");
    r.planner.setUp("cd");
    await r.planner.idle();
    r.planner.setShared("cd", null, true);
    const skill = practiceView(db).subjects.find((s) => s.subject === "cd")!.yes!.skills.find((s) => s.key === "two-pointers")!;
    assert.deepEqual(skill.same, { course: "Trail maps", share: false, blocked: true });
    assert.ok(r.planner.approve("cd").ok);
    assert.equal(entryByKey(db, "cd", "two-pointers")?.id, local.id);
    assert.equal(attemptsOf(db, id)[0]?.countedAs, "pass");
    assert.equal(attemptsOf(db, local.id)[0]?.countedAs, "miss");
  } finally {
    r.dispose();
  }
});

test("a match proposed on the course already being practised keeps the only history and its unfinished problem", async () => {
  let id = 0;
  const r = await practiceRig({ step1: () => id ? proposal("same", id) : goodStep1() }, { autoLadders: () => false });
  try {
    const { db } = deps(r);
    await approvePlan(r);
    const local = entryByKey(db, "cd", "two-pointers")!;
    startConcept(r, "cd-03");
    syncNew(deps(r));
    replaceRungs(db, local.id, ladder(3), null);
    await r.writer.writeNow([local.id]);
    recordResult(deps(r), { itemId: waitingItem(db, local.id)!.id, outcome: "pass" });
    await r.writer.writeNow([local.id]);
    const next = waitingItem(db, local.id)!;
    setItemState(db, next.id, "started");
    id = addCourse(r);
    await approvePlan(r);
    assert.equal(entryByKey(db, "tr", "markers")?.id, local.id);
    assert.equal(entryById(db, local.id)?.rung, 2);
    assert.equal(waitingItem(db, local.id)?.id, next.id);
    assert.equal(homePractice(deps(r)).inProgress, 1);
    assert.equal(waitingItem(db, id), null);
  } finally {
    r.dispose();
  }
});

test("two writers reserve one original across different bank keys, including when only the source and place agree", async () => {
  const r = await practiceRig({}, { autoLadders: () => false });
  try {
    const { db, clock } = deps(r);
    await approvePlan(r);
    const a = entryByKey(db, "cd", "two-pointers")!;
    const b = entryById(db, addCourse(r))!;
    startConcept(r, "cd-03");
    syncNew(deps(r));
    const file = (subject: string, fileName: string, key: string, statement: string) => {
      const fileId = insertFileSource(db, subject, { fileId: key, fileName, title: "Exercises" }, clock);
      saveFileProblems(db, subject, fileSourceById(db, subject, fileId)!, [{
        key, statement, title: key, summary: "Locate the right marker.", solution: null, difficulty: 2, needsFigure: false, skills: [],
        ref: { page: 3, label: "Exercise 2" },
      }], clock);
      return { ...plain, origin: "bank" as const, like: null, bank: key };
    };
    const original = file("cd", "markers.pdf", "right", "Where is the right marker now?");
    const copy = file("tr", "more.pdf", "copy", "  WHERE is the right\nmarker now?  ");
    const samePage = file("tr", "markers.pdf", "reworded", "Locate the marker on the right.");
    const other = file("tr", "paths.pdf", "right", "Which marker is nearer?");
    replaceRungs(db, a.id, ladder(1, original), null);
    replaceRungs(db, b.id, ladder(1, copy), null);
    const results = await r.writer.writeNow([a.id, b.id]);
    assert.ok(results.every((x) => x.ok), JSON.stringify(results));
    const first = waitingItem(db, a.id)!;
    const second = waitingItem(db, b.id)!;
    assert.equal(first.spec.origin, "bank");
    assert.equal(first.content.statement, "Where is the right marker now?");
    assert.deepEqual([second.spec.origin, second.spec.modelledOn], ["written", "copy"]);
    assert.notEqual(second.content.statement, first.content.statement);
    recordResult(deps(r), { itemId: first.id, outcome: "pass" });
    assert.equal(bankGivenElsewhere(db, b, copy), true);
    assert.equal(bankGivenElsewhere(db, b, samePage), true);
    assert.equal(bankGivenElsewhere(db, b, other), false, "a coincidentally identical local bank key is free");
    const claim = reserveProblem(db, b, other)!;
    assert.equal(stillReserved(db, claim, other, first.content.statement), false, "a problem recognised only when read cannot be saved again");
    releaseProblem(db, claim);
    assert.equal(bankGivenElsewhere(db, b, other), false);
    const link = { ...plain, origin: "outside" as const, url: "https://www.puzzles.example/markers/#start" };
    const outside = reserveProblem(db, a, link)!;
    assert.equal(bankGivenElsewhere(db, b, { ...link, url: "https://puzzles.example/markers" }), true);
    releaseProblem(db, outside);

    // An original written before the duplicate was known is checked on opening too.
    setItemState(db, second.id, "withdrawn");
    const old = insertItem(db, { entryId: b.id, rung: 1, slot: 1, kind: "ladder", layer: "skill", spec: copy, content: first.content, basis: first.basis, referenceBy: first.referenceBy });
    const opened = await r.writer.openItem(b.id);
    assert.ok(opened.ok);
    assert.equal(opened.item.spec.modelledOn, "copy");
    assert.equal(itemsOfEntry(db, b.id).find((i) => i.id === old)?.state, "withdrawn");
  } finally {
    r.dispose();
  }
});

test("a start changed during writing discards the obsolete problem and releases its reservation", async () => {
  const r = await practiceRig({}, { autoLadders: () => false });
  try {
    const { db, clock } = deps(r);
    await approvePlan(r);
    const e = entryByKey(db, "cd", "two-pointers")!;
    startConcept(r, "cd-03");
    syncNew(deps(r));
    const ref = insertFileSource(db, "cd", { fileId: "walk", fileName: "walk.pdf", title: "Walk" }, clock);
    saveFileProblems(db, "cd", fileSourceById(db, "cd", ref)!, [{
      key: "walk", statement: "Which marker moves next?", title: "Markers", summary: "Move one marker.", solution: null, difficulty: 1, needsFigure: false, skills: [],
      ref: { page: 1, label: "Question 4" },
    }], clock);
    const original = { ...plain, origin: "bank" as const, bank: "walk", like: null };
    replaceRungs(db, e.id, [...ladder(1, original), ladder(2)[1]!], null);
    const writing = r.writer.writeNow([e.id]);
    assert.equal(bankGivenElsewhere(db, e, original), true);
    assert.equal(r.planner.setEntryStart("cd", e.key, 2), e.id);
    await writing;
    assert.deepEqual(itemsOfEntry(db, e.id).map((i) => i.rung), [2]);
    assert.equal(bankGivenElsewhere(db, e, original), false);
  } finally {
    r.dispose();
  }
});

test("a confirmed match keeps one history, waiting row and ladder under either course and either section", async () => {
  let id = 0;
  let prompt = "";
  const r = await practiceRig({ step1: (_, text) => { prompt = text; return proposal("same", id); } }, { autoLadders: () => false });
  try {
    const { db } = deps(r);
    id = addCourse(r);
    r.planner.setUp("cd");
    await r.planner.idle();
    assert.match(prompt, /Trail maps/);
    assert.match(prompt, /Demand 3/);
    assert.equal(getPlan(db, "cd")?.status, "ready");
    const choice = () => practiceView(db).subjects.find((s) => s.subject === "cd")!.yes!.skills.find((s) => s.key === "two-pointers")!.same;
    assert.deepEqual(choice(), { course: "Trail maps", share: true, blocked: false });
    r.planner.setShared("cd", null, false);
    assert.equal(choice()?.share, false);
    assert.equal(getPlan(db, "cd")?.edits.separate?.["two-pointers"], id);
    r.planner.setShared("cd", "two-pointers", true);
    assert.deepEqual(r.planner.approve("cd"), { ok: true });
    const local = localEntry(db, "cd", "two-pointers")!;
    assert.equal(local.sameAs, id);
    assert.equal(entryByKey(db, "cd", local.key)?.id, id);
    assert.deepEqual(rungsOf(db, local.id), []);
    assert.equal(weakCandidates(db, "cd").find((c) => c.key === local.key)?.rungs.length, 3);
    const page = (subjects: string[] | null, sections: string[] | null = null) => practicePage(deps(r), { subjects, sections, sort: "best" });
    assert.deepEqual(page(["cd", "tr"]).waiting.flatMap((g) => g.rows).filter((x) => x.noteId === "cd-03").map((x) => x.entryId), [id]);
    startConcept(r, "cd-03");
    for (const subjects of [["tr"], ["cd"], ["tr", "cd"], null]) {
      const rows = page(subjects).fresh.tier2;
      assert.deepEqual(rows.map((x) => x.entryId), [id]);
      assert.match(rows[0]!.subjectName, /Trail maps, Coding/);
    }
    for (const section of [filterSectionKey("tr", "Trails"), filterSectionKey("cd", local.section!)]) assert.equal(page(null, [section]).fresh.count, 1);
    assert.equal(homePractice(deps(r)).fresh, 1);
    assert.equal(allEntries(db).length, 2);
    r.planner.planSection("cd", local.section!, "all");
    await r.planner.idle();
    assert.equal(rungsOf(db, local.id).length, 0);
    assert.equal(rungsOf(db, id).length, 3);
    const schedules = new PracticeSchedules({
      ...deps(r), call: { query: r.model, tempRoot: r.f.study.dir }, onChange: () => {},
      planSection: (subject, section) => r.planner.planSection(subject, section, "missing"),
    });
    const goal = addGoal(db, { name: "Trail check", description: "", level: "strong", dueDate: addDays(today(r), 10), subjects: ["cd", "tr"], kind: "exam", putFirst: false }, deps(r).clock);
    updateGoal(db, goal, { scopes: { cd: { kind: "part", sections: [], ticked: ["two-pointers"], unticked: [] } } }, deps(r).clock);
    assert.deepEqual(schedules.make(goal, "strong"), { ok: true });
    await schedules.settle();
    const schedule = schedules.view().schedules[0]!;
    assert.deepEqual(schedule.entryIds, [id]);
    assert.equal(schedule.days[0]?.topics[0]?.subjectName, "Trail maps, Coding");
    assert.equal(schedule.next?.entryId, id);
  } finally {
    r.dispose();
  }
});

test("two goals use one mastered skill, its strictest scoped target, one item and one counting upkeep each day", async () => {
  let id = 0;
  const r = await practiceRig({ step1: () => proposal("same", id) }, { autoLadders: () => false });
  try {
    const { db, clock } = deps(r);
    id = addCourse(r);
    patchEntry(db, id, { phase: "mastered", rung: 3, memory: startMemory(0) });
    startConcept(r, "cd-03");
    await approvePlan(r);
    const day = today(r);
    const target = () => entryTarget(loadTargetContext(db, day), entryByKey(db, "cd", "two-pointers")!);
    const near = addGoal(db, { name: "Field walk", dueDate: addDays(day, 5), subjects: ["tr"], description: "", level: "good", kind: "exam", putFirst: false }, clock);
    const far = addGoal(db, { name: "Trail test", dueDate: addDays(day, 8), subjects: ["cd"], description: "", level: "amazing", kind: "exam", putFirst: false }, clock);
    assert.equal(target(), 0.95);
    skipConcept(db, "cd-03", 0.95, clock);
    assert.equal(target(), 0.95);
    updateGoal(db, far, { scopes: { cd: { kind: "part", sections: [], ticked: ["binary-search"], unticked: [] } } }, clock);
    assert.equal(target(), 0.85, "another key's goal does not lift the shared work");
    db.prepare("UPDATE subjects SET priority = 'high' WHERE code = 'cd'").run();
    assert.equal(target(), 0.9);
    db.prepare("UPDATE subjects SET priority = 'off' WHERE code = 'cd'").run();
    assert.equal(target(), 0.85);
    db.prepare("UPDATE subjects SET priority = 'high' WHERE code = 'cd'").run();
    updateGoal(db, far, { scopes: { cd: { kind: "part", sections: [], ticked: ["two-pointers"], unticked: [] } } }, clock);
    const page = practicePage(deps(r), { subjects: ["cd"], sort: "trouble" });
    assert.deepEqual(page.due.tier1.map((g) => [g.goalId, g.rows.length]), [[near, 1]]);
    assert.deepEqual(page.mastered.map((e) => e.entryId), [id]);
    assert.equal(homePractice(deps(r)).due, 1);
    r.writer.rescan();
    await r.writer.idle();
    assert.equal(r.calls.filter((c) => c.startsWith("item:")).length, 1);
    const item = waitingItem(db, id)!;
    assert.equal(recordResult(deps(r), { itemId: item.id, outcome: "pass" }).movedFsrs, true);
    const memory = entryByKey(db, "cd", "two-pointers")!.memory;
    await r.writer.writeNow([id]);
    assert.equal(recordResult(deps(r), { itemId: waitingItem(db, id)!.id, outcome: "miss" }).movedFsrs, false);
    assert.deepEqual(entryById(db, id)?.memory, memory);
    assert.equal(attemptsOf(db, id).filter((a) => a.movedFsrs).length, 1);
    assert.equal(homePractice(deps(r)).due, 0);
  } finally {
    r.dispose();
  }
});

test("a capstone uses its own course's key to find shared mastery and sends weakness to that exact skill", async () => {
  let id = 0;
  const r = await practiceRig({ step1: () => proposal("same", id) }, { autoLadders: () => false });
  try {
    const { db, clock } = deps(r);
    id = addCourse(r);
    const proof = addCourse(r, "pr", "Justification", "prove");
    startConcept(r, "cd-03");
    patchEntry(db, id, { phase: "mastered", rung: 3, memory: startMemory(0) });
    await approvePlan(r);
    const cap = insertEntry(db, { kind: "capstone", title: "Plan a walk", subject: "cd", key: "walk", section: "Paths", position: 5, needs: ["two-pointers"], conceptKey: null, noteId: null, recipe: way }, clock);
    replaceRungs(db, cap, ladder(1), null);
    assert.ok(syncNew(deps(r)).includes(cap));
    await r.writer.writeNow([id, cap]);
    const result = recordResult(deps(r), { itemId: waitingItem(db, cap)!.id, outcome: "miss", weak: [{ key: "two-pointers", rung: 2, why: "The right marker jumped." }] });
    assert.deepEqual(result.weakEntryIds, [id]);
    assert.equal(weakOfAttempt(db, result.attemptId)[0]?.entryId, id);
    assert.equal(waitingItem(db, id), null);
    assert.equal(entryById(db, proof)?.phase, "new");
    assert.equal(entryById(db, id)?.phase, "mastered");
    assert.equal(attemptsOf(db, id).length, 0);
  } finally {
    r.dispose();
  }
});

test("a C++ implementation and a proof have separate results, even with the same note and a Review skip", async () => {
  let id = 0;
  const r = await practiceRig({ step1: () => proposal("different", id) }, { autoLadders: () => false });
  try {
    const { db } = deps(r);
    id = addCourse(r, "cc", "Machine shop", "implement", { ...way, checks: ["tests"], workspaces: ["code_box"], codeLanguage: "cpp" });
    const ctx: Step1Context = {
      applyKeys: ["binary-search", "two-pointers"], conceptKeys: new Set(["binary-search", "two-pointers"]),
      others: otherSkills(db, "cd", applyConcepts(db, "cd")), userLinks: [], reads: new PageReads(),
      allowed: { outsideSites: false, codeBox: false, paper: true, microphone: true, languages: [] },
    };
    const checks = (target: number) => step1Problems({ ...proposal("same", target), sources: [], bank: [] } as unknown as PracticePlanAnswer, ctx).join(" ");
    assert.match(checks(id), /code requirements differ/);
    assert.match(checks(id + 1), /listed for this concept/);
    startConcept(r, "cd-03");
    patchEntry(db, id, { phase: "climbing", rung: 2 });
    for (let n = 1; n <= 4; n++) attempt(r, id, 1, "pass", `Program ${n}`);
    await approvePlan(r);
    const proof = entryByKey(db, "cd", "two-pointers")!;
    assert.notEqual(proof.id, id);
    assert.equal(proof.relatedTo, null);
    replaceRungs(db, proof.id, ladder(3), null);
    syncNew(deps(r));
    skipConcept(db, "cd-03", 0.85, deps(r).clock);
    const context = loadTargetContext(db, today(r));
    assert.equal(entryTarget(context, proof), 0.85);
    assert.equal(entryTarget(context, entryById(db, id)!), 0.85);
    await r.writer.writeNow([proof.id]);
    const item = waitingItem(db, proof.id)!;
    const last = r.model.seen.at(-1)!.prompt;
    assert.match(last, /OTHER COURSES' WORK/);
    assert.match(last, /Machine shop/);
    assert.match(last, /Program 4[\s\S]*Program 3[\s\S]*Program 2/);
    assert.doesNotMatch(last, /Program 1/);
    recordResult(deps(r), { itemId: item.id, outcome: "miss" });
    assert.equal(entryById(db, proof.id)!.twoPass?.upTo, 1);
    assert.equal(entryById(db, id)!.twoPass, null);
    assert.equal(attemptsOf(db, id).length, 4);
    assert.equal(attemptsOf(db, proof.id).length, 1);
    assert.equal(homePractice(deps(r)).inProgress, 2);
  } finally {
    r.dispose();
  }
});

test("related work gives evidence for a six-rung start from a three-rung ladder, with every lower rung still available", async () => {
  let id = 0;
  let finding = 0;
  let prompt = "";
  const reason = "You traced both markers unaided, so the first new step is the boundary case.";
  const start = { rung: 4, reason, passes: [0] };
  const answer = () => goodStep2(["two-pointers"], { "two-pointers": { rungs: ladder(6), start } });
  const r = await practiceRig({
    step1: () => {
      const plan = proposal("related", id) as unknown as PracticePlanAnswer;
      plan.recipes[1]!.match!.weak = [finding];
      return { ...plan };
    },
    step2: (_, _n, text) => { prompt = text; return answer(); },
  }, { autoLadders: () => false });
  try {
    const { db } = deps(r);
    id = addCourse(r);
    startConcept(r, "cd-03");
    const assisted = attempt(r, id, 1, "assisted");
    start.passes = [attempt(r, id, 1)];
    const miss = attempt(r, id, 2, "miss");
    finding = insertWeak(db, { entryId: id, attemptId: miss, rung: 2, why: "The markers crossed." }, deps(r).clock);
    const later = attempt(r, id, 2, "miss");
    insertWeak(db, { entryId: id, attemptId: later, rung: 2, why: "The explanation omitted units." }, deps(r).clock);
    patchEntry(db, id, { phase: "climbing", rung: 2 });
    r.f.now.value = new Date(r.f.now.value.getTime() + 7 * 86400000);
    await approvePlan(r);
    syncNew(deps(r));
    const local = () => entryByKey(db, "cd", "two-pointers")!;
    assert.equal(local().joinedNewDay, today(r), "the second course's own first day");
    assert.equal(local().relatedTo, id);
    r.planner.planSection("cd", local().section!, "missing");
    await r.planner.idle();
    assert.match(prompt, /related work in another course/);
    assert.match(prompt, /Demand 3/);
    assert.match(prompt, /"result":"miss"/);
    assert.deepEqual([local().rung, local().startReason, local().phase], [4, reason, "new"]);
    assert.equal(rungsOf(db, local().id).length, 6);
    const ctx: Step2Context = {
      entries: [{ key: local().key, recipe: way, related: relatedSkills(db, [local()]).get(local().key) }],
      allowed: { outsideSites: false, codeBox: false, paper: true, microphone: true, languages: [] },
      bank: new Map(), sourceUrls: new Set(), brokenUrls: new Set(),
    };
    const problems = () => step2Problems(answer() as unknown as Parameters<typeof step2Problems>[0], ctx);
    assert.deepEqual(problems(), []);
    start.passes = [assisted];
    assert.match(problems().join(" "), /only clean pass/);
    start.passes = [];
    assert.match(problems().join(" "), /clean pass attempt ids/);
    assert.equal(r.planner.setEntryStart("cd", local().key, 1), local().id);
    assert.equal(local().rung, 1);
    assert.equal(entryById(db, id)!.rung, 2);
    await r.writer.writeNow([local().id]);
    assert.match(r.model.seen.at(-1)!.prompt, /The markers crossed/);
    assert.doesNotMatch(r.model.seen.at(-1)!.prompt, /omitted units/);
    assert.equal(weakById(db, finding)?.answeredBy, null, "context alone cannot settle another skill's finding");
  } finally {
    r.dispose();
  }
});
