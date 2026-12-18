import { test } from "node:test";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import {
  buildLesson,
  checkLesson,
  citationFor,
  CITED_CLAIMS_GUARD,
  EXAMPLE_STEPS_GUARD,
  LESSON_BLOCKS_GUARD,
  lessonSchema,
  ORDER_PIECES_GUARD,
  TEXT_GUARD,
  type LessonContext,
  type TeacherLesson,
} from "../src/core/teach/lesson-shape.ts";
import { teachingOrder } from "../src/core/teach/order.ts";
import { lessonPrompt } from "../src/core/teach/prompt.ts";
import {
  allAnswered,
  gradeResponse,
  isResponseFor,
  isSettled,
  mergeAnswer,
  MOST_TRIES,
  questionsOf,
  triedSoFar,
  visibleBlockCount,
  type Answers,
  type Lesson,
  type Question,
  type Response,
  type SavedAnswer,
} from "../src/shared/lesson.ts";
import { BODIES, SOURCE_TEXT, goodLesson, noteContext } from "./helpers/lesson-fixtures.ts";

const cd05 = noteContext("cd-05", "Binary search", { prerequisites: ["cd-01"] });
const cd01 = noteContext("cd-01", "Array");
const ctx: LessonContext = {
  concept: cd05,
  notes: new Map([
    ["cd-05", cd05],
    ["cd-01", cd01],
  ]),
  readSource: (id) => (id === "web-01" ? SOURCE_TEXT : null),
};

const note = (claim: string, noteId = "cd-05") => ({ type: "note" as const, refs: [{ note: noteId, claim }] });

/** The lesson with its first block replaced. */
const withFirst = (block: TeacherLesson["blocks"][number]): TeacherLesson => {
  const lesson = goodLesson();
  return { ...lesson, blocks: [block, ...lesson.blocks.slice(1)] };
};

// ---- The Learn list's order ---------------------------------------------------------

test("teaching order: prerequisites come first, then by id; a prerequisite outside the list holds nothing back", () => {
  const order = teachingOrder([
    { id: "cd-02", prerequisites: ["cd-09"] },
    { id: "cd-09", prerequisites: ["cd-05"] },
    { id: "cd-05", prerequisites: [] },
    { id: "cd-07", prerequisites: ["cd-99"] },
  ]);
  assert.deepEqual(order, ["cd-05", "cd-07", "cd-09", "cd-02"]);
});

test("teaching order follows the plans' ranks, taking subjects in turn, but never before a waiting prerequisite", () => {
  const ranks = new Map([["cd-01", 0], ["sd-01", 1], ["cd-02", 2], ["sd-02", 3]]);
  const order = teachingOrder(
    [
      { id: "sd-02", prerequisites: [] },
      { id: "cd-02", prerequisites: ["sd-02"] },
      { id: "sd-01", prerequisites: [] },
      { id: "cd-01", prerequisites: [] },
      { id: "cd-09", prerequisites: [] },
    ],
    ranks,
  );
  assert.deepEqual(order, ["cd-01", "sd-01", "sd-02", "cd-02", "cd-09"]);
});

test("teaching order keeps notes that prerequisite each other in a loop, last, by id", () => {
  const order = teachingOrder([
    { id: "cd-03", prerequisites: ["cd-04"] },
    { id: "cd-04", prerequisites: ["cd-03"] },
    { id: "cd-01", prerequisites: [] },
  ]);
  assert.deepEqual(order, ["cd-01", "cd-03", "cd-04"]);
});

// ---- The Teacher sees only usable claims ----------------------------------------------

test("the Teacher's request shows each usable claim's anchor and leaves out the claims that failed", () => {
  const prompt = lessonPrompt(ctx, { aboutMe: "A student of computer science.", goal: "Pass the interview in March." });
  assert.match(prompt, /Binary search finds a value in a sorted array\.⟦c1⟧/);
  assert.match(prompt, /halves the range\.⟦c2⟧/);
  // c3 failed its check and c4 rests on it: neither may reach the Teacher, and neither may be named as citable.
  assert.doesNotMatch(prompt, /always the fastest search/);
  assert.doesNotMatch(prompt, /So it takes few steps/);
  assert.match(prompt, /Claims you may cite from this note: c1 \(quote\), c2 \(quote\), c5 \(computed\)\./);
  assert.match(prompt, /A student of computer science\./);
  assert.match(prompt, /Pass the interview in March\./);
});

test("with no About me or goal yet, the request says so and asks for no goal line", () => {
  const prompt = lessonPrompt(ctx, { aboutMe: "", goal: "" });
  assert.match(prompt, /has not written it yet/);
  assert.match(prompt, /leave goalLine empty/);
});

// ---- The lesson check ------------------------------------------------------------------

test("a good lesson passes the schema and every check", () => {
  assert.equal(lessonSchema.safeParse(goodLesson()).success, true);
  assert.deepEqual(checkLesson(goodLesson(), ctx), []);
});

test("a line citing a claim that failed its check is refused, and so is one resting on such a claim", () => {
  const disputed = checkLesson(withFirst({ kind: "text", text: "It is always the fastest.", source: note("c3") }), ctx);
  assert.equal(disputed.length, 1);
  assert.match(disputed[0] as string, /blocks\.0\.source: claim c3 of note cd-05 is not usable/);
  const resting = checkLesson(withFirst({ kind: "text", text: "So it takes few steps.", source: note("c4") }), ctx);
  assert.match(resting[0] as string, /claim c4 of note cd-05 is not usable/);
});

