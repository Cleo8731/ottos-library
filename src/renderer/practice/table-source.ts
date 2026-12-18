// What Table's window (TableEditor.tsx) reads from the work's text box and writes back into it, as plain functions of the text.
import { fromTsv, holdsCells, newTable, readTable, trimmed, writeTable, type AnswerTable } from "../../shared/answer-table.ts";
import { tableBlocks } from "../../shared/markdown-dollars.ts";

/** Where Table's window writes in a text: the part from `start` to `end` becomes `before`, the table's block, and `after`. */
export interface TableSpot {
  start: number;
  end: number;
  before: string;
  after: string;
  /** The table the window opens on. */
  table: AnswerTable;
}

/** True when a selection reads as rows of cells: cells copied from a spreadsheet (tabs), or rows typed between `|` signs. */
function isRows(chosen: string): boolean {
  const lines = chosen.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return false;
  return (holdsCells(chosen) && chosen.includes("\t")) || lines.every((l) => l.trim().startsWith("|"));
}

/**
 * Where Table's window writes, read when it opens from a selection (`start` to `end`, the same place when nothing is selected): the
 * table block the cursor is in, which is replaced whole; or a selection that reads as rows, which becomes that table (cells pasted from
 * a spreadsheet, with their first row as the headings; rows typed between `|` signs, read as a table block's are); or a new table at
 * the cursor (after a selection that is not rows, which is kept). A block stands on lines of its own, so a line break is added before
 * or after it where it would touch other words.
 */
export function tableSpot(text: string, start: number, end: number): TableSpot {
  const inside = tableBlocks(text).find((b) => start >= b.start && start <= b.end);
  if (inside !== undefined) return { start: inside.start, end: inside.end, before: "", after: "", table: inside.table };
  const chosen = text.slice(start, end);
  let table: AnswerTable;
  let from = start;
  if (chosen.trim() !== "" && isRows(chosen)) {
    const pasted = chosen.includes("\t") ? fromTsv(chosen.trim()) : null;
    table = pasted === null ? readTable(chosen.split(/\r?\n/)) : { headings: true, align: (pasted[0] ?? [""]).map(() => "left"), rows: pasted };
  } else {
    table = newTable();
    from = end;
  }
  const before = from > 0 && text[from - 1] !== "\n" ? "\n" : "";
  const after = end < text.length && text[end] !== "\n" ? "\n" : "";
  return { start: from, end, before, after, table };
}

/** The text that goes in place of the spot for `table`, without the empty rows and columns at its end (trimmed). */
export const tableText = (spot: TableSpot, table: AnswerTable): string => `${spot.before}${writeTable(trimmed(table))}${spot.after}`;
