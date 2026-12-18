// The tools over a written item's text box, beside Speak: Symbols (a searchable picker of symbols to put in at the cursor), Formula
// (a formula between $ signs, written in LaTeX and drawn as it is typed; also Alt+=) and Preview (the work with its formulas drawn,
// under the box). Symbols and Formula put their text in the field the learner was last writing in: the work's text box, or the final
// answer's. Nothing typed is ever changed by itself: a symbol or a formula goes in only when the learner picks it, and each one is a
// single step that Ctrl+Z takes back. The picker opens in the window the box is in, the app's own or a pop-out.
import { Eye, Omega, Radical } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { insideFormula } from "../../shared/markdown-dollars.ts";
import { findSymbols, symbolText, type SymbolEntry } from "../../shared/symbols.ts";
import { ICON } from "../icons.tsx";
import { Popover } from "../materials/Popover.tsx";

/** A field the writing tools put text in: the work's text box, or the final answer's one-line box. */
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

/**
 * A formula at the cursor: the selection between $ signs, with any spaces around it kept outside them, or an empty pair with the cursor
 * between them. Inside a formula already it does nothing, so no pair is put inside another.
 */
export function putFormula(box: WritingField): void {
  const start = box.selectionStart ?? 0;
  if (insideFormula(box.value, start)) return;
  const chosen = box.value.slice(start, box.selectionEnd ?? start);
  const core = chosen.trim();
  if (core === "") putInBox(box, `${chosen}$$`, 1);
  else putInBox(box, `${/^\s*/.exec(chosen)?.[0] ?? ""}$${core}$${/\s*$/.exec(chosen)?.[0] ?? ""}`);
}

interface Props {
  /** The field the tools put text in: the one the learner was last writing in. */
  field: () => WritingField | null;
  disabled: boolean;
  /** Whether the drawn work shows under the box. */
  preview: boolean;
  onPreview: (shown: boolean) => void;
}

export function WritingTools({ field, disabled, preview, onPreview }: Props): ReactElement {
  const [picking, setPicking] = useState(false);
  const symbolsButton = useRef<HTMLButtonElement>(null);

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
        type="button"
        className="quiet"
        disabled={disabled}
        title="A formula in LaTeX, between $ signs, drawn in Preview (Alt+=)"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const el = field();
          if (el !== null) putFormula(el);
        }}
      >
        <Radical {...ICON} size={16} />
        Formula
      </button>
      <button
        type="button"
        className="quiet"
        aria-pressed={preview}
        title="Your work with its formulas drawn, under the box"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onPreview(!preview)}
      >
        <Eye {...ICON} size={16} />
        Preview
      </button>
      {picking && <SymbolPicker anchor={symbolsButton} onPick={put} onClose={() => setPicking(false)} back={field} />}
    </>
  );
}

function SymbolPicker({ anchor, onPick, onClose, back }: { anchor: RefObject<HTMLButtonElement | null>; onPick: (sym: SymbolEntry) => void; onClose: () => void; back: () => WritingField | null }): ReactElement {
  const [search, setSearch] = useState("");
  const groups = findSymbols(search);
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
    <Popover anchor={anchor} onClose={onClose} className="symbol-picker" label="Symbols" refocus={back}>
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
                  {sym.char}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Popover>
  );
}
