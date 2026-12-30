import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import React, { createElement, type ComponentType } from "react";
import { buildLesson } from "../src/core/teach/lesson-shape.ts";
import type { LearnEntry } from "../src/shared/learn.ts";
import { questionsOf, type Answers, type Citation, type Lesson, type LessonBlock, type Question } from "../src/shared/lesson.ts";
import { SOURCE_TEXT, goodLesson, noteContext } from "./helpers/lesson-fixtures.ts";
import { buildCiteIndex, citesOf, type CiteIndex } from "../src/renderer/learn/citations.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

// The lesson the Teacher might write, built the way the app builds it.
const cd05 = noteContext("cd-05", "Binary search");
const lesson: Lesson = buildLesson(goodLesson(), { concept: cd05, notes: new Map([["cd-05", cd05]]), readSource: () => SOURCE_TEXT });
const [pickQ, selectQ, orderQ] = questionsOf(lesson) as [Question, Question, Question];
const index: CiteIndex = buildCiteIndex(lesson);

let r: Renderer;
// Loaded through the same Vite server as the components, so the byline choice a test sets is the one they read.
let readingStore: { saveShowByline: (shown: boolean) => void };
// The components, loaded through Vite so the TSX compiles as it does in the app.
let Question: ComponentType<Record<string, unknown>>;
let LessonBody: ComponentType<Record<string, unknown>>;
let LessonHeader: ComponentType<Record<string, unknown>>;
let Reveal: ComponentType<Record<string, unknown>>;
let Example: ComponentType<Record<string, unknown>>;
let Excerpt: ComponentType<Record<string, unknown>>;
let HeadingView: ComponentType<Record<string, unknown>>;
let TextView: ComponentType<Record<string, unknown>>;
let CiteMarks: ComponentType<Record<string, unknown>>;
let LessonSources: ComponentType<Record<string, unknown>>;
let EvidenceView: ComponentType<Record<string, unknown>>;
let Markdown: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  readingStore = await r.load<typeof readingStore>("src/renderer/reading-store.ts");
  Question = (await r.load<{ QuestionBlockView: typeof Question }>("src/renderer/learn/QuestionBlock.tsx")).QuestionBlockView;
  const page = await r.load<{ LessonBody: typeof LessonBody; LessonHeader: typeof LessonHeader }>("src/renderer/learn/LessonPage.tsx");
  LessonBody = page.LessonBody;
  LessonHeader = page.LessonHeader;
  const blocks = await r.load<{ RevealBlockView: typeof Reveal; ExampleBlockView: typeof Example; ExcerptBlockView: typeof Excerpt; HeadingBlockView: typeof HeadingView; TextBlockView: typeof TextView }>("src/renderer/learn/blocks.tsx");
  Reveal = blocks.RevealBlockView;
  Example = blocks.ExampleBlockView;
  Excerpt = blocks.ExcerptBlockView;
  HeadingView = blocks.HeadingBlockView;
  TextView = blocks.TextBlockView;
  const cites = await r.load<{ CiteMarks: typeof CiteMarks; LessonSources: typeof LessonSources }>("src/renderer/learn/Cites.tsx");
  CiteMarks = cites.CiteMarks;
  LessonSources = cites.LessonSources;
  EvidenceView = (await r.load<{ EvidenceView: typeof EvidenceView }>("src/renderer/evidence/EvidencePanel.tsx")).EvidenceView;
  Markdown = (await r.load<{ LessonMarkdown: typeof Markdown }>("src/renderer/learn/LessonMarkdown.tsx")).LessonMarkdown;
});
after(async () => {
  await r.close();
});

const render = (component: ComponentType<Record<string, unknown>>, props: Record<string, unknown>): string => r.html(createElement(component, props));
const noop = (): void => undefined;

test("empty Next lessons keeps the learner's count when there is one", async () => {
  const { NextLessons } = await r.load<{ NextLessons: typeof Question }>("src/renderer/learn/NextLessons.tsx");
  const empty = (startedCount: number) => render(NextLessons, { list: { entries: [], startedCount }, outline: { courses: [] } });
  assert.match(empty(0), /No new lesson is ready yet/);
  assert.doesNotMatch(empty(0), /Librarian|0 concepts/);
  assert.match(empty(1), /1 concept so far/);
});

test("the prerequisite, its course, the lesson that needs it and the note action share one Next lessons row", async () => {
  const { NextLessons } = await r.load<{ NextLessons: ComponentType<Record<string, unknown>> }>("src/renderer/learn/NextLessons.tsx");
  const goal: LearnEntry = {
    id: "we-01", title: "Weaving", subject: "Textiles", courseCode: "we", section: null, chapter: null, status: "none",
    buildsOn: ["Colour"], prerequisites: ["pt-10"], waitsFor: null, waitsForId: null, startedBy: null, waitsForClass: null, deeper: null,
  };
  const first: LearnEntry = {
    ...goal, id: "pt-10", title: "Colour", subject: "Patterns", courseCode: "pt", buildsOn: [], prerequisites: [],
    noteToWrite: { subject: "pt", key: "colour", status: "shell" },
  };
  const html = render(NextLessons, {
    list: { entries: [first, goal], studiedBefore: [], startedCount: 0 },
    outline: { courses: [] },
    handlers: { onOpen: noop, onWrite: noop, writing: [], problem: null },
    onOutline: noop,
  });
  const row = html.split("<tr>").find((part) => part.includes("Textiles")) ?? "";
  assert.match(row, />Colour</);
  assert.match(row, />Needed for Weaving</);
  assert.match(row, />Write note</);
});

