// A saved source's passage as a citation shows it. A lesson keeps the quote with up to PASSAGE_CONTEXT characters of the saved
// text on each side, cut at a count. That text is the page as it was saved: Markdown with headings and lists, LaTeX in any of its
// forms (\(x\), \[x\], $x$, $$x$$, \begin{equation*}), a textbook's \amp inside an array, and permalink marks such as 🔗. Drawn as
// it is, the learner reads the page's typesetting instead of its words (docs/reviews/citation-consult/).
//
// So the passage is read here as a run of pieces: words, formulas and code. A formula or a piece of code is never cut in half, and a
// quote that starts or ends inside one is widened to the whole of it. The text is then given back as Markdown with every formula
// in the $ form KaTeX draws, every other $ escaped, headings turned into bold lines, and the quoted words between MARK_START and
// MARK_END, which the drawing step turns into <mark> (passage-marks.ts).
//
// Two views come out of one passage:
// - the short one: the sentences that hold the quote, and one more sentence on each side when it is short and belongs with it (the
//   same paragraph, no heading between). It is what the citation opens on.
// - the full one: all the saved text, from the first whole sentence to the last. "More context" shows it.
// A side that was cut at the count starts or ends at a sentence edge, past any half formula, and shows an ellipsis.
//
// Several quotes of one source that share their stretch of text are one passage with several marked stretches (mergePassages).
import { PASSAGE_CONTEXT, type QuoteCitation } from "../../shared/lesson.ts";
import { locateQuote } from "../../shared/locate-quote.ts";

/** Private-use characters that stand where marked words start and end, until passage-marks.ts turns them into <mark>. */
export const MARK_START = "\uE000";
export const MARK_END = "\uE001";

/**
 * The longest sentence (in characters of the saved text, formulas as typed) the short view adds on each side of the sentences that
 * hold the quote. A design measure: about one line and a half of the panel. Nothing is lost, since "More context" shows the rest.
 */
export const SIDE_SENTENCE = 180;

/** A passage of a source with the stretches to mark, in characters of `raw`. */
export interface Passage {
  raw: string;
  /** The quoted stretches, sorted, never overlapping. */
  marks: [number, number][];
  /** True when the saved text went on before (after) `raw` and was cut at the count. */
  cutStart: boolean;
  cutEnd: boolean;
  /** False when the saved source did not hold the quote, so `raw` is the quote alone, as the note gives it. */
  found: boolean;
}

/** What the panel draws: Markdown with marks, and whether the saved text has more before or after it. */
export interface PassageText {
  markdown: string;
  omitsBefore: boolean;
  omitsAfter: boolean;
}

export interface PassageViews {
  short: PassageText;
  /** The whole saved passage, when it holds more than the short view; null when the short view is all of it. */
  full: PassageText | null;
}

// ---- Reading the text as pieces --------------------------------------------------------------------------------------------

/** A run of the passage: words, a formula, or code. `open` marks a formula or code block the text ends inside. */
export interface Piece {
  kind: "text" | "math" | "code";
  start: number;
  end: number;
  /** A formula set on its own line, or a fenced code block. */
  display: boolean;
  open: boolean;
}

/** The LaTeX environments that are a formula of their own; the first three are only a frame KaTeX's display mode already gives. */
const MATH_FRAMES = new Set(["equation", "equation*", "displaymath"]);
const MATH_ENVIRONMENTS = new Set([
  ...MATH_FRAMES,
  "align",
  "align*",
  "gather",
  "gather*",
  "multline",
  "multline*",
  "alignat",
  "alignat*",
  "flalign",
  "flalign*",
  "eqnarray",
  "eqnarray*",
]);

const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})([^\n]*)/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

/** Where a fenced code block that opens at `start` ends (the end of its closing line), or null when it is never closed. */
function fenceEnd(raw: string, start: number, marks: string): number | null {
  let lineStart = raw.indexOf("\n", start);
  while (lineStart >= 0) {
    const next = raw.indexOf("\n", lineStart + 1);
    const line = raw.slice(lineStart + 1, next < 0 ? raw.length : next);
    const close = FENCE_CLOSE.exec(line)?.[1];
    if (close !== undefined && close[0] === marks[0] && close.length >= marks.length) return next < 0 ? raw.length : next;
    lineStart = next;
  }
  return null;
}

/**
 * Where a formula that opens with a single $ at `start` ends (the place of its closing $), by Pandoc's rules, which
 * markdown-dollars.ts also follows: a non-space right after the opening $, a non-space right before the closing one, no digit right
 * after it, and no blank line between. Null when the $ opens no formula (it is money).
 */
