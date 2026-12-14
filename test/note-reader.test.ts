import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { ClaimMark } from "../src/shared/courses.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let NoteMarkdown: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  NoteMarkdown = (await r.load<{ NoteMarkdown: typeof NoteMarkdown }>("src/renderer/library/NoteMarkdown.tsx")).NoteMarkdown;
});
after(async () => {
  await r.close();
});

const mark = (id: string, text: string, tone: ClaimMark["tone"], source: string | null = null): ClaimMark => ({ id, text, tone, source });
const render = (props: Record<string, unknown>): string => r.html(createElement(NoteMarkdown, { known: new Set<string>(), onOpenNote: () => undefined, ...props }));

test("a sentence a source backs is set apart from the writer's own, and its superscript is the source's number", () => {
  const body = "Intro by the writer. A fact.⟦c1⟧ More of the writer's words. Another fact.⟦c2⟧";
  const html = render({
    body,
    marks: [mark("c1", "(web: Docs)", "source", "web-07"), mark("c2", "(web: Manual)", "source", "web-03")],
    sourceNumbers: new Map([["web-03", 1], ["web-07", 2]]),
  });
  assert.match(html, /<span class="own">Intro by the writer\. <\/span><span class="claim" data-claim="c1">A <span class="cite-keep">fact\.<sup/);
  assert.match(html, /<span class="own"> More of the writer&#x27;s words\. <\/span>/);
  assert.match(html, /<sup class="claim-ref tone-source"><button[^>]*title="\(web: Docs\)"[^>]*>2<\/button><\/sup>/);
  assert.match(html, /<span class="claim" data-claim="c2">Another <span class="cite-keep">fact\.<sup[^>]*><button[^>]*>1<\/button><\/sup><\/span><\/span>/);
  assert.doesNotMatch(html, /\uE000|\uE001|\uE002/, "no fence is left in the text");
});

test("bold labels stay in ink, list items stay list items, and a computed claim shows an equals sign", () => {
  const body = "**Why it matters.** The writer says so.\n\n- **Round robin:** spreads requests.⟦c1⟧\n- A line of the writer's own.\n- Sum is four.⟦c2⟧";
  const html = render({ body, marks: [mark("c1", "(web: Docs)", "source", "web-01"), mark("c2", "(computed)", "computed")], sourceNumbers: new Map([["web-01", 1]]) });
  assert.match(html, /<strong>Why it matters\.<\/strong><span class="own"> The writer says so\.<\/span>/);
  assert.match(html, /<li><span class="claim" data-claim="c1"><strong>Round robin:<\/strong> spreads <span class="cite-keep">requests\.<sup/);
  assert.match(html, /<li><span class="own">A line of the writer&#x27;s own\.<\/span><\/li>/);
  assert.match(html, />=<\/button>/);
});

test("a disputed claim keeps its own look and a question mark", () => {
  const html = render({ body: "A doubtful fact.⟦c1⟧", marks: [mark("c1", "(disputed)", "doubt")] });
  assert.match(html, /<span class="claim doubt" data-claim="c1">A doubtful <span class="cite-keep">fact\.<sup/);
  assert.match(html, /<sup class="claim-ref tone-doubt"><button[^>]*>\?<\/button>/);
});

test("a claim's number is held on one line with the last word of its sentence", () => {
  const keep = (body: string): string => /<span class="cite-keep">(.*?)<sup/.exec(render({ body, marks: [mark("c1", "(web: Docs)", "source", "web-01")], sourceNumbers: new Map([["web-01", 1]]) }))?.[1] ?? "(none)";
  assert.equal(keep("The cache is then updated in the database.⟦c1⟧"), "database.");
  assert.equal(keep("Yes.⟦c1⟧"), "Yes.", "a sentence of one word is held whole");
  // The white space is inside the bold text: only its last word is held, still bold, with the full stop after it.
  assert.equal(keep("This is called **consistent hashing**.⟦c1⟧"), "<strong>hashing</strong>.");
  assert.equal(keep("The answer is **never shared**⟦c1⟧"), "<strong>shared</strong>");
  assert.equal(keep("It is set with `max-age`.⟦c1⟧"), "<code>max-age</code>.", "code is never split");
  // A full stop inside the bold text: the bold still closes, and the last word is held with the number, still bold.
  const inBold = render({ body: "Intro. The answer is **never shared.**⟦c1⟧ More.", marks: [mark("c1", "(web: Docs)", "source", "web-01")], sourceNumbers: new Map([["web-01", 1]]) });
  assert.doesNotMatch(inBold, /\*/, "no asterisk is left in the text");
  assert.match(inBold, /<strong><span class="claim" data-claim="c1">never <\/span><\/strong><span class="cite-keep"><strong><span class="claim" data-claim="c1">shared\.<\/span><\/strong><sup/);
  assert.match(inBold, /<\/sup><\/span><span class="own"> More\.<\/span>/);
  // One bold word: the space before it stays, so the word before is not drawn against it.
  const oneWord = render({ body: "It is **shared.**⟦c1⟧", marks: [mark("c1", "(web: Docs)", "source", "web-01")], sourceNumbers: new Map([["web-01", 1]]) });
  assert.match(oneWord, /<span class="claim" data-claim="c1">It is <\/span><span class="cite-keep"><strong><span class="claim" data-claim="c1">shared\.<\/span><\/strong><sup/);
  // A formula that ends the sentence is held whole, and its full stop is still moved into its last box (math-ties.ts).
  const formula = keep("The cost is $n^2$.⟦c1⟧");
  assert.ok(formula.startsWith('<span class="math-tie">') && formula.includes('<span class="math-tail">.</span>'), formula.slice(0, 80));
});

test("a figure's line is drawn as the figure in a note with sourced sentences too, and in one without", (t) => {
  const body = "A fact.⟦c1⟧ The writer's words.\n\n![a ring of servers](figure:f1)\n\nMore words. Another fact.⟦c2⟧\n\n![what waits](figure:f2)";
  const figures = [
    { id: "f1", shows: "a ring of servers", state: "drawn", svg: "<svg xmlns='http://www.w3.org/2000/svg' width='100pt' height='50pt' viewBox='0 0 100 50'></svg>" },
    { id: "f2", shows: "what waits", state: "waiting" },
  ];
  const marks = [mark("c1", "(web: Docs)", "source", "web-01"), mark("c2", "(web: Docs)", "source", "web-01")];
  // A drawn figure reads the look's colours from the page; this page has none, so the figure keeps its own.
  const page = globalThis as Record<string, unknown>;
  page["document"] = { documentElement: {} };
  page["getComputedStyle"] = () => ({ getPropertyValue: () => "" });
  t.after(() => {
    delete page["document"];
    delete page["getComputedStyle"];
  });
  for (const html of [render({ body, marks, sourceNumbers: new Map([["web-01", 1]]), figures, noteId: "sd-03" }), render({ body: body.replace(/⟦c\d⟧/g, ""), figures, noteId: "sd-03" })]) {
    assert.match(html, /<figure class="note-figure"[^>]*><img[^>]*alt="a ring of servers"/, "the drawn figure is there");
    assert.match(html, /<button[^>]*class="note-figure-ask"[^>]*title="Draw again"/, "with its button to have it drawn again");
    assert.match(html, /This figure is not drawn yet\./, "the waiting figure says so");
    assert.doesNotMatch(html, /<span class="own"><\/span>/, "no empty run stands where a figure goes");
  }
});

test("a note with no claims is plain ink, with no runs", () => {
  const html = render({ body: "Just text with a **bold** word." });
  assert.doesNotMatch(html, /class="own"|class="claim/);
});

test("the claim panel draws the claim's sentence as the note does: maths with money, bold and links, inline; the quote stays the source's words", async () => {
  const { ClaimPanel } = await r.load<{ ClaimPanel: ComponentType<Record<string, unknown>> }>("src/renderer/library/ClaimPanel.tsx");
  const panel = (detail: Record<string, unknown>): string =>
    r.html(createElement(ClaimPanel, { detail: { id: "c1", mark: "(pdf: Ch. 5)", basisMark: "(pdf: Ch. 5)", disputed: false, ...detail }, onClose: () => undefined, known: new Set(["bf-02"]), onOpenNote: () => undefined }));
  const sentence = "The **present value** of [the bond](bf-02) is $PV = \\$1{,}000/1.05^{3} = \\$863.84$.";
  const quoted = panel({ sentence, basis: { kind: "quote", sourceName: "Ch. 5", title: "", url: "", before: "a coupon of ", quote: "$50 a year", after: " until $1,000 is repaid", page: 12 } });
  const head = quoted.slice(quoted.indexOf('class="claim-sentence"'), quoted.indexOf("</header>"));
  // One formula, drawn whole with its dollar signs: no KaTeX error, no stray $ or backslash in the words around it.
  assert.doesNotMatch(head, /katex-error/);
  assert.equal(head.match(/class="katex"/g)?.length, 1);
  const shown = head.replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/, "").replace(/<[^>]+>/g, "");
  assert.match(shown, /\$863\.84/);
  assert.doesNotMatch(shown, /\*\*|\|\$PV/);
  // Bold is bold, the note id is a link, and the sentence is inline: no paragraph of its own.
  assert.match(head, /<strong>present value<\/strong>/);
  assert.match(head, /class="note-link"/);
  assert.doesNotMatch(head, /<p[ >]/);
  // The source's own words stay as they are, dollar signs included.
  assert.match(quoted, /<mark>\$50 a year<\/mark>/);
  // A reasoned claim's earlier sentences are drawn the same way.
  const reasoned = panel({ sentence: "So it is worth less.", basis: { kind: "reasoned", from: [{ id: "c2", sentence: "Here $r = 5\\%$." }] } });
  assert.doesNotMatch(reasoned, /katex-error|\$r/);
  assert.equal(reasoned.match(/class="katex"/g)?.length, 1);
});

test("the claim panel says what a claim rests on once: the sum and the source's link stand on the mark's line", async () => {
  const { ClaimPanel } = await r.load<{ ClaimPanel: ComponentType<Record<string, unknown>> }>("src/renderer/library/ClaimPanel.tsx");
  const panel = (basisMark: string, basis: Record<string, unknown>, doubt: { mark?: string; disputed?: boolean } = {}): string =>
    r.html(createElement(ClaimPanel, { detail: { id: "c1", mark: doubt.mark ?? basisMark, basisMark, disputed: doubt.disputed ?? false, sentence: "A fact.", basis }, onClose: () => undefined, known: new Set<string>(), onOpenNote: () => undefined }));
  const statusOf = (html: string): string => /<p class="claim-status">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";

  // A sum the app worked out follows its mark, with no box and no second saying of "worked out".
  const computed = panel("(computed)", { kind: "computed", detail: "1 + 50 = 51" });
  assert.match(statusOf(computed), /<b>\(computed\)<\/b> <code>1 \+ 50 = 51<\/code>/);
  assert.doesNotMatch(computed, /Worked out|claim-quote/);

  // A source is named by its mark alone; the page's title is the link to it.
  const quote = { kind: "quote", sourceName: "Primer", before: "before ", quote: "the words", after: " after", page: null };
  const web = panel("(web: Primer)", { ...quote, title: "The primer's page", url: "https://example.com/primer" });
  assert.match(statusOf(web), /<b>\(web: Primer\)<\/b> <a href="https:\/\/example\.com\/primer"[^>]*>The primer&#x27;s page<\/a>/);
  assert.equal(web.match(/Primer/g)?.length, 1, "the source's name is said once");
  assert.match(statusOf(panel("(web: Primer)", { ...quote, title: "", url: "https://example.com/primer" })), />Open the page<\/a>/);
  // A file has no page to open: its title is plain words, and with no title the mark stands alone.
  assert.match(statusOf(panel("(pdf: Ch. 5, p. 12)", { ...quote, title: "Bonds", url: "" })), /<\/b><span class="muted"> Bonds<\/span>$/);
  assert.equal(statusOf(panel("(pdf: Ch. 5, p. 12)", { ...quote, title: "", url: "" })), "<b>(pdf: Ch. 5, p. 12)</b>");

  // A reasoned claim's mark says it follows from other claims; the box lists them and says nothing more.
  const reasoned = panel("(beyond the source, from c2)", { kind: "reasoned", from: [{ id: "c2", sentence: "An earlier fact." }] });
  assert.doesNotMatch(reasoned, /Follows from/);
  assert.match(reasoned, /<code>c2<\/code>/);
  assert.equal(reasoned.match(/class="claim-status"/g)?.length, 1);

  // A claim in doubt is marked "(disputed)" in the note; the panel says that, and then what the claim rests on.
  const doubted = panel("(beyond the source, from c2)", { kind: "reasoned", from: [{ id: "c2", sentence: "An earlier fact." }] }, { mark: "(disputed)", disputed: true });
  const lines = [...doubted.matchAll(/<p class="claim-status">([\s\S]*?)<\/p>/g)].map((m) => m[1] ?? "");
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? "", /^<b>\(disputed\)<\/b><span class="muted"> Trustworthy sources disagree/);
  assert.equal(lines[1], "<b>(beyond the source, from c2)</b>");
});
