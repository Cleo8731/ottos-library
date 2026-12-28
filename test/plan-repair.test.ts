// A plan the app's checks refuse twice is not thrown away (the user, 2026-11-27): when the planner's last answer has the plan's shape, code
// repairs what it
// can, the plan waits for the yes, and the yes page lists what was changed. Also here: a course
// has no size range (a guard of 1,000 only), the planner's three-hour time limit, and the script
// that saves a refused plan from the study record.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import { JOBS } from "../src/core/calls/jobs.ts";
import { mapAnswer, runModelCall } from "../src/core/calls/call.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { MAX_CONCEPTS, conceptsOf, importedPlanOf, importedPlanSchema, planProblems, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { devPlanSize, plannerPrompt, planSize } from "../src/core/librarian/planner.ts";
import { recoverPlan } from "../src/core/librarian/recover.ts";
import { RepairLog, repairPlan, repairedPlan } from "../src/core/librarian/repair.ts";
import { CHANGES_TEACHING, toldRepairs, type RepairKind } from "../src/core/librarian/repair-kinds.ts";
import { SIFTING_RULES } from "../src/core/librarian/sifting.ts";
import { conceptRows, planRow, refineRows, updatePlan } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import type { CoursePlan } from "../src/shared/courses.ts";
import { answers, fakeCodex } from "./helpers/fake-codex.ts";
import { fixture, firstRun, notesFrom, planFor, type Fixture } from "./helpers/librarian-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const course = (f: Fixture, code: string) => coursesView(f.study.db, f.sources).subjects.find((s) => s.code === code)!;

const CACHING = `# Caching

A cache keeps copies of recent answers close to the user so that a read does not have to reach the database.

When the cache is full it must evict an entry. The least recently used entry is evicted first.`;
const BALANCING = `# Load balancing

A load balancer spreads requests over several servers so that no single server is overloaded.`;

type Json = Record<string, unknown>;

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

/** An imported plan (the tool's input) with `over` laid on top. */
const importedAnswer = (sections: { title: string; concepts: Json[] }[], over: Json = {}): Json => ({
  summary: "Your two pages teach a few concepts, on caching and on load balancing.",
  sections,
  forwardLinks: [],
  additions: [],
  ...over,
});

// ---- A course has no size range ----------------------------------------------------------------

test("a Taught course has no size range: the guard is 1,000, the prompt asks for no number, and a development run still sets a small one", () => {
  assert.deepEqual(planSize(), { min: 1, max: 1000 });
  assert.equal(MAX_CONCEPTS, 1000);
  assert.deepEqual(devPlanSize("3"), { min: 2, max: 3 });
  assert.equal(devPlanSize("0"), undefined);
  const input = {
    learner: { aboutMe: "I know Python.", toward: "", subjects: [] },
    subject: { code: "cd", name: "Coding", mode: "taught" as const },
    index: [],
    size: planSize(),
  };
  const prompt = plannerPrompt(input);
  assert.match(prompt, /there is no fixed number of concepts/i);
  // A date, and how well the learner wants to know the subject, never make a course smaller; their words about what to cover shape it.
  assert.match(prompt, /Plan every idea the course the learner described needs, whatever dates they name and however well or fast the learner wants to know it/);
  assert.match(prompt, /a purpose, a field, a level, topics to include or leave out/);
  assert.doesNotMatch(prompt, /smaller course|near date/);
  assert.match(prompt, /drops what they do not want/);
  assert.doesNotMatch(prompt, /between \d+ and \d+|aiming for|SMALL TEST RUN/);
  assert.match(plannerPrompt({ ...input, size: devPlanSize("3")! }), /SMALL TEST RUN\. Plan between 2 and 3 concepts/);
});

test("the course planner may run for three hours", () => {
  assert.equal(JOBS.course_planner.timeoutMs, 10_800_000);
});

test("the sifting rules tell the planner nothing about how long the \"unsure\" list may be", () => {
  assert.doesNotMatch(SIFTING_RULES, /none to five|keep[^.]*short|usually/i);
  // The list itself (not what is inside each passage) has no size bound and no word about keeping it short.
  const list = z.toJSONSchema(importedPlanSchema.shape.unsure as z.ZodType) as { maxItems?: number; description?: string };
  assert.equal(list.maxItems, undefined);
  assert.doesNotMatch(list.description ?? "", /short|none to five|usually|at most/i);
});

// ---- The call layer carries the refused answer --------------------------------------------------

