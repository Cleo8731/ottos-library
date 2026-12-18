// A table in a learner's typed work (stage 6 of the answer-input plan, docs/later.md): rows and columns of cells kept as cells, so an
// empty cell stays empty and a `|` inside a formula ("$P(A|B)$") stays in its cell. Markdown's own tables lose both: a `|` splits the
// cell, and a cell past a row's end disappears.
//
// The work's text stays the one record of what the learner typed, so a table lives in it as a fenced block whose info is "table":
//
//     ```table
//     | Account | Debit | Credit |
//     | --- | --: | --: |
//     | Equipment | 1,200 |  |
//     | Cash |  | 1,200 |
//     ```
//
// Each line is a row, its cells between `|` signs; a `|` inside a cell is written `\|`. A row of dashes sets each column's alignment
// (`:-:` centre, `--:` right): after the first row, it makes that row the headings; as the first line, it leaves the table without
// headings. A block typed by hand in that shape reads the same. Table's window (TableEditor.tsx) writes the block, the Preview and the
// result screen draw it as a table, and the models get every cell in its place (tableForModel).

/** How a column's cells stand in their width. */
export type Align = "left" | "center" | "right";

/** A table: whether its first row is the headings, each column's alignment, and the rows, each with one cell for each column. */
export interface AnswerTable {
  headings: boolean;
  align: Align[];
  rows: string[][];
}

/** The info that marks a fenced block as a table. */
export const TABLE_INFO = "table";

/** A new table: a row of headings over two rows, three columns wide, all empty. */
export const newTable = (): AnswerTable => ({ headings: true, align: ["left", "left", "left"], rows: [0, 1, 2].map(() => ["", "", ""]) });

/** A cell as one line: a cell holds no line break, so a pasted one becomes a space. */
export const oneLine = (cell: string): string => cell.replace(/\r\n|\r|\n/g, " ");

/** True when no cell, headings included, holds anything. */
export const emptyTable = (t: AnswerTable): boolean => t.rows.every((row) => row.every((cell) => cell.trim() === ""));

/**
 * The table without the rows and columns left wholly empty at its end, as a new table's spare ones are (three by three, however much
 * the learner fills), so they reach neither the work nor the judge. An empty row or column between filled ones stays, and so does one
 * row and one column.
 */
export function trimmed(t: AnswerTable): AnswerTable {
  const blank = (c: string): boolean => c.trim() === "";
  let rows = t.rows.length;
  while (rows > 1 && t.rows[rows - 1]?.every(blank)) rows--;
  let cols = t.align.length;
  while (cols > 1 && t.rows.every((r) => blank(r[cols - 1] ?? ""))) cols--;
  return { headings: t.headings, align: t.align.slice(0, cols), rows: t.rows.slice(0, rows).map((r) => r.slice(0, cols)) };
}

/** The rows made rectangular: each row as wide as the widest (or `width`), with empty cells added at its end. */
export function squared(rows: readonly (readonly string[])[], width = 0): string[][] {
  const w = Math.max(width, 1, ...rows.map((r) => r.length));
  return rows.map((r) => [...r.map(oneLine), ...Array<string>(w - r.length).fill("")]);
}

const MARK: Record<Align, string> = { left: "---", center: ":-:", right: "--:" };

/** The table as its fenced block, without a line break at either end. */
export function writeTable(t: AnswerTable): string {
  const row = (cells: readonly string[]): string => `|${cells.map((c) => ` ${oneLine(c).trim().replace(/\|/g, "\\|")} `).join("|")}|`;
  const marks = `|${t.align.map((a) => ` ${MARK[a]} `).join("|")}|`;
  const lines = t.rows.map(row);
  if (t.headings) lines.splice(1, 0, marks);
  else if (t.align.some((a) => a !== "left")) lines.unshift(marks);
  return ["```" + TABLE_INFO, ...lines, "```"].join("\n");
}

/** A row's cells: the text between its `|` signs, `\|` read as a `|` in the cell; a line with no `|` at its ends reads the same. */
function cellsOf(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (c === "\\" && line[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (c === "|") {
      cells.push(cell);
      cell = "";
    } else cell += c;
  }
  cells.push(cell);
  const trimmed = line.trim();
  // The `|` at a row's start and end only close it.
  if (trimmed.startsWith("|")) cells.shift();
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|") && cells.length > 0) cells.pop();
  return cells.map((c) => c.trim());
}

/** True for a row of alignment marks: every cell dashes, with a colon at either end or both. */
const isMarks = (cells: readonly string[]): boolean => cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));

