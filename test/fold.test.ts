// A plan's yes page: tabs over one box, with the proposal's table in the first. Every section starts expanded, and
// what the user collapses is kept by stable keys, so a refresh (the plan pushed again) never expands it.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { AdditionView, ConceptView, PlanPartView } from "../src/shared/courses.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let PlanYes: ComponentType<Record<string, unknown>>;
let setFolds: (ids: readonly string[], open: boolean) => void;

before(async () => {
  r = await startRenderer();
  PlanYes = (await r.load<{ PlanYes: typeof PlanYes }>("src/renderer/courses/PlanYes.tsx")).PlanYes;
  setFolds = (await r.load<{ setFolds: typeof setFolds }>("src/renderer/Fold.tsx")).setFolds;
});
after(async () => {
  await r.close();
});

const concept = (key: string, extra: Partial<ConceptView> = {}): ConceptView => ({
  key,
  title: `Title of ${key}`,
  idea: `The idea of ${key}.`,
  kind: "idea",
  keyInsight: null,
  depth: "Understand",
  depthReason: "A reason.",
  dropped: false,
  unwritten: false,
  studied: false,
  existingNote: null,
  deeper: false,
  prerequisites: [],
  neededBy: [],
  fromPages: [],
  whyHere: null,
  mark: null,
  fixed: false,
  ...extra,
});

/** A plan of two sections; the plan is a new object each time, as a refresh pushes it. */
const plan = (extra: Partial<PlanPartView> = {}): PlanPartView => ({
  summary: "A course.",
  references: [],
  sections: [
    { title: "Basics", chapter: null, concepts: [concept("a", { dropped: true }), concept("b", { mark: "new", studied: true }), concept("c", { fixed: true })], studied: false, studiedSome: true },
    { title: "Patterns", chapter: null, concepts: [concept("d")], studied: false, studiedSome: false },
  ],
  additions: [],
  unsure: [],
  refined: null,
  repairs: ["One repair."],
  atYes: null,
  counts: { concepts: 3, newNotes: 3, lessons: 2, deeper: 0 },
  refine: { stage: "idle", note: null, blocked: null, files: [], addsOnly: false },
  ...extra,
});

const html = (subject = "t1", extra: Partial<PlanPartView> = {}): string => r.html(createElement(PlanYes, { subject, plan: plan(extra) }));
/** The id under which the app keeps that a section of plan t1 is collapsed. */
const collapsed = (section: string): string => `plan/t1/course/collapsed/${section}`;

test("a refused confirmation restores the button and shows the reason on the existing work error line", async () => {
  const { runWork } = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const key = "approve/rain/course/";
  await runWork(key, async () => ({ ok: false, reason: "Rain and Snow both reuse the same note." }));
  const page = html("rain");
  assert.match(page, /class="work-error" role="alert"><span>Rain and Snow both reuse the same note./);
  assert.match(page, /aria-busy="false">Yes, start this course/);
  assert.doesNotMatch(page, /Starting the course/);
  await runWork(key, async () => ({ ok: true }));
  assert.doesNotMatch(html("rain"), /Rain and Snow/);
});