const block = <K extends LessonBlock["kind"]>(kind: K): Extract<LessonBlock, { kind: K }> => lesson.blocks.find((b) => b.kind === kind) as Extract<LessonBlock, { kind: K }>;

const optionId = (right: boolean): string => (pickQ.body as Extract<Question["body"], { format: "pick" }>).options.find((o) => o.right === right)?.id as string;

test("a kept answer whose only feedback is Right shows the verdict once", () => {
  const body = pickQ.body as Extract<Question["body"], { format: "pick" }>;
  const question = { ...pickQ, body: { ...body, options: body.options.map((o) => ({ ...o, feedback: "Right." })) } };
  const html = render(Question, { question, response: { kind: "pick", choice: optionId(true) }, onAnswer: noop, index });
  assert.equal(html.match(/Right\./g)?.length, 1);
});

test("optional lesson tags explain their meaning to keyboard users", async () => {
  const { LessonTags } = await r.load<{ LessonTags: typeof Question }>("src/renderer/learn/LessonActions.tsx");
  const html = render(LessonTags, { startedBy: "studied", waitsForClass: null, buildsOn: ["Sorting"] });
  assert.match(html, /class="hover-note-name" tabindex="0" aria-describedby=/);
  assert.match(html, /refresher/);
  assert.match(html, /It builds on Sorting/);
});

test("History shows every course when the previous filter is gone and distinguishes a search with no matches", async () => {
  const { LessonHistory } = await r.load<{ LessonHistory: typeof Question }>("src/renderer/learn/LessonHistory.tsx");
  const store = await r.load<{ setLasting: (key: string, value: string, initial: string | null) => void; forgetLastingUnder: (prefix: string) => void }>("src/renderer/lasting.ts");
  const item = { kind: "reteach", id: 1, unit: 0, day: "2026-01-01", at: "2026-01-01T12:00:00Z", title: "Binary search", course: null, chapter: null, courseCode: null };
  const props = { history: [item], courses: [], onOpen: noop };
  try {
    store.setLasting("learn/history/course", "gone", null);
    assert.match(render(LessonHistory, props), /Course: All.*Binary search.*Re-teach/s);
    store.setLasting("learn/history/words", "unrelated", "");
    assert.match(render(LessonHistory, props), /No lessons or re-teaches match/);
  } finally {
    store.forgetLastingUnder("learn/history/");
  }
});

test("text carries maths and code, drawn the way a note's text is", () => {
  const html = render(Markdown, { text: "Take $n = 8$ items.\n\n```python\nlo, hi = 0, 7\n```" });
  assert.match(html, /class="katex"/);
  assert.match(html, /<pre><code class="hljs language-python">/);
});

test("text draws a Markdown table with its head and rows", () => {
  const html = render(Markdown, { text: "| Case | Steps |\n| --- | --- |\n| Sorted | 10 |\n| Unsorted | 1024 |" });
  assert.match(html, /<table>/);
  assert.match(html, /<th[^>]*>Case<\/th>/);
  assert.match(html, /<td[^>]*>Unsorted<\/td>/);
});

test("a section heading draws as a heading, and a plain text block has no label", () => {
  assert.match(render(HeadingView, { block: { kind: "heading", text: "Why halving works" } }), /<h2 class="lesson-heading">Why halving works<\/h2>/);
  const plain = render(TextView, { block: { kind: "text", text: "Plain words.", source: { type: "beyond" } }, index });
  assert.match(plain, /class="lesson-block text-block"/);
  assert.doesNotMatch(plain, /role-label/);
});

test("each role has its own label and its own class, and the label comes before the text", () => {
  const labels = { key: "Key idea", definition: "Definition", tip: "Tip", mistake: "Common mistake", recap: "Recap" };
  for (const [role, label] of Object.entries(labels)) {
    const html = render(TextView, { block: { kind: "text", text: "Body words.", role, source: { type: "beyond" } }, index });
    assert.match(html, new RegExp(`role-block role-${role}"`));
    assert.match(html, new RegExp(`<p class="role-label">(?:<svg[^>]*>.*?</svg>)?<span class="role-name">${label}</span></p>`));
    assert.ok(html.indexOf(label) < html.indexOf("Body "));
  }
});

test("a role's box may carry a short title after its label, and a block with no role never shows one", () => {
  const titled = render(TextView, { block: { kind: "text", text: "Body words.", role: "mistake", title: "Sorting after searching", source: { type: "beyond" } }, index });
  assert.match(titled, /<p class="role-label">(?:<svg[^>]*>.*?<\/svg>)?<span class="role-name">Common mistake<\/span><span class="role-sep" aria-hidden="true">·<\/span><span class="role-title">Sorting after searching<\/span><\/p>/);
  const plain = render(TextView, { block: { kind: "text", text: "Body words.", title: "Ignored", source: { type: "beyond" } }, index });
  assert.doesNotMatch(plain, /Ignored/);
});

