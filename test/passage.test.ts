// A source's passage as a citation shows it (src/renderer/evidence/passage.ts): read as words, formulas and code; cut to whole
// sentences; and given back as Markdown with the quote between two markers. The page below is made up, in the shape a saved
// textbook page has: LaTeX in its several forms, permalink marks, headings and a numbered list.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { MARK_END, MARK_START, joinPassages, mergePassages, passageOf, passageViews, piecesOf, type Passage } from "../src/renderer/evidence/passage.ts";
import { PASSAGE_CONTEXT, type QuoteCitation } from "../src/shared/lesson.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

const PAGE = String.raw`### Definition 2.4.1 Binary search.
Let \(A\) be an array of \(n\) items sorted so that \(A[0]\le A[1]\le \cdots \le A[n-1]\text{,}\) and let \(x\) be the value sought. 🔗 🔗 Binary search finds a value in a sorted array. It keeps two indices \(lo\) and \(hi\) with \(0\le lo\le hi\le n\text{.}\) 🔗 At each step it compares \(x\) with \(A[m]\text{,}\) where \(m=\lfloor (lo+hi)/2 \rfloor\text{.}\) 🔗
1. If \(A[m]=x\text{,}\) the search stops. 🔗
2. If the middle item is too large, the search continues in the left half; if it is too small, in the right half. 🔗
3. Each comparison discards half of the remaining items. So at most \(\lceil \log_2 (n+1)\rceil\) comparisons are made. 🔗 🔗
### Activity 2.4.2 Tracing binary search.
In the following tasks, say which half of the array is kept after each comparison. 🔗
#### (a)
Consider the array \begin{equation*} A=\left[\begin{array}{ccc} 2\amp 3\amp 5\\ \end{array}\right] \end{equation*} and the value \(x=13\text{.}\) 🔗
### Subsection 2.4.3 Why halving is fast
Since \(2^{10}=1024\text{,}\) ten comparisons are enough for a thousand items, and twenty for a million. 🔗 Compare this with linear search, which may look at all \(n\) items. 🔗`;

/** A citation's quote as a lesson keeps it: the quote and PASSAGE_CONTEXT characters of the page on each side. */
function quoteOf(text: string, page = PAGE): QuoteCitation {
  const at = page.indexOf(text);
  assert.ok(at >= 0, `the page holds "${text}"`);
  return {
    sourceId: "web-95",
    text,
    before: page.slice(Math.max(0, at - PASSAGE_CONTEXT), at),
    after: page.slice(at + text.length, at + text.length + PASSAGE_CONTEXT),
    at,
    found: true,
  };
}

/** The Markdown with the markers shown as brackets, to read in an assertion. */
const shown = (md: string): string => md.replaceAll(MARK_START, "⟪").replaceAll(MARK_END, "⟫");

test("a formula or code is one piece, whatever form it is typed in, and money stays words", () => {
  const raw = String.raw`a \(x\) b \[y\] c $z$ d $$w$$ e \begin{align*} u \end{align*} f \(open`;
  assert.deepEqual(
    piecesOf(raw).filter((p) => p.kind === "math").map((p) => [raw.slice(p.start, p.end), p.display, p.open]),
    [
      [String.raw`\(x\)`, false, false],
      [String.raw`\[y\]`, true, false],
      ["$z$", false, false],
      ["$$w$$", true, false],
      [String.raw`\begin{align*} u \end{align*}`, true, false],
      [String.raw`\(open`, false, true],
    ],
  );
  const money = "It costs $5 and $10 to buy `a $b` here.";
  assert.deepEqual(
    piecesOf(money).map((p) => p.kind),
    ["text", "code", "text"],
  );
});

