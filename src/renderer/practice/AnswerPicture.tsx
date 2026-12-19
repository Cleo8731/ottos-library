// One picture kept with a Practice item's work, shown whole at the width it has: a final answer that is a drawing (on the Final answer tab
// and on the result screen) and the handwritten pages under Your work. The main process gives it as a data address (getPracticeImage),
// which still works once the item is finished.
import { useEffect, useState, type ReactElement } from "react";

export function AnswerPicture({ itemId, imageId, alt }: { itemId: number; imageId: number; alt: string }): ReactElement {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void window.otto.getPracticeImage(itemId, imageId).then((s) => current && setSrc(s));
    return () => {
      current = false;
    };
  }, [itemId, imageId]);
  return src === null ? <span className="muted">Loading…</span> : <img className="answer-picture" src={src} alt={alt} />;
}
