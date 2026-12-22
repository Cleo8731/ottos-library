// The app's own HTML-to-text converter (M39.2). It turns a web page into the plain text
// that claims quote from, keeping what a quote may need: headings (as `#` lines), lists,
// tables (as pipe rows), code (fenced blocks and backticks) and formulas (as `$...$`).
// Everything else a page carries (menus, scripts, styles, buttons) is dropped.
//
// The text is written as light Markdown, so a model reads it easily. Quotes are compared
// against this text, never against the page's HTML.
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { mathmlToTex } from "./mathml.ts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
type TextNode = DefaultTreeAdapterMap["textNode"];

export interface ConvertedPage {
  title: string;
  text: string;
}

/** Elements that carry no readable text of the page itself. */
const DROPPED = new Set(["script", "style", "noscript", "template", "canvas", "iframe", "head", "nav", "footer", "aside", "form", "button", "select", "dialog", "object", "embed", "audio", "video"]);
/**
 * What stands in the text where the page draws letters as a picture (an svg that places each one). Some books draw every formula this
 * way. Read in order, the letters of a matrix or a fraction would say something else; left out without a mark, a sentence with a hole in
 * it would read as whole.
 */
export const UNREAD_DRAWING = "[formula or drawing the app cannot read]";

/** How many such marks a text holds. */
export const unreadDrawings = (text: string): number => text.split(UNREAD_DRAWING).length - 1;

/** Landmark roles that mean page furniture. */
const DROPPED_ROLES = new Set(["navigation", "banner", "contentinfo", "complementary", "search"]);
const BLOCKS = new Set([
  "address", "article", "blockquote", "body", "center", "details", "dd", "div", "dl", "dt", "fieldset", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hr", "html", "li", "main", "ol", "p", "pre", "section", "summary", "table", "ul",
]);
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "dfn", "em", "i", "img", "kbd", "label", "mark", "math", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "svg", "time", "u", "var", "wbr", "br", "del", "ins"]);

const isElement = (n: Node): n is Element => "tagName" in n;
const isText = (n: Node): n is TextNode => n.nodeName === "#text";
const childrenOf = (n: Node): Node[] => ("childNodes" in n ? (n.childNodes as Node[]) : []);
const attr = (el: Element, name: string): string | undefined => el.attrs.find((a) => a.name === name)?.value;
const classes = (el: Element): string[] => (attr(el, "class") ?? "").split(/\s+/).filter((c) => c !== "");

/** Text inside an element, exactly as written (for code blocks). */
function rawText(n: Node): string {
  if (isText(n)) return n.value;
  if (isElement(n)) {
    if (n.tagName === "br") return "\n";
    if (n.tagName === "script" || n.tagName === "style") return "";
    // A code listing with line numbers keeps them in a cell of their own; they are not code.
    if (classes(n).includes("linenos") || classes(n).includes("lineno")) return "";
  }
  return childrenOf(n).map(rawText).join("");
}

