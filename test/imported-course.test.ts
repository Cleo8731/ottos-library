// The imported course (M27, "Change for v2") and the user's own pages as sources (M28.2):
// a plan made only from the user's pages, recommended additions that are written only when
// ticked, pages added later, and a planned subject that just reads the pages it was given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOVES_RULES } from "../src/core/librarian/library-index.ts";
import { conceptsToWrite, importedPlanOf, importedPlanSchema, knownSections, moreConceptsSchema, planProblems, tidySections, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { conceptRows, moreRows, planRow } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { checkOutput, defineShape } from "../src/core/calls/output-shape.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { firstRunProblem, subjectProblem } from "../src/core/learner.ts";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import type { FirstRunInput } from "../src/shared/first-run.ts";
import { setMaterial } from "../src/core/materials/uses.ts";
import { savedPagesOf } from "../src/core/sources/own-pages.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { sourceTools } from "../src/core/sources/tools.ts";
import { planRanks } from "../src/core/teach/order.ts";
import { PAGE_URL, fixture, firstRun, notesFrom, type Fixture } from "./helpers/librarian-fixture.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";

/** The usual size limits for an imported course; the fixture's default is a tiny development size. */
const USUAL_SIZE = { min: 1, max: 150 };

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const CACHING = `# Caching

A cache keeps copies of recent answers close to the user so that a read does not have to reach the database.

A cache entry has a TTL, and when the TTL runs out the entry is dropped and the next read fetches it again.

When the cache is full it must evict an entry. The least recently used entry is evicted first.`;

const BALANCING = `# Load balancing

A load balancer spreads requests over several servers so that no single server is overloaded.

Consistent hashing sends a request to a server by hashing the request key onto a ring, so adding a server moves only a few keys.`;

const MONITORING = `# Monitoring

A metric is a number measured over time, such as the requests a server handles each second.

An alert fires when a metric crosses a limit that someone chose in advance.`;

interface ConceptSpec {
  key: string;
  title: string;
  source?: string;
  startsWith?: string;
  prerequisites?: string[];
}

/** One concept of an imported plan, as the planner gives it (the tool's input). */
function concept(c: ConceptSpec): Record<string, unknown> {
  return {
    key: c.key,
    title: c.title,
    idea: `${c.title} is one idea that the pages teach, in one sentence.`,
    terms: [c.title.toLowerCase()],
    kind: "idea",
    depth: "Understand",
    depthReason: "You will be asked how it works in a design interview.",
    whyHere: "You need it for this course.",
    prerequisites: c.prerequisites ?? [],
    kindOf: null,
    existingNote: null,
    passages: c.source === undefined ? [] : [{ source: c.source, startsWith: c.startsWith ?? "A cache keeps copies", about: "where the pages teach it" }],
  };
}

/** A recommended addition, as the planner gives it. */
function addition(key: string, title: string, reason: string, prerequisites: string[] = []): Record<string, unknown> {
  const { passages: _p, existingNote: _e, ...rest } = concept({ key, title, prerequisites });
  return { ...rest, reason };
}

/** The first plan of the System design course: four concepts from two pages, and two recommended additions. */
function systemDesignPlan(): Record<string, unknown> {
  return {
    summary: "Your two pages teach four concepts, on caching and on load balancing.",
    sections: [
      { title: "Caching", concepts: [concept({ key: "cache", title: "Cache", source: "yours-01" }), concept({ key: "cache-eviction", title: "Cache eviction", source: "yours-01", startsWith: "When the cache is full", prerequisites: ["cache"] })] },
      {
        title: "Load balancing",
        concepts: [
          concept({ key: "load-balancer", title: "Load balancer", source: "yours-02", startsWith: "A load balancer spreads requests" }),
          concept({ key: "consistent-hashing", title: "Consistent hashing", source: "yours-02", startsWith: "Consistent hashing sends a request", prerequisites: ["load-balancer", "hashing"] }),
        ],
      },
    ],
    forwardLinks: [],
    additions: [
      addition("networking-basics", "Networking basics", "Your pages talk about requests and servers but never explain how one machine reaches another."),
      addition("hashing", "Hashing", "Your page on load balancing uses hashing in its main example but never explains it."),
    ],
  };
}

async function givePages(f: Fixture, subject: string, pages: Record<string, string>): Promise<string[]> {
  const ids: string[] = [];
  for (const [name, text] of Object.entries(pages)) ids.push((await takeFile(f.sources, subject, name, enc(text))).record.id);
  return ids;
}

const course = (f: Fixture, code: string) => coursesView(f.study.db, f.sources).subjects.find((s) => s.code === code)!;
const writes = (f: Fixture): string[] => f.calls.filter((c) => c.startsWith("write:"));
const promptOf = (f: Fixture, header: string): string => f.model.seen.map((s) => s.prompt).find((p) => p.includes(header)) ?? "";

// ---- The plan's checks ---------------------------------------------------------------

test("an imported plan's check accepts concepts tied to the user's pages, keeps additions apart, and sends back what breaks the rules", () => {
  const study = tempStudy();
  try {
    const sources = new SourceStore(study.dir);
    const ctx: PlanCheckContext = { subject: "sd", existing: new Map(), sources, size: { min: 1, max: 150 }, pages: new Set(["yours-01", "yours-02"]) };
    const plan = (answer: Record<string, unknown>) => importedPlanOf(importedPlanSchema.parse(answer));

    const good = plan(systemDesignPlan());
    assert.deepEqual(planProblems(good, ctx), []);
    assert.deepEqual(good.references, [], "an imported course has no web references");
    assert.deepEqual(good.sections.flatMap((s) => s.concepts.map((c) => c.key)), ["cache", "cache-eviction", "load-balancer", "consistent-hashing"]);
    assert.deepEqual((good.additions ?? []).map((a) => [a.key, a.passages, a.existingNote]), [["networking-basics", [], null], ["hashing", [], null]], "additions are kept apart, with no passages");
    assert.match((good.additions ?? [])[1]?.reason ?? "", /^Your page on load balancing/);

    // A concept of the pages must name a passage of the pages, and no other source.
    const webPassage = systemDesignPlan();
    (webPassage as { sections: { concepts: { passages: unknown[] }[] }[] }).sections[0]!.concepts[0]!.passages = [{ source: "web-01", startsWith: "A cache keeps copies", about: "the cache" }];
    assert.match(planProblems(plan(webPassage), ctx).join("\n"), /"web-01", which is not one of your pages/);
    const noPassage = systemDesignPlan();
    (noPassage as { sections: { concepts: { passages: unknown[] }[] }[] }).sections[0]!.concepts[0]!.passages = [];
    assert.match(planProblems(plan(noPassage), ctx).join("\n"), /names no passage of your pages/);

    // An addition cannot share a concept's key, and the prerequisites of both together may not loop.
    const sameKey = systemDesignPlan();
    (sameKey as { additions: Record<string, unknown>[] }).additions[0]!.key = "cache";
    assert.match(planProblems(plan(sameKey), ctx).join("\n"), /"cache" is used for two concepts/);
    const loop = systemDesignPlan();
    (loop as { additions: Record<string, unknown>[] }).additions[1]!.prerequisites = ["consistent-hashing"];
    assert.match(planProblems(plan(loop), ctx).join("\n"), /loop: consistent-hashing -> hashing -> consistent-hashing/);

    // An addition has no passages and no existing note, and its reason is to the user, so it is required.
    const noReason = systemDesignPlan();
    delete (noReason as { additions: Record<string, unknown>[] }).additions[0]!.reason;
    assert.equal(importedPlanSchema.safeParse(noReason).success, false);

    // Pages added later: a concept the course already has (by key or by title) is not planned twice, and it may be a prerequisite.
    const later: PlanCheckContext = { ...ctx, size: { min: 0, max: 150 }, taken: new Map([["cache", "Cache"]]) };
    const repeats = plan({ ...systemDesignPlan(), sections: [{ title: "More", concepts: [concept({ key: "cache", title: "Another title", source: "yours-01" })] }], additions: [] });
    assert.match(planProblems(repeats, later).join("\n"), /"cache" is already used by a concept the course has/);
    const sameTitle = plan({ ...systemDesignPlan(), sections: [{ title: "More", concepts: [concept({ key: "caching-again", title: "cache", source: "yours-01" })] }], additions: [] });
    assert.match(planProblems(sameTitle, later).join("\n"), /has the title of "Cache", which the course already has/);
    const builds = plan({ ...systemDesignPlan(), sections: [{ title: "More", concepts: [concept({ key: "write-through", title: "Write-through cache", source: "yours-01", prerequisites: ["cache"] })] }], additions: [] });
    assert.deepEqual(planProblems(builds, later), []);
    const nothing = importedPlanOf(moreConceptsSchema.parse({ summary: "These pages bring nothing new.", sections: [], additions: [] }));
    assert.deepEqual(planProblems(nothing, later), [], "pages added later may bring nothing");
    assert.match(planProblems(nothing, ctx).join("\n"), /has 0 concepts; it must have between 1 and \d+/, "the course's own plan needs at least one concept");

    // The same check runs inside the call, on the shape the planner answers with.
    const shape = defineShape({ name: "give_course_plan", description: "x", schema: importedPlanSchema, extraChecks: (out) => planProblems(importedPlanOf(out), ctx) });
    assert.equal(checkOutput(shape, systemDesignPlan()).ok, true);
    assert.equal(checkOutput(shape, webPassage).ok, false);
  } finally {
    study.dispose();
  }
});

test("only the ticked additions are written, and each goes before the first concept that needs it", () => {
  const plan = importedPlanOf(importedPlanSchema.parse(systemDesignPlan()));
  const keys = (added: string[], dropped: string[] = []) => conceptsToWrite(plan, { added, dropped }).map((c) => c.key);
  assert.deepEqual(keys([]), ["cache", "cache-eviction", "load-balancer", "consistent-hashing"], "nothing ticked: only the concepts from the pages");
  assert.deepEqual(keys(["hashing"]), ["cache", "cache-eviction", "load-balancer", "hashing", "consistent-hashing"]);
  assert.deepEqual(keys(["networking-basics"]), ["cache", "cache-eviction", "load-balancer", "consistent-hashing", "networking-basics"], "an addition nothing needs comes last");
  assert.deepEqual(keys(["hashing"], ["consistent-hashing"]), ["cache", "cache-eviction", "load-balancer", "hashing"], "a dropped concept is not written, an addition still is when ticked");
  assert.deepEqual(keys(["nonsense"]), ["cache", "cache-eviction", "load-balancer", "consistent-hashing"]);
});

test("a ticked addition joins the section its planner named: before the first concept that needs it, else at the section's end", () => {
  const raw = systemDesignPlan();
  const [networking, hashing] = raw["additions"] as Record<string, unknown>[];
  raw["additions"] = [{ ...networking, section: " caching " }, { ...hashing, section: "Load balancing" }, addition("clocks", "Clocks", "Your pages compare times but never say how clocks drift."), { ...addition("rings", "Rings", "It shows what consistent hashing builds on."), section: "Caching", prerequisites: ["load-balancer"] }];
  const plan = tidySections(importedPlanOf(importedPlanSchema.parse(raw)));
  assert.deepEqual(plan.additions?.map((a) => a.section), ["Caching", "Load balancing", null, "Caching"], "a section is named as the plan names it");
  const added = (...keys: string[]) => conceptsToWrite(plan, { added: keys, dropped: [] }).map((c) => c.key);
  assert.deepEqual(added("networking-basics"), ["cache", "cache-eviction", "networking-basics", "load-balancer", "consistent-hashing"]);
  assert.deepEqual(added("hashing"), ["cache", "cache-eviction", "load-balancer", "hashing", "consistent-hashing"]);
  assert.deepEqual(added("clocks", "rings"), ["cache", "cache-eviction", "load-balancer", "consistent-hashing", "rings", "clocks"], "never before what it needs itself; one with no section comes last");
  const unknown = { ...plan, additions: plan.additions!.map((a) => ({ ...a, section: "Monitoring" })) };
  assert.deepEqual(tidySections(unknown).additions?.map((a) => a.section), [null, "Load balancing", null, null], "a section the plan does not have is none, unless a concept needs the addition: then it stands with that one");
  assert.equal(tidySections(unknown, knownSections([{ title: "Monitoring" }])).additions?.[0]?.section, "Monitoring", "a later plan may name a section the course has");
});

// ---- The course's own plan -----------------------------------------------------------

test("an imported subject is planned from its pages alone, its plan lists additions apart and unticked, and only ticked ones are written", async () => {
  const f = await fixture({
    // The planner's first answer names a web page instead of the user's pages; the check sends it back inside the call.
    imported: (_s, n) => {
      const plan = systemDesignPlan();
      if (n === 1) (plan as { sections: { concepts: { passages: { source: string }[] }[] }[] }).sections[0]!.concepts[0]!.passages[0]!.source = "web-01";
      return plan;
    },
    note: notesFrom,
    savesPage: true,
  }, { planSize: USUAL_SIZE });
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    await givePages(f, "cd", { "my-notes.md": "# Binary search\n\nI keep my own notes on binary search here, in my words." });
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();

    assert.deepEqual(f.calls.sort(), ["imported:sd", "plan:cd"]);
    // The imported planner reads only the user's pages: no web search, no saving of web pages.
    const imported = f.model.seen.find((s) => s.prompt.includes("from the learner's own pages"));
    assert.ok(imported);
    for (const planner of [imported, f.model.seen.find((s) => s.prompt.includes("subject code cd"))]) {
      const rules = String(planner?.options.systemPrompt);
      assert.ok(rules.includes(MOVES_RULES));
      assert.match(rules, /breadth-first search and BFS.*stable marriage and stable matching.*merge sort and mergesort/);
      assert.match(rules, /two meanings.*distinct titles.*heap memory and a binary heap/);
      assert.match(rules, /passages from each source.*proof, variant or analysis.*indexing from 0 or 1.*conventions/);
      assert.match(rules, /Running an algorithm and proving it correct are two concepts, whatever the depth of each/);
      assert.match(rules, /Move A.*only if it holds everything.*requirements in needs/);
      assert.match(rules, /Move B.*implementation in a particular language.*prerequisites/);
    }
    const allowed = imported.options.allowedTools ?? [];
    assert.ok(!allowed.includes("WebSearch") && !allowed.some((t) => t.endsWith("save_page")), allowed.join(", "));
    assert.ok(allowed.some((t) => t.endsWith("search_sources")) && allowed.some((t) => t.endsWith("read_source")));
    assert.match(imported.prompt, /yours-01 "Caching"/);
    assert.match(imported.prompt, /yours-02 "Load balancing"/);
    assert.ok(!imported.prompt.includes("yours-03"), "another subject's page is not offered");
    // A Taught subject's planner is told the files it was given, and reads them before the web.
    const taught = promptOf(f, "subject code cd");
    assert.match(taught, /gave these files of their own for this subject/);
    assert.match(taught, /yours-03 "Binary search"/);

    const view = course(f, "sd");
    assert.equal(view.stage, "ready");
    assert.equal(view.mode, "course");
    assert.deepEqual(planRow(f.study.db, "sd")?.pages, ["yours-01", "yours-02"]);
    assert.deepEqual(view.sections.map((s) => s.title), ["Caching", "Load balancing"]);
    assert.deepEqual(view.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.fromPages])), [
      ["cache", ["Caching"]],
      ["cache-eviction", ["Caching"]],
      ["load-balancer", ["Load balancing"]],
      ["consistent-hashing", ["Load balancing"]],
    ]);
    // Recommended additions are apart from those concepts, unticked, with the reason in plain words to the user.
    assert.deepEqual(view.additions.map((a) => [a.key, a.ticked]), [["networking-basics", false], ["hashing", false]]);
    assert.match(view.additions[1]?.reason ?? "", /^Your page on load balancing/);
    assert.deepEqual(view.additions[1]?.neededBy, ["Consistent hashing"], "the yes page says what needs an addition, so the user sees what leaving it out costs");

    // Ticking is on the plan's yes page; a key that is not an addition changes nothing.
    f.librarian.setAdded("sd", "cache", true);
    f.librarian.setAdded("sd", "hashing", true);
    assert.deepEqual(course(f, "sd").additions.map((a) => [a.key, a.ticked]), [["networking-basics", false], ["hashing", true]]);
    assert.deepEqual(course(f, "sd").additions[1]?.neededBy, ["Consistent hashing"]);
    f.calls.length = 0;
    f.librarian.approve("sd");
    await f.librarian.idle();

    // The concepts and the ticked addition are written, in teaching order; the unticked addition is not.
    const rows = conceptRows(f.study.db, "sd");
    assert.deepEqual(rows.map((r) => [r.key, r.noteId, r.position, r.status]), [
      ["cache", "sd-01", 0, "done"],
      ["cache-eviction", "sd-02", 1, "done"],
      ["load-balancer", "sd-03", 2, "done"],
      ["hashing", "sd-04", 3, "done"],
      ["consistent-hashing", "sd-05", 4, "done"],
    ]);
    assert.deepEqual(writes(f).sort(), ["write:sd-01", "write:sd-02", "write:sd-03", "write:sd-04", "write:sd-05"]);
    assert.equal(f.notes.list().filter((n) => n.id.startsWith("sd-")).length, 5);
    assert.equal(course(f, "sd").stage, "done");
    // Consistent hashing was written after hashing, and lists it as a prerequisite.
    assert.deepEqual(f.notes.read("sd-05")?.prerequisites.sort(), ["sd-03", "sd-04"]);

    // A concept from the pages is written from its pages first; a small gap is filled from the web.
    const cache = promptOf(f, "Write the note sd-01");
    assert.match(cache, /This concept comes from the user's own pages/);
    assert.match(cache, /--- yours-01 "Caching", for: where the pages teach it\nA cache keeps copies of recent answers/);
    assert.match(cache, /Where the pages use a term or a detail without ever explaining it \(a small gap\), look it up on the web/);
    // A ticked addition has no passage and is written from the web.
    const hashing = promptOf(f, "Write the note sd-04");
    assert.match(hashing, /This concept is a recommended addition/);
    assert.ok(!hashing.includes("Passages the plan says to write from"));
    // The user's own files are listed to every writer of the subject.
    assert.match(cache, /The user gave these files for this subject/);
    assert.match(cache, /yours-02 "Load balancing"/);
  } finally {
    f.dispose();
  }
});

