// Money and maths in the same text. The writers put maths between dollar signs ($x^2$), and remark-math reads any two single dollar
// signs as the two ends of a formula. A sentence with two amounts of money then becomes a formula: "You spend $725.00 to purchase a
// $1,000 bond" was drawn as "You spend 725.00topurchasea1,000 bond", in maths italics, with both signs and the spaces gone.
//
// Pandoc's rules tell the two apart, and this function applies them before the text reaches remark-math. A single $ opens a formula
// only when a non-space follows it. The formula ends at the next $, and only if a non-space comes right before that $, no digit right
// after it, and no blank line between the two. Every single $ that is not one end of such a pair is given a backslash, which Markdown
// draws as a plain $. So "$725.00 to purchase a $1,000" stays words (the second $ has a space before it), "**$60,000** … **$1,125**"
// stays words (a digit follows the second $), and "$x^2$" stays a formula.
//
// Left as they are: code spans, fenced code blocks, and a $ outside a formula that already has its backslash.
//
// A dollar sign inside a formula, written \$ as LaTeX has it ("$\$4{,}852.77$"), is given another form. remark-math ends a formula
// at the first $ after its opening one, backslash or not, so it read "$\$" as a formula holding only a backslash: KaTeX drew that
// in red as an error, and the amount after it as plain text ("\4{,}852.77$"). Inside formulas, single and double, \$ becomes
// {\char36}, which KaTeX draws as the same $ (the braces end the character's number, so a digit after it stays a digit).

import { readTable, TABLE_INFO, type AnswerTable } from "./answer-table.ts";

/** A fenced code block's opening line: up to any indent (a fence inside a list item is indented), then three or more ` or ~. */
const FENCE_OPEN = /^\s*(`{3,}|~{3,})(.*)$/;

/** A piece of a Markdown text: lines of text, or a fenced code block with its fence lines. */
type Block = { kind: "prose"; text: string } | { kind: "code"; info: string; lines: string[] };

/**
 * The text cut into its fenced code blocks and the text between them. The lines of text between two code blocks are one piece, so a
 * formula or a code span may run across a line break. A fence that is never closed runs to the end, as in CommonMark.
 */
function blocks(md: string): Block[] {
  const out: Block[] = [];
  let prose: string[] = [];
  /** The open fence ("```", "~~~~") and the code block's lines so far, while inside a fenced code block. */
  let fence: { marks: string; block: { kind: "code"; info: string; lines: string[] } } | null = null;
  for (const line of md.split("\n")) {
    if (fence !== null) {
      fence.block.lines.push(line);
      const closing = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (closing !== undefined && closing[0] === fence.marks[0] && closing.length >= fence.marks.length) fence = null;
      continue;
    }
    const [, marks, info = ""] = FENCE_OPEN.exec(line) ?? [];
    // A backtick fence's info string has no backtick in it; "```x```" on one line is a code span, not a fence.
    if (marks !== undefined && !(marks[0] === "`" && info.includes("`"))) {
      if (prose.length > 0) out.push({ kind: "prose", text: prose.join("\n") });
      prose = [];
      const block = { kind: "code" as const, info: info.trim(), lines: [line] };
      out.push(block);
      fence = { marks, block };
      continue;
    }
    prose.push(line);
  }
  if (prose.length > 0) out.push({ kind: "prose", text: prose.join("\n") });
  return out;
}

/** The text with each $ that is money, not one end of a formula, written as \$. */
export function escapeMoneyDollars(md: string): string {
  if (!md.includes("$")) return md;
  return blocks(md)
    .map((b) => (b.kind === "prose" ? escapeInProse(b.text) : b.lines.join("\n")))
    .join("\n");
}

/** A line that holds only a formula between double dollar signs, the way writers often put display maths: "$$x = 1$$". */
const ONE_LINE_DISPLAY = /^([ \t]*)\$\$([^$\n]+)\$\$[ \t]*$/gm;