test("a citation of a claim or a note that does not exist is refused", () => {
  assert.match(checkLesson(withFirst({ kind: "text", text: "x", source: note("c9") }), ctx)[0] as string, /claim c9 does not exist in note cd-05/);
  assert.match(checkLesson(withFirst({ kind: "text", text: "x", source: note("c1", "cd-77") }), ctx)[0] as string, /note cd-77 is not one of the notes you were given/);
});

test("a claim of a prerequisite may be cited", () => {
  assert.deepEqual(checkLesson(withFirst({ kind: "text", text: "An array keeps items in a row.", source: note("c1", "cd-01") }), ctx), []);
});

test("an excerpt needs a usable claim with a quote", () => {
  const computed = checkLesson(withFirst({ kind: "excerpt", note: "cd-05", claim: "c5" }), ctx);
  assert.match(computed.join("\n"), /claim c5 of note cd-05 has no quoted passage/);
  const unusable = checkLesson(withFirst({ kind: "excerpt", note: "cd-05", claim: "c3" }), ctx);
  assert.match(unusable.join("\n"), /not usable/);
});

test("the first block that is not a heading must be text, and the lesson needs 2 to 7 questions", () => {
  const lesson = goodLesson();
  const question = lesson.blocks.find((b) => b.kind === "question") as TeacherLesson["blocks"][number];
  assert.match(checkLesson({ ...lesson, blocks: [question, ...lesson.blocks] }, ctx).join("\n"), /the first block that is not a heading must be text/);
  const noQuestions = { ...lesson, blocks: lesson.blocks.filter((b) => b.kind !== "question") };
  assert.match(checkLesson(noQuestions, ctx).join("\n"), /has no question; it needs 2 to 7 questions/);
  const questions = lesson.blocks.filter((b) => b.kind === "question");
  const text = lesson.blocks[0] as TeacherLesson["blocks"][number];
  const oneQuestion = { ...lesson, blocks: [text, questions[0] as TeacherLesson["blocks"][number]] };
  assert.match(checkLesson(oneQuestion, ctx).join("\n"), /has one question; it needs 2 to 7 questions/);
  const two = { ...lesson, blocks: [text, ...questions.slice(0, 2)] };
  assert.doesNotMatch(checkLesson(two, ctx).join("\n"), /questions/);
});

test("a lesson may ask 7 questions with a text block before each, and 8 is too many", () => {
  const lesson = goodLesson();
  const questions = lesson.blocks.filter((b) => b.kind === "question");
  const text = lesson.blocks[0] as TeacherLesson["blocks"][number];
  const ask = (n: number): TeacherLesson => ({
    ...lesson,
    blocks: Array.from({ length: n }, (_, i) => [text, questions[i % questions.length] as TeacherLesson["blocks"][number]]).flat(),
  });
  assert.equal(ask(7).blocks.length, 14);
  assert.deepEqual(checkLesson(ask(7), ctx), []);
  assert.equal(lessonSchema.safeParse(ask(7)).success, true, "14 blocks fit the schema");
  assert.match(checkLesson(ask(8), ctx).join("\n"), /8 questions is too many; a lesson asks 2 to 7/);
});

test("a question's answer key must be well formed: one right option, no two options that look the same", () => {
  const lesson = goodLesson();
  const question = lesson.blocks.find((b) => b.kind === "question" && b.answer.format === "pick");
  assert.ok(question !== undefined && question.kind === "question" && question.answer.format === "pick");
  const options = question.answer.options;

  const twoKeys = { ...question, answer: { format: "pick" as const, options: options.map((o) => ({ ...o, right: true })) } };
  assert.match(checkLesson({ ...lesson, blocks: [lesson.blocks[0] as never, twoKeys] }, ctx).join("\n"), /exactly one right option, found 3/);

  const [first, second] = options as [(typeof options)[number], (typeof options)[number]];
  const same = { ...question, answer: { format: "pick" as const, options: [first, { ...second, text: "  IT is sorted. " }] } };
  assert.match(checkLesson({ ...lesson, blocks: [lesson.blocks[0] as never, same] }, ctx).join("\n"), /two options look the same/);

  const noneIn = {
    ...question,
    answer: { format: "select_all" as const, items: ["a", "b", "c"].map((t) => ({ text: t, in: false, why: "no" })) },
  };
  assert.match(checkLesson({ ...lesson, blocks: [lesson.blocks[0] as never, noneIn] }, ctx).join("\n"), /at least one item that is in/);
});

test("an answer key never comes from beyond the notes", () => {
  const lesson = goodLesson();
  const index = lesson.blocks.findIndex((b) => b.kind === "question");
  const question = lesson.blocks[index] as Extract<TeacherLesson["blocks"][number], { kind: "question" }>;
  const blocks = lesson.blocks.map((b, i) => (i === index ? { ...question, source: { type: "beyond" as const } } : b));
  assert.match(checkLesson({ ...lesson, blocks }, ctx).join("\n"), /never from "beyond the notes"/);
});

