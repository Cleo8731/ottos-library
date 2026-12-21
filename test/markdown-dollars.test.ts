// Money and maths in the same text (markdown-dollars.ts): a $ that is money stays a $ on screen, and a formula between dollar signs
// stays a formula. The two sentences from the user's screenshots (2026-12-06) are drawn by both renderers, lessons and notes.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { escapeMoneyDollars, holdsFormula, mathForScreens, holdsTable, insideFormula, learnerPieces, tableBlocks, undoubleTex } from "../src/shared/markdown-dollars.ts";
import { findSymbols, SYMBOL_GROUPS, symbolText } from "../src/shared/symbols.ts";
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

test("a line that holds only $$…$$ is split onto three lines for the screens; any other $$ is left as it is", () => {
  assert.equal(mathForScreens("Before.\n$$x = 1$$\nAfter, with $5."), "Before.\n$$\nx = 1\n$$\nAfter, with \\$5.");
  assert.equal(mathForScreens("- Item\n\n  $$ y = 2 $$"), "- Item\n\n  $$\n  y = 2\n  $$");
  assert.equal(mathForScreens("Inline $$x+y$$ here."), "Inline $$x+y$$ here.");
  assert.equal(mathForScreens("$$\nx\n$$"), "$$\nx\n$$");
  assert.equal(mathForScreens("```text\n$$x$$\n```"), "```text\n$$x$$\n```");
  // An answer choice that is a formula stays beside its button; a phrase drawn in line with more lines than one is still split.
  assert.equal(mathForScreens("$$x = 1$$", true), "$$x = 1$$");
  assert.equal(mathForScreens("Then:\n$$x = 1$$", true), "Then:\n$$\nx = 1\n$$");
});

