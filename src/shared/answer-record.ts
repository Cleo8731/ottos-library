// Structured final answers (stage C of "Answers that fit the problem", docs/later.md; the user's go-ahead 2026-12-18; the design from the
// answer-tools consult, docs/reviews/answer-tools-consult/). An item that asks for a final answer may name, instead of the plain box of
// several lines, one of the app's own answer boxes: a number (its unit typed apart, or the problem's unit shown after it), a list of values
// (in order or in any order), a grid shown as a matrix or a table, or (stage D) a formula built in the formula box, drawn as it is built. The item writer chooses the box and gives it only what the problem
// itself gives: a unit, how many values, their names, a size, a dividing line, headings, cells to complete. What the learner must find,
// they set, so the empty box never changes when only the private key changes.
//
// What the learner hands in is kept as a record of its parts, so an empty cell stays empty and "2.00" stays "2.00", with a version number
// so that a later shape can be read beside this one. From the record come, one function each: the answer as text (`answerText`, what the
// bar, the result screen and the attempt show, drawn by the app's one renderer of typed work: a matrix as LaTeX, a table as its block),
// whether anything is given (`answerGiven`), and what a model reads (`describeAnswer`). The key stays the writer's strings; `keyAnswer`
// reads them as a record of the same shape, for code's sure comparison (answer-key.ts) and the writer's checks (item-writer.ts).

import { squared, tableForModel, writeTable, type AnswerTable } from "./answer-table.ts";
import { onlyMatrixCells } from "./final-answer.ts";
import { tableBlocks } from "./markdown-dollars.ts";

/** The box an item opens for its final answer, with what the problem gives it. Null fields are the learner's to set. */
export type AnswerEditor =
  | { kind: "text" }
  | {
      kind: "number";
      /** Where the unit comes from: none (a plain number), the learner (typed in a box of its own), or the problem (shown after the box). */
      unit: "none" | "learner" | "given";
      /** The unit the problem states, as it writes it, when `unit` is "given"; otherwise null. */
      givenUnit: string | null;
    }
  | {
      kind: "values";
      order: "in_order" | "any_order";
      /** How many values, when the problem says; null when the learner adds as many as they find. */
      count: number | null;
      /** The name of each place, when the problem names them ("x", "y"); null otherwise. */
      labels: string[] | null;
    }
  | {
      kind: "grid";
      look: "matrix" | "table";
      /** The rows of the body, when the problem gives the size; null when the learner sets them. */
      rows: number | null;
      /** The columns, when the problem gives the size; null when the learner sets them. */
      columns: number | null;
      /** For a matrix: the column a dividing line stands after, when the problem shows one; null when the learner may draw one. */
      divider: number | null;
      /** For a table: its column headings, when the problem gives them; null when the learner may give a row of headings. */
      headings: string[] | null;
      /** The cells the problem gives to complete, row by row, "" for each cell the learner fills; null for an empty grid. */
      given: string[][] | null;
    }
  /** An expression or an equation, built in the formula box and kept as LaTeX. The box opens empty: a formula is all the learner's. */
  | { kind: "formula" };

/** The kinds of box that keep a record of parts; the text box keeps its text alone. */
export type StructuredEditor = Exclude<AnswerEditor, { kind: "text" }>;

/** The version of the record's shape. */
export const ANSWER_RECORD_VERSION = 1;

/**
 * A final answer given in one of the app's own boxes, its parts as typed. A grid's `cells` are its rows, each with one cell for each
 * column; with `headings`, the first row is the table's headings. `divider` is the column a matrix's dividing line stands after.
 */
export type AnswerRecord =
  | { v: 1; kind: "number"; value: string; unit: string }
  | { v: 1; kind: "values"; values: string[] }
  | { v: 1; kind: "grid"; cells: string[][]; divider: number | null; headings: boolean }
  | { v: 1; kind: "formula"; latex: string };

/** Whether an item's box keeps a record of parts. */
export const isStructured = (editor: AnswerEditor | null | undefined): editor is StructuredEditor => editor != null && editor.kind !== "text";

/** A learner-set grid starts two rows by two columns, whatever the key is, so its first look gives nothing away. */
const START_SIZE = 2;

