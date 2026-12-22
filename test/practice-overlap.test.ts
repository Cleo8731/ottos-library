// The same note can support one performance in two courses and a different one in a third.
import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate, openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { addDays } from "../src/core/review/days.ts";
import { skipConcept } from "../src/core/review/targets.ts";
import { addGoal, updateGoal } from "../src/core/review/goals.ts";
import { startMemory } from "../src/core/review/memory.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { entryTarget, loadTargetContext } from "../src/core/practice/targets.ts";
import { homePractice, practicePage } from "../src/core/practice/lists.ts";
import { allEntries, applyConcepts, entryById, entryByKey, getPlan, insertEntry, saveLadderProblem, reached, patchEntry, replaceRungs, rungsOf } from "../src/core/practice/store.ts";
import { attemptsOf, insertAttempt, insertItem, itemsOfEntry, setItemState, waitingItem, withdrawForNote } from "../src/core/practice/items.ts";
import { recordResult, syncNew, tooEasy } from "../src/core/practice/rules.ts";
import { replayEntry } from "../src/core/practice/replay.ts";
import { nextPlanOf } from "../src/core/practice/partners.ts";
import { PracticeSchedules } from "../src/core/practice/schedules.ts";
import { fileSourceById, insertFileSource, saveFileProblems, setFileTicked } from "../src/core/practice/files-store.ts";
import { bankGivenElsewhere, releaseProblem, reserveProblem } from "../src/core/practice/exposure.ts";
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
const plain: ItemSpec = { origin: "written", alsoUses: [], bank: null, name: null, url: null, like: "Trace the two markers.", insight: "Only one marker moves.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
const ladder = (count: number, item = plain) => Array.from({ length: count }, (_, i) => ({ number: i + 1, kind: i === 0 ? "plain" as const : "harder" as const, items: [{ ...item, insight: `Demand ${i + 1}. ${item.insight}` }] }));

test("migration 68 keeps every attempt on one skill, one ladder and one Library problem", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 68));
  try {
    db.exec(`
      INSERT INTO practice_entries (id, kind, subject_code, key, concept_key, note_id, title, phase, rung, created_at, performance, same_as) VALUES
        (1, 'skill', 'tr', 'map', 'map', 'tr-01', 'Mapping', 'climbing', 2, '2026-01-02', 'Plot a path', NULL),
        (2, 'skill', 'pr', 'path', 'path', 'tr-01', 'Paths', 'new', 1, '2026-01-03', 'Plot it', 1);
      INSERT INTO practice_rungs (entry_id, number, kind, items, planned_at) VALUES
        (1, 1, 'plain', '[]', '2026-01-02'), (1, 2, 'mixed', '[]', '2026-01-02');
      INSERT INTO practice_bank (subject_code, key, origin, title, url, added_at) VALUES
        ('tr','trail','plan','Find the fork','https://paths.example/fork','2026-01-02'),
        ('pr','route','plan','Find a fork','https://www.paths.example/fork/','2026-01-03');
      INSERT INTO practice_items (entry_id, rung, slot, spec, content, basis, state, written_at, study_day) VALUES
        (1,1,1,'{"origin":"bank","bank":"trail"}','{}','key_points','finished','2026-01-02','2026-01-02'),
        (2,2,1,'{"origin":"bank","bank":"route"}','{}','key_points','finished','2026-01-03','2026-01-03');
      INSERT INTO practice_attempts (item_id, entry_id, rung, phase, counted_as, finished_at, created_at, study_day)
        SELECT id, entry_id, rung, 'climbing', 'pass', written_at, written_at, study_day FROM practice_items;
    `);
    migrate(db, MIGRATIONS);
    const [skill] = allEntries(db);
    assert.deepEqual(allEntries(db).map((e) => [e.id, e.rung, e.task]), [[1, 2, "Plot a path"]]);
    assert.deepEqual(skill!.courses.map((c) => [c.key, c.target]), [["map", 2], ["path", 2]]);
    assert.deepEqual(attemptsOf(db, 1).map((a) => a.id), [1, 2]);
    assert.equal(rungsOf(db, 1).length, 2);
    assert.deepEqual(db.prepare("SELECT problem_id FROM practice_items").all().map((i) => i.problem_id), [1, 1]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM practice_bank").get()?.n, 1);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});

test("migration 71 keeps every bank note needed and practised, including problems still awaiting approval", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 71));
  try {
    db.exec(`
      INSERT INTO practice_bank (id, subject_code, key, origin, title, added_at)
        VALUES (1, 'tr', 'paths', 'plan', 'Find a path', '2026-01-01');
      INSERT INTO practice_problem_notes VALUES (1, 'tr-01'), (1, 'tr-02');
      INSERT INTO practice_plans (subject_code, status, plan, started_at)
        VALUES ('tr', 'ready', '{"bank":[{"key":"turn","skills":["map","signs"]},{"key":"hill","skills":["slope"]}]}', '2026-01-01');
    `);
    migrate(db, MIGRATIONS);
    assert.deepEqual(db.prepare("SELECT * FROM practice_problem_notes ORDER BY note_id").all().map((n) => [n.note_id, n.needed, n.practised, n.other_way]),
      [["tr-01", 1, 1, 0], ["tr-02", 1, 1, 0]]);
    assert.equal(db.prepare("SELECT beyond FROM practice_bank").get()?.beyond, null);
    assert.deepEqual(getPlan(db, "tr")?.plan?.bank, [
      { key: "turn", needs: ["map", "signs"], practises: ["map", "signs"], otherWays: [], beyond: null },
      { key: "hill", needs: ["slope"], practises: ["slope"], otherWays: [], beyond: null },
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
  const id = insertEntry(db, { kind: "skill", subject: code, key, section: "Trails", position: 1, conceptKey: key, noteId: "cd-03", title: "Trace two markers", task: code === "pr" ? "Prove it" : "Trace both markers", recipe: how }, clock);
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

const proposal = (kind: "same" | "different" | "related", id: number, target = 3) => goodStep1({
  recipes: [
    { concept: "binary-search", recipe: recipe() },
    { concept: "two-pointers", recipe: recipe(), task: kind === "same" ? "Trace both markers" : "Prove the stopping condition",
      reuse: kind === "same" ? id : null, target: kind === "same" ? target : null },
  ],
});

test("writers reserve one file problem by id, and an unrelated file with the same words stays distinct", async () => {
  const r = await practiceRig({}, { autoLadders: () => false });
  try {
    const { db, clock } = deps(r);
    await approvePlan(r);
    const a = entryByKey(db, "cd", "two-pointers")!;
    const b = entryById(db, addCourse(r))!;
    startConcept(r, "cd-03");
    syncNew(deps(r));
    const file = (subject: string, fileId: string, key: string) => {
      const id = insertFileSource(db, subject, { fileId, fileName: "map.pdf", title: "Exercises" }, clock);
      const [saved] = saveFileProblems(db, subject, fileSourceById(db, subject, id)!, [{
        key, statement: "Where is the right marker now?", title: key, summary: "Locate the right marker.", solution: null, difficulty: 2,
        needsFigure: false, needs: [], practises: [], otherWays: [], beyond: null, ref: { page: 3, label: "Exercise 2" },
      }], clock);
      return { ...plain, origin: "bank" as const, like: null, bank: saved!.key };
    };
    const original = file("cd", "markers", "right");
    const copy = file("tr", "markers", "copy");
    const other = file("tr", "paths", "right");
    assert.equal(copy.bank, original.bank);
    replaceRungs(db, a.id, ladder(1, original), null);
    replaceRungs(db, b.id, ladder(1, copy), null);
    const results = await r.writer.writeNow([a.id, b.id]);
    assert.ok(results.every((x) => x.ok), JSON.stringify(results));
    const first = waitingItem(db, a.id)!;
    const second = waitingItem(db, b.id)!;
    assert.equal(first.spec.origin, "bank");
    assert.equal(first.content.statement, "Where is the right marker now?");
    assert.deepEqual([second.spec.origin, second.spec.modelledOn], ["written", "right"]);
    recordResult(deps(r), { itemId: first.id, outcome: "pass" });
    assert.equal(bankGivenElsewhere(db, b, copy), true);
    assert.equal(bankGivenElsewhere(db, b, other), false);
    const claim = reserveProblem(db, b, other)!;
    assert.ok(claim);
    releaseProblem(db, claim);
    const link = "https://puzzles.example/markers";
    assert.equal(saveLadderProblem(db, "cd", "Markers", link), saveLadderProblem(db, "tr", "Map", link + "/#start"));
    setItemState(db, second.id, "withdrawn");
    const old = insertItem(db, { entryId: b.id, rung: 1, slot: 1, kind: "ladder", layer: "skill", spec: copy, content: first.content, basis: first.basis, referenceBy: first.referenceBy });
    const opened = await r.writer.openItem(b.id);
    assert.ok(opened.ok);
    assert.equal(opened.item.spec.modelledOn, "right");
    assert.equal(itemsOfEntry(db, b.id).find((i) => i.id === old)?.state, "withdrawn");
  } finally {
    r.dispose();
  }
});

test("a file may supply a skill only while an active holder offers it", async () => {
  let id = 0;
  const r = await practiceRig({ step1: () => proposal("same", id) }, { autoLadders: () => false });
  try {
    const { db, clock } = deps(r);
    id = addCourse(r);
    await approvePlan(r);
    const file = { fileId: "paths", title: "Maps", fileName: "maps.txt" };
    const source = insertFileSource(db, "cd", file, clock);
    const [problem] = saveFileProblems(db, "cd", fileSourceById(db, "cd", source)!, [{
      key: "roads", statement: "Which road is shorter?", summary: "Find the distance.", title: "Roads", solution: null,
      needs: ["two-pointers"], practises: ["two-pointers"], otherWays: [], beyond: null, difficulty: 1, needsFigure: false, ref: { page: null, label: "Part A" },
    }]);
    assert.equal(db.prepare("SELECT entry_id FROM practice_problem_skills WHERE problem_id = ?").get(problem!.id)?.entry_id, id);
    replaceRungs(db, id, ladder(2, { ...plain, origin: "bank", like: null, bank: "roads" }), null);
    const next = () => nextPlanOf(db, entryById(db, id)!)?.spec.origin;
    assert.equal(next(), "bank");
    setFileTicked(db, "cd", source, false);
    assert.equal(next(), "written");
    assert.equal(insertFileSource(db, "tr", file, clock), source);
    assert.equal(next(), "bank");
    db.exec("UPDATE plan_concepts SET status = 'dropped' WHERE subject_code = 'tr'");
    assert.equal(next(), "written");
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
      key: "walk", statement: "Which marker moves next?", title: "Markers", summary: "Move one marker.", solution: null, difficulty: 1, needsFigure: false, needs: [], practises: [], otherWays: [], beyond: null,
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

test("a skill reused by the planner keeps one history, waiting row and ladder under either course and either section", async () => {
  let id = 0;
  let prompt = "";
  const r = await practiceRig({ step1: (_, text) => { prompt = text; return proposal("same", id); } }, { autoLadders: () => false });
  try {
    const { db } = deps(r);
    id = addCourse(r);
    r.planner.setUp("cd");
    await r.planner.idle();
    assert.match(prompt, /Library skill for two-pointers/);
    assert.doesNotMatch(prompt, /Library skill for binary-search/);
    assert.match(prompt, /Demand 3/);
    assert.equal(getPlan(db, "cd")?.status, "ready");
    assert.deepEqual(r.planner.approve("cd"), { ok: true });
    const local = entryByKey(db, "cd", "two-pointers")!;
    assert.equal(local.id, id);
    assert.equal(entryByKey(db, "cd", local.key)?.id, id);
    assert.equal(rungsOf(db, local.id).length, 3);
    assert.equal(weakCandidates(db, "cd").find((c) => c.key === local.key)?.rungs.length, 3);
    const page = (subjects: string[] | null, sections: string[] | null = null) => practicePage(deps(r), { subjects, sections, sort: "best" });
    assert.deepEqual(page(["cd", "tr"]).waiting.flatMap((g) => g.rows).filter((x) => x.noteId === "cd-03").map((x) => x.entryId), [id]);
    startConcept(r, "cd-03");
    for (const subjects of [["tr"], ["cd"], ["tr", "cd"], null]) {
      const rows = page(subjects).fresh.tier2;
      assert.deepEqual(rows.map((x) => x.entryId), [id]);
      assert.equal(rows[0]!.subjectName, subjects?.length === 1 ? subjects[0] === "tr" ? "Trail maps" : "Coding" : "Trail maps, Coding");
    }
    for (const section of [filterSectionKey("tr", "Trails"), filterSectionKey("cd", local.section!)]) assert.equal(page(null, [section]).fresh.count, 1);
    assert.equal(homePractice(deps(r)).fresh, 1);
    assert.equal(allEntries(db).length, 2);
    await r.writer.writeNow([local.id]);
    const waiting = waitingItem(db, id)!;
    assert.deepEqual(withdrawForNote(db, "cd-03"), [id]);
    assert.equal(waitingItem(db, local.id), null);
    await r.writer.writeNow([id]);
    const replacement = waitingItem(db, local.id)!;
    assert.notEqual(replacement.id, waiting.id);
    setItemState(db, replacement.id, "started");
    assert.deepEqual(withdrawForNote(db, "cd-03"), []);
    r.planner.planSection("cd", local.section!, "all");
    await r.planner.idle();
    assert.equal(rungsOf(db, local.id).length, 3);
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

test("a higher target adds rungs to a mastered skill and preserves its upkeep and both courses' history", async () => {
  let id = 0;
  const r = await practiceRig({
    step1: () => proposal("same", id, 5),
    step2: (_section, _n, text) => {
      assert.match(text, /only 2 additional rungs/);
      return goodStep2(["two-pointers"], { "two-pointers": { rungs: ladder(2) } });
    },
  }, { autoLadders: () => false });
  try {
    const { db, clock } = deps(r);
    id = addCourse(r);
    startConcept(r, "cd-03");
    syncNew(deps(r));
    const pass = async () => {
      const [out] = await r.writer.writeNow([id]);
      assert.ok(out?.ok, JSON.stringify(out));
      recordResult(deps(r), { itemId: waitingItem(db, id)!.id, outcome: "pass" });
      r.f.now.value = new Date(clock().getTime() + 86400000);
    };
    for (let n = 0; n < 4; n++) await pass();
    const mastered = entryById(db, id)!;
    const before = rungsOf(db, id);
    assert.ok(mastered.memory);
    assert.equal(mastered.phase, "mastered");
    await approvePlan(r);
    const local = () => entryByKey(db, "cd", "two-pointers")!;
    const first = () => entryByKey(db, "tr", "markers")!;
    r.planner.planSection("cd", local().section!, "missing");
    await r.planner.idle();
    assert.deepEqual([first().target, local().target, first().rung, local().phase], [3, 5, 4, "climbing"]);
    assert.deepEqual(rungsOf(db, id).slice(0, 3), before);
    assert.equal(rungsOf(db, id).length, 5);
    assert.deepEqual(first().memory, mastered.memory);
    // Filtered to the course that needs only 3 rungs, the skill past rung 3 is mastered there; it climbs on for the other course.
    const trOnly = practicePage(deps(r), { subjects: ["tr"], sort: "best" });
    assert.equal(trOnly.inProgress.count, 0);
    assert.deepEqual(trOnly.mastered.map((row) => [row.entryId, row.phase, row.target, row.inProgressFor]), [[id, "mastered", 3, "Coding"]]);
    const both = practicePage(deps(r), { subjects: null, sort: "best" });
    assert.deepEqual([both.inProgress.tier2.map((row) => [row.entryId, row.target, row.inProgressFor]), both.mastered.length], [[[id, 5, undefined]], 0]);
    assert.equal(practicePage(deps(r), { subjects: ["cd"], sort: "best" }).inProgress.tier2[0]?.entryId, id);
    assert.equal(reached(first()), true);
    assert.equal(reached(local()), false);
    const cap = insertEntry(db, { kind: "capstone", subject: "tr", key: "route", title: "Survey a route", section: "Trails",
      position: 2, conceptKey: null, noteId: null, needs: ["markers"], recipe: way }, clock);
    assert.ok(syncNew(deps(r)).includes(cap));
    await pass();
    assert.deepEqual([first().rung, local().rung, attemptsOf(db, id).length], [5, 5, 5]);
    assert.equal(replayEntry(db, id)?.rung, 5);
    db.exec("UPDATE course_plans SET status = 'paused' WHERE subject_code = 'cd'");
    assert.equal(rungsOf(db, id).length, 3);
    db.exec("UPDATE course_plans SET status = 'approved' WHERE subject_code = 'cd'");
    db.exec("UPDATE subjects SET priority = 'off' WHERE code = 'cd'");
    syncNew(deps(r));
    assert.equal(rungsOf(db, id).length, 3);
    assert.equal(first().phase, "mastered");
    assert.equal(replayEntry(db, id)?.phase, "mastered");
    db.exec("UPDATE subjects SET priority = 'off' WHERE code = 'tr'");
    assert.equal(allEntries(db).length, 0);
    await r.writer.writeNow([id]);
    assert.equal(waitingItem(db, id), null);
    db.exec("UPDATE subjects SET priority = 'medium'");
    syncNew(deps(r));
    assert.equal(first().rung, 5);
    await pass();
    assert.equal(local().phase, "mastered");
    assert.ok(local().memory!.moved > mastered.memory.moved);
    assert.equal(attemptsOf(db, id).length, 6);
    assert.equal(replayEntry(db, id)?.phase, "mastered");
    assert.deepEqual(replayEntry(db, id)?.memory, local().memory);
  } finally {
    r.dispose();
  }
});

test("a judge can name a prerequisite task held only by another course", async () => {
  const r = await practiceRig({}, { autoLadders: () => false });
  try {
    const { db } = deps(r);
    const earlier = addCourse(r);
    await approvePlan(r);
    const problem = entryByKey(db, "cd", "binary-search")!;
    db.exec(`UPDATE plan_concepts SET entry = json_set(entry, '$.prerequisites', json_array('two-pointers'))
             WHERE subject_code = 'cd' AND key = 'binary-search'`);
    const linked = weakCandidates(db, "cd", problem).find((s) => s.key === "@" + earlier);
    assert.ok(linked);
    startConcept(r, "cd-03");
    startConcept(r, "cd-02");
    syncNew(deps(r));
    replaceRungs(db, problem.id, ladder(2), null);
    await r.writer.writeNow([problem.id]);
    const result = recordResult(deps(r), { itemId: waitingItem(db, problem.id)!.id, outcome: "miss",
      weak: [{ key: linked.key, rung: 2, why: "The second marker stopped early." }] });
    assert.deepEqual(result.weakEntryIds, [earlier]);
    assert.equal(weakOfAttempt(db, result.attemptId)[0]?.entryId, earlier);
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
    const duplicate = proposal("same", id) as unknown as PracticePlanAnswer;
    duplicate.recipes[1]!.reuse = null;
    duplicate.recipes[1]!.task = " trace   BOTH markers ";
    assert.match(step1Problems(duplicate, ctx).join(" "), /already exists/);
    startConcept(r, "cd-03");
    patchEntry(db, id, { phase: "climbing", rung: 2 });
    for (let n = 1; n <= 4; n++) attempt(r, id, 1, "pass", `Program ${n}`);
    await approvePlan(r);
    const proof = entryByKey(db, "cd", "two-pointers")!;
    assert.notEqual(proof.id, id);
    assert.equal(proof.task, "Prove the stopping condition");
    replaceRungs(db, proof.id, ladder(3), null);
    syncNew(deps(r));
    skipConcept(db, "cd-03", 0.85, deps(r).clock);
    const context = loadTargetContext(db, today(r));
    assert.equal(entryTarget(context, proof), 0.85);
    assert.equal(entryTarget(context, entryById(db, id)!), 0.85);
    await r.writer.writeNow([proof.id]);
    const item = waitingItem(db, proof.id)!;
    const last = r.model.seen.at(-1)!.prompt;
    assert.doesNotMatch(last, /Program 4/);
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

test("a ladder planned ahead gets a suggestion from work done before the skill opens", async () => {
  let clean = 0;
  const r = await practiceRig({
    step2: (_section, _n, prompt) => {
      assert.match(prompt, /Suggest only a start/);
      assert.match(prompt, /Trace both markers/);
      return goodStep2(["two-pointers"], { "two-pointers": { rungs: [], start: {
        rung: 2, passes: [clean], reason: "You traced the markers correctly on the shorter path.",
      } } });
    },
  });
  try {
    const { db } = deps(r);
    await approvePlan(r);
    const skill = entryByKey(db, "cd", "two-pointers")!;
    replaceRungs(db, skill.id, ladder(4), null);
    const prior = addCourse(r);
    clean = attempt(r, prior, 1);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    assert.equal(entryById(db, skill.id)?.startPlanned, 2);
    assert.equal(rungsOf(db, skill.id).length, 4);
    assert.equal(r.planner.setEntryStart("cd", skill.key, 1), skill.id);
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    assert.equal(entryById(db, skill.id)?.startChosen, 1);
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
    step1: () => proposal("related", id),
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
    r.planner.planSection("cd", local().section!, "missing");
    await r.planner.idle();
    assert.match(prompt, /related work/);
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
    assert.match(prompt, /The markers crossed/);
    assert.doesNotMatch(r.model.seen.at(-1)!.prompt, /omitted units/);
    assert.equal(weakById(db, finding)?.answeredBy, null, "context alone cannot settle another skill's finding");
  } finally {
    r.dispose();
  }
});