test("an answer key may rest on the note's own words, but only a note in the lesson's context", () => {
  const lesson = goodLesson();
  const index = lesson.blocks.findIndex((b) => b.kind === "question");
  const question = lesson.blocks[index] as Extract<TeacherLesson["blocks"][number], { kind: "question" }>;
  const keyedBy = (note: string): TeacherLesson => ({
    ...lesson,
    blocks: lesson.blocks.map((b, i) => (i === index ? { ...question, source: { type: "note-text" as const, note } } : b)),
  });
  assert.deepEqual(checkLesson(keyedBy("cd-05"), ctx), []);
  assert.deepEqual(checkLesson(keyedBy("cd-01"), ctx), []);
  assert.match(checkLesson(keyedBy("cd-99"), ctx).join(" "), /note cd-99 is not one of the notes you were given/);
  assert.deepEqual(questionsOf(buildLesson(keyedBy("cd-05"), ctx))[0]?.source, { type: "note-text", note: "cd-05" });
});

test("a line may be marked as beyond the notes, or computed", () => {
  const lesson = goodLesson();
  const blocks = [
    { kind: "text" as const, text: "A fact from outside.", source: { type: "beyond" as const } },
    { kind: "text" as const, text: "A sum.", source: { type: "computed" as const, how: "2 + 2" } },
    ...lesson.blocks.slice(1),
  ];
  assert.deepEqual(checkLesson({ ...lesson, blocks }, ctx), []);
});

// ---- Headings and roles ------------------------------------------------------------------

type TeacherBlock = TeacherLesson["blocks"][number];
const heading = (text: string): TeacherBlock => ({ kind: "heading", text });
const roleText = (role: string, text = "A role block.", title?: string): TeacherBlock => ({ kind: "text", text, role, ...(title === undefined ? {} : { title }), source: note("c1") }) as TeacherBlock;

/** The good lesson with headings, every role and a recap added around its blocks. */
function structuredLesson(): TeacherLesson {
  const lesson = goodLesson();
  const [first, ...rest] = lesson.blocks as [TeacherBlock, ...TeacherBlock[]];
  return {
    ...lesson,
    blocks: [
      heading("What binary search does"),
      first,
      roleText("key", "Each look throws half of the range away."),
      roleText("definition", "A **sorted** array keeps its items in order."),
      heading("Where people go wrong"),
      roleText("mistake", "Searching an unsorted array. The middle item then says nothing about the halves."),
      ...rest,
      roleText("recap", "- Look in the middle.\n- Throw half away."),
    ],
  };
}

test("a lesson with headings, every role and a recap passes the schema and every check", () => {
  const lesson = structuredLesson();
  assert.equal(lessonSchema.safeParse(lesson).success, true);
  assert.deepEqual(checkLesson(lesson, ctx), []);
});

test("a lesson with no headings, no roles and no recap is still accepted", () => {
  assert.equal(goodLesson().blocks.some((b) => b.kind === "heading" || (b.kind === "text" && b.role !== undefined)), false);
  assert.deepEqual(checkLesson(goodLesson(), ctx), []);
});

test("an unknown role is refused by the schema, like any other format error", () => {
  assert.equal(lessonSchema.safeParse(withFirst(roleText("hint"))).success, false);
  for (const role of ["key", "definition", "tip", "mistake", "recap"]) assert.equal(lessonSchema.safeParse(withFirst(roleText(role))).success, true, role);
});

test("a heading has level 1 or 2, a role block may have a title, and an example step may have a title", () => {
  const withLevel = (level: number): TeacherBlock => ({ kind: "heading", text: "A case", level }) as TeacherBlock;
  assert.equal(lessonSchema.safeParse(withFirst(withLevel(2))).success, true);
  assert.equal(lessonSchema.safeParse(withFirst(withLevel(1))).success, true);
  assert.equal(lessonSchema.safeParse(withFirst(withLevel(3))).success, false);
  assert.equal(lessonSchema.safeParse(withFirst(roleText("tip", "Say it out loud.", "Before you code"))).success, true);
  assert.equal(lessonSchema.safeParse(withFirst(roleText("tip", "Say it out loud.", "  "))).success, false, "a title must have words");
});

test("a title is plain text and belongs to a block with a role; so is an example step title", () => {
  const lesson = goodLesson();
  const first = lesson.blocks[0] as TeacherBlock;
  const withBlock = (b: TeacherBlock): TeacherLesson => ({ ...lesson, blocks: [b, ...lesson.blocks.slice(1)] });
  assert.deepEqual(checkLesson(withBlock(roleText("mistake", "Wrong.", "Sorting after searching")), ctx), []);
  for (const bad of ["**Sorting** first", "The ==term==", "Cost is $n$", "- Sorting"]) {
    assert.match(checkLesson(withBlock(roleText("mistake", "Wrong.", bad)), ctx).join("\n"), /blocks\.0\.title: a title is plain text with no Markdown/, bad);
  }
  assert.match(checkLesson(withBlock({ ...first, title: "No role here" } as TeacherBlock), ctx).join("\n"), /blocks\.0\.title: only a block with a role has a title/);

  const example = lesson.blocks[1] as Extract<TeacherBlock, { kind: "example" }>;
  const steps = (title: string): TeacherLesson => ({ ...lesson, blocks: [first, { ...example, steps: [{ ...example.steps[0]!, title }, example.steps[1]!] }, ...lesson.blocks.slice(2)] });
  assert.deepEqual(checkLesson(steps("Solve it by hand"), ctx), []);
  assert.match(checkLesson(steps("**Solve** it"), ctx).join("\n"), /blocks\.1\.steps\.0\.title: a title is plain text with no Markdown/);
});