/** The rows and columns of a grid box's body as the problem fixes them; null where the learner sets them. */
export function gridFixed(editor: Extract<AnswerEditor, { kind: "grid" }>): { rows: number | null; columns: number | null } {
  const given = editor.given;
  return {
    rows: given !== null ? given.length : editor.rows,
    columns: given !== null ? (given[0]?.length ?? null) : editor.headings !== null ? editor.headings.length : editor.columns,
  };
}

/** The answer a box opens with: empty, but for what the problem gives (its unit, its count of places, its size, headings and cells). */
export function emptyAnswer(editor: StructuredEditor): AnswerRecord {
  if (editor.kind === "formula") return { v: 1, kind: "formula", latex: "" };
  if (editor.kind === "number") return { v: 1, kind: "number", value: "", unit: editor.unit === "given" ? (editor.givenUnit ?? "") : "" };
  if (editor.kind === "values") return { v: 1, kind: "values", values: Array<string>(editor.labels?.length ?? editor.count ?? 1).fill("") };
  const fixed = gridFixed(editor);
  const rows = fixed.rows ?? START_SIZE;
  const columns = fixed.columns ?? START_SIZE;
  const body = editor.given !== null ? squared(editor.given, columns) : Array.from({ length: rows }, () => Array<string>(columns).fill(""));
  const headed = editor.look === "table" && editor.headings !== null;
  return { v: 1, kind: "grid", cells: headed ? [[...(editor.headings as string[])], ...body] : body, divider: editor.look === "matrix" ? editor.divider : null, headings: headed };
}

const isText = (v: unknown): v is string => typeof v === "string";

/**
 * A record from outside the main process (the window is not trusted to send only what it promises), held to the item's box: the right
 * kind, text where text belongs, the size the problem fixes, and what the problem gives put back as it gives it. Null when it cannot be
 * read as an answer in that box.
 */
export function fitAnswer(raw: unknown, editor: StructuredEditor): AnswerRecord | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o["v"] !== ANSWER_RECORD_VERSION || o["kind"] !== editor.kind) return null;
  if (editor.kind === "formula") return isText(o["latex"]) ? { v: 1, kind: "formula", latex: o["latex"] } : null;
  if (editor.kind === "number") {
    if (!isText(o["value"]) || !isText(o["unit"])) return null;
    const unit = editor.unit === "given" ? (editor.givenUnit ?? "") : editor.unit === "none" ? "" : o["unit"];
    return { v: 1, kind: "number", value: o["value"], unit };
  }
  if (editor.kind === "values") {
    const values = o["values"];
    if (!Array.isArray(values) || !values.every(isText) || values.length === 0) return null;
    const places = editor.labels?.length ?? editor.count;
    if (places !== null && values.length !== places) return null;
    return { v: 1, kind: "values", values: [...values] };
  }
  const cells = o["cells"];
  if (!Array.isArray(cells) || cells.length === 0 || !cells.every((r) => Array.isArray(r) && r.length > 0 && r.every(isText))) return null;
  const headed = editor.look === "table" && (editor.headings !== null || o["headings"] === true);
  const grid = squared(cells as string[][]);
  const width = grid[0]?.length ?? 0;
  const body = headed ? grid.slice(1) : grid;
  const fixed = gridFixed(editor);
  if (body.length === 0 || (fixed.rows !== null && body.length !== fixed.rows) || (fixed.columns !== null && width !== fixed.columns)) return null;
  // What the problem gives stands as it gives it: its headings, and every cell it fills.
  if (editor.look === "table" && editor.headings !== null) grid[0] = [...editor.headings];
  if (editor.given !== null) {
    const top = headed ? 1 : 0;
    editor.given.forEach((row, r) => row.forEach((cell, c) => cell.trim() !== "" && ((grid[top + r] as string[])[c] = cell)));
  }
  const divider = editor.look !== "matrix" ? null : editor.divider !== null ? editor.divider : typeof o["divider"] === "number" && Number.isInteger(o["divider"]) && o["divider"] >= 1 && o["divider"] < width ? o["divider"] : null;
  return { v: 1, kind: "grid", cells: grid, divider, headings: headed };
}

