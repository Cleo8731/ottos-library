// A course's own files are sorted before anything is planned from them (the user, 2026-12-23): the user sees what each file is used
// for, changes what is wrong, and starts the plan. The same look waits when files are added to a course later. What only extra
// reading teaches is a suggestion, never a concept of the plan by itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { setPurpose } from "../src/core/learner.ts";
import { conceptRows, openMore, planRow } from "../src/core/librarian/state.ts";
import { onlyFromGaps, planProblems, taughtPlanOf, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { repairedPlan } from "../src/core/librarian/repair.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { Materials } from "../src/core/materials/materials.ts";
import { materialRow } from "../src/core/materials/uses.ts";
import { Inbox } from "../src/core/sources/inbox.ts";
import { takeFile } from "../src/core/sources/files.ts";
import type { MaterialUse } from "../src/shared/materials.ts";
import { fakeQuery, resultError, resultOk, type FakeQuery, type ScriptContext } from "./helpers/fake-query.ts";
import { fixture, firstRun, notesFrom, planFor, type Behaviour, type Fixture } from "./helpers/librarian-fixture.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const CACHING = "# Caching\n\nA cache keeps copies of recent answers close to the user so that a read does not have to reach the database.";
const BOOK = "# Tries\n\nA trie stores words letter by letter so that words with the same start share their path.";
const SHEET = "# Homework 1\n\nExercise 1. Name what a cache costs. Exercise 2. Say when an entry is stale.";
const BALANCING = "# Load balancing\n\nA load balancer spreads requests over several servers so that no single server is overloaded.";

const USES: Record<string, MaterialUse[]> = { "caching.md": ["teach"], "book.md": ["teach"], "sheet.md": ["problems"], "balancing.md": ["teach"] };

type Json = Record<string, unknown>;

function concept(key: string, title: string, source: string, startsWith: string, over: Json = {}): Json {
  return {
    key, title, idea: `${title} is one idea that the pages teach, in one sentence.`, terms: [title.toLowerCase()], kind: "idea", depth: "Understand",
    depthReason: "You want to know how it works.", whyHere: "You need it for this course.", prerequisites: [], kindOf: null, existingNote: null,
    passages: [{ source, startsWith, about: "where the pages teach it" }], ...over,
  };
}
const cache = concept("cache", "Cache", "yours-01", "A cache keeps copies");
const balancer = (source: string) => concept("balancer", "Load balancer", source, "A load balancer spreads");
const answer = (concepts: Json[], more: Json = {}): Json => ({ summary: "Your pages teach these concepts.", sections: concepts.length === 0 ? [] : [{ title: "Systems", concepts }], forwardLinks: [], additions: [], ...more });

interface App {
  f: Fixture;
  materials: Materials;
  sorter: FakeQuery;
  /** What each sorting call was asked, in order. */
  asked: string[];
  give(subject: string, files: Record<string, string>): Promise<void>;
  course(): ReturnType<typeof coursesView>["subjects"][number];
}

/** The Librarian and Materials joined as the app joins them (main/index.ts), with a sorter that answers from USES. */
async function app(behaviour: Behaviour, sort: (n: number) => "fail" | null = () => null): Promise<App> {
  let materials!: Materials;
  const f = await fixture({ note: notesFrom, savesPage: true, ...behaviour }, { planSize: { min: 1, max: 150 }, sortFiles: (s) => void materials.sortCourse(s) });
  const asked: string[] = [];
  const sorter = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    asked.push(ctx.prompt);
    if (sort(asked.length) === "fail") return [resultError("something odd")];
    const files = [...ctx.prompt.matchAll(/^=== (yours-\d+) "(.*?)" \(/gm)].map((m) => ({ source: m[1] as string, kind: `About ${m[2]}`, uses: USES[m[2] as string] ?? [] }));
    const reply = await ctx.callTool({ files });
    assert.ok(!reply.isError, reply.text);
    return [resultOk()];
  });
  materials = new Materials({
    db: f.study.db, sources: f.sources, clock: () => f.now.value, call: { query: sorter, tempRoot: f.study.dir },
    routes: {
      pagesAdded: (s, files) => f.librarian.pagesAdded(s, files), pickForRefine: (s, ids) => f.librarian.pickForRefine(s, ids), unpickForRefine: (s, id) => f.librarian.unpickForRefine(s, id),
      problemFilesChanged: () => undefined, factsFilesChanged: () => undefined,
    },
  });
  const inbox = new Inbox({ store: f.sources, call: { db: f.study.db, clock: () => f.now.value }, afterDrop: (subject, entries) => materials.afterDrop(subject, entries) });
  return {
    f, materials, sorter, asked,
    async give(subject, files) {
      inbox.add(subject, Object.entries(files).map(([name, text]) => ({ name, read: async () => enc(text) })));
      await inbox.idle();
      await materials.idle();
    },
    course: () => coursesView(f.study.db, f.sources, undefined, { sorting: (s, id) => materials.sorting(s, id), sortProblem: (s) => materials.sortProblem(s) }).subjects.find((s) => s.code === "sd")!,
  };
}