function dollarEnd(raw: string, start: number): number | null {
  if (!/\S/.test(raw[start + 1] ?? " ")) return null;
  for (let j = start + 1; j < raw.length; j++) {
    if (raw[j] === "\\") {
      j += 1;
      continue;
    }
    if (raw[j] !== "$") continue;
    const ok = /\S/.test(raw[j - 1] ?? " ") && !/\d/.test(raw[j + 1] ?? "") && !raw.slice(start, j).includes("\n\n");
    return ok ? j : null;
  }
  return null;
}

/** The passage cut into words, formulas and code, in order and with no gaps. */
export function piecesOf(raw: string): Piece[] {
  const out: Piece[] = [];
  let textStart = 0;
  let i = 0;
  const take = (kind: Piece["kind"], start: number, end: number, display: boolean, open = false): void => {
    if (start > textStart) out.push({ kind: "text", start: textStart, end: start, display: false, open: false });
    out.push({ kind, start, end, display, open });
    textStart = end;
    i = end;
  };
  while (i < raw.length) {
    if (i === 0 || raw[i - 1] === "\n") {
      const fence = FENCE_OPEN.exec(raw.slice(i, raw.indexOf("\n", i) < 0 ? raw.length : raw.indexOf("\n", i)));
      // A backtick fence's info string has no backtick in it; "```x```" on one line is a code span.
      if (fence !== null && !(fence[1]?.[0] === "`" && (fence[2] ?? "").includes("`"))) {
        const end = fenceEnd(raw, i, fence[1] ?? "```");
        take("code", i, end ?? raw.length, true, end === null);
        continue;
      }
    }
    const c = raw[i];
    if (c === "\\") {
      const next = raw[i + 1];
      if (next === "(" || next === "[") {
        const closer = next === "(" ? "\\)" : "\\]";
        const end = raw.indexOf(closer, i + 2);
        take("math", i, end < 0 ? raw.length : end + 2, next === "[", end < 0);
        continue;
      }
      const env = /^\\begin\{([a-zA-Z]+\*?)\}/.exec(raw.slice(i, i + 32))?.[1];
      if (env !== undefined && MATH_ENVIRONMENTS.has(env)) {
        const endTag = `\\end{${env}}`;
        const end = raw.indexOf(endTag, i);
        take("math", i, end < 0 ? raw.length : end + endTag.length, true, end < 0);
        continue;
      }
      // An escaped character (\$, \\) is part of the words.
      i += 2;
      continue;
    }
    if (c === "`") {
      const run = /^`+/.exec(raw.slice(i))?.[0] ?? "`";
      let close = raw.indexOf(run, i + run.length);
      while (close >= 0 && raw[close + run.length] === "`") close = raw.indexOf(run, close + run.length + 1);
      if (close >= 0) {
        take("code", i, close + run.length, false);
        continue;
      }
      i += run.length;
      continue;
    }
    if (c === "$") {
      if (raw[i + 1] === "$") {
        const end = raw.indexOf("$$", i + 2);
        if (end >= 0) {
          take("math", i, end + 2, true);
          continue;
        }
        i += 2;
        continue;
      }
      const end = dollarEnd(raw, i);
      if (end !== null) {
        take("math", i, end + 1, false);
        continue;
      }
    }
    i += 1;
  }
  if (textStart < raw.length) out.push({ kind: "text", start: textStart, end: raw.length, display: false, open: false });
  return out;
}

// ---- Where sentences start -----------------------------------------------------------------------------------------------------

/** How strongly a place parts the text: a new sentence, a new line, a new paragraph, or a heading, table or code block. */
type Stop = "sentence" | "line" | "paragraph" | "hard";
const RANK: Record<Stop, number> = { sentence: 0, line: 1, paragraph: 2, hard: 3 };

