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

/** Text already escaped, with no fenced code: the prose with each formula taken out into `formulas`. */
function splitFormulas(text: string, formulas: Formula[]): string {
  let prose = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      prose += text[i + 1] === "$" ? "$" : text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "`") {
      const n = runLength(text, i, "`");
      const close = nextRun(text, i + n, "`", n);
      const end = close === -1 ? i + n : close + n;
      prose += text.slice(i, end);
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
        prose += text.slice(i, i + n);
        i += n;
        continue;
      }
      formulas.push({ tex: text.slice(i + n, close), display: n > 1 });
      prose += " ";
      i = close + n;
      continue;
    }
    prose += c;
    i++;
  }
  return prose;
}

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
      // The first $ after the opening one decides: it ends the formula or nothing does.
      if (runLength(text, i, "$") !== 1) return -1;
      return isSpace(text[i - 1]) || isDigit(text[i + 1]) ? -1 : i;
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