const planPrompts = (a: App): string[] => a.f.model.seen.map((s) => s.prompt).filter((p) => p.startsWith("Plan the "));

test("a new course's files are sorted first, and the plan is made from them as the user leaves them", async () => {
  const a = await app({ imported: () => answer([cache]) });
  try {
    await a.give("sd", { "caching.md": CACHING, "book.md": BOOK, "sheet.md": SHEET });
    assert.equal(a.asked.length, 0, "nothing is sorted while the course is still being made");
    firstRun(a.f, { sd: "course" });
    a.f.librarian.coursesAdded(["sd"]);
    assert.equal(a.course().stage, "files");
    assert.equal(a.course().materials.sorting, true);
    await a.materials.idle();
    await a.f.librarian.idle();
    assert.equal(a.asked.length, 1, "one call for all the files");
    assert.equal(a.course().stage, "files", "the plan waits for the user");
    assert.equal(a.course().materials.sorting, false);
    assert.deepEqual(planPrompts(a), []);
    assert.equal(a.course().refine.blocked, "The course is not planned yet.");

    // The user calls the book extra reading. No plan starts from that by itself.
    assert.deepEqual(a.materials.setUses("sd", [{ id: "yours-02", uses: ["gaps"] }]), { ok: true });
    await a.f.librarian.idle();
    assert.equal(a.course().stage, "files");
    assert.equal(openMore(a.f.study.db, "sd"), null);

    a.f.librarian.planFiles("sd");
    await a.f.librarian.idle();
    assert.equal(a.course().stage, "ready");
    const prompt = planPrompts(a)[0] ?? "";
    assert.match(prompt, /Their pages \(the only sources you read\):\n- yours-01 "Caching"/);
    assert.match(prompt, /Their gap files [^\n]*\n- yours-02 "Tries"/);
    assert.doesNotMatch(prompt, /yours-03/, "a sheet that only holds problems is not planned from");
    assert.doesNotMatch(prompt, /Sort the learner's files/, "the files are sorted, so the planner is not asked to");
    // A second press changes nothing.
    a.f.librarian.planFiles("sd");
    assert.equal(planRow(a.f.study.db, "sd")?.status, "ready");
  } finally {
    a.f.dispose();
  }
});

test("a course with no files is planned at once, and so is a course whose sorting failed when the user starts it", async () => {
  const a = await app({ imported: () => answer([cache]) }, () => "fail");
  try {
    await a.give("sd", { "caching.md": CACHING });
    firstRun(a.f, { cd: "taught", sd: "course" });
    a.f.librarian.coursesAdded(["cd", "sd"]);
    await a.materials.idle();
    await a.f.librarian.idle();
    assert.equal(planRow(a.f.study.db, "cd")?.status, "ready");
    assert.equal(a.course().stage, "files");
    assert.match(a.course().materials.sortProblem ?? "", /Sorting these files/);
    a.f.librarian.planFiles("sd");
    await a.f.librarian.idle();
    assert.equal(a.course().stage, "ready");
    assert.match(planPrompts(a).at(-1) ?? "", /Sort the learner's files\./, "the planner sorts what nobody has");
  } finally {
    a.f.dispose();
  }
});

test("new words for the course sort again only the files the user has not set by hand, and only before the plan", async () => {
  const a = await app({ imported: () => answer([cache]) });
  try {
    await a.give("sd", { "caching.md": CACHING, "book.md": BOOK });
    firstRun(a.f, { sd: "course" });
    a.f.librarian.coursesAdded(["sd"]);
    await a.materials.idle();
    a.materials.setUses("sd", [{ id: "yours-02", uses: ["gaps"] }]);
    assert.deepEqual(setPurpose(a.f.study.db, "sd", "I want to follow the lectures closely."), { ok: true });
    a.materials.wantsChanged("sd");
    await a.materials.idle();
    assert.equal(a.asked.length, 2);
    assert.match(a.asked[1] ?? "", /I want to follow the lectures closely\./);
    assert.match(a.asked[1] ?? "", /=== yours-01 /);
    assert.doesNotMatch(a.asked[1] ?? "", /=== yours-02 /);
    assert.deepEqual(materialRow(a.f.study.db, "sd", "yours-02")?.uses, ["gaps"], "the user's own choice stands");

    a.f.librarian.planFiles("sd");
    await a.f.librarian.idle();
    a.materials.wantsChanged("sd");
    await a.materials.idle();
    assert.equal(a.asked.length, 2, "a plan has been made from the files, so they stay as they are");
  } finally {
    a.f.dispose();
  }
});

test("Plan again on a plan that waits brings the look at the files back, and Sort again sorts the ones the user has not set by hand", async () => {
  const a = await app({ imported: () => answer([cache]) });
  try {
    await a.give("sd", { "caching.md": CACHING, "book.md": BOOK, "sheet.md": SHEET });
    firstRun(a.f, { sd: "course" });
    a.f.librarian.coursesAdded(["sd"]);
    await a.materials.idle();
    a.materials.setUses("sd", [{ id: "yours-02", uses: ["gaps"] }]);
    a.f.librarian.planFiles("sd");
    await a.f.librarian.idle();
    assert.equal(a.course().stage, "ready");
    assert.equal(a.materials.sortAgain("sd").ok, false, "a plan waits that was made from the files as they are");

    a.f.librarian.planAgain("sd");
    await a.f.librarian.idle();
    assert.equal(a.course().stage, "files");
    assert.equal(planPrompts(a).length, 1, "nothing is planned before the user has looked");
    assert.equal(a.asked.length, 1, "the files keep their uses until the user asks for a new sorting");

    assert.deepEqual(a.materials.sortAgain("sd"), { ok: true });
    assert.equal(a.materials.sortAgain("sd").ok, false, "one sorting at a time");
    await a.materials.idle();
    assert.equal(a.asked.length, 2);
    assert.match(a.asked[1] ?? "", /=== yours-01 [^]*=== yours-03 /);
    assert.doesNotMatch(a.asked[1] ?? "", /=== yours-02 /);
    assert.deepEqual(materialRow(a.f.study.db, "sd", "yours-02")?.uses, ["gaps"]);
    assert.equal(a.course().stage, "files");
    a.f.librarian.planFiles("sd");
    await a.f.librarian.idle();
    assert.equal(a.course().stage, "ready");
    assert.equal(planPrompts(a).length, 2);
  } finally {
    a.f.dispose();
  }
});

test("files added later wait for the same look, all of them shown, and only the ones to teach from are planned", async () => {
  const a = await app({ imported: () => answer([cache]), more: (_s, _n, prompt) => (/yours-02/.test(prompt) ? answer([balancer("yours-02")]) : answer([])) });
  try {
    await a.give("sd", { "caching.md": CACHING });
    firstRun(a.f, { sd: "course" });
    a.f.librarian.coursesAdded(["sd"]);
    await a.materials.idle();
    a.f.librarian.planFiles("sd");
    await a.f.librarian.idle();
    a.f.librarian.approve("sd");
    await a.f.librarian.idle();

    await a.give("sd", { "balancing.md": BALANCING, "sheet.md": SHEET });
    await a.f.librarian.idle();
    assert.equal(a.course().more?.stage, "files");
    assert.deepEqual(a.course().more?.files, ["yours-02", "yours-03"], "the sheet of the same drop is shown too");
    assert.ok(!a.f.calls.some((c) => c.startsWith("more:")), "nothing is planned before the look");
    assert.equal(a.course().refine.blocked, "Your new files are not planned yet. Look at them first.");

    a.f.librarian.planFiles("sd", "more");
    await a.f.librarian.idle();
    assert.equal(a.course().more?.stage, "ready");
    assert.deepEqual(a.course().more?.files, ["yours-02"], "the plan reads the file that teaches");
    a.f.librarian.approve("sd", "more");
    await a.f.librarian.idle();
    assert.equal(a.course().more, null, "the sheet asks for no plan of its own");
    assert.deepEqual(conceptRows(a.f.study.db, "sd").map((r) => r.key), ["cache", "balancer"]);
  } finally {
    a.f.dispose();
  }
});

test("new files the user leaves with nothing to teach from start no plan, and one set to teach later is new again", async () => {
  const a = await app({ imported: () => answer([cache]) });
  try {
    await a.give("sd", { "caching.md": CACHING });
    firstRun(a.f, { sd: "course" });
    a.f.librarian.coursesAdded(["sd"]);
    await a.materials.idle();
    a.f.librarian.planFiles("sd");
    await a.f.librarian.idle();
    a.f.librarian.approve("sd");
    await a.f.librarian.idle();

    await a.give("sd", { "balancing.md": BALANCING });
    a.materials.setUses("sd", [{ id: "yours-02", uses: ["problems"] }]);
    assert.equal(a.course().more?.stage, "files", "the page stays while the user is on it");
    a.f.librarian.planFiles("sd", "more");
    await a.f.librarian.idle();
    assert.equal(a.course().more, null);
    assert.ok(!a.f.calls.some((c) => c.startsWith("more:")));
    a.materials.setUses("sd", [{ id: "yours-02", uses: ["teach"] }]);
    assert.deepEqual(a.course().more?.files, ["yours-02"]);
  } finally {
    a.f.dispose();
  }
});

// ---- Extra reading only suggests ------------------------------------------------------------------

const CTX = (f: Fixture, over: Partial<PlanCheckContext> = {}): PlanCheckContext => ({ subject: "cd", existing: new Map(), sources: f.sources, size: { min: 1, max: 150 }, ...over });

test("an idea that only extra reading teaches is a suggestion: the planner is told, and code moves it when the planner does not", async () => {
  const f = await fixture();
  try {
    await takeFile(f.sources, "cd", "caching.md", enc(CACHING));
    await takeFile(f.sources, "cd", "book.md", enc(BOOK));
    const tries = concept("tries", "Tries", "yours-02", "A trie stores words", { needs: null, splitFrom: null });
    const plan = taughtPlanOf({ ...planFor(), sections: [{ title: "Systems", concepts: [{ ...cache, needs: null, splitFrom: null }, tries] }], forwardLinks: [] } as never);
    const ctx = CTX(f, { pages: new Set(["yours-01", "yours-02"]), gaps: new Set(["yours-02"]) });
    const [fromLecture, fromBook] = plan.sections[0]!.concepts;
    assert.deepEqual([onlyFromGaps(fromLecture!, ctx), onlyFromGaps(fromBook!, ctx)], [false, true]);
    assert.match(planProblems(plan, ctx).join("\n"), /Concept "tries" names passages of gap files only\. An idea that only extra reading teaches is a suggestion/);

    const fixed = repairedPlan(plan, ctx);
    assert.deepEqual(fixed?.plan.sections.flatMap((s) => s.concepts.map((c) => c.key)), ["cache"]);
    assert.deepEqual(fixed?.plan.additions?.map((x) => [x.key, x.passages[0]?.source, x.reason]), [["tries", "yours-02", "Only your extra reading teaches this. Tick it if you want it in the course."]], "it keeps where it is taught");
    assert.deepEqual(planProblems(fixed!.plan, ctx), []);

    // The user's own words in a refine may ask for what the book has: then it is a concept.
    assert.equal(onlyFromGaps(fromBook!, { ...ctx, gapsMayAdd: true }), false);
    // What the other files teach is never a suggestion.
    const wrong = { ...fixed!.plan, additions: fixed!.plan.additions!.map((x) => ({ ...x, passages: fromLecture!.passages })) };
    assert.match(planProblems(wrong, ctx).join("\n"), /"tries" names a passage of "yours-01", which is not a gap file/);
  } finally {
    f.dispose();
  }
});

test("a course planned from the web can have suggestions too, and a ticked one is written from the extra reading", async () => {
  const f = await fixture({
    note: notesFrom,
    plan: () => ({ ...planFor(), additions: [{ ...concept("tries", "Tries", "yours-01", "A trie stores words"), reason: "Your book teaches tries, which would round off lookups." }] }) as never,
  });
  try {
    const { record } = await takeFile(f.sources, "cd", "book.md", enc(BOOK));
    firstRun(f, { cd: "taught" });
    f.study.db.prepare("INSERT INTO materials (subject_code, source_id, uses, sorted_by, set_at) VALUES ('cd', ?, '[\"gaps\"]', 'user', 'now')").run(record.id);
    f.librarian.start();
    await f.librarian.idle();
    const course = () => coursesView(f.study.db, f.sources).subjects.find((s) => s.code === "cd")!;
    assert.equal(course().stage, "ready", course().note ?? "");
    assert.deepEqual(course().additions.map((x) => [x.key, x.ticked]), [["tries", false]]);
    f.librarian.setAdded("cd", "tries", true);
    f.librarian.approve("cd");
    await f.librarian.idle();
    const noteId = conceptRows(f.study.db, "cd").find((r) => r.key === "tries")?.noteId;
    const prompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes(`Write the note ${noteId},`)) ?? "";
    assert.match(prompt, /A trie stores words letter by letter/, "its passage goes to the writer");
  } finally {
    f.dispose();
  }
});
