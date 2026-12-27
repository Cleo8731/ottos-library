// Practice, milestone 3 slice 1 step 1a (PD-12 to PD-16, PD-32, PD-33, PD-35, PD-44): the tables, the job and its Settings row, the
// subject's practice plan with its checks and its yes, a section's ladders, and the Practice settings. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_FIVE_HOUR_STOP, PlanUsage } from "../src/core/calls/plan-usage.ts";
import { JOBS, SETTINGS_JOBS, JOB_INFO, groupOfJob } from "../src/core/calls/jobs.ts";
import { settingsView } from "../src/core/calls/settings.ts";
import { dockerCodeChecking } from "../src/core/containers/code-tool.ts";
import { ToolFinder } from "../src/core/containers/finder.ts";
import { recordContainer } from "../src/core/containers/store.ts";
import { openDbFile, schemaVersion } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { PracticePlanner, carriedEdits } from "../src/core/practice/planner.ts";
import { checkOutput } from "../src/core/calls/output-shape.ts";
import { PageReads, recipeProblems, step1Problems, step1Schema, step2Problems, step2Shape, type Step1Context, type Step2Context } from "../src/core/practice/shapes.ts";
import { recipeShort } from "../src/core/practice/step2.ts";
import { allowedFor, bankOf, entriesOf, getPlan, getSettings, rungsOf, sectionRun, sectionRuns, sourcesOf } from "../src/core/practice/store.ts";
import { practiceView } from "../src/core/practice/view.ts";
import { insertMore, updateMore } from "../src/core/librarian/state.ts";
import { JOB_GROUPS } from "../src/shared/settings.ts";
import type { Allowed, PracticePlanAnswer, Recipe } from "../src/shared/practice.ts";
import { FakeNetwork, FakeRunner } from "./helpers/fake-docker.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { firstRun, fixture } from "./helpers/librarian-fixture.ts";
import { LEETCODE, LIST, capstone, goodStep1, goodStep2, practiceRig, recipe, startConcept, withUserList, type Answer, type PracticeRig } from "./helpers/practice-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const subjectView = (r: PracticeRig) => practiceView(r.f.study.db, r.planner).subjects.find((s) => s.subject === "cd")!;
const count = (r: PracticeRig, table: string): number => (r.f.study.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const practiceCalls = (r: PracticeRig): number => (r.f.study.db.prepare("SELECT COUNT(*) AS n FROM model_calls WHERE job = 'practice_planner'").get() as { n: number }).n;

/** Plans the course's Practice and waits for the yes page. */
async function planned(r: PracticeRig): Promise<void> {
  assert.deepEqual(r.planner.setUp("cd"), { ok: true });
  await r.planner.idle();
  assert.equal(getPlan(r.f.study.db, "cd")?.status, "ready");
}

/** Plans and approves. */
async function approved(r: PracticeRig): Promise<void> {
  await planned(r);
  assert.deepEqual(r.planner.approve("cd"), { ok: true });
  await r.planner.idle();
}

test("a way to practise is said in a few words for a menu's line: where the work is done, then how it is checked", () => {
  const way = (over: Partial<Recipe>): Recipe => ({ workspaces: ["text_box"], checks: ["judge"], codeLanguage: null, microphone: false, sources: [], reason: "", ...over });
  assert.equal(recipeShort(way({})), "In the app, typed; checked by key points");
  assert.equal(recipeShort(way({ microphone: true })), "In the app, typed, with the microphone; checked by key points");
  assert.equal(recipeShort(way({ workspaces: ["code_box"], checks: ["tests"], codeLanguage: "python" })), "In the app, code (python); checked by tests");
  // An outside site is named by its address, once however many of its pages the recipe names; with no address it is "an outside site".
  assert.equal(recipeShort(way({ workspaces: ["outside_site", "paper"], checks: ["outside_verdict", "answer_key", "ticks"], sources: [LEETCODE, `${LEETCODE}/two-sum`] })), "On leetcode.example or on paper, with a photo; checked by the site's verdict, an answer key and your own ticks");
  assert.equal(recipeShort(way({ workspaces: ["outside_site"], checks: ["outside_verdict"] })), "On an outside site; checked by the site's verdict");
});

// ---- The tables, the job and the Settings row ----------------------------------------------------------------------------

test("migration 22 makes the Practice tables on a new database and on a migration-21 one, and keeps what was there", () => {
  assert.ok(MIGRATIONS.some((m) => m.version === 22));
  const dir = mkdtempSync(join(tmpdir(), "otto-test-"));
  try {
    const file = join(dir, "study.db");
    const old = openDbFile(file, MIGRATIONS.filter((m) => m.version <= 21));
    assert.equal(schemaVersion(old), 21);
    old.prepare("INSERT INTO tool_offers_dismissed (subject_code, dismissed_at) VALUES ('CD', '2026-11-30T00:00:00Z')").run();
    old.close();
    const db = openDbFile(file);
    try {
      assert.equal(schemaVersion(db), MIGRATIONS.at(-1)?.version);
      assert.ok(db.prepare("SELECT 1 FROM tool_offers_dismissed WHERE subject_code = 'CD'").get() !== undefined);
      const columns = (table: string): string[] => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      for (const table of ["practice_settings", "practice_plans", "practice_offers_dismissed", "practice_sources", "practice_bank", "practice_entries", "practice_rungs", "practice_sections"]) {
        assert.ok(columns(table).length > 0, `${table} exists`);
      }
      // An entry has room for a rehearsal (no subject, no section, a goal) and for what the later steps keep on it.
      for (const c of ["kind", "subject_code", "section", "goal_id", "concept_key", "recipe", "needs", "phase", "rung", "two_pass", "fsrs", "mastered_day", "back_to_rung"]) assert.ok(columns("practice_entries").includes(c), c);
      db.prepare("INSERT INTO practice_entries (kind, key, title, created_at) VALUES ('rehearsal', 'mock', 'A mock exam', '2026-12-01T00:00:00Z')").run();
      assert.equal((db.prepare("SELECT phase, rung FROM practice_entries").get() as { phase: string; rung: number }).phase, "new");
      assert.throws(() => db.prepare("INSERT INTO practice_entries (kind, key, title, created_at) VALUES ('other', 'x', 'x', 'x')").run());
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Practice planning is a Settings row in a new Practice group: Opus at high effort, with two hours", () => {
  assert.deepEqual({ model: JOBS.practice_planner.model, effort: JOBS.practice_planner.effort, timeoutMs: JOBS.practice_planner.timeoutMs }, { model: "claude-opus-5-5", effort: "high", timeoutMs: 7_200_000 });
  assert.ok((SETTINGS_JOBS as readonly string[]).includes("practice_planner"));
  assert.equal(groupOfJob("practice_planner"), "practice");
  assert.equal(JOB_INFO.practice_planner.label, "Practice planning");
  assert.deepEqual(JOB_GROUPS.map((g) => g.id), ["library", "learn", "review", "practice"]);
  const study = tempStudy();
  try {
    const row = settingsView(study.db).find((j) => j.job === "practice_planner");
    assert.deepEqual([row?.group, row?.model, row?.effort], ["practice", "claude-opus-5-5", "high"]);
  } finally {
    study.dispose();
  }
});

// ---- Step 1's checks -------------------------------------------------------------------------------------------------------------

const ALLOWED: Allowed = { outsideSites: true, codeBox: false, paper: true, microphone: true, languages: [] };
const ctx1 = (over: Partial<Step1Context> = {}): Step1Context => {
  const reads = new PageReads();
  reads.note(`${LEETCODE}/x`, false);
  reads.note(LIST, true);
  return { applyKeys: ["binary-search", "two-pointers"], conceptKeys: new Set(["hash-map", "binary-search", "two-pointers"]), allowed: ALLOWED, userLinks: [], reads, ...over };
};
const answerOf = (over: Answer = {}): PracticePlanAnswer => goodStep1(over) as unknown as PracticePlanAnswer;

test("bank problems name at least one practice skill and separate required concepts from alternative methods", () => {
  const answer = (ideas: Answer) => answerOf({ bank: [{ ...answerOf().bank[0], ...ideas }] });
  assert.deepEqual(step1Problems(answer({ needs: [], practises: ["binary-search", "two-pointers"] }), ctx1()), []);
  assert.deepEqual(step1Problems(answer({ needs: ["binary-search", "two-pointers"], practises: ["binary-search", "two-pointers"] }), ctx1()), []);
  assert.ok(!step1Schema.safeParse(answer({ practises: [] })).success);
  assert.ok(!step1Schema.safeParse(answer({ beyond: " " })).success);
  assert.match(step1Problems(answer({ otherWays: ["two-pointers"] }), ctx1()).join(" "), /every solution requires/);
  for (const list of ["needs", "practises", "otherWays"]) {
    assert.match(step1Problems(answer({ [list]: ["ghost"] }), ctx1()).join(" "), /replace "ghost"/);
  }
});

test("step 1's checks pass a good answer and name each thing wrong, one sentence each", () => {
  assert.deepEqual(step1Problems(answerOf(), ctx1()), []);
  const has = (problems: string[], text: RegExp): void => assert.ok(problems.some((p) => text.test(p)), `${text} in ${JSON.stringify(problems)}`);

  // Every Apply concept has a recipe, and only those.
  has(step1Problems(answerOf({ recipes: [{ concept: "binary-search", recipe: recipe() }, { concept: "hash-map", recipe: recipe() }] }), ctx1()), /"two-pointers" has no recipe/);
  has(step1Problems(answerOf({ recipes: [{ concept: "binary-search", recipe: recipe() }, { concept: "two-pointers", recipe: recipe() }, { concept: "hash-map", recipe: recipe() }] }), ctx1()), /"hash-map" is not an Apply concept/);
  // Every workspace and check is one the subject allows: no code box without a container, no outside site when it is switched off.
  has(step1Problems(answerOf({ recipes: [{ concept: "binary-search", recipe: recipe({ workspaces: ["code_box"], checks: ["tests"], codeLanguage: "python" }) }, { concept: "two-pointers", recipe: recipe() }] }), ctx1()), /code box is not allowed/);
  has(step1Problems(answerOf(), ctx1({ allowed: { ...ALLOWED, outsideSites: false } })), /turned outside sites off/);
  has(step1Problems(answerOf({ recipes: [{ concept: "binary-search", recipe: recipe({ checks: ["tests"] }) }, { concept: "two-pointers", recipe: recipe() }] }), ctx1()), /"tests" runs the user's code/);
  // Every bank problem and link named exists.
  has(step1Problems(answerOf({ bank: [{ ...(goodStep1().bank as Answer[])[0], source: "https://nowhere.example/" }] }), ctx1()), /source "https:\/\/nowhere.example\/" is not in your sources list/);
  has(step1Problems(answerOf({ bank: [{ ...(goodStep1().bank as Answer[])[0], needs: ["merge-sort"] }] }), ctx1()), /replace "merge-sort" with a concept key/);
  has(step1Problems(answerOf(), ctx1({ userLinks: ["https://mine.example/problems"] })), /learner's link https:\/\/mine.example\/problems is not in your sources list/);
  has(step1Problems(answerOf({ recipes: [{ concept: "binary-search", recipe: recipe({ workspaces: ["outside_site"], checks: ["judge"], sources: ["https://nowhere.example/"] }) }, { concept: "two-pointers", recipe: recipe() }] }), ctx1()), /not in your sources list/);
  // Capstones name real skills; no capstones needs a reason.
  has(step1Problems(answerOf({ capstones: [capstone({ needs: ["binary-search", "merge-sort"] })], noCapstones: null }), ctx1()), /"merge-sort", which is not an Apply concept/);
  has(step1Problems(answerOf({ noCapstones: null }), ctx1()), /with no capstones, say why/);
  has(step1Problems(answerOf({ capstones: [capstone()] }), ctx1()), /noCapstones must be null/);
  // The app never claims a site can be read when read_page did not read it (and never hides a refusal).
  has(step1Problems(answerOf({ sources: [{ ...(goodStep1().sources as Answer[])[0], canRead: "yes" }] }), ctx1()), /canRead is "yes" but read_page did not read/);
  has(step1Problems(answerOf({ sources: [{ ...(goodStep1().sources as Answer[])[1], canRead: "unknown" }] }), ctx1()), /read_page tried docs.example/);
  has(step1Problems(answerOf({ sources: [{ ...(goodStep1().sources as Answer[])[1], url: "https://fresh.example/", canRead: "no" }] }), ctx1()), /canRead is "no" but read_page was not refused/);
});

test("a recipe with a code box needs one of the subject's languages; the microphone needs the text box", () => {
  const code: Allowed = { ...ALLOWED, codeBox: true, languages: ["python"] };
  const ok = recipe({ workspaces: ["code_box"], checks: ["tests"], codeLanguage: "python" }) as unknown as Recipe;
  assert.deepEqual(recipeProblems(ok, "r", { allowed: code, sourceUrls: new Set() }), []);
  assert.match(recipeProblems({ ...ok, codeLanguage: "go" }, "r", { allowed: code, sourceUrls: new Set() }).join(" "), /one of: python/);
  assert.match(recipeProblems({ ...ok, microphone: true }, "r", { allowed: code, sourceUrls: new Set() }).join(" "), /microphone needs the text_box/);
});

// ---- Step 1: the plan and its yes --------------------------------------------------------------------------------------------

test("step 1 plans the subject, tries the links with read_page, and nothing is written before the yes", async () => {
  const r = await practiceRig({ step1: () => goodStep1(withUserList()) });
  try {
    r.planner.addLink("cd", LIST, "Use the free problems only");
    r.planner.setWords("cd", "Prefer LeetCode where a problem fits");
    await planned(r);
    assert.deepEqual(r.calls, ["step1"]);
    const prompt = r.model.seen[0]?.prompt ?? "";
    assert.match(prompt, /Use the free problems only/);
    assert.match(prompt, /Prefer LeetCode where a problem fits/);
    assert.match(prompt, /binary-search: Binary search \[APPLY\]/);
    assert.match(prompt, /hash-map: Hash map \[Understand\]/);
    assert.match(prompt, /The code box: NOT possible/);
    // The planner is told that a site may refuse to be read, and never to get around it.
    assert.match(r.model.seen[0]?.options.systemPrompt as string, /never try to get around such a check/);

    const view = subjectView(r);
    assert.equal(view.stage, "ready");
    assert.deepEqual(view.yes?.skills.map((s) => [s.key, s.section, s.presetId]), [["binary-search", "Basics", "planned"], ["two-pointers", "Patterns", "planned"]]);
    assert.deepEqual(view.yes?.sources.map((s) => [s.title, s.origin, s.canRead, s.ticked]), [["LeetCode", "found", "no", true], ["Search docs list", "user", "yes", true]]);
    assert.equal(view.yes?.noCapstones !== null, true);
    // Each skill's menu leads with the planner's own way in a few words; the ways the subject allows follow it.
    assert.deepEqual(view.yes?.skills.map((s) => s.planned), ["On leetcode.example or in the app, typed; checked by the site's verdict and key points", "In the app, typed; checked by key points"]);
    assert.deepEqual(view.yes?.presets.map((p) => p.id), ["app_text", "outside", "paper"]);
    // The user's link was read and the page the app could not read is marked so.
    for (const table of ["practice_entries", "practice_bank", "practice_rungs"]) assert.equal(count(r, table), 0, `${table} is empty before the yes`);
    assert.deepEqual(sourcesOf(r.f.study.db, "cd").map((s) => [s.origin, s.url]), [["user", LIST]]);
  } finally {
    r.dispose();
  }
});

test("a bad answer goes back to the planner once, inside the same call; one refused twice fails and makes nothing", async () => {
  const r = await practiceRig({ step1: (n) => (n === 1 ? goodStep1({ recipes: [{ concept: "binary-search", recipe: recipe() }] }) : goodStep1()) });
  try {
    await planned(r);
    assert.equal(practiceCalls(r), 1, "one call");
    assert.equal((r.f.study.db.prepare("SELECT attempts FROM model_calls WHERE job = 'practice_planner'").get() as { attempts: number }).attempts, 2, "the first answer was refused and asked for again");
  } finally {
    r.dispose();
  }
  const bad = await practiceRig({ step1: () => goodStep1({ recipes: [] }) });
  try {
    bad.planner.setUp("cd");
    await bad.planner.idle();
    const plan = getPlan(bad.f.study.db, "cd");
    assert.equal(plan?.status, "failed");
    assert.match(plan?.note ?? "", /did not pass the app's checks, even after a rewrite/);
    assert.match(plan?.note ?? "", /^The Practice plan did not work out\./);
    assert.equal(subjectView(bad).stage, "failed");
    assert.equal(bad.calls.length, 1, "it is not started again by itself");
    assert.equal(count(bad, "practice_entries"), 0);
  } finally {
    bad.dispose();
  }
});

test("a failed call (a usage limit) shows with Try again, and Try again plans it", async () => {
  let n = 0;
  const r = await practiceRig({ step1: () => (++n === 1 ? "limit" : goodStep1()) });
  try {
    r.planner.setUp("cd");
    await r.planner.idle();
    assert.equal(getPlan(r.f.study.db, "cd")?.status, "failed");
    assert.match(getPlan(r.f.study.db, "cd")?.note ?? "", /usage limit/);
    await planned(r);
    assert.equal(r.calls.length, 2);
  } finally {
    r.dispose();
  }
});

test("a subject with no Apply concepts gets no Practice, with no call, and its card says so", async () => {
  const r = await practiceRig({}, { approveCourse: false });
  try {
    r.f.librarian.setDepth("cd", "binary-search", "Understand");
    r.f.librarian.setDepth("cd", "two-pointers", "Recognize");
    r.f.librarian.approve("cd");
    await r.f.librarian.idle();
    assert.equal(subjectView(r).stage, "none");
    assert.deepEqual(r.planner.setUp("cd"), { ok: true });
    await r.planner.idle();
    assert.equal(getPlan(r.f.study.db, "cd")?.status, "none");
    assert.equal(r.calls.length, 0);
    assert.equal(subjectView(r).stage, "none");

    // A skill arrives later (here written straight into the course, as a refine's yes would add one): the course is offered Practice.
    r.f.study.db.prepare("UPDATE plan_concepts SET depth = 'Apply' WHERE subject_code = 'cd' AND key = 'binary-search'").run();
    assert.equal(subjectView(r).stage, "offer");
  } finally {
    r.dispose();
  }
});

test("the yes makes one entry for each Apply concept and each capstone, all new; unticked sources and dropped capstones are left out", async () => {
  const two = capstone({ key: "whole-two", title: "Whole two" });
  const r = await practiceRig({ step1: () => goodStep1({ capstones: [capstone(), two], noCapstones: null }) });
  try {
    await planned(r);
    r.planner.setSourceTicked("cd", LIST, false);
    r.planner.setCapstoneDropped("cd", "whole-two", true);
    r.planner.setRecipe("cd", "two-pointers", "paper");
    assert.equal(count(r, "practice_entries"), 0, "the user's changes write nothing");
    assert.deepEqual(r.planner.approve("cd"), { ok: true });
    await r.planner.idle();

    const entries = entriesOf(r.f.study.db, "cd");
    assert.deepEqual(entries.map((e) => [e.kind, e.key, e.section, e.phase, e.rung, e.conceptKey, e.noteId]), [
      ["skill", "binary-search", "Basics", "new", 1, "binary-search", "cd-02"],
      ["skill", "two-pointers", "Patterns", "new", 1, "two-pointers", "cd-03"],
      ["capstone", "whole-searches", "Patterns", "new", 1, null, null],
    ]);
    assert.deepEqual(entries[2]?.needs, ["binary-search", "two-pointers"]);
    assert.ok((entries[2]?.position ?? 0) > (entries[1]?.position ?? 0), "a capstone sits just after its last skill");
    assert.deepEqual(entries[1]?.recipe?.workspaces, ["paper"], "the user's recipe, not the planner's");
    assert.deepEqual(entries[0]?.recipe?.sources, [LEETCODE]);
    assert.equal(getPlan(r.f.study.db, "cd")?.status, "approved");
    assert.deepEqual(sourcesOf(r.f.study.db, "cd").map((s) => [s.url, s.origin, s.ticked, s.canRead]), [[LEETCODE, "found", true, "no"], [LIST, "found", false, "yes"]]);
    // The problem found on a ticked source is in the bank; each entry shows no ladder yet.
    assert.deepEqual(bankOf(r.f.study.db, "cd").map((b) => [b.key, b.needs, b.origin]), [["two-sum", ["two-pointers"], "plan"]]);
    assert.equal(count(r, "practice_rungs"), 0);
    // Nothing has been started, so no ladder is planned yet.
    assert.equal(r.calls.length, 1);
    assert.equal(subjectView(r).stage, "approved");
  } finally {
    r.dispose();
  }
});

test("Plan practice again keeps the user's changes where they still apply, and an entry keeps its place on its ladder", async () => {
  let n = 0;
  const r = await practiceRig({
    step1: () => {
      n += 1;
      // The second plan drops LeetCode's problem, adds a site, and changes binary search's recipe.
      return n === 1
        ? goodStep1()
        : goodStep1({
            sources: [
              { url: LEETCODE, title: "LeetCode", origin: "found", offers: "Coding problems with its own judge.", checksAnswers: true, account: "sign_in", canRead: "no" },
              { url: "https://other.example/set", title: "Other set", origin: "found", offers: "More problems.", checksAnswers: false, account: "none", canRead: "unknown" },
            ],
            recipes: [{ concept: "binary-search", reuse: 1, recipe: recipe({ workspaces: ["paper"], checks: ["judge"] }) }, { concept: "two-pointers", reuse: 2, recipe: recipe() }],
          });
    },
  });
  try {
    await planned(r);
    r.planner.setRecipe("cd", "two-pointers", "paper");
    r.planner.setSourceTicked("cd", LEETCODE, false);
    r.planner.approve("cd");
    // The user has begun the first skill: it is climbing, on rung 2.
    r.f.study.db.prepare("UPDATE practice_entries SET phase = 'climbing', rung = 2 WHERE key = 'binary-search'").run();

    // A new plan is made again, from the approved one; its yes page carries the user's choices.
    assert.deepEqual(r.planner.setUp("cd"), { ok: true });
    await r.planner.idle();
    const row = getPlan(r.f.study.db, "cd");
    assert.equal(row?.status, "ready");
    assert.deepEqual(Object.keys(row?.edits.recipes ?? {}), ["two-pointers"]);
    assert.deepEqual(row?.edits.unticked, [LEETCODE]);
    const yes = subjectView(r).yes;
    assert.deepEqual(yes?.skills.map((s) => [s.key, s.presetId, s.edited]), [["binary-search", "planned", false], ["two-pointers", "paper", true]]);
    assert.equal(yes?.sources.find((s) => s.url === LEETCODE)?.ticked, false);
    // The unticked site is not used: the binary search recipe was paper already, so nothing to move; the new site is ticked.
    assert.equal(yes?.sources.find((s) => s.url === "https://other.example/set")?.ticked, true);

    r.planner.approve("cd");
    const [first, second] = entriesOf(r.f.study.db, "cd");
    assert.deepEqual([first?.phase, first?.rung, first?.recipe?.workspaces], ["climbing", 2, ["paper"]], "the entry keeps where it is, and takes the new recipe");
    assert.deepEqual(second?.recipe?.workspaces, ["paper"]);
    assert.equal(count(r, "practice_entries"), 2, "no entry is made twice");
  } finally {
    r.dispose();
  }
});

test("a user's choice that the subject no longer allows is dropped from a new plan", () => {
  const answer = answerOf();
  const edits = { recipes: { "two-pointers": recipe({ workspaces: ["outside_site"], checks: ["judge"], sources: [LEETCODE] }) as unknown as Recipe, "merge-sort": recipe() as unknown as Recipe }, unticked: ["https://gone.example/"], capstonesDropped: ["old"] };
  const kept = carriedEdits(edits, answer, ALLOWED);
  assert.deepEqual(Object.keys(kept.recipes), ["two-pointers"], "a concept the plan no longer has is dropped");
  assert.deepEqual([kept.unticked, kept.capstonesDropped], [[], []]);
  assert.deepEqual(Object.keys(carriedEdits(edits, answer, { ...ALLOWED, outsideSites: false }).recipes), [], "outside sites were switched off");
});

test("a refine with words reworks the waiting plan, which stays as it was until the new one arrives; capstones can be asked for", async () => {
  let n = 0;
  const r = await practiceRig({ step1: () => (++n === 1 ? goodStep1() : goodStep1({ paragraph: "You practise everything in the app now, with one capstone.", capstones: [capstone()], noCapstones: null })) });
  try {
    await planned(r);
    assert.deepEqual(r.planner.refine("cd", "  "), { ok: false, reason: "Write what should change first." });
    assert.deepEqual(r.planner.askForCapstones("cd"), { ok: true });
    assert.equal(subjectView(r).refining, true);
    assert.equal(subjectView(r).yes?.paragraph.startsWith("You practise binary search"), true, "the old plan is shown while the refine runs");
    assert.deepEqual(r.planner.approve("cd"), { ok: false, reason: "The plan is not waiting to be confirmed." });
    await r.planner.idle();
    assert.equal(subjectView(r).yes?.capstones.length, 1);
    assert.match(r.model.seen[1]?.prompt ?? "", /propose capstones/);
    assert.match(r.model.seen[1]?.prompt ?? "", /The plan so far/);
    assert.deepEqual(r.planner.askForCapstones("cd"), { ok: false, reason: "The plan already has capstones." });
  } finally {
    r.dispose();
  }
});

test("the words of a refine that failed come back to the user, and count once when they are sent again", async () => {
  let fail = true;
  const r = await practiceRig({ step1: (n) => (n > 1 && fail ? "error" : goodStep1()) });
  const WORDS = "Use only free sites.";
  const asked = (): string => r.model.seen.at(-1)?.prompt ?? "";
  const refine = async (words: string): Promise<void> => {
    assert.deepEqual(r.planner.refine("cd", words), { ok: true });
    assert.deepEqual([subjectView(r).note, subjectView(r).refineFailed], [null, null], "nothing has failed while it runs");
    await r.planner.idle();
  };
  try {
    await planned(r);
    await refine(WORDS);
    assert.match(subjectView(r).note ?? "", /The plan is as it was\./);
    assert.equal(subjectView(r).refineFailed, WORDS);
    // The app's own words for capstones are not the user's, so they never come back; and they take the failed words' place.
    assert.deepEqual(r.planner.askForCapstones("cd"), { ok: true });
    await r.planner.idle();
    assert.equal(subjectView(r).refineFailed, null);
    await refine(WORDS);
    fail = false;
    await refine(WORDS);
    assert.equal(asked().split(WORDS).length - 1, 1, "sent three times, told once");
    assert.doesNotMatch(asked(), /propose capstones/);
    assert.deepEqual([subjectView(r).note, subjectView(r).refineFailed], [null, null]);
    assert.deepEqual(getPlan(r.f.study.db, "cd")?.refines, [WORDS]);
    // A refine that worked out still counts in the next one and in a plan made again; words that wait in the box count in neither.
    fail = true;
    await refine("And paper.");
    fail = false;
    assert.deepEqual(r.planner.setUp("cd"), { ok: true });
    await r.planner.idle();
    assert.match(asked(), /Use only free sites\./);
    assert.doesNotMatch(asked(), /And paper\./);
  } finally {
    r.dispose();
  }
});

test("a refine that the app's closing ended says so at the next start, with its words", async () => {
  const r = await practiceRig();
  try {
    await planned(r);
    r.planner.refine("cd", "Use only free sites.");
    // The record as the app's closing leaves it: another start reads it with nothing running.
    const left = practiceView(r.f.study.db).subjects.find((s) => s.subject === "cd");
    assert.match(left?.note ?? "", /The app was closed while the plan was being refined/);
    assert.equal(left?.refineFailed, "Use only free sites.");
    await r.planner.idle();
    assert.equal(subjectView(r).note, null);
  } finally {
    r.dispose();
  }
});

test("an approved course with no practice plan shows the offer; switched off it says so, and it can be switched on and planned again", async () => {
  const r = await practiceRig();
  try {
    assert.equal(subjectView(r).stage, "offer");
    assert.equal(subjectView(r).settings.on, true, "a course is practised unless the user says no");
    r.planner.setWanted("cd", false);
    assert.equal(subjectView(r).stage, "off");
    assert.equal(subjectView(r).settings.on, false);
    r.planner.setWanted("cd", true);
    assert.equal(subjectView(r).stage, "offer");
    await planned(r);
    assert.equal(subjectView(r).stage, "ready");
  } finally {
    r.dispose();
  }
  // Before the course's yes the switch is kept too, so the yes can obey it.
  const before = await practiceRig({}, { approveCourse: false });
  try {
    assert.equal(subjectView(before).stage, "idle");
    before.planner.setWanted("cd", false);
    assert.equal(subjectView(before).settings.on, false);
    before.f.librarian.approve("cd");
    await before.f.librarian.idle();
    assert.equal(subjectView(before).stage, "off");
  } finally {
    before.dispose();
  }
  const waiting = await practiceRig();
  try {
    waiting.f.study.db.prepare("INSERT INTO tool_finds (subject_code, status) VALUES ('cd', 'finding')").run();
    assert.equal(subjectView(waiting).stage, "waiting", "while the tool finder works, Practice waits for it");
  } finally {
    waiting.dispose();
  }
  const early = await practiceRig({}, { approveCourse: false });
  try {
    assert.equal(subjectView(early).stage, "idle");
    assert.deepEqual(early.planner.setUp("cd"), { ok: false, reason: "This course's plan is not confirmed yet." });
  } finally {
    early.dispose();
  }
});

test("Practice is planned right after the tool finder ends, whatever the finder came to", async () => {
  const r = await practiceRig();
  try {
    const finderModel = fakeQuery(async (ctx) => {
      await ctx.callTool({ checkable: false, summary: "Nothing here is checked by running code.", languages: [] });
      return [resultOk()];
    });
    const finder = new ToolFinder({ db: r.f.study.db, clock: () => r.f.now.value, call: { query: finderModel, tempRoot: r.f.study.dir }, network: new FakeNetwork({}), runner: new FakeRunner(async () => undefined) });
    let after = 0;
    assert.equal(finder.find("cd", () => void (after += 1)), true);
    await finder.idle();
    assert.equal(after, 1);
    r.planner.setUp("cd");
    await r.planner.idle();
    assert.equal(getPlan(r.f.study.db, "cd")?.status, "ready");
  } finally {
    r.dispose();
  }
});

// ---- The Practice settings -------------------------------------------------------------------------------------------------------

test("the switches, the words and the links are kept; each change is logged and offers Plan practice again", async () => {
  const r = await practiceRig({ step1: (n) => (n === 1 ? goodStep1() : goodStep1({ sources: [], recipes: [{ concept: "binary-search", reuse: 1, recipe: recipe() }, { concept: "two-pointers", reuse: 2, recipe: recipe() }], bank: [] })) });
  try {
    await approved(r);
    assert.equal(subjectView(r).settings.changed, false);
    assert.deepEqual([getSettings(r.f.study.db, "cd").outsideSites, getSettings(r.f.study.db, "cd").microphone], [true, true], "every switch is on by default");

    r.f.now.value = new Date(r.f.now.value.getTime() + 60_000);
    r.planner.setSwitch("cd", "outsideSites", false);
    r.planner.setWords("cd", "Short exercises in the app");
    assert.deepEqual(r.planner.addLink("cd", "not a link", ""), { ok: false, reason: "That is not a web address. It must start with https://." });
    assert.deepEqual(r.planner.addLink("cd", "https://mine.example/set", "Free problems only"), { ok: true });
    assert.deepEqual(r.planner.addLink("cd", "https://mine.example/set/", ""), { ok: false, reason: "This link is already in the list." });
    const link = sourcesOf(r.f.study.db, "cd").find((s) => s.url === "https://mine.example/set");
    r.planner.setLinkLine("cd", link!.id, "Free problems, no sign-in");
    const view = subjectView(r).settings;
    assert.deepEqual([view.outsideSites, view.words, view.changed], [false, "Short exercises in the app", true]);
    assert.deepEqual(view.links.map((l) => [l.url, l.line, l.canRead]), [["https://mine.example/set", "Free problems, no sign-in", "unknown"]]);
    const events = r.f.study.db.prepare("SELECT data FROM events WHERE kind = 'practice_setting_changed' ORDER BY id").all() as { data: string }[];
    assert.deepEqual(events.map((e) => (JSON.parse(e.data) as { setting: string }).setting), ["outsideSites", "words", "link_added", "link_line"]);
    // Putting a switch where it already is changes nothing.
    r.planner.setSwitch("cd", "outsideSites", false);
    assert.equal(r.f.study.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'practice_setting_changed'").get()?.["n"], 4);

    r.planner.removeLink("cd", link!.id);
    assert.equal(subjectView(r).settings.links.length, 0);
    // Plan practice again uses the new switches: no outside site is allowed in the new plan.
    assert.deepEqual(r.planner.setUp("cd"), { ok: true });
    await r.planner.idle();
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /Outside sites[^\n]*NOT allowed/);
    assert.equal(subjectView(r).stage, "ready");
  } finally {
    r.dispose();
  }
});

test("the code box is allowed only for a subject with a checking container, or one the tool finder picked", async () => {
  const r = await practiceRig();
  try {
    assert.equal(allowedFor(r.f.study.db, "cd").allowed.codeBox, false);
    assert.match(subjectView(r).settings.codeBoxProblem ?? "", /no checking container yet/);
    recordContainer(r.f.study.db, { reference: "otto-check/cd:abc", kind: "checking", recipe: { language: "python", base: "python:3.13-slim", libraries: [] }, sizeBytes: 1 }, "cd", () => r.f.now.value);
    const { allowed, ready } = allowedFor(r.f.study.db, "cd");
    assert.deepEqual([allowed.codeBox, allowed.languages, ready], [true, ["python"], ["python"]]);
    assert.equal(subjectView(r).settings.codeBoxProblem, null);
    r.planner.setSwitch("cd", "codeBox", false);
    assert.equal(allowedFor(r.f.study.db, "cd").allowed.codeBox, false, "the switch turns it off");
    r.planner.setSwitch("cd", "codeBox", true);
    // The plan may use it, and the prompt says which languages.
    r.f.study.db.prepare("DELETE FROM container_subjects").run();
    r.f.study.db.prepare("INSERT INTO tool_finds (subject_code, status, pick) VALUES ('cd', 'picked', ?)").run(JSON.stringify({ summary: "s", notFound: [], languages: [{ language: "python", base: { name: "python:3.13-slim", downloadBytes: 1, present: false }, libraries: [], ticked: true }] }));
    assert.deepEqual(allowedFor(r.f.study.db, "cd").allowed.languages, ["python"]);
    assert.deepEqual(allowedFor(r.f.study.db, "cd").ready, []);
  } finally {
    r.dispose();
  }
});

test("a plan or a section that was running when the app closed is shown as stopped", async () => {
  const r = await practiceRig();
  try {
    r.f.study.db.prepare("INSERT INTO practice_plans (subject_code, status, started_at) VALUES ('cd', 'planning', '2026-11-24T20:00:00Z')").run();
    r.f.study.db.prepare("INSERT INTO practice_sections (subject_code, section, status, updated_at) VALUES ('cd', 'Basics', 'planning', '2026-11-24T20:00:00Z')").run();
    r.planner.start();
    await r.planner.idle();
    assert.match(getPlan(r.f.study.db, "cd")?.note ?? "", /app was closed.*so it stopped\.$/);
    assert.equal(getPlan(r.f.study.db, "cd")?.status, "failed");
    assert.equal(sectionRun(r.f.study.db, "cd", "Basics")?.status, "failed");
    assert.equal(r.calls.length, 0, "nothing is started again by itself");
  } finally {
    r.dispose();
  }
});

// ---- Step 2: a section's ladders -----------------------------------------------------------------------------------------------------

const ctx2 = (over: Partial<Step2Context> = {}): Step2Context => ({
  entries: [{ key: "binary-search", recipe: recipe({ workspaces: ["outside_site", "text_box"], checks: ["outside_verdict", "judge"], sources: [LEETCODE] }) as unknown as Recipe }],
  bank: new Map([["two-sum", { broken: false }], ["gone", { broken: true }]]),
  brokenUrls: new Set(["https://leetcode.example/problems/bad"]),
  allowed: ALLOWED,
  sourceUrls: new Set([LEETCODE]),
  ...over,
});
type Item = Record<string, unknown>;
const item = (over: Item = {}): Item => ({ origin: "written", alsoUses: [], bank: null, name: null, url: null, like: "A problem in a new setting.", insight: "Notice the sorted order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"], ...over });
const ladder = (...rungs: Item[][]) => ({ entries: [{ entry: "binary-search", recipe: null, rungs: rungs.map((items) => ({ kind: "plain" as const, items })), start: { rung: 1, reason: "" } }] }) as unknown as Parameters<typeof step2Problems>[0];

const onSite = { origin: "outside", name: "A search", url: `${LEETCODE}/search`, like: null, workspace: "outside_site", checks: ["outside_verdict", "judge"] };

test("in a course with code a new recipe pairs a site's verdict with judge, and an item on that site uses both checks", () => {
  const withCode: Allowed = { ...ALLOWED, codeBox: true, languages: ["python"] };
  const single = recipe({ workspaces: ["outside_site"], checks: ["outside_verdict"], sources: [LEETCODE] }) as unknown as Recipe;
  const first = answerOf();
  first.recipes[0]!.recipe = single;
  assert.match(step1Problems(first, ctx1({ allowed: withCode })).join(" "), /include judge alongside outside_verdict/);
  assert.deepEqual(step1Problems(first, ctx1()), [], "in any other course the site's verdict may stand alone");
  const edits = { recipes: { "binary-search": single }, unticked: [], capstonesDropped: [] };
  assert.deepEqual(carriedEdits(edits, answerOf(), ALLOWED), edits);
  const option = { entry: 1, task: "Binary search", recipe: single, holders: ["cd"], current: true, phase: "new" as const, rung: 1, ladder: [] };
  first.recipes[0]!.reuse = option.entry;
  assert.deepEqual(step1Problems(first, ctx1({ allowed: withCode, others: new Map([["binary-search", [option]]]) })), []);
  const paired = { ...option, recipe: answerOf().recipes[0]!.recipe };
  assert.match(step1Problems(first, ctx1({ allowed: withCode, others: new Map([["binary-search", [paired]]]) })).join(" "), /include judge/);
  const proposed = ladder([item({ ...onSite, checks: ["outside_verdict"] })]);
  proposed.entries[0]!.recipe = single;
  assert.match(step2Problems(proposed, ctx2({ allowed: withCode, entries: [{ key: "binary-search", recipe: null }] })).join(" "), /include judge alongside outside_verdict/);
  for (const check of ["outside_verdict", "judge"]) {
    assert.match(step2Problems(ladder([item({ ...onSite, checks: [check] })]), ctx2()).join(" "), /use both outside_verdict and judge/);
  }
  assert.deepEqual(step2Problems(ladder([item(onSite)], [item()]), ctx2()), [], "an in-app item still uses judge alone");
  assert.deepEqual(step2Problems(ladder([item({ ...onSite, checks: ["outside_verdict"] })]), ctx2({ entries: [{ key: "binary-search", recipe: single }] })), []);
});

test("the first answer respects teaching order for all three origins and only that rule relaxes on the rewrite", () => {
  const ctx = ctx2({
    positions: new Map([["two-pointers", 8], ["binary-search", 5], ["hash-map", 2]]),
    bank: new Map([["two-sum", { broken: false, needs: ["two-pointers"] }]]),
  });
  for (const spec of [item({ origin: "bank", bank: "two-sum", like: null }), item({ ...onSite, alsoUses: ["two-pointers"] }), item({ alsoUses: ["two-pointers"] })]) {
    const answer = ladder([spec]);
    const shape = step2Shape(ctx);
    const first = checkOutput(shape, answer);
    assert.ok(!first.ok);
    assert.match(first.problems.join(" "), /two-pointers.*mixed rung at the top/);
    assert.ok(checkOutput(shape, answer).ok);
    answer.entries[0]!.rungs[0]!.kind = "mixed";
    assert.deepEqual(step2Problems(answer, ctx), []);
  }
  assert.deepEqual(step2Problems(ladder([item({ modelledOn: "two-sum", alsoUses: ["hash-map"] })]), ctx), []);
  for (const alsoUses of [null, undefined, ["ghost"], ["binary-search"]]) {
    assert.match(step2Problems(ladder([item({ alsoUses })]), ctx, true).join(" "), /alsoUses/);
  }
});

test("a ladder for an alternative method checks that method", () => {
  const ctx = ctx2({
    entries: [{ key: "binary-search", recipe: recipe({ checks: ["answer_key", "judge"] }) as unknown as Recipe }],
    bank: new Map([["two-sum", { broken: false, needs: [], otherWays: ["binary-search"] }]]),
  });
  const bank = { origin: "bank", bank: "two-sum", like: null };
  assert.match(step2Problems(ladder([item({ ...bank, checks: ["answer_key"] })]), ctx).join(" "), /judge to check the method/);
  assert.deepEqual(step2Problems(ladder([item(bank)]), ctx), []);
});

test("step 2's checks: a ladder uses only what its recipe allows, real and unbroken problems, and earlier items to vary", () => {
  assert.deepEqual(step2Problems(ladder([item()], [item({ varies: "1.1" })]), ctx2()), []);
  const has = (problems: string[], text: RegExp): void => assert.ok(problems.some((p) => text.test(p)), `${text} in ${JSON.stringify(problems)}`);
  has(step2Problems(ladder([item({ origin: "bank", bank: "gone", like: null })]), ctx2()), /marked broken/);
  has(step2Problems(ladder([item({ origin: "bank", bank: "nope", like: null })]), ctx2()), /not one/);
  has(step2Problems(ladder([item({ origin: "bank", bank: "two-sum", like: null }), item({ origin: "bank", bank: "two-sum", like: null })]), ctx2()), /used twice/);
  has(step2Problems(ladder([item({ ...onSite, url: "https://leetcode.example/problems/bad" })]), ctx2()), /link .* is marked broken/);
  has(step2Problems(ladder([item({ ...onSite, workspace: "text_box", checks: ["judge"] })]), ctx2()), /done on its site/);
  has(step2Problems(ladder([item({ workspace: "paper" })]), ctx2()), /workspace paper is not in the entry's recipe/);
  has(step2Problems(ladder([item({ checks: ["answer_key"] })]), ctx2()), /check answer_key is not in the entry's recipe/);
  has(step2Problems(ladder([item({ like: "short" })]), ctx2()), /needs "like"/);
  has(step2Problems(ladder([item(), item({ varies: "1.2" })]), ctx2()), /earlier item/);
  has(step2Problems(ladder([item({ varies: "3.1" })]), ctx2()), /earlier item/);
  has(step2Problems(ladder([item({ modelledOn: "ghost" })]), ctx2()), /modelledOn "ghost"/);
  has(step2Problems({ entries: [] }, ctx2()), /"binary-search" has no ladder/);
  has(step2Problems({ entries: [{ entry: "ghost", recipe: null, rungs: [{ kind: "plain", items: [item() as never] }], start: { rung: 1, reason: "" } }] }, ctx2()), /not an entry of this section/);
  // An entry with no recipe gets one proposed, and the proposal is checked like any recipe.
  const bare = ctx2({ entries: [{ key: "memoization", recipe: null }] });
  has(step2Problems({ entries: [{ entry: "memoization", recipe: null, rungs: [{ kind: "plain", items: [item() as never] }], start: { rung: 1, reason: "" } }] }, bare), /recipe is not set yet/);
  has(step2Problems({ entries: [{ entry: "memoization", recipe: recipe({ workspaces: ["code_box"], checks: ["tests"], codeLanguage: "python" }) as unknown as Recipe, rungs: [{ kind: "plain", items: [item() as never] }], start: { rung: 1, reason: "" } }] }, bare), /code box is not allowed/);
  has(step2Problems(ladder([item()]), ctx2({ entries: [{ key: "binary-search", recipe: null }] })), /recipe is not set yet/);
});

test("the first started concept of a section plans its ladders, once, in the background", async () => {
  const r = await practiceRig();
  try {
    await approved(r);
    assert.deepEqual(r.calls, ["step1"], "no section is planned before a concept is started");
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    assert.deepEqual(r.calls, ["step1", "step2:Basics"]);
    const [first] = entriesOf(r.f.study.db, "cd");
    const rungs = rungsOf(r.f.study.db, first!.id);
    assert.deepEqual(rungs.map((g) => [g.number, g.kind, g.items.length]), [[1, "plain", 1], [2, "varied", 1]]);
    assert.equal(rungs[0]?.callId !== null, true);
    assert.equal(sectionRun(r.f.study.db, "cd", "Basics")?.status, "planned");
    // The outside problem the ladder names joins the bank, so it can be marked broken later.
    assert.deepEqual(bankOf(r.f.study.db, "cd").map((b) => [b.origin, b.title]).filter(([o]) => o === "ladder"), [["ladder", "Plain binary-search"]]);
    // A second concept of the same section brings nothing; another section does its own.
    startConcept(r, "cd-01");
    r.planner.conceptStarted("cd-01");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    assert.equal(r.calls.length, 2);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    assert.deepEqual(r.calls, ["step1", "step2:Basics", "step2:Patterns"]);
    const view = subjectView(r);
    assert.deepEqual(view.sections.map((s) => [s.section, s.status, s.entries.map((e) => e.rungs?.length)]), [["Basics", "planned", [2]], ["Patterns", "planned", [2]]]);
    assert.match(view.sections[0]?.entries[0]?.rungs?.[1]?.items[0] ?? "", /Written by the app: The same idea on a list of names/);
  } finally {
    r.dispose();
  }
});

test("on the yes, every section that already has a started concept is planned", async () => {
  const r = await practiceRig();
  try {
    startConcept(r, "cd-01");
    startConcept(r, "cd-03");
    await approved(r);
    assert.deepEqual([...r.calls].sort(), ["step1", "step2:Basics", "step2:Patterns"]);
    assert.equal(entriesOf(r.f.study.db, "cd").every((e) => rungsOf(r.f.study.db, e.id).length === 2), true);
  } finally {
    r.dispose();
  }
});

test("a course learned in class needs no lessons: the yes plans every section, and the app's start queues a section still lacking ladders", async () => {
  const r = await practiceRig();
  try {
    r.f.study.db.prepare("UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'cd'").run();
    await approved(r);
    assert.deepEqual(r.calls, ["step1", "step2:Basics", "step2:Patterns"], "every section, in teaching order, with no concept started");
  } finally {
    r.dispose();
  }
  // The same pages taught by the app: a section's ladders wait for its first lesson.
  const taught = await practiceRig();
  try {
    taught.f.study.db.prepare("UPDATE subjects SET mode = 'course', in_class = 0 WHERE code = 'cd'").run();
    await approved(taught);
    taught.planner.start();
    await taught.planner.idle();
    assert.deepEqual(taught.calls, ["step1"]);
  } finally {
    taught.dispose();
  }
  // A study record from before this rule: the plan had its yes, and no section was planned.
  const old = await practiceRig();
  try {
    await approved(old);
    assert.deepEqual(old.calls, ["step1"]);
    old.f.study.db.prepare("UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'cd'").run();
    old.planner.start();
    await old.planner.idle();
    assert.deepEqual(old.calls, ["step1", "step2:Basics", "step2:Patterns"]);
    old.planner.start();
    await old.planner.idle();
    assert.equal(old.calls.length, 3, "a section that has its ladders is not planned again");
  } finally {
    old.dispose();
  }
});

test("retrying the failed sections plans each one once", async () => {
  let fix = false;
  const r = await practiceRig({ step2: (_section, _n, prompt) => fix ? goodStep2([...prompt.matchAll(/^- ([a-z0-9-]+): .* \(a skill\)$/gm)].map((m) => m[1]!)) : "error" });
  try {
    startConcept(r, "cd-02");
    startConcept(r, "cd-03");
    await approved(r);
    const sections = subjectView(r).sections.map((s) => ({ section: s.section, subject: "cd" }));
    assert.deepEqual(subjectView(r).sections.map((s) => s.status), ["failed", "failed"]);
    fix = true;
    r.planner.retrySections(sections);
    await r.planner.idle();
    assert.deepEqual(subjectView(r).sections.map((s) => s.status), ["planned", "planned"]);
    const calls = r.calls.length;
    r.planner.retrySections(sections);
    await r.planner.idle();
    assert.equal(r.calls.length, calls);
  } finally {
    r.dispose();
  }
});

test("a section's call that fails or is refused twice loses only that section, which Plan it now plans", async () => {
  let fix = false;
  const r = await practiceRig({
    step2: (section, _n, prompt) => {
      if (section !== "Basics" || fix) return goodStep2([...prompt.matchAll(/^- ([a-z0-9-]+): .* \(a skill\)$/gm)].map((m) => m[1] as string));
      return "error";
    },
  });
  try {
    startConcept(r, "cd-02");
    startConcept(r, "cd-03");
    await approved(r);
    assert.equal(sectionRun(r.f.study.db, "cd", "Basics")?.status, "failed");
    assert.match(sectionRun(r.f.study.db, "cd", "Basics")?.note ?? "", /^Planning these ladders did not work out/);
    assert.equal(sectionRun(r.f.study.db, "cd", "Patterns")?.status, "planned");
    const view = subjectView(r);
    assert.deepEqual(view.sections.map((s) => [s.section, s.status, s.entries[0]?.rungs === null]), [["Basics", "failed", true], ["Patterns", "planned", false]]);
    const calls = r.calls.length;
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    assert.equal(r.calls.length, calls, "a failed section is not started again by itself");

    fix = true;
    r.planner.planSection("cd", "Basics", "missing");
    await r.planner.idle();
    assert.equal(sectionRun(r.f.study.db, "cd", "Basics")?.status, "planned");
    assert.equal(subjectView(r).sections[0]?.entries[0]?.rungs?.length, 2);
  } finally {
    r.dispose();
  }
  // An answer that fails the checks twice is a failure of its section alone, with the reason.
  const bad = await practiceRig({ step2: () => ({ entries: [] }) });
  try {
    startConcept(bad, "cd-03");
    await approved(bad);
    const run = sectionRun(bad.f.study.db, "cd", "Patterns");
    assert.equal(run?.status, "failed");
    assert.match(run?.note ?? "", /did not pass the app's checks, even after a rewrite/);
    assert.equal(getPlan(bad.f.study.db, "cd")?.status, "approved", "the plan itself is untouched");
  } finally {
    bad.dispose();
  }
});

// ---- Planning ladders only when asked (Settings > Advanced) ------------------------------------------------------------------------

test("with automatic ladder planning off, a started concept plans nothing; the page after its lesson offers its section, and turning it on catches up", async () => {
  let auto = false;
  const r = await practiceRig({}, { autoLadders: () => auto });
  try {
    await approved(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    assert.deepEqual(r.calls, ["step1"], "no section is planned by itself");
    assert.equal(sectionRun(r.f.study.db, "cd", "Basics"), null, "and none is queued");
    // The page after the skill's lesson offers the section, with what it lacks.
    assert.deepEqual(r.planner.ladderOffer("cd", "cd-02"), { subject: "cd", section: "Basics" });
    assert.deepEqual(await r.planner.ladderOfferState("cd", "Basics"), { section: "Basics", missing: 1, status: "not_planned", note: null, pastStop: false });
    // Plan it now there plans it; the offer goes once the skill has its ladder.
    r.planner.planSection("cd", "Basics", "missing");
    await r.planner.idle();
    assert.deepEqual(r.calls, ["step1", "step2:Basics"]);
    assert.equal(r.planner.ladderOffer("cd", "cd-02"), null);
    assert.equal((await r.planner.ladderOfferState("cd", "Basics"))?.status, "planned");
    // Turned on again, the sections that started concepts need are planned at once.
    auto = true;
    r.planner.autoLaddersChanged(true);
    await r.planner.idle();
    assert.deepEqual(r.calls, ["step1", "step2:Basics", "step2:Patterns"]);
    assert.equal(r.planner.ladderOffer("cd", "cd-03"), null, "with planning on, the page offers nothing");
  } finally {
    r.dispose();
  }
});

test("turning automatic ladder planning off drops the sections waiting for the usage stop, and the offer says a press runs past it", async () => {
  let auto = true;
  const rig = await practiceRig(
    {},
    {
      autoLadders: () => auto,
      usage: (f) =>
        new PlanUsage({
          db: f.study.db,
          clock: () => f.now.value,
          reader: async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 95, resets_at: "2026-11-25T00:30:00.000Z" }, seven_day: { utilization: 10, resets_at: "2099-11-29T08:00:00.000Z" } } }),
        }),
    },
  );
  try {
    await approved(rig);
    startConcept(rig, "cd-02");
    rig.planner.conceptStarted("cd-02");
    await rig.planner.idle();
    assert.equal(sectionRun(rig.f.study.db, "cd", "Basics")?.status, "waiting");
    auto = false;
    rig.planner.autoLaddersChanged(false);
    assert.equal(sectionRun(rig.f.study.db, "cd", "Basics"), null, "the waiting section is no longer queued");
    rig.planner.kick();
    await rig.planner.idle();
    assert.deepEqual(rig.calls, ["step1"]);
    const state = await rig.planner.ladderOfferState("cd", "Basics");
    assert.deepEqual([state?.status, state?.pastStop], ["not_planned", true]);
  } finally {
    rig.dispose();
  }
});

test("ladder planning is a model setting of its own: the section calls run on it, not on Practice planning's", async () => {
  const r = await practiceRig();
  try {
    await approved(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    const jobs = (r.f.study.db.prepare("SELECT job, COUNT(*) AS n FROM model_calls WHERE job LIKE 'practice%' GROUP BY job ORDER BY job").all() as { job: string; n: number }[]).map((x) => [x.job, x.n]);
    assert.deepEqual(jobs, [["practice_ladder_planner", 1], ["practice_planner", 1]]);
  } finally {
    r.dispose();
  }
});

test("a replan that fails keeps the ladders the section has", async () => {
  let fail = false;
  const r = await practiceRig({ step2: (_s, _n, prompt) => (fail ? "error" : goodStep2([...prompt.matchAll(/^- ([a-z0-9-]+): .* \(a skill\)$/gm)].map((m) => m[1] as string))) });
  try {
    startConcept(r, "cd-02");
    await approved(r);
    assert.equal(sectionRun(r.f.study.db, "cd", "Basics")?.status, "planned");
    fail = true;
    r.planner.planSection("cd", "Basics", "all");
    await r.planner.idle();
    assert.match(sectionRun(r.f.study.db, "cd", "Basics")?.note ?? "", /^Planning these ladders did not work out/);
    assert.ok(subjectView(r).sections.find((s) => s.section === "Basics")?.entries.every((e) => (e.rungs?.length ?? 0) > 0));
  } finally {
    r.dispose();
  }
});

// ---- The usage stop -----------------------------------------------------------------------------------------------------------------

test("the usage stop holds a section's background planning until the window resets; a press runs past it", async () => {
  const state = { five: 95 };
  let wakes = 0;
  const rig = await practiceRig(
    {},
    {
      usage: (f) =>
        new PlanUsage({
          db: f.study.db,
          clock: () => f.now.value,
          reader: async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: state.five, resets_at: "2026-11-25T00:30:00.000Z" }, seven_day: { utilization: 10, resets_at: "2099-11-29T08:00:00.000Z" } } }),
        }),
      schedule: () => {
        wakes += 1;
        return { cancel: () => undefined };
      },
    },
  );
  try {
    const { planner } = rig;
    // Step 1 follows a press, so it runs past the stop.
    planner.setUp("cd");
    await planner.idle();
    assert.equal(getPlan(rig.f.study.db, "cd")?.status, "ready");
    assert.equal(rig.calls.length, 1, "Set up Practice ran at 95%");
    planner.approve("cd");

    startConcept(rig, "cd-02");
    planner.conceptStarted("cd-02");
    await planner.idle();
    assert.equal(rig.calls.length, 1, "the background section is held");
    const run = sectionRun(rig.f.study.db, "cd", "Basics");
    assert.equal(run?.status, "waiting");
    assert.equal(run?.holdUntil, "2026-11-25T00:30:00.000Z");
    assert.match(run?.note ?? "", /Waiting for your Claude usage to come down/);
    assert.ok(wakes >= 1, "a wake is set for the reset time");
    assert.equal(subjectView(rig).sections[0]?.status, "waiting");

    // "Plan it now" runs past the stop.
    planner.planSection("cd", "Patterns", "missing");
    await planner.idle();
    assert.equal(rig.calls.at(-1), "step2:Patterns");
    assert.equal(sectionRun(rig.f.study.db, "cd", "Patterns")?.status, "planned");
    assert.equal(sectionRun(rig.f.study.db, "cd", "Basics")?.status, "waiting", "the held one still waits");

    // The window resets: the held section starts by itself when its wake kicks the planner.
    state.five = 20;
    rig.f.now.value = new Date("2026-11-25T01:00:00.000Z");
    planner.kick();
    await planner.idle();
    assert.equal(sectionRun(rig.f.study.db, "cd", "Basics")?.status, "planned");
  } finally {
    rig.dispose();
  }
  assert.equal(DEFAULT_FIVE_HOUR_STOP, 90);
});

// ---- Concepts a refine adds ---------------------------------------------------------------------------------------------------------------

test("concepts a refine adds get entries with no recipe, a proposed one from their section's call, and a notice the user can clear", async () => {
  const r = await practiceRig(
    {
      step2: (section, _n, prompt) => {
        const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \(a skill\)$/gm)].map((m) => m[1] as string);
        return goodStep2(entries, Object.fromEntries(entries.filter((e) => e === "memoization").map((e) => [e, { task: "Write the cache", recipe: recipe({ reason: "A typed answer fits a short idea like this." }) }])));
      },
    },
    { onConceptsAdded: true },
  );
  try {
    await approved(r);
    // The plan for later concepts (what a refine after the yes makes) gets its yes.
    const id = insertMore(r.f.study.db, "cd", [], "add memoization");
    updateMore(r.f.study.db, id, {
      status: "ready",
      plan: {
        summary: "One new concept for the course.",
        references: [],
        sections: [
          {
            title: "Extras",
            concepts: [
              { key: "memoization", title: "Memoization", idea: "Memoization keeps the result of a call so the same call is not worked out twice.", terms: ["memoization"], kind: "idea", depth: "Apply", depthReason: "You asked for it.", whyHere: "You asked for it.", prerequisites: [], kindOf: null, existingNote: null, passages: [] },
            ],
          },
        ],
        forwardLinks: [],
      },
    });
    r.f.librarian.approve("cd", "more");
    await r.f.librarian.idle();
    await r.planner.idle();
    const entry = entriesOf(r.f.study.db, "cd").find((e) => e.key === "memoization");
    assert.deepEqual([entry?.section, entry?.recipeNotice, entry?.recipe?.workspaces], ["Extras", true, ["text_box"]], "the section call proposed the recipe");
    assert.deepEqual(r.calls.at(-1), "step2:Extras");
    assert.equal(subjectView(r).sections.find((s) => s.section === "Extras")?.entries[0]?.recipeProposed, true);
    assert.match(practiceView(r.f.study.db).subjects[0]?.sections.at(-1)?.entries[0]?.recipeText ?? "", /Type the answer/);
    // The user changes it, or keeps it: the notice goes.
    r.planner.setEntryRecipe("cd", "memoization", "paper");
    assert.deepEqual(entriesOf(r.f.study.db, "cd").find((e) => e.key === "memoization")?.recipe?.workspaces, ["paper"]);
    r.planner.dismissRecipeNotice("cd", "memoization");
    assert.equal(subjectView(r).sections.find((s) => s.section === "Extras")?.entries[0]?.recipeProposed, false);
    // Concepts that were there before are not added twice.
    r.planner.conceptsAdded("cd");
    assert.equal(entriesOf(r.f.study.db, "cd").length, 3);
  } finally {
    r.dispose();
  }
});