test("a heading must have text, and the text must be plain", () => {
  assert.equal(lessonSchema.safeParse(withFirst(heading("   "))).success, false);
  const lesson = structuredLesson();
  const swap = (text: string): TeacherLesson => ({ ...lesson, blocks: [heading(text), ...lesson.blocks.slice(1)] });
  assert.deepEqual(checkLesson(swap("Why halving works"), ctx), []);
  assert.deepEqual(checkLesson(swap("Why binary_search is fast"), ctx), []);
  for (const bad of ["**Why** halving works", "Why `mid` works", "# Why halving works", "The cost is $n$", "- Why halving", "1. Why halving", "See [the rule](x)", "_Why_ halving works"]) {
    assert.match(checkLesson(swap(bad), ctx).join("\n"), /blocks\.0: a heading is plain text with no Markdown/, bad);
  }
});

test("headings may open the lesson, but a question may not come right after them", () => {
  const lesson = goodLesson();
  const question = lesson.blocks.find((b) => b.kind === "question") as TeacherBlock;
  assert.match(checkLesson({ ...lesson, blocks: [heading("Start"), question, ...lesson.blocks] }, ctx).join("\n"), /blocks\.1: the first block that is not a heading must be text/);
});

test("a long lesson with headings passes, and only a runaway answer past the guard is refused", () => {
  const lesson = goodLesson();
  const text = lesson.blocks[0] as TeacherBlock;
  const question = lesson.blocks.find((b) => b.kind === "question") as TeacherBlock;
  // 14 blocks (7 questions with a text block before each) and a heading before every pair: 21 blocks in all.
  const blocks = Array.from({ length: 7 }, () => [heading("A part"), text, question]).flat();
  assert.deepEqual(checkLesson({ ...lesson, blocks }, ctx), []);
  assert.deepEqual(checkLesson({ ...lesson, blocks: [...blocks, text, text, text] }, ctx), []);
  const runaway = [...blocks, ...Array.from({ length: LESSON_BLOCKS_GUARD - blocks.length + 1 }, () => text)];
  assert.match(checkLesson({ ...lesson, blocks: runaway }, ctx).join("\n"), /61 blocks is far more than any lesson needs/);
});

test("the format the Teacher is given holds no size it could aim for: no maximum length or count anywhere", () => {
  const json = JSON.stringify(z.toJSONSchema(lessonSchema, { unrepresentable: "any" }));
  assert.doesNotMatch(json, /maxLength|maxItems/);
});

test("size guards are code's alone: far above real lessons, and a choice question may have any number of options", () => {
  const lesson = goodLesson();
  const first = lesson.blocks[0] as Extract<TeacherBlock, { kind: "text" }>;
  const withBlock = (b: TeacherBlock): TeacherLesson => ({ ...lesson, blocks: [first, b, ...lesson.blocks.slice(1)] });

  // Long text, long examples and many options are accepted when they are not runaway.
  assert.deepEqual(checkLesson(withBlock({ ...first, text: "x".repeat(TEXT_GUARD) }), ctx), []);
  const example = lesson.blocks[1] as Extract<TeacherBlock, { kind: "example" }>;
  const steps = (n: number) => Array.from({ length: n }, () => example.steps[0]!);
  assert.deepEqual(checkLesson(withBlock({ ...example, steps: steps(EXAMPLE_STEPS_GUARD) }), ctx), []);
  const question = lesson.blocks.find((b) => b.kind === "question" && b.answer.format === "pick") as Extract<TeacherBlock, { kind: "question" }>;
  const options = Array.from({ length: 12 }, (_, i) => ({ text: `Option ${i}`, right: i === 0, feedback: "Why." }));
  const twelve = { ...question, answer: { format: "pick" as const, options } };
  assert.equal(lessonSchema.safeParse(withBlock(twelve)).success, true);
  assert.deepEqual(checkLesson(withBlock(twelve), ctx), []);

  // A runaway answer is refused by code.
  assert.match(checkLesson(withBlock({ ...first, text: "x".repeat(TEXT_GUARD + 1) }), ctx).join("\n"), /blocks\.1\.text: 6001 characters is far longer/);
  assert.match(checkLesson(withBlock({ ...example, steps: steps(EXAMPLE_STEPS_GUARD + 1) }), ctx).join("\n"), new RegExp(`${EXAMPLE_STEPS_GUARD + 1} steps is far more`));
  const refs = Array.from({ length: CITED_CLAIMS_GUARD + 1 }, () => ({ note: "cd-05", claim: "c1" }));
  assert.match(checkLesson(withBlock({ ...first, source: { type: "note", refs } }), ctx).join("\n"), /21 cited claims is far more/);
  const pieces = Array.from({ length: ORDER_PIECES_GUARD + 1 }, (_, i) => `Piece ${i}`);
  const order = { ...question, answer: { format: "order" as const, steps: pieces, feedback: { right: "Yes.", wrong: "No." } } };
  assert.match(checkLesson(withBlock(order), ctx).join("\n"), new RegExp(`${ORDER_PIECES_GUARD + 1} pieces is far more`));
  assert.match(checkLesson({ ...lesson, win: "x".repeat(TEXT_GUARD + 1) } as TeacherLesson, ctx).join("\n"), /^win: 6001 characters/m);
});