test("the new concepts page fits the plan beneath its title and uses the page message for an empty result", async () => {
  const { CoursePage } = await r.load<{ CoursePage: ComponentType<Record<string, unknown>> }>("src/renderer/courses/CoursePage.tsx");
  const draw = (stage: "ready" | "nothing") => r.html(createElement(CoursePage, {
    course: { code: "ab", name: "Botany", stage: "done", more: { ...plan(), stage, pages: [], text: "Add water transport" } },
    what: "more", tools: null, docker: null, practice: null, onLeave: () => undefined,
  }));
  assert.match(draw("ready"), /course-page plan-page".*<\/h1><div class="plan"><div class="tabs-box">/);
  assert.match(draw("nothing"), /class="page-message".*already covers the concepts you requested.*Got it/);
});

test("a course's page keeps the name of what it is while its plan waits, runs, fails and is ready, and says each state once", async () => {
  const { CoursePage } = await r.load<{ CoursePage: ComponentType<Record<string, unknown>> }>("src/renderer/courses/CoursePage.tsx");
  const draw = (what: string, course: Record<string, unknown>) => r.html(createElement(CoursePage, {
    course: { code: "ab", name: "Botany", mode: "taught", note: null, more: null, ...course },
    what, tools: null, docker: null, practice: null, onLeave: () => undefined,
  }));
  const title = /<h1>New course plan: <span class="title-of">Botany<\/span><\/h1>/;
  const waits = draw("plan", { stage: "queued" });
  assert.match(waits, title);
  assert.match(waits, /<p class="working">Waiting to be planned\.<\/p>/, "a plan that waits says so, and nothing turns");
  assert.doesNotMatch(waits, /class="spinner"|is planning/);
  const runs = draw("plan", { stage: "planning" });
  assert.match(runs, title);
  assert.match(runs, /role="status"><span class="spinner" aria-hidden="true"><\/span>The app is planning this course\./);
  const failed = draw("plan", { stage: "failed", note: "The model could not be reached." });
  assert.match(failed, title);
  assert.match(failed, /<div class="failed" data-destination="plan-failure"[^>]*><p><b>Planning stopped<\/b><\/p><p>The model could not be reached\.<\/p>.*Plan again/);
  const later = (more: Record<string, unknown>) => draw("more", { stage: "done", more: { ...plan(), pages: ["Week 5", "Week 6"], text: "", note: null, ...more } });
  assert.match(later({ stage: "planning" }), /<h1>New concepts: <span[^>]*>Botany<\/span><\/h1>.*class="spinner".*reading &quot;Week 5&quot; and &quot;Week 6&quot; for what the course does not have/);
  assert.match(later({ stage: "planning", pages: ["a", "b", "c", "d"] }), /reading your 4 new pages for what the course does not have/, "many pages are a number, not a paragraph of names");
  assert.match(later({ stage: "failed" }), /<b>&quot;Week 5&quot; and &quot;Week 6&quot; could not be planned<\/b>.*Leave them as sources/);
  assert.match(later({ stage: "queued" }), /<p class="working">Waiting to be planned\.<\/p>/);
  const refine = draw("refine", { stage: "done", refine: { stage: "idle", note: null, blocked: null, addsOnly: true, files: [] } });
  assert.match(refine, /<h1>Refine the plan: <span[^>]*>Botany/);
  assert.equal(refine.match(/>Refine the plan/g)?.length, 1, "the page says its name once");
});

test("Plan again on a plan that waits for the yes asks first and names what is lost", async () => {
  const { PlanAgainQuestion } = await r.load<{ PlanAgainQuestion: ComponentType<Record<string, unknown>> }>("src/renderer/courses/PlanAgainQuestion.tsx");
  const ask = r.html(createElement(PlanAgainQuestion, { title: "Plan this course again?", children: "This plan is lost.", onCancel: () => undefined, onPlanAgain: () => undefined }));
  assert.match(ask, /Plan this course again\?.*This plan is lost\. A new plan can take half an hour or more\..*>Cancel<.*class="primary">Plan again</);
  assert.doesNotMatch(html(), /your changes to it are lost/, "the question waits for the press");
});

test("a proposal made only of reuse can start, including an unwritten note, without Library controls", () => {
  const shared = plan({
    sections: [{ title: "Orbits", chapter: null, concepts: [concept("moon", { existingNote: "sk-01", unwritten: true })], studied: false, studiedSome: false }],
    counts: { concepts: 1, newNotes: 0, lessons: 1, deeper: 0 },
    atYes: { total: 1, studied: 0 },
  });
  const page = html("reuse", shared);
  assert.match(page, /Already in your Library \(1\)<\/span><span> · 1 written as soon as you confirm/);
  assert.doesNotMatch(page, /New notes/, "a count of nothing is left out");
  assert.match(page, /In your Library · Not written yet/);
  assert.doesNotMatch(page, /New in your Library since this plan|Compare again|Splits|Split declined/);
  assert.match(page, /Yes, start this course \(1\)/);
  assert.doesNotMatch(page, /<button[^>]*disabled[^>]*>Yes, start/);
  const more = r.html(createElement(PlanYes, { subject: "reuse", part: "more", plan: shared }));
  assert.match(more, /Yes, add concepts \(1\)/);
  assert.doesNotMatch(more, /Nothing to add/);
});

test("a pending yes shows its own progress and a failed one leaves the reason beside the enabled button", () => {
  const during = html("match", { refine: { ...plan().refine, stage: "confirming", blocked: "The plan is being confirmed." } });
  assert.match(during, /data-state="working" disabled="" aria-busy="true">.*Starting the course…/);
  assert.doesNotMatch(during, /Refining…|Comparing|Compare again|Library changed/);
  const after = html("match", { refine: { ...plan().refine, stage: "confirmation_failed", note: "The plan could not be confirmed." } });
  assert.match(after, /class="work-error" role="alert"><span>The plan could not be confirmed\./);
  assert.match(after, /aria-busy="false">Yes, start this course/);
  assert.doesNotMatch(after, /plan-tab-failed|Try again/);
});

test("a plan starts on its Proposal tab with every section expanded; each column is named once, each row is one line, and a row's state is a tag after its name", () => {
  const page = html();
  for (const head of ["Section / Concept", "Depth", "Studied before?", "Drop?"]) assert.ok(page.includes(head), `the head names ${head}`);
  assert.match(page, /role="tab"[^>]*aria-selected="true"[^>]*>Proposal</);
  assert.match(page, /Repairs<span class="plan-count">\(1\)<\/span>/, "a tab says how many rows it holds");
  assert.ok(!page.includes(">References<"), "a plan with no references has no tab for them");
  assert.match(page, /Basics<\/span><span class="plan-count">\(2\)/, "a section counts the concepts it keeps");
  assert.match(page, /Patterns<\/span><span class="plan-count">\(1\)/);
  assert.match(page, /All sections<span class="plan-count">\(3\)/, "the last row counts every concept kept");
  assert.ok(page.includes("Title of a") && page.includes("Title of d"), "every section starts expanded");
  assert.match(page, /aria-label="Collapse all sections"/);
  assert.match(page, /<span id="[^"]+" hidden="">The idea of b\.<\/span>/, "a concept's description is its name's note, not a row under it");
  assert.equal((page.match(/Reference:<\/b>/g) ?? []).length, 1, "the four depths are explained once, in the head");
  assert.match(page, /aria-label="Studied before: all of Basics" aria-checked="mixed"/, "a section with some concepts ticked shows a dash");
  assert.match(page, /aria-label="Studied before: every concept" aria-checked="mixed"/, "the last row's box sets every concept");
  assert.ok(!page.includes("Drop every concept"), "no box drops the whole plan");
  assert.match(page, /<tr class="plan-item-row is-dropped" data-pick="[^"]+" data-tick-row="[^"]+">/, "a dropped concept's row is marked, so its name can be quieter");
  for (const [tone, word] of [["bad", "Dropped"], ["new", "New"], ["due", "Repaired"]]) {
    assert.ok(page.includes(`<span class="tag row-state" data-tone="${tone}">${word}</span>`), `a row says it is ${word} in a tag after its name`);
  }
  assert.equal((page.match(/class="tag row-state"/g) ?? []).length, 3, "an expanded section leaves the states to its concepts' rows, and a row with no state has no tag");
  assert.ok(!page.includes("plan-key") && !/class="[^"]*shade-/.test(page), "no row is filled with a colour, so there is no key of colours");
  assert.ok(!page.includes("Changed") && !page.includes("In your Library"));
});