test("a one-line $$…$$ is drawn as a formula set apart in lessons and in notes", () => {
  const display = /class="katex-display"/;
  assert.match(r.html(createElement(LessonMarkdown, { text: "So:\n\n$$x = 1$$" })), display);
  assert.doesNotMatch(r.html(createElement(LessonMarkdown, { text: "$$x = 1$$", inline: true })), display);
  assert.match(r.html(createElement(NoteMarkdown, { body: "So:\n$$x = 1$$\nThen go on.", known: new Set<string>(), onOpenNote: () => undefined, marks: [], sourceNumbers: new Map() })), display);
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

// ---- A learner's typed text: its formulas drawn, the rest as typed ----------------------------------------------------------

test("learnerPieces cuts typed work into words as typed and formulas, by the lessons' rules for money and code", () => {
  assert.deepEqual(learnerPieces("The hit rate is $\\frac{799}{800}$ = 0.99875.\nIt costs $5 and $10.\n  *not bold* C:\\Users"), [
    { kind: "words", text: "The hit rate is " },
    { kind: "formula", tex: "\\frac{799}{800}", display: false },
    { kind: "words", text: " = 0.99875.\nIt costs $5 and $10.\n  *not bold* C:\\Users" },
  ]);
  assert.deepEqual(learnerPieces("A\n$$\nx^2\n$$\nB `$a$` c"), [
    { kind: "words", text: "A\n" },
    { kind: "formula", tex: "\nx^2\n", display: true },
    { kind: "words", text: "\nB `$a$` c" },
  ]);
  assert.deepEqual(learnerPieces("```\nprice = $x + $y\n```\n$y$"), [
    { kind: "words", text: "```\nprice = $x + $y\n```\n" },
    { kind: "formula", tex: "y", display: false },
  ]);
  assert.deepEqual(learnerPieces("no maths here"), [{ kind: "words", text: "no maths here" }]);
  assert.deepEqual([holdsFormula("$x$"), holdsFormula("costs $5"), holdsFormula("$ x$"), holdsFormula("")], [true, false, false, false]);
});

test("insideFormula tells whether the cursor stands inside a formula", () => {
  const text = "so $a + b$ and $5 more";
  assert.equal(insideFormula(text, 5), true, "between the $ signs");
  assert.equal(insideFormula(text, 1), false);
  assert.equal(insideFormula(text, 17), false, "money is not a formula");
  assert.equal(insideFormula("$$", 1), true, "between the pair Formula puts in, a symbol goes in as its LaTeX");
});

test("undoubleTex makes a doubled backslash single before a command in an inline formula, and leaves everything else", () => {
  assert.equal(undoubleTex("The first term, $3x^2\\\\ln x$, is right."), "The first term, $3x^2\\ln x$, is right.");
  assert.equal(undoubleTex("$x^3\\\\cdot\\\\frac{1}{x}$ and $x^2$"), "$x^3\\cdot\\frac{1}{x}$ and $x^2$");
  assert.equal(undoubleTex("$$a \\\\b$$"), "$$a \\\\b$$", "a display formula may break its line");
  assert.equal(undoubleTex("$\\\\\\text{m}$"), "$\\\\\\text{m}$", "a line break and then a command");
  assert.equal(undoubleTex("Code `\"\\\\n\"` and no maths \\\\ln"), "Code `\"\\\\n\"` and no maths \\\\ln");
  assert.equal(undoubleTex("$3x^2\\ln x$"), "$3x^2\\ln x$");
  const matrix = "$\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}$";
  assert.equal(undoubleTex(matrix), matrix, "a matrix's row break is kept");
});

test("findSymbols finds a symbol by its name, its LaTeX or itself, across the groups", () => {
  const chars = (q: string): string[] => findSymbols(q).flatMap((g) => g.symbols.map((s) => s.char));
  assert.ok(chars("lambda").includes("λ"));
  assert.ok(chars("\\lambda").includes("λ"));
  assert.ok(chars("λ").includes("λ"));
  assert.deepEqual(chars("less than or equal"), ["≤"]);
  assert.deepEqual(chars("zzz"), []);
  assert.equal(findSymbols("").length, SYMBOL_GROUPS.length);
  for (const g of SYMBOL_GROUPS) for (const s of g.symbols) assert.ok(s.names.length > 0 && s.char !== "", `${g.name}: every symbol has a name`);
});

test("a formula may end in a command's closing space, and a spreadsheet's cells or a shell's names are not formulas", () => {
  const formulas = (text: string): string[] => learnerPieces(text).flatMap((p) => (p.kind === "formula" ? [p.tex] : []));
  assert.deepEqual(formulas("The area is $\\pi r^2$ and $2\\pi $."), ["\\pi r^2", "2\\pi "]);
  assert.deepEqual(formulas("Is it $x $?"), [], "a plain space before the $ still ends nothing");
  assert.deepEqual(formulas("In cell C2: =$A2*$B2"), []);
  assert.deepEqual(formulas("Run cp $HOME/a $HOME/b, then echo $HOME/$USER"), []);
  assert.deepEqual(formulas("the $n$th term"), ["n"]);
});

test("a picked symbol in a formula: a root takes the selection or puts the cursor in its braces, and a named command still lets the formula draw", () => {
  const sym = (name: string) => findSymbols(name).flatMap((g) => g.symbols).find((s) => s.names.includes(name))!;
  assert.deepEqual(symbolText(sym("square root"), true, ""), { text: "\\sqrt{}", back: 1 });
  assert.deepEqual(symbolText(sym("square root"), true, "9"), { text: "\\sqrt{9}", back: 0 });
  assert.deepEqual(symbolText(sym("cube root"), true, "x"), { text: "\\sqrt[3]{x}", back: 0 });
  assert.deepEqual(symbolText(sym("square root"), false, ""), { text: "√", back: 0 }, "outside a formula, the character");
  const pi = symbolText(sym("pi"), true, "").text;
  const typed = `The area is $2${pi}$.`;
  assert.deepEqual(learnerPieces(typed).flatMap((p) => (p.kind === "formula" ? [p.tex] : [])), [`2${pi}`]);
});

test("a table typed in Markdown's own way is a table, as a table block is, and a | that is not a table's stays as typed", () => {
  // A truth table typed by hand, then a line about it.
  const typed = "| Row | P | Q | P → Q |\n| --- | --- | --- | --- |\n| 1 | T | T | T |\n| 2 | T | F | F |\n\nRow 2 decides it.";
  const pieces = learnerPieces(typed);
  assert.deepEqual(pieces.map((p) => p.kind), ["table", "words"]);
  const table = pieces[0];
  assert.ok(table?.kind === "table");
  assert.equal(table.table.headings, true);
  assert.deepEqual(table.table.rows, [["Row", "P", "Q", "P → Q"], ["1", "T", "T", "T"], ["2", "T", "F", "F"]]);
  assert.ok(holdsTable(typed), "the Preview opens itself for it");
  const [block] = tableBlocks(typed);
  assert.equal(typed.slice(block?.start, block?.end), typed.split("\n\n")[0], "the table runs from its headings to its last row");
  // Bars of an absolute value, a | with no row of dashes under it, and a table inside a code block are not tables.
  for (const text of ["|x| = 3 and |y| = 4", "a | b\nc | d", "```\n| a | b |\n| --- | --- |\n```", "| a | b |\n| --- |"]) {
    assert.ok(!learnerPieces(text).some((p) => p.kind === "table"), text);
    assert.equal(holdsTable(text), false, text);
  }
});

test("a problem's plain double quotes are drawn as opening and closing marks, but not in code, maths or a learner's typed work", () => {
  const html = r.html(createElement(LessonMarkdown, { text: 'The verb means "to swim." Give its past form ("swam"), as **"bold"** and "`a \"b\"`".' }));
  assert.equal(words(html), "The verb means \u201cto swim.\u201d Give its past form (\u201cswam\u201d), as \u201cbold\u201d and \u201ca &quot;b&quot;\u201d.");
  assert.match(r.html(createElement(LessonMarkdown, { text: "Say \"hi\"", lines: true })), /Say &quot;hi&quot;/);
});
