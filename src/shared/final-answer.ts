// How a learner's final answer is shown when there is no room for all of it: in the bar at the bottom of a practice problem, while
// another tab than Final answer is open (WrittenBox.tsx), and whether the result screen sets it in its sentence or on lines of its own
// (ResultScreen.tsx). The answer itself is never changed: these only choose how it is shown.
import { holdsTable, tableBlocks } from "./markdown-dollars.ts";

/**
 * A matrix written in LaTeX: \begin{bmatrix} … \end{bmatrix}, the same with parentheses, bars, braces or no brackets, and an array with
 * its columns' letters (\begin{array}{rr|r} … \end{array}), as an augmented matrix is written. The rows are the second group.
 */
const MATRIX = /\\begin\{([pbvVB]?matrix|smallmatrix|array)\}(?:\{[^}]*\})?([\s\S]*?)\\end\{\1\}/g;

/** The rows and columns of each matrix the text holds, in order. */
export function matrixSizes(text: string): { rows: number; cols: number }[] {
  const sizes: { rows: number; cols: number }[] = [];
  for (const m of text.matchAll(MATRIX)) {
    const rows = (m[2] as string)
      .split(/\\\\/)
      .map((r) => r.trim())
      .filter((r) => r !== "");
    if (rows.length === 0) continue;
    sizes.push({ rows: rows.length, cols: Math.max(...rows.map((r) => r.split("&").length)) });
  }
  return sizes;
}

/**
 * The cells of a text that is one matrix and nothing else but its $ signs and brackets (\left[ … \right]), row by row; null for any
 * other text. A cell is as written, trimmed.
 */
export function onlyMatrixCells(text: string): string[][] | null {
  const t = text.trim().replace(/^\$+|\$+$/g, "").trim();
  const found = [...t.matchAll(MATRIX)];
  if (found.length !== 1) return null;
  const m = found[0] as RegExpMatchArray;
  const around = (t.slice(0, m.index) + t.slice((m.index ?? 0) + m[0].length)).replace(/\\left\s*[[(|]|\\right\s*[\])|]/g, "").trim();
  if (around !== "") return null;
  const rows = (m[2] as string)
    .split(/\\\\/)
    .map((r) => r.replace(/\\hline/g, "").trim())
    .filter((r) => r !== "");
  return rows.length === 0 ? null : rows.map((r) => r.split("&").map((c) => c.trim()));
}

/** The rows and columns of each table block the text holds (answer-table.ts), in order. */
function tableSizes(text: string): { rows: number; cols: number }[] {
  return tableBlocks(text).map(({ table }) => ({ rows: table.rows.length, cols: Math.max(0, ...table.rows.map((r) => r.length)) }));
}

/** Whether the $ signs of a line pair up, so it can be drawn alone without a formula left open. */
function dollarsClose(line: string): boolean {
  return (line.replace(/\\\$/g, "").match(/\$/g)?.length ?? 0) % 2 === 0;
}

/**
 * The answer in a few words, to stand in a button that opens it: "12.4 m/s" as it is, "Matrix 2 × 3" for one matrix, "Table 3 × 2" for
 * one table, the first line and "…" for several lines, or the count of lines when the first line cannot be drawn alone.
 */
export function shortAnswer(text: string): string {
  const t = text.trim();
  const matrices = matrixSizes(t);
  if (matrices.length === 1) return `Matrix ${matrices[0]?.rows} × ${matrices[0]?.cols}`;
  if (matrices.length > 1) return `${matrices.length} matrices`;
  if (holdsTable(t)) {
    const tables = tableSizes(t);
    if (tables.length === 1) return `Table ${tables[0]?.rows} × ${tables[0]?.cols}`;
    return `${tables.length} tables`;
  }
  const lines = t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  if (lines.length <= 1) return lines[0] ?? "";
  const first = lines[0] as string;
  return first !== "$$" && dollarsClose(first) ? `${first} …` : `${lines.length} lines`;
}

/** Whether an answer needs lines of its own rather than a place in a sentence: it has several lines, a matrix, a table or a display formula. */
export function standsAsBlock(text: string): boolean {
  const t = text.trim();
  return /\r?\n/.test(t) || matrixSizes(t).length > 0 || holdsTable(t) || t.includes("$$");
}
