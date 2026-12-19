// "Use as final answer" on a practice problem's Text box tab (stage D of "Answers that fit the problem", docs/later.md; the user's
// go-ahead 2026-12-18): the answer reached at the end of the typed work is put into Final answer, so the learner need not type it twice.
// It takes the text selected in the work; with nothing selected, the table or the formula the cursor is in, else the line the cursor is
// on, or the nearest line above it that holds something (a box never clicked in has its cursor at the end, so that is the work's last
// line, where an answer usually stands). For the plain box that text is the answer. For one of the app's own boxes it is read into the box's parts the way the writer's key
// is (keyAnswer): a number and its unit, the values of a list, a matrix, a table or one formula. A name before an equals sign ("x = 2",
// "v = 12.4 m/s") is left out of a number or a value, since the box asks for the value alone; for a list whose places are named, the names
// first say which place each value goes in, so "Quantity = 10, Price = 1000" never fills Price with 10 (the agent, 2026-12-18).
import { formulaAround, learnerPieces, tableBlocks } from "./markdown-dollars.ts";
import { fitAnswer, keyAnswer, type AnswerRecord, type StructuredEditor } from "./answer-record.ts";

/** The part of the work the button takes: the selection; else the table or formula around the cursor; else the cursor's line, or the nearest one above it that holds something. Null when there is none. */
export function pickedFromWork(text: string, start: number, end: number): string | null {
  const chosen = text.slice(Math.min(start, end), Math.max(start, end)).trim();
  if (chosen !== "") return chosen;
  const table = tableBlocks(text).find((b) => start >= b.start && start <= b.end);
  if (table !== undefined) return text.slice(table.start, table.end).trim();
  const formula = formulaAround(text, start);
  if (formula !== null) return text.slice(formula.start, formula.end).trim();
  const lineEnd = text.indexOf("\n", start);
  const lines = text.slice(0, lineEnd === -1 ? text.length : lineEnd).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] as string).trim();
    if (line !== "") return line;
  }
  return null;
}

/** A value and the name before its equals sign: "x = 2" is x and 2, "$v$ = 12.4 m/s" is v and 12.4 m/s; a text with no such name has none. */
function named(text: string): { name: string | null; value: string } {
  const m = /^\s*(\$?[A-Za-z\\][^=$]{0,24}\$?)\s*=\s*(.+)$/s.exec(text);
  return m === null ? { name: null, value: text.trim() } : { name: (m[1] as string).replace(/\$/g, "").trim(), value: (m[2] as string).trim() };
}

/** A value with the name before its equals sign left out: "x = 2" is "2"; a text with no such name is kept. */
const valueOnly = (text: string): string => named(text).value;

/** A name as a list's place is matched by: no case, $ signs or spaces. */
const nameKey = (name: string): string => name.replace(/[$\s]/g, "").toLowerCase();

/**
 * The values of a list with named places put in those places by the names written before them: null when any value has no name or a name
 * that is no place's, or two values name one place, so the box is left as it is rather than filled by guess.
 */
function byLabels(parts: readonly string[], labels: readonly string[]): string[] | null {
  const keys = labels.map(nameKey);
  const out = Array<string | null>(labels.length).fill(null);
  for (const part of parts) {
    const { name, value } = named(part);
    const at = name === null ? -1 : keys.indexOf(nameKey(name));
    if (at === -1 || out[at] !== null) return null;
    out[at] = value;
  }
  return out.map((v) => v ?? "");
}

/**
 * The pieces of a list in the picked text, names and all: one a line when it has several lines; otherwise parted by commas, semicolons or
 * the words "or" and "and" that stand outside a formula and outside brackets, with brackets around the whole taken off ("(2, 3)" is 2
 * and 3). A comma inside a number that groups its thousands ("1,000", "12,345.6": a digit, the comma, three digits and no more) parts
 * nothing (the agent, 2026-12-18).
 */