test("the built lesson keeps sub-heading levels, box titles and step titles, and the titles of notes cited by their own words", () => {
  const lesson = goodLesson();
  const [first, example, ...rest] = lesson.blocks as [TeacherBlock, Extract<TeacherBlock, { kind: "example" }>, ...TeacherBlock[]];
  const own = { type: "note-text" as const, note: "cd-05" };
  const built = buildLesson(
    {
      ...lesson,
      blocks: [
        { kind: "heading", text: "A part" },
        { kind: "heading", text: "A case", level: 2 },
        { kind: "heading", text: "Level one stated", level: 1 },
        { ...first, role: "tip", title: " Before you code ", source: own } as TeacherBlock,
        { ...example, steps: [{ ...example.steps[0]!, title: "Solve it by hand" }, example.steps[1]!] },
        ...rest,
      ],
    },
    ctx,
  );
  assert.deepEqual(built.blocks.slice(0, 3), [{ kind: "heading", text: "A part" }, { kind: "heading", text: "A case", level: 2 }, { kind: "heading", text: "Level one stated" }]);
  const tip = built.blocks[3];
  assert.ok(tip?.kind === "text" && tip.role === "tip" && tip.title === "Before you code");
  const steps = built.blocks[4];
  assert.ok(steps?.kind === "example" && steps.steps[0]?.title === "Solve it by hand" && !("title" in (steps.steps[1] as object)));
  assert.deepEqual(built.noteTitles, { "cd-05": "Binary search" });
  assert.equal("noteTitles" in buildLesson(goodLesson(), ctx), false, "a lesson that cites no note by its own words keeps no titles");
});

test("a claim from a saved source keeps the source's title for the Sources list", () => {
  const built = buildLesson(goodLesson(), { ...ctx, sourceTitles: { "web-01": "  Searching (sample)  " } });
  assert.equal(Object.values(built.citations)[0]?.quote?.sourceTitle, "Searching (sample)");
  assert.equal(Object.values(buildLesson(goodLesson(), ctx).citations)[0]?.quote?.sourceTitle, undefined);
});

test("a quoted claim keeps its source's address and kind, where the quote starts, and whether it was found", () => {
  const facts = { sourceUrls: { "web-01": "https://example.org/search" }, sourceNames: { "web-01": { short: "Example", kind: "web" as const } } };
  const quote = citationFor({ note: "cd-05", claim: "c2" }, { ...ctx, ...facts }).quote;
  assert.equal(quote?.url, "https://example.org/search");
  assert.equal(quote?.kind, "web");
  assert.equal(quote?.found, true);
  assert.equal(quote?.at, SOURCE_TEXT.indexOf("Each step halves the range."));
  const unsaved = citationFor({ note: "cd-05", claim: "c2" }, { ...ctx, readSource: () => null }).quote;
  assert.equal(unsaved?.found, false);
  assert.equal(unsaved?.at, undefined);
  assert.equal(unsaved?.url, undefined, "a source with no address keeps none");
});

test("a quote a PDF repeats is placed on the page the claim names", () => {
  const pdf = "Intro.\n\f\nThe rule holds.\n\f\nAgain: The rule holds.";
  const claims = { claims: [{ id: "c1", basis: { kind: "quote" as const, source: "pdf-01", quote: "The rule holds.", page: 3 }, status: "cited" as const }] };
  const note = noteContext("ab-01", "Rule", { body: "The rule holds.⟦c1⟧", claims, sources: [{ id: "pdf-01", kind: "yours" }] });
  const quote = citationFor({ note: "ab-01", claim: "c1" }, { concept: note, notes: new Map([["ab-01", note]]), readSource: () => pdf }).quote;
  assert.equal(quote?.at, pdf.lastIndexOf("The rule holds."));
  assert.equal(quote?.page, 3);
});

test("a reasoned claim keeps the sentences of the claims it follows from", () => {
  const claims = {
    claims: [
      { id: "c1", basis: { kind: "quote" as const, source: "web-01", quote: "Each step halves the range." }, status: "cited" as const },
      { id: "c2", basis: { kind: "reasoned" as const, from: ["c1", "c9"] }, status: "cited" as const },
    ],
  };
  const note = noteContext("cd-07", "Halving", { body: "Each step halves the range.⟦c1⟧ So a big range needs few steps.⟦c2⟧", claims });
  const cited = citationFor({ note: "cd-07", claim: "c2" }, { ...ctx, notes: new Map([["cd-07", note]]) });
  assert.equal(cited.basis, "reasoned");
  assert.deepEqual(cited.premises, [{ claim: "c1", sentence: "Each step halves the range." }], "a premise the note no longer states is left out");
});