const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting and the sum.",
  schema: z.object({ greeting: z.string().min(1).max(40), sum: z.number().int() }),
  extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
});
const request = { job: "note_writer", system: "You answer briefly.", prompt: "Greet me and add 2 and 3.", shape } as const;

test("a call whose answer is refused twice carries its last answer when it has the shape, and not when it has none (Codex)", async () => {
  const study = tempStudy();
  try {
    saveSetting(study.db, "note_writer", "gpt-6.1-terra", "high");
    const deps = (fake: ReturnType<typeof fakeCodex>) => ({ db: study.db, clock: () => new Date("2026-11-27T10:00:00Z"), codex: fake, tempRoot: study.dir });

    const shaped = await runModelCall(deps(fakeCodex(async () => answers({ greeting: "hi", sum: 6 }))), request);
    assert.ok(!shaped.ok);
    assert.equal(shaped.outcome, "refused_shape");
    assert.deepEqual(shaped.refused, { value: { greeting: "hi", sum: 6 }, problems: ["sum: must be 5, not 6"] });
    const mapped = mapAnswer(shaped, (v) => v.sum);
    assert.ok(!mapped.ok);
    assert.deepEqual(mapped.refused, { value: 6, problems: ["sum: must be 5, not 6"] }, "the answer is mapped with the result");

    const shapeless = await runModelCall(deps(fakeCodex(async () => answers({ greeting: "", sum: "six" }))), request);
    assert.ok(!shapeless.ok);
    assert.equal((shapeless as { refused?: unknown }).refused, undefined, "an answer without the schema's shape is not carried");
    const stored = study.db.prepare("SELECT output FROM model_calls ORDER BY id DESC LIMIT 1").get() as { output: string };
    assert.match(stored.output, /six/, "but it stays in the study record");
  } finally {
    study.dispose();
  }
});

// ---- The repairs themselves --------------------------------------------------------------------

function messyContext(over: Partial<PlanCheckContext> = {}): { ctx: PlanCheckContext; dispose: () => void } {
  const study = tempStudy();
  const ctx: PlanCheckContext = {
    subject: "sd",
    existing: new Map([["sd-90", "Hashing"]]),
    sources: new SourceStore(study.dir),
    size: { min: 1, max: 4 },
    pages: new Set(["yours-01", "yours-02"]),
    ...over,
  };
  return { ctx, dispose: () => study.dispose() };
}

/** A plan with one of nearly every problem the checks know. */
function messyPlan(): CoursePlan {
  return importedPlanOf(
    importedPlanSchema.parse(
      importedAnswer(
        [
          {
            title: "Caching",
            concepts: [
              concept("cache", "Cache"),
              // The same key as the first, under another title.
              concept("cache", "Cache eviction", { prerequisites: ["cache"] }),
              // A prerequisite that names nothing, itself, twice; a parent idea that names nothing; a passage of a web page.
              concept("ttl", "TTL", {
                prerequisites: ["cache", "ghost", "ttl", "cache"],
                kindOf: "nowhere",
                passages: [{ source: "yours-01", startsWith: "A cache keeps copies", about: "its page" }, { source: "web-04", startsWith: "Some web page text", about: "its page" }],
              }),
              // Every passage names a page the user did not give.
              concept("lonely", "Lonely idea", { passages: [{ source: "yours-09", startsWith: "Nothing like this", about: "its page" }] }),
              // A pattern with no key insight.
              concept("hot-key", "Hot key", { kind: "pattern" }),
            ],
          },
          {
            title: "Balancing",
            concepts: [
              // A loop: a -> b -> a.
              concept("a-loop", "Loop one", { prerequisites: ["b-loop"], passages: [{ source: "yours-02", startsWith: "A load balancer spreads", about: "its page" }] }),
              concept("b-loop", "Loop two", { prerequisites: ["a-loop"], passages: [{ source: "yours-02", startsWith: "A load balancer spreads", about: "its page" }] }),
              // The title of a note the Library already has.
              concept("hashing", "Hashing"),
            ],
          },
        ],
        {
          forwardLinks: [
            { earlier: "cache", later: "ttl", detail: "the entry that the TTL later removes" },
            { earlier: "ttl", later: "cache", detail: "a link that goes backwards" },
            { earlier: "cache", later: "missing", detail: "a link to nothing" },
          ],
          unsure: [{ key: "story", source: "yours-01", startsWith: "A cache keeps copies", summary: "A story about a cache that failed at midnight.", teach: false, reason: "It may show why a cache needs eviction.", concept: "gone-concept" }],
        },
      ),
    ),
  );
}

