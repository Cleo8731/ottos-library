// The part of a tree's row (docs/design-rules.md, section 6) that every tree draws the same way; so far the Library's outline is
// the one tree. The row itself (class "tree-row") and what stands at its right end are the caller's; tree.css draws them.
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { ICON } from "./icons.tsx";
import "./tree.css";

interface OpenerProps {
  /** The level of the row's heading on its page: a course's chapter is an h3, and a section under a chapter an h4. */
  heading: "h2" | "h3" | "h4";
  open: boolean;
  onToggle: () => void;
  /** The id of what the row opens, when that is one block. */
  controls?: string;
  /** How many things the row holds, in brackets right after its name, as counts stand across the app: "(3)". */
  count?: ReactNode;
  /** The row's name. */
  children: ReactNode;
}

/**
 * A row's name, on one line. While the row has no room for all of it, the whole name shows at the pointer. `tip` is what the row
 * itself says at the pointer; it stands under the name then, so neither hides the other.
 */
export function RowName({ tip, children }: { tip?: string | undefined; children: ReactNode }) {
  return (
    <span
      className="name"
      onPointerEnter={(e) => {
        const name = e.currentTarget;
        if (name.scrollWidth <= name.clientWidth) name.removeAttribute("title");
        else name.title = tip === undefined ? name.innerText : `${name.innerText}\n${tip}`;
      }}
    >
      {children}
    </span>
  );
}

/** The part of a row that opens it: the chevron, then the row's name, which is the row's heading, and its count. */
export function TreeOpener({ heading: Heading, open, onToggle, controls, count, children }: OpenerProps) {
  return (
    <Heading className="tree-row-head">
      <button type="button" className="tree-row-button" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
        <ChevronRight {...ICON} size={16} className="chev" />
        <RowName>{children}</RowName>
        {count !== undefined && <span className="tree-count">{count}</span>}
      </button>
    </Heading>
  );
}