test("the short view is the quote's sentence with a short sentence each side, its formulas drawable and its marks gone", () => {
  const { short, full } = passageViews(passageOf(quoteOf("Binary search finds a value in a sorted array.")));
  assert.equal(
    shown(short.markdown),
    String.raw`Let $A$ be an array of $n$ items sorted so that $A[0]\le A[1]\le \cdots \le A[n-1]\text{,}$ and let $x$ be the value sought. ⟪Binary search finds a value in a sorted array.⟫ It keeps two indices $lo$ and $hi$ with $0\le lo\le hi\le n\text{.}$`,
  );
  assert.equal(short.omitsBefore, true, "the heading above is left for More context");
  assert.equal(short.omitsAfter, true);
  assert.ok(full !== null);
  assert.match(full.markdown, /^\*\*Definition 2\.4\.1 Binary search\.\*\*\n\n/, "a heading is a bold line of its own");
  assert.equal(full.omitsBefore, false, "the page's start was kept, so nothing comes before");
  assert.equal(full.omitsAfter, true);
  for (const md of [short.markdown, full.markdown]) {
    for (const raw of ["🔗", "\\(", "\\)", "###"]) assert.ok(!md.includes(raw), `${raw} is gone`);
  }
});

test("a side cut at the count starts at a whole sentence, past a formula cut in half, and never ends on a heading", () => {
  const quote = quoteOf("Each comparison discards half of the remaining items.");
  assert.ok(quote.before.length === PASSAGE_CONTEXT && !quote.before.startsWith("Let"), "the kept text before starts mid-paragraph");
  const { full } = passageViews(passageOf(quote));
  assert.ok(full !== null);
  assert.match(full.markdown, /^[A-Z]/, "it starts at the start of a sentence");
  assert.equal(full.omitsBefore, true);
  assert.ok(!/\*\*\(a\)\*\*$/.test(full.markdown), "the heading (a), whose text was cut off, is left out");
});

test("a display formula stands on its own lines, with a textbook's \\amp made an &", () => {
  const { short } = passageViews(passageOf(quoteOf("and the value")));
  assert.ok(short.markdown.includes("Consider the array\n\n$$\nA=\\left["), short.markdown);
  assert.ok(short.markdown.includes(String.raw`2& 3& 5`));
  assert.ok(!short.markdown.includes("equation*"), "the equation frame is left to KaTeX's display mode");
});

test("a quote that starts or ends inside a formula is widened to the whole formula", () => {
  const raw = String.raw`The rule \(a+b=c\) holds. Next.`;
  const at = raw.indexOf("b=c");
  const { short } = passageViews({ raw, marks: [[at, at + 3]], cutStart: false, cutEnd: false, found: true });
  assert.equal(shown(short.markdown), "The rule ⟪$a+b=c$⟫ holds. Next.");
});

test("a mark that starts a list item goes after the item's number, so the list stays a list", () => {
  const raw = "Steps:\n1. First step.\n2. Second step.";
  const at = raw.indexOf("2.");
  const { short } = passageViews({ raw, marks: [[at, raw.length]], cutStart: false, cutEnd: false, found: true });
  assert.ok(shown(short.markdown).includes("\n2. ⟪Second step.⟫"));
});

test("money and angle brackets in the words are escaped; a quote not found is the quote alone", () => {
  const raw = "It costs $5 if a<b. Then more.";
  const { short } = passageViews({ raw, marks: [[0, 18]], cutStart: false, cutEnd: false, found: true });
  assert.ok(short.markdown.includes("\\$5") && short.markdown.includes("a&lt;b"));
  const lost = passageOf({ sourceId: "web-01", text: "  Words the page lost. ", before: "", after: "" });
  assert.deepEqual(lost, { raw: "Words the page lost.", marks: [[0, 20]], cutStart: false, cutEnd: false, found: false });
  assert.equal(passageViews(lost).full, null);
});

test("evidence removes invisible characters before marking and joins quotes across printing styles", () => {
  const one = passageOf(quoteOf("ﬁrst", "A\u200B ﬁrst result.\n\u0088 Cafe\u0301’s rule."));
  const two = passageOf(quoteOf("Café's rule", "First result. Café's rule."));
  const joined = joinPassages(one, two)!;
  assert.equal(joined.raw, "A ﬁrst result.\n• Cafe\u0301’s rule.");
  assert.deepEqual(joined.marks.map(([start, end]) => joined.raw.slice(start, end)), ["ﬁrst", "Cafe\u0301’s rule"]);
});

