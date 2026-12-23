// Chapters (the user, 2026-12-12): a section of a plan may carry the name of a chapter, a larger part of the course that brings
// several sections together. The plan is not nested, the planners are told what sections and chapters are for and no number, a
// course may have no chapters, and the teaching order is never changed to bring a chapter together. The one thing the app holds a
// plan to is that no two sections share a title, because it tells sections apart by their titles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACING_RULE, SHARED_RULES, importedPrompt, soFarConceptLines, type CourseSoFar } from "../src/core/librarian/imported.ts";
import { conceptsOf, importedPlanOf, importedPlanSchema, knownSections, planProblems, planSchema, sharedSectionTitles, taughtMoreSchema, tidySections, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { SECTIONS_RULE } from "../src/core/librarian/planner.ts";
import { currentPlanJson } from "../src/core/librarian/refine.ts";
import { repairedPlan } from "../src/core/librarian/repair.ts";
import { courseSections, notePlaces, plannedSections } from "../src/core/librarian/sections.ts";
import { conceptRows, moreRows, planRow } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { chapterRuns, type CoursePlan } from "../src/shared/courses.ts";
import { fixture, firstRun, goodNote } from "./helpers/librarian-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

type Json = Record<string, unknown>;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** One concept of an imported plan, as the planner gives it (the tool's input). */
function concept(key: string, title: string, over: Json = {}): Json {
  return {
    key,
    title,
    idea: `${title} is one idea that the pages teach, in one sentence.`,
    terms: [title.toLowerCase()],
    kind: "idea",
    depth: "Understand",
    depthReason: "You will be asked how it works in a design interview.",
    whyHere: "You need it for this course.",
    prerequisites: [],
    kindOf: null,
    existingNote: null,
    passages: [{ source: "yours-01", startsWith: "A cache keeps copies", about: "where the pages teach it" }],
    ...over,
  };
}

const answer = (sections: Json[], over: Json = {}): Json => ({ summary: "Your pages teach a few concepts, on caching and on load balancing.", sections, forwardLinks: [], additions: [], ...over });
const planOf = (sections: Json[]): CoursePlan => importedPlanOf(importedPlanSchema.parse(answer(sections)));

function context(over: Partial<PlanCheckContext> = {}): { ctx: PlanCheckContext; dispose: () => void } {
  const study = tempStudy();
  const ctx: PlanCheckContext = { subject: "sd", existing: new Map(), sources: new SourceStore(study.dir), size: { min: 1, max: 100 }, pages: new Set(["yours-01", "yours-02"]), ...over };
  return { ctx, dispose: () => study.dispose() };
}

// ---- The plan's shape ---------------------------------------------------------------------------

test("a section's chapter is optional in every planner's answer: a plan with none, with null, and with some all have the plan's shape", () => {
  const sections = [
    { title: "Caching", chapter: "Storage", concepts: [concept("cache", "Cache")] },
    { title: "Wrap-up", chapter: null, concepts: [concept("review", "Review")] },
    { title: "Balancing", concepts: [concept("balancer", "Load balancer")] },
  ];
  const plan = planOf(sections);
  assert.deepEqual(plan.sections.map((s) => s.chapter ?? null), ["Storage", null, null]);
  const taught = { summary: "A course on caching and on load balancing, of three concepts.", references: [{ title: "A syllabus", url: "https://example.edu/s" }], sections, forwardLinks: [] };
  assert.equal(planSchema.safeParse(taught).success, true);
  assert.equal(taughtMoreSchema.safeParse({ summary: "Three new concepts.", sections }).success, true);
});

// ---- What the planners are told ------------------------------------------------------------------

test("the planners are told what sections and chapters are for, and no number, size or rule to follow a source's numbering", () => {
  assert.match(SECTIONS_RULE, /study or revise together/);
  assert.match(SECTIONS_RULE, /find their way to, revise, or prepare for as a whole/);
  assert.match(SECTIONS_RULE, /A course may have no chapters, and a section may stand outside a chapter/);
  assert.match(SECTIONS_RULE, /There is no right number or size/);
  assert.match(SECTIONS_RULE, /when you draw on several sources, bring their material together into one coherent course/);
  assert.match(SECTIONS_RULE, /always in teaching order/);
  assert.match(SECTIONS_RULE, /Give every section a title of its own/);
  assert.doesNotMatch(SECTIONS_RULE, /\d/, "no number is given");
  assert.doesNotMatch(SECTIONS_RULE, /sitting|at most|at least|between/, "and no size by another name");
  assert.ok(SHARED_RULES.includes(SECTIONS_RULE), "the planner of a course made from the learner's pages has the same rule");
});

test("a plan for later concepts is told the course's sections and chapters, and to add to them without regrouping", () => {
  const soFar: CourseSoFar = {
    concepts: [
      { key: "cache", title: "Cache", idea: "A cache keeps recent answers close." },
      { key: "ttl", title: "TTL", idea: "An entry leaves the cache after a set time." },
      { key: "balancer", title: "Load balancer", idea: "A balancer spreads requests." },
      { key: "extra", title: "Quadratic formula", idea: "It solves a quadratic." },
    ],
    sections: [
      { title: "Caching", chapter: "Storage", keys: ["cache", "ttl"] },
      { title: "Balancing", chapter: null, keys: ["balancer"] },
    ],
    leftOut: [],
  };
  assert.deepEqual(soFarConceptLines(soFar), [
    'Section "Caching", in the chapter "Storage":',
    "- cache: Cache. A cache keeps recent answers close.",
    "- ttl: TTL. An entry leaves the cache after a set time.",
    'Section "Balancing":',
    "- balancer: Load balancer. A balancer spreads requests.",
    "In no section:",
    "- extra: Quadratic formula. It solves a quadratic.",
  ]);
  assert.deepEqual(soFarConceptLines({ concepts: [], leftOut: [] }), ["(none)"]);
  assert.deepEqual(soFarConceptLines({ concepts: soFar.concepts.slice(0, 1), leftOut: [] }), ["- cache: Cache. A cache keeps recent answers close."], "a course whose sections are not known lists its concepts plainly");

  const prompt = importedPrompt({
    learner: { aboutMe: "I know Python.", toward: "", subjects: [] },
    subject: { code: "sd", name: "System design", mode: "course" },
    index: [],
    pages: [],
    size: { min: 0, max: 1000 },
    soFar,
    text: "Add rate limiting.",
  });
  assert.ok(prompt.includes('Section "Caching", in the chapter "Storage":\n- cache: Cache.'));
  assert.match(PLACING_RULE, /give that section's title exactly as listed/);
  assert.match(PLACING_RULE, /Never rename or regroup what the course has/);
});

test("a refine reads each section's chapter in the current plan, so it can keep the arrangement", () => {
  const plan = planOf([{ title: "Caching", chapter: "Storage", concepts: [concept("cache", "Cache")] }, { title: "Balancing", concepts: [concept("balancer", "Load balancer")] }]);
  const read = JSON.parse(currentPlanJson({ plan, edits: { depth: {}, dropped: [], added: [], taught: [] } })) as { sections: { title: string; chapter: string | null }[] };
  assert.deepEqual(read.sections.map((s) => [s.title, s.chapter]), [["Caching", "Storage"], ["Balancing", null]]);
});

// ---- The check and the repair --------------------------------------------------------------------

test("two sections with one title are a problem the planner is told, whatever the letters' case", () => {
  const { ctx, dispose } = context();
  try {
    const plan = planOf([
      { title: "Applications", chapter: "Derivatives", concepts: [concept("a", "Rates of change")] },
      { title: "Integrals", chapter: "Integrals", concepts: [concept("b", "Area under a curve")] },
      { title: "applications", chapter: "Integrals", concepts: [concept("c", "Volumes")] },
    ]);
    assert.deepEqual(sharedSectionTitles(plan), ["Applications"]);
    const problems = planProblems(plan, ctx);
    assert.equal(problems.length, 1);
    assert.match(problems[0] as string, /Two sections are titled "Applications"\. The app tells a course's sections apart by their titles/);
    assert.deepEqual(planProblems(planOf([{ title: "Caching", chapter: "Storage", concepts: [concept("a", "Cache")] }, { title: "Storage", chapter: "Storage", concepts: [concept("b", "Disks")] }]), ctx), [], "a section may have its chapter's name");
  } finally {
    dispose();
  }
});

test("a repair joins a section written in two pieces, and gives a second section of the same title a title of its own, without moving a concept", () => {
  const { ctx, dispose } = context();
  try {
    const plan = planOf([
      { title: "Applications", chapter: "Derivatives", concepts: [concept("a", "Rates of change")] },
      { title: "Applications", chapter: "Derivatives", concepts: [concept("b", "Optimisation")], studiedBefore: "You said you took calculus last year." },
      { title: "Integrals", chapter: "Integrals", concepts: [concept("c", "Area under a curve")] },
      { title: "Applications", chapter: "Integrals", concepts: [concept("d", "Volumes")] },
      { title: "Integrals", chapter: "Integrals", concepts: [concept("e", "Substitution")] },
    ]);
    const fixed = repairedPlan(plan, ctx);
    assert.ok(fixed !== null);
    assert.deepEqual(fixed.plan.sections.map((s) => [s.title, s.chapter, s.concepts.map((c) => c.key).join(",")]), [
      ["Applications", "Derivatives", "a,b"],
      ["Integrals", "Integrals", "c"],
      ["Applications (Integrals)", "Integrals", "d"],
      ["Integrals (2)", "Integrals", "e"],
    ]);
    assert.equal(fixed.plan.sections[0]?.studiedBefore, "You said you took calculus last year.", "a joined section keeps the mark either piece had");
    assert.deepEqual(conceptsOf(fixed.plan).map((c) => c.key), ["a", "b", "c", "d", "e"], "the teaching order is as planned");
    assert.deepEqual(planProblems(fixed.plan, ctx), []);
    const lines = fixed.repairs.problems.join("\n");
    assert.match(lines, /The plan listed the section "Applications" twice in a row\. The app joined the two\./);
    assert.match(lines, /Two sections were both named "Applications"\. The app named the second one "Applications \(Integrals\)"/);
    assert.match(lines, /Two sections were both named "Integrals"\. The app named the second one "Integrals \(2\)"/);
    assert.equal(plan.sections.length, 5, "the planner's answer itself is not changed");
  } finally {
    dispose();
  }
});

// ---- Keeping a plan --------------------------------------------------------------------------------

test("a plan's chapter names are made tidy when it is kept: an empty one is none, and one chapter is spelled one way", () => {
  const plan = planOf([
    { title: "Caching", chapter: " Storage ", concepts: [concept("a", "Cache")] },
    { title: "Disks", chapter: "storage", concepts: [concept("b", "Disks")] },
    { title: "Wrap-up", chapter: "  ", concepts: [concept("c", "Review")] },
    { title: "Balancing", concepts: [concept("d", "Load balancer")] },
  ]);
  assert.deepEqual(tidySections(plan).sections.map((s) => [s.title, s.chapter]), [["Caching", "Storage"], ["Disks", "Storage"], ["Wrap-up", null], ["Balancing", null]]);
  assert.deepEqual(conceptsOf(tidySections(plan)).map((c) => c.key), ["a", "b", "c", "d"], "no section is moved");
});

test("a later plan's section that the course has keeps the course's title and chapter; a new section may join a chapter the course has", () => {
  const course = knownSections([{ title: "Caching", chapter: "Storage" }, { title: "Balancing", chapter: null }]);
  const later = planOf([
    { title: "caching", chapter: "Performance", concepts: [concept("a", "Write-through cache")] },
    { title: "Balancing", chapter: "Traffic", concepts: [concept("b", "Sticky sessions")] },
    { title: "Disks", chapter: "STORAGE", concepts: [concept("c", "Disks")] },
    { title: "Queues", chapter: "Messaging", concepts: [concept("d", "Queue")] },
  ]);
  assert.deepEqual(tidySections(later, course).sections.map((s) => [s.title, s.chapter]), [["Caching", "Storage"], ["Balancing", null], ["Disks", "Storage"], ["Queues", "Messaging"]]);
});

// ---- Showing the sections under their chapters -------------------------------------------------------

test("sections are shown under their chapters in the course's own order: a chapter that comes back is a run of its own", () => {
  const runs = chapterRuns([
    { title: "Intro", chapter: null },
    { title: "Caching", chapter: "Storage" },
    { title: "Disks", chapter: "Storage" },
    { title: "Balancing", chapter: "Traffic" },
    { title: "Wrap-up" },
    { title: "Tapes", chapter: "Storage" },
  ]);
  assert.deepEqual(
    runs.map((r) => [r.chapter, r.again, r.key, r.sections.map((s) => s.title).join(",")]),
    [
      [null, false, "section-0", "Intro"],
      ["Storage", false, "Storage", "Caching,Disks"],
      ["Traffic", false, "Traffic", "Balancing"],
      [null, false, "section-4", "Wrap-up"],
      ["Storage", true, "Storage#2", "Tapes"],
    ],
  );
  const plain: { title: string; chapter?: string | null }[] = [{ title: "A" }, { title: "B" }];
  assert.deepEqual(chapterRuns(plain).map((r) => r.sections.length), [1, 1], "a course with no chapters is its sections");
});

// ---- From the planner to the course -------------------------------------------------------------------

const CACHING = `# Caching

A cache keeps copies of recent answers close to the user so that a read does not have to reach the database.`;
const BALANCING = `# Load balancing

A load balancer spreads requests over several servers so that no single server is overloaded.`;

test("a course keeps its chapters from the plan to the yes page and to its sections, and pages added later join them", async () => {
  let morePrompt = "";
  const f = await fixture({
    imported: () =>
      answer([
        { title: "Caching", chapter: "Storage ", concepts: [concept("cache", "Cache")] },
        { title: "Eviction", chapter: "storage", concepts: [concept("lru", "Least recently used", { prerequisites: ["cache"] })] },
      ]),
    more: (_subject, _n, prompt) => {
      morePrompt = prompt;
      return answer([
        { title: "eviction", chapter: "Tuning", concepts: [concept("ttl", "Time to live", { prerequisites: ["cache"], passages: [{ source: "yours-02", startsWith: "A load balancer spreads", about: "its page" }] })] },
        { title: "Balancing", chapter: "Traffic", concepts: [concept("balancer", "Load balancer", { passages: [{ source: "yours-02", startsWith: "A load balancer spreads", about: "its page" }] })] },
      ]);
    },
    note: (id) => goodNote({ title: id }),
    savesPage: true,
  });
  const course = () => coursesView(f.study.db, f.sources).subjects.find((s) => s.code === "sd")!;
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(CACHING));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();

    assert.deepEqual(planRow(f.study.db, "sd")?.plan?.sections.map((s) => [s.title, s.chapter]), [["Caching", "Storage"], ["Eviction", "Storage"]], "the kept plan spells the chapter one way");
    assert.deepEqual(course().sections.map((s) => [s.title, s.chapter]), [["Caching", "Storage"], ["Eviction", "Storage"]], "the yes page is told each section's chapter");
    const system = (JSON.parse((f.study.db.prepare("SELECT input FROM model_calls WHERE job = 'course_planner' ORDER BY id LIMIT 1").get() as { input: string }).input) as { system: string }).system;
    assert.ok(system.includes(SECTIONS_RULE), "the planner is told what sections and chapters are for");

    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(courseSections(f.study.db, "sd").map((s) => [s.title, s.chapter, s.concepts.map((c) => c.key).join(",")]), [["Caching", "Storage", "cache"], ["Eviction", "Storage", "lru"]]);

    await takeFile(f.sources, "sd", "load-balancing.md", enc(BALANCING));
    f.librarian.pagesAdded("sd");
    f.librarian.planFiles("sd", "more");
    await f.librarian.idle();
    assert.ok(morePrompt.includes('Section "Caching", in the chapter "Storage":\n- cache: Cache.'), "the later plan is told the course's sections and chapters");
    const more = moreRows(f.study.db, "sd").at(-1);
    assert.deepEqual(more?.plan?.sections.map((s) => [s.title, s.chapter]), [["Eviction", "Storage"], ["Balancing", "Traffic"]], "a section the course has keeps its title and chapter; a new one brings its own");
    const moreSystem = (JSON.parse((f.study.db.prepare("SELECT input FROM model_calls WHERE job = 'course_planner' ORDER BY id DESC LIMIT 1").get() as { input: string }).input) as { system: string }).system;
    assert.ok(moreSystem.includes(PLACING_RULE) && moreSystem.includes(SECTIONS_RULE));

    f.librarian.approve("sd", "more");
    await f.librarian.idle();
    assert.deepEqual(plannedSections(f.study.db, "sd"), [
      { title: "Caching", chapter: "Storage" },
      { title: "Eviction", chapter: "Storage" },
      { title: "Balancing", chapter: "Traffic" },
    ]);
    assert.deepEqual(courseSections(f.study.db, "sd").map((s) => [s.title, s.chapter, s.concepts.map((c) => c.key).join(",")]), [
      ["Caching", "Storage", "cache"],
      ["Eviction", "Storage", "lru,ttl"],
      ["Balancing", "Traffic", "balancer"],
    ]);

    // Learn's list names each lesson's section and chapter from the same plan.
    const places = notePlaces(f.study.db);
    const placeOfKey = (key: string) => places.get(conceptRows(f.study.db, "sd").find((c) => c.key === key)!.noteId);
    assert.deepEqual(placeOfKey("cache"), { section: "Caching", chapter: "Storage" });
    assert.deepEqual(placeOfKey("ttl"), { section: "Eviction", chapter: "Storage" });
    assert.deepEqual(placeOfKey("balancer"), { section: "Balancing", chapter: "Traffic" });
    assert.deepEqual(course().studiedSections.map((s) => [s.title, s.chapter]), [["Caching", "Storage"], ["Eviction", "Storage"], ["Balancing", "Traffic"]], "the Library's contents are told each section's chapter");
  } finally {
    f.dispose();
  }
});