/**
 * The text as the screens draw it: escapeMoneyDollars, and each line that holds only $$…$$ split onto three lines. remark-math draws
 * "$$x = 1$$" on one line as maths inside the sentence, and only $$ on lines of their own as a formula set apart; the writers often put
 * display maths on one line (the user, 2026-12-21). A $$ on its own line also ends a paragraph above it, so the line needs no blank
 * lines round it. Code blocks are left as they are. A short phrase drawn in line (`inline`, an answer
 * choice or a hint) that is one line only stays as it is, so a choice that is a formula stays beside its button.
 */
export function mathForScreens(md: string, inline = false): string {
  if (!md.includes("$$") || (inline && !md.includes("\n"))) return escapeMoneyDollars(md);
  const display = (text: string): string => text.replace(ONE_LINE_DISPLAY, (_, indent: string, tex: string) => `${indent}$$\n${indent}${tex.trim()}\n${indent}$$`);
  return escapeMoneyDollars(
    blocks(md)
      .map((b) => (b.kind === "prose" ? display(b.text) : b.lines.join("\n")))
      .join("\n"),
  );
}

/** A formula as the screens draw it: its LaTeX (a dollar sign in it already written {\char36}), and whether it is display maths ($$). */
export interface Formula {
  tex: string;
  display: boolean;
}

/** A fenced code block: its info string ("python", "text", or "" for none) and the lines between its fences. */
export interface CodeBlock {
  info: string;
  text: string;
}

/**
 * A Markdown text split the way the screens read it (after escapeMoneyDollars, as remark-math sees it): the prose, the formulas in
 * order and the fenced code blocks in order. In the prose each formula is replaced by a space, a money \$ is a plain $, and code
 * spans stay as they are. The checks of a note's maths use it (src/core/librarian/formula-checks.ts).
 */
export function mathParts(md: string): { prose: string; formulas: Formula[]; code: CodeBlock[] } {
  const parts = { prose: "", formulas: [] as Formula[], code: [] as CodeBlock[] };
  for (const b of blocks(escapeMoneyDollars(md))) {
    if (b.kind === "code") {
      // The fence lines are not code; an unclosed fence has no closing line.
      const closed = b.lines.length > 1 && /^\s*(`{3,}|~{3,})\s*$/.test(b.lines.at(-1) as string);
      parts.code.push({ info: b.info, text: b.lines.slice(1, closed ? -1 : undefined).join("\n") });
      parts.prose += "\n";
      continue;
    }
    parts.prose += `${splitFormulas(b.text, parts.formulas)}\n`;
  }
  return parts;
}

/** Text already escaped, with no fenced code: the prose with each formula taken out into `formulas`. With `pieces`, the text is also
 * cut there into its words as written (a money \\$ as a plain $) and its formulas, in order. */
function splitFormulas(text: string, formulas: Formula[], pieces?: Piece[]): string {
  let prose = "";
  let words = "";
  const add = (s: string): void => {
    prose += s;
    words += s;
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      add(text[i + 1] === "$" ? "$" : text.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (c === "`") {
      const n = runLength(text, i, "`");
      const close = nextRun(text, i + n, "`", n);
      const end = close === -1 ? i + n : close + n;
      add(text.slice(i, end));
      i = end;
      continue;
    }
    if (c === "$") {
      const n = runLength(text, i, "$");
      // After escaping, an unescaped single $ always opens a formula that a single $ closes; a run of $ with no partner is text.
      let close = -1;
      if (n > 1) close = nextRun(text, i + n, "$", n);
      else {
        for (let j = i + 1; j < text.length; j++) {
          if (text[j] === "\\") j++;
          else if (text[j] === "$") {
            close = j;
            break;
          }
        }
      }
      if (close === -1) {
        add(text.slice(i, i + n));
        i += n;
        continue;
      }
      const formula = { tex: text.slice(i + n, close), display: n > 1 };
      formulas.push(formula);
      if (words !== "") pieces?.push({ kind: "words", text: words });
      pieces?.push({ kind: "formula", ...formula });
      words = "";
      prose += " ";
      i = close + n;
      continue;
    }
    add(c as string);
    i++;
  }
  if (words !== "") pieces?.push({ kind: "words", text: words });
  return prose;
}

/** A piece of a learner's typed text: words exactly as typed, a formula with its LaTeX and whether it is display maths ($$), or a table
 *  (answer-table.ts). */
export type Piece = { kind: "words"; text: string } | ({ kind: "formula" } & Formula) | { kind: "table"; table: AnswerTable };

/** A Markdown table's row of dashes: "| --- | :-: | --: |", each cell dashes with a colon at either end or none. */
const DASH_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** How many cells a Markdown table's row has: the parts between its | signs, an escaped \| staying in its cell. */
const cellCount = (row: string): number => row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).length;

