// Three small parts of a table (plan-yes.css): the name of a group's row, which collapses and expands the group's rows; a
// column's name with the "?" that explains its values; and the tag that says a row's state. A course plan's yes page and a
// course's Materials use them.
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { FloatTip } from "./HoverNote.tsx";
import { ICON } from "./icons.tsx";

/** A group's name as the button that collapses and expands its rows. */
export function RowButton({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <button type="button" className="plan-row-button" aria-expanded={open} onClick={onToggle}>
      <ChevronRight {...ICON} size={16} className="chev" />
      {children}
    </button>
  );
}

/** What a row's state asks of the user, which is the colour of its tag (styles.css, .tag). */
export type RowTone = "new" | "changed" | "due" | "wait" | "bad" | "ok";

/**
 * A row's state, said in one or two words in a small tag right after the row's name: "New", "Dropped", "Failed". A row is
 * never filled with a colour to say its state: a filled row reads as a heading of the table.
 */
export function RowState({ tone, about, children }: { tone: RowTone; /** A sentence behind the tag, shown at the pointer. */ about?: string; children: string }) {
  return (
    <span className="tag row-state" data-tone={tone} title={about}>
      {children}
    </span>
  );
}

/** A column's name with the "?" that explains its values, said once for every row under it. The tip floats, so the head it is in can stay in view at any place on the page. */
export function ColumnName({ name, about, tip }: { name: string; about?: string; tip?: ReactNode }) {
  return (
    <span className="plan-col-title">
      {name}
      {tip !== undefined && <FloatTip label={about ?? `About: ${name}`} tip={tip} />}
    </span>
  );
}
