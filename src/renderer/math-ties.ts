// A formula and the punctuation right after it stay on one line, in lessons and in notes. KaTeX draws a formula as a row of boxes, and
// a browser may break a line right after a box, so "… ≈ 0.8573." could end one line with the formula and start the next with the full
// stop alone (seen in a lesson, 2026-12-07).
//
// Two plugins do it. `mathTies` (remark, after remark-math) puts an inline formula and the punctuation that follows it into one
// `math-tie` span. `mathTails` (rehype, after rehype-katex) then moves that punctuation into the formula's last box, as a `math-tail`
// span set in the reading font at the text's size (styles.css). A box is never split, so the punctuation stays with the formula's end,
// while the formula can still wrap between its other boxes. Measured in Chromium on the lesson's own lines, at every column width from
// 150 to 640 pixels: a no-wrap span around both, or a word joiner before the full stop, left the full stop alone on a line, or pushed a
// long formula past the column's edge; the punctuation in the last box did neither. A formula that ends a lesson paragraph is held whole
// with its citation numbers (lesson-markdown-plugins.ts, cite-keep), so it does not wrap: it runs past the edge only in a column
// narrower than itself (a 229-pixel formula, at column widths up to 246 pixels). Letting it wrap there put the numbers alone on the
// next line at 31 of the widths, the fault cite-keep exists to stop.
// Every Markdown text that draws formulas (a lesson, a note, a source, a problem's statement) loads this file, so KaTeX's chemistry
// extension is loaded here for all of them: \ce{...} draws a formula or a reaction (Astra's answer-tools consult, 2026-12-18).
import "katex/contrib/mhchem";
import type { Element, ElementContent, Root as HtmlRoot } from "hast";
import type { Parent, Root, RootContent } from "mdast";

/** Punctuation that belongs to the formula before it: a full stop, a comma, a closing bracket or quote, a percent sign. */
const TRAILING = /^[.,;:!?)\]}%'"’”…]+/;

function tieMath(parent: Parent): void {
  const children = parent.children as RootContent[];
  const next: RootContent[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as RootContent;
    const after = children[i + 1];
    if (child.type === "inlineMath" && after?.type === "text") {
      const punct = TRAILING.exec(after.value)?.[0];
      if (punct !== undefined) {
        const tie = { type: "mathTie", data: { hName: "span", hProperties: { className: ["math-tie"] } }, children: [child, { type: "text", value: punct }] };
        next.push(tie as unknown as RootContent);
        const rest = after.value.slice(punct.length);
        if (rest !== "") next.push({ type: "text", value: rest });
        i++;
        continue;
      }
    }
    if ("children" in child) tieMath(child as Parent);
    next.push(child);
  }
  parent.children = next as Parent["children"];
}

/** The remark plugin; it runs after remark-math, which makes the `inlineMath` nodes. */
export function mathTies(): (tree: Root) => void {
  return (tree) => tieMath(tree);
}

const hasClass = (node: ElementContent | undefined, name: string): node is Element => {
  if (node?.type !== "element") return false;
  const classes = node.properties.className;
  return Array.isArray(classes) ? classes.includes(name) : classes === name;
};

/** The last box of a formula KaTeX drew: `.katex-html`'s last `.katex-base` (named `.base` before KaTeX 0.19). */
function lastBox(katex: Element): Element | null {
  const html = katex.children.find((c) => hasClass(c, "katex-html"));
  if (html === undefined || html.type !== "element") return null;
  const boxes = html.children.filter((c): c is Element => hasClass(c, "katex-base") || hasClass(c, "base"));
  return boxes.at(-1) ?? null;
}

function tailMath(parent: { children: ElementContent[] }): void {
  for (const child of parent.children) {
    if (child.type !== "element") continue;
    if (hasClass(child, "math-tie")) {
      const katex = child.children.find((c) => hasClass(c, "katex"));
      const punct = child.children.find((c) => c.type === "text");
      const box = katex !== undefined && katex.type === "element" ? lastBox(katex) : null;
      if (box !== null && punct !== undefined && punct.type === "text") {
        box.children.push({ type: "element", tagName: "span", properties: { className: ["math-tail"] }, children: [{ type: "text", value: punct.value }] });
        child.children = child.children.filter((c) => c !== punct);
      }
      continue;
    }
    tailMath(child);
  }
}

/** The rehype plugin; it runs after rehype-katex, which draws the formulas. */
export function mathTails(): (tree: HtmlRoot) => void {
  return (tree) => tailMath(tree as unknown as { children: ElementContent[] });
}