test("an imported subject whose only file is a syllabus has nothing to teach from; with a page to teach from, its planner is given the syllabus apart", async () => {
  const f = await fixture({ imported: () => ({ ...systemDesignPlan(), sections: [{ title: "Caching", concepts: [concept({ key: "cache", title: "Cache", source: "yours-02" })] }], additions: [] }) }, { planSize: USUAL_SIZE });
  try {
    firstRun(f, { sd: "course" });
    const [syllabus] = await givePages(f, "sd", { "syllabus.md": "# Syllabus\n\nWeek 1: caching. Week 2: load balancing. The final exam is in week 12." });
    setMaterial(f.study.db, "sd", syllabus!, { uses: ["facts"], sortedBy: "user" });
    f.librarian.start();
    await f.librarian.idle();
    assert.equal(course(f, "sd").stage, "failed");
    assert.match(course(f, "sd").note ?? "", /it has none to teach from yet/);
    assert.ok(!f.calls.includes("imported:sd"), "a syllabus alone starts no call");

    await givePages(f, "sd", { "caching.md": CACHING });
    f.librarian.planAgain("sd");
    await f.librarian.idle();
    assert.equal(course(f, "sd").stage, "ready");
    const prompt = promptOf(f, "Plan the System design course");
    assert.match(prompt, /Their pages \(the only sources you read\):\n- yours-02 /);
    assert.match(prompt, /These files hold facts about the learner's course itself[^\n]*\n- yours-01 /);
    assert.match(prompt, /Course facts\. A file of facts about the course itself/);
  } finally {
    f.dispose();
  }
});

test("an imported subject with no pages fails to plan with a plain note, and a Taught subject's own pages do not change its plan", async () => {
  const f = await fixture({ imported: () => systemDesignPlan() }, { planSize: USUAL_SIZE });
  try {
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    const sd = course(f, "sd");
    assert.equal(sd.stage, "failed");
    assert.match(sd.note ?? "", /made from your pages, and it has none to teach from yet/);
    assert.ok(!f.calls.includes("imported:sd"), "no call is made without pages");
    assert.equal(course(f, "cd").stage, "ready");

    // Pages given to a planned subject after its plan are only sources: no plan for them is made.
    await givePages(f, "cd", { "extra.md": "# Heaps\n\nA heap keeps its smallest item on top, which makes the minimum cheap to read." });
    f.librarian.pagesAdded("cd");
    await f.librarian.idle();
    assert.deepEqual(moreRows(f.study.db), []);
    assert.equal(course(f, "cd").more, null);
    assert.equal(course(f, "cd").stage, "ready", "the plan is unchanged");
  } finally {
    f.dispose();
  }
});

// ---- Pages added later ---------------------------------------------------------------

test("pages added to an imported course get a plan of their own, shown for a yes, that skips concepts already planned and joins after them", async () => {
  let newPage = "";
  const f = await fixture({
    imported: () => systemDesignPlan(),
    more: (_s, n, prompt) => {
      if (n === 1) {
        // Plans "cache" a second time: the check sends it back inside the call.
        return { summary: "The new page brings a concept.", sections: [{ title: "Monitoring", concepts: [concept({ key: "cache", title: "Cache again", source: newPage })] }], additions: [] };
      }
      if (n === 2) {
        return {
          summary: "Your new page teaches how to measure a system, which the course did not have.",
          sections: [{ title: "Monitoring", concepts: [concept({ key: "metrics", title: "Metrics", source: newPage, startsWith: "A metric is a number", prerequisites: ["cache"] })] }],
          additions: [addition("dashboards", "Dashboards", "Your page says to put alerts on a dashboard but never says what one is.")],
        };
      }
      assert.match(prompt, /new pages/);
      return { summary: "These pages bring nothing the course does not already have.", sections: [], additions: [] };
    },
    note: notesFrom,
    savesPage: true,
  }, { planSize: USUAL_SIZE });
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();

    // A page given while the course's own plan waits for its yes is kept as a source; its plan waits for the yes.
    newPage = (await givePages(f, "sd", { "monitoring.md": MONITORING }))[0] ?? "";
    assert.equal(newPage, "yours-03");
    f.librarian.pagesAdded("sd");
    await f.librarian.idle();
    assert.equal(moreRows(f.study.db).length, 1);
    assert.equal(course(f, "sd").more?.stage, "files", "the user looks at how the file is used first");
    assert.deepEqual(course(f, "sd").more?.pages, ["Monitoring"]);
    assert.deepEqual(course(f, "sd").more?.files, ["yours-03"]);
    f.librarian.planFiles("sd", "more");
    await f.librarian.idle();
    assert.equal(course(f, "sd").more?.stage, "queued");
    assert.ok(!f.calls.includes("more:sd"), "the plan for new pages is made after the course's own yes");

    f.librarian.setAdded("sd", "hashing", true);
    f.librarian.approve("sd");
    await f.librarian.idle();

    // The planner is told the concepts the course has and the addition the user left out, and reads the new page only.
    const prompt = promptOf(f, "added pages to their System design course");
    const rules = String(f.model.seen.find((s) => s.prompt === prompt)?.options.systemPrompt);
    assert.ok(rules.includes(MOVES_RULES));
    assert.match(rules, /second telling of the same facts adds nothing.*add a concept for that new material.*existing concept's key under prerequisites/);
    assert.match(prompt, /- cache: Cache\..*\(note sd-01\)/);
    assert.match(prompt, /yours-03 "Monitoring"/);
    assert.ok(!/- yours-01/.test(prompt) && !/- yours-02/.test(prompt), "only the new page is listed to read");
    assert.match(prompt, /- cache: Cache\. /);
    assert.match(prompt, /- consistent-hashing: Consistent hashing\. /);
    assert.match(prompt, /left these out earlier[^\n]*\n- Networking basics/);
    assert.match(prompt, /- hashing: Hashing. /, "the ticked addition is a concept the course has");

    // The refused first answer (it planned "cache" again) was sent back; the second is the plan shown for the yes.
    const more = course(f, "sd").more;
    assert.equal(more?.stage, "ready");
    assert.deepEqual(more?.sections.flatMap((s) => s.concepts.map((c) => [c.key, c.fromPages, c.prerequisites])), [["metrics", ["Monitoring"], ["Cache"]]]);
    assert.deepEqual(more?.additions.map((a) => [a.key, a.ticked]), [["dashboards", false]]);
    assert.equal(f.calls.filter((c) => c === "more:sd").length, 1, "one call; the repeat was refused inside it");
    assert.equal(conceptRows(f.study.db, "sd").length, 5, "nothing of it is written before the yes");

    // After the yes the new concept is written, after the existing ones; the addition left unticked is not.
    f.calls.length = 0;
    f.librarian.approve("sd", "more");
    await f.librarian.idle();
    assert.deepEqual(writes(f), ["write:sd-06"]);
    const rows = conceptRows(f.study.db, "sd");
    assert.deepEqual(rows.slice(5).map((r) => [r.key, r.noteId, r.position, r.status]), [["metrics", "sd-06", 5, "done"]]);
    const ranks = planRanks(f.study.db);
    for (const id of ["sd-01", "sd-02", "sd-03", "sd-04", "sd-05"]) assert.ok((ranks.get(id) ?? 0) < (ranks.get("sd-06") ?? 0), `${id} is taught before sd-06`);
    assert.equal(course(f, "sd").more, null, "the plan has had its yes");
    assert.deepEqual(f.notes.read("sd-06")?.prerequisites, ["sd-01"]);

    // Pages that bring nothing new: Home says so in one line, and the pages stay sources.
    await givePages(f, "sd", { "monitoring-again.md": `${MONITORING}\n\nThe same metric can be looked at over a day or over a week.` });
    f.librarian.pagesAdded("sd");
    f.librarian.planFiles("sd", "more");
    await f.librarian.idle();
    const nothing = course(f, "sd").more;
    assert.equal(nothing?.stage, "nothing");
    assert.deepEqual(nothing?.pages, ["Monitoring 2"]);
    assert.equal(f.sources.forSubject("sd").filter((r) => r.kind === "yours").length, 4);
    f.librarian.dismissMore("sd");
    assert.equal(course(f, "sd").more, null);
    // The same pages are not planned again.
    f.librarian.pagesAdded("sd");
    await f.librarian.idle();
    assert.equal(course(f, "sd").more, null);
    assert.equal(moreRows(f.study.db).filter((m) => m.status === "dismissed").length, 1);
  } finally {
    f.dispose();
  }
});

test("a page that comes while the new pages are being planned waits, and the plan being made is kept", async () => {
  let f!: Fixture;
  let extra = false;
  f = await fixture({
    imported: () => systemDesignPlan(),
    more: (_s, n) => {
      // While the planner works on the first new page, another page is given to the subject.
      if (n === 1 && !extra) {
        extra = true;
        const added = f.sources.add({ text: "# Alerts\n\nAn alert fires when a metric crosses a limit someone chose.", original: new Uint8Array(), originalExtension: "md", url: "", title: "Alerts", short: "Alerts", subject: "sd", kind: "yours", contentType: "text/markdown" });
        assert.equal(added.record.id, "yours-04");
        f.librarian.pagesAdded("sd");
      }
      const pages = n === 1 ? ["yours-03"] : ["yours-04"];
      return { summary: "The new pages bring one concept.", sections: [{ title: "Monitoring", concepts: [concept({ key: `metrics-${n}`, title: `Metrics ${n}`, source: pages[0] as string, startsWith: "A metric is a number" })] }], additions: [] };
    },
  }, { planSize: USUAL_SIZE });
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("sd");
    await f.librarian.idle();
    await givePages(f, "sd", { "monitoring.md": MONITORING });
    f.librarian.pagesAdded("sd");
    f.librarian.planFiles("sd", "more");
    await f.librarian.idle();
    const open = course(f, "sd").more;
    assert.equal(open?.stage, "ready");
    assert.deepEqual(open?.pages, ["Monitoring"]);
    assert.deepEqual(open?.sections.flatMap((s) => s.concepts.map((c) => c.key)), ["metrics-1"]);
    // The page that came meanwhile gets its look once that plan has had its yes.
    f.librarian.approve("sd", "more");
    await f.librarian.idle();
    assert.equal(course(f, "sd").more?.stage, "files");
    assert.deepEqual(course(f, "sd").more?.pages, ["Alerts"]);
    f.librarian.planFiles("sd", "more");
    await f.librarian.idle();
    assert.deepEqual(f.calls.filter((c) => c.startsWith("more:")), ["more:sd", "more:sd"]);
    assert.deepEqual(course(f, "sd").more?.sections.flatMap((s) => s.concepts.map((c) => c.key)), ["metrics-2"]);
  } finally {
    f.dispose();
  }
});

