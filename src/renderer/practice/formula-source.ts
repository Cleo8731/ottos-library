// What Formula's window (FormulaEditor.tsx) reads from a text box and writes back into it, as plain functions of the text.
import { formulaAround } from "../../shared/markdown-dollars.ts";

/**
 * MathLive's LaTeX (asked for as "latex-expanded", so its own shorthand for e, i and d is already written out) as KaTeX, which draws
 * every formula in the app, reads it. MathLive writes a few commands KaTeX does not know: an empty slot the learner left blank
 * (`\placeholder{}`, with or without a name in brackets) is left empty, and the sized fences `\mleft` and `\mright` become `\left` and
 * `\right`. Outer spaces are trimmed, because the box puts the formula between $ signs.
 */
export function fromMathfield(tex: string): string {
  return tex
    .replace(/\\placeholder(?:\[[^\]]*\])?\{([^{}]*)\}/g, "$1")
    .replace(/\\mleft(?![A-Za-z])/g, "\\left")
    .replace(/\\mright(?![A-Za-z])/g, "\\right")
    .trim();
}

/** Where Formula's window writes in a text: the part from `start` to `end` is replaced by `before`, the formula's LaTeX, and `after`. */
export interface FormulaSpot {
  start: number;
  end: number;
  before: string;
  after: string;
  /** The LaTeX the window opens on. */
  tex: string;
}

/**
 * Where Formula's window writes, read when it opens from a selection (`start` to `end`, the same place when nothing is selected): the
 * formula the cursor is in, which is replaced with its $ signs kept; or the selection, put between $ signs with any spaces around it
 * kept outside them; or the cursor. A new formula is kept apart, with a space, from a $ or a backslash just before it and from a $ or
 * a digit just after it, because touching them its $ signs would not read as a formula's: "$x$$y$" is one formula between $$ signs,
 * and "$x$2" is no formula.
 */
export function formulaSpot(text: string, start: number, end: number): FormulaSpot {
  const around = formulaAround(text, start);
  if (around !== null) return { start: around.start, end: around.end, before: around.open, after: around.close, tex: around.tex };
  const chosen = text.slice(start, end);
  const lead = /^\s*/.exec(chosen)?.[0] ?? "";
  const trail = chosen.trim() === "" ? "" : (/\s*$/.exec(chosen)?.[0] ?? "");
  const gapBefore = lead === "" && /[$\\]/.test(text[start - 1] ?? "") ? " " : "";
  const gapAfter = trail === "" && /[$\d]/.test(text[end] ?? "") ? " " : "";
  return { start, end, before: `${gapBefore}${lead}$`, after: `$${trail}${gapAfter}`, tex: chosen.trim() };
}
