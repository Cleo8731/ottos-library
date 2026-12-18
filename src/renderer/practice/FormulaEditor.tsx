// Formula's window over a written item's text box: a formula built as it is drawn, in MathLive's math field, with MathLive's on-screen
// maths keyboard behind the keyboard button at the field's end. Insert (or Enter) puts it into the box as LaTeX between $ signs. The
// box's text stays the one record of the work: the editor only writes into it, so Preview, the judge and the result screen read LaTeX
// as before, and LaTeX typed straight into the box between $ signs works as it always did.
//
// MathLive is loaded the first time the window opens, and draws with KaTeX's fonts, which the app's styles already load (MathLive's own
// fonts are the same files), so it fetches nothing and needs no network. In a popped-out side the math field is drawn in the pop-out,
// but MathLive's keyboard would open in the app's own window, so there the field has neither it nor MathLive's menu.
//
// MathLive's menu, behind the button at the field's end, inserts a matrix (and adds or removes its rows and columns, which only it can do
// on Windows, where Alt+Tab, MathLive's key for a new column, switches programs), a sum, an integral, a derivative, an accent such as a
// vector's arrow, or a letter such as the real numbers' double-struck R. Its colours are left out: an answer's formula is not coloured.
import type { MathfieldElement } from "mathlive";
import { useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { useHostWindow } from "../host-window.ts";
import { Popover } from "../materials/Popover.tsx";
import { fromMathfield } from "./formula-source.ts";

let loading: Promise<typeof import("mathlive")> | null = null;

/** MathLive, loaded once, set to load no fonts of its own (KaTeX's are loaded already) and to play no sounds. */
function loadMathLive(): Promise<typeof import("mathlive")> {
  loading ??= import("mathlive").then((m) => {
    m.MathfieldElement.fontsDirectory = null;
    m.MathfieldElement.soundsDirectory = null;
    return m;
  });
  return loading;
}

/** MathLive's on-screen keyboard, drawn at the window's edge, outside the editor's box: a press on it is a press in it. */
const MATHLIVE_KEYBOARD = ".ML__keyboard";

/** The items of MathLive's menu left out: text and background colours, and boxes drawn in colour. */
const LEFT_OUT = new Set(["color", "background-color", "decoration"]);

type MenuItem = MathfieldElement["menuItems"][number];

/** A menu item's name, which MathLive gives its submenus too, though its types give one only to commands. */
const idOf = (item: MenuItem): string => ("id" in item && typeof item.id === "string" ? item.id : "");

/**
 * MathLive's menu as an answer uses it: without the items left out, and with a matrix from Insert Matrix put in with the cursor in its
 * first cell. MathLive puts it in selected as a whole, so the number typed next would replace it.
 */
function answerMenu(items: readonly MenuItem[], mf: MathfieldElement): MenuItem[] {
  return items
    .filter((item) => !LEFT_OUT.has(idOf(item)))
    .map((item) => {
      if (idOf(item) !== "insert-matrix" || !("submenu" in item)) return item;
      const submenu = item.submenu.map((cell) => {
        const size = /^insert-matrix-(\d+)x(\d+)$/.exec(idOf(cell));
        if (size === null || !("onMenuSelect" in cell)) return cell;
        const row = Array<string>(Number(size[2])).fill("#?").join(" & ");
        const tex = `\\begin{pmatrix}${Array<string>(Number(size[1])).fill(row).join("\\\\")}\\end{pmatrix}`;
        return { ...cell, onMenuSelect: () => void mf.insert(tex, { selectionMode: "placeholder" }) };
      });
      return { ...item, submenu };
    });
}

interface Props {
  anchor: RefObject<HTMLElement | null>;
  /** The formula's LaTeX as the box holds it: the formula the cursor was in, or the selected text; empty for a new formula. */
  initial: string;
  /** Called with the LaTeX to put in the box; with `initial` itself when the formula was opened and not changed. */
  onInsert: (tex: string) => void;
  onClose: () => void;
  /** The field the formula goes into, where Escape puts the keyboard back. */
  back: () => HTMLElement | null;
}

export function FormulaEditor({ anchor, initial, onInsert, onClose, back }: Props): ReactElement {
  const slot = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  /** What the field gave back as soon as it opened: if it still gives that, nothing was changed, and the box keeps its own LaTeX. */
  const opened = useRef("");
  const [failed, setFailed] = useState(false);
  const host = useHostWindow();
  const popped = host !== globalThis;
  const done = useRef<() => void>(() => undefined);
  done.current = () => {
    const mf = field.current;
    if (mf === null) return;
    const now = mf.getValue("latex-expanded");
    onInsert(now === opened.current ? initial : fromMathfield(now));
  };

  // The math field is made by MathLive once it is loaded, and put in its place in the box; it goes with the box.
  useEffect(() => {
    let gone = false;
    let mf: MathfieldElement | null = null;
    loadMathLive().then(
      ({ MathfieldElement }) => {
        const at = slot.current;
        if (gone || at === null) return;
        mf = new MathfieldElement();
        mf.className = "formula-field";
        // The keyboard opens only from its button, never by itself when the field takes the keyboard.
        mf.mathVirtualKeyboardPolicy = "manual";
        if (popped) mf.classList.add("no-keyboard");
        // Enter puts the formula in the box. The field hears its keys first, so this listens before it, on the way down. Enter with
        // Alt, Ctrl or Shift is the field's own (Alt+Enter adds a matrix row).
        mf.addEventListener(
          "keydown",
          (e) => {
            if (e.key === "Enter" && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              done.current();
            }
          },
          { capture: true },
        );
        // The field's look comes from style sheets MathLive made in the app's window; a page drops another window's style sheets when
        // the field moves into it, so in a pop-out their rules are copied into sheets made there.
        const looks = popped ? (mf.shadowRoot?.adoptedStyleSheets ?? []).map((s) => [...s.cssRules].map((r) => r.cssText).join("\n")) : [];
        at.append(mf);
        if (popped && mf.shadowRoot !== null) {
          mf.shadowRoot.adoptedStyleSheets = looks.map((rules) => {
            const sheet = new host.CSSStyleSheet();
            sheet.replaceSync(rules);
            return sheet;
          });
        }
        // MathLive takes a menu only once the field is in the page.
        mf.menuItems = popped ? [] : answerMenu(mf.menuItems, mf);
        mf.value = initial;
        opened.current = mf.getValue("latex-expanded");
        field.current = mf;
        const ready = mf;
        host.requestAnimationFrame(() => ready.focus());
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      if (!popped) window.mathVirtualKeyboard?.hide();
      // An open menu sits in a layer MathLive shares between all its fields, placed inside this field at its menu button. Closed the way
      // a press beside the menu closes it, before the field goes; gone with the field, the layer would count as open for good, and no
      // menu would open again until the app was restarted.
      const layer = mf?.shadowRoot?.querySelector('[part~="menu-toggle"] > [role="presentation"]');
      if (layer instanceof HTMLElement) layer.click();
      mf?.remove();
      field.current = null;
    };
    // The field is made once, with the formula the window opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Popover anchor={anchor} onClose={onClose} className="formula-editor" label="Formula" refocus={back} alsoInside={MATHLIVE_KEYBOARD}>
      <div ref={slot} className="formula-slot" />
      {failed && (
        <p className="practice-problem" role="alert">
          The formula editor could not be loaded. A formula can still be typed in LaTeX between $ signs.
        </p>
      )}
      <div className="button-row">
        <button type="button" className="quiet" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={failed} onClick={() => done.current()}>
          Insert
        </button>
      </div>
    </Popover>
  );
}
