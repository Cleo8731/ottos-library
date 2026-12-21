// The app's own answer boxes on a practice problem's Final answer tab (stages C and D of "Answers that fit the problem", docs/later.md; the
// user's go-ahead 2026-12-18): a number with its unit apart, a list of values, a grid shown as a matrix or a table, and a formula built
// as it is drawn (MathLive's field, MathField.tsx). The item writer
// chose the box and gave it only what the problem gives (shared/answer-record.ts); everything else the learner sets: a grid's size starts
// at two by two whatever the key is, a list starts with one box, a matrix has no dividing line until the learner draws one.
//
// The answer is one record that WrittenBox keeps and saves; these boxes only show it and change it. Ctrl+Enter hands it in from any
// field, as from the plain box (answer-keys.ts). In a list, Enter goes to the next value (or adds one, where the learner sets how many) and
// Backspace in an empty value takes it out. In a grid, Enter and the arrow keys move between cells as in Table's window, and cells copied
// from Excel fill the grid from the cell the cursor is in, adding the rows and columns they need where the learner sets the size. Rows or
// columns taken off keep what was typed in them, so adding them back brings it back while the problem is open.
import { Minus, Plus, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import { fromTsv, holdsCells, oneLine } from "../../shared/answer-table.ts";
import { gridFixed, type AnswerEditor, type AnswerRecord, type StructuredEditor } from "../../shared/answer-record.ts";
import { FormulaText } from "./FormulaText.tsx";
import { MathField, type MathFieldHandle } from "./MathField.tsx";

const ICON = { size: 16, "aria-hidden": true } as const;

/** A matrix cell the problem gives is drawn as a formula only when it holds one ("\\frac{1}{2}", "x^2"); a plain number stays in the
 *  typed cells' face, so the rows read as one. */
const FORMULA_MARK = /[\\^_{}]/;

interface Props {
  editor: StructuredEditor;
  record: AnswerRecord;
  /** Only the formula box needs an example. The other boxes already show a place for each part. */
  answerExample: string | null;
  onChange: (record: AnswerRecord) => void;
  disabled: boolean;
  /** Ctrl+Enter in any field: hand the answer in, when it may be. */
  onSubmitKey: () => void;
  /** The box's first field, which Final answer focuses when the bar's answer is pressed. */
  first: RefObject<HTMLInputElement | null>;
  /** The formula box's field, focused in the same way. */
  formula?: RefObject<MathFieldHandle | null>;
  /** Whether the box takes the keyboard once made (made again with an answer from the work, its field is made after the tab opens). */
  focusOnMade?: boolean;
}

/** Ctrl+Enter, as the main button's key from a box (answer-keys.ts); true when it was pressed and handled. */
function submitKey(e: KeyboardEvent<HTMLInputElement>, onSubmitKey: () => void): boolean {
  if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.altKey || e.nativeEvent.isComposing) return false;
  e.preventDefault();
  onSubmitKey();
  return true;
}

export function AnswerBox(props: Props): ReactElement {
  const { editor, record } = props;
  if (editor.kind === "number" && record.kind === "number") return <NumberBox {...props} editor={editor} record={record} />;
  if (editor.kind === "values" && record.kind === "values") return <ValuesBox {...props} editor={editor} record={record} />;
  if (editor.kind === "grid" && record.kind === "grid") return <GridBox {...props} editor={editor} record={record} />;
  if (editor.kind === "formula" && record.kind === "formula") return <FormulaBox {...props} editor={editor} record={record} />;
  return <></>;
}

// ---- A formula ------------------------------------------------------------------------------------------------------------

function FormulaBox({ record, answerExample, onChange, disabled, onSubmitKey, formula, focusOnMade = false }: Narrow<"formula">): ReactElement {
  return (
    <div className="answer-formula">
      <MathField
        initial={record.latex}
        placeholder={answerExample}
        autoFocus={focusOnMade}
        disabled={disabled}
        label="Your answer"
        onChange={(latex) => onChange({ ...record, latex })}
        // Ctrl+Enter hands the answer in, as from every other box.
        onKey={(e) => {
          if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.altKey) return false;
          onSubmitKey();
          return true;
        }}
        onReady={(handle) => {
          if (formula !== undefined) formula.current = handle;
        }}
      />
    </div>
  );
}

type Narrow<K extends AnswerRecord["kind"]> = Omit<Props, "editor" | "record"> & { editor: Extract<AnswerEditor, { kind: K }>; record: Extract<AnswerRecord, { kind: K }> };

// ---- A number and its unit ------------------------------------------------------------------------------------------------

