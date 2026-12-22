import { test } from "node:test";
import * as z from "zod/v4";
import assert from "node:assert/strict";
import { checkWorking, evaluate } from "../src/core/librarian/arithmetic.ts";
import { PLAN_TEXT_GUARD, REFERENCES_GUARD, TERMS_GUARD, importedPlanSchema, planProblems, planRunawayProblems, planSchema, planShape, prerequisiteLoop, taughtMoreSchema, withoutLostPassages, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { refinedImportedSchema, refinedTaughtSchema } from "../src/core/librarian/refine.ts";
import { NOTE_BODY_GUARD, NOTE_TERMS_GUARD, NOTE_TEXT_GUARD, buildClaims, noteRunawayProblems, writerProblems, writerPrompt, writerShape, writtenNoteSchema, type WriterCheckContext, type WriterInput, type WrittenNote } from "../src/core/librarian/writer.ts";
import { sentenceOf } from "../src/core/librarian/claim-view.ts";
import { checkOutput } from "../src/core/calls/output-shape.ts";
import { NoteStore, USER_WRITER } from "../src/core/notes/store.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import type { CoursePlan } from "../src/shared/courses.ts";
import { PAGE_TEXT, goodNote, planFor } from "./helpers/librarian-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

async function world() {
  const study = tempStudy();
  const notes = await NoteStore.open(study.dir, study.db);
  const sources = new SourceStore(study.dir);
  sources.add({ text: PAGE_TEXT, original: new Uint8Array(), originalExtension: "html", url: "https://docs.example/search", title: "Search docs", short: "Search docs", subject: "cd", contentType: "text/html" });
  const planCtx: PlanCheckContext = { subject: "cd", existing: new Map(), sources, size: { min: 2, max: 3 } };
  const writerCtx: WriterCheckContext = { noteId: "cd-03", notes, sources, plannedPrerequisites: [], subjectCodes: new Set(["cd", "sd"]), subjectName: "Coding", title: "Test note" };
  return { study, notes, sources, planCtx, writerCtx };
}

const withConcept = (plan: CoursePlan, key: string, patch: Record<string, unknown>): CoursePlan => ({
  ...plan,
  sections: plan.sections.map((s) => ({ ...s, concepts: s.concepts.map((c) => (c.key === key ? { ...c, ...patch } : c)) })),
});

test("a good plan passes; the plan's checks name each problem in plain words", async () => {
  const w = await world();
  try {
    const plan = planFor();
    assert.deepEqual(planProblems(plan, w.planCtx), []);

    const all = (p: CoursePlan) => planProblems(p, w.planCtx).join("\n");
    assert.match(all(withConcept(plan, "two-pointers", { prerequisites: ["nowhere"] })), /prerequisite "nowhere".*neither a concept in the plan nor a note in the Library/);
    assert.match(all(withConcept(plan, "binary-search", { prerequisites: ["two-pointers"] })), /loop: binary-search -> two-pointers -> binary-search/);
    assert.match(all(withConcept(plan, "hash-map", { prerequisites: ["hash-map"] })), /lists itself/);
    assert.match(all(withConcept(plan, "hash-map", { passages: [{ source: "web-09", startsWith: "Whatever words here", about: "x" }] })), /"web-09", which has not been saved/);
    assert.deepEqual(planProblems(withConcept(plan, "hash-map", { passages: [{ source: "web-01", startsWith: "Words that are not on the page", about: "x" }] }), w.planCtx), [], "a passage's first words are not checked against the saved text");
    assert.match(all(withConcept(plan, "hash-map", { passages: [] })), /names no saved passage/);
    assert.match(all(withConcept(plan, "binary-search", { keyInsight: "short" })), /needs a key insight/);
    assert.match(all(withConcept(plan, "hash-map", { existingNote: "cd-77" })), /existing note "cd-77"/);
    assert.match(all({ ...plan, forwardLinks: [{ earlier: "two-pointers", later: "hash-map", detail: "something precise" }] }), /from an earlier concept to a later one/);
    assert.match(all({ ...plan, forwardLinks: [{ earlier: "hash-map", later: "ghost", detail: "something precise" }] }), /not in the plan/);

    const twoKeys = { ...plan, sections: [{ ...plan.sections[0]!, concepts: [plan.sections[0]!.concepts[0]!, plan.sections[0]!.concepts[0]!] }, plan.sections[1]!] };
    assert.match(all(twoKeys), /used for two concepts/);
    assert.match(planProblems(plan, { ...w.planCtx, size: { min: 5, max: 9 } }).join("\n"), /has 3 concepts; it must have between 5 and 9/);
    // A concept the Library already holds is not planned twice.
    const library = { ...w.planCtx, existing: new Map([["cd-01", "Hash map"]]) };
    assert.match(planProblems(plan, library).join("\n"), /looks like the Library's note cd-01.*Reuse it: set existingNote/s);
    const reused = withConcept(plan, "hash-map", { existingNote: "cd-01", needs: "Explain how the map finds an item by its key.", passages: [] });
    assert.deepEqual(planProblems(reused, library), []);
  } finally {
    w.study.dispose();
  }
});

test("the planner must say what a reuse needs, even on a rewrite, and leave needs null for a new note", async () => {
  const w = await world();
  try {
    const shape = planShape({ ...w.planCtx, existing: new Map([["sd-01", "Hash map"]]) });
    const reuse = withConcept(planFor(), "hash-map", { existingNote: "sd-01", passages: [] });
    for (const needs of [undefined, null, "", "   "]) {
      const result = checkOutput(shape, withConcept(reuse, "hash-map", { needs }));
      assert.ok(!result.ok && result.parsed, "the separate check gives the planner a repairable problem");
      assert.match(result.problems.join(" "), /hash-map.*sd-01.*needs.*know or do/);
    }
    const needs = "Look up a record by its key.";
    const valid = checkOutput(shape, withConcept(reuse, "hash-map", { needs }));
    assert.ok(valid.ok);
    assert.deepEqual(valid.value.sections[0]?.concepts.map((c) => c.needs), [needs, null]);
    const extra = checkOutput(shape, withConcept(planFor(), "binary-search", { needs }));
    assert.ok(!extra.ok);
    assert.match(extra.problems.join(" "), /binary-search.*needs to null/);
  } finally {
    w.study.dispose();
  }
});

test("a prerequisite loop is found, with its path", () => {
  assert.equal(prerequisiteLoop([{ key: "a", prerequisites: [] }, { key: "b", prerequisites: ["a"] }]), null);
  assert.deepEqual(prerequisiteLoop([{ key: "a", prerequisites: ["c"] }, { key: "b", prerequisites: ["a"] }, { key: "c", prerequisites: ["b"] }]), ["a", "c", "b", "a"]);
});

const written = (patch: Partial<WrittenNote> = {}): WrittenNote => ({ ...(goodNote() as unknown as WrittenNote), ...patch });

test("note prose and the quote in its claims are cleaned on the way through the output schema", () => {
  const sample = goodNote({ title: "Ha\u200Blving" });
  const clean = writtenNoteSchema.parse({
    ...sample,
    body: sample.body.replace("Binary", "Bi\u200Bnary").replace("halving", "\u0088 halving"),
    claims: [{ id: "c1", basis: { kind: "quote", source: "web-01", quote: "Bi\u200Bnary search\uE88Eworks." } }, sample.claims[1]],
  });
  assert.equal(clean.body, sample.body.replace("halving", "• halving"));
  assert.deepEqual(clean.terms, ["Halving"]);
  assert.deepEqual(clean.claims[0]?.basis, { kind: "quote", source: "web-01", quote: "Binary search works." });
});

test("a good note passes the writer's checks", async () => {
  const w = await world();
  try {
    assert.deepEqual(writerProblems(written(), w.writerCtx), []);
  } finally {
    w.study.dispose();
  }
});

test("the writer's checks do not look for a quote in its source, but the source must be saved", async () => {
  const w = await world();
  try {
    const bad = written({ claims: goodNote().claims.map((c) => (c.id === "c2" ? { id: "c2", basis: { kind: "quote" as const, source: "web-01", quote: "It needs the list to be sorted first." } } : c)) as WrittenNote["claims"] });
    assert.deepEqual(writerProblems(bad, w.writerCtx), [], "a quote that is not in the saved text is not sent back");
    const kept = buildClaims(bad, w.sources).claims.find((c) => c.id === "c2")?.basis;
    assert.ok(kept?.kind === "quote");
    assert.equal(kept.quote, "It needs the list to be sorted first.", "the claim keeps the quote as the writer gave it");
    assert.equal(kept.source, "web-01");
    const noSource = written({ claims: goodNote().claims.map((c) => (c.id === "c2" ? { id: "c2", basis: { kind: "quote" as const, source: "web-42", quote: "It needs the list to be sorted." } } : c)) as WrittenNote["claims"] });
    assert.match(writerProblems(noSource, w.writerCtx).join("\n"), /"web-42", which has not been saved/);
  } finally {
    w.study.dispose();
  }
});

test("every anchor needs a claim and every claim an anchor, and anchors stay out of code", async () => {
  const w = await world();
  try {
    const base = goodNote();
    const extraAnchor = written({ body: `${base.body}\n\nOne more fact.⟦c9⟧` });
    assert.match(writerProblems(extraAnchor, w.writerCtx).join("\n"), /anchor ⟦c9⟧ but the claims list has no claim c9/);
    const lost = written({ body: base.body.replace("⟦c3⟧", "") });
    assert.match(writerProblems(lost, w.writerCtx).join("\n"), /claims list has c3 but the text has no anchor ⟦c3⟧/);
    const twice = written({ body: `${base.body}\n\nAgain.⟦c1⟧` });
    assert.match(writerProblems(twice, w.writerCtx).join("\n"), /⟦c1⟧ appears twice/);
    const inCode = written({ body: `${base.body}\n\n\`\`\`python\nx = 1 ⟦c1⟧\n\`\`\`` });
    assert.match(writerProblems(inCode, w.writerCtx).join("\n"), /inside code/);
  } finally {
    w.study.dispose();
  }
});

test("prerequisites must exist and form no loop; planned ones must be there; links in the text must exist", async () => {
  const w = await world();
  try {
    const note = (id: string, prerequisites: string[], title = id) => ({
      id,
      title,
      subject: "Coding",
      terms: [title],
      prerequisites,
      followsFrom: [],
      kindOf: null,
      sources: [],
      body: "Text.",
    });
    // cd-01 already lists cd-03 as a prerequisite (so cd-03 cannot list cd-01).
    await w.notes.write({ draft: note("cd-01", ["cd-03"]), by: USER_WRITER, what: "x", why: "y" });
    await w.notes.write({ draft: note("cd-02", []), by: USER_WRITER, what: "x", why: "y" });

    const problems = (patch: Partial<WrittenNote>, ctx: WriterCheckContext = w.writerCtx) => writerProblems(written(patch), ctx).join("\n");
    assert.match(problems({ prerequisites: ["cd-01"] }), /loop: cd-03 -> cd-01 -> cd-03/);
    assert.match(problems({ prerequisites: ["cd-55"] }), /prerequisite cd-55 is not a note in the Library/);
    assert.match(problems({ prerequisites: ["cd-03"] }), /lists itself/);
    assert.match(problems({ prerequisites: [] }, { ...w.writerCtx, plannedPrerequisites: ["cd-02"] }), /planned prerequisite cd-02 is missing/);
    assert.equal(problems({ prerequisites: ["cd-02"] }, { ...w.writerCtx, plannedPrerequisites: ["cd-02"] }), "");
    assert.match(problems({ kindOf: "cd-44" }), /kindOf cd-44/);
    const link = goodNote().body.replace("ask for it.", "ask for it. See [heaps](cd-09) and sha-256.");
    assert.match(problems({ body: link }), /mentions cd-09, which is not a note in the Library yet/);
    assert.doesNotMatch(problems({ body: link }), /sha-256/, "an id with another prefix is not a note id");
    assert.equal(problems({ body: goodNote().body.replace("ask for it.", "ask for it. See [hash maps](cd-02).") }), "");
  } finally {
    w.study.dispose();
  }
});

test("the note needs its shape: a traps line, an example, and a quote that carries a claim", async () => {
  const w = await world();
  try {
    const base = goodNote().body;
    assert.match(writerProblems(written({ body: base.replace(/\*\*Traps\.\*\*/, "**Hazards.**") }), w.writerCtx).join("\n"), /no traps line/);
    assert.match(writerProblems(written({ body: base.replace(/example/gi, "case") }), w.writerCtx).join("\n"), /no example/);
    const noQuotes = written({ claims: [{ id: "c1", basis: { kind: "computed", detail: "2^3 = 8" } }, { id: "c2", basis: { kind: "reasoned", from: ["c1"] } }, { id: "c3", basis: { kind: "computed", detail: "2^3 = 8" } }, { id: "c4", basis: { kind: "computed", detail: "2^3 = 8" } }] });
    assert.match(writerProblems(noQuotes, w.writerCtx).join("\n"), /no claim that quotes a saved source/);
    const circle = written({ claims: goodNote().claims.map((c) => (c.id === "c3" ? { id: "c3", basis: { kind: "reasoned" as const, from: ["c4"] } } : c.id === "c4" ? { id: "c4", basis: { kind: "reasoned" as const, from: ["c3"] } } : c)) as WrittenNote["claims"] });
    assert.match(writerProblems(circle, w.writerCtx).join("\n"), /reasons in a circle/);
  } finally {
    w.study.dispose();
  }
});

test("a computed claim must be arithmetic that code can check", () => {
  assert.equal(evaluate("2^10"), 1024);
  assert.equal(evaluate("(1 + 2) * 3 - 4 / 2"), 7);
  assert.equal(evaluate("2 ** 3 ** 2"), 512);
  assert.equal(evaluate("1,000,000 / 4"), 250000);
  assert.ok(Math.abs((evaluate("log2(1000000)") ?? 0) - 19.9316) < 1e-3);
  assert.equal(evaluate("2 +"), null);
  assert.equal(evaluate("process.exit()"), null);
  assert.equal(checkWorking("2^10 = 1024"), null);
  assert.equal(checkWorking("log2(1000000) ≈ 19.93 steps"), null);
  assert.equal(checkWorking("3 × 4 = 12"), null);
  assert.match(checkWorking("2^10 = 1000") ?? "", /wrong: the left side comes to 1024/);
  assert.match(checkWorking("it is about twenty") ?? "", /not arithmetic/);
  assert.match(checkWorking("foo(3) = 4") ?? "", /cannot evaluate/);
});

test("a computed claim's working is read as maths writes it, and every comparison in it is checked", () => {
  // A note failed when both of its writer's tries were refused: the exact answers of the first, then the rounded ones of the rewrite.
  for (const working of [
    "1^3/3 - 0^3/3 = 1/3",
    "0.5 / (1 * sqrt(1/3)) = sqrt(3)/2",
    "acos(sqrt(3)/2) * 180 / pi = 30",
    "atan(1) * 180 / pi = 45",
    "1^3/3 - 0^3/3 = 0.3333",
    "0.5 / (1 * sqrt(1/3)) = 0.8660",
  ])
    assert.equal(checkWorking(working), null, working);
  // Other right workings in the forms writers use.
  for (const working of [
    "sqrt(12) = 2*sqrt(3)",
    "acos(sqrt(3)/2) = 30°",
    "2^-20 ≈ 9.54e-7",
    "2^20 ≈ 1,000,000",
    "-3^2 = -9",
    "5 − 3 = 2",
    "\\frac{1}{3} = 0.3333",
    "0.75 * 100 = 75%",
    "3/4 = 75%",
    "12836 % 100 = 36",
    "-1 % 26 = 25",
    "floor(7 / 2) = 3; 7 // 2 = 3; ceil(7 / 2) = 4",
    "min(4, 5) - max(1, 4) = 0",
    "5!/(2!*3!) = 10; comb(5, 2) = 10; factorial(4) = 24",
    "3 & 6 = 2; 3 | 6 = 7; ~5 = -6; 1 << 3 = 8; xor(3, 6) = 5",
    "(1-0, 1-1, 0-1) = (1, 0, -1)",
    "[97 % 2, 97 % 3] = [1, 1]",
    "(1, 2) * (3, 4) = 11; 2 * (1, 2) = (2, 4); (1, 2) + (3, 4) = (4, 6)",
    "|(3, 4)| = 5; ||(3, 4)|| = 5; norm((1, 2, 2)) = 3",
    "|u| = sqrt(1^2 + 2^2) ≈ 2.236 units",
    "dot product: 1*3 + 2*4 = 11",
    "16/20 = 0.8, so 0.8 * 4 = 3.2 and 0.8 * 2 = 1.6",
    "1^2 + 3^2 = (2^2 + 1^2) + ((-1)^2 + 2^2) = 10",
    "2(3 + 1) = 8; 2pi ≈ 6.283",
  ])
    assert.equal(checkWorking(working), null, working);
  // Wrong workings, each refused with what is wrong and how to write it.
  assert.match(checkWorking("2/3 = 0.6666") ?? "", /0\.6667 to 4 decimal places/);
  assert.match(checkWorking("2/2 = 1/7") ?? "", /wrong/);
  assert.match(checkWorking("0.004 ≈ 0.012") ?? "", /wrong/);
  assert.match(checkWorking("1000 * 1.05 ≈ 1060") ?? "", /comes to 1050/);
  assert.match(checkWorking("2 + 2 = 4; 3 * 3 = 10") ?? "", /comes to 9, not 10/);
  assert.match(checkWorking("2 + 2 = 4, so 4 * 3 = 13") ?? "", /comes to 12, not 13/);
  assert.match(checkWorking("7/2 = 3") ?? "", /write ≈/);
  assert.match(checkWorking("acos(0.5) = 60") ?? "", /write ° after it/);
  assert.match(checkWorking("(1, 2) + (3, 4) = (4, 5)") ?? "", /entry 2/);
  assert.match(checkWorking("x = 3") ?? "", /works nothing out/);
  assert.match(checkWorking("log(8) = 3") ?? "", /ln, log2 or log10/);
  assert.match(checkWorking("sorted([3, 1])[0] = 1") ?? "", /cannot evaluate/);
  assert.match(checkWorking("C(5, 2) = 10") ?? "", /cannot evaluate .*comb/);
  assert.equal(evaluate("-3^2"), -9);
  assert.equal(evaluate("(1, 2)"), null);
});

test("a note may say more than its sources: sentences with no anchor need no claim", async () => {
  const w = await world();
  try {
    const base = goodNote();
    const roomy = written({
      body: base.body.replace(
        "**Traps.**",
        "Think of looking a word up in a dictionary: you open it near the middle and pick a side. This is the writer's own picture, and no source says it.\n\n**Traps.**",
      ),
    });
    assert.deepEqual(writerProblems(roomy, w.writerCtx), []);
    assert.equal(sentenceOf(roomy.body, "c3"), "A million items need at most about twenty steps.");
    assert.equal(sentenceOf(roomy.body, "c9"), "");
  } finally {
    w.study.dispose();
  }
});

test("a claim is cited, or disputed when the writer marks it", async () => {
  const w = await world();
  try {
    const base = goodNote();
    const marked = written({ claims: base.claims.map((c) => (c.id === "c3" ? { ...c, disputed: true } : c)) as WrittenNote["claims"] });
    const shape = writerShape(w.writerCtx);
    assert.ok(checkOutput(shape, marked).ok, "the output shape takes a disputed flag");
    const { claims, problems } = buildClaims(marked, w.sources);
    assert.deepEqual(problems, []);
    assert.deepEqual(claims.map((c) => [c.id, c.status]), [["c1", "cited"], ["c2", "cited"], ["c3", "disputed"], ["c4", "cited"]]);
  } finally {
    w.study.dispose();
  }
});

test("a quote from a source the course does not write notes from is refused, even when its words are right", async () => {
  const w = await world();
  try {
    const good = written();
    const quoted = [...new Set(good.claims.flatMap((c) => (c.basis.kind === "quote" ? [c.basis.source] : [])))];
    assert.deepEqual(writerProblems(good, { ...w.writerCtx, mayCite: () => true }), []);
    // The course marks the source as solutions or as not used: the note may not rest on it.
    const refused = writerProblems(good, { ...w.writerCtx, mayCite: (source) => !quoted.includes(source.id) });
    assert.match(refused.join(" | "), new RegExp(`quotes the source "${quoted[0]}", which this course does not write notes from: it is marked as solutions, as a marking guide or as not used\. Rest the claim on another source\.`));
  } finally {
    w.study.dispose();
  }
});

test("a passage from a source that was never saved is sent back once; after that code drops it instead of failing the plan", async () => {
  const w = await world();
  try {
    const bad = withConcept(planFor(), "hash-map", { passages: [{ source: "web-09", startsWith: "Words that are not on the page", about: "a missing passage" }] });
    const shape = planShape(w.planCtx);
    const first = checkOutput(shape, bad);
    assert.ok(!first.ok);
    assert.match(first.problems.join(" "), /"web-09", which has not been saved/);
    const second = checkOutput(shape, bad);
    assert.ok(second.ok, "the rewrite is lenient about passages");
    const pruned = withoutLostPassages(second.value as CoursePlan, w.sources);
    assert.deepEqual(pruned.sections[0]?.concepts[0]?.passages, []);
    assert.equal(pruned.sections[0]?.concepts[1]?.passages.length, 1, "passages from saved sources stay");
    // A problem that is not about a passage stays a problem on the rewrite too.
    const loop = checkOutput(planShape(w.planCtx), withConcept(bad, "binary-search", { prerequisites: ["two-pointers"] }));
    assert.ok(!loop.ok);
    const again = checkOutput(planShape(w.planCtx), withConcept(bad, "binary-search", { prerequisites: ["two-pointers"] }));
    assert.ok(!again.ok);
  } finally {
    w.study.dispose();
  }
});

test("the formats the planner and the note writer are given hold no size they could aim for: no maximum length or count anywhere", () => {
  for (const [name, schema] of Object.entries({ planSchema, importedPlanSchema, taughtMoreSchema, refinedTaughtSchema, refinedImportedSchema, writtenNoteSchema })) {
    const json = JSON.stringify(z.toJSONSchema(schema, { unrepresentable: "any" }));
    assert.doesNotMatch(json, /maxLength|maxItems/, name);
  }
});

test("the plan's size guards are code's alone: far above real plans, and a runaway answer is refused", async () => {
  const w = await world();
  try {
    const plan = planFor();
    const key = plan.sections[0]!.concepts[0]!.key;
    const terms = (n: number) => Array.from({ length: n }, (_, i) => `term ${i}`);

    // Long text and many terms are accepted when they are not runaway.
    assert.deepEqual(planProblems(withConcept(plan, key, { idea: "x".repeat(PLAN_TEXT_GUARD), terms: terms(TERMS_GUARD) }), w.planCtx), []);

    // A runaway answer is refused by code, and the problem says where.
    assert.match(planProblems(withConcept(plan, key, { idea: "x".repeat(PLAN_TEXT_GUARD + 1) }), w.planCtx).join("\n"), /sections\.0\.concepts\.0\.idea: 6001 characters is far longer/);
    assert.match(planProblems(withConcept(plan, key, { terms: terms(TERMS_GUARD + 1) }), w.planCtx).join("\n"), /terms: 21 entries is far more/);
    const refs = Array.from({ length: REFERENCES_GUARD + 1 }, (_, i) => ({ title: `Syllabus ${i}`, url: `https://example.com/${i}` }));
    assert.match(planRunawayProblems({ whatChanged: "Added two concepts.", newReferences: refs }).join("\n"), /newReferences: 51 entries is far more/);
    assert.match(planRunawayProblems({ whatChanged: "x".repeat(PLAN_TEXT_GUARD + 1) }).join("\n"), /whatChanged: 6001 characters/);
  } finally {
    w.study.dispose();
  }
});

test("the note's size guards are code's alone: far above real notes, and a runaway answer is refused", () => {
  const note = written();
  assert.deepEqual(noteRunawayProblems(note), []);
  const long = written({ body: note.body + "y".repeat(NOTE_BODY_GUARD - note.body.length), terms: Array.from({ length: NOTE_TERMS_GUARD }, (_, i) => `term ${i}`) });
  assert.deepEqual(noteRunawayProblems(long), [], "a note at its guards passes");

  assert.match(noteRunawayProblems(written({ body: note.body + "y".repeat(NOTE_BODY_GUARD) })).join("\n"), /text runs to \d+ characters, which looks like a runaway answer/);
  assert.match(noteRunawayProblems(written({ terms: Array.from({ length: NOTE_TERMS_GUARD + 1 }, (_, i) => `term ${i}`) })).join("\n"), /21 key terms/);
  const quoted = note.claims.find((c) => c.basis.kind === "quote")!;
  const runawayQuote = { ...quoted, basis: { ...quoted.basis, quote: "q".repeat(NOTE_TEXT_GUARD + 1) } };
  assert.match(noteRunawayProblems(written({ claims: note.claims.map((c) => (c === quoted ? runawayQuote : c)) })).join("\n"), new RegExp(`claim ${quoted.id}'s quote runs to 6001 characters`));
});

test("the note writer reads each earlier note in full, and once", () => {
  const input = (over: Partial<WriterInput>): WriterInput => ({
    learner: { subjects: [], aboutMe: "" } as unknown as WriterInput["learner"],
    goals: [], subjectName: "Coding", noteId: "cd-09", title: "Insertion sort", idea: "It grows a sorted part.", terms: ["insertion sort"], kind: "idea", keyInsight: null, depth: "Apply", depthReason: "It is used.",
    prerequisites: [], kindOf: null, passages: [], setsUp: [], buildsOn: [], linkable: [], origin: "plan", ownPages: [], leftOut: [], chosen: [], ...over,
  });
  const long = `First paragraph. ${"word ".repeat(200)}\n\n**Example.** Sort [3, 1, 2].\n\n**Traps.**\n- Starting at 1. Correction: start at 0.`;
  const times = (prompt: string): number => prompt.split("Correction: start at 0.").length - 1;
  const array = { id: "cd-01", title: "Array", text: long };

  const asPrerequisite = writerPrompt(input({ prerequisites: [array] }));
  assert.match(asPrerequisite, /- cd-01 "Array":\n  > First paragraph\./);
  assert.match(asPrerequisite, /  > \*\*Example\.\*\* Sort \[3, 1, 2\]\./);
  assert.equal(times(asPrerequisite), 1);

  // The general idea a note is a kind of is read too; a note named in two places is given once.
  assert.equal(times(writerPrompt(input({ kindOf: array }))), 1);
  const link = { earlierId: "cd-01", earlierTitle: "Array", detail: "indexes from 0", text: long };
  assert.equal(times(writerPrompt(input({ buildsOn: [link] }))), 1);
  const everywhere = writerPrompt(input({ prerequisites: [array], kindOf: array, buildsOn: [link] }));
  assert.equal(times(everywhere), 1);
  assert.match(everywhere, /This is a kind of: cd-01 "Array"/);
  assert.match(everywhere, /from cd-01 "Array": indexes from 0/);
});
