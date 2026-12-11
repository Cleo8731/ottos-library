// The picture of the page that holds a problem's figure, kept when the problem was read from the user's own file (PD-14). It is shown on the
// item screen beside the problem and again on the result screen.
import { useEffect, useState, type ReactElement } from "react";

export function Figure({ itemId }: { itemId: number }): ReactElement | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void window.otto.getPracticeFigure(itemId).then((s) => current && setSrc(s));
    return () => {
      current = false;
    };
  }, [itemId]);
  return src === null ? null : (
    <figure className="item-figure">
      <img src={src} alt="The page of the problem's file that shows its figure" />
      <figcaption className="muted">The page that holds the problem's figure, as it is in your file.</figcaption>
    </figure>
  );
}