test("a line resting on the note's own words keeps them only when the note holds them", () => {
  const unanchored = noteContext("cd-05", "Binary search", {
    prerequisites: ["cd-01"],
    body: `${BODIES["cd-05"]} Think of looking up a word in a dictionary.`,
  });
  const own = { ...ctx, concept: unanchored, notes: new Map([["cd-05", unanchored], ["cd-01", cd01]]) };
  const lesson = goodLesson();
  const withWords = (words: string): TeacherLesson => ({
    ...lesson,
    blocks: lesson.blocks.map((b, i) => (i === 0 && b.kind === "text" ? { ...b, source: { type: "note-text" as const, note: "cd-05", words } } : b)),
  });
  const first = (l: Lesson) => (l.blocks[0] as Extract<Lesson["blocks"][number], { kind: "text" }>).source;
  assert.deepEqual(first(buildLesson(withWords("  Think of looking up a word  in a dictionary. "), own)), {
    type: "note-text",
    note: "cd-05",
    words: "Think of looking up a word  in a dictionary.",
  });
  assert.deepEqual(first(buildLesson(withWords("Think of a phone book."), own)), { type: "note-text", note: "cd-05" }, "words the note does not hold are dropped");
});

test("the built lesson keeps headings and roles, and a block with no role gets none", () => {
  const built = buildLesson(structuredLesson(), ctx);
  assert.deepEqual(built.blocks[0], { kind: "heading", text: "What binary search does" });
  const roles = built.blocks.flatMap((b) => (b.kind === "text" ? [b.role] : []));
  assert.deepEqual(roles, [undefined, "key", "definition", "mistake", "recap"]);
  const plain = buildLesson(goodLesson(), ctx).blocks[0];
  assert.ok(plain?.kind === "text" && !("role" in plain));
});

// ---- The lesson as shown -----------------------------------------------------------------

test("the built lesson keeps every option, shuffles the key from the Teacher's first place, and does not hand over the order", () => {
  const lesson = buildLesson(goodLesson(), ctx);
  const [pick, select, order] = questionsOf(lesson);
  assert.deepEqual(
    questionsOf(lesson).map((q) => q.id),
    ["q1", "q2", "q3"],
  );
  assert.ok(pick?.body.format === "pick" && select?.body.format === "select_all" && order?.body.format === "order");
  assert.deepEqual(pick.body.options.map((o) => o.text).sort(), ["It has an even length", "It has no repeated items", "It is sorted"]);
  assert.equal(pick.body.options.filter((o) => o.right).length, 1);
  assert.deepEqual(select.body.items.map((i) => i.in).sort(), [false, true, true]);
  assert.deepEqual(order.body.key, ["p1", "p2", "p3"]);
  assert.deepEqual(order.body.pieces.map((p) => p.id).sort(), ["p1", "p2", "p3"]);
  assert.notDeepEqual(
    order.body.pieces.map((p) => p.id),
    order.body.key,
  );
  // The same lesson shuffles the same way every time.
  assert.deepEqual(buildLesson(goodLesson(), ctx), lesson);
});

test("each cited claim gets its mark and its passage, from the saved source", () => {
  const lesson = buildLesson(goodLesson(), ctx);
  const c2 = lesson.citations["cd-05#c2"];
  assert.ok(c2 !== undefined && c2.basis === "quote" && c2.quote !== undefined);
  assert.equal(c2.mark, "(web: web-01)");
  assert.equal(c2.claimText, "Each step halves the range.");
  assert.equal(c2.quote.text, "Each step halves the range.");
  assert.match(c2.quote.before, /throws away the half that cannot hold it\. $/);
  assert.match(c2.quote.after, /^\n\nAn array keeps its items/);
  const c5 = lesson.citations["cd-05#c5"];
  assert.ok(c5 !== undefined);
  assert.equal(c5.mark, "(computed)");
  assert.equal(c5.detail, "log2(1024) = 10");
  assert.equal(Object.keys(lesson.citations).sort().join(), "cd-05#c1,cd-05#c2,cd-05#c5");
});

test("a quote that moved in the saved source is found by its words; a missing source still shows the quote", () => {
  const shifted = { ...ctx, readSource: () => `Added line at the start.\n${SOURCE_TEXT}` };
  assert.match(buildLesson(goodLesson(), shifted).citations["cd-05#c2"]?.quote?.before ?? "", /half that cannot hold it/);
  const missing = { ...ctx, readSource: () => null };
  const quote = buildLesson(goodLesson(), missing).citations["cd-05#c2"]?.quote;
  assert.equal(quote?.text, "Each step halves the range.");
  assert.equal(quote?.before, "");
});

test("an empty goal line is no goal line", () => {
  assert.equal(buildLesson(goodLesson({ goalLine: "  " }), ctx).goalLine, null);
  assert.equal(buildLesson(goodLesson({ goalLine: "Binary search is a staple of interviews." }), ctx).goalLine, "Binary search is a staple of interviews.");
});

test("a lesson's claim marks name sources as the Library does", () => {
  const named = buildLesson(goodLesson(), { ...ctx, sourceNames: { "web-01": { short: "Python docs", kind: "web" } } });
  const marks = Object.values(named.citations).map((c) => c.mark);
  assert.ok(marks.includes("(web: Python docs)"), marks.join(" "));
  const unnamed = Object.values(buildLesson(goodLesson(), ctx).citations).map((c) => c.mark);
  assert.ok(unnamed.includes("(web: web-01)"), unnamed.join(" "));
});

// ---- Grading ----------------------------------------------------------------------------------

