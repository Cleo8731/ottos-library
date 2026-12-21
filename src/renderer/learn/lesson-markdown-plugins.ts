// Two small Markdown plugins for a lesson's text (remark: they change the parsed tree).
//
// `termMarks` turns ==term== into a span with the class "term": a defined term, drawn bold
// on a pale violet highlight. It is a text rule, not new Markdown syntax: it looks only at plain
// text (never code or maths), and needs a non-space next to each pair of marks, so a sentence
// that holds "a == b == c" is left alone. Ordinary **bold** is untouched.
//
// `citeSlot` puts a place at the very end of the text for the citation numbers, so a number
// follows the last word like a footnote number instead of standing on a line of its own. The
// last word and the slot are kept together on one line. A text that ends in a table, a code block
// or a formula has the slot on the sentence before it (the one that leads into it), when there is one.
// A figure's line holds no words, so the figures that end a text are passed over the same way.
import type { Paragraph, Parent, PhrasingContent, Root, RootContent } from "mdast";
import { FIGURE_ADDRESS } from "../../shared/figures.ts";

/** A node the plugins add; remark-rehype draws it from its `data.hName` and `data.hProperties`. */
interface Drawn {
  type: string;
  data: { hName: string; hProperties?: Record<string, unknown> };
  children: RootContent[];
}

/** ==term==: no space just inside either pair, and no equals sign or line break in the term. */
const TERM = /==([^=\s](?:[^=\n]*[^=\s])?)==/g;