test("structural repairs keep the planner's work without reporting a matching Library name", () => {
  const { ctx, dispose } = messyContext();
  try {
    const plan = messyPlan();
    const before = JSON.stringify(plan);
    assert.ok(planProblems(plan, ctx).length >= 8, "the plan fails the checks");
    const fixed = repairedPlan(plan, ctx);
    assert.ok(fixed !== null);
    assert.equal(JSON.stringify(plan), before, "the planner's answer itself is not changed");

    // Only the look-alike still needs a comparison.
    const left = planProblems(fixed.plan, { ...ctx, size: { min: 0, max: 1000 } });
    assert.equal(left.length, 1);
    assert.match(left[0]!, /looks like the Library's note sd-90/);
    const lines = fixed.repairs.problems.join("\n");
    assert.match(lines, /"Cache eviction" had the same key/);
    assert.match(lines, /"TTL" listed "ghost" under Study first, but nothing in the plan or your Library has that name/);
    assert.match(lines, /"TTL" listed itself under Study first/);
    assert.match(lines, /"TTL" listed the same concept twice under Study first/);
    assert.match(lines, /"TTL" was said to be a kind of "nowhere"/);
    assert.match(lines, /"TTL" named a passage of "web-04", which is not one of your pages/);
    assert.match(lines, /"Lonely idea" named no passage of your pages\. The app moved it to the recommended additions/);
    assert.match(lines, /"Hot key" was marked as a pattern but has no key insight/);
    assert.match(lines, /The Study first links formed a loop \(Loop one -> Loop two -> Loop one\)/);
    assert.doesNotMatch(lines, /shares a name/);
    assert.match(lines, /forward link from "TTL" to "Cache" does not go from an earlier concept to a later one/);
    assert.match(lines, /forward link from "Cache" to "missing" names a concept that is not in the plan/);
    assert.match(lines, /unsure passage .* named "gone-concept", which is not a concept of this plan/);
    assert.match(lines, /The plan has 7 concepts, more than the 4 the app's check allows\. The app kept all of them: nothing was dropped\./);

    // Each change is on the concept it was made to.
    const byKey = new Map([...conceptsOf(fixed.plan), ...(fixed.plan.additions ?? [])].map((c) => [c.key, c]));
    assert.deepEqual(byKey.get("cache-2")?.prerequisites, ["cache"], "the second concept with the key got its own key");
    assert.deepEqual(byKey.get("ttl")?.prerequisites, ["cache"]);
    assert.equal(byKey.get("ttl")?.kindOf, null);
    assert.deepEqual(byKey.get("ttl")?.passages.map((p) => p.source), ["yours-01"]);
    assert.equal(byKey.get("hot-key")?.kind, "idea");
    assert.equal(byKey.get("hashing")?.existingNote, null);
    assert.deepEqual((fixed.plan.additions ?? []).map((a) => a.key), ["lonely"]);
    assert.deepEqual(fixed.plan.forwardLinks.map((f) => [f.earlier, f.later]), [["cache", "ttl"]]);
    assert.deepEqual(fixed.plan.unsure, []);
    assert.equal(conceptsOf(fixed.plan).length, 7, "one concept moved to the additions; the others are all kept");
    assert.deepEqual([...fixed.repairs.fixed].sort(), ["cache-2", "hot-key", "lonely", "ttl", "b-loop"].sort());
  } finally {
    dispose();
  }
});

test("an identical key and idea keep both passages, while a title shared with an earlier plan keeps its own concept", () => {
  const { ctx, dispose } = messyContext({ size: { min: 0, max: 100 }, taken: new Map([["metrics", "Metrics"]]) });
  try {
    const plan = importedPlanOf(
      importedPlanSchema.parse(
        importedAnswer([
          {
            title: "Caching",
            concepts: [
              concept("cache", "Cache"),
              concept("cache", "cache", { passages: [{ source: "yours-02", startsWith: "A load balancer spreads", about: "also here" }] }),
              concept("metrics-again", "Metrics", { prerequisites: [] }),
              concept("alerts", "Alerts", { prerequisites: ["metrics-again"] }),
            ],
          },
        ]),
      ),
    );
    const fixed = repairedPlan(plan, ctx);
    assert.ok(fixed !== null);
    assert.deepEqual(conceptsOf(fixed.plan).map((c) => c.key), ["cache", "metrics-again", "alerts"]);
    assert.deepEqual(conceptsOf(fixed.plan)[0]?.passages.map((p) => p.source), ["yours-01", "yours-02"], "the joined concept has both passages");
    assert.deepEqual(conceptsOf(fixed.plan)[2]?.prerequisites, ["metrics-again"]);
    assert.match(fixed.repairs.problems.join("\n"), /"Metrics" shares a title/);
    assert.match(fixed.repairs.problems.join("\n"), /The plan listed "cache" twice, under the same key\. The app joined the two into one\./);

    const clean = repairedPlan(importedPlanOf(importedPlanSchema.parse(importedAnswer([{ title: "Caching", concepts: [concept("cache", "Cache")] }]))), ctx);
    assert.deepEqual(clean?.repairs, { problems: [], fixed: [], told: { problems: [], fixed: [] } });
  } finally {
    dispose();
  }
});

test("a reuse the planner left without saying what the course needs from the note gets the concept's idea there, with a line", () => {
  const { ctx, dispose } = messyContext({ size: { min: 0, max: 100 } });
  try {
    const plan = importedPlanOf(
      importedPlanSchema.parse(
        importedAnswer([{ title: "Caching", concepts: [concept("cache", "Cache"), concept("hashing", "Hashing", { existingNote: "sd-90", passages: [] })] }]),
      ),
    );
    assert.ok(planProblems(plan, ctx).some((p) => /reuses "sd-90"\. In needs/.test(p)), "the check asks the planner first");
    const fixed = repairedPlan(plan, ctx);
    assert.ok(fixed !== null);
    const hashing = conceptsOf(fixed.plan).find((c) => c.key === "hashing");
    assert.equal(hashing?.needs, hashing?.idea);
    assert.equal(conceptsOf(fixed.plan).find((c) => c.key === "cache")?.needs, null);
    assert.match(fixed.repairs.problems.join("\n"), /"Hashing" reuses the note "sd-90" without saying what this course needs from it/);
  } finally {
    dispose();
  }
});

/** A plan with one of every kind of repair that a plan alone can need, and what it is checked against. */
function planOfEveryRepair(): { plan: CoursePlan; ctx: PlanCheckContext; dispose: () => void } {
  const { ctx, dispose } = messyContext({ size: { min: 1, max: 3 }, taken: new Map([["metrics", "Metrics"]]), gaps: new Set(["yours-02"]) });
  const plan = importedPlanOf(
    importedPlanSchema.parse(
      importedAnswer(
        [
          {
            title: "Caching",
            concepts: [
              concept("cache", "Cache", { prerequisites: ["cache", "ghost"], kindOf: "nowhere" }),
              concept("cache", "Cache"),
              concept("cache", "Cache eviction"),
              concept("ttl", "TTL", { existingNote: "sd-77", passages: [{ source: "yours-01", startsWith: "A cache keeps copies", about: "its page" }, { source: "web-04", startsWith: "Some web page text", about: "its page" }] }),
            ],
          },
          { title: "Caching", concepts: [concept("hot-key", "Hot key", { kind: "pattern" }), concept("lonely", "Lonely idea", { passages: [] })] },
          {
            title: "Balancing",
            concepts: [
              concept("metrics", "Metrics"),
              concept("hashing", "Hashing", { existingNote: "sd-90", passages: [] }),
              concept("ring", "Hash ring", { splitFrom: "sd-99", prerequisites: ["cache", "cache"] }),
              concept("a-loop", "Loop one", { prerequisites: ["b-loop"] }),
              concept("b-loop", "Loop two", { prerequisites: ["a-loop"] }),
              concept("a-kind", "Kind one", { kindOf: "b-kind" }),
              concept("b-kind", "Kind two", { kindOf: "a-kind" }),
              concept("early", "Early idea", { prerequisites: ["late"] }),
              concept("late", "Late idea"),
            ],
          },
          { title: "Caching", concepts: [concept("warm-up", "Cache warm-up")] },
        ],
        {
          forwardLinks: [
            { earlier: "early", later: "late", detail: "the detail that the late idea explains" },
            { earlier: "cache", later: "missing", detail: "a link to nothing" },
          ],
          padding: [{ source: "web-04", startsWith: "Buy the full course", about: "course promotion" }],
          unsure: [
            { key: "story", source: "yours-01", startsWith: "A cache keeps copies", summary: "A story about a cache that failed.", teach: false, reason: "It may show why a cache needs eviction.", concept: "ttl" },
            { key: "story", source: "yours-01", startsWith: "When the cache is full", summary: "A story about a cache that was full.", teach: false, reason: "It may show why a cache needs eviction.", concept: "ttl" },
            { key: "advert", source: "web-04", startsWith: "Buy the full course", summary: "A page that sells a course.", teach: false, reason: "It may teach something at its end.", concept: "ttl" },
            { key: "joke", source: "yours-02", startsWith: "A load balancer spreads", summary: "A joke about two servers.", teach: false, reason: "It may show what a server does.", concept: "gone-concept" },
          ],
        },
      ),
    ),
  );
  const [addition] = conceptsOf(importedPlanOf(importedPlanSchema.parse(importedAnswer([{ title: "More", concepts: [concept("queue", "Message queue")] }]))));
  plan.additions = [{ ...addition!, reason: "Your pages use a queue and never teach it." }];
  const passage = { source: "yours-02", startsWith: "A load balancer spreads", about: "what it measures" };
  plan.improves = [
    { concept: "metrics", passages: [passage], adds: "It shows what a load balancer measures." },
    { concept: "metrics", passages: [passage], adds: "It names the numbers that matter." },
    { concept: "nobody", passages: [passage], adds: "It adds to an idea the course does not have." },
  ];
  return { plan, ctx, dispose };
}

/** The repairs only a refine can need (refine.ts). */
const REFINE_ALONE: readonly RepairKind[] = ["title_of_the_plan", "put_back_ignored"];

test("the user is told of the five kinds of repair that change what is taught or its order, and of no other", () => {
  const { plan, ctx, dispose } = planOfEveryRepair();
  try {
    const log = new RepairLog();
    const fixed = repairedPlan(plan, ctx, log);
    assert.ok(fixed !== null);
    const kinds = Object.keys(CHANGES_TEACHING) as RepairKind[];
    assert.deepEqual([...new Set(log.made.map((r) => r.kind))].sort(), kinds.filter((k) => !REFINE_ALONE.includes(k)).sort(), "every kind on the list is one the app makes");
    assert.deepEqual(kinds.filter((k) => CHANGES_TEACHING[k]), ["concept_to_additions", "study_first_unknown", "study_first_loop", "unsure_not_a_file", "unsure_not_a_concept"]);

    const told = fixed.repairs.told;
    assert.deepEqual([...(told?.problems ?? [])].sort(), [
      '"Cache" listed "ghost" under Study first, but nothing in the plan or your Library has that name. The app removed it.',
      '"Lonely idea" named no passage of your pages. The app moved it to the recommended additions, where you can tick it to have it written from web research.',
      'The unsure passage "A joke about two servers." named "gone-concept", which is not a concept of this plan. The app removed it.',
      'The unsure passage "A page that sells a course." named a source that is not one of your files. The app removed it.',
      'The Study first links formed a loop (Loop one -> Loop two -> Loop one). The app removed "Loop one" from the Study first list of "Loop two".',
    ].sort());
    assert.deepEqual([...(told?.fixed ?? [])].sort(), ["b-loop", "cache", "lonely"]);
    assert.ok(fixed.repairs.problems.length > 20, "the saved plan keeps the whole list");
    // A plan saved before a repair had a kind is told by its words, and comes to the same.
    const titles = new Map([...conceptsOf(fixed.plan), ...(fixed.plan.additions ?? [])].map((c) => [c.key, c.title]));
    const saved = toldRepairs({ problems: fixed.repairs.problems, fixed: fixed.repairs.fixed }, (key) => titles.get(key));
    assert.deepEqual(saved.problems, told?.problems);
    for (const key of told?.fixed ?? []) assert.ok(saved.fixed.includes(key), key);
  } finally {
    dispose();
  }
});

test("a plan with only the app's own corrections has no repairs to show and marks no concept, and the saved plan keeps them", async () => {
  // Passes but for a passage that was never saved and a pattern with no key insight.
  const own = (): CoursePlan => {
    const plan = badTaughtPlan();
    plan.sections[1]!.concepts[0]!.prerequisites = ["binary-search"];
    return plan;
  };
  const f = await fixture({ plan: () => own() });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    const view = course(f, "cd");
    assert.equal(view.stage, "ready");
    assert.equal(view.repairs, null);
    assert.ok(view.sections.flatMap((s) => s.concepts).every((c) => !c.fixed));
    assert.equal(planRow(f.study.db, "cd")?.repairs?.problems.length, 2);
  } finally {
    f.dispose();
  }
});

test("a plan that code cannot make pass its checks is not repaired", () => {
  const { ctx, dispose } = messyContext({ existing: new Map([["not an id", "Broken note"]]) });
  try {
    assert.equal(repairPlan(messyPlan(), ctx, new RepairLog()), null);
  } finally {
    dispose();
  }
});

// ---- Through the Librarian ---------------------------------------------------------------------

/** The Taught plan of the fixture with three problems the checks refuse. */
function badTaughtPlan(): CoursePlan {
  const plan = structuredClone(planFor());
  const [hash, binary] = plan.sections[0]!.concepts;
  plan.sections[1]!.concepts[0]!.prerequisites = ["binary-search", "ghost"];
  hash!.passages = [{ source: "web-77", startsWith: "A hash map finds an item", about: "a page that was never saved" }, ...hash!.passages];
  delete binary!.keyInsight;
  return plan;
}

test("a Taught plan refused twice is shown for the yes with the repair that changes its order listed and its concept marked, from one call, and the notes are then written", async () => {
  const f = await fixture({ plan: () => badTaughtPlan(), note: notesFrom });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();

    assert.deepEqual(f.calls, ["plan:cd"], "nothing is planned twice");
    const calls = f.study.db.prepare("SELECT id, attempts, outcome FROM model_calls").all() as { id: number; attempts: number; outcome: string }[];
    assert.deepEqual(calls.map((c) => [c.attempts, c.outcome]), [[2, "refused_shape"]]);

    const view = course(f, "cd");
    assert.equal(view.stage, "ready");
    assert.equal(view.note, null);
    assert.equal(view.repairs?.length, 1);
    assert.match(view.repairs?.[0] ?? "", /"Two pointers" listed "ghost" under Study first/);
    const made = planRow(f.study.db, "cd")?.repairs?.problems.join("\n") ?? "";
    assert.match(made, /"Hash map" named a passage of "web-77", which was never saved/);
    assert.match(made, /"Binary search" was marked as a pattern but has no key insight/);
    const concepts = view.sections.flatMap((s) => s.concepts);
    assert.deepEqual(concepts.map((c) => [c.key, c.fixed]), [["hash-map", false], ["binary-search", false], ["two-pointers", true]]);
    assert.equal(planRow(f.study.db, "cd")?.callId, calls[0]?.id, "the plan names the call it came from");

    // The yes and the writing work as for any plan.
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db, "cd").map((r) => [r.key, r.status]), [["hash-map", "done"], ["binary-search", "done"], ["two-pointers", "done"]]);
  } finally {
    f.dispose();
  }
});

