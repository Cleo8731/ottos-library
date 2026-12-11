// The small chip that shows an answer key (M5), beside an option or inside a button. The chip is hidden from screen readers: the
// button or option it belongs to carries `aria-keyshortcuts` (see `shortcutOf` in answer-keys.ts), which tells them the key.
import type { ReactElement } from "react";

/** A small chip with the name of a key: "1", "0", "S", "Enter", "Ctrl+Enter". */
export function KeyChip({ keys }: { keys: string }): ReactElement {
  return (
    <kbd className="key-chip" aria-hidden="true">
      {keys}
    </kbd>
  );
}