const built: Lesson = buildLesson(goodLesson(), ctx);
const [pickQ, selectQ, orderQ] = questionsOf(built) as [Question, Question, Question];
const optionId = (q: Question, right: boolean): string => {
  assert.equal(q.body.format, "pick");
  return (q.body as Extract<Question["body"], { format: "pick" }>).options.find((o) => o.right === right)?.id as string;
};

test("choose one: the key is right, any other option is a miss", () => {
  assert.deepEqual(gradeResponse(pickQ, { kind: "pick", choice: optionId(pickQ, true) }), { correct: true, idk: false });
  assert.deepEqual(gradeResponse(pickQ, { kind: "pick", choice: optionId(pickQ, false) }), { correct: false, idk: false });
});

test("choose all that apply: exactly the right set passes; extra or missing items fail", () => {
  assert.equal(selectQ.body.format, "select_all");
  const items = (selectQ.body as Extract<Question["body"], { format: "select_all" }>).items;
  const inIds = items.filter((i) => i.in).map((i) => i.id);
  const outId = items.find((i) => !i.in)?.id as string;
  assert.equal(gradeResponse(selectQ, { kind: "select_all", chosen: [...inIds].reverse() }).correct, true);
  assert.equal(gradeResponse(selectQ, { kind: "select_all", chosen: inIds.slice(1) }).correct, false);
  assert.equal(gradeResponse(selectQ, { kind: "select_all", chosen: [...inIds, outId] }).correct, false);
  assert.equal(gradeResponse(selectQ, { kind: "select_all", chosen: [] }).correct, false);
});

test("put in order: only the key's order passes", () => {
  const body = orderQ.body as Extract<Question["body"], { format: "order" }>;
  assert.equal(gradeResponse(orderQ, { kind: "order", order: body.key }).correct, true);
  assert.equal(gradeResponse(orderQ, { kind: "order", order: [...body.key].reverse() }).correct, false);
  assert.equal(gradeResponse(orderQ, { kind: "order", order: body.key.slice(0, 2) }).correct, false);
});

test('"I don\'t know" is a miss, logged apart from a wrong answer, and a response of the wrong kind is a miss', () => {
  assert.deepEqual(gradeResponse(pickQ, { kind: "idk" }), { correct: false, idk: true });
  assert.deepEqual(gradeResponse(pickQ, { kind: "order", order: ["p1"] }), { correct: false, idk: false });
});

test("a saved response must fit its question: unknown options or the wrong format are refused", () => {
  assert.equal(isResponseFor(pickQ, { kind: "pick", choice: optionId(pickQ, true) }), true);
  assert.equal(isResponseFor(pickQ, { kind: "pick", choice: "o99" }), false);
  assert.equal(isResponseFor(pickQ, { kind: "select_all", chosen: [] }), false);
  assert.equal(isResponseFor(pickQ, { kind: "idk" }), true);
  assert.equal(isResponseFor(pickQ, "pick"), false);
  assert.equal(isResponseFor(orderQ, { kind: "order", order: ["p1", "p2"] }), false);
});

// ---- The page stops at each question ---------------------------------------------------------

test("the page shows blocks up to the first unanswered question, and the rest once it is answered", () => {
  const blocks = built.blocks;
  const firstQuestion = blocks.findIndex((b) => b.kind === "question");
  assert.equal(visibleBlockCount(blocks, {}), firstQuestion + 1);
  const answers: Answers = { q1: { kind: "idk" } };
  const secondQuestion = blocks.findIndex((b) => b.kind === "question" && b.question.id === "q2");
  assert.equal(visibleBlockCount(blocks, answers), secondQuestion + 1);
  const all: Answers = { q1: { kind: "idk" }, q2: { kind: "idk" }, q3: { kind: "idk" } };
  assert.equal(visibleBlockCount(blocks, all), blocks.length);
  assert.equal(allAnswered(built, answers), false);
  assert.equal(allAnswered(built, all), true);
});

// ---- Tries (the user, 2026-12-15) ------------------------------------------------------------

const pickRight: Response = { kind: "pick", choice: optionId(pickQ, true) };
const [wrong1, wrong2] = (pickQ.body as Extract<Question["body"], { format: "pick" }>).options.filter((o) => !o.right).map((o): Response => ({ kind: "pick", choice: o.id }));
const orderKey = (orderQ.body as Extract<Question["body"], { format: "order" }>).key;
const orderTry = (...ids: string[]): Response => ({ kind: "order", order: ids });
/** A choose-all question of five items: A and C belong, B, D and E do not. */
const select5: Question = {
  ...selectQ,
  body: { format: "select_all", items: ["A", "B", "C", "D", "E"].map((id) => ({ id, text: `Item ${id}`, in: id === "A" || id === "C", why: `Why ${id}.` })) },
};
const ticks = (...ids: string[]): Response => ({ kind: "select_all", chosen: ids });

test("an answer saved with no list of later tries was the only try: it is done, right or wrong", () => {
  assert.equal(isSettled(pickQ, wrong1 as Response), true);
  assert.equal(isSettled(pickQ, pickRight), true);
  assert.equal(isSettled(pickQ, undefined), false);
});