test("the user's page tools find and read only the user's own pages when the planner is limited to them", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    await takeFile(store, "sd", "caching.md", enc(CACHING));
    store.add({ text: "A cache is also a hardware part of a processor, in this web page.", original: new Uint8Array(), originalExtension: "html", url: PAGE_URL, title: "Hardware caches", short: "Hardware", subject: "sd", contentType: "text/html" });
    const tools = sourceTools({ store, subject: "sd", db: study.db, reader: "planner", pagesOnly: true });
    assert.deepEqual(tools.map((t) => t.name), ["search_sources", "read_source"], "there is no save_page");
    const search = await tools.find((t) => t.name === "search_sources")?.run({ query: "cache" });
    assert.match(search?.text ?? "", /yours-01/);
    assert.ok(!(search?.text ?? "").includes("web-01"), "a saved web page is not found");
    const web = await tools.find((t) => t.name === "read_source")?.run({ source: "web-01" });
    assert.equal(web?.isError, true);
    const own = await tools.find((t) => t.name === "read_source")?.run({ source: "yours-01" });
    assert.match(own?.text ?? "", /A cache keeps copies/);
  } finally {
    study.dispose();
  }
});



test("the pages saved for a subject are counted again after a restart, and the first run's check goes by that count", async () => {
  const study = tempStudy();
  try {
    const before = new SourceStore(study.dir);
    await takeFile(before, "sd", "caching.md", enc(CACHING));
    await takeFile(before, "sd", "load-balancing.md", enc(BALANCING));
    await takeFile(before, "cd", "notes.md", enc("# Notes\n\nSome of my own notes on binary search, in my words."));
    // A web page saved by a planner is not one of the user's pages.
    before.add({ text: "A saved web page about caches and more.", original: new Uint8Array(), originalExtension: "html", url: PAGE_URL, title: "Web", short: "Web", subject: "sd", contentType: "text/html" });

    // The app is closed and opened again: a new store over the same folder.
    const after = new SourceStore(study.dir);
    assert.deepEqual(savedPagesOf(after, "sd").map((p) => [p.id, p.short, p.fileName]), [["yours-01", "Caching", "caching.md"], ["yours-02", "Load balancing", "load-balancing.md"]]);
    assert.equal(savedPagesOf(after, "cd").length, 1);
    const input: FirstRunInput = { background: { known: "", style: "", toward: "" }, goals: [{ name: "g", dueDate: "" }], subjects: [{ code: "cd", name: "Coding", mode: "taught" }, { code: "sd", name: "System design", mode: "course" }] };
    assert.equal(firstRunProblem(input, "2026-11-24", (code) => savedPagesOf(after, code).length), null);
    const empty = tempStudy();
    try {
      const none = new SourceStore(empty.dir);
      assert.match(firstRunProblem(input, "2026-11-24", (code) => savedPagesOf(none, code).length) ?? "", /at least one of your pages/);
    } finally {
      empty.dispose();
    }
  } finally {
    study.dispose();
  }
});

