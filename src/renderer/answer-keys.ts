// Keyboard keys for the daily answers (M5), used by the Review quiz, a lesson's inline questions and the conversation:
//   1 to 9 pick an option (in a choose-all question, turn it on or off), 0 is "I don't know", S is Skip,
//   Enter presses the main button of the step in view, and Ctrl+Enter does the same from a text area.
// The decisions are pure functions over a small description of the key and of where the focus is, so they are tested
// without a window. `useAnswerKeys` is the one place that listens to the keyboard.
import { useEffect, useRef, type RefObject } from "react";

/** What a key press asks for. */
export type AnswerKey = { kind: "option"; number: number } | { kind: "idk" } | { kind: "skip" } | { kind: "main" };

/** The most options a number key can reach: the keys 1 to 9. */
export const MOST_NUMBERED = 9;

/** Where the focus is, as far as the keys care. */
export type FocusKind =
  /** A text field, or any box the user types a single line in: no key may fire from here. */
  | "typing"
  /** A drop-down list: it takes letters and digits to find an option, so only Enter (the main button) is ours. */
  | "choosing"
  /** A text area (or any box for several lines): Enter types a line, so only Ctrl+Enter presses the main button. */
  | "writing"
  /** A button, link or fold: Enter already does its own thing here, so the main-button key stays out of its way. */
  | "pressable"
  /** Anything else: the page itself, an option, a tick box. */
  | "plain";

/** The parts of an element the focus test reads, so a test can pass a plain object. */
export interface ElementLike {
  tagName: string;
  type?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

const TEXT_INPUTS = new Set(["", "text", "search", "url", "tel", "email", "password", "number", "date", "datetime-local", "month", "time", "week"]);

export function focusKind(el: ElementLike | null): FocusKind {
  if (el === null) return "plain";
  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA") return "writing";
  if (el.isContentEditable === true || el.getAttribute?.("role") === "textbox") return "writing";
  if (tag === "SELECT") return "choosing";
  if (tag === "INPUT") {
    const type = (el.type ?? "").toLowerCase();
    if (TEXT_INPUTS.has(type)) return "typing";
    return type === "radio" || type === "checkbox" ? "plain" : "pressable";
  }
  if (tag === "BUTTON" || tag === "A" || tag === "SUMMARY") return "pressable";
  return "plain";
}

/** The key event's parts that matter. */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  /** True while the key is held down and repeating. */
  repeat?: boolean;
  /** True while an input method (for example Japanese) is still composing text. */
  isComposing?: boolean;
}

/**
 * What the key press asks for, or null when it is not ours to take. Nothing fires while the user types in a text field or a
 * text area (Ctrl+Enter in a text area is the one exception), while a pop-up or menu is open, with Alt or Meta held, or with
 * Ctrl held (apart from Ctrl+Enter).
 */
export function answerKeyOf(e: KeyLike, focus: FocusKind, popupOpen: boolean): AnswerKey | null {
  if (popupOpen || e.repeat === true || e.isComposing === true || e.altKey || e.metaKey) return null;
  if (e.key === "Enter") {
    if (e.ctrlKey) return focus === "writing" || focus === "plain" || focus === "choosing" ? { kind: "main" } : null;
    // Enter types a line in a text area, and presses a focused button itself.
    return focus === "plain" || focus === "choosing" ? { kind: "main" } : null;
  }
  if (e.ctrlKey || (focus !== "plain" && focus !== "pressable")) return null;
  if (e.key >= "1" && e.key <= "9" && e.key.length === 1) return { kind: "option", number: Number(e.key) };
  if (e.key === "0") return { kind: "idk" };
  if (e.key === "s" || e.key === "S") return { kind: "skip" };
  return null;
}

/** Which of the page's elements mark an open pop-up or menu: a source's pop-up, a dialog, a menu. */
const POPUP = '[role="tooltip"], [role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"], dialog[open]';

/** What a key may do on the screen in view. A key whose action is missing is left alone for the page. */
export interface AnswerKeyActions {
  /** Picks, or flips, the option with this number (from 1). */
  option?: (number: number) => void;
  idk?: () => void;
  skip?: () => void;
  main?: () => void;
}

/** The call a key makes on this screen, or null when the screen has no such action. */
function actionFor(key: AnswerKey, actions: AnswerKeyActions): (() => void) | null {
  switch (key.kind) {
    case "option": {
      const { option } = actions;
      return option === undefined ? null : () => option(key.number);
    }
    case "idk":
      return actions.idk ?? null;
    case "skip":
      return actions.skip ?? null;
    case "main":
      return actions.main ?? null;
  }
}

/** Listens for the answer keys while `actions` is not null. The actions may change on every render; the listener stays. */
export function useAnswerKeys(actions: AnswerKeyActions | null): void {
  const latest = useRef(actions);
  latest.current = actions;
  const listening = actions !== null;
  useEffect(() => {
    if (!listening) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      const current = latest.current;
      if (current === null || e.defaultPrevented) return;
      const key = answerKeyOf(e, focusKind(document.activeElement), document.querySelector(POPUP) !== null);
      if (key === null) return;
      const run = actionFor(key, current);
      if (run === null) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [listening]);
}

/**
 * The key as `aria-keyshortcuts` names it, for a button or option whose chip shows the key: "Ctrl+Enter" is "Control+Enter".
 * The chips are hidden from screen readers, so this attribute is how they learn the key.
 */
export function shortcutOf(chip: string): string {
  return chip.replace(/^Ctrl\+/, "Control+");
}

/** Moves the keyboard focus to the first element under `root` that matches `selector`, without scrolling the page, unless the user is typing elsewhere. */
export function moveFocusInto(root: ParentNode, selector: string): void {
  const now = document.activeElement;
  // A person typing in a box outside this screen (say, a note in the inbox) must never lose their place.
  if (now !== null && now !== document.body && !(root instanceof Node && root.contains(now)) && ["typing", "writing", "choosing"].includes(focusKind(now))) return;
  const target = root.querySelector<HTMLElement>(selector);
  target?.focus({ preventScroll: true });
}

/** What takes the focus after an answer in a page of questions: the first control of the question now open, or else the page's main button. */
export function useFocusAfterAnswer(root: RefObject<HTMLElement | null>, answered: number, selector: string): void {
  const seen = useRef(answered);
  useEffect(() => {
    // The page as it opened keeps the focus where it was; only a new answer moves it.
    if (seen.current === answered) return;
    seen.current = answered;
    if (root.current !== null) moveFocusInto(root.current, selector);
  }, [root, answered, selector]);
}
