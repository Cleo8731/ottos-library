// The tools over a written item's text box, beside Speak, and over its final answer's box: Symbols (a searchable picker of symbols to
// put in at the cursor), Formula (a window where a formula is built as it is drawn, put in as LaTeX between $ signs; also Alt+=), Table
// (a window of cells, put in as a table block, answer-table.ts) and Preview (the text with its formulas and tables drawn, under the
// box). Each set of tools puts its text in its own box. Nothing typed is ever changed by itself: a symbol, a formula or a table goes in only when the
// learner picks it, and each one is a single step that Ctrl+Z takes back. The picker and the windows open in the window the box is in,
// the app's own or a pop-out.
import { Eye, Omega, Radical, Table } from "lucide-react";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactElement, type Ref, type RefObject } from "react";
import { insideFormula } from "../../shared/markdown-dollars.ts";
import { findSymbols, shownSymbol, symbolText, type SymbolEntry } from "../../shared/symbols.ts";
import { ICON } from "../icons.tsx";
import { Popover } from "../materials/Popover.tsx";
import { FormulaEditor } from "./FormulaEditor.tsx";
import { formulaSpot, type FormulaSpot } from "./formula-source.ts";
import { TableEditor } from "./TableEditor.tsx";
import { tableSpot, tableText, type TableSpot } from "./table-source.ts";
import { emptyTable, type AnswerTable } from "../../shared/answer-table.ts";

/** A field the writing tools put text in: the work's text box, or the final answer's box. */
export type WritingField = HTMLTextAreaElement | HTMLInputElement;

/**
 * Puts `text` in place of the box's selection as one step of the box's own undo, then puts the cursor `back` characters before the end
 * of what went in (so an empty formula's cursor stands between its $ signs). The box tells React of the change as typing would.
 */
export function putInBox(box: WritingField, text: string, back = 0): void {
  box.focus();
  // insertText keeps the box's undo history, which setting its value would wipe; it is the browser's own typing, so React hears it.
  if (!box.ownerDocument.execCommand("insertText", false, text)) box.setRangeText(text, box.selectionStart ?? 0, box.selectionEnd ?? 0, "end");
  const end = box.selectionEnd ?? 0;
  box.setSelectionRange(end - back, end - back);
}

/** Where Formula's window writes in a field (formulaSpot), read when the window opens, with the field itself. */
type FormulaPlace = FormulaSpot & { box: WritingField };

/** The place Formula's window writes to in `box`, and the LaTeX it opens on. */
function formulaPlace(box: WritingField): FormulaPlace {
  const start = box.selectionStart ?? 0;
  return { box, ...formulaSpot(box.value, start, box.selectionEnd ?? start) };
}

/** What the tools can be asked to do from outside them: Alt+= in a field opens Formula's window. */
export interface WritingActions {
  formula: () => void;
}

interface Props {
  /** The box the tools put symbols and formulas in. */
  field: () => WritingField | null;
  /** The box a table goes in: the same box, for the work's tools and the final answer's. */
  workBox: () => HTMLTextAreaElement | null;
  disabled: boolean;
  /** Whether the drawn work shows under the box. */
  preview: boolean;
  onPreview: (shown: boolean) => void;
  actions?: Ref<WritingActions>;
  /** The groups of symbols this problem's learner needs, which the picker shows first (the item writer names them). */
  symbolGroups?: readonly string[];
}