test("a level 2 heading is a sub-heading, and an old heading with no level is a part heading", () => {
  assert.match(render(HeadingView, { block: { kind: "heading", text: "Case 2: the list is empty", level: 2 } }), /<h3 class="lesson-subheading">Case 2: the list is empty<\/h3>/);
  assert.match(render(HeadingView, { block: { kind: "heading", text: "A part", level: 1 } }), /<h2 class="lesson-heading">A part<\/h2>/);
  const page = render(LessonBody, { lesson: { ...lesson, blocks: [{ kind: "heading", text: "Part" }, { kind: "heading", text: "Sub", level: 2 }, ...lesson.blocks] }, answers: {}, onAnswer: noop });
  assert.match(page, /class="lesson-slot heading-slot"/);
  assert.match(page, /class="lesson-slot subheading-slot"/);
});

test("a defined term is drawn as a term, and plain bold stays plain bold", () => {
  const html = render(Markdown, { text: "A ==brute force== search tries **every** candidate. Code `a == b == c` and a == b == c stay as they are." });
  assert.match(html, /<span class="term">brute force<\/span>/);
  assert.match(html, /<strong>every<\/strong>/);
  assert.match(html, /<code>a == b == c<\/code>/);
  assert.match(html, /and a == b == c stay/);
  assert.doesNotMatch(render(Markdown, { text: "Maths $x==y==z$ and a fence\n\n```\nx==y==z\n```" }), /class="term"/);
});

test("the citation numbers end the last sentence on one line with its last word, and a table's go on the sentence that leads into it", () => {
  const marks = React.createElement("b", { className: "mark" }, "[1]");
  const keep = (inner: string) => `<span class="cite-keep">${inner}<b class="mark">[1]</b></span>`;
  assert.ok(render(Markdown, { text: "First.\n\nLast words.", after: marks }).endsWith(`<p>Last ${keep("words.")}</p></div>`));
  assert.ok(render(Markdown, { text: "- one\n- two", after: marks }).includes(`<li>${keep("two")}</li>`));
  // The last thing is a formula: it is kept whole with the numbers.
  assert.match(render(Markdown, { text: "Cost is $n$", after: marks }), /Cost is <span class="cite-keep"><span class="katex">[\s\S]*<\/span><b class="mark">\[1\]<\/b><\/span><\/p>/);
  // A table: the numbers go on the line before it, not on a line of their own.
  const table = render(Markdown, { text: "Two ways:\n\n| a |\n| --- |\n| b |", after: marks });
  assert.ok(table.includes(`<p>Two ${keep("ways:")}</p>`));
  assert.ok(table.endsWith("</table></div>"));
  // A table with nothing before it still has its numbers on a line of their own.
  assert.ok(render(Markdown, { text: "| a |\n| --- |\n| b |", after: marks }).endsWith(`</table>\n<p><b class="mark">[1]</b></p></div>`));
});

test("the lesson page shows a lesson with headings and roles, and an old lesson without them", () => {
  const structured: Lesson = {
    ...lesson,
    blocks: [{ kind: "heading", text: "The idea" }, { kind: "text", text: "Halve it.", role: "key", source: { type: "beyond" } }, ...lesson.blocks.slice(0, 3)],
  };
  const html = render(LessonBody, { lesson: structured, answers: {}, onAnswer: noop });
  assert.match(html, /heading-slot/);
  assert.match(html, /<h2 class="lesson-heading">The idea<\/h2>/);
  assert.match(html, /role-key/);
  const old = render(LessonBody, { lesson, answers: {}, onAnswer: noop });
  assert.doesNotMatch(old, /lesson-heading|role-key|role-definition/);
});