test("a plan that passed its checks has no repairs, and planning it again clears the list", async () => {
  let bad = true;
  const f = await fixture({ plan: () => (bad ? badTaughtPlan() : planFor()) });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    assert.ok(course(f, "cd").repairs !== null);
    bad = false;
    f.librarian.planAgain("cd");
    await f.librarian.idle();
    assert.equal(course(f, "cd").repairs, null);
    assert.deepEqual(course(f, "cd").sections.flatMap((s) => s.concepts.map((c) => c.fixed)), [false, false, false]);
  } finally {
    f.dispose();
  }
});

test("an imported plan with more concepts than the guard is kept whole, and the page says nothing of it", async () => {
  // The fixture's development size allows 3 concepts; this plan has 4, and is refused twice for it.
  const four = importedAnswer([{ title: "Caching", concepts: [concept("c1", "One"), concept("c2", "Two"), concept("c3", "Three"), concept("c4", "Four")] }]);
  const f = await fixture({ imported: () => four });
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(CACHING));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["imported:sd"]);
    const view = course(f, "sd");
    assert.equal(view.stage, "ready");
    assert.equal(view.repairs, null);
    assert.deepEqual(planRow(f.study.db, "sd")?.repairs?.problems, ["The plan has 4 concepts, more than the 3 the app's check allows. The app kept all of them: nothing was dropped."]);
    assert.equal(view.sections.flatMap((s) => s.concepts).length, 4);
    assert.ok(view.sections.flatMap((s) => s.concepts).every((c) => !c.fixed), "a count line marks no concept");
  } finally {
    f.dispose();
  }
});

