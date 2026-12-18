// Table's window over a written item's text box (stage 6 of the answer-input plan, docs/later.md): a grid of cells to fill in, which
// Insert puts into the work as a table block (answer-table.ts), between the lines the cursor was on. The work's text stays the one
// record, as with Formula's window: the grid only writes into it, and opened on a table already in the work it edits that table.
//
// Cells hold words, numbers and formulas between $ signs, one line each. Tab goes to the next cell (on the last one it adds a row),
// Enter and the arrow keys move between cells, and Ctrl+Enter inserts. Dragging across cells, or Shift and a press, chooses several:
// Ctrl+C or the foot's Copy puts them on the clipboard as a spreadsheet reads them, with an HTML table beside for Word (with no cells
// chosen Copy takes the whole table), and Delete empties them. Cells copied from Excel fill the grid from the cell the cursor is in, adding the rows and columns they need. Every change
// is a step Ctrl+Z takes back. Closing the window with changes not inserted asks first, as a settings window does (applying.tsx).
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Copy,
  Redo,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Trash2,
  Undo,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent, type ReactElement } from "react";
import { fromTsv, holdsCells, oneLine, squared, toHtml, toTsv, type Align, type AnswerTable } from "../../shared/answer-table.ts";
import { HelpTip } from "../HelpTip.tsx";
import { useHostWindow } from "../host-window.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";

/** A cell's place: its row and column, counted from 0, the headings' row included. */
interface Cell {
  r: number;
  c: number;
}

/** A rectangle of chosen cells, from one corner to the other. */
interface Range {
  from: Cell;
  to: Cell;
}

/** The rows and columns a range spans, lowest first. */
function spanOf(range: Range): { r0: number; r1: number; c0: number; c1: number } {
  return {
    r0: Math.min(range.from.r, range.to.r),
    r1: Math.max(range.from.r, range.to.r),
    c0: Math.min(range.from.c, range.to.c),
    c1: Math.max(range.from.c, range.to.c),
  };
}

const ICON = { size: 16, "aria-hidden": true } as const;

/** The table with its rows changed; each kept row as it was. */
const withRows = (t: AnswerTable, rows: string[][]): AnswerTable => ({ ...t, rows });

/** The cells a range holds, as rows. */
function cellsIn(t: AnswerTable, range: Range): string[][] {
  const { r0, r1, c0, c1 } = spanOf(range);
  return t.rows.slice(r0, r1 + 1).map((row) => row.slice(c0, c1 + 1));
}

interface Props {
  /** The table the window opens on: the one the cursor was in, the cells selected in the box, or a new one. */
  initial: AnswerTable;
  /** Called with the table to put in the work. */
  onInsert: (t: AnswerTable) => void;
  /** Called when the window closes without inserting. */
  onClose: () => void;
}

