// One picture kept with a Practice item's work, shown whole at the width it has: a final answer that is a drawing (on the Final answer tab
// and on the result screen) and the handwritten pages under Your work. The main process gives it as a data address (getPracticeImage),
// which still works once the item is finished.
import { useEffect, useState, type ReactElement } from "react";

export function AnswerPicture({ itemId, imageId, alt, className = "answer-picture" }: { itemId: number; imageId: number; alt: string; className?: string }): ReactElement {
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let current = true;
    setSrc(undefined);
    const show = (value: string | null): void => {
      if (current) setSrc(value);
    };
    void window.otto.getPracticeImage(itemId, imageId).then(show, () => show(null));
    return () => {
      current = false;
    };
  }, [itemId, imageId]);
  if (src === undefined) return <span className="muted">Loading…</span>;
  if (src === null) return <span className="picture-missing" role="alert">Picture unavailable</span>;
  return <img className={className} src={src} alt={alt} onError={() => setSrc(null)} />;
}