test("an answer without the plan's shape fails as before, says the answer is kept in the study record, and is in the record", async () => {
  const shapeless = importedAnswer([{ title: "Caching", concepts: [concept("Not A Key", "One")] }]);
  const f = await fixture({ imported: () => shapeless });
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(CACHING));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    const view = course(f, "sd");
    assert.equal(view.stage, "failed");
    assert.match(view.note ?? "", /did not pass the app's checks, even after a rewrite/);
    assert.match(view.note ?? "", /The planner's answer is kept in your study record \(model call number 1\)\./);
    assert.equal(view.repairs, null);
    const row = f.study.db.prepare("SELECT output FROM model_calls WHERE id = 1").get() as { output: string };
    assert.match(row.output, /Not A Key/);
    assert.equal(planRow(f.study.db, "sd")?.plan, null);
  } finally {
    f.dispose();
  }
});

test("a note whose answer is refused twice still fails as before: only plans are repaired", async () => {
  const f = await fixture({ note: () => ({ terms: [], prerequisites: [], kindOf: null, followsFrom: [], body: "", claims: [] }) });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.ok(conceptRows(f.study.db, "cd").every((r) => r.status === "failed" || r.status === "queued"));
    assert.ok(conceptRows(f.study.db, "cd").some((r) => r.status === "failed"));
  } finally {
    f.dispose();
  }
});