/**
 * How many lines of a table typed in Markdown's own way, outside a fenced block, start at line `i`: its headings and a row of dashes with as
 * many cells, then each line with a | in it. 0 when no such table starts there. A learner who knows Markdown types a table so; it is read
 * as a table block is (answer-table.ts), its first row the headings.
 */
function pipeTableAt(lines: readonly string[], i: number): number {
  const head = lines[i];
  const dashes = lines[i + 1];
  if (head === undefined || dashes === undefined || !head.includes("|") || !dashes.includes("|") || !DASH_ROW.test(dashes) || cellCount(head) !== cellCount(dashes)) return 0;
  let rows = 2;
  while (i + rows < lines.length && (lines[i + rows] as string).includes("|") && (lines[i + rows] as string).trim() !== "") rows++;
  return rows;
}

/** The text with each table typed in Markdown's own way, outside a fenced block, put in a table block (pipeTableAt), so it is drawn as one. */
function fencedPipeTables(text: string): string {
  if (!text.includes("|")) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (fence !== null) {
      out.push(line);
      const closing = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (closing !== undefined && closing[0] === fence[0] && closing.length >= fence.length) fence = null;
      continue;
    }
    const [, marks, info = ""] = FENCE_OPEN.exec(line) ?? [];
    if (marks !== undefined && !(marks[0] === "`" && info.includes("`"))) {
      fence = marks;
      out.push(line);
      continue;
    }
    const rows = pipeTableAt(lines, i);
    if (rows === 0) out.push(line);
    else {
      out.push(`\`\`\`${TABLE_INFO}`, ...lines.slice(i, i + rows), "```");
      i += rows - 1;
    }
  }
  return out.join("\n");
}

/** True for a fenced block's info that marks it as a learner's table. */
const isTableInfo = (info: string): boolean => info.trim().toLowerCase() === TABLE_INFO;

/** A table block's lines between its fences (the closing one is left out when the block runs to the text's end unclosed). */
function tableLines(lines: readonly string[]): string[] {
  const inner = lines.slice(1);
  const last = inner.at(-1);
  return last !== undefined && /^\s*(`{3,}|~{3,})\s*$/.test(last) ? inner.slice(0, -1) : inner;
}

/**
 * Where each table block is in a learner's typed text: from the start of its opening fence's line to the end of its closing fence's
 * line (or of the text, when it is never closed), and the table it holds. Fences inside another fenced block are that block's text.
 */
export function tableBlocks(md: string): { start: number; end: number; table: AnswerTable }[] {
  const out: { start: number; end: number; table: AnswerTable }[] = [];
  const lines = md.split("\n");
  const starts: number[] = [];
  lines.reduce((at, line) => (starts.push(at), at + line.length + 1), 0);
  let open: { marks: string; start: number; table: boolean; lines: string[] } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const at = starts[i] as number;
    const end = at + line.length;
    if (open !== null) {
      open.lines.push(line);
      const closing = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (closing !== undefined && closing[0] === open.marks[0] && closing.length >= open.marks.length) {
        if (open.table) out.push({ start: open.start, end, table: readTable(tableLines(open.lines)) });
        open = null;
      }
      continue;
    }
    const [, marks, info = ""] = FENCE_OPEN.exec(line) ?? [];
    if (marks !== undefined && !(marks[0] === "`" && info.includes("`"))) {
      open = { marks, start: at, table: isTableInfo(info), lines: [line] };
      continue;
    }
    const rows = pipeTableAt(lines, i);
    if (rows > 0) {
      const last = i + rows - 1;
      out.push({ start: at, end: (starts[last] as number) + (lines[last] as string).length, table: readTable(lines.slice(i, i + rows)) });
      i = last;
    }
  }
  if (open?.table) out.push({ start: open.start, end: md.length, table: readTable(tableLines(open.lines)) });
  return out;
}

/** True when the text holds a table block. */
export const holdsTable = (md: string): boolean => (/^\s*(`{3,}|~{3,})\s*table\s*$/im.test(md) || md.includes("|")) && tableBlocks(md).length > 0;

