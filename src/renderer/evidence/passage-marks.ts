// The rehype plugin that marks a citation's quoted words. passage.ts puts MARK_START and MARK_END around them in the Markdown; after
// Markdown and KaTeX have drawn the passage, this walks the drawn tree in reading order and wraps everything between the two in
// <mark>. A quote may run across a bold word, a formula or several list items, so the plugin keeps track of being inside a quote from
// one element to the next. passage.ts never puts a marker inside a formula, so a drawn formula is wrapped whole, and a formula set on
// its own line is given the class "marked" instead, since a block does not belong inside a <mark>.
import type { Element, ElementContent, Root, RootContent } from "hast";
import { MARK_END, MARK_START } from "./passage.ts";

/** Elements that hold other blocks or rows: whitespace between their children is not text, so it is never marked. */
const CONTAINERS = new Set(["root", "ul", "ol", "table", "thead", "tbody", "tr", "blockquote", "div", "pre"]);

/** Elements that are blocks of their own, whose words are marked one by one rather than the element wrapped whole. */
const BLOCKS = new Set([...CONTAINERS, "p", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6"]);

const holdsMarker = (node: RootContent | ElementContent): boolean =>
  node.type === "text" ? node.value.includes(MARK_START) || node.value.includes(MARK_END) : node.type === "element" && node.children.some(holdsMarker);

const classesOf = (el: Element): string[] => {
  const c: unknown = el.properties.className;
  return Array.isArray(c) ? c.map(String) : typeof c === "string" ? c.split(" ") : [];
};

const isDisplayFormula = (el: Element): boolean => classesOf(el).some((c) => c === "katex-display" || c === "math-display");

const markOf = (children: ElementContent[]): Element => ({ type: "element", tagName: "mark", properties: {}, children });

/** An element left with no words once the markers are taken out (a paragraph that held only a marker). */
const isBlank = (el: Element): boolean => el.children.every((c) => c.type === "text" && c.value.trim() === "");

export function quoteMarks(): (tree: Root) => void {
  return (tree) => {
    let inside = false;
    const walk = (parent: Root | Element): void => {
      const container = CONTAINERS.has(parent.type === "root" ? "root" : parent.tagName);
      const next: ElementContent[] = [];
      for (const child of parent.children as ElementContent[]) {
        if (child.type === "text") {
          for (const part of child.value.split(/([\uE000\uE001])/)) {
            if (part === MARK_START) inside = true;
            else if (part === MARK_END) inside = false;
            else if (part === "") continue;
            else if (container && part.trim() === "") next.push({ type: "text", value: part });
            else next.push(inside ? markOf([{ type: "text", value: part }]) : { type: "text", value: part });
          }
          continue;
        }
        if (child.type !== "element") {
          next.push(child);
          continue;
        }
        if (inside && !holdsMarker(child)) {
          if (isDisplayFormula(child)) next.push({ ...child, properties: { ...child.properties, className: [...classesOf(child), "marked"] } });
          else if (BLOCKS.has(child.tagName)) {
            walk(child);
            next.push(child);
          } else next.push(markOf([child]));
          continue;
        }
        walk(child);
        if (child.tagName === "p" && isBlank(child)) continue;
        next.push(child);
      }
      parent.children = next as typeof parent.children;
    };
    walk(tree);
  };
}
