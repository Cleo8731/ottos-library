// Sifting the user's own files (M27, M28.2): the planner lists passages that are padding for
// this learner (left out, not asked) and passages it is unsure about (asked on the yes page);
// the yes turns both into what every note's writer is told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { completeFirstRun } from "../src/core/learner.ts";
import { choicesOf, isTaught } from "../src/core/librarian/sifting.ts";
import { importedPlanOf, importedPlanSchema, planProblems, planSchema, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { insertPassageChoices, passageChoices } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { fixture, firstRun, notesFrom, planFor, type Fixture } from "./helpers/librarian-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const PROMOTION = "After conducting thousands of interviews at big companies, we have collected what candidates need to know. Our course is used by tens of thousands of engineers.";
const STORY = "When I first built a cache, a customer in Lisbon rang me at midnight to say the site was down.";

const PAGE = `# Caching

${PROMOTION}

A cache keeps copies of recent answers close to the user so that a read does not have to reach the database.

${STORY}

When the cache is full it must evict an entry. The least recently used entry is evicted first.`;

const PADDING = { source: "yours-01", startsWith: "After conducting thousands of interviews", about: "course promotion" };
const UNSURE = {
  key: "midnight-call",
  source: "yours-01",
  startsWith: "When I first built a cache",
  summary: "A story about a cache outage that a customer reported at midnight.",
  teach: false,
  reason: "Leave it out: the story does not say what goes wrong inside a cache.",
  concept: "cache",
};

/** One concept of an imported plan, as the planner gives it. */
const concept = (key: string, title: string, startsWith: string) => ({
  key,
  title,
  idea: `${title} is one idea that the page teaches, in one sentence.`,
  terms: [title.toLowerCase()],
  kind: "idea",
  depth: "Understand",
  depthReason: "You will need it in practice.",
  whyHere: "You need it for this course.",
  prerequisites: [],
  kindOf: null,
  existingNote: null,
  passages: [{ source: "yours-01", startsWith, about: "where the page teaches it" }],
});

const cachingPlan = (extra: Record<string, unknown> = {}) => ({
  summary: "Your page teaches two ideas about caching.",
  sections: [{ title: "Caching", concepts: [concept("cache", "Cache", "A cache keeps copies of recent answers"), concept("cache-eviction", "Cache eviction", "When the cache is full")] }],
  forwardLinks: [],
  additions: [],
  padding: [PADDING],
  unsure: [UNSURE],
  ...extra,
});

const promptOf = (f: Fixture, header: string): string => f.model.seen.map((s) => s.prompt).find((p) => p.includes(header)) ?? "";
const course = (f: Fixture, code: string) => coursesView(f.study.db, f.sources).subjects.find((s) => s.code === code)!;

test("the plan's checks accept padding and unsure passages of the user's files, and send back one that names a web page, a repeated key or a concept the plan lacks", () => {
  const study = tempStudy();
  try {
    const sources = new SourceStore(study.dir);
    const ctx: PlanCheckContext = { subject: "sd", existing: new Map(), sources, size: { min: 1, max: 150 }, pages: new Set(["yours-01"]) };
    const plan = (answer: Record<string, unknown>) => importedPlanOf(importedPlanSchema.parse(answer));

    const good = plan(cachingPlan());
    assert.deepEqual(planProblems(good, ctx), []);
    assert.deepEqual(good.padding, [PADDING]);
    assert.deepEqual(good.unsure?.map((u) => u.key), ["midnight-call"]);
    // A plan that says nothing about sifting is a plan with none.
    const plain = plan(cachingPlan({ padding: undefined, unsure: undefined }));
    assert.deepEqual([plain.padding, plain.unsure], [[], []]);

    assert.match(planProblems(plan(cachingPlan({ padding: [{ ...PADDING, source: "web-01" }] })), ctx).join("\n"), /"web-01", which is not one of the learner's files/);
    assert.match(planProblems(plan(cachingPlan({ unsure: [{ ...UNSURE, source: "yours-09" }] })), ctx).join("\n"), /"yours-09", which is not one of the learner's files/);
    assert.match(planProblems(plan(cachingPlan({ unsure: [{ ...UNSURE, concept: "nowhere" }] })), ctx).join("\n"), /"nowhere", which is not a concept of this plan/);
    assert.match(planProblems(plan(cachingPlan({ unsure: [UNSURE, UNSURE] })), ctx).join("\n"), /"midnight-call" is used for two unsure passages/);
    // A key must be lowercase words joined by dashes, as a concept's is. The list has no limit (the user, 2026-11-27): 40 passages are accepted.
    assert.equal(importedPlanSchema.safeParse(cachingPlan({ unsure: [{ ...UNSURE, key: "Midnight Call" }] })).success, false);
    assert.equal(importedPlanSchema.safeParse(cachingPlan({ unsure: Array.from({ length: 40 }, (_, i) => ({ ...UNSURE, key: `story-${i}` })) })).success, true);
  } finally {
    study.dispose();
  }
});

test("what the yes decides: padding and unticked passages are left out, a ticked one is material for its concept (only if that concept is written)", () => {
  const plan = importedPlanOf(importedPlanSchema.parse(cachingPlan()));
  const verdicts = (taught: string[], written: string[]) => choicesOf(plan, { taught }, new Set(written)).map((c) => [c.verdict, c.startsWith, c.conceptKey]);
  assert.deepEqual(verdicts([], ["cache"]), [["left_out", PADDING.startsWith, null], ["left_out", UNSURE.startsWith, null]]);
  assert.deepEqual(verdicts(["midnight-call"], ["cache"]), [["left_out", PADDING.startsWith, null], ["material", UNSURE.startsWith, "cache"]]);
  assert.deepEqual(verdicts(["midnight-call"], ["cache-eviction"]), [["left_out", PADDING.startsWith, null]], "its concept was dropped, so the passage feeds nothing");
});

test("an unsure passage stands as the planner recommends until the user changes it, and a plan from before it recommended has it unticked", () => {
  const ticked = (teach: boolean | undefined, edits: { taught?: string[]; leftOut?: string[] } = {}) => isTaught({ key: "midnight-call", ...(teach === undefined ? {} : { teach }) }, { taught: [], ...edits });
  assert.deepEqual([ticked(true), ticked(false), ticked(undefined)], [true, false, false]);
  assert.equal(ticked(true, { leftOut: ["midnight-call"] }), false);
  assert.equal(ticked(false, { taught: ["midnight-call"] }), true);
});

test("the yes page shows a passage the planner recommends as ticked; the user's untick leaves it out, and a tick puts it back", async () => {
  const f = await fixture({ imported: () => cachingPlan({ unsure: [{ ...UNSURE, teach: true }] }), note: notesFrom, savesPage: true }, { planSize: { min: 1, max: 150 } });
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(PAGE));
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    const ticks = () => course(f, "sd").unsure.map((u) => u.ticked);
    assert.deepEqual(ticks(), [true]);
    f.librarian.setUnsureTicked("sd", "midnight-call", false);
    assert.deepEqual(ticks(), [false]);
    f.librarian.setUnsureTicked("sd", "midnight-call", true);
    f.librarian.setUnsureTicked("sd", "midnight-call", false);
    f.librarian.setUnsureTicked("sd", "midnight-call", true);
    assert.deepEqual(ticks(), [true]);
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(passageChoices(f.study.db, "sd").map((r) => [r.verdict, r.conceptKey]), [["left_out", null], ["material", "cache"]]);
  } finally {
    f.dispose();
  }
});

test("an imported course: padding is left out silently, unsure passages are asked on the yes page, and the answer reaches each note's writer", async () => {
  const f = await fixture({ imported: () => cachingPlan(), note: notesFrom, savesPage: true }, { planSize: { min: 1, max: 150 } });
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(PAGE));
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();

    // The planner was told what is wanted from the course, the sifting rules and that it reads only the user's pages.
    const call = f.model.seen.find((c) => c.prompt.includes("from the learner's own pages"));
    assert.ok(call);
    const asked = call.prompt;
    const rules = String(call.options.systemPrompt);
    assert.match(asked, /What the learner wants from this course, in their own words:\n/);
    assert.match(rules, /Sifting the learner's files/);
    assert.match(rules, /Padding: marketing and course promotion/);
    assert.match(rules, /really cannot judge/);

    // The yes page lists the unsure passage, with its file and reason, unticked; the padding is not shown.
    const view = course(f, "sd");
    assert.equal(view.stage, "ready");
    assert.deepEqual(view.unsure, [{ key: "midnight-call", summary: UNSURE.summary, file: "Caching", reason: UNSURE.reason, ticked: false, concept: "Cache" }]);
    assert.ok(!JSON.stringify(view).includes("course promotion"), "sure padding is never shown");
    // A key that is not an unsure passage changes nothing; ticking and unticking work.
    f.librarian.setUnsureTicked("sd", "nonsense", true);
    assert.equal(course(f, "sd").unsure[0]?.ticked, false);
    f.librarian.setUnsureTicked("sd", "midnight-call", true);
    assert.equal(course(f, "sd").unsure[0]?.ticked, true);
    f.librarian.setUnsureTicked("sd", "midnight-call", false);
    assert.equal(course(f, "sd").unsure[0]?.ticked, false);
    f.librarian.setUnsureTicked("sd", "midnight-call", true);

    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(passageChoices(f.study.db, "sd").map((c) => [c.verdict, c.startsWith, c.conceptKey]), [["left_out", PADDING.startsWith, null], ["material", UNSURE.startsWith, "cache"]]);

    // The writer of the note it feeds is told the padding is left out and the ticked passage is material; the other note's writer is told only the padding.
    const cache = promptOf(f, "Write the note sd-01");
    assert.match(cache, /Padding in the user's files\. These passages were judged not worth teaching this learner/);
    assert.match(cache, /- yours-01 "Caching", the passage that starts "After conducting thousands of interviews": course promotion/);
    assert.match(cache, /The learner chose these passages to be taught[^\n]*\n- yours-01 "Caching", the passage that starts "When I first built a cache": A story about a cache outage/);
    const eviction = promptOf(f, "Write the note sd-02");
    assert.match(eviction, /the passage that starts "After conducting thousands of interviews"/);
    assert.ok(!eviction.includes("The learner chose these passages"), "a passage the user ticked feeds only its own concept");
  } finally {
    f.dispose();
  }
});

test("a writer receives the rest of a passage beyond a copied opening, and equivalent openings share one decision", async () => {
  const f = await fixture({ imported: () => cachingPlan(), note: notesFrom, savesPage: true }, { planSize: { min: 1, max: 150 } });
  try {
    const text = PAGE.replace("cache keeps copies", "ca\u200Bche keeps\n\u0088 copies").replace("database", "data\u00ADbase");
    await takeFile(f.sources, "sd", "caching.md", enc(text));
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("sd");
    await f.librarian.idle();
    const cache = promptOf(f, "Write the note sd-01");
    assert.match(cache, /close to the user so that a read does not have to reach the database/);
    assert.doesNotMatch(cache, /[\u200B\u0088\u00AD]/);
    const choices = passageChoices(f.study.db, "sd");
    assert.ok(choices.length > 0);
    insertPassageChoices(f.study.db, "sd", choices.map((c) => ({ ...c, startsWith: c.startsWith.replace(" ", "\n\uF0B7 ") })));
    assert.deepEqual(passageChoices(f.study.db, "sd"), choices);
  } finally {
    f.dispose();
  }
});

test("an unsure passage the user leaves unticked is told to the writer as left out", async () => {
  const f = await fixture({ imported: () => cachingPlan({ padding: [] }), note: notesFrom, savesPage: true }, { planSize: { min: 1, max: 150 } });
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(PAGE));
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("sd");
    await f.librarian.idle();
    const cache = promptOf(f, "Write the note sd-01");
    assert.match(cache, /the passage that starts "When I first built a cache": the planner was unsure, and it was left out when the learner confirmed the plan/);
    assert.ok(!cache.includes("The learner chose these passages"));
  } finally {
    f.dispose();
  }
});