export function WritingTools({ field, workBox, disabled, preview, onPreview, actions, symbolGroups = [] }: Props): ReactElement {
  const [picking, setPicking] = useState(false);
  const symbolsButton = useRef<HTMLButtonElement>(null);
  const formulaButton = useRef<HTMLButtonElement>(null);
  /** Where the open formula window writes, and the LaTeX it opened on; null while it is shut. */
  const [formula, setFormula] = useState<FormulaPlace | null>(null);
  /** Where the open table window writes, and the table it opened on; null while it is shut. */
  const [table, setTable] = useState<(TableSpot & { box: HTMLTextAreaElement }) | null>(null);

  function openTable(): void {
    const box = workBox();
    if (box === null || disabled) return;
    setPicking(false);
    setTable({ box, ...tableSpot(box.value, box.selectionStart, box.selectionEnd) });
  }

  /**
   * What the table window's closing leaves to do once it is gone: the table to put in, or null to put the cursor back. Table's window
   * is modal, so the box behind it takes neither the cursor nor typing until the window has left the page.
   */
  const afterTable = useRef<{ place: TableSpot & { box: HTMLTextAreaElement }; insert: AnswerTable | null } | null>(null);
  useLayoutEffect(() => {
    const after = afterTable.current;
    if (table !== null || after === null) return;
    afterTable.current = null;
    // Just after React has drawn the page without the window, not while it draws: the box tells React of the new text as typing
    // would, and React, still drawing, would put the old text back first, which leaves the box's undo garbled.
    queueMicrotask(() => {
      const { place, insert } = after;
      place.box.focus();
      // A table with no cell filled puts nothing in.
      if (insert === null || emptyTable(insert)) return;
      place.box.setSelectionRange(place.start, place.end);
      putInBox(place.box, tableText(place, insert));
    });
  }, [table]);

  /** Shuts the table window; then the table goes where the window was opened from, as one step of the box's undo. */
  function closeTable(insert: AnswerTable | null): void {
    if (table !== null) afterTable.current = { place: table, insert };
    setTable(null);
  }

  function openFormula(): void {
    const el = field();
    if (el === null || disabled) return;
    setPicking(false);
    setFormula(formulaPlace(el));
  }
  useImperativeHandle(actions, () => ({ formula: openFormula }));

  /** The formula goes where the window was opened from, as one step of the box's undo; an empty one puts nothing in. */
  function insertFormula(tex: string): void {
    const place = formula;
    setFormula(null);
    if (place === null) return;
    const { box } = place;
    box.focus();
    if (tex === "") return;
    box.setSelectionRange(place.start, place.end);
    putInBox(box, `${place.before}${tex}${place.after}`);
  }

  /** A picked symbol goes in at the cursor of the field the learner was writing in (symbolText). */
  function put(sym: SymbolEntry): void {
    const el = field();
    if (el === null) return;
    const start = el.selectionStart ?? 0;
    const { text, back } = symbolText(sym, insideFormula(el.value, start), el.value.slice(start, el.selectionEnd ?? start));
    putInBox(el, text, back);
  }

  return (
    <>
      <button
        ref={symbolsButton}
        type="button"
        className="quiet"
        aria-expanded={picking}
        disabled={disabled}
        title="Symbols: Greek letters, arrows, maths, accents and more"
        // The cursor stays in the box, so the symbol goes where it was.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setPicking((p) => !p)}
      >
        <Omega {...ICON} size={16} />
        Symbols
      </button>
      <button
        ref={formulaButton}
        type="button"
        className="quiet"
        aria-expanded={formula !== null}
        disabled={disabled}
        title="Build a formula as it is drawn; it goes in as LaTeX between $ signs (Alt+=)"
        // The cursor stays in the box, so the window knows where the formula goes.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => (formula === null ? openFormula() : setFormula(null))}
      >
        <Radical {...ICON} size={16} />
        Formula
      </button>
      <button
        type="button"
        className="quiet"
        aria-expanded={table !== null}
        disabled={disabled}
        title="A table of cells; cells copied from Excel can be pasted in"
        // The cursor stays in the box, so the window knows where the table goes.
        onMouseDown={(e) => e.preventDefault()}
        onClick={openTable}
      >
        <Table {...ICON} size={16} />
        Table
      </button>
      <button
        type="button"
        className="quiet"
        aria-pressed={preview}
        title="Your work with its formulas and tables drawn, under the box"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onPreview(!preview)}
      >
        <Eye {...ICON} size={16} />
        Preview
      </button>
      {picking && <SymbolPicker anchor={symbolsButton} onPick={put} onClose={() => setPicking(false)} back={field} first={symbolGroups} />}
      {table !== null && (
<TableEditor initial={table.table} onInsert={closeTable} onClose={() => closeTable(null)} />
      )}
      {formula !== null && <FormulaEditor anchor={formulaButton} initial={formula.tex} onInsert={insertFormula} onClose={() => setFormula(null)} back={() => formula.box} />}
    </>
  );
}

interface PickerProps {
  anchor: RefObject<HTMLButtonElement | null>;
  onPick: (sym: SymbolEntry) => void;
  onClose: () => void;
  back: () => WritingField | null;
  /** The groups shown first; every other group follows in its usual place. */
  first: readonly string[];
}

function SymbolPicker({ anchor, onPick, onClose, back, first }: PickerProps): ReactElement {
  const [search, setSearch] = useState("");
  const groups = findSymbols(search, first);
  const searchBox = useRef<HTMLInputElement>(null);
  // The search takes the keyboard once the picker is placed and shown (a hidden box cannot), in the window the picker is drawn in.
  useEffect(() => {
    const el = searchBox.current;
    if (el === null) return;
    const view = el.ownerDocument.defaultView ?? window;
    const frame = view.requestAnimationFrame(() => el.focus());
    return () => view.cancelAnimationFrame(frame);
  }, []);
  return (
    <Popover anchor={anchor} onClose={onClose} className="symbol-picker" label="Symbols" refocus={back} keepInView={back}>
      <input
        ref={searchBox}
        type="search"
        className="symbol-search"
        value={search}
        placeholder="Search: lambda, less than or equal, arrow"
        aria-label="Search the symbols"
        spellCheck={false}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          // Enter puts in the first symbol found, as a search's first result.
          const first = groups[0]?.symbols[0];
          if (e.key === "Enter" && !e.nativeEvent.isComposing && first !== undefined) {
            e.preventDefault();
            onPick(first);
          }
        }}
      />
      <div className="symbol-groups">
        {groups.length === 0 && <p className="muted">No symbol is called that.</p>}
        {groups.map((g) => (
          <section key={g.name} aria-label={g.name}>
            <h4 className="label">{g.name}</h4>
            <div className="symbol-grid">
              {g.symbols.map((sym) => (
                <button key={sym.char + sym.names[0]} type="button" className="symbol" title={sym.names[0]} aria-label={sym.names[0]} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(sym)}>
                  {shownSymbol(sym)}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Popover>
  );
}