export function TableEditor({ initial, onInsert, onClose }: Props): ReactElement {
  const [table, setTable] = useState(initial);
  const [at, setAt] = useState<Cell>({ r: 0, c: 0 });
  const [range, setRange] = useState<Range | null>(null);
  const [asking, setAsking] = useState(false);
  const past = useRef<AnswerTable[]>([]);
  const future = useRef<AnswerTable[]>([]);
  /** The cell whose typing is the newest step, so a run of typing in one cell is one step of Undo. */
  const typing = useRef<string | null>(null);
  /** Where a drag across cells started, while the button is down. */
  const dragFrom = useRef<Cell | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const firstCell = useRef<HTMLInputElement | null>(null);
  /** The cell to put the cursor in once the grid is drawn again, and where in its words. */
  const [focusTo, setFocusTo] = useState<{ cell: Cell; caret: "start" | "end" } | null>(null);
  const host = useHostWindow();
  const rows = table.rows.length;
  const cols = table.align.length;
  const changed = JSON.stringify(table) !== JSON.stringify(initial);

  useLayoutEffect(() => {
    if (focusTo === null) return;
    const el = inputs.current.get(`${focusTo.cell.r}:${focusTo.cell.c}`);
    if (el !== undefined) {
      el.focus();
      const end = focusTo.caret === "end" ? el.value.length : 0;
      el.setSelectionRange(end, end);
    }
    setFocusTo(null);
  }, [focusTo]);

  /** A change to the grid as one step of Undo; the cursor goes to `cell` when one is given. */
  function commit(next: AnswerTable, cell?: Cell): void {
    past.current.push(table);
    future.current = [];
    typing.current = null;
    setTable(next);
    if (cell !== undefined) {
      setAt(cell);
      setFocusTo({ cell, caret: "end" });
    }
  }

  function undo(): void {
    const prev = past.current.pop();
    if (prev === undefined) return;
    future.current.push(table);
    typing.current = null;
    setTable(prev);
    setRange(null);
    keepIn(prev);
  }

  function redo(): void {
    const next = future.current.pop();
    if (next === undefined) return;
    past.current.push(table);
    typing.current = null;
    setTable(next);
    setRange(null);
    keepIn(next);
  }

  /** The cursor kept on a cell the table has, after Undo or Redo changes its size. */
  function keepIn(t: AnswerTable): void {
    const cell = { r: Math.min(at.r, t.rows.length - 1), c: Math.min(at.c, t.align.length - 1) };
    setAt(cell);
    setFocusTo({ cell, caret: "end" });
  }

  /** Typing in a cell: the first change since the cursor came to it is a new step of Undo, and the rest join it. */
  function type(cell: Cell, value: string): void {
    const key = `${cell.r}:${cell.c}`;
    if (typing.current !== key) {
      past.current.push(table);
      future.current = [];
      typing.current = key;
    }
    setRange(null);
    setTable(withRows(table, table.rows.map((row, r) => (r === cell.r ? row.map((v, c) => (c === cell.c ? oneLine(value) : v)) : row))));
  }

  function moveTo(cell: Cell, caret: "start" | "end" = "end"): void {
    setRange(null);
    setAt(cell);
    setFocusTo({ cell, caret });
  }

  /** The rows, or the columns, the next row or column action works on: the chosen cells', else the cursor's. */
  const span = range === null ? { r0: at.r, r1: at.r, c0: at.c, c1: at.c } : spanOf(range);

  function addRow(below: boolean): void {
    const where = below ? span.r1 + 1 : span.r0;
    const next = [...table.rows];
    next.splice(where, 0, Array<string>(cols).fill(""));
    setRange(null);
    commit(withRows(table, next), { r: where, c: at.c });
  }

  function removeRows(): void {
    if (span.r1 - span.r0 + 1 >= rows) return;
    const next = table.rows.filter((_, r) => r < span.r0 || r > span.r1);
    setRange(null);
    commit(withRows(table, next), { r: Math.min(span.r0, next.length - 1), c: at.c });
  }

  function moveRows(up: boolean): void {
    if (up ? span.r0 === 0 : span.r1 === rows - 1) return;
    const next = [...table.rows];
    const moved = next.splice(span.r0, span.r1 - span.r0 + 1);
    const to = up ? span.r0 - 1 : span.r0 + 1;
    next.splice(to, 0, ...moved);
    commit(withRows(table, next), { r: at.r + (up ? -1 : 1), c: at.c });
    if (range !== null) setRange({ from: { ...range.from, r: range.from.r + (up ? -1 : 1) }, to: { ...range.to, r: range.to.r + (up ? -1 : 1) } });
  }

  function addColumn(right: boolean): void {
    const where = right ? span.c1 + 1 : span.c0;
    const align = [...table.align];
    align.splice(where, 0, "left");
    setRange(null);
    commit({ ...table, align, rows: table.rows.map((row) => [...row.slice(0, where), "", ...row.slice(where)]) }, { r: at.r, c: where });
  }

  function removeColumns(): void {
    if (span.c1 - span.c0 + 1 >= cols) return;
    const keep = (_: unknown, c: number): boolean => c < span.c0 || c > span.c1;
    const align = table.align.filter(keep);
    setRange(null);
    commit({ ...table, align, rows: table.rows.map((row) => row.filter(keep)) }, { r: at.r, c: Math.min(span.c0, align.length - 1) });
  }

  function moveColumns(left: boolean): void {
    if (left ? span.c0 === 0 : span.c1 === cols - 1) return;
    const shift = <T,>(list: readonly T[]): T[] => {
      const next = [...list];
      const moved = next.splice(span.c0, span.c1 - span.c0 + 1);
      next.splice(left ? span.c0 - 1 : span.c0 + 1, 0, ...moved);
      return next;
    };
    commit({ ...table, align: shift(table.align), rows: table.rows.map(shift) }, { r: at.r, c: at.c + (left ? -1 : 1) });
    if (range !== null) setRange({ from: { ...range.from, c: range.from.c + (left ? -1 : 1) }, to: { ...range.to, c: range.to.c + (left ? -1 : 1) } });
  }

  function alignColumns(a: Align): void {
    if (table.align.every((v, c) => c < span.c0 || c > span.c1 || v === a)) return;
    commit({ ...table, align: table.align.map((v, c) => (c >= span.c0 && c <= span.c1 ? a : v)) });
    inputs.current.get(`${at.r}:${at.c}`)?.focus();
  }

  /** Empties the chosen cells. */
  function clearRange(): void {
    if (range === null) return;
    const { r0, r1, c0, c1 } = spanOf(range);
    commit(withRows(table, table.rows.map((row, r) => (r < r0 || r > r1 ? row : row.map((v, c) => (c < c0 || c > c1 ? v : ""))))));
  }

  /** Cells copied from a spreadsheet, put in from `from`, with the rows and columns they need added; they stay chosen. */
  function pasteCells(from: Cell, text: string): void {
    const block = fromTsv(text);
    const height = Math.max(rows, from.r + block.length);
    const width = Math.max(cols, from.c + (block[0]?.length ?? 1));
    const grid = squared([...table.rows, ...Array.from({ length: height - rows }, () => [] as string[])], width);
    block.forEach((row, i) => row.forEach((v, j) => ((grid[from.r + i] as string[])[from.c + j] = v)));
    const align = [...table.align, ...Array<Align>(width - cols).fill("left")];
    commit({ ...table, align, rows: grid }, from);
    setRange({ from, to: { r: from.r + block.length - 1, c: from.c + (block[0]?.length ?? 1) - 1 } });
  }

  /** The chosen cells (or, with none chosen and `all`, the whole table) as the clipboard's text and HTML. */
  function clipboardOf(all: boolean): { text: string; html: string } | null {
    const cells = range !== null ? cellsIn(table, range) : all ? table.rows : null;
    if (cells === null) return null;
    const headed = table.headings && (range === null || spanOf(range).r0 === 0);
    return { text: toTsv(cells), html: toHtml(cells, headed) };
  }

  /** Copy: the chosen cells, or the whole table, through the window's own copy, which can put both text and HTML on the clipboard. */
  function copyCells(): void {
    const data = clipboardOf(true);
    if (data === null) return;
    const put = (e: globalThis.ClipboardEvent): void => {
      e.preventDefault();
      e.clipboardData?.setData("text/plain", data.text);
      e.clipboardData?.setData("text/html", data.html);
    };
    host.document.addEventListener("copy", put, { once: true });
    host.document.execCommand("copy");
    host.document.removeEventListener("copy", put);
    inputs.current.get(`${at.r}:${at.c}`)?.focus();
  }

  function onCopy(e: ClipboardEvent): void {
    // With one cell or none chosen, Ctrl+C copies the words selected in the cell, as in any field.
    if (range === null || (range.from.r === range.to.r && range.from.c === range.to.c)) return;
    const data = clipboardOf(false);
    if (data === null) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", data.text);
    e.clipboardData.setData("text/html", data.html);
  }

  function onPaste(e: ClipboardEvent, cell: Cell): void {
    const text = e.clipboardData.getData("text/plain");
    if (!holdsCells(text)) return;
    e.preventDefault();
    pasteCells(range === null ? cell : { r: spanOf(range).r0, c: spanOf(range).c0 }, text);
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>, cell: Cell): void {
    if (e.nativeEvent.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const el = e.currentTarget;
    const caretAt = (where: number): boolean => el.selectionStart === where && el.selectionEnd === where;
    if (ctrl && key === "z" && !e.shiftKey) undo();
    else if (ctrl && (key === "y" || (key === "z" && e.shiftKey))) redo();
    else if (ctrl && e.key === "Enter") onInsert(table);
    else if (e.key === "Tab" && !ctrl && !e.altKey) {
      const n = cell.r * cols + cell.c + (e.shiftKey ? -1 : 1);
      if (n < 0) return;
      if (n >= rows * cols) commit(withRows(table, [...table.rows, Array<string>(cols).fill("")]), { r: rows, c: 0 });
      else moveTo({ r: Math.floor(n / cols), c: n % cols });
    } else if ((e.key === "Enter" && !e.shiftKey && !e.altKey) || e.key === "ArrowDown") {
      if (cell.r === rows - 1) return;
      moveTo({ r: cell.r + 1, c: cell.c });
    } else if (e.key === "ArrowUp") {
      if (cell.r === 0) return;
      moveTo({ r: cell.r - 1, c: cell.c });
    } else if (e.key === "ArrowLeft" && !e.shiftKey && caretAt(0) && cell.c > 0) moveTo({ r: cell.r, c: cell.c - 1 }, "end");
    else if (e.key === "ArrowRight" && !e.shiftKey && caretAt(el.value.length) && cell.c < cols - 1) moveTo({ r: cell.r, c: cell.c + 1 }, "start");
    else if ((e.key === "Delete" || e.key === "Backspace") && range !== null && !(range.from.r === range.to.r && range.from.c === range.to.c)) clearRange();
    else if (e.key === "Escape" && range !== null) setRange(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  /** The cell under the pointer, from its table cell's place. */
  const cellUnder = (target: EventTarget | null): Cell | null => {
    const td = (target as Element | null)?.closest?.("[data-r]");
    return td == null ? null : { r: Number(td.getAttribute("data-r")), c: Number(td.getAttribute("data-c")) };
  };

  function onPointerDown(e: PointerEvent): void {
    const cell = cellUnder(e.target);
    if (cell === null || e.button !== 0) return;
    if (e.shiftKey) {
      // Shift and a press chooses from the cursor's cell to this one, and the cursor stays.
      e.preventDefault();
      setRange({ from: at, to: cell });
      return;
    }
    dragFrom.current = cell;
    setRange(null);
  }

  function onPointerMove(e: PointerEvent): void {
    const from = dragFrom.current;
    if (from === null || (e.buttons & 1) === 0) return;
    const cell = cellUnder(e.target);
    if (cell === null) return;
    if (cell.r !== from.r || cell.c !== from.c) setRange({ from, to: cell });
  }

  const chosen = range === null ? null : spanOf(range);
  const isChosen = (r: number, c: number): boolean => chosen !== null && r >= chosen.r0 && r <= chosen.r1 && c >= chosen.c0 && c <= chosen.c1 && !(chosen.r0 === chosen.r1 && chosen.c0 === chosen.c1);
  const cellName = (r: number, c: number): string => {
    const head = table.headings ? table.rows[0]?.[c]?.trim() : "";
    const column = head ? head : `column ${c + 1}`;
    if (table.headings && r === 0) return `Heading of column ${c + 1}`;
    return `${column}, row ${table.headings ? r : r + 1}`;
  };
  const tool = (label: string, icon: ReactElement, act: () => void, off = false): ReactElement => (
    <button type="button" className="ink-icon" aria-label={label} title={label} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={act}>
      {icon}
    </button>
  );
  const alignNow = table.align[at.c] ?? "left";

  return (
    <>
    <SettingsWindow
      title="Table"
      size="wide"
      startAt={firstCell}
      onClose={() => (changed ? setAsking(true) : onClose())}
      foot={
        <div className="action-row">
          <button type="button" className="quiet row-start table-copy" title={range === null ? "Copy the whole table, to paste into Excel or Word" : "Copy the chosen cells, to paste into Excel or Word"} onMouseDown={(e) => e.preventDefault()} onClick={copyCells}>
            <Copy {...ICON} />
            {range === null ? "Copy the table" : "Copy the cells"}
          </button>
          <button type="button" className="quiet" onClick={onClose}>
            Discard
          </button>
          <button type="button" className="primary" onClick={() => onInsert(table)}>
            Insert
          </button>
        </div>
      }
    >
      <div className="table-editor">
        <div className="ink-tools table-tools" role="toolbar" aria-label="Table tools">
          <div className="ink-group" role="group" aria-label="Row">
            <span className="table-group-name">Row</span>
            {tool("Add a row above", <BetweenHorizontalStart {...ICON} />, () => addRow(false))}
            {tool("Add a row below", <BetweenHorizontalEnd {...ICON} />, () => addRow(true))}
            {tool("Move up", <ArrowUp {...ICON} />, () => moveRows(true), span.r0 === 0)}
            {tool("Move down", <ArrowDown {...ICON} />, () => moveRows(false), span.r1 === rows - 1)}
            {tool(span.r1 > span.r0 ? "Remove the rows" : "Remove the row", <Trash2 {...ICON} />, removeRows, span.r1 - span.r0 + 1 >= rows)}
          </div>
          <div className="ink-group" role="group" aria-label="Column">
            <span className="table-group-name">Column</span>
            {tool("Add a column to the left", <BetweenVerticalStart {...ICON} />, () => addColumn(false))}
            {tool("Add a column to the right", <BetweenVerticalEnd {...ICON} />, () => addColumn(true))}
            {tool("Move left", <ArrowLeft {...ICON} />, () => moveColumns(true), span.c0 === 0)}
            {tool("Move right", <ArrowRight {...ICON} />, () => moveColumns(false), span.c1 === cols - 1)}
            {tool(span.c1 > span.c0 ? "Remove the columns" : "Remove the column", <Trash2 {...ICON} />, removeColumns, span.c1 - span.c0 + 1 >= cols)}
          </div>
          <div className="ink-group" role="radiogroup" aria-label="Alignment">
            {(
              [
                ["left", "Align left", <TextAlignStart key="l" {...ICON} />],
                ["center", "Centre", <TextAlignCenter key="c" {...ICON} />],
                ["right", "Align right", <TextAlignEnd key="r" {...ICON} />],
              ] as const
            ).map(([a, label, icon]) => (
              <button key={a} type="button" role="radio" aria-checked={alignNow === a} className="ink-icon" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={() => alignColumns(a)}>
                {icon}
              </button>
            ))}
          </div>
          <div className="ink-group" role="group" aria-label="History">
            {tool("Undo (Ctrl+Z)", <Undo {...ICON} />, undo, past.current.length === 0)}
            {tool("Redo (Ctrl+Y)", <Redo {...ICON} />, redo, future.current.length === 0)}
          </div>
          <HelpTip
            label="How the table works"
            place="below-end"
            tip="Tab goes to the next cell, and on the last cell adds a row; Enter and the arrow keys move between cells. Drag across cells, or Shift and click, to choose several: Ctrl+C copies them and Delete empties them. Cells copied from Excel paste in from the cell the cursor is in. A formula goes between $ signs."
          />
        </div>
        <label className="table-headings">
          <input type="checkbox" checked={table.headings} onChange={(e) => commit({ ...table, headings: e.target.checked })} />
          First row is headings
        </label>
        <div className="table-lane" onCopy={onCopy} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => (dragFrom.current = null)}>
          <table className={`table-grid${table.headings ? " headed" : ""}`}>
            <tbody>
              {table.rows.map((row, r) => (
                <tr key={r} className={table.headings && r === 0 ? "table-head-row" : undefined}>
                  {row.map((v, c) => (
                    <td key={c} data-r={r} data-c={c} className={isChosen(r, c) ? "chosen" : undefined}>
                      <input
                        ref={(el) => {
                          const key = `${r}:${c}`;
                          if (el === null) inputs.current.delete(key);
                          else inputs.current.set(key, el);
                          if (r === 0 && c === 0) firstCell.current = el;
                        }}
                        className="table-cell"
                        style={{ textAlign: table.align[c] ?? "left" }}
                        value={v}
                        aria-label={cellName(r, c)}
                        spellCheck={false}
                        onFocus={() => {
                          if (at.r !== r || at.c !== c) typing.current = null;
                          setAt({ r, c });
                        }}
                        onChange={(e) => type({ r, c }, e.target.value)}
                        onKeyDown={(e) => onKey(e, { r, c })}
                        onPaste={(e) => onPaste(e, { r, c })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </SettingsWindow>
      {asking && (
        <SettingsWindow title="Insert the table?" size="small" onClose={() => setAsking(false)}>
          <div className="leave-question">
            <p>The table has changes that are not in your work yet.</p>
            <div className="action-row">
              <button type="button" className="quiet" onClick={() => setAsking(false)}>
                Cancel
              </button>
              <button type="button" className="quiet" onClick={onClose}>
                Discard
              </button>
              <button type="button" className="primary" onClick={() => onInsert(table)}>
                Insert
              </button>
            </div>
          </div>
        </SettingsWindow>
      )}
    </>
  );
}