/** The cells of a grid the learner fills: every cell but the headings the problem gives and the cells it fills. */
function learnerCells(record: Extract<AnswerRecord, { kind: "grid" }>, editor: Extract<AnswerEditor, { kind: "grid" }>): string[] {
  const top = record.headings ? 1 : 0;
  const own: string[] = record.headings && editor.headings === null ? [...(record.cells[0] ?? [])] : [];
  record.cells.slice(top).forEach((row, r) => row.forEach((cell, c) => (editor.given?.[r]?.[c] ?? "").trim() === "" && own.push(cell)));
  return own;
}

/** Whether the learner has given anything in the box: a value, a unit they type, a value of the list, a cell of their own. */
export function answerGiven(record: AnswerRecord, editor: StructuredEditor): boolean {
  if (record.kind === "number") return record.value.trim() !== "" || (editor.kind === "number" && editor.unit === "learner" && record.unit.trim() !== "");
  if (record.kind === "values") return record.values.some((v) => v.trim() !== "");
  if (record.kind === "formula") return mathCell(record.latex) !== "";
  return editor.kind === "grid" && learnerCells(record, editor).some((c) => c.trim() !== "");
}

/** A matrix cell or a formula as LaTeX: it is in a formula already, so $ signs the learner typed are left out. */
function mathCell(cell: string): string {
  return cell.replace(/\$/g, "").trim();
}

/** A matrix as LaTeX: square brackets, and with a dividing line an array whose columns are parted by | after column `divider`. */
export function matrixLatex(cells: readonly (readonly string[])[], divider: number | null): string {
  const width = Math.max(1, ...cells.map((r) => r.length));
  const rows = cells.map((r) => Array.from({ length: width }, (_, c) => mathCell(r[c] ?? "")).join(" & ")).join(" \\\\ ");
  if (divider === null) return `$\\begin{bmatrix} ${rows} \\end{bmatrix}$`;
  const spec = "c".repeat(divider) + "|" + "c".repeat(width - divider);
  return `$\\left[\\begin{array}{${spec}} ${rows} \\end{array}\\right]$`;
}

/** A grid record as the table the app's table block holds. */
const asTable = (record: Extract<AnswerRecord, { kind: "grid" }>): AnswerTable => ({ headings: record.headings, align: (record.cells[0] ?? []).map(() => "left" as const), rows: record.cells.map((r) => [...r]) });

/**
 * The answer as text, the one form every page draws and the attempt keeps: "12.4 m/s"; a list one value a line, each after its place's
 * name when the problem names them; a matrix in LaTeX; a table as its block. Empty when the learner has given nothing.
 */
export function answerText(record: AnswerRecord, editor: StructuredEditor): string {
  if (!answerGiven(record, editor)) return "";
  if (record.kind === "formula") return `$${mathCell(record.latex)}$`;
  if (record.kind === "number") return [record.value.trim(), record.unit.trim()].filter((p) => p !== "").join(" ");
  if (record.kind === "values") {
    const labels = editor.kind === "values" ? editor.labels : null;
    if (labels !== null) return record.values.map((v, i) => `${labels[i] ?? `Value ${i + 1}`}: ${v.trim()}`).join("\n");
    return record.values
      .map((v) => v.trim())
      .filter((v) => v !== "")
      .join("\n");
  }
  return editor.kind === "grid" && editor.look === "matrix" ? matrixLatex(record.cells, record.divider) : writeTable(asTable(record));
}

/** "row 1, column 3" for each cell of a matrix the learner left empty. */
function emptyPlaces(record: Extract<AnswerRecord, { kind: "grid" }>): string[] {
  const places: string[] = [];
  record.cells.forEach((row, r) => row.forEach((cell, c) => cell.trim() === "" && places.push(`row ${r + 1}, column ${c + 1}`)));
  return places;
}

/**
 * The answer as a model reads it: every part in its place and what the app supplied said apart from what the learner typed, so nothing
 * is solved, simplified, corrected or completed on the way (the user, 2026-12-18; the answer-tools consult).
 */