function NumberBox({ editor, record, onChange, disabled, onSubmitKey, first }: Narrow<"number">): ReactElement {
  return (
    <div className="answer-number">
      <input
        ref={first}
        type="text"
        inputMode="decimal"
        className="answer-value"
        value={record.value}
        aria-label="Your answer"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        onChange={(e) => onChange({ ...record, value: oneLine(e.target.value) })}
        onKeyDown={(e) => submitKey(e, onSubmitKey)}
      />
      {editor.unit === "learner" && (
        <input
          type="text"
          className="answer-unit"
          value={record.unit}
          aria-label="Its unit"
          placeholder="Unit"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(e) => onChange({ ...record, unit: oneLine(e.target.value) })}
          onKeyDown={(e) => submitKey(e, onSubmitKey)}
        />
      )}
      {editor.unit === "given" && (
        <span className="answer-given-unit">
          <FormulaText text={record.unit} inline />
        </span>
      )}
    </div>
  );
}

// ---- A list of values -----------------------------------------------------------------------------------------------------

function ValuesBox({ editor, record, onChange, disabled, onSubmitKey, first }: Narrow<"values">): ReactElement {
  // The problem sets how many places there are when it says how many or names them; otherwise the learner adds as many as they find.
  const fixed = (editor.labels?.length ?? editor.count) !== null;
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (focusAt === null) return;
    fields.current[focusAt]?.focus();
    setFocusAt(null);
  }, [focusAt]);
  const values = record.values;
  const put = (next: string[]): void => onChange({ ...record, values: next });
  const add = (at: number): void => {
    put([...values.slice(0, at), "", ...values.slice(at)]);
    setFocusAt(at);
  };
  const remove = (i: number): void => {
    if (values.length <= 1) return;
    put(values.filter((_, j) => j !== i));
    setFocusAt(Math.max(0, i - 1));
  };

  function onKey(e: KeyboardEvent<HTMLInputElement>, i: number): void {
    if (submitKey(e, onSubmitKey) || e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      if (i < values.length - 1) setFocusAt(i + 1);
      else if (!fixed) add(values.length);
    } else if (e.key === "ArrowDown" && i < values.length - 1) setFocusAt(i + 1);
    else if (e.key === "ArrowUp" && i > 0) setFocusAt(i - 1);
    else if (e.key === "Backspace" && !fixed && values[i] === "" && values.length > 1) remove(i);
    else return;
    e.preventDefault();
  }

  return (
    <div className="answer-values">
      <ol style={{ gridTemplateColumns: `repeat(${(editor.labels !== null || editor.order === "in_order" ? 1 : 0) + 1 + (fixed ? 0 : 1)}, auto)` }}>
        {values.map((v, i) => (
          <li key={i}>
            {editor.labels !== null ? (
              <label className="answer-label" htmlFor={`answer-value-${i}`}>
                <FormulaText text={editor.labels[i] ?? ""} inline />
              </label>
            ) : (
              editor.order === "in_order" && <span className="answer-place" aria-hidden="true">{i + 1}</span>
            )}
            <input
              id={`answer-value-${i}`}
              ref={(el) => {
                fields.current[i] = el;
                if (i === 0) first.current = el;
              }}
              type="text"
              className="answer-value"
              value={v}
              aria-label={editor.labels !== null ? undefined : editor.order === "in_order" ? `Value ${i + 1}` : `A value (${i + 1} of ${values.length})`}
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              onChange={(e) => put(values.map((x, j) => (j === i ? oneLine(e.target.value) : x)))}
              onKeyDown={(e) => onKey(e, i)}
            />
            {!fixed && (
              <button type="button" className="ink-icon answer-remove" aria-label="Take this value out" title="Take this value out" disabled={disabled || values.length <= 1} onClick={() => remove(i)}>
                <X {...ICON} />
              </button>
            )}
          </li>
        ))}
      </ol>
      {!fixed && (
        <button type="button" className="quiet answer-add" disabled={disabled} onClick={() => add(values.length)}>
          <Plus {...ICON} />
          Add a value
        </button>
      )}
    </div>
  );
}

// ---- A grid: a matrix or a table ------------------------------------------------------------------------------------------

/** A cell's place in the record's rows, the headings' row included. */
interface Place {
  r: number;
  c: number;
}

