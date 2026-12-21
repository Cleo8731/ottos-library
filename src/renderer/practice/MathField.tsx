// MathLive's math field, where a formula is built as it is drawn, with MathLive's on-screen maths keyboard behind the keyboard button at
// the field's end. Formula's window (FormulaEditor.tsx) and the formula answer box (AnswerBox.tsx) both use it.
//
// MathLive is loaded the first time a field is made, and draws with KaTeX's fonts, which the app's styles already load (MathLive's own
// fonts are the same files), so it fetches nothing and needs no network. In a popped-out side the math field is drawn in the pop-out,
// but MathLive's keyboard would open in the app's own window, so there the field has neither it nor MathLive's menu.
//
// MathLive's menu, behind the button at the field's end, inserts a matrix (and adds or removes its rows and columns, which only it can do
// on Windows, where Alt+Tab, MathLive's key for a new column, switches programs), a sum, an integral, a derivative, an accent such as a
// vector's arrow, or a letter such as the real numbers' double-struck R. Its colours are left out: an answer's formula is not coloured.
import type { MathfieldElement } from "mathlive";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useHostWindow } from "../host-window.ts";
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

/** MathLive's on-screen keyboard, drawn at the window's edge, outside the field's box: a press on it is a press in it. */
export const MATHLIVE_KEYBOARD = ".ML__keyboard";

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

/** What a field's owner can do with it once it is made. */
export interface MathFieldHandle {
  /** The formula as KaTeX reads it (fromMathfield). */
  latex: () => string;
  focus: () => void;
}

interface Props {
  /** The formula the field opens on, in LaTeX. */
  initial: string;
  /** LaTeX drawn while the field is empty, separate from its value. */
  placeholder?: string | null;
  /** Called after each change with the formula as KaTeX reads it. */
  onChange?: (latex: string) => void;
  /** Keys heard before the field hears them; true when the key was handled, so the field never sees it. */
  onKey?: (e: KeyboardEvent) => boolean;
  /** Whether the field takes the keyboard once it is made. */
  autoFocus: boolean;
  disabled?: boolean;
  /** The field's name for a screen reader. */
  label: string;
  /** Called once the field is made, with a handle to it; null if MathLive could not be loaded. */
  onReady?: (handle: MathFieldHandle | null) => void;
  className?: string;
}

/** MathLive's math field, made once with `initial`, in a slot of its own; it goes when the component goes. */
export function MathField({ initial, placeholder, onChange, onKey, autoFocus, disabled = false, label, onReady, className }: Props): ReactElement {
  const slot = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const [failed, setFailed] = useState(false);
  const host = useHostWindow();
  const popped = host !== globalThis;
  // The latest callbacks, so the field's listeners, set once, always call the owner's current ones.
  const changed = useRef(onChange);
  changed.current = onChange;
  const keyed = useRef(onKey);
  keyed.current = onKey;
  const ready = useRef(onReady);
  ready.current = onReady;
  const off = useRef(disabled);
  off.current = disabled;

  useEffect(() => {
    let gone = false;
    let mf: MathfieldElement | null = null;
    loadMathLive().then(
      ({ MathfieldElement }) => {
        const at = slot.current;
        if (gone || at === null) return;
        mf = new MathfieldElement();
        mf.className = "formula-field";
        mf.setAttribute("aria-label", label);
        if (placeholder != null) mf.placeholder = placeholder;
        // The keyboard opens only from its button, never by itself when the field takes the keyboard.
        mf.mathVirtualKeyboardPolicy = "manual";
        if (popped) mf.classList.add("no-keyboard");
        // The field hears its keys first, so the owner's keys are heard before it, on the way down.
        mf.addEventListener(
          "keydown",
          (e) => {
            if (!e.isComposing && keyed.current?.(e) === true) {
              e.preventDefault();
              e.stopPropagation();
            }
          },
          { capture: true },
        );
        const made = mf;
        mf.addEventListener("input", () => changed.current?.(fromMathfield(made.getValue("latex-expanded"))));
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
        mf.readOnly = off.current;
        field.current = mf;
        ready.current?.({ latex: () => fromMathfield(made.getValue("latex-expanded")), focus: () => made.focus() });
        if (autoFocus) host.requestAnimationFrame(() => made.focus());
      },
      () => {
        if (gone) return;
        setFailed(true);
        ready.current?.(null);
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
    // The field is made once, with the formula it opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A field turned off takes no typing (while the answer is being checked, say).
  useEffect(() => {
    if (field.current !== null) field.current.readOnly = disabled;
  }, [disabled]);

  return (
    <>
      <div ref={slot} className={className === undefined ? "formula-slot" : `formula-slot ${className}`} />
      {failed && (
        <p className="practice-problem" role="alert">
          The formula editor could not be loaded. A formula can still be typed in LaTeX between $ signs.
        </p>
      )}
    </>
  );
}
