// Money and maths in the same text (markdown-dollars.ts): a $ that is money stays a $ on screen, and a formula between dollar signs
// stays a formula. The two sentences from the user's screenshots (2026-12-06) are drawn by both renderers, lessons and notes.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { escapeMoneyDollars } from "../src/shared/markdown-dollars.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

const BOND = "You spend $725.00 to purchase a $1,000 bond that matures in 3 years.";
const LOAN = "A small business borrows **$60,000** today on an **interest-only loan** at 7.5% a year, so it pays **$1,125** each quarter.";

test("two amounts of money in one sentence are both escaped, so neither becomes the end of a formula", () => {
  assert.equal(escapeMoneyDollars(BOND), "You spend \\$725.00 to purchase a \\$1,000 bond that matures in 3 years.");
  assert.equal(escapeMoneyDollars(LOAN), LOAN.replaceAll("$", "\\$"));
  assert.equal(escapeMoneyDollars("between $5 and $10"), "between \\$5 and \\$10");
  assert.equal(escapeMoneyDollars("It costs $ 5."), "It costs \\$ 5.");
});

test("a formula between single dollar signs is left as it is", () => {
  for (const md of ["$x^2$", "Let $n$ be the size, so the loop runs $2^{10}$ times.", "$\\frac{a}{b}$, then $C = 1{,}000$", "$a\nb$"]) assert.equal(escapeMoneyDollars(md), md);
});

test("money before a formula: the first $ is money, because the next $ has a space before it", () => {
  assert.equal(escapeMoneyDollars("It costs $5. Then $x^2$ grows."), "It costs \\$5. Then $x^2$ grows.");
  assert.equal(escapeMoneyDollars("At $r = 5\\%$ a $100 deposit grows."), "At $r = 5\\%$ a \\$100 deposit grows.");
});

test("a formula does not run across a blank line, nor end at a $ a digit follows", () => {
  assert.equal(escapeMoneyDollars("Pay $5\n\nthen x$"), "Pay \\$5\n\nthen x\\$");
  assert.equal(escapeMoneyDollars("$a$5"), "\\$a\\$5");
});

test("display maths, code spans, fenced code and a $ already escaped are left as they are", () => {
  const display = "$$\nPV = \\frac{FV}{(1 + r)^n}\n$$\n\nwith $1,000 now";
  assert.equal(escapeMoneyDollars(display), "$$\nPV = \\frac{FV}{(1 + r)^n}\n$$\n\nwith \\$1,000 now");
  assert.equal(escapeMoneyDollars("Inline $$x+y$$ and $3"), "Inline $$x+y$$ and \\$3");
  assert.equal(escapeMoneyDollars("Run `echo $HOME` for $0"), "Run `echo $HOME` for \\$0");
  assert.equal(escapeMoneyDollars("Run ``a $b` c`` for $0"), "Run ``a $b` c`` for \\$0");
  const fenced = "Pay $5.\n\n```sh\nexport A=$B and $C\n```\n\n- item\n\n    ~~~\n    $x and $y\n    ~~~\n\nThen $6.";
  assert.equal(escapeMoneyDollars(fenced), "Pay \\$5.\n\n```sh\nexport A=$B and $C\n```\n\n- item\n\n    ~~~\n    $x and $y\n    ~~~\n\nThen \\$6.");
  assert.equal(escapeMoneyDollars("\\$5 and $6"), "\\$5 and \\$6");
  assert.equal(escapeMoneyDollars("No money here."), "No money here.");
});

// The two lines from the user's screenshot (2026-12-07): money inside a formula, written \$ as LaTeX has it.
const PV_LINE = "PV $= 3{,}000 / 1.08^2 \\approx \\$2{,}572.02$. That is how much you must set aside today.";
const OPTION = "$\\$4{,}852.77$";

test("a dollar sign inside a formula is written {\\char36}, so the formula does not end at it", () => {
  assert.equal(escapeMoneyDollars(OPTION), "${\\char36}4{,}852.77$");
  assert.equal(escapeMoneyDollars(PV_LINE), "PV $= 3{,}000 / 1.08^2 \\approx {\\char36}2{,}572.02$. That is how much you must set aside today.");
  assert.equal(escapeMoneyDollars("$$\nC = \\$1{,}000\n$$"), "$$\nC = {\\char36}1{,}000\n$$");
  // A LaTeX line break (\\) right before the closing $ is not a dollar sign.
  assert.equal(escapeMoneyDollars("$a \\\\$"), "$a \\\\$");
});

