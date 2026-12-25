// Small parts of a table (plan-yes.css): the name of a group's row, which collapses and expands the group's rows; a column's name with
// the "?" that explains its values; the tag that says a row's state; the last row, whose box sets every row; and the line of facts beside
// the button that answers the table. A course plan's yes page, a course's new depths and its Materials use them.
import { ChevronRight } from "lucide-react";
import { Children, type ReactNode } from "react";
import { FloatTip } from "./HoverNote.tsx";
import { ICON } from "./icons.tsx";
import { TickBox } from "./TickBox.tsx";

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

/** The last row of a table with one column of tick boxes: its box sets the box of every row. Not drawn for a single row. */
export function AllRow({ name, columns, rows, onChange }: { name: string; columns: number; rows: readonly { ticked: boolean }[]; onChange: (ticked: boolean) => void }) {
  if (rows.length < 2) return null;
  const ticked = rows.filter((r) => r.ticked).length;
  return (
    <tfoot>
      <tr className="plan-all-row">
        <th scope="row" colSpan={columns - 1} className="plan-name">
          {name}
        </th>
        <td className="plan-tick">
          <TickBox checked={ticked === rows.length} some={ticked > 0} label={name} onChange={onChange} />
        </td>
      </tr>
    </tfoot>
  );
}

/** One line of facts beside the yes button, with a dot between them. A fact that is not true of this plan is left out. */
export function Facts({ children }: { children: ReactNode }) {
  return (
    <p className="plan-fact">
      {Children.toArray(children).map((fact, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {fact}
        </span>
      ))}
    </p>
  );
}
