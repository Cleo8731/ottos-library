// Sets each sentence of a note apart by who stands behind it. The text the reader gets has
// every claim's sentence fenced (`withClaimRuns` in shared/claim-marks.ts). This Markdown
// plugin turns the fences into spans: a claim's sentence becomes `<span class="claim">` (CLAIM_RUN, below),
// and every other stretch of a paragraph, the note writer's own words, becomes
// `<span class="own">`. Both are drawn in ink: a claim is told apart by the number after it,
// not by a colour.
//
// Bold text outside a claim stays in ink, so a label such as "Why it matters." keeps its
// weight and colour. Paragraphs with no fence at all are the writer's own, too. A paragraph
// that is only a figure's line is the figure, not a sentence, and gets no span.
//
// A claim's number stays on the line of its sentence's last word. The number is a button, and a
// browser may break a line right before a button, which would start the next line with the
// number alone. So the last word and the number go into one `cite-keep` span, which does not
// wrap (styles.css), at the end of the claim's own span. A lesson keeps its citation numbers
// the same way (lesson-markdown-plugins.ts).
import type { Parent, Root } from "mdast";
import { RUN_END, RUN_ID_END, RUN_START } from "../../shared/claim-marks.ts";
import { FIGURE_ADDRESS } from "../../shared/figures.ts";

/** A Markdown node, as loosely as this file needs to treat one. */
interface AnyNode {
  type: string;
  value?: string;
  url?: string;
  children?: AnyNode[];
  data?: unknown;
}

/** The fence pieces in a stretch of text: a claim's start (with its id) or the end of the claim. */
const FENCES = new RegExp(`(${RUN_START}c\\d+${RUN_ID_END}|${RUN_END})`);
const START = new RegExp(`^${RUN_START}(c\\d+)${RUN_ID_END}$`);
const ANY_FENCE = new RegExp(`${RUN_START}c\\d+${RUN_ID_END}|${RUN_END}`, "g");

/** The element of a claim's run, which NoteMarkdown.tsx draws as a span: it is marked while the sentence's evidence is open. */
export const CLAIM_RUN = "claim-run";

export interface RunOptions {
  /** The mark's tone for each claim id; a "doubt" claim is drawn apart from the cited ones. */
  tones: ReadonlyMap<string, string>;
}

/** Which run a wrapper holds: a claim's id, or "own". */
const runKeys = new WeakMap<AnyNode, string>();

function hasFence(node: AnyNode): boolean {
  if (node.value !== undefined && new RegExp(ANY_FENCE.source).test(node.value)) return true;
  return node.children?.some(hasFence) ?? false;
}

/** Removes every fence left in code, headings, tables and other places that are not drawn as runs. */
function stripFences(node: AnyNode): void {
  if (node.value !== undefined) node.value = node.value.replace(ANY_FENCE, "");
  node.children?.forEach(stripFences);
}

function makeRun(key: string, child: AnyNode, options: RunOptions): AnyNode {
  const run: AnyNode = {
    type: "claimRun",
    data: key === "own" ? { hName: "span", hProperties: { className: ["own"] } } : { hName: CLAIM_RUN, hProperties: { claim: key, doubt: options.tones.get(key) === "doubt" } },
    children: [child],
  };
  runKeys.set(run, key);
  return run;
}

/** Emphasis of any kind, and a run made inside it: its words may be split between two nodes of the same kind. */
const SPLITTABLE = new Set(["strong", "emphasis", "delete", "claimRun"]);

/** Whether a node's last words are the run of the claim `key`: the claim's sentence ended inside this bold or italic text. */
function endsWithRun(node: AnyNode, key: string): boolean {
  const last = node.children?.at(-1);
  return last !== undefined && (runKeys.get(last) === key || (last.type !== "claimRun" && endsWithRun(last, key)));
}

/**
 * Takes the last word off the end of `children` and returns it: every node back to the last white space. Emphasis is split
 * where the white space is inside it; a formula, code and a link are taken whole. `stopped` is true when white space was
 * found, false when the nodes ran out first. `atEnd` is false when words already taken stand after these nodes.
 */