test("a collapsed section hides its concepts and takes the state of what it hides; a new plan object keeps it collapsed", () => {
  setFolds([collapsed("Basics")], true);
  let page = html();
  assert.ok(!page.includes("Title of a") && !page.includes("Title of c"));
  assert.ok(page.includes("Title of d"), "the other section stays expanded");
  assert.match(page, /Basics<\/span><span class="plan-count">\(2\)<\/span><span class="tag row-state" data-tone="due">Repaired<\/span>/, "the section's row stands for the repaired concept in it");
  assert.match(page, /aria-label="Collapse all sections"/, "the head's chevron collapses while any section is expanded");

  setFolds([collapsed("Patterns")], true);
  page = html();
  assert.ok(!page.includes("Title of d"));
  assert.match(page, /aria-label="Expand all sections"/);

  setFolds([collapsed("Basics"), collapsed("Patterns")], false);
  page = html();
  assert.ok(page.includes("Title of a") && page.includes("Title of d"));
});

test("a section's own state shows on its row while it is expanded: new when all it keeps is new, dropped when it keeps nothing", () => {
  const page = html("t2", {
    sections: [
      { title: "Fresh", chapter: null, concepts: [concept("n", { mark: "new" })], studied: false, studiedSome: false },
      { title: "Gone", chapter: null, concepts: [concept("g", { dropped: true })], studied: false, studiedSome: false },
    ],
  });
  assert.match(page, /Fresh<\/span><span class="plan-count">\(1\)<\/span><span class="tag row-state" data-tone="new">New<\/span>/);
  assert.match(page, /<tr class="plan-section-row is-dropped">.*Gone<\/span><span class="plan-count">\(0\)<\/span><span class="tag row-state" data-tone="bad">Dropped<\/span>/);
  assert.ok(!page.includes('aria-label="Studied before: all of Gone"'), "a dropped section has nothing left to set but the box that puts it back");
  assert.match(page, /aria-label="Drop all of Gone" checked=""/);
});