/** The text of a link that only marks a place on its page: a chain, a pilcrow or a hash, alone. */
const PLACE_MARK = /^\s*(?:\u{1F517}|¶|#)\s*$/u;

function dropped(el: Element): boolean {
  // A script that holds a formula is kept; every other script is dropped.
  if (el.tagName === "script") return !/^math\/tex/.test(attr(el, "type") ?? "");
  if (DROPPED.has(el.tagName)) return true;
  // A drawing with no letters in it (an icon, a line) has nothing to read; one with letters leaves a mark.
  if (el.tagName === "svg" && findFirst(el, "text") === null) return true;
  if (el.attrs.some((a) => a.name === "hidden")) return true;
  const role = attr(el, "role");
  if (role !== undefined && DROPPED_ROLES.has(role)) return true;
  const cls = classes(el);
  // Page furniture that sites share: Wikipedia's edit links and numbered citations.
  if (cls.includes("mw-editsection") || cls.includes("noprint")) return true;
  if (el.tagName === "sup" && cls.includes("reference")) return true;
  // A link to its own place on the page, shown as a mark such as a chain or a pilcrow (textbooks put one after every paragraph).
  if (el.tagName === "a" && (cls.includes("permalink") || cls.includes("headerlink") || PLACE_MARK.test(rawText(el)))) return true;
  // A rendered formula shows twice: for the eye, and as markup. The text keeps the markup.
  if (cls.includes("katex-html")) return true;
  return false;
}

function findFirst(n: Node, tag: string): Element | null {
  for (const c of childrenOf(n)) {
    if (isElement(c) && c.tagName === tag) return c;
    const found = findFirst(c, tag);
    if (found !== null) return found;
  }
  return null;
}

function stripDisplayStyle(alt: string): string {
  return alt.trim().replace(/^\{\\displaystyle\s*([\s\S]*?)\}$/, "$1").trim();
}

/** The LaTeX a page of Wikipedia's current kind keeps on a formula: what its editor typed, in the element's data. Null without it. */
function sourceOf(math: Element): string | null {
  const data = attr(math, "data-mw");
  if (data === undefined) return null;
  try {
    const typed = (JSON.parse(data) as { body?: { extsrc?: unknown } }).body?.extsrc;
    return typeof typed === "string" && typed.trim() !== "" ? typed.replace(/\s+/g, " ").trim() : null;
  } catch {
    return null;
  }
}

/** The classes of pictures whose alt text is the LaTeX they were drawn from (QuickLaTeX and WordPress). */
const FORMULA_PICTURE = /^(?:ql-img-|latex$)/;

/** The TeX source of a formula element, or null when the element is not one. */
function formula(el: Element): string | null {
  const texIn = (n: Node): string | null => {
    if (isElement(n) && n.tagName === "annotation" && /tex/i.test(attr(n, "encoding") ?? "")) return rawText(n).trim();
    for (const c of childrenOf(n)) {
      const found = texIn(c);
      if (found !== null) return found;
    }
    return null;
  };
  const cls = classes(el);
  if (el.tagName === "script") {
    const type = attr(el, "type") ?? "";
    const body = rawText(el).trim();
    return /mode=display/.test(type) ? `$$${body}$$` : `$${body}$`;
  }
  const isMath = el.tagName === "math" || cls.includes("katex") || cls.includes("katex-display") || cls.includes("mwe-math-element");
  if (isMath) {
    const found = texIn(el);
    if (found !== null && found !== "") {
      const display = attr(el, "display") === "block" || cls.includes("katex-display");
      return display ? `$$${found}$$` : `$${found}$`;
    }
    // A fallback picture of the formula keeps its source in its alt text.
    const img = findFirst(el, "img");
    const alt = img === null ? undefined : attr(img, "alt");
    if (alt !== undefined && alt.trim() !== "") return `$${stripDisplayStyle(alt)}$`;
    if (el.tagName === "math") {
      const tex = (sourceOf(el) ?? stripDisplayStyle(attr(el, "alttext") ?? "")) || mathmlToTex(el).replace(/\s+/g, " ").trim();
      if (tex === "") return "";
      const mark = attr(el, "display") === "block" || cls.includes("mwe-math-element-block") ? "$$" : "$";
      return `${mark}${tex}${mark}`;
    }
    return null;
  }
  if (el.tagName === "img") {
    const alt = attr(el, "alt") ?? "";
    if (/^\{\\displaystyle/.test(alt.trim()) || cls.some((c) => /math/.test(c))) return `$${stripDisplayStyle(alt)}$`;
    if (alt.trim() !== "" && cls.some((c) => FORMULA_PICTURE.test(c))) {
      const mark = cls.includes("ql-img-displayed-equation") ? "$$" : "$";
      return `${mark}${alt.replace(/\s+/g, " ").trim()}${mark}`;
    }
    // Pages that older programs made from LaTeX show a formula as a picture whose alt text is its source, dollar signs and all.
    const source = /^(\$\$?)\s*([^$]+?)\s*\1$/.exec(alt.trim());
    if (source !== null) return `${source[1]}${source[2]}${source[1]}`;
  }
  return null;
}

function hasBlock(n: Node): boolean {
  return childrenOf(n).some((c) => isElement(c) && !dropped(c) && (BLOCKS.has(c.tagName) || hasBlock(c)));
}

function isBlock(el: Element): boolean {
  return BLOCKS.has(el.tagName) || (!INLINE.has(el.tagName) && hasBlock(el));
}

/** Inline text of a run of nodes: whitespace collapsed, code in backticks, formulas as TeX. */
function inline(nodes: Node[]): string {
  let out = "";
  for (const n of nodes) {
    if (isText(n)) {
      out += n.value.replace(/\s+/g, " ");
      continue;
    }
    if (!isElement(n) || dropped(n)) continue;
    const tex = formula(n);
    if (tex !== null) {
      out += tex;
    } else if (n.tagName === "br") {
      out += "\n";
    } else if (n.tagName === "code" || n.tagName === "kbd" || n.tagName === "samp") {
      const code = rawText(n).replace(/\s+/g, " ").trim();
      out += code === "" ? "" : `\`${code}\``;
    } else if (n.tagName === "sup" || n.tagName === "sub") {
      const inner = inline(childrenOf(n)).trim();
      const mark = n.tagName === "sup" ? "^" : "_";
      out += inner === "" ? "" : /^[\w+-]+$/.test(inner) ? `${mark}${inner}` : `${mark}(${inner})`;
    } else if (n.tagName === "img") {
      // A picture carries no text a quote could use.
    } else if (n.tagName === "svg") {
      out += UNREAD_DRAWING;
    } else if (isBlock(n)) {
      // A block inside inline text (a table or code listing in a link): flatten it.
      out += ` ${blocksOf([n]).join(" ").replace(/\s+/g, " ")} `;
    } else {
      out += inline(childrenOf(n));
    }
  }
  return out;
}

function tidyLine(s: string): string {
  return s.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

function fence(code: string, language: string): string {
  const body = code.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/\s+$/, "");
  const mark = body.includes("```") ? "~~~~" : "```";
  return `${mark}${language}\n${body}\n${mark}`;
}

function languageOf(pre: Element): string {
  const holders: Element[] = [pre, ...childrenOf(pre).filter(isElement)];
  for (const h of holders) {
    for (const c of classes(h)) {
      const m = /^(?:language|lang|highlight-source|brush:?)-([\w+#-]+)$/.exec(c);
      if (m !== null && m[1] !== undefined) return m[1] === "default" ? "" : m[1];
    }
  }
  return "";
}

function tableRows(table: Element): string[] {
  const rows: Element[] = [];
  const collect = (n: Node): void => {
    for (const c of childrenOf(n)) {
      if (!isElement(c) || dropped(c)) continue;
      if (c.tagName === "tr") rows.push(c);
      else if (c.tagName !== "table") collect(c);
    }
  };
  collect(table);
  const cells = rows.map((tr) =>
    childrenOf(tr)
      .filter((c): c is Element => isElement(c) && (c.tagName === "td" || c.tagName === "th") && !dropped(c))
      .map((c) => tidyLine(blocksOf(childrenOf(c)).join(" ")).replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")),
  );
  const width = Math.max(0, ...cells.map((r) => r.length));
  if (width === 0) return [];
  const lines = cells.map((r) => `| ${[...r, ...Array<string>(width - r.length).fill("")].join(" | ")} |`);
  // Markdown tables need a separator under the first row, the header.
  lines.splice(1, 0, `| ${Array<string>(width).fill("---").join(" | ")} |`);
  return lines;
}

/** The blocks (paragraphs, headings, lists, code, tables) of a run of nodes. */
function blocksOf(nodes: Node[]): string[] {
  const blocks: string[] = [];
  let run: Node[] = [];
  const flush = (): void => {
    const text = tidyLine(inline(run));
    if (text !== "") blocks.push(text);
    run = [];
  };
  for (const n of nodes) {
    if (!isElement(n)) {
      if (isText(n)) run.push(n);
      continue;
    }
    if (dropped(n)) continue;
    if (formula(n) !== null || !isBlock(n)) {
      run.push(n);
      continue;
    }
    flush();
    const tag = n.tagName;
    if (/^h[1-6]$/.test(tag)) {
      const text = tidyLine(inline(childrenOf(n))).replace(/\s*\n\s*/g, " ");
      if (text !== "") blocks.push(`${"#".repeat(Number(tag[1]))} ${text}`);
    } else if (tag === "pre") {
      blocks.push(fence(rawText(n), languageOf(n)));
    } else if (tag === "ul" || tag === "ol") {
      const items = childrenOf(n).filter((c): c is Element => isElement(c) && c.tagName === "li" && !dropped(c));
      const lines = items.map((li, i) => {
        const marker = tag === "ol" ? `${i + 1}. ` : "- ";
        const [first = "", ...rest] = blocksOf(childrenOf(li)).join("\n").split("\n");
        const pad = " ".repeat(marker.length);
        return [marker + first, ...rest.map((l) => (l === "" ? l : pad + l))].join("\n");
      });
      if (lines.length > 0) blocks.push(lines.join("\n"));
    } else if (tag === "table") {
      const rows = tableRows(n);
      if (rows.length > 0) blocks.push(rows.join("\n"));
    } else if (tag === "blockquote") {
      const inner = blocksOf(childrenOf(n)).join("\n\n");
      if (inner !== "") blocks.push(inner.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n"));
    } else if (tag === "hr") {
      blocks.push("---");
    } else {
      // Any other block (div, section, p, dl, dt, dd): its own blocks.
      blocks.push(...blocksOf(childrenOf(n)));
    }
  }
  flush();
  return blocks;
}

function find(n: Node, test: (el: Element) => boolean): Element | null {
  for (const c of childrenOf(n)) {
    if (isElement(c) && test(c)) return c;
    const found = find(c, test);
    if (found !== null) return found;
  }
  return null;
}

/** Turns a page's HTML into its title and its readable text. */
export function htmlToText(html: string): ConvertedPage {
  const doc = parse(html);
  // The page's own content: its main area if it has one, else its article, else its body.
  const root = find(doc, (el) => el.tagName === "main" || attr(el, "role") === "main") ?? find(doc, (el) => el.tagName === "article") ?? find(doc, (el) => el.tagName === "body") ?? doc;
  const blocks = blocksOf(isElement(root) ? [root] : childrenOf(root));
  const text = blocks.join("\n\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  const titleEl = find(doc, (el) => el.tagName === "title");
  const headline = /^# (.+)$/m.exec(text)?.[1];
  const title = (titleEl === null ? "" : rawText(titleEl).replace(/\s+/g, " ").trim()) || headline || "";
  return { title, text };
}