test("the planner's Studied before marks show as ticks on the yes page; the yes starts a ticked section's notes as they are written, with no lesson; the course's page changes a mark", async () => {
  const started: string[][] = [];
  const why = "Your goal says the exam tests only load balancing, so you studied caching for an earlier one.";
  const f = await fixture(
    {
      imported: () => {
        const plan = systemDesignPlan() as { sections: Record<string, unknown>[] };
        (plan.sections[0] as Record<string, unknown>).studiedBefore = why;
        (plan.sections[1] as Record<string, unknown>).studiedBefore = null;
        return plan;
      },
      note: notesFrom,
      savesPage: true,
    },
    { planSize: USUAL_SIZE, onConceptsStarted: (ids) => void started.push(ids) },
  );
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    const planner = f.model.seen.find((x) => x.prompt.includes("from the learner's own pages"));
    assert.match(JSON.stringify(planner?.options.systemPrompt ?? ""), /Studied before\. Mark each section the learner has already studied/);
    const yes = course(f, "sd");
    assert.deepEqual(
      yes.sections.map((s) => [s.title, s.studied, s.concepts.map((c) => c.studied)]),
      [
        ["Caching", true, [true, true]],
        ["Load balancing", false, [false, false]],
      ],
    );
    assert.deepEqual(yes.studiedSections, [], "the course's page lists its sections only after the yes");
    // The user ticks a section and unticks it again; a title that is not a section changes nothing.
    f.librarian.setStudiedTicked("sd", "Load balancing", true);
    assert.equal(course(f, "sd").sections[1]?.studied, true);
    f.librarian.setStudiedTicked("sd", "Load balancing", false);
    f.librarian.setStudiedTicked("sd", "Nothing", true);
    assert.deepEqual(planRow(f.study.db, "sd")?.edits.studied, { "Load balancing": false });
    // A depth changed on the yes page is the depth the course's settings show.
    f.librarian.setDepth("sd", "consistent-hashing", "Apply");

    f.librarian.approve("sd");
    await f.librarian.idle();
    const starts = (): string[][] => (f.study.db.prepare("SELECT note_id, how FROM concept_starts ORDER BY note_id").all() as { note_id: string; how: string }[]).map((r) => [r.note_id, r.how]);
    // Caching's notes were shells at the yes: each started as it was written, with no lesson.
    assert.deepEqual(starts(), [
      ["sd-01", "studied"],
      ["sd-02", "studied"],
    ]);
    assert.deepEqual(started.flat().sort(), ["sd-01", "sd-02"]);
    const item = (key: string, title: string, studied: boolean, depth = "Understand") => ({ key, title, idea: `${title} is one idea that the pages teach, in one sentence.`, depth, studied });
    assert.deepEqual(course(f, "sd").studiedSections, [
      { title: "Caching", chapter: null, concepts: 2, keys: ["cache", "cache-eviction"], studied: true, some: false, items: [item("cache", "Cache", true), item("cache-eviction", "Cache eviction", true)] },
      {
        title: "Load balancing",
        chapter: null,
        concepts: 2,
        keys: ["load-balancer", "consistent-hashing"],
        studied: false,
        some: false,
        items: [item("load-balancer", "Load balancer", false), item("consistent-hashing", "Consistent hashing", false, "Apply")],
      },
    ]);

    // On the course's page: a section whose notes are written starts at once; taking a mark back takes back the starts it made.
    started.length = 0;
    f.librarian.setStudiedBefore("sd", "Load balancing", true);
    assert.deepEqual(started, [["sd-03", "sd-04"]]);
    f.librarian.setStudiedBefore("sd", "Caching", false);
    await f.librarian.idle();
    assert.deepEqual(starts(), [
      ["sd-03", "studied"],
      ["sd-04", "studied"],
    ]);
    assert.deepEqual(
      course(f, "sd").studiedSections.map((s) => [s.title, s.studied]),
      [
        ["Caching", false],
        ["Load balancing", true],
      ],
    );
  } finally {
    f.dispose();
  }
});