let r: Renderer;
let LessonMarkdown: ComponentType<Record<string, unknown>>;
let NoteMarkdown: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  LessonMarkdown = (await r.load<{ LessonMarkdown: typeof LessonMarkdown }>("src/renderer/learn/LessonMarkdown.tsx")).LessonMarkdown;
  NoteMarkdown = (await r.load<{ NoteMarkdown: typeof NoteMarkdown }>("src/renderer/library/NoteMarkdown.tsx")).NoteMarkdown;
});
after(async () => {
  await r.close();
});

/** The words a reader sees: the markup without its tags. */
const words = (html: string): string => html.replace(/<[^>]+>/g, "");

test("a lesson or a Practice item draws both sentences as words with their dollar signs, and a formula still as maths", () => {
  const bond = r.html(createElement(LessonMarkdown, { text: BOND }));
  assert.doesNotMatch(bond, /katex/);
  assert.equal(words(bond), BOND);
  const loan = r.html(createElement(LessonMarkdown, { text: LOAN }));
  assert.doesNotMatch(loan, /katex/);
  assert.match(loan, /<strong>\$60,000<\/strong> today on an <strong>interest-only loan<\/strong>/);
  assert.match(loan, /<strong>\$1,125<\/strong> each quarter/);
  assert.match(r.html(createElement(LessonMarkdown, { text: "So $x^2$ grows." })), /class="katex"/);
});

test("a note in the Library draws money as words too, beside its claim marks", () => {
  const html = r.html(createElement(NoteMarkdown, { body: `${BOND} A fact.⟦c1⟧`, known: new Set<string>(), onOpenNote: () => undefined, marks: [{ id: "c1", text: "(web: Docs)", tone: "source", source: "web-01" }], sourceNumbers: new Map([["web-01", 1]]) }));
  assert.doesNotMatch(html, /katex/);
  assert.match(words(html), /You spend \$725\.00 to purchase a \$1,000 bond/);
});

test("the full stop after a formula is drawn inside the formula's last box, in lessons (with the citation slot) and in notes", () => {
  const text = "so the discount factor is $1/1.08^2 \\approx 0.8573$. Then go on.";
  /** The punctuation drawn in the last box of the tie's formula, and the text left right after the tie. */
  const tail = (html: string): RegExp => new RegExp(`<span class="math-tail">\\.</span></span></span></span></span>${html}`);
  const lesson = r.html(createElement(LessonMarkdown, { text }));
  assert.match(lesson, tail(" Then go on\\."));
  const ending = r.html(createElement(LessonMarkdown, { text: "the factor is $0.8573$.", after: createElement("sup", null, "calc") }));
  assert.match(ending, /<span class="cite-keep"><span class="math-tie"><span class="katex">[\s\S]*<span class="math-tail">\.<\/span>[\s\S]*<\/span><sup>calc<\/sup><\/span>/);
  const note = r.html(createElement(NoteMarkdown, { body: text, known: new Set<string>(), onOpenNote: () => undefined, marks: [], sourceNumbers: new Map() }));
  assert.match(note, /<span class="math-tail">\.<\/span>/);
  // The full stop is drawn once: the dots shown are 1.08, 0.8573, the full stop after the formula, and "go on.".
  assert.equal(words(lesson.replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/, "")).match(/\./g)?.length, 4);
  // A formula with a word after it is left alone.
  assert.doesNotMatch(r.html(createElement(LessonMarkdown, { text: "Let $n$ be the size." })), /math-tie|math-tail/);
});

test("money inside a formula is drawn as one formula with its $, never as a red error, in lessons and in notes", () => {
  for (const text of [OPTION, PV_LINE]) {
    for (const html of [
      r.html(createElement(LessonMarkdown, { text })),
      r.html(createElement(NoteMarkdown, { body: text, known: new Set<string>(), onOpenNote: () => undefined, marks: [], sourceNumbers: new Map() })),
    ]) {
      assert.doesNotMatch(html, /katex-error/);
      assert.equal(html.match(/class="katex"/g)?.length, 1);
      // The visible part of the formula (KaTeX's own HTML, after its hidden MathML copy) shows the $ and the amount.
      const shown = words(html.replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/, ""));
      assert.match(shown, /\$(4,852\.77|2,572\.02)/);
      assert.doesNotMatch(shown, /\{,\}|\\/);
    }
  }
});
