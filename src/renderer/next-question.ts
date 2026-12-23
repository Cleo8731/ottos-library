// For a banner that asks several questions one at a time, the next one in the place of the one just answered. Its buttons stand where
// the last question's stood, so the hand that answered one must neither lose the next nor answer it unread.
//
//   const presses = useNextQuestion(question?.id);
//   <div className="banner-actions" {...presses}> …the buttons that answer… </div>
//
// The hook belongs in the part that stays on the page from one question to the next, not in one that is drawn anew for each.
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";

interface Presses {
  onClickCapture: (e: MouseEvent) => void;
  onKeyDownCapture: (e: KeyboardEvent) => void;
}

const buttonOf = (e: { target: EventTarget }): HTMLButtonElement | null => (e.target as Element).closest("button");

/** A second press never reaches the next question: not the second of a double click, and not the ones an Enter key held down makes. */
export const onePress: Presses = {
  onClickCapture: (e) => {
    // `detail` counts the clicks that follow each other at one place as fast as a double click. A press of a key counts as none.
    if (e.detail > 1 && buttonOf(e) !== null) e.stopPropagation();
  },
  onKeyDownCapture: (e) => {
    if (e.key === "Enter" && e.repeat && buttonOf(e) !== null) e.preventDefault();
  },
};

/**
 * One press for each question (`onePress`), and the keyboard kept. The button that answers goes off while its answer is saved, which
 * takes the keyboard away from it, so it is given back for the next question: several are answered without a search for the button.
 */
export function useNextQuestion(id: string | number | undefined): Presses {
  const pressed = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (document.activeElement === document.body) pressed.current?.focus({ preventScroll: true });
    pressed.current = null;
  }, [id]);
  return {
    ...onePress,
    onClickCapture: (e) => {
      onePress.onClickCapture(e);
      const button = buttonOf(e);
      if (e.detail <= 1 && button !== null) pressed.current = button;
    },
  };
}