test("a Taught subject with files of its own is sifted too, and one without files is not asked to", async () => {
  const withFiles = (plan: ReturnType<typeof planFor>) => ({
    ...plan,
    padding: [PADDING],
    unsure: [{ ...UNSURE, concept: "hash-map" }],
  });
  const f = await fixture({ plan: (subject) => (subject === "cd" ? withFiles(planFor()) : planFor()), note: notesFrom, savesPage: true });
  try {
    await takeFile(f.sources, "cd", "caching.md", enc(PAGE));
    firstRun(f, { cd: "taught", sd: "taught" });
    f.librarian.start();
    await f.librarian.idle();

    assert.match(promptOf(f, "subject code cd"), /Sifting the learner's files/);
    assert.ok(!promptOf(f, "subject code sd").includes("Sifting the learner's files"), "no files, nothing to sift");
    assert.deepEqual(course(f, "cd").unsure.map((u) => [u.key, u.concept]), [["midnight-call", "Hash map"]]);
    assert.deepEqual(course(f, "sd").unsure, []);
    // The taught plan's schema takes the same two lists, and they are optional.
    assert.equal(planSchema.safeParse({ ...planFor(), padding: [PADDING], unsure: [UNSURE] }).success, true);
    assert.equal(planSchema.safeParse(planFor()).success, true);
  } finally {
    f.dispose();
  }
});

test("pages added later are sifted too: the plan for them asks about its unsure passages on its own yes", async () => {
  const MORE_PAGE = `# Monitoring\n\nA metric is a number measured over time, such as the requests a server handles each second.\n\n${STORY}`;
  const f = await fixture(
    {
      imported: () => cachingPlan({ padding: [], unsure: [] }),
      more: () => ({
        summary: "Your new page teaches one concept.",
        sections: [{ title: "Monitoring", concepts: [{ ...concept("metrics", "Metrics", "A metric is a number"), passages: [{ source: "yours-02", startsWith: "A metric is a number", about: "the idea" }] }] }],
        additions: [],
        padding: [{ source: "yours-02", startsWith: "When I first built a cache", about: "an anecdote" }],
        unsure: [{ ...UNSURE, key: "outage-story", source: "yours-02", concept: "metrics" }],
      }),
      note: notesFrom,
      savesPage: true,
    },
    { planSize: { min: 1, max: 150 } },
  );
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(PAGE));
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("sd");
    await f.librarian.idle();

    await takeFile(f.sources, "sd", "monitoring.md", enc(MORE_PAGE));
    f.librarian.pagesAdded("sd");
    f.librarian.planFiles("sd", "more");
    await f.librarian.idle();
    const more = course(f, "sd").more;
    assert.equal(more?.stage, "ready");
    assert.deepEqual(more?.unsure.map((u) => [u.key, u.file, u.concept, u.ticked]), [["outage-story", "Monitoring", "Metrics", false]]);

    f.librarian.setUnsureTicked("sd", "outage-story", true, "more");
    f.librarian.approve("sd", "more");
    await f.librarian.idle();
    const rows = passageChoices(f.study.db, "sd");
    assert.deepEqual(rows.filter((r) => r.source === "yours-02").map((r) => [r.verdict, r.conceptKey]), [["left_out", null], ["material", "metrics"]]);
    const metrics = promptOf(f, "Write the note sd-03");
    assert.match(metrics, /the passage that starts "When I first built a cache": an anecdote/);
    assert.match(metrics, /The learner chose these passages to be taught/);
  } finally {
    f.dispose();
  }
});