/** The text with each table block replaced by `write`'s text for its table; everything else as it was. */
export function mapTables(md: string, write: (t: AnswerTable) => string): string {
  let out = md;
  // From the end, so each block found is still where it was.
  for (const b of tableBlocks(md).reverse()) out = out.slice(0, b.start) + write(b.table) + out.slice(b.end);
  return out;
}

/**
 * A learner's typed text cut into its words and its formulas, by the same rules as a lesson's maths: a formula is between $ signs (or
 * $$ signs, for one on its own line), money is not a formula ("$725.00 to buy a $1,000 bond"), and code (a code span, a fenced block)
 * holds none. A table block (answer-table.ts) is a table, its cells as typed. Nothing else in the text is read: the words keep every
 * character, line break and space as typed, Markdown's marks included, so the screens draw the formulas and tables and show the rest as
 * it was written.
 */
export function learnerPieces(text: string): Piece[] {
  const pieces: Piece[] = [];
  blocks(escapeMoneyDollars(fencedPipeTables(text))).forEach((b, n) => {
    if (n > 0) pieces.push({ kind: "words", text: "\n" });
    if (b.kind === "code" && isTableInfo(b.info)) pieces.push({ kind: "table", table: readTable(tableLines(b.lines)) });
    else if (b.kind === "code") pieces.push({ kind: "words", text: b.lines.join("\n") });
    else splitFormulas(b.text, [], pieces);
  });
  // Neighbouring words are one piece.
  return pieces.reduce<Piece[]>((out, p) => {
    const last = out.at(-1);
    if (p.kind === "words" && last?.kind === "words") out[out.length - 1] = { kind: "words", text: last.text + p.text };
    else out.push(p);
    return out;
  }, []);
}

/** A character no learner types, put at the cursor to see whether the cursor is inside a formula. */
const CURSOR = "\uE000";

/** True when the place `at` in a learner's typed text is inside a formula, by the same rules that draw it. */
export function insideFormula(text: string, at: number): boolean {
  return learnerPieces(text.slice(0, at) + CURSOR + text.slice(at)).some((p) => p.kind === "formula" && p.tex.includes(CURSOR));
}

/**
 * A model's text with each doubled backslash before a command name in an inline formula made single: "$3x^2\\ln x$" becomes
 * "$3x^2\ln x$". A model sometimes escapes the backslashes in its tool call's text twice, and KaTeX then draws a line break and the
 * command's letters as plain letters. A line break has no use in an inline formula except between the rows of a matrix or an aligned
 * block, so a formula with \begin is left as it is; so is a display formula ($$), and a third backslash (\\\text is a line break and
 * then \text).
 */
export function undoubleTex(text: string): string {
  if (!text.includes("\\\\")) return text;
  const doubled = /(?<!\\)\\\\(?=[A-Za-z])/g;
  const places = [...text.matchAll(doubled)].map((m) => m.index);
  let out = text;
  // From the end, so each place found is still where it was.
  for (const at of places.reverse()) {
    const marked = out.slice(0, at) + CURSOR + out.slice(at);
    if (learnerPieces(marked).some((p) => p.kind === "formula" && !p.display && p.tex.includes(CURSOR) && !p.tex.includes("\\begin"))) out = out.slice(0, at) + out.slice(at + 1);
  }
  return out;
}

/**
 * The formula the place `at` is inside, by the same rules that draw it: where it starts and ends in the text (its $ signs included),
 * its opening and closing signs ($ or $$), and its LaTeX. Null when `at` is not inside a formula.
 */