function piecesIn(text: string): string[] {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  if (lines.length > 1) return lines;
  let one = lines[0] ?? "";
  const wrapped = /^[([{]([^()[\]{}]*)[)\]}]$/.exec(one);
  if (wrapped !== null) one = wrapped[1] as string;
  const parts: string[] = [];
  let depth = 0;
  let inFormula = false;
  let from = 0;
  for (let i = 0; i < one.length; i++) {
    const ch = one[i] as string;
    if (ch === "$" && one[i - 1] !== "\\") inFormula = !inFormula;
    else if (!inFormula && "([{".includes(ch)) depth++;
    else if (!inFormula && ")]}".includes(ch)) depth = Math.max(0, depth - 1);
    if (inFormula || depth > 0) continue;
    if (ch === "," && /\d/.test(one[i - 1] ?? "") && /^\d{3}(?!\d)/.test(one.slice(i + 1))) continue;
    const word = /^\s+(?:or|and)\s+/i.exec(one.slice(i));
    if (ch === "," || ch === ";" || word !== null) {
      parts.push(one.slice(from, i));
      from = i + (word !== null ? word[0].length : 1);
      if (word !== null) i = from - 1;
    }
  }
  parts.push(one.slice(from));
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

/** The values of a list in the picked text (piecesIn), each without its name, or in the places its name gives when the box names them. */
function valuesIn(text: string, labels: readonly string[] | null): string[] | null {
  const pieces = piecesIn(text);
  if (labels !== null && pieces.some((p) => named(p).name !== null)) return byLabels(pieces, labels);
  return pieces.map(valueOnly);
}

/** The matrix in a text, between $ signs, when a name and an equals sign stand before it ("$A = \begin{bmatrix}…$"); null when it has none. */
function matrixIn(text: string): string | null {
  const m = /\\left\s*[[(]\s*\\begin\{array\}[\s\S]*?\\end\{array\}\s*\\right\s*[\])]|\\begin\{([bpvBV]?matrix)\}[\s\S]*?\\end\{\1\}/.exec(text);
  return m === null ? null : `$${m[0]}$`;
}

/** The one formula in a text with words around it ("So $f'(x) = 2x$."), between $ signs; null when it holds none or several. */
function formulaIn(text: string): string | null {
  const formulas = learnerPieces(text).flatMap((p) => (p.kind === "formula" ? [p.tex] : []));
  return formulas.length === 1 ? `$${(formulas[0] as string).trim()}$` : null;
}

/** Whether a text with no $ signs reads as a formula rather than words: no two words of two letters or more in a row, LaTeX commands aside. */
const bareFormula = (text: string): boolean => !text.includes("$") && !/[A-Za-z]{2,}[\s,.:;]+[A-Za-z]{2,}/.test(text.replace(/\\[A-Za-z]+/g, " "));

/** The picked text read into the item's box: its parts, or null when it does not fit the box (a value with a unit the box has no room for, a matrix of another size). */
export function recordFromWork(editor: StructuredEditor, picked: string): AnswerRecord | null {
  const tries: string[][] =
    editor.kind === "values"
      ? [valuesIn(picked, editor.labels)].flatMap((v) => (v === null ? [] : [v]))
      : editor.kind === "number"
        ? [[picked], [valueOnly(picked)], [valueOnly(picked).replace(/^\$([^$]*)\$$/, "$1")]]
        : editor.kind === "grid" && editor.look === "matrix"
          ? [[picked], ...(matrixIn(picked) === null ? [] : [[matrixIn(picked) as string]])]
          : editor.kind === "formula"
            ? [...(picked.includes("$") || bareFormula(picked) ? [[picked]] : []), ...(formulaIn(picked) === null ? [] : [[formulaIn(picked) as string]])]
            : [[picked]];
  for (const entries of tries) {
    const record = keyAnswer(editor, entries);
    const fitted = record === null ? null : fitAnswer(record, editor);
    if (fitted !== null) return fitted;
  }
  return null;
}