test("a plan for pages added later that the checks refuse twice is repaired and shown for its own yes", async () => {
  const f = await fixture({
    imported: () => importedAnswer([{ title: "Caching", concepts: [concept("cache", "Cache")] }]),
    more: () =>
      importedAnswer([{ title: "Balancing", concepts: [concept("balancer", "Load balancer", { prerequisites: ["cache", "ghost"], passages: [{ source: "yours-02", startsWith: "A load balancer spreads", about: "its page" }] })] }]),
    note: notesFrom,
    savesPage: true,
  });
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(CACHING));
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    await takeFile(f.sources, "sd", "load-balancing.md", enc(BALANCING));
    f.librarian.pagesAdded("sd");
    f.librarian.planFiles("sd", "more");
    f.librarian.approve("sd");
    await f.librarian.idle();

    assert.deepEqual(f.calls.filter((c) => c.startsWith("more:")), ["more:sd"], "one call");
    const more = course(f, "sd").more;
    assert.equal(more?.stage, "ready");
    assert.match(more?.repairs?.join("\n") ?? "", /"Load balancer" listed "ghost" under Study first/);
    assert.deepEqual(more?.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.fixed])), [["balancer", true]]);
  } finally {
    f.dispose();
  }
});

test("a refused refine keeps both keys, and shows only the repair that changes the order", async () => {
  const refined = (): Json => {
    const answer = structuredClone(planFor()) as unknown as Json & { sections: { concepts: Json[] }[] };
    delete answer["references"];
    // A new key for a concept the plan has under another one, and a prerequisite that names nothing.
    answer.sections[0]!.concepts.push({ ...answer.sections[0]!.concepts[0]!, key: "hash-table", title: "hash MAP" });
    answer.sections[1]!.concepts[0]!.prerequisites = ["binary-search", "ghost"];
    return { ...answer, whatChanged: "You asked for more on hashing, so the plan was extended.", putBack: ["never-dropped"], newReferences: [] };
  };
  const f = await fixture({ note: notesFrom, refine: () => refined() });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.refine("cd", "course", "More on hashing, please.");
    await f.librarian.idle();

    assert.equal(f.calls.filter((c) => c === "refine:cd").length, 1, "one call");
    assert.deepEqual(refineRows(f.study.db, "cd").map((r) => r.status), ["done"]);
    const view = course(f, "cd");
    assert.equal(view.stage, "ready");
    assert.deepEqual(view.sections.flatMap((s) => s.concepts.map((c) => c.key)), ["hash-map", "binary-search", "hash-table", "two-pointers"]);
    assert.equal(view.repairs?.length, 1);
    assert.match(view.repairs?.[0] ?? "", /"Two pointers" listed "ghost" under Study first/);
    const made = planRow(f.study.db, "cd")?.repairs?.problems.join("\n") ?? "";
    assert.match(made, /"hash MAP" has the title of an earlier concept/);
    assert.match(made, /asked to put back a concept you had not dropped/);
    assert.doesNotMatch(made, /matching title or main term/);
    assert.equal(view.sections[0]?.concepts[0]?.fixed, false);
    assert.throws(() => f.librarian.approve("cd"), /Hash map.*hash MAP/);
    f.librarian.setDropped("cd", "hash-table", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.equal(view.sections[1]?.concepts[0]?.fixed, true);
    assert.equal(view.refined?.summary, "You asked for more on hashing, so the plan was extended.");
  } finally {
    f.dispose();
  }
});