test("two quotes in one stretch of a source are one passage with both marked, in the source's order", () => {
  const groups = mergePassages([
    { key: "c3", quote: quoteOf("Each comparison discards half of the remaining items.") },
    { key: "c2", quote: quoteOf("If the middle item is too large, the search continues in the left half; if it is too small, in the right half.") },
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0]?.keys, ["c2", "c3"]);
  const md = shown(passageViews(groups[0]?.passage as Passage).short.markdown);
  assert.ok(md.includes("2. ⟪If the middle item is too large"), md);
  assert.ok(md.includes("3. ⟪Each comparison discards half of the remaining items.⟫"), md);
});

test("quotes far apart stay two passages; quotes 360 to 720 characters apart join across their kept text", () => {
  const far = mergePassages([
    { key: 1, quote: quoteOf("Binary search finds a value in a sorted array.") },
    { key: 2, quote: quoteOf("Compare this with linear search") },
  ]);
  assert.equal(far.length, 2);
  // About 410 characters of words between the two quotes: more than one side's kept text, less than both sides'.
  const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
  const page = `Start here. ${words}. The first claim holds. ${words}. The second claim holds. ${words}.`;
  const first = quoteOf("The first claim holds.", page);
  const second = quoteOf("The second claim holds.", page);
  const joined = joinPassages(passageOf(first), passageOf(second));
  assert.ok(joined !== null, "the first passage's last words are found in the second's");
  assert.equal(joined.marks.length, 2);
  assert.deepEqual(
    joined.marks.map(([s, e]) => joined.raw.slice(s, e)),
    ["The first claim holds.", "The second claim holds."],
  );
});

// ---- Drawn ---------------------------------------------------------------------------------------------------------------------

let r: Renderer;
let EvidenceMarkdown: ComponentType<{ markdown: string; className: string }>;
before(async () => {
  r = await startRenderer();
  EvidenceMarkdown = (await r.load<{ EvidenceMarkdown: typeof EvidenceMarkdown }>("src/renderer/evidence/EvidenceMarkdown.tsx")).EvidenceMarkdown;
});
after(async () => {
  await r.close();
});

const drawn = (markdown: string): string => r.html(createElement(EvidenceMarkdown, { markdown, className: "passage" }));

test("the quoted words are drawn in <mark>, across a bold word, a formula and list items, with no marker left", () => {
  const html = drawn(`Before. ${MARK_START}A **bold** step and $x^2$.${MARK_END} After.`);
  assert.ok(!html.includes(MARK_START) && !html.includes(MARK_END));
  assert.match(html, /Before\. <mark>A <\/mark><mark><strong>bold<\/strong><\/mark><mark> step and <\/mark><mark><span class="math-tie"><span class="katex">/);
  assert.match(html, /<\/mark> After\./);
  const list = drawn(`1. One.\n2. ${MARK_START}Two.\n3. Three.${MARK_END}`);
  assert.match(list, /<li><mark>Two\.<\/mark><\/li>\s*<li><mark>Three\.<\/mark><\/li>/);
  assert.ok(!/<ol>\s*<mark>/.test(list), "the space between list items is not marked");
});

test("a display formula inside the quote is given the class marked, and a paragraph that held only a marker is gone", () => {
  const html = drawn(`${MARK_START}\n\n$$\nx = 1\n$$\n\nThe end.${MARK_END}`);
  assert.match(html, /class="katex-display marked"/);
  assert.ok(!/<p><\/p>/.test(html));
  assert.ok(!html.includes("<img"), "a passage loads no picture");
  assert.ok(!drawn("![x](https://example.org/a.png) and [a link](https://example.org)").includes("href"), "and links to nothing");
});
