// The edge of a place to drop files: a dashed line, which by custom means "drop a file here". It is drawn as a shape laid
// over the place (.drop-edge in inbox.css), not as a dashed border, because a border's dashes are only as long as its line
// is thick: on a thin line they are too short to be seen as dashes.
import type { ReactElement } from "react";

export function DropEdge(): ReactElement {
  return (
    <svg className="drop-edge" aria-hidden="true">
      <rect />
    </svg>
  );
}