export function formulaAround(text: string, at: number): { start: number; end: number; open: string; close: string; tex: string } | null {
  if (!insideFormula(text, at)) return null;
  // Inside a formula, its own $ signs are the nearest ones that no backslash escapes, before and after the place.
  const isSign = (i: number): boolean => text[i] === "$" && text[i - 1] !== "\\";
  let inner = at - 1;
  while (inner >= 0 && !isSign(inner)) inner--;
  let after = at;
  while (after < text.length && !isSign(after)) after++;
  if (inner < 0 || after >= text.length) return null;
  let start = inner;
  while (start > 0 && text[start - 1] === "$") start--;
  let end = after;
  while (end < text.length && text[end] === "$") end++;
  return { start, end, open: text.slice(start, inner + 1), close: text.slice(after, end), tex: text.slice(inner + 1, after) };
}

/** True when the typed text holds at least one formula. */
export const holdsFormula = (text: string): boolean => text.includes("$") && learnerPieces(text).some((p) => p.kind === "formula");

const isSpace = (c: string | undefined): boolean => c === undefined || c === " " || c === "\t" || c === "\n" || c === "\r";
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";

/** How many times `ch` repeats from `at`. */
function runLength(text: string, at: number, ch: string): number {
  let n = 0;
  while (text[at + n] === ch) n++;
  return n;
}

/** Where the next run of exactly `n` of `ch` starts at or after `from`, or -1. A longer or shorter run is passed over. */
function nextRun(text: string, from: number, ch: string, n: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] !== ch) {
      i++;
      continue;
    }
    const len = runLength(text, i, ch);
    if (len === n) return i;
    i += len;
  }
  return -1;
}

/** Where the formula opened by the single $ at `open` ends (the closing $), or -1 when that $ is money. */
function formulaEnd(text: string, open: number): number {
  if (isSpace(text[open + 1])) return -1;
  let i = open + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      // A backslash and the character after it are one unit inside a formula, as in pandoc: "\$" does not end it.
      i += 2;
      continue;
    }
    if (c === "\n" && /^\n[ \t]*\n/.test(text.slice(i, i + 64))) return -1;
    if (c === "$") {
      // The first $ after the opening one decides: it ends the formula or nothing does. A space before it ends nothing, except the space
      // that closes a command's name ("$\pi $", as the symbol picker puts it in). A $ before a digit, a spreadsheet's cell ("=$A2*$B2")
      // or a name in capitals ("$HOME/$USER") is not a formula's end either.
      if (runLength(text, i, "$") !== 1) return -1;
      const spaced = isSpace(text[i - 1]) && !/\\[A-Za-z]+ $/.test(text.slice(open + 1, i));
      return spaced || isDigit(text[i + 1]) || /^(?:[A-Za-z]{1,3}\$?\d|[A-Z_]{2,})/.test(text.slice(i + 1, i + 8)) ? -1 : i;
    }
    i++;
  }
  return -1;
}

/** A formula's inside with each \$ written as {\char36}; a backslash and the character after it are read as one unit. */
function formulaDollars(body: string): string {
  if (!body.includes("\\$")) return body;
  let out = "";
  let i = 0;
  while (i < body.length) {
    if (body[i] === "\\") {
      out += body[i + 1] === "$" ? "{\\char36}" : body.slice(i, i + 2);
      i += 2;
      continue;
    }
    out += body[i];
    i++;
  }
  return out;
}

/** Text with no fenced code in it: each $ that is money gets its backslash; formulas, code spans and escapes are copied as they are. */
function escapeInProse(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "`") {
      const n = runLength(text, i, "`");
      const close = nextRun(text, i + n, "`", n);
      const end = close === -1 ? i + n : close + n;
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (c === "$") {
      const n = runLength(text, i, "$");
      if (n > 1) {
        // Display maths, $$ … $$, is copied with its dollar signs made safe; a run of dollar signs with no partner is left as it is.
        const close = nextRun(text, i + n, "$", n);
        if (close === -1) {
          out += text.slice(i, i + n);
          i += n;
        } else {
          out += text.slice(i, i + n) + formulaDollars(text.slice(i + n, close)) + text.slice(close, close + n);
          i = close + n;
        }
        continue;
      }
      const close = formulaEnd(text, i);
      if (close === -1) {
        out += "\\$";
        i++;
      } else {
        out += "$" + formulaDollars(text.slice(i + 1, close)) + "$";
        i = close + 1;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}
