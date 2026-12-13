// "Instructions for figures" in a course's settings: the learner's own words for every figure of the course's notes, such as
// a field's way of drawing a thing. The figure writer reads them with each request (src/core/figures/draw.ts). Each change is
// saved as it is typed, so the box has nothing unsent to lose.
import { useEffect, useState, type ReactElement } from "react";
import { HelpTip } from "../HelpTip.tsx";

const TIP = "The app follows these words when it draws a figure for this course's notes. A figure that is already drawn stays as it is until you have it drawn again.";

export function FigureWords({ course }: { course: string }): ReactElement {
  const [words, setWords] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setWords(null);
    void window.otto.getFigureWords(course).then((kept) => current && setWords(kept));
    return () => {
      current = false;
    };
  }, [course]);

  return (
    <section className="settings-window-section" aria-labelledby="figure-words-title">
      <header className="settings-window-section-head figure-words-head">
        <h3 id="figure-words-title">Instructions for figures</h3>
        <HelpTip label="About: Instructions for figures" tip={TIP} />
      </header>
      <textarea
        className="figure-words"
        rows={3}
        aria-labelledby="figure-words-title"
        placeholder="For example: draw chess positions on a board with printed pieces, never with letters."
        value={words ?? ""}
        disabled={words === null}
        onChange={(e) => {
          setWords(e.target.value);
          void window.otto.setFigureWords(course, e.target.value);
        }}
      />
    </section>
  );
}