function takeLastWord(children: AnyNode[], atEnd = true): { kept: AnyNode[]; stopped: boolean } {
  const kept: AnyNode[] = [];
  while (children.length > 0) {
    const node = children.pop() as AnyNode;
    if (node.type === "text") {
      // White space between the sentence's end and its number would set the number apart from the word.
      const value = atEnd && kept.length === 0 ? (node.value ?? "").replace(/\s+$/, "") : (node.value ?? "");
      const word = /\S*$/.exec(value)?.[0] ?? "";
      if (word !== "") kept.unshift({ type: "text", value: word });
      if (word.length < value.length) {
        children.push({ type: "text", value: value.slice(0, value.length - word.length) });
        return { kept, stopped: true };
      }
    } else if (SPLITTABLE.has(node.type) && node.children !== undefined) {
      const rest = [...node.children];
      const inner = takeLastWord(rest, atEnd && kept.length === 0);
      if (inner.kept.length > 0) kept.unshift({ ...node, children: inner.kept });
      if (inner.stopped) {
        if (rest.length > 0) children.push({ ...node, children: rest });
        return { kept, stopped: true };
      }
    } else if (node.type === "break") {
      children.push(node);
      return { kept, stopped: true };
    } else {
      kept.unshift(node);
    }
  }
  return { kept, stopped: false };
}

/** Rewrites one paragraph's inline content into runs. */
function runsOfParagraph(paragraph: AnyNode, options: RunOptions): void {
  /** The claim the text now being read belongs to; null outside every claim. */
  let claim: string | null = null;

  const emit = (out: AnyNode[], node: AnyNode, inBold: boolean): void => {
    // A claim's own mark (the superscript link) is drawn as it is, held on one line with the last word of its sentence.
    if (node.type === "link" && node.url?.startsWith("#claim-")) {
      const sentence = out.at(-1);
      if (sentence?.children !== undefined && runKeys.get(sentence) === node.url.slice("#claim-".length)) {
        const { kept } = takeLastWord(sentence.children);
        sentence.children.push({ type: "citeKeep", data: { hName: "span", hProperties: { className: ["cite-keep"] } }, children: [...kept, node] });
      } else if (sentence !== undefined && sentence.type !== "link" && endsWithRun(sentence, node.url.slice("#claim-".length))) {
        // The sentence ended inside bold or italic text, so its span is in there: the last word is taken out of it, still bold.
        const { kept } = takeLastWord(out);
        out.push({ type: "citeKeep", data: { hName: "span", hProperties: { className: ["cite-keep"] } }, children: [...kept, node] });
      } else {
        // The sentence ended inside a link, so its span is in there: the mark stands after it.
        out.push(node);
      }
      return;
    }
    if (claim === null && (inBold || node.type === "strong")) {
      out.push(node);
      return;
    }
    const key = claim ?? "own";
    const last = out.at(-1);
    if (last !== undefined && runKeys.get(last) === key) last.children?.push(node);
    else out.push(makeRun(key, node, options));
  };

  const walk = (children: AnyNode[], inBold: boolean): AnyNode[] => {
    const out: AnyNode[] = [];
    for (const child of children) {
      if (child.type === "text") {
        for (const part of (child.value ?? "").split(FENCES)) {
          if (part === "") continue;
          const start = START.exec(part);
          if (start !== null) claim = start[1] ?? null;
          else if (part === RUN_END) claim = null;
          else emit(out, { type: "text", value: part }, inBold);
        }
      } else if (child.children !== undefined && hasFence(child)) {
        // A fence inside bold or a link: the run is made inside it, and the node stays whole.
        child.children = walk(child.children, inBold || child.type === "strong");
        out.push(child);
      } else {
        emit(out, child, inBold);
      }
    }
    return out;
  };

  paragraph.children = walk(paragraph.children ?? [], false);
}

/** Whether a paragraph holds one figure's line and nothing else. The reader draws such a paragraph as the figure (NoteMarkdown.tsx). */
function isFigureLine(paragraph: AnyNode): boolean {
  const parts = (paragraph.children ?? []).filter((c) => !(c.type === "text" && (c.value ?? "").replace(ANY_FENCE, "").trim() === ""));
  return parts.length === 1 && parts[0]?.type === "image" && FIGURE_ADDRESS.test(parts[0].url ?? "");
}

function visit(node: AnyNode, options: RunOptions): void {
  if (node.type === "paragraph") {
    if (isFigureLine(node)) stripFences(node);
    else runsOfParagraph(node, options);
    return;
  }
  if (node.children === undefined) {
    stripFences(node);
    return;
  }
  // Headings, table cells and the like are drawn as they are, without their fences.
  if (node.type === "heading" || node.type === "tableCell") {
    stripFences(node);
    return;
  }
  node.children.forEach((c) => visit(c, options));
}

/** The remark plugin: runs for a note that has claims. */
export function claimRuns(options: RunOptions): () => (tree: Root) => void {
  return () => (tree) => visit(tree as Parent as AnyNode, options);
}