function GridBox({ editor, record, onChange, disabled, onSubmitKey, first }: Narrow<"grid">): ReactElement {
  const fixed = gridFixed(editor);
  const matrix = editor.look === "matrix";
  const top = record.headings ? 1 : 0;
  const rows = record.cells.length - top;
  const cols = record.cells[0]?.length ?? 0;
  /** Every body cell typed while the problem is open, at the largest size the grid has had, so a row or column taken off and put back keeps its cells. */
  const spare = useRef<string[][]>(record.cells.slice(top).map((r) => [...r]));
  /** A row of headings the learner typed, kept while it is turned off. */
  const spareHead = useRef<string[]>(record.headings ? [...(record.cells[0] ?? [])] : []);
  const cellsRef = useRef(new Map<string, HTMLInputElement>());
  const [focusTo, setFocusTo] = useState<Place | null>(null);
  useLayoutEffect(() => {
    if (focusTo === null) return;
    cellsRef.current.get(`${focusTo.r}:${focusTo.c}`)?.focus();
    setFocusTo(null);
  }, [focusTo]);

  /** Whether the problem gives this cell (a heading it gives, or a cell of the grid it gives to complete): it is shown, not typed in. */
  const givenAt = (r: number, c: number): string | null => {
    if (record.headings && r === 0) return editor.headings !== null ? (editor.headings[c] ?? "") : null;
    const cell = editor.given?.[r - top]?.[c] ?? "";
    return cell.trim() === "" ? null : cell;
  };

  /** Keeps a body cell in the spare grid, growing it as needed. */
  function keepSpare(r: number, c: number, v: string): void {
    const sp = spare.current;
    while (sp.length <= r) sp.push([]);
    const row = sp[r] as string[];
    while (row.length <= c) row.push("");
    row[c] = v;
  }

  function setCell(at: Place, v: string): void {
    const value = oneLine(v);
    if (at.r >= top) keepSpare(at.r - top, at.c, value);
    else spareHead.current[at.c] = value;
    onChange({ ...record, cells: record.cells.map((row, r) => (r === at.r ? row.map((x, c) => (c === at.c ? value : x)) : row)) });
  }

  /** The grid at a new size, its cells taken from what was typed at each place. */
  function resize(nRows: number, nCols: number): void {
    const body = Array.from({ length: nRows }, (_, r) => Array.from({ length: nCols }, (_, c) => spare.current[r]?.[c] ?? ""));
    const head = record.headings ? [Array.from({ length: nCols }, (_, c) => spareHead.current[c] ?? "")] : [];
    onChange({ ...record, cells: [...head, ...body], divider: record.divider !== null && record.divider >= nCols ? null : record.divider });
  }

  function setHeadings(on: boolean): void {
    if (on) onChange({ ...record, headings: true, cells: [Array.from({ length: cols }, (_, c) => spareHead.current[c] ?? ""), ...record.cells] });
    else onChange({ ...record, headings: false, cells: record.cells.slice(1) });
  }

  /** Cells copied from a spreadsheet, put in from `from`: the grid grows where the learner sets its size, and given cells stay. */
  function pasteCells(from: Place, text: string): void {
    const block = fromTsv(text);
    const needRows = from.r - top + block.length;
    const needCols = from.c + Math.max(1, ...block.map((r) => r.length));
    const nRows = fixed.rows === null ? Math.max(rows, needRows) : rows;
    const nCols = fixed.columns === null ? Math.max(cols, needCols) : cols;
    block.forEach((row, i) => row.forEach((v, j) => from.r - top + i >= 0 && keepSpare(from.r - top + i, from.c + j, oneLine(v))));
    const body = Array.from({ length: nRows }, (_, r) => Array.from({ length: nCols }, (_, c) => (givenAt(r + top, c) ?? spare.current[r]?.[c] ?? "")));
    const head = record.headings ? [Array.from({ length: nCols }, (_, c) => record.cells[0]?.[c] ?? "")] : [];
    onChange({ ...record, cells: [...head, ...body] });
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>, at: Place): void {
    const text = e.clipboardData.getData("text/plain");
    if (!holdsCells(text) || at.r < top) return;
    e.preventDefault();
    pasteCells(at, text);
  }

  /** The next cell to type in from `at`, going `dr` rows and `dc` columns, past the cells the problem gives; null at the grid's edge. */
  function stepFrom(at: Place, dr: number, dc: number): Place | null {
    let r = at.r + dr;
    let c = at.c + dc;
    while (r >= 0 && r < record.cells.length && c >= 0 && c < cols) {
      if (givenAt(r, c) === null) return { r, c };
      r += dr;
      c += dc;
    }
    return null;
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>, at: Place): void {
    if (submitKey(e, onSubmitKey) || e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const caretAt = (where: number): boolean => el.selectionStart === where && el.selectionEnd === where;
    let to: Place | null = null;
    if ((e.key === "Enter" && !e.shiftKey && !e.altKey) || e.key === "ArrowDown") to = stepFrom(at, 1, 0);
    else if (e.key === "ArrowUp") to = stepFrom(at, -1, 0);
    else if (e.key === "ArrowLeft" && !e.shiftKey && caretAt(0)) to = stepFrom(at, 0, -1);
    else if (e.key === "ArrowRight" && !e.shiftKey && caretAt(el.value.length)) to = stepFrom(at, 0, 1);
    else return;
    e.preventDefault();
    if (to !== null) setFocusTo(to);
  }

  const cellName = (r: number, c: number): string => {
    if (record.headings && r === 0) return `Heading of column ${c + 1}`;
    const head = record.headings ? record.cells[0]?.[c]?.trim() : "";
    return `${head ? head : `Column ${c + 1}`}, row ${r - top + 1}`;
  };
  let firstSet = false;
  const cell = (r: number, c: number): ReactElement => {
    const given = givenAt(r, c);
    const divided = matrix && record.divider !== null && c === record.divider - 1;
    const afterDivided = matrix && record.divider !== null && c === record.divider;
    const className = [given !== null ? "given" : "", divided ? "divided" : "", afterDivided ? "after-divided" : ""].filter((n) => n !== "").join(" ") || undefined;
    if (given !== null) {
      return (
        <td key={c} className={className}>
          <span className="answer-given-cell">{matrix && FORMULA_MARK.test(given) ? <FormulaText text={`$${given.replace(/\$/g, "")}$`} inline /> : <FormulaText text={given} inline />}</span>
        </td>
      );
    }
    const isFirst = !firstSet;
    firstSet = true;
    return (
      <td key={c} className={className}>
        <input
          // A table's cell is Table window's borderless cell; a matrix's is a box of its own between the brackets.
          {...(matrix ? { type: "text" } : {})}
          ref={(el) => {
            const key = `${r}:${c}`;
            if (el === null) cellsRef.current.delete(key);
            else cellsRef.current.set(key, el);
            if (isFirst) first.current = el;
          }}
          className={matrix ? "answer-matrix-cell" : "table-cell"}
          value={record.cells[r]?.[c] ?? ""}
          aria-label={cellName(r, c)}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(e) => setCell({ r, c }, e.target.value)}
          onKeyDown={(e) => onKey(e, { r, c })}
          onPaste={(e) => onPaste(e, { r, c })}
        />
      </td>
    );
  };

  const stepper = (name: string, n: number, set: (n: number) => void): ReactElement => (
    <div className="answer-stepper" role="group" aria-label={name}>
      <span className="answer-stepper-name">{name}</span>
      <button type="button" className="ink-icon" aria-label={`One ${name === "Rows" ? "row" : "column"} fewer`} title={`One ${name === "Rows" ? "row" : "column"} fewer`} disabled={disabled || n <= 1} onClick={() => set(n - 1)}>
        <Minus {...ICON} />
      </button>
      <span className="answer-stepper-count">{n}</span>
      <button type="button" className="ink-icon" aria-label={`One ${name === "Rows" ? "row" : "column"} more`} title={`One ${name === "Rows" ? "row" : "column"} more`} disabled={disabled} onClick={() => set(n + 1)}>
        <Plus {...ICON} />
      </button>
    </div>
  );
  const sizeFree = fixed.rows === null || fixed.columns === null;
  const dividerFree = matrix && editor.divider === null && cols >= 2;
  const headingsFree = !matrix && editor.headings === null;

  return (
    <div className="answer-grid">
      {(sizeFree || dividerFree || headingsFree) && (
        <div className="answer-grid-tools">
          {fixed.rows === null && stepper("Rows", rows, (n) => resize(n, cols))}
          {fixed.columns === null && stepper("Columns", cols, (n) => resize(rows, n))}
          {dividerFree && (
            <select className="answer-divider" aria-label="Dividing line" value={record.divider ?? ""} disabled={disabled} onChange={(e) => onChange({ ...record, divider: e.target.value === "" ? null : Number(e.target.value) })}>
              <option value="">No dividing line</option>
              {Array.from({ length: cols - 1 }, (_, i) => (
                <option key={i} value={i + 1}>
                  Line after column {i + 1}
                </option>
              ))}
            </select>
          )}
          {headingsFree && (
            <label className="table-headings">
              <input type="checkbox" checked={record.headings} disabled={disabled} onChange={(e) => setHeadings(e.target.checked)} />
              Headings
            </label>
          )}
        </div>
      )}
      {matrix ? (
        <div className="answer-matrix-lane">
          <div className="answer-matrix">
            <table>
              <tbody>
                {record.cells.map((row, r) => (
                  <tr key={r}>{row.map((_, c) => cell(r, c))}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="table-lane answer-table-lane">
          <table className={`table-grid${record.headings ? " headed" : ""}`}>
            <tbody>
              {record.cells.map((row, r) => (
                <tr key={r} className={record.headings && r === 0 ? "table-head-row" : undefined}>
                  {row.map((_, c) => cell(r, c))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