export function describeAnswer(record: AnswerRecord, editor: StructuredEditor): string {
  if (record.kind === "formula") return `[A formula the learner built in the app's formula box, given here in LaTeX as the box wrote it]\n${mathCell(record.latex) === "" ? "(left empty)" : `$${mathCell(record.latex)}$`}`;
  if (record.kind === "number") {
    if (editor.kind === "number" && editor.unit === "given") return `${record.value.trim() || "(empty)"} ${record.unit.trim()}\n[Typed in the app's number box: the learner typed the value "${record.value.trim()}"; the unit ${record.unit.trim()} stands after the box because the problem states it.]`;
    if (editor.kind === "number" && editor.unit === "learner") return `${[record.value.trim(), record.unit.trim()].filter((p) => p !== "").join(" ")}\n[Typed in the app's number box, the value and the unit in boxes of their own: value "${record.value.trim()}", unit ${record.unit.trim() === "" ? "left empty" : `"${record.unit.trim()}"`}.]`;
    return record.value.trim();
  }
  if (record.kind === "values") {
    const v = editor.kind === "values" ? editor : null;
    const order = v?.order === "any_order" ? "the order does not matter" : "in the order the learner gave them";
    const shown = v?.labels != null || v?.count != null ? record.values : record.values.filter((x) => x.trim() !== "");
    const lines = shown.map((x, i) => `${v?.labels?.[i] ?? `${i + 1}.`}${v?.labels != null ? ":" : ""} ${x.trim() === "" ? "(left empty)" : x.trim()}`);
    return [`[${shown.length === 1 ? "1 value" : `${shown.length} values`}, typed in the app's list of values, one box each; ${order}]`, ...lines].join("\n");
  }
  if (editor.kind === "grid" && editor.look === "table") return tableForModel(asTable(record));
  const rows = record.cells.length;
  const columns = record.cells[0]?.length ?? 0;
  const empty = emptyPlaces(record);
  const top = `[A matrix the learner made in the app's matrix box: ${rows} ${rows === 1 ? "row" : "rows"} by ${columns} ${columns === 1 ? "column" : "columns"}${record.divider === null ? ", with no dividing line" : `, with a dividing line after column ${record.divider}`}${empty.length === 0 ? "" : `; left empty: ${empty.join("; ")}`}]`;
  return `${top}\n${matrixLatex(record.cells, record.divider)}`;
}

/** The final answer as a model reads it: the record's description where the item has one of the app's own boxes, else the text as typed. */
export function finalForModel(editor: AnswerEditor | null | undefined, text: string, record: AnswerRecord | null | undefined): string {
  return isStructured(editor) && record != null && record.kind === editor.kind ? describeAnswer(record, editor) : text.trim();
}

/** The answer in a few words for the bar: "12.4 m/s", "2, 3" or "3 values", "Matrix 2 × 3", "Table 3 × 2". Null to use the text's own. */
export function shortRecord(record: AnswerRecord, editor: StructuredEditor): string | null {
  if (record.kind === "values") {
    const given = record.values.map((v) => v.trim()).filter((v) => v !== "");
    const joined = given.join(", ");
    return given.length <= 3 && joined.length <= 24 ? joined : `${given.length} values`;
  }
  if (record.kind === "grid") {
    const rows = record.cells.length - (record.headings ? 1 : 0);
    return `${editor.kind === "grid" && editor.look === "table" ? "Table" : "Matrix"} ${rows} × ${record.cells[0]?.length ?? 0}`;
  }
  return null;
}

// ---- The key as a record of the same shape ----------------------------------------------------------------------------------

/** A number as a key starts with one: a sign, digits (with thousands commas), a point, an exponent, or a fraction a/b. */
const LEADING_NUMBER = /^\s*([+-]?\$?(?:\d+\s*\/\s*\d+|(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[+-]?\d+)?))(?=\s|$|[^\d.,/])\s*(.*)$/i;

/** A key's number and the unit after it ("18 km/h" is "18" and "km/h"); null when it does not start with a number. */
export function splitQuantity(text: string): { value: string; unit: string } | null {
  const m = LEADING_NUMBER.exec(text.trim());
  if (m === null || !/\d/.test(m[1] as string)) return null;
  return { value: (m[1] as string).trim(), unit: (m[2] as string).trim() };
}