function splitTerms(value: string): RootContent[] | null {
  const out: RootContent[] = [];
  let last = 0;
  for (const match of value.matchAll(TERM)) {
    const start = match.index ?? 0;
    if (start > last) out.push({ type: "text", value: value.slice(last, start) });
    const term: Drawn = { type: "term", data: { hName: "span", hProperties: { className: ["term"] } }, children: [{ type: "text", value: match[1] ?? "" }] };
    out.push(term as unknown as RootContent);
    last = start + match[0].length;
  }
  if (out.length === 0) return null;
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function markTerms(parent: Parent): void {
  const next: RootContent[] = [];
  for (const child of parent.children as RootContent[]) {
    if (child.type === "text") {
      next.push(...(splitTerms(child.value) ?? [child]));
      continue;
    }
    if ("children" in child) markTerms(child as Parent);
    next.push(child);
  }
  parent.children = next as Parent["children"];
}

/** The remark plugin for ==term==. */
export function termMarks(): (tree: Root) => void {
  return (tree) => markTerms(tree);
}

const SLOT: Drawn = { type: "citeSlot", data: { hName: "cite-slot" }, children: [] };

/** The paragraph that ends this node's text, when its last child leads to one (a paragraph, a list's last item, a quote). */
function lastParagraph(node: Parent): Paragraph | null {
  const last = node.children.at(-1) as RootContent | undefined;
  if (last === undefined) return null;
  if (last.type === "paragraph") return last;
  if (last.type === "list" || last.type === "listItem" || last.type === "blockquote") return lastParagraph(last);
  return null;
}

/** A paragraph that is nothing but one figure's line. */
function isFigureLine(node: RootContent | undefined): boolean {
  if (node?.type !== "paragraph" || node.children.length !== 1) return false;
  const only = node.children[0];
  return only?.type === "image" && FIGURE_ADDRESS.test(only.url);
}

/** The remark plugin that ends the text with the citation slot (drawn as a `cite-slot` element). */
export function citeSlot(): (tree: Root) => void {
  return (tree) => {
    // The words end before the figures that close the text.
    let end = tree.children.length;
    while (end > 0 && isFigureLine(tree.children[end - 1])) end--;
    const words: Parent = end === tree.children.length ? tree : { type: "root", children: tree.children.slice(0, end) };
    // A text that ends in a table, a code block or a formula: the slot goes on the paragraph of words just before it, past any figure
    // there, which must stay a paragraph of its own to be drawn. With no such paragraph the slot stands on its own.
    let before = words.children.length - 2;
    while (before >= 0 && isFigureLine(words.children[before])) before--;
    const prior = words.children[before];
    const paragraph = lastParagraph(words) ?? (prior?.type === "paragraph" ? prior : null);
    if (paragraph === null) tree.children.push({ type: "paragraph", children: [{ ...SLOT } as unknown as PhrasingContent] });
    else keepWithLastWord(paragraph);
  };
}

/**
 * Ends a paragraph with the slot, held on one line with the word before it (a `cite-keep` span, which
 * does not wrap), so a citation number never starts a line of its own. A last child that is not plain
 * text (a formula, a term, emphasis) is held whole.
 */
function keepWithLastWord(paragraph: Paragraph): void {
  const last = paragraph.children.pop();
  const kept: RootContent[] = [];
  if (last !== undefined && last.type === "text") {
    const split = /^([\s\S]*\s)?(\S+)$/.exec(last.value.replace(/\s+$/, ""));
    if (split !== null) {
      if (split[1] !== undefined) paragraph.children.push({ type: "text", value: split[1] });
      kept.push({ type: "text", value: split[2] as string });
    } else paragraph.children.push(last);
  } else if (last !== undefined) kept.push(last);
  kept.push({ ...SLOT } as unknown as RootContent);
  const keep: Drawn = { type: "citeKeep", data: { hName: "span", hProperties: { className: ["cite-keep"] } }, children: kept };
  paragraph.children.push(keep as unknown as PhrasingContent);
}

/**
 * `keepLines` keeps each line break inside a paragraph as a break, as a learner's typed work and the judge's reading of handwritten pages
 * have them: one step a line. Markdown alone would join those lines into one. Code and maths keep their own line breaks already.
 */
export function keepLines() {
  return (tree: Root): void => {
    breakLines(tree);
  };
}

function breakLines(node: Parent): void {
  const next: RootContent[] = [];
  for (const child of node.children as RootContent[]) {
    if (child.type === "text" && child.value.includes("\n")) {
      child.value.split("\n").forEach((part, i) => {
        if (i > 0) next.push({ type: "break" });
        if (part !== "") next.push({ type: "text", value: part });
      });
      continue;
    }
    if ("children" in child) breakLines(child as Parent);
    next.push(child);
  }
  node.children = next as Parent["children"];
}

/** Characters after which a double quote opens a quotation: the text's start, a space, an opening bracket or another opening mark. */
const OPENS_AFTER = /[\s([{\u2018\u201c\u2014\u2013/-]/;

/**
 * The remark plugin that writes each plain double quote in the words as an opening or a closing quotation mark (“ and ”), by what stands
 * before it, in reading order across bold, italics and links. Computer Modern, the face problem text is set in (styles.css, --task-font),
 * draws the plain sign as a closing mark, as TeX does, so "swam" read ”swam” (the agent, 2026-12-18). Code and maths keep their quotes.
 */
export function curlyQuotes(): (tree: Root) => void {
  return (tree) => {
    let before = "\n";
    const walk = (node: RootContent | Root): void => {
      if (node.type === "text") {
        node.value = node.value.replace(/"/g, (_, at: number, whole: string) => {
          const prev = at === 0 ? before : whole[at - 1];
          return prev === undefined || OPENS_AFTER.test(prev) ? "\u201c" : "\u201d";
        });
        if (node.value !== "") before = node.value.at(-1) as string;
        return;
      }
      if ("children" in node) {
        for (const child of node.children as RootContent[]) walk(child);
        // A paragraph, a list item or a cell ends: the next one starts afresh.
        if (node.type !== "root" && node.type !== "strong" && node.type !== "emphasis" && node.type !== "delete" && node.type !== "link") before = "\n";
        return;
      }
      // Code, a formula or a break: a word or a space stands there.
      before = node.type === "break" ? "\n" : "x";
    };
    walk(tree);
  };
}