test("a wrong first try leaves a lesson's question open; a right try, I don't know or the last try ends it", () => {
  assert.equal(MOST_TRIES, 3);
  assert.equal(isSettled(pickQ, { ...(wrong1 as Response), later: [] }), false);
  assert.equal(isSettled(pickQ, { ...(wrong1 as Response), later: [pickRight] }), true);
  assert.equal(isSettled(pickQ, { ...(wrong1 as Response), later: [{ kind: "idk" }] }), true);
  const [a, b, c] = orderKey as [string, string, string];
  assert.equal(isSettled(orderQ, { ...orderTry(c, b, a), later: [orderTry(b, a, c)] }), false);
  assert.equal(isSettled(orderQ, { ...orderTry(c, b, a), later: [orderTry(b, a, c), orderTry(a, c, b)] }), true, "three tries are all");
});

test("choose one: once every wrong option is crossed out only the answer is left, so the question is done", () => {
  assert.equal(isSettled(pickQ, { ...(wrong1 as Response), later: [wrong2 as Response] }), true, "two of three options tried, both wrong");
});

test("choose all that apply: a wrong tick is crossed out, the other ticks are known to belong, and the rest are counted", () => {
  assert.deepEqual(triedSoFar(select5, [ticks("A", "B")]), { ruledOut: new Set(["B"]), belong: new Set(["A"]), missing: 1 });
  assert.equal(isSettled(select5, { ...ticks("A", "B"), later: [] }), false);
  assert.equal(isSettled(select5, { ...ticks("A"), later: [] }), false, "only a missing item: still open");
  assert.equal(isSettled(select5, { ...ticks("A", "B", "C"), later: [] }), true, "crossing out B leaves the answer: done");
  assert.equal(isSettled(select5, { ...ticks("A", "B"), later: [ticks("A", "D")] }), false, "C and E are left, and one of them belongs: open");
  assert.equal(isSettled(select5, { ...ticks("A", "B"), later: [ticks("A", "D", "E")] }), true, "C is the only item left, and one more belongs: done");
});

test("saving: the first try never changes, later tries are added after it, and nothing is added once the question is done", () => {
  const first = { ...(wrong1 as Response), later: [] };
  assert.deepEqual(mergeAnswer(pickQ, undefined, first), first);
  assert.equal(mergeAnswer(pickQ, undefined, { kind: "pick", choice: "o99", later: [] }), undefined, "a wrong shape is dropped");
  assert.deepEqual(mergeAnswer(pickQ, first, { ...pickRight, later: [] }), first, "a different first try never replaces the saved one");
  const second = { ...(wrong1 as Response), later: [pickRight] };
  assert.deepEqual(mergeAnswer(pickQ, first, second), second);
  assert.deepEqual(mergeAnswer(pickQ, second, { ...(wrong1 as Response), later: [pickRight, wrong2 as Response] }), second, "no try after a right one");
  assert.deepEqual(mergeAnswer(pickQ, first, { ...(wrong1 as Response), later: [wrong1 as Response] }), first, "an option already tried cannot be given again");
  const [a, b, c] = orderKey as [string, string, string];
  const three = { ...orderTry(c, b, a), later: [orderTry(b, a, c), orderTry(a, c, b)] };
  assert.deepEqual(mergeAnswer(orderQ, three, { ...three, later: [...three.later, orderTry(a, b, c)] }), three, "never past the last try");
  assert.deepEqual(mergeAnswer(pickQ, wrong1, second), wrong1, "an answer saved as the only try stays as it is");
});

test("only the first try counts: grading a saved answer grades its first try, even when a later try was right", () => {
  const rightLater: SavedAnswer = { ...(wrong1 as Response), later: [pickRight] };
  const rightFirst: SavedAnswer = { ...pickRight, later: [] };
  assert.equal(gradeResponse(pickQ, rightLater).correct, false);
  assert.equal(gradeResponse(pickQ, rightFirst).correct, true);
});

test("the page stops at a question still open after a wrong try, and goes on once it is done", () => {
  const blocks = built.blocks;
  const secondQuestion = blocks.findIndex((b) => b.kind === "question" && b.question.id === "q2");
  const firstQuestion = blocks.findIndex((b) => b.kind === "question");
  assert.equal(visibleBlockCount(blocks, { q1: { ...(wrong1 as Response), later: [] } }), firstQuestion + 1);
  assert.equal(visibleBlockCount(blocks, { q1: { ...(wrong1 as Response), later: [pickRight] } }), secondQuestion + 1);
});

test("a wrong option's hint is kept from the Teacher's answer, and a hint on the key is dropped", () => {
  const lesson = goodLesson();
  const block = lesson.blocks.find((b) => b.kind === "question" && b.answer.format === "pick");
  assert.ok(block?.kind === "question" && block.answer.format === "pick");
  block.answer.options = block.answer.options.map((o) => ({ ...o, hint: `Hint for ${o.text}.` }));
  assert.deepEqual(lessonSchema.safeParse(lesson).success, true);
  const pick = questionsOf(buildLesson(lesson, ctx))[0];
  assert.ok(pick?.body.format === "pick");
  for (const o of pick.body.options) assert.equal(o.hint, o.right ? undefined : `Hint for ${o.text}.`);
});

test("fixtures: the note bodies carry the anchors the claims name", () => {
  for (const [id, body] of Object.entries(BODIES)) assert.match(body, /⟦c1⟧/, id);
});