/** The column a matrix's dividing line stands after, from its array's column letters ("rr|r" is 2); null when it has none. */
export function matrixDivider(text: string): number | null {
  const spec = /\\begin\{array\}\{([^}]*)\}/.exec(text)?.[1];
  if (spec === undefined || !spec.includes("|")) return null;
  const before = (spec.split("|")[0] as string).replace(/[^lcr]/g, "").length;
  return before === 0 ? null : before;
}

/** The LaTeX of a text that is one formula and nothing else: "$x^2 - 1$", "$$x^2 - 1$$" or a bare "x^2 - 1"; null for words around a
 *  formula, two formulas or several lines. */
export function onlyFormula(text: string): string | null {
  const t = text.trim();
  if (t === "" || t.includes("\n")) return null;
  const wrapped = /^\$\$([^$]+)\$\$$/.exec(t) ?? /^\$([^$]+)\$$/.exec(t);
  if (wrapped !== null) return (wrapped[1] as string).trim();
  return t.includes("$") ? null : t;
}

/** The one table block a text holds, with nothing else around it; null for any other text. */
function onlyTable(text: string): AnswerTable | null {
  const t = text.trim();
  const blocks = tableBlocks(t);
  if (blocks.length !== 1) return null;
  const b = blocks[0] as { start: number; end: number; table: AnswerTable };
  return (t.slice(0, b.start) + t.slice(b.end)).trim() === "" ? b.table : null;
}

/**
 * The writer's key read as an answer in the item's box, or null when it cannot be: a number box takes one entry, a number with its unit
 * for a unit the learner types, the number alone otherwise (or with the problem's own unit after it); a list takes one entry for each
 * value; a matrix one entry that is a matrix in LaTeX and nothing else; a table one entry that is a table block; a formula one entry that
 * is one formula, between $ signs or bare, with no words around it. Its size, count and headings are held to what the box fixes.
 */
export function keyAnswer(editor: StructuredEditor, key: readonly string[]): AnswerRecord | null {
  const entries = key.map((k) => k.trim()).filter((k) => k !== "");
  if (editor.kind === "values") {
    const places = editor.labels?.length ?? editor.count;
    if (entries.length === 0 || (places !== null && entries.length !== places)) return null;
    return { v: 1, kind: "values", values: entries };
  }
  if (entries.length !== 1) return null;
  const entry = entries[0] as string;
  if (editor.kind === "formula") {
    const latex = onlyFormula(entry);
    return latex === null ? null : { v: 1, kind: "formula", latex };
  }
  if (editor.kind === "number") {
    const q = splitQuantity(entry);
    if (q === null) return null;
    if (editor.unit === "none" && q.unit !== "") return null;
    if (editor.unit === "learner" && q.unit === "") return null;
    if (editor.unit === "given" && q.unit !== "" && q.unit !== (editor.givenUnit ?? "").trim()) return null;
    return { v: 1, kind: "number", value: q.value, unit: editor.unit === "given" ? (editor.givenUnit ?? "") : q.unit };
  }
  const fixed = gridFixed(editor);
  const fits = (body: readonly (readonly string[])[], width: number): boolean => (fixed.rows === null || body.length === fixed.rows) && (fixed.columns === null || width === fixed.columns);
  if (editor.look === "matrix") {
    const cells = onlyMatrixCells(entry);
    if (cells === null) return null;
    const grid = squared(cells);
    const divider = matrixDivider(entry);
    if (!fits(grid, grid[0]?.length ?? 0) || (editor.divider !== null && divider !== editor.divider)) return null;
    return { v: 1, kind: "grid", cells: grid, divider, headings: false };
  }
  const table = onlyTable(entry);
  if (table === null) return null;
  const body = table.headings ? table.rows.slice(1) : table.rows;
  if (!fits(body, table.align.length)) return null;
  if (editor.headings !== null && (!table.headings || (table.rows[0] ?? []).some((h, i) => h.trim() !== (editor.headings?.[i] ?? "").trim()))) return null;
  return { v: 1, kind: "grid", cells: table.rows, divider: null, headings: table.headings };
}