test("the section call sees the whole course's concepts, and the learner's line and each site's sign-in or plan", async () => {
  const r = await practiceRig();
  try {
    await approved(r);
    r.f.study.db.prepare("UPDATE practice_sources SET line = 'Only the free problems', account = 'sign_in' WHERE url = ?").run(LEETCODE);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    const prompt = r.model.seen.at(-1)?.prompt ?? "";
    // A problem may need a concept taught after this section: the later section's concept is listed too, and this section's are marked.
    assert.match(prompt, /^- binary-search: .* \(this section\)$/m);
    assert.match(prompt, /^- two-pointers: [^(\n]*$/m);
    assert.match(prompt, /It needs a free sign-in\. The learner's line about it: Only the free problems/);
  } finally {
    r.dispose();
  }
});

test("a recipe the section call proposes may name only a site the learner kept ticked, and keeps step 1's rules", async () => {
  const r = await practiceRig({
    step2: (_section, _n, prompt) => {
      const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \(a skill\)$/gm)].map((m) => m[1] as string);
      return goodStep2(entries, { "binary-search": { recipe: recipe({ workspaces: ["outside_site", "text_box"], checks: ["outside_verdict", "judge"], sources: [LEETCODE], reason: "It checks them itself." }) } });
    },
  });
  try {
    await approved(r);
    r.f.study.db.prepare("UPDATE practice_sources SET ticked = 0 WHERE url = ?").run(LEETCODE);
    r.f.study.db.prepare("UPDATE practice_entries SET recipe = NULL WHERE key = 'binary-search'").run();
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    const run = sectionRun(r.f.study.db, "cd", "Basics");
    assert.equal(run?.status, "failed");
    assert.match(run?.note ?? "", /did not pass the app's checks/);
    const prompt = r.model.seen.at(-1)?.prompt ?? "";
    assert.ok(!prompt.includes(LEETCODE + " ("), "an unticked site is not among the sources");
    assert.match(r.model.seen.at(-1)?.options.systemPrompt?.toString() ?? "", /code_box \(code typed in the app, with a Run button/, "the building blocks are step 1's");
  } finally {
    r.dispose();
  }
});

test("the section call is given the problems and links marked broken, and is not offered a broken problem", async () => {
  const r = await practiceRig();
  try {
    await approved(r);
    r.f.study.db.prepare("UPDATE practice_bank SET broken_reason = 'The statement is wrong', broken_at = '2026-11-25T00:00:00Z' WHERE key = 'two-sum'").run();
    r.f.study.db.prepare("UPDATE practice_sources SET broken_reason = 'The site is gone' WHERE url = ?").run(LIST);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    const prompt = r.model.seen.at(-1)?.prompt ?? "";
    assert.match(prompt, /never use these\):\n- two-sum Two Sum \(.*\): The statement is wrong\n- https:\/\/docs.example\/list: The site is gone/);
    assert.ok(!/- two-sum: Two Sum, difficulty/.test(prompt), "a broken problem is not offered in the bank list");
  } finally {
    r.dispose();
  }
});