// ---- Recovering a refused plan from the study record -------------------------------------------

/** Saves a model_calls row as the call layer does for a planner call whose answer was refused. */
function saveRefusedCall(f: Fixture, subject: string, output: unknown, job = "course_planner"): number {
  const saved = f.study.db
    .prepare(
      `INSERT INTO model_calls (job, model, effort, provider, started_at, ended_at, study_day, input, output, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, models_used, attempts, outcome, error)
       VALUES (?, 'claude-fable-5-2', 'high', 'claude', '2026-11-26T10:00:00.000Z', '2026-11-26T10:24:00.000Z', '2026-11-26', ?, ?, 1, 1, 0, 0, 'claude-fable-5-2', 2, 'refused_shape', 'the output was refused twice')`,
    )
    .run(job, JSON.stringify({ system: "s", prompt: `Plan the System design course (subject code ${subject}) from the learner's own pages.` }), typeof output === "string" ? output : JSON.stringify(output));
  return Number(saved.lastInsertRowid);
}

test("recovering a refused plan saves it for the yes as the repair would have, and the notes are written after the yes", async () => {
  const f = await fixture({ note: notesFrom, savesPage: true });
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(CACHING));
    await takeFile(f.sources, "sd", "load-balancing.md", enc(BALANCING));
    firstRun(f, { sd: "course" });
    // The plan failed when the cap was lower; the answer is in the study record.
    updatePlan(f.study.db, "sd", { status: "failed", note: "The course plan did not work out." });
    const answer = importedAnswer(
      [
        { title: "Caching", concepts: [concept("cache", "Cache"), concept("eviction", "Cache eviction", { prerequisites: ["cache", "ghost"] })] },
        { title: "Balancing", concepts: [concept("balancer", "Load balancer", { passages: [{ source: "yours-02", startsWith: "A load balancer spreads", about: "its page" }] })] },
      ],
    );
    const callId = saveRefusedCall(f, "sd", answer);

    const done = recoverPlan({ db: f.study.db, notes: f.notes, sources: f.sources, clock: () => f.now.value }, "sd", callId);
    assert.ok(done.ok);
    assert.deepEqual([done.concepts, done.sections, done.additions, done.problems.length], [3, 2, 0, 1]);
    assert.match(done.problems[0] ?? "", /"Cache eviction" listed "ghost" under Study first/);

    const row = planRow(f.study.db, "sd");
    assert.equal(row?.status, "ready");
    assert.equal(row?.callId, callId);
    assert.equal(row?.note, null);
    assert.deepEqual(row?.pages, ["yours-01", "yours-02"], "the subject's own pages, in the order the planner is given them");
    assert.deepEqual(row?.repairs?.fixed, ["eviction"]);
    const view = course(f, "sd");
    assert.equal(view.stage, "ready");
    assert.deepEqual(view.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.fixed])), [["cache", false], ["eviction", true], ["balancer", false]]);

    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db, "sd").map((r) => r.status), ["done", "done", "done"]);
  } finally {
    f.dispose();
  }
});