test("a plan with chapters: a chapter is a heading row over its sections, counts what they keep, and stands for what it hides when collapsed", () => {
  const sections = [
    { title: "Loops", chapter: "Basics", concepts: [concept("a", { studied: true }), concept("b", { fixed: true })], studied: false, studiedSome: true },
    { title: "Functions", chapter: "Basics", concepts: [concept("c")], studied: false, studiedSome: false },
    { title: "Wrap-up", chapter: null, concepts: [concept("d")], studied: false, studiedSome: false },
    { title: "More loops", chapter: "Basics", concepts: [concept("e")], studied: false, studiedSome: false },
  ];
  let page = html("t5", { sections });
  assert.ok(page.includes("Chapter / Section / Concept"), "the head names all three levels");
  assert.match(page, /aria-label="Collapse all chapters and sections"/);
  assert.match(page, /<tr class="plan-chapter-row">.*?Basics<\/span><span class="plan-count">\(3\)<\/span><\/button>/, "a chapter counts the concepts its sections keep, and leaves a concept's state to its row");
  assert.match(page, /aria-label="Studied before: all of the chapter Basics" aria-checked="mixed"/, "a chapter with some concepts ticked shows a dash");
  assert.ok(page.includes('aria-label="Drop all of the chapter Basics"'));
  assert.equal((page.match(/<tbody class="in-chapter">/g) ?? []).length, 3, "a chapter's sections are set inside it; a section outside a chapter is not");
  assert.ok(page.indexOf("Wrap-up") < page.indexOf("More loops"), "the teaching order is kept: a chapter is not brought together over a section between its parts");
  assert.match(page, /Basics \(continued\)<\/span><span class="plan-count">\(1\)/, "a chapter that comes back says it is the same one, further on");
  assert.match(page, /All sections<span class="plan-count">\(5\)/);

  setFolds(["plan/t5/course/collapsed-chapter/Basics"], true);
  page = html("t5", { sections });
  assert.ok(!page.includes(">Loops<") && !page.includes(">Functions<") && !page.includes("Title of a"), "a collapsed chapter hides its sections");
  assert.ok(page.includes(">Wrap-up<") && page.includes(">More loops<"), "the rest stays expanded");
  assert.match(page, /<tr class="plan-chapter-row">.*?Basics<\/span><span class="plan-count">\(3\)<\/span><span class="tag row-state" data-tone="due">Repaired<\/span>/, "the chapter's row stands for the repaired concept it hides");
});