test("nothing the model is told is tailored to one user: the planner's and the writer's instructions name no interview and no fixed subject", async () => {
  const f = await fixture({ note: notesFrom, savesPage: true });
  try {
    completeFirstRun(f.study.db, { background: { known: "", style: "", toward: "" }, goals: [], subjects: [{ code: "oc", name: "Organic chemistry", mode: "taught", purpose: "I want to pass my chemistry exam." }] }, () => f.now.value);
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("oc");
    await f.librarian.idle();

    const planner = f.model.seen.find((c) => c.prompt.includes("subject code oc"));
    assert.ok(planner);
    assert.match(planner.prompt, /Plan the Organic chemistry course/);
    assert.match(planner.prompt, /\(They wrote nothing; assume an adult who is new to this subject\.\)/);
    assert.match(planner.prompt, /What the learner wants from this course, in their own words:\nI want to pass my chemistry exam\./);
    assert.ok(f.model.seen.length >= 2, "a plan and at least one note were written");
    // The instructions of every call, and the planner's request; the writer's request holds the fake plan's own wording, which is test data.
    const told = [planner.prompt, ...f.model.seen.map((c) => String(c.options.systemPrompt))];
    for (const text of told) assert.doesNotMatch(text, /interview|forward-deployed|coding|system design|two subjects|\bcd-|\bsd-/i, text.slice(0, 80));
  } finally {
    f.dispose();
  }
});