test("a question waiting for an answer shows its choices, Check and \"I don't know\", and no feedback", () => {
  const html = render(Question, { question: pickQ, response: undefined, onAnswer: noop, index });
  assert.match(html, /What must be true of the array/);
  assert.equal((html.match(/type="radio"/g) ?? []).length, 3);
  assert.match(html, /Check/);
  assert.match(html, /I don&#x27;t know/);
  assert.doesNotMatch(html, /Not quite|Right\./);
  // A question that is waiting does not say which option is the key.
  assert.doesNotMatch(html, /The answer/);
});

test("a pick that was not checked yet is the app's to keep: the lesson opened again shows it, under the question's name", async () => {
  const store = await r.load<{ setLasting: (key: string, next: unknown, initial: unknown) => void; forgetLasting: (key: string) => void }>("src/renderer/lasting.ts");
  store.setLasting("lesson/7/" + pickQ.id, optionId(false), null);
  const kept = render(Question, { question: pickQ, response: undefined, onAnswer: noop, index, name: "lesson/7/" + pickQ.id });
  assert.equal((kept.match(/checked=""/g) ?? []).length, 1, "the option picked before is still picked");
  assert.doesNotMatch(kept, /question-after/, "and nothing is graded until Check");
  const other = render(Question, { question: pickQ, response: undefined, onAnswer: noop, index, name: "lesson/8/" + pickQ.id });
  assert.doesNotMatch(other, /checked=""/, "the same question in another lesson starts with nothing picked");
  store.forgetLasting("lesson/7/" + pickQ.id);
});

test("a right pick shows the key's feedback at once, without its own opening verdict, with the answer's source one click away", () => {
  const html = render(Question, { question: pickQ, response: { kind: "pick", choice: optionId(true) }, onAnswer: noop, index });
  assert.match(html, /<p class="verdict" role="status">Right\.<\/p>/);
  assert.match(html, /<p>The order is what lets you throw half away/);
  assert.doesNotMatch(html, /Right: the order/);
  assert.match(html, /Answer from .*\[1\]/);
});

test("the verdict is taken off a right answer's feedback only when a verdict word and punctuation open it", async () => {
  const { withoutVerdict } = await r.load<{ withoutVerdict: (text: string) => string }>("src/renderer/learn/QuestionBlock.tsx");
  assert.equal(withoutVerdict("Right. 4 equations give 4 rows."), "4 equations give 4 rows.");
  assert.equal(withoutVerdict("Right: the order matters."), "The order matters.");
  assert.equal(withoutVerdict("**Correct!** It halves."), "It halves.");
  assert.equal(withoutVerdict("Yes — each look halves it."), "Each look halves it.");
  assert.equal(withoutVerdict("Right angles have 90 degrees."), "Right angles have 90 degrees.");
  assert.equal(withoutVerdict("Yes."), "Yes.", "a verdict with nothing after it stays");
});

test("a last wrong pick shows its feedback beside it, the answer marked in place and the explanation below; \"I don't know\" is not drawn as a miss", () => {
  const options = (pickQ.body as Extract<Question["body"], { format: "pick" }>).options;
  const wrong = options.find((o) => o.id === optionId(false)) as (typeof options)[number];
  const html = render(Question, { question: pickQ, response: { kind: "pick", choice: wrong.id }, onAnswer: noop, index });
  assert.match(html, /role-question missed/);
  assert.match(html, /Not quite\./);
  assert.match(html, /Your choice/);
  assert.match(html, /choice-flag">The answer</);
  assert.ok(html.includes(`<span class="choice-why"><div class="lesson-prose inline"><p>${wrong.feedback}`), "the chosen option's feedback sits under it");
  assert.match(html, /class="explanation"><div class="lesson-prose"><p>The array must be sorted, because the middle item/);
  assert.doesNotMatch(html, /The answer: /, "the key is marked in place, not copied below");
  const idk = render(Question, { question: pickQ, response: { kind: "idk" }, onAnswer: noop, index });
  assert.match(idk, /role-question revealed/);
  assert.match(idk, /Here is the answer\./);
  assert.match(idk, /The array must be sorted, because the middle item/);
  assert.doesNotMatch(idk, /choice-why/, "no option was chosen, so none shows its feedback");
});

test("after a wrong try and then a right one, the wrong option's hint gives way to its feedback", () => {
  const body = pickQ.body as Extract<Question["body"], { format: "pick" }>;
  const question: Question = { ...pickQ, body: { ...body, options: body.options.map((o) => (o.right ? o : { ...o, hint: `Look again at ${o.text}.` })) } };
  const wrong = body.options.find((o) => o.id === optionId(false)) as (typeof body.options)[number];
  const trying = render(Question, { question, response: { kind: "pick", choice: wrong.id, later: [] }, onAnswer: noop, index });
  assert.ok(trying.includes(`Look again at ${wrong.text}.`), "while tries are left, the hint");
  assert.ok(!trying.includes(wrong.feedback));
  const done = render(Question, { question, response: { kind: "pick", choice: wrong.id, later: [{ kind: "pick", choice: optionId(true) }] }, onAnswer: noop, index });
  assert.match(done, /Right, on your second try\./);
  assert.ok(done.includes(wrong.feedback), "once done, the feedback");
  assert.ok(!done.includes(`Look again at ${wrong.text}.`));
  assert.match(done, /The order is what lets you throw half away/);
  assert.doesNotMatch(done, /class="explanation"/);
});

test("choose all that apply shows each item's why beside the item once done, marking what was missed or wrong, and lists nothing twice", () => {
  const items = (selectQ.body as Extract<Question["body"], { format: "select_all" }>).items;
  const wrong = items.find((i) => !i.in) as (typeof items)[number];
  const html = render(Question, { question: selectQ, response: { kind: "select_all", chosen: [wrong.id] }, onAnswer: noop, index });
  assert.match(html, /Not quite\./);
  assert.match(html, /choice-flag">Does not belong</);
  assert.equal((html.match(/choice-flag">Missed</g) ?? []).length, 2);
  // Every item is flagged, one rightly left alone too: here the one wrong item is ticked, and below nothing is.
  assert.equal((render(Question, { question: selectQ, response: { kind: "select_all", chosen: items.filter((i) => i.in).map((i) => i.id) }, onAnswer: noop, index }).match(/choice-flag">Does not belong</g) ?? []).length, 1);
  assert.equal((html.match(/class="choice-why"/g) ?? []).length, 3, "every item's why, in place");
  for (const item of items) assert.equal(html.split(item.text).length - 1, 1, `${item.text} is drawn once`);
  assert.doesNotMatch(html, /class="explanation"/);
  assert.equal((html.match(/type="checkbox"/g) ?? []).length, 3);
  const idk = render(Question, { question: selectQ, response: { kind: "idk" }, onAnswer: noop, index });
  assert.match(idk, /role-question revealed/);
  assert.equal((idk.match(/choice-flag">Belongs</g) ?? []).length, 2, "after \"I don't know\" nothing was missed");
  assert.match(idk, /class="explanation"><div class="lesson-prose"><p>Each step looks at the middle/);
});

test("what the app says about a choice never reads as part of the choice: it stands outside the choice's words, under a line, in the reading type", () => {
  const items = (selectQ.body as Extract<Question["body"], { format: "select_all" }>).items;
  const html = render(Question, { question: selectQ, response: { kind: "select_all", chosen: [] }, onAnswer: noop, index });
  for (const item of items) {
    const words = /<span class="choice-text">(.*?)<\/span>/s.exec(html.slice(html.lastIndexOf('<span class="choice-text">', html.indexOf(item.text))))?.[1] ?? "";
    assert.ok(words.includes(item.text));
    assert.ok(!words.includes(item.why), "the choice's own part holds only the choice");
  }
  // The look, in every stylesheet: the line, the shade and the reading type are there, and no later rule gives it the choice's type.
  const rules = (file: string): string[] => [...readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]*\.choice-why[^{}]*)\{([^{}]*)\}/g)].filter((m) => !(m[1] as string).includes(":has(")).map((m) => m[2] as string);
  const all = ["src/renderer/styles.css", "src/renderer/learn/learn.css", "src/renderer/review/review.css", "src/renderer/practice/item.css"].flatMap(rules);
  assert.equal(all.length, 1, "it is styled in one place, for lessons and Review alike");
  assert.match(all[0] as string, /border-top: 1px solid var\(--edge\)/);
  assert.match(all[0] as string, /background: var\(--why-shade\)/);
  assert.match(all[0] as string, /font: 400 var\(--read-size\) \/ var\(--lh-read\) var\(--read-font\)/);
});

test("put in order shows the steps with arrows while waiting, and the right order after a miss", () => {
  const waiting = render(Question, { question: orderQ, response: undefined, onAnswer: noop, index });
  assert.match(waiting, /Move step 1 down/);
  const body = orderQ.body as Extract<Question["body"], { format: "order" }>;
  const missed = render(Question, { question: orderQ, response: { kind: "order", order: [...body.key].reverse() }, onAnswer: noop, index });
  assert.match(missed, /Look first, compare, then throw away/);
  assert.match(missed, /The right order:/);
  assert.doesNotMatch(missed, /Move step 1/);
  const right = render(Question, { question: orderQ, response: { kind: "order", order: body.key }, onAnswer: noop, index });
  assert.match(right, /Right\./);
  assert.doesNotMatch(right, /The right order:/);
  const idk = render(Question, { question: orderQ, response: { kind: "idk" }, onAnswer: noop, index });
  assert.match(idk, /The right order:/);
  assert.match(idk, /Look at the middle, compare, throw half away/, "the explanation");
  assert.doesNotMatch(idk, /Look first, compare, then throw away/, "not the feedback for a wrong order");
});

test("the page stops at the first unanswered question; the rest appears once it is answered", () => {
  const none = render(LessonBody, { lesson, answers: {}, onAnswer: noop });
  assert.match(none, /What must be true of the array/);
  assert.doesNotMatch(none, /Which of these are true of each step/);
  assert.doesNotMatch(none, /From the source/);
  // The reveal and the example before the first question are on the page.
  assert.match(none, /Predict first/);
  assert.match(none, /Example/);

  const first: Answers = { q1: { kind: "pick", choice: optionId(true) } };
  const afterFirst = render(LessonBody, { lesson, answers: first, onAnswer: noop });
  assert.match(afterFirst, /From the source/);
  assert.match(afterFirst, /Which of these are true of each step/);
  assert.doesNotMatch(afterFirst, /Put the steps of one round in order/);

  const all: Answers = { ...first, q2: { kind: "idk" }, q3: { kind: "idk" } };
  assert.match(render(LessonBody, { lesson, answers: all, onAnswer: noop }), /Put the steps of one round in order/);
});

test("a reveal keeps its answer back until it is asked for", () => {
  const reveal = block("reveal");
  const closed = render(Reveal, { block: reveal, index });
  assert.match(closed, /Show the answer/);
  assert.doesNotMatch(closed, /About 10/);
  const open = render(Reveal, { block: reveal, index, startRevealed: true });
  assert.match(open, /About 10/);
  // The answer rests on a claim the note worked out itself, so it shows [calc].
  assert.match(open, /\[calc\]/);
});

test("a worked example shows its steps in order, each with its citation number", () => {
  const html = render(Example, { block: block("example"), index });
  assert.match(html, /<p class="role-label">(?:<svg[^>]*>.*?<\/svg>)?<span class="role-name">Example<\/span><span class="role-sep" aria-hidden="true">·<\/span><span class="role-title">Finding 7 in a sorted row<\/span><\/p>/);
  assert.ok(html.indexOf("Look at the middle item") < html.indexOf("Each step halves the"));
  assert.equal((html.match(/class="cite-button"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /step-title/);
});

test("steps with titles are drawn as sections, \"Step 2: Solve it by hand\"", () => {
  const titled = { kind: "example" as const, title: "Two Sum", steps: [{ title: "Solve it by hand", text: "Check every pair.", source: { type: "beyond" as const } }, { text: "Then use a map.", source: { type: "beyond" as const } }] };
  const html = render(Example, { block: titled, index });
  assert.match(html, /<h3 class="step-title">Step 1: Solve it by hand<\/h3>/);
  assert.doesNotMatch(html, /Step 2/);
  assert.doesNotMatch(html, /<ol>/);
  assert.ok(html.indexOf("Check every") < html.indexOf("Then use a"));
});

test("an untitled step before titled ones gets no number, so the titles count from Step 1", () => {
  const beyond = { type: "beyond" as const };
  const mixed = { kind: "example" as const, title: "Count distinct", steps: [{ text: "The code.", source: beyond }, { title: "Trace it", text: "Add 4.", source: beyond }, { title: "Count it", text: "Three.", source: beyond }] };
  const html = render(Example, { block: mixed, index });
  assert.match(html, /Step 1: Trace it/);
  assert.match(html, /Step 2: Count it/);
  assert.doesNotMatch(html, /Step 3/);
  assert.equal((html.match(/class="step-title"/g) ?? []).length, 2, "the untitled step has no title line");
});

test("case names have no number, a single untitled line stands alone and several make a list with citations in reading order", () => {
  const own = { type: "note-text" as const, note: "cd-05" };
  const claim = { type: "note" as const, refs: [{ note: "cd-05", claim: "c1" }] };
  const cases: LessonBlock = {
    kind: "example",
    title: "Looking for 5",
    cases: [
      { name: "Sorted row", lines: [{ text: "Start in the middle.", source: own }] },
      { name: "Unsorted row", lines: [{ text: "Sort the row.", source: claim }, { text: "Search it.", source: own }] },
    ],
  };
  const index = buildCiteIndex({ blocks: [cases], citations: lesson.citations, noteTitles: { "cd-05": "Binary search" } });
  assert.deepEqual(index.sources.map((s) => s.title), ["Your note: Binary search", "web-01"]);
  const html = render(Example, { block: cases, index });
  assert.match(html, /<h3 class="step-title">Sorted row<\/h3><div class="lesson-prose"><p>Start in the/);
  assert.match(html, /<h3 class="step-title">Unsorted row<\/h3><ol><li>/);
  assert.equal((html.match(/<li>/g) ?? []).length, 2);
  assert.deepEqual(html.match(/>\[\d+\]<\/button>/g), [">[1]</button>", ">[2]</button>", ">[1]</button>"]);
  assert.doesNotMatch(html, /Step \d/);
});

test("a lesson and its finished page show both shapes, restarting step titles inside each case", async () => {
  const { KeptLessonPage } = await r.load<{ KeptLessonPage: ComponentType<Record<string, unknown>> }>("src/renderer/learn/KeptLessonPage.tsx");
  const source = { type: "beyond" as const };
  const mixed: Lesson = {
    ...lesson,
    blocks: [
      block("text"),
      block("example"),
      {
        kind: "example",
        title: "Two targets",
        cases: [
          { name: "Find 4", lines: [{ title: "Compare", text: "The middle is 4.", source }] },
          { name: "Find 6", lines: [{ text: "The row is 2, 4, 6.", source }, { title: "Keep the right half", text: "Only 6 is left.", source }, { title: "Check", text: "It matches.", source }] },
        ],
      },
    ],
  };
  const view = { lesson: mixed, answers: {}, lessonId: null, changes: [], noteChanged: false, finishedAt: "", byline: { by: "unknown", at: null }, depth: null };
  for (const html of [render(LessonBody, { lesson: mixed, answers: {}, onAnswer: noop }), render(KeptLessonPage, { name: "kept", view })]) {
    assert.equal((html.match(/class="role-name">Example</g) ?? []).length, 2);
    assert.match(html, /Finding 7 in a sorted row<\/span><\/p><ol><li>/);
    assert.match(html, /<h3 class="step-title">Find 4<\/h3>.*Step 1: Compare/);
    assert.match(html, /<h3 class="step-title">Find 6<\/h3>.*The row is 2, 4,.*Step 1: Keep the right half.*Step 2: Check/);
    assert.doesNotMatch(html, /Step 3/);
    // Inside a case the case's name is the only heading: a step's label runs into its line in bold.
    assert.match(html, /<p><strong>Step 1: Keep the right half\.<\/strong> Only 6 is /);
    assert.doesNotMatch(html, /<h4/);
  }
  // A page with no lesson of its own behind it is a unit of a re-teach, and says so above its title.
  assert.match(render(KeptLessonPage, { name: "kept", view }), /task-activity">Re-teach<.*You finished this re-teach\./);
  assert.doesNotMatch(render(KeptLessonPage, { name: "kept", view: { ...view, lessonId: 7 } }), /Re-teach/);
});

test("a step's label in a case runs into its line, except before a line that opens with a block", async () => {
  const { withRunInLabel } = await r.load<{ withRunInLabel: (label: string, text: string) => string }>("src/renderer/learn/blocks.tsx");
  assert.equal(withRunInLabel("Step 1: Compare", "The middle is 4."), "**Step 1: Compare.** The middle is 4.");
  assert.equal(withRunInLabel("Step 2: Why?", "Because."), "**Step 2: Why?** Because.");
  for (const text of ["$$\nx = 1\n$$", "```python\nx = 1\n```", "| a | b |\n| - | - |", "- one\n- two", "1. one", "![A row](figure:f1)"]) {
    assert.equal(withRunInLabel("Step 1: Set up", text), `**Step 1: Set up**\n\n${text}`);
  }
});

test("a source excerpt is the quoted words, in italic, with the source's number in its label", () => {
  const html = render(Excerpt, { claim: { note: "cd-05", claim: "c2" }, index });
  assert.match(html, /<p class="quote-label">From the source <span class="cites"><sup class="cite-ref"><button[^>]*>\[1\]<\/button><\/sup><\/span><\/p>/);
  assert.match(html, /<div class="lesson-quote"><p>Each step halves the range\.<\/p><\/div>/);
  // A claim that is not among the lesson's citations shows nothing.
  assert.equal(render(Excerpt, { claim: { note: "cd-05", claim: "c9" }, index }), "");
});

const marks = (source: Parameters<typeof citesOf>[0]): string => render(CiteMarks, { cites: citesOf(source, index) });
/** What the first mark for `source` opens, drawn as the panel draws it. */
const panelOf = (source: Parameters<typeof citesOf>[0], within: CiteIndex = index): string => render(EvidenceView, { cite: citesOf(source, within)[0] });

test("a claim's number opens a panel with the source's name, its words with the quote marked, and the note's sentence behind a fold", () => {
  const note = marks({ type: "note", refs: [{ note: "cd-05", claim: "c1" }] });
  assert.match(note, /<button[^>]*data-basis="source"[^>]*aria-label="\[1\] web-01"[^>]*aria-expanded="false"[^>]*>\[1\]<\/button>/);
  assert.doesNotMatch(note, /evidence-panel/, "the panel opens only on hover, focus or a press");
  const open = panelOf({ type: "note", refs: [{ note: "cd-05", claim: "c1" }] });
  assert.match(open, /<p class="evidence-title" id="evidence-head"><span class="evidence-number">\[1\] <\/span>web-01<\/p>/);
  assert.match(open, /<mark>Binary search finds a value in a sorted array\.<\/mark>/);
  assert.match(open, /<details class="evidence-from-note"><summary[^>]*>.*In your note: <button type="button" class="link-button">Binary search<\/button>/);
  assert.doesNotMatch(open, /does not hold these words/);
});

test("[calc] and [writer] open panels that say what the line rests on", () => {
  assert.match(marks({ type: "computed", how: "2 + 2 = 4" }), /data-basis="calc"[^>]*>\[calc\]<\/button>/);
  const computed = panelOf({ type: "computed", how: "2 + 2 = 4" });
  assert.match(computed, /Worked out in this lesson/);
  assert.match(computed, /2 \+ 2 = 4/);
  assert.match(marks({ type: "beyond" }), /data-basis="beyond"[^>]*>\[writer\]<\/button>/);
  assert.match(panelOf({ type: "beyond" }), /From the lesson writer&#x27;s own knowledge\./);
});

test("a note cited by its own words is a numbered source named by the note's title, and its panel shows the words the line rests on", () => {
  const words = "Binary search halves the range at each step.";
  const withNote: Lesson = {
    ...lesson,
    noteTitles: { "cd-05": "Binary search" },
    blocks: [...lesson.blocks, { kind: "text", text: "The note's own explanation.", source: { type: "note-text", note: "cd-05", words } }],
  };
  const withIndex = buildCiteIndex(withNote);
  const source = { type: "note-text" as const, note: "cd-05", words };
  assert.match(r.html(createElement(CiteMarks, { cites: citesOf(source, withIndex) })), />\[2\]<\/button>/, "web-01 is [1], the note is [2]");
  const open = panelOf(source, withIndex);
  assert.match(open, /<span class="evidence-number">\[2\] <\/span>Your note: <button type="button" class="link-button">Binary search<\/button>/);
  assert.match(open, /Binary search halves the range at each step\./);
  assert.match(open, /The note&#x27;s own words, with no source behind them\./);
  assert.deepEqual(withIndex.sources.map((s) => [s.n, s.title]), [[1, "web-01"], [2, "Your note: Binary search"]]);
  const list = r.html(createElement(LessonSources, { index: withIndex }));
  assert.match(list, /<li>Your note: <button type="button" class="link-button">Binary search<\/button><\/li>/);
});

test("claims of one source show their number once, and its panel joins quotes from one paragraph into one passage", () => {
  const source = { type: "note" as const, refs: [{ note: "cd-05", claim: "c1" }, { note: "cd-05", claim: "c2" }] };
  assert.equal((marks(source).match(/<button/g) ?? []).length, 1);
  const open = panelOf(source);
  assert.equal((open.match(/class="source-passage"/g) ?? []).length, 1);
  assert.equal((open.match(/<mark>/g) ?? []).length, 2);
});

test("the numbers go by the first appearance of each source over the whole lesson, so a source keeps its number", () => {
  const two = (claim: string, note: string) => ({ kind: "text" as const, text: "x", source: { type: "note" as const, refs: [{ note, claim }] } });
  const cd01 = noteContext("cd-01", "Array");
  const both: Lesson = buildLesson(
    goodLesson({ blocks: [{ kind: "text", text: "Arrays.", source: { type: "note", refs: [{ note: "cd-01", claim: "c1" }] } }, ...goodLesson().blocks] }),
    { concept: cd05, notes: new Map([["cd-05", cd05], ["cd-01", cd01]]), readSource: () => SOURCE_TEXT },
  );
  const i = buildCiteIndex(both);
  // Both notes quote the one saved source web-01, so it is one source with one number.
  assert.equal(i.sources.length, 1);
  assert.equal(citesOf(two("c1", "cd-05").source, i)[0]?.label, "1");
  assert.equal(citesOf(two("c1", "cd-01").source, i)[0]?.label, "1");
});

test("a citation the lesson did not keep still shows a plain mark, not a broken one", () => {
  const source = { type: "note" as const, refs: [{ note: "cd-77", claim: "c1" }] };
  assert.match(marks(source), /aria-label="Source not kept"[^>]*>\[•\]<\/button>/);
  assert.match(panelOf(source), /This lesson did not keep where this line comes from\./);
});

test("a question that is answered ends with \"Answer from [1]\", and it is labelled with its place", () => {
  const html = render(Question, { question: pickQ, response: { kind: "pick", choice: optionId(true) }, onAnswer: noop, index, number: 1, total: 3 });
  assert.match(html, /<p class="role-label">(?:<svg[^>]*>.*?<\/svg>)?<span class="role-name">Question 1 of 3<\/span><\/p>/);
  assert.match(html, /<p class="answer-from">Answer from <span class="cites"><span class="cite-ref in-line"><button[^>]*>\[1\]<\/button>/);
});

test("the Sources list numbers each source once, and there is none when the lesson cites nothing numbered", () => {
  const html = r.html(createElement(LessonSources, { index }));
  assert.match(html, /<h2 class="lesson-sources-title with-tip">Sources<span class="help-tip"/);
  assert.match(html, /\[calc\] marks a line worked out in the lesson\. \[writer\] marks the lesson writer&#x27;s own knowledge\./);
  assert.equal((html.match(/<li>/g) ?? []).length, 1);
  assert.equal(r.html(createElement(LessonSources, { index: buildCiteIndex({ ...lesson, blocks: [{ kind: "text", text: "x", source: { type: "beyond" } }], citations: {} }) })), "");
  // It ends the lesson: it shows once the lesson is finished, and not before.
  const all: Answers = { q1: { kind: "idk" }, q2: { kind: "idk" }, q3: { kind: "idk" } };
  assert.doesNotMatch(render(LessonBody, { lesson, answers: all, onAnswer: noop, finished: false }), /lesson-sources/);
  assert.match(render(LessonBody, { lesson, answers: all, onAnswer: noop, finished: true }), /lesson-sources/);
});

test("the lesson's head names the win and, when there is one, the goal line", () => {
  const byline = { by: "model", model: "claude-opus-5-5", at: "2026-12-02T10:00:00.000Z" };
  const plain = render(LessonHeader, { lesson, byline });
  assert.match(plain, /You will be able to say how binary search narrows a sorted array/);
  assert.doesNotMatch(plain, /For your goal/);
  const withGoal = render(LessonHeader, { lesson: { ...lesson, goalLine: "It is asked in interviews." }, byline });
  assert.match(withGoal, /For your goal: It is asked in interviews\./);
});

test("the lesson's head says the depth the lesson was written for beside its course, with the depths behind a \"?\"; none when it has no depth", () => {
  const byline = { by: "model", model: "claude-opus-5-5", at: "2026-12-02T10:00:00.000Z" };
  const deep = render(LessonHeader, { lesson, byline, depth: "Apply" });
  assert.match(deep, new RegExp(`<b>${lesson.subject}</b><span class="muted"> · Apply</span>`));
  assert.match(deep, /aria-label="About: depth"/);
  const none = render(LessonHeader, { lesson, byline, depth: null });
  assert.doesNotMatch(none, /·|About: depth/);
});

test("the lesson's head shows no byline until the user turns it on in Settings", () => {
  const named = render(LessonHeader, { lesson, byline: { by: "model", model: "claude-opus-5-5", at: "2026-12-02T10:00:00.000Z" } });
  assert.match(named, /<h1>Binary search<\/h1>/);
  assert.doesNotMatch(named, /byline|Written/);
});

test("with the byline on, the lesson's head says which model wrote it under the title, and names no model when none was recorded", () => {
  readingStore.saveShowByline(true);
  try {
    const named = render(LessonHeader, { lesson, byline: { by: "model", model: "claude-opus-5-5", at: "2026-12-02T10:00:00.000Z" } });
    assert.match(named, /<h1>Binary search<\/h1><p class="byline">Written by Opus 5\.5 · [^<]*2026<\/p>/);
    const dayOnly = render(LessonHeader, { lesson, byline: { by: "unknown", at: "2026-12-02T10:00:00.000Z" } });
    assert.match(dayOnly, /<p class="byline">Written on [^<]*2026<\/p>/);
    assert.doesNotMatch(dayOnly, /Opus|Written by/);
    const none = render(LessonHeader, { lesson, byline: { by: "unknown", at: null } });
    assert.doesNotMatch(none, /byline|Written/);
  } finally {
    readingStore.saveShowByline(false);
  }
});