test("a Studied before tick on one concept stands over its section's; a section's tick sets every concept of it; a whole section can be dropped", async () => {
  const f = await fixture(
    {
      imported: () => {
        const plan = systemDesignPlan() as { sections: Record<string, unknown>[] };
        (plan.sections[0] as Record<string, unknown>).studiedBefore = "You studied caching for an earlier exam.";
        return plan;
      },
      note: notesFrom,
      savesPage: true,
    },
    { planSize: USUAL_SIZE },
  );
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    const ticks = (): unknown[] => course(f, "sd").sections.map((s) => [s.title, s.studied, s.studiedSome, s.concepts.map((c) => c.studied)]);

    // One concept of the section the planner marked is unticked, and one of the other section is ticked: both sections are part ticked.
    f.librarian.setConceptStudiedTicked("sd", "cache-eviction", false);
    f.librarian.setConceptStudiedTicked("sd", "load-balancer", true);
    f.librarian.setConceptStudiedTicked("sd", "nothing", true);
    assert.deepEqual(ticks(), [
      ["Caching", false, true, [true, false]],
      ["Load balancing", false, true, [true, false]],
    ]);
    // A section's own tick is for every concept in it.
    f.librarian.setStudiedTicked("sd", "Caching", true);
    assert.deepEqual(planRow(f.study.db, "sd")?.edits.studiedConcepts, { "load-balancer": true });
    f.librarian.setStudiedTicked("sd", "Load balancing", false);
    assert.deepEqual(ticks(), [
      ["Caching", true, false, [true, true]],
      ["Load balancing", false, false, [false, false]],
    ]);
    // Every section at once.
    f.librarian.setConceptStudiedTicked("sd", "cache", false);
    f.librarian.setAllStudiedTicked("sd", true);
    assert.deepEqual(ticks().map((t) => (t as unknown[])[1]), [true, true]);
    f.librarian.setAllStudiedTicked("sd", false);
    assert.deepEqual(ticks().map((t) => (t as unknown[])[1]), [false, false]);

    // A whole section is dropped and put back. A dropped concept does not count towards its section's tick.
    f.librarian.setSectionDropped("sd", "Load balancing", true);
    assert.deepEqual(planRow(f.study.db, "sd")?.edits.dropped, ["load-balancer", "consistent-hashing"]);
    f.librarian.setSectionDropped("sd", "Load balancing", false);
    f.librarian.setSectionDropped("sd", "Nothing", true);
    assert.deepEqual(planRow(f.study.db, "sd")?.edits.dropped, []);
    f.librarian.setStudiedTicked("sd", "Caching", true);
    f.librarian.setConceptStudiedTicked("sd", "cache-eviction", false);
    f.librarian.setDropped("sd", "cache-eviction", true);
    assert.deepEqual(ticks()[0], ["Caching", true, false, [true, false]]);
    f.librarian.setDropped("sd", "cache-eviction", false);

    // The yes: "Caching" is ticked but for one concept; "Load balancing" is not, but for one concept.
    f.librarian.setConceptStudiedTicked("sd", "load-balancer", true);
    f.librarian.approve("sd");
    await f.librarian.idle();
    const starts = (): string[] => (f.study.db.prepare("SELECT note_id FROM concept_starts WHERE how = 'studied' ORDER BY note_id").all() as { note_id: string }[]).map((r) => r.note_id);
    assert.deepEqual(starts(), ["sd-01", "sd-03"], "only the ticked concepts started with no lesson");
    assert.deepEqual(
      course(f, "sd").studiedSections.map((s) => [s.title, s.studied, s.some]),
      [
        ["Caching", false, true],
        ["Load balancing", false, true],
      ],
    );
    // On the course's page a section's tick is for every concept of it, so the single ticks go.
    f.librarian.setStudiedBefore("sd", "Caching", true);
    f.librarian.setStudiedBefore("sd", "Load balancing", false);
    await f.librarian.idle();
    assert.deepEqual(starts(), ["sd-01", "sd-02"]);
    assert.deepEqual(f.study.db.prepare("SELECT key FROM studied_concepts").all(), []);
    assert.deepEqual(
      course(f, "sd").studiedSections.map((s) => [s.title, s.studied, s.some]),
      [
        ["Caching", true, false],
        ["Load balancing", false, false],
      ],
    );
  } finally {
    f.dispose();
  }
});

