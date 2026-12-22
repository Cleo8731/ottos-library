// "Instructions for figures" in a course's settings: the learner's own words for every figure of the course's notes, such as
// a field's way of drawing a thing. The figure writer reads them with each request (src/core/figures/draw.ts). A change waits for
// Apply in the settings window (applying.tsx), which asks before the window closes with one not applied.
import { useEffect, type ReactElement } from "react";
import { useDraft } from "../applying.tsx";
import { FloatTip } from "../HoverNote.tsx";
import { useLasting } from "../lasting.ts";

const TIP = "The app follows these words when it draws a figure for this course's notes. A figure that is already drawn stays as it is until you have it drawn again.";

export function FigureWords({ course, courseName }: { course: string; courseName: string }): ReactElement {
  // Apply can be called by an earlier visit to this course. Both visits read the same saved value.
  const [kept, setKept] = useLasting<string | null>(`course/${course}/figure-words`, null);
  useEffect(() => {
    let current = true;
    void window.otto.getFigureWords(course).then((words) => current && setKept(words));
    return () => {
      current = false;
    };
  }, [course, setKept]);
  const [words, setWords] = useDraft(`course/${course}/figure-words`, kept ?? "", {
    name: `Instructions for figures (${courseName})`,
    save: async (next) => {
      await window.otto.setFigureWords(course, next);
      setKept(next);
    },
  });

  return (
    <section className="settings-window-section" aria-labelledby="figure-words-title">
      <header className="settings-window-section-head figure-words-head">
        <h3 id="figure-words-title">Instructions for figures</h3>
        <FloatTip label="About: Instructions for figures" tip={TIP} />
      </header>
      <textarea
        className="figure-words"
        rows={3}
        aria-labelledby="figure-words-title"
        placeholder="For example: draw chess positions on a board with printed pieces, never with letters."
        value={kept === null ? "" : words}
        disabled={kept === null}
        onChange={(e) => setWords(e.target.value)}
      />
    </section>
  );
}