const alignOf = (mark: string): Align => (mark.startsWith(":") && mark.endsWith(":") ? "center" : mark.endsWith(":") ? "right" : "left");

/** A table block's lines between its fences, as a table. Blank lines are skipped; a row of marks anywhere but first or second is too. */
export function readTable(lines: readonly string[]): AnswerTable {
  const rows = lines.filter((l) => l.trim() !== "").map(cellsOf);
  let headings = false;
  let marks: string[] = [];
  if (rows[0] !== undefined && isMarks(rows[0])) marks = rows.shift() as string[];
  else if (rows[1] !== undefined && isMarks(rows[1])) {
    headings = true;
    marks = rows.splice(1, 1)[0] as string[];
  }
  const kept = rows.filter((r) => !isMarks(r));
  const body = squared(kept.length > 0 ? kept : [[""]], marks.length);
  const width = body[0]?.length ?? 1;
  const align = Array.from({ length: width }, (_, i): Align => (marks[i] === undefined ? "left" : alignOf(marks[i] as string)));
  return { headings, align, rows: body };
}

/**
 * Cells copied from a spreadsheet such as Excel, which puts them on the clipboard as text: a tab between cells, a line break between
 * rows, and a cell that holds a tab, a line break or a quotation mark between quotation marks, with each of its own doubled. The line
 * break after the last row is not a row. A line break inside a cell becomes a space (oneLine).
 */
export function fromTsv(text: string): string[][] {
  const src = text.replace(/\r?\n$/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  for (;;) {
    let cell = "";
    if (src[i] === '"') {
      i++;
      while (i < src.length) {
        if (src[i] === '"' && src[i + 1] === '"') {
          cell += '"';
          i += 2;
        } else if (src[i] === '"') {
          i++;
          break;
        } else cell += src[i++];
      }
    }
    while (i < src.length && src[i] !== "\t" && src[i] !== "\n" && src[i] !== "\r") cell += src[i++];
    row.push(oneLine(cell));
    if (i >= src.length) break;
    if (src[i] === "\t") i++;
    else {
      i += src[i] === "\r" && src[i + 1] === "\n" ? 2 : 1;
      rows.push(row);
      row = [];
    }
  }
  rows.push(row);
  return squared(rows);
}

/** True when pasted text holds more than one cell: a tab, or a line break before its last line's end. */
export const holdsCells = (text: string): boolean => /\t|\n/.test(text.replace(/\r?\n$/, ""));

/** Cells as a spreadsheet reads them from the clipboard (fromTsv's form). */
export function toTsv(rows: readonly (readonly string[])[]): string {
  const cell = (c: string): string => (/[\t\n\r"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map(cell).join("\t")).join("\r\n");
}

const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Cells as an HTML table, which Word and Excel paste as a table; the first row as headings when `headings`. */
export function toHtml(rows: readonly (readonly string[])[], headings: boolean): string {
  const row = (r: readonly string[], tag: string): string => `<tr>${r.map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join("")}</tr>`;
  return `<table>${rows.map((r, i) => row(r, headings && i === 0 ? "th" : "td")).join("")}</table>`;
}

/**
 * The table for a model, which reads a `|` in a formula no better than Markdown does: every cell named by its row and its column's
 * heading (or "column N" where there is none), its text between quotation marks exactly as typed, and an empty cell said to be empty.
 */
export function tableForModel(t: AnswerTable): string {
  const heads = t.headings ? (t.rows[0] ?? []) : [];
  const body = t.headings ? t.rows.slice(1) : t.rows;
  const width = t.align.length;
  const name = (i: number): string => (heads[i]?.trim() ? `"${heads[i]?.trim()}"` : `column ${i + 1}`);
  const size = `${width === 1 ? "1 column" : `${width} columns`} and ${body.length === 1 ? "1 row" : `${body.length} rows`}`;
  const top = t.headings ? `${size}, under the headings ${heads.map((h, i) => (h.trim() === "" ? `(column ${i + 1} has no heading)` : `"${h.trim()}"`)).join(", ")}` : `${size}, without headings`;
  const lines = body.map((row, r) => `Row ${r + 1}: ${row.map((c, i) => `${name(i)}: ${c.trim() === "" ? "empty" : `"${c.trim()}"`}`).join("; ")}`);
  return [`[A table the learner made with the app's table tool: ${top}; every cell in its place]`, ...lines, "[End of the table]"].join("\n");
}
