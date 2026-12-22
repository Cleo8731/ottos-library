// The reveal for a design kept on paper (PD-5 check 5, PD-27, M29.6): the reference design with its key points, and a tick box for each point
// the user's sketch had. The ticks are kept as they go. They pick the next item and count nothing: the screen says so, and the way to a
// verdict that counts is typed work or a photo, which this screen cannot give once the reference has been seen.
import { useState, type ReactElement } from "react";
import type { Reveal } from "../../shared/practice-item.ts";
import { WorkError } from "../WorkButton.tsx";
import { InBottomBar } from "../BottomBar.tsx";
import { Byline } from "../Byline.tsx";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { itemFigures } from "../../shared/figures.ts";
import { FiguresOf } from "../figures/FiguresOf.tsx";
import { KeptScroll } from "../KeptScroll.tsx";

interface Props {
  itemId: number;
  reveal: Reveal;
  /** The ticks kept so far, as numbers counted from 0. */
  initial: number[];
  onFinished: (attemptId: number) => void;
}

export function SketchReveal({ itemId, reveal, initial, onFinished }: Props): ReactElement {
  const [ticked, setTicked] = useState<Set<number>>(new Set(initial));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function toggle(i: number): void {
    const next = new Set(ticked);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setTicked(next);
    // Kept at once, so leaving the item keeps the ticks.
    void window.otto.savePracticeTicks(itemId, [...next]);
  }

  async function finish(): Promise<void> {
    setProblem(null);
    setBusy(true);
    const saved = await window.otto.savePracticeTicks(itemId, [...ticked]);
    const result = saved.ok ? await window.otto.finishPracticeTicks(itemId) : { ok: false as const, reason: saved.reason };
    setBusy(false);
    if (result.ok) onFinished(result.attemptId);
    else setProblem(result.reason);
  }

  return (
    <KeptScroll as="section" place={`practice/reveal/${itemId}`} className="item-reveal" aria-label="The reference answer">
      <h3>The reference answer</h3>
      <Byline byline={reveal.byline} />
      <div className="item-reveal-design">
        <FiguresOf owner={itemFigures(itemId)}>
          <LessonMarkdown text={reveal.reference} />
        </FiguresOf>
      </div>
      <h3>Which points did your work have?</h3>
      <p className="muted">Your ticks choose your next problem. They do not count as a pass or a miss.</p>
      <ul className="item-ticks">
        {reveal.keyPoints.map((point, i) => (
          <li key={i}>
            <label>
              <input type="checkbox" disabled={busy} checked={ticked.has(i)} onChange={() => toggle(i)} />
              <span>{point}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="item-tick-count muted" role="status">
        {ticked.size} of {reveal.keyPoints.length} key points ticked
      </p>
      <InBottomBar>
        <button type="button" className="primary" disabled={busy} onClick={() => void finish()}>
          {busy ? "Saving…" : "Finish"}
        </button>
        {problem !== null && <WorkError>{problem}</WorkError>}
      </InBottomBar>
    </KeptScroll>
  );
}
