import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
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
  assert.match(html, /<sup class="claim-ref tone-source"><button[^>]*aria-label="Source 2: Docs"[^>]*>2<\/button><\/sup>/);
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
  const body = "A fact.⟦c1⟧ The writer's words.\n\n![a ring of servers](figure:f1)\n\nMore words. Another fact.⟦c2⟧\n\n![what waits](figure:f2)\n\n![what is being drawn](figure:f3)";
  const figures = [
    { id: "f1", shows: "a ring of servers", state: "drawn", svg: "<svg xmlns='http://www.w3.org/2000/svg' width='100pt' height='50pt' viewBox='0 0 100 50'></svg>" },
    { id: "f2", shows: "what waits", state: "waiting" },
    { id: "f3", shows: "what is being drawn", state: "drawing" },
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
    assert.equal(html.match(/This figure is not drawn yet\./g)?.length, 1, "the waiting figure says so");
    assert.match(html, /<p class="note-figure-line" role="status"><span class="spinner" aria-hidden="true"><\/span>Drawing this figure…<\/p>/, "and so does the one whose drawing has begun");
    assert.doesNotMatch(html, /<span class="own"><\/span>/, "no empty run stands where a figure goes");
  }
});

test("a note with no claims is plain ink, with no runs", () => {
  const html = render({ body: "Just text with a **bold** word." });
  assert.doesNotMatch(html, /class="own"|class="claim/);
});

/** What an open panel is given by its mark (evidence-mark.ts). */
const ANCHOR = { panelId: "panel", mark: { current: null }, takeFocus: false, onClose() {}, onPointerEnter() {}, onPointerLeave() {} };

test("a source's mark says whether its panel is open, and the panel has a way out even when no evidence was returned", async () => {
  const html = render({ body: "A fact.⟦c1⟧", marks: [mark("c1", "(web: Primer)", "source", "web-01")] });
  assert.match(html, /<sup class="claim-ref tone-source"><button[^>]*aria-expanded="false"/);
  const { ClaimPanel } = await r.load<typeof import("../src/renderer/library/ClaimPanel.tsx")>("src/renderer/library/ClaimPanel.tsx");
  const missing = r.html(createElement(ClaimPanel, { detail: null, anchor: ANCHOR, numberOf: () => undefined, openerOf: () => undefined, known: new Set<string>(), onOpenNote() {} }));
  assert.match(missing, /popover="manual".*role="dialog".*>Close<.*could not be opened/);
});

test("figure failures have warning marks and both single and group retry actions", (t) => {
  const page = globalThis as Record<string, unknown>;
  page["document"] = { documentElement: {} };
  page["getComputedStyle"] = () => ({ getPropertyValue: () => "" });
  t.after(() => {
    delete page["document"];
    delete page["getComputedStyle"];
  });
  const figures = ["f1", "f2"].map((id) => ({ id, shows: "A chart", state: "failed", problem: "Missing chart" }));
  const html = render({ body: "![A](figure:f1)\n\n![B](figure:f2)", figures, noteId: "ab-01" });
  assert.equal(html.match(/note-figure-line is-failure/g)?.length, 2);
  assert.equal(html.match(/>Draw again</g)?.length, 2);
  assert.equal(html.match(/>Draw all again</g)?.length, 1);
});

const openPanel = async (detail: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<{ html: string; head: string; body: string }> => {
  const { ClaimPanel } = await r.load<{ ClaimPanel: ComponentType<Record<string, unknown>> }>("src/renderer/library/ClaimPanel.tsx");
  const html = r.html(
    createElement(ClaimPanel, {
      detail: { id: "c1", mark: "(a mark)", basisMark: "(a mark)", disputed: false, sentence: "The pressed sentence.", ...detail },
      anchor: ANCHOR,
      numberOf: () => 2,
      openerOf: () => undefined,
      known: new Set(["bf-02"]),
      onOpenNote: () => undefined,
      ...more,
    }),
  );
  const cut = html.indexOf("</header>");
  return { html, head: html.slice(0, cut), body: html.slice(cut) };
};
const QUOTE = { kind: "quote", sourceId: "web-01", sourceName: "Primer", title: "The primer's page", url: "https://example.com/primer", before: "before ", quote: "the words", after: " after", cutBefore: false, cutAfter: false, found: true, page: null };

test("a number in a note opens the window a lesson's number opens: the source by number and name, then its words", async () => {
  const web = await openPanel({ basis: QUOTE });
  assert.match(web.head, /class="evidence-number">2 <\/span><a class="link-button" href="https:\/\/example\.com\/primer"[^>]*>The primer&#x27;s page<\/a>/);
  assert.match(web.body, /<mark>the words<\/mark>/);
  // The sentence is marked in the text beside the window, and the mark's own spelling is for the note's file: neither is said here.
  assert.doesNotMatch(web.html, /pressed sentence|\(a mark\)/);
  // A file opens its row in Materials where that page can be shown, and is plain words elsewhere; with no title its short name stands.
  const file = { ...QUOTE, title: "", url: "", page: 12 };
  assert.match((await openPanel({ basis: file }, { openerOf: () => () => undefined })).head, /<button type="button" class="link-button">Primer<\/button><span class="evidence-where"> · page 12</);
  assert.match((await openPanel({ basis: file })).head, /<\/span>Primer<span class="evidence-where">/);
  // The source's own words stay as they are, dollar signs included.
  assert.match((await openPanel({ basis: { ...QUOTE, before: "a coupon of ", quote: "$50 a year", after: " until $1,000 is repaid" } })).body, /<mark>\$50 a year<\/mark>/);
  assert.match((await openPanel({ basis: { ...QUOTE, found: false } })).body, /does not hold these words/);
});

test("a sentence with no source says in words what it rests on, and shows the working or the statements it follows from", async () => {
  const computed = await openPanel({ basis: { kind: "computed", detail: "$1 + 50 = 51$" } });
  assert.match(computed.head, /Worked out in this note/);
  assert.doesNotMatch(computed.head, /evidence-number/);
  assert.match(computed.body, /class="evidence-working".*class="katex"/);

  // Each statement is drawn as the note draws it: maths with money, bold and links, inline.
  const sentence = "The **present value** of [the bond](bf-02) is $PV = \\$1{,}000/1.05^{3} = \\$863.84$.";
  const reasoned = await openPanel({ basis: { kind: "reasoned", from: [{ id: "c2", sentence }, { id: "c3", sentence: "" }] } });
  assert.match(reasoned.head, /Follows from other statements in this note/);
  assert.doesNotMatch(reasoned.body, /katex-error|c2|c3/);
  assert.equal(reasoned.body.match(/class="katex"/g)?.length, 1);
  const shown = reasoned.body.replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/, "").replace(/<[^>]+>/g, "");
  assert.match(shown, /\$863\.84/);
  assert.doesNotMatch(shown, /\*\*|\|\$PV/);
  assert.match(reasoned.body, /<li class="evidence-note-text"><span class="note-inline">The <strong>present value<\/strong> of <a class="note-link"/);
});

test("a sentence in doubt says so first, and tells its own dispute from one it rests on", async () => {
  const basis = { kind: "reasoned", from: [{ id: "c2", sentence: "An earlier fact." }] };
  // In the head, over the name: the body opens scrolled to the quoted words.
  const own = await openPanel({ mark: "(disputed)", disputed: true, basis });
  assert.match(own.head, /<b>Disputed\.<\/b> Trustworthy sources disagree about this, so the app does not teach or test it\..*Follows from other statements/);
  assert.match(own.body, /An earlier fact/);
  const rests = await openPanel({ mark: "(disputed)", disputed: false, basis });
  assert.match(rests.head, /<b>Disputed\.<\/b> This rests on a statement that trustworthy sources disagree about/);
  assert.doesNotMatch((await openPanel({ basis })).html, /Disputed/);
});

test("a redraw of the page keeps every link and number of the note, so the keyboard keeps its place", async (t) => {
  // Only what React needs to put a text on a page, with a count of the elements it makes.
  let made = 0;
  const noop = (): void => {};
  const doc = {
    addEventListener: noop,
    createTextNode: () => ({}),
    createElement: (tagName: string): object => {
      made++;
      return { nodeType: 1, tagName, ownerDocument: doc, namespaceURI: "http://www.w3.org/1999/xhtml", addEventListener: noop, appendChild: noop, removeChild: noop, insertBefore: noop, removeAttribute: noop, setAttribute: noop };
    },
  };
  Object.assign(globalThis, { window: { HTMLIFrameElement: class {} } });
  t.after(() => void Reflect.deleteProperty(globalThis, "window"));
  const root = createRoot(doc.createElement("div") as Element);
  // A page draws its note with new functions each time, as when the scroll reaches another part.
  const draw = (): void =>
    flushSync(() =>
      root.render(
        createElement(NoteMarkdown, {
          body: "A link to [another note](cd-02) and a fact.⟦c1⟧",
          known: new Set(["cd-02"]),
          onOpenNote: () => undefined,
          evidence: { read: () => Promise.resolve(null), panel: () => null },
          marks: [mark("c1", "(web: Docs)", "source", "web-01")],
          sourceNumbers: new Map([["web-01", 1]]),
        }),
      ),
    );
  draw();
  const first = made;
  assert.ok(first > 4, "the note is on the page");
  draw();
  assert.equal(made, first, "nothing is made again");
  root.unmount();
  await new Promise<void>((resolve) => setImmediate(resolve));
});