test("recovering refuses what it should: an approved or running plan, another subject's call, a call with no answer or no plan shape, and a wrong id", async () => {
  const f = await fixture();
  try {
    await takeFile(f.sources, "sd", "caching.md", enc(CACHING));
    firstRun(f, { sd: "course", cd: "taught" });
    const good = saveRefusedCall(f, "sd", importedAnswer([{ title: "Caching", concepts: [concept("cache", "Cache")] }]));
    const deps = { db: f.study.db, notes: f.notes, sources: f.sources, clock: () => f.now.value };
    const refusal = (subject: string, id: number): string => {
      const r = recoverPlan(deps, subject, id);
      assert.ok(!r.ok, `${subject} ${id} should be refused`);
      return r.reason;
    };

    updatePlan(f.study.db, "sd", { status: "approved" });
    assert.match(refusal("sd", good), /already approved/);
    updatePlan(f.study.db, "sd", { status: "planning" });
    assert.match(refusal("sd", good), /being made now/);
    updatePlan(f.study.db, "sd", { status: "failed" });

    assert.match(refusal("sd", 99), /no model call number 99/);
    assert.match(refusal("nope", good), /no plan for the subject "nope"/);
    assert.match(refusal("cd", good), /was not made for the subject "cd"/);
    assert.match(refusal("sd", saveRefusedCall(f, "sd", { summary: "x" }, "note_writer")), /not a course plan/);
    assert.match(refusal("sd", saveRefusedCall(f, "sd", "not json at all")), /not a plan \(it is not JSON\)/);
    assert.match(refusal("sd", saveRefusedCall(f, "sd", { summary: "too short" })), /does not have the shape of a plan/);
    const none = f.study.db.prepare("UPDATE model_calls SET output = NULL WHERE id = ?").run(good);
    assert.equal(none.changes, 1);
    assert.match(refusal("sd", good), /kept no answer/);
    // Nothing was saved by any refusal.
    assert.equal(planRow(f.study.db, "sd")?.plan, null);
    assert.equal(planRow(f.study.db, "sd")?.status, "failed");
  } finally {
    f.dispose();
  }
});