test("after the yes, one concept can be ticked as studied before in the course's settings: it starts as known, the rest of its section stays, and unticking it takes the start back", async () => {
  const started: string[][] = [];
  const f = await fixture({ imported: systemDesignPlan, note: notesFrom, savesPage: true }, { planSize: USUAL_SIZE, onConceptsStarted: (ids) => void started.push(ids) });
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    // Before the yes the course's settings have no ticks of their own, so a tick there changes nothing.
    f.librarian.setConceptStudiedBefore("sd", "cache", true);
    assert.deepEqual(f.study.db.prepare("SELECT key FROM studied_concepts").all(), []);

    f.librarian.approve("sd");
    await f.librarian.idle();
    const starts = (): string[] => (f.study.db.prepare("SELECT note_id FROM concept_starts WHERE how = 'studied' ORDER BY note_id").all() as { note_id: string }[]).map((r) => r.note_id);
    const ticks = () => course(f, "sd").studiedSections.map((s) => [s.title, s.studied, s.some, s.items.map((c) => c.studied)]);
    assert.deepEqual(starts(), []);

    // One concept of a section whose notes are written: it starts at once, and its section shows some ticked.
    started.length = 0;
    f.librarian.setConceptStudiedBefore("sd", "load-balancer", true);
    assert.deepEqual(started, [["sd-03"]]);
    assert.deepEqual(starts(), ["sd-03"]);
    assert.deepEqual(ticks(), [
      ["Caching", false, false, [false, false]],
      ["Load balancing", false, true, [true, false]],
    ]);

    // A concept's own tick stands over its section's mark, either way.
    f.librarian.setStudiedBefore("sd", "Caching", true);
    f.librarian.setConceptStudiedBefore("sd", "cache-eviction", false);
    await f.librarian.idle();
    assert.deepEqual(starts(), ["sd-01", "sd-03"]);
    assert.deepEqual(ticks()[0], ["Caching", false, true, [true, false]]);

    // Unticking a concept the user has not worked on takes its start back; a key that is not in the course changes nothing.
    f.librarian.setConceptStudiedBefore("sd", "load-balancer", false);
    f.librarian.setConceptStudiedBefore("sd", "no-such-concept", true);
    await f.librarian.idle();
    assert.deepEqual(starts(), ["sd-01"]);
    assert.deepEqual(ticks()[1], ["Load balancing", false, false, [false, false]]);
  } finally {
    f.dispose();
  }
});