/** A line that is a heading or a row of a table: the short view never takes it in as a side sentence. */
const STANDS_APART = /^[ \t]*(?:#{1,6}[ \t]|\|)/;

/** What may start a sentence, after the space that ends the one before. */
const SENTENCE_START = /[A-Z0-9\\$("“‘'*]/;

/** The places where a sentence, a line or a paragraph starts, with how strongly each parts the text. */
export function stopsOf(raw: string, pieces: readonly Piece[]): Map<number, Stop> {
  const stops = new Map<number, Stop>();
  const add = (at: number, kind: Stop): void => {
    if (at <= 0 || at >= raw.length) return;
    const had = stops.get(at);
    if (had === undefined || RANK[kind] > RANK[had]) stops.set(at, kind);
  };
  const lineAt = (at: number): string => raw.slice(at, raw.indexOf("\n", at) < 0 ? raw.length : raw.indexOf("\n", at));
  for (const p of pieces) {
    if (p.kind === "code" && p.display) {
      add(p.start, "hard");
      add(p.end + 1, "hard");
      continue;
    }
    if (p.kind === "math") {
      // A formula that ends its sentence ("… \(n\text{.}\) Next …").
      if (/(?:[.!?]|\\text\{[.!?]\})\s*(?:\\\)|\\\]|\$\$?|\\end\{[a-zA-Z]+\*?\})$/.test(raw.slice(p.start, p.end))) {
        const space = /^[ \t]+/.exec(raw.slice(p.end))?.[0];
        if (space !== undefined && SENTENCE_START.test(raw[p.end + space.length] ?? "")) add(p.end + space.length, "sentence");
      }
      continue;
    }
    if (p.kind !== "text") continue;
    const text = raw.slice(p.start, p.end);
    for (const m of text.matchAll(/[.!?]['"’”)\]]*[ \t]+/g)) {
      const at = p.start + m.index + m[0].length;
      if (!SENTENCE_START.test(raw[at] ?? "")) continue;
      // "1. " or "a. " at the start of a line is a list's marker, not the end of a sentence.
      const lineStart = raw.lastIndexOf("\n", p.start + m.index) + 1;
      if (/^[ \t]*(?:\d+|[a-zA-Z])$/.test(raw.slice(lineStart, p.start + m.index))) continue;
      add(at, "sentence");
    }
    for (const m of text.matchAll(/\n/g)) {
      const at = p.start + m.index + 1;
      if (lineAt(at).trim() === "") continue;
      const before = raw.lastIndexOf("\n", at - 2) + 1;
      const previous = raw.slice(before, at - 1);
      const blankBefore = previous.trim() === "";
      if (STANDS_APART.test(lineAt(at)) || (!blankBefore && STANDS_APART.test(previous))) add(at, "hard");
      else add(at, blankBefore ? "paragraph" : "line");
      // A heading or table row's own line ends where the next line starts.
      if (blankBefore) {
        const beforeBlank = raw.lastIndexOf("\n", before - 2) + 1;
        if (STANDS_APART.test(raw.slice(beforeBlank, before - 1))) add(at, "hard");
      }
    }
  }
  return stops;
}

// ---- The two views -----------------------------------------------------------------------------------------------------------

/** The marks widened so none starts or ends inside a formula or code, then joined where they meet. */
function wholeMarks(marks: readonly [number, number][], pieces: readonly Piece[]): [number, number][] {
  const widened = marks
    .filter(([s, e]) => e > s)
    .map(([s, e]): [number, number] => {
      let start = s;
      let end = e;
      for (const p of pieces) {
        if (p.kind === "text") continue;
        if (p.start < start && start < p.end) start = p.start;
        if (p.start < end && end < p.end) end = p.end;
      }
      return [start, end];
    })
    .sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const m of widened) {
    const last = joined.at(-1);
    if (last !== undefined && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]);
    else joined.push([...m]);
  }
  return joined;
}

/** The first place at or after `from` where a word starts. */
function wordStartAfter(raw: string, from: number, limit: number): number {
  const space = raw.slice(from, limit).search(/\s\S/);
  return space < 0 ? from : from + space + 1;
}

/** The last place at or before `to` where a word ends. */
function wordEndBefore(raw: string, to: number, limit: number): number {
  const stretch = raw.slice(limit, to);
  const m = /\S\s+\S*$/.exec(stretch);
  return m === null ? to : limit + m.index + 1;
}

/** Where the full view starts and ends: past a formula cut in half and at a sentence edge, on a side that was cut at the count. */
function fullBounds(raw: string, pieces: readonly Piece[], places: readonly [number, Stop][], p: Passage, first: number, last: number): [number, number] {
  let lo = 0;
  if (p.cutStart) {
    // A formula the cut fell inside shows only its end: a closing \) or \end{…} before any opening one.
    const closer = /\\\)|\\\]|\\end\{[a-zA-Z]+\*?\}/.exec(raw.slice(0, first));
    const opener = /\\\(|\\\[|\\begin\{/.exec(raw.slice(0, first));
    const from = closer !== null && (opener === null || closer.index < opener.index) ? closer.index + closer[0].length : 0;
    // Past the rows of a table whose head was cut off.
    const stop = places.find(([at, kind]) => at >= from && at <= first && !(kind === "hard" && /^[ \t]*\|/.test(raw.slice(at))));
    lo = stop?.[0] ?? wordStartAfter(raw, from, first);
  }
  let hi = raw.length;
  const open = pieces.find((x) => x.open && x.start >= last);
  if (p.cutEnd || open !== undefined) {
    const to = open?.start ?? raw.length;
    const stop = [...places].reverse().find(([at]) => at <= to && at >= last);
    hi = stop?.[0] ?? (p.cutEnd ? wordEndBefore(raw, to, last) : to);
    // A heading whose text was cut off after it names nothing that is shown.
    for (let before = places.findLast(([at]) => at < hi); before !== undefined && before[0] > last; before = places.findLast(([at]) => at < hi)) {
      if (!/^[ \t]*#{1,6}[ \t]/.test(raw.slice(before[0], hi))) break;
      hi = before[0];
    }
  }
  return [lo, hi];
}

/** The short view's start and end: the sentences that hold the marks, and a short sentence of the same paragraph on each side. */
function shortBounds(places: readonly [number, Stop][], lo: number, hi: number, first: number, last: number): [number, number] {
  const inside = places.filter(([at]) => at > lo && at < hi);
  const startIndex = inside.findLastIndex(([at]) => at <= first);
  const endIndex = inside.findIndex(([at]) => at >= last);
  let start = startIndex < 0 ? lo : (inside[startIndex]?.[0] ?? lo);
  let end = endIndex < 0 ? hi : (inside[endIndex]?.[0] ?? hi);
  const joins = (kind: Stop | undefined): boolean => kind === "sentence" || kind === "line";
  if (startIndex >= 0 && joins(inside[startIndex]?.[1])) {
    const previous = startIndex > 0 ? (inside[startIndex - 1]?.[0] ?? lo) : lo;
    if (start - previous <= SIDE_SENTENCE) start = previous;
  }
  if (endIndex >= 0 && joins(inside[endIndex]?.[1])) {
    const next = inside[endIndex + 1]?.[0] ?? hi;
    if (next - end <= SIDE_SENTENCE) end = next;
  }
  return [start, end];
}

/** A formula as KaTeX draws it through remark-math: inline between single dollars, a display formula on lines of its own. */
function mathMarkdown(source: string, display: boolean): string {
  let inner = source;
  if (source.startsWith("\\(") || source.startsWith("\\[") || source.startsWith("$$")) inner = source.slice(2, -2);
  else if (source.startsWith("$")) inner = source.slice(1, -1);
  else {
    const env = /^\\begin\{([a-zA-Z]+\*?)\}/.exec(source)?.[1] ?? "";
    if (MATH_FRAMES.has(env)) inner = source.slice(`\\begin{${env}}`.length, -`\\end{${env}}`.length);
  }
  // A textbook's names for the characters HTML reserves, inside its arrays and inequalities.
  inner = inner.replace(/\\amp(?![a-zA-Z])/g, "&").replace(/\\lt(?![a-zA-Z])/g, "<").replace(/\\gt(?![a-zA-Z])/g, ">").trim();
  if (inner === "") return "";
  return display ? `\n\n$$\n${inner}\n$$\n\n` : `$${inner.replace(/\s*\n\s*/g, " ")}$`;
}

/** Words as Markdown: a $ that is not a formula's is money, and a < would start an HTML tag. */
function wordsMarkdown(text: string): string {
  return text.replace(/(?<!\\)\$/g, "\\$").replace(/</g, "&lt;");
}

/** A stand-in for a fenced code block while headings are made bold, so a # inside the code is left alone. */
const HELD = "\uE002";

/** The stretch from `from` to `to` as Markdown, the marks between MARK_START and MARK_END. */
function markdownOf(raw: string, pieces: readonly Piece[], marks: readonly [number, number][], from: number, to: number): string {
  const cuts = new Set<number>();
  for (const [s, e] of marks) {
    cuts.add(s);
    cuts.add(e);
  }
  const held: string[] = [];
  let out = "";
  let open = marks.some(([s, e]) => s < from && e > from);
  if (open) out += MARK_START;
  /** At a place in the text: closes a mark that ends there, then opens one that starts there (none at the view's end). */
  const at = (x: number, opens = true): void => {
    if (open && marks.some(([, e]) => e === x)) {
      out += MARK_END;
      open = false;
    }
    if (opens && !open && marks.some(([s]) => s === x)) {
      out += MARK_START;
      open = true;
    }
  };
  for (const p of pieces) {
    if (p.end <= from || p.start >= to) continue;
    if (p.kind === "text") {
      const a = Math.max(p.start, from);
      const b = Math.min(p.end, to);
      const points = [a, ...[...cuts].filter((x) => x > a && x < b).sort((x, y) => x - y), b];
      for (let k = 0; k + 1 < points.length; k++) {
        const x = points[k] as number;
        at(x);
        out += wordsMarkdown(raw.slice(x, points[k + 1]));
      }
      continue;
    }
    // A formula or code block the view would cut in half is left out (the view's edges are found so this never happens).
    if (p.start < from || p.end > to) continue;
    at(p.start);
    const source = raw.slice(p.start, p.end);
    if (p.kind === "math") out += p.open ? wordsMarkdown(source) : mathMarkdown(source, p.display);
    else if (p.display) {
      held.push(source);
      out += `\n\n${HELD}${held.length - 1}${HELD}\n\n`;
    } else out += source;
  }
  at(to, false);
  if (open) out += MARK_END;
  return tidyMarkdown(out).replace(new RegExp(`${HELD}(\\d+)${HELD}`, "g"), (_, n: string) => held[Number(n)] ?? "");
}

/** Headings as bold lines, a mark that starts a list item or heading moved past its marker, and no runs of blank lines. */
function tidyMarkdown(md: string): string {
  return md
    .replace(/(^|\n)([\uE000\uE001]*)[ \t]*#{1,6}[ \t]+([^\n]*?)[ \t#]*(?=\n|$)/g, (_, lead: string, marks: string, words: string) =>
      words.trim() === "" ? lead : `${lead}\n${marks}**${words.trim()}**\n\n`,
    )
    .replace(/(^|\n)([ \t]*)([\uE000\uE001]+)((?:[-*+]|\d+[.)])[ \t]+)/g, "$1$2$4$3")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The short and full views of a passage. */
export function passageViews(p: Passage): PassageViews {
  const pieces = piecesOf(p.raw);
  const marks = wholeMarks(p.marks, pieces);
  const first = marks[0]?.[0] ?? 0;
  const last = marks.at(-1)?.[1] ?? p.raw.length;
  const places = [...stopsOf(p.raw, pieces)].sort((a, b) => a[0] - b[0]);
  const [lo, hi] = fullBounds(p.raw, pieces, places, p, first, last);
  const [start, end] = shortBounds(places, lo, hi, first, last);
  const short: PassageText = {
    markdown: markdownOf(p.raw, pieces, marks, start, end),
    omitsBefore: start > lo || p.cutStart,
    omitsAfter: end < hi || p.cutEnd,
  };
  const full = start > lo || end < hi ? { markdown: markdownOf(p.raw, pieces, marks, lo, hi), omitsBefore: p.cutStart, omitsAfter: p.cutEnd } : null;
  return { short, full };
}

/**
 * The Markdown with an ellipsis where the saved text goes on past what is shown: before the first words or after the last, or on a
 * line of its own where a list, a formula, a table or code stands at that edge.
 */
export function withEllipses(text: PassageText): string {
  let md = text.markdown;
  if (text.omitsBefore) md = /^[\uE000\uE001]*(?:\d+[.)]\s|[-*+]\s|\$\$|\||`{3}|~{3})/.test(md) ? `…\n\n${md}` : `… ${md}`;
  if (text.omitsAfter) md = /(?:\$\$|\||`{3}|~{3})[\uE000\uE001]*$/.test(md) ? `${md}\n\n…` : `${md} …`;
  return md;
}

// ---- From a citation's quote -------------------------------------------------------------------------------------------------

/** Line breaks as \n, a PDF's page break as a paragraph break, permalink marks gone, and no half character at either edge. */
function tidySaved(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/\f/g, "\n")
    .replace(/[\uE000-\uE002]/g, "")
    .replace(/[ \t]*(?:\u{1F517}|¶)(?=\s|$)/gu, "")
    .replace(/^[\uDC00-\uDFFF]/, "")
    .replace(/[\uD800-\uDBFF]$/, "");
}

/** What a passage is made from: the quote, the saved text on each side of it, and whether the saved text goes on past either side. */
export interface PassageParts {
  before: string;
  text: string;
  after: string;
  cutStart: boolean;
  cutEnd: boolean;
  /** False when the saved source does not hold the quote: the quote is then shown alone. */
  found: boolean;
}

/** A passage from its parts, tidied, its quote marked. */
export function passageFrom(parts: PassageParts): Passage {
  const text = tidySaved(parts.text).trim();
  if (!parts.found) return { raw: text, marks: [[0, text.length]], cutStart: false, cutEnd: false, found: false };
  const before = tidySaved(parts.before);
  const after = tidySaved(parts.after);
  return { raw: before + text + after, marks: [[before.length, before.length + text.length]], cutStart: parts.cutStart, cutEnd: parts.cutEnd, found: true };
}

/** The passage a quote citation kept. A side as long as the lesson keeps was cut short; lessons from before `found` was kept count a quote with no context as not found. */
export function passageOf(quote: QuoteCitation): Passage {
  return passageFrom({
    before: quote.before,
    text: quote.text,
    after: quote.after,
    cutStart: quote.before.length >= PASSAGE_CONTEXT,
    cutEnd: quote.after.length >= PASSAGE_CONTEXT,
    found: quote.found ?? (quote.before !== "" || quote.after !== ""),
  });
}

/** A quote alone as Markdown, nothing marked: its formulas as maths, its headings as bold lines, its link marks gone. */
export function quoteMarkdown(text: string): string {
  const raw = tidySaved(text).trim();
  return markdownOf(raw, piecesOf(raw), [], 0, raw.length);
}

/** One passage of a source and the citations whose quotes it marks. */
export interface PassageGroup<K> {
  passage: Passage;
  keys: K[];
}

/** The marked words of a passage. */
const quotesOf = (p: Passage): string[] => p.marks.map(([s, e]) => p.raw.slice(s, e));

/** The places of these words in a text, compared with whitespace normalised; null when any is missing. */
function placesIn(raw: string, quotes: readonly string[]): [number, number][] | null {
  const out: [number, number][] = [];
  for (const q of quotes) {
    const m = locateQuote(raw, q);
    if (m === null) return null;
    out.push([m.start, m.end]);
  }
  return out;
}

/** The last words of a text, at least 24 characters from a word's start, to find where another passage takes it up. */
function tailOf(raw: string): string | null {
  const tail = raw.slice(-96);
  const words = tail.slice(tail.search(/\s\S/) + 1).trim();
  return words.length >= 24 ? words : null;
}

/**
 * Two passages of one source as one, when they share their stretch of text: one holds the other's quotes, or the first's text goes
 * on into the second's. Null when they do not meet, or the shared stretch cannot be found for sure.
 */
export function joinPassages(a: Passage, b: Passage): Passage | null {
  if (!a.found || !b.found) {
    if (a.raw === b.raw) return a;
    return null;
  }
  const inA = placesIn(a.raw, quotesOf(b));
  if (inA !== null) return { ...a, marks: wholeMarks([...a.marks, ...inA], []) };
  const inB = placesIn(b.raw, quotesOf(a));
  if (inB !== null) return { ...b, marks: wholeMarks([...b.marks, ...inB], []) };
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    const tail = tailOf(x.raw);
    const meet = tail === null ? null : locateQuote(y.raw, tail);
    // x's last words found in y: y's text after them is what follows x's.
    if (meet === null || meet.end >= y.raw.length) continue;
    const raw = x.raw + y.raw.slice(meet.end);
    const marks = placesIn(raw, [...quotesOf(x), ...quotesOf(y)]);
    if (marks === null) continue;
    return { raw, marks: wholeMarks(marks, []), cutStart: x.cutStart, cutEnd: y.cutEnd, found: true };
  }
  return null;
}

/** The quotes of one source as few passages as their text allows, each with the keys of the citations it marks, in first-seen order. */
export function mergePassages<K>(quotes: readonly { key: K; quote: QuoteCitation }[]): PassageGroup<K>[] {
  // In source order when the places are known, so a passage reads from top to bottom.
  const ordered = quotes.every((q) => q.quote.at !== undefined) ? [...quotes].sort((x, y) => (x.quote.at ?? 0) - (y.quote.at ?? 0)) : quotes;
  const groups: PassageGroup<K>[] = [];
  for (const { key, quote } of ordered) {
    const passage = passageOf(quote);
    if (passage.raw === "") continue;
    const joined = groups.findIndex((g) => joinPassages(g.passage, passage) !== null);
    const group = groups[joined];
    if (group === undefined) groups.push({ passage, keys: [key] });
    else groups[joined] = { passage: joinPassages(group.passage, passage) as Passage, keys: [...group.keys, key] };
  }
  return groups;
}