test("the other parts of a plan are tabs of the same rank, each kept on the page; what a refine did is a banner", () => {
  const page = html("t3", {
    references: [{ title: "A syllabus", url: "https://www.example.edu/syllabus" }],
    refined: { summary: "Added a concept.", dropped: ["Recursion"] },
  });
  assert.match(page, /References<span class="plan-count">\(1\)<\/span>/);
  assert.match(page, /<td class="plan-words-cell plan-site">example\.edu<\/td>/, "a reference names its site");
  assert.match(page, /role="tabpanel"[^>]*hidden=""/, "a tab not shown stays on the page, so what was typed or scrolled to in it is kept");
  assert.ok(page.includes("One repair."));
  assert.match(page, /<aside class="plan-banner"[^>]*>.*Refine summary.*Added a concept\..*<s>Recursion<\/s>/);
  assert.match(page, /aria-label="Close: Refine summary"/);
});

test("additions stand under the sections they join, in the plan's order; with no section named they are one plain list", () => {
  const add = (key: string, section: string | null): AdditionView => ({ key, title: `Idea ${key}`, idea: "An idea.", kind: "idea", keyInsight: null, depth: "Understand", depthReason: "", reason: `Why ${key}.`, section, ticked: key === "x", prerequisites: [], neededBy: [], mark: null, fixed: false });
  const shown = html("t7", { additions: [add("x", null), add("y", "Patterns"), add("z", "Basics")] });
  const table = /Section \/ Concept(?:(?!<\/table>).)*What it adds.*?<\/table>/s.exec(shown)?.[0] ?? "";
  assert.match(table, /Basics<.*Idea z.*Patterns<.*Idea y.*Other concepts<.*Idea x/s);
  assert.match(table, /aria-label="Add all of Basics"/);
  assert.doesNotMatch(html("t8", { additions: [add("x", null)] }), /Other concepts/);
});

test("when the only chapter is collapsed the next press can expand the whole proposal", () => {
  const sections = plan().sections.map((s) => ({ ...s, chapter: "Part" }));
  const chapter = "plan/t6/course/collapsed-chapter/Part";
  setFolds([chapter], true);
  try {
    assert.match(html("t6", { sections }), /aria-label="Expand all chapters and sections"/);
  } finally {
    setFolds([chapter], false);
  }
});

test("the Refine tab's name carries the state of a refine, so the user sees it from another tab: at work, or failed", () => {
  const during = (stage: "refining" | "failed"): string => html("t4", { refine: { stage, note: null, blocked: null, files: [], addsOnly: false } });
  assert.match(during("refining"), /Refine<span class="spinner" role="img" aria-label="at work"><\/span><\/button>/);
  assert.doesNotMatch(during("refining"), />Refining…</);
  assert.match(during("refining"), /disabled="" aria-busy="false">Yes, start this course/);
  assert.match(during("failed"), /Refine<span class="plan-tab-failed">failed<\/span><\/button>/);
  assert.doesNotMatch(html("t4"), /plan-tab-failed|class="spinner"/, "a plan with no refine has no mark");
});

test("a refine that failed is said in the box of every failure on a course's page, with its reason, Try again and Dismiss", async () => {
  const { RefineArea } = await r.load<{ RefineArea: ComponentType<Record<string, unknown>> }>("src/renderer/courses/RefineArea.tsx");
  const area = r.html(createElement(RefineArea, { subject: "ab", part: "course", tab: true, refine: { ...plan().refine, stage: "failed", note: "The new plan left out two concepts." } }));
  const box = /<div class="failed"[^>]*data-destination="refine"[^>]*>.*?<div class="button-row">.*?<\/div>/s.exec(area)?.[0] ?? "";
  assert.match(box, /Refine failed/);
  assert.match(box, /The new plan left out two concepts\./);
  assert.match(box, />Try again<\/button>.*>Dismiss<\/button>/s);
});

test("after confirmation Refine asks for additions and keeps the question on the page", async () => {
  const { RefineArea } = await r.load<{ RefineArea: ComponentType<Record<string, unknown>> }>("src/renderer/courses/RefineArea.tsx");
  const page = r.html(createElement(RefineArea, { subject: "ab", part: "course", page: true, refine: { ...plan().refine, addsOnly: true } }));
  assert.match(page, />Which concepts should be added\?<\/label>/);
  assert.doesNotMatch(page, /go deeper/);
});