test("a course learned in class starts each concept as its note is written, with no lesson; its page shows the kind, and moving it to the app takes back the starts not worked on", async () => {
  const started: string[][] = [];
  const f = await fixture({ imported: systemDesignPlan, note: notesFrom, savesPage: true }, { planSize: USUAL_SIZE, onConceptsStarted: (ids) => void started.push(ids) });
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    firstRun(f, { sd: "class" });
    f.librarian.start();
    await f.librarian.idle();
    const yes = course(f, "sd");
    assert.equal(yes.mode, "course");
    assert.equal(yes.inClass, true);
    assert.equal(yes.keepAhead, null, "every note is written at once");
    f.librarian.approve("sd");
    await f.librarian.idle();
    const starts = (): string[][] => (f.study.db.prepare("SELECT note_id, how FROM concept_starts ORDER BY note_id").all() as { note_id: string; how: string }[]).map((r) => [r.note_id, r.how]);
    assert.deepEqual(starts(), [
      ["sd-01", "class"],
      ["sd-02", "class"],
      ["sd-03", "class"],
      ["sd-04", "class"],
    ]);
    assert.deepEqual(started.flat().sort(), ["sd-01", "sd-02", "sd-03", "sd-04"]);

    // On the course's page: moved to the app, the concepts nobody has worked on wait for their lessons again; moved back, they start again.
    assert.deepEqual(f.librarian.setInClass("sd", false), { started: [], kept: 0 });
    assert.deepEqual(starts(), []);
    assert.equal(course(f, "sd").inClass, false);
    assert.equal(course(f, "sd").keepAhead, 10);
    started.length = 0;
    assert.deepEqual(f.librarian.setInClass("sd", true)?.started, ["sd-01", "sd-02", "sd-03", "sd-04"]);
    assert.deepEqual(started, [["sd-01", "sd-02", "sd-03", "sd-04"]]);
    // A course the app plans and teaches has no such switch.
    assert.equal(f.librarian.setInClass("cd", true), null);
    await f.librarian.idle();
  } finally {
    f.dispose();
  }
});

test("a course made from pages, taught by the app, waits for lessons: no concept starts when its note is written", async () => {
  const f = await fixture({ imported: systemDesignPlan, note: notesFrom, savesPage: true }, { planSize: USUAL_SIZE });
  try {
    await givePages(f, "sd", { "caching.md": CACHING, "load-balancing.md": BALANCING });
    firstRun(f, { sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(course(f, "sd").inClass, false);
    assert.equal(course(f, "sd").stage, "done");
    assert.equal((f.study.db.prepare("SELECT COUNT(*) AS n FROM concept_starts").get() as { n: number }).n, 0);
  } finally {
    f.dispose();
  }
});

test("a subject's kind must be a plain yes or no for its class; migration 36 makes the courses made from pages before it ones learned in class", () => {
  const none = { codes: new Set<string>(), names: new Set<string>() };
  assert.equal(subjectProblem({ code: "bf", name: "Finance", mode: "course", inClass: true }, none), null);
  assert.equal(subjectProblem({ code: "bf", name: "Finance", mode: "course", inClass: "yes" as unknown as boolean }, none), "Choose how Finance is made.");
  const folder = tempStudyDir();
  try {
    const path = `${folder.dir}/old.db`;
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version <= 35));
    old.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('bf', 'Business finance', 'course', 1, '2026-11-01T00:00:00Z'), ('la', 'Linear algebra', 'taught', 2, '2026-11-01T00:00:00Z')").run();
    old.close();
    const db = openDbFile(path, MIGRATIONS);
    assert.deepEqual(
      (db.prepare("SELECT code, in_class FROM subjects ORDER BY code").all() as { code: string; in_class: number }[]).map((r) => [r.code, r.in_class]),
      [
        ["bf", 1],
        ["la", 0],
      ],
    );
    db.close();
  } finally {
    folder.remove();
  }
});
