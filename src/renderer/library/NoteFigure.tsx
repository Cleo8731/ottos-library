// One figure at its place in its text: a note's, a lesson's, a Review question's or a Practice problem's (src/shared/figures.ts). A drawn figure is an SVG document, shown as a
// picture so that nothing in it can reach the page, in the colours of the look that is on. A figure that is not drawn yet, or
// that could not be drawn, is one quiet line in its place.
//
// A drawn figure has one small button at its corner, seen when the pointer or the keyboard is on the figure. It opens a box for
// words on what should change, and the figure is drawn again with them. The figure stays as it is until the new drawing is
// there. The drawing goes on in the main process, and the words typed and not sent are kept above the page (lasting.ts), so
// leaving the page and coming back shows the same thing.
import { RefreshCw, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { FIGURE_LOOK_COLOURS, inLookColours, type FigureView } from "../../shared/figures.ts";
import { HelpTip } from "../HelpTip.tsx";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { forgetLasting, lasting, useLasting } from "../lasting.ts";
import { Popover } from "../materials/Popover.tsx";
import "../materials/materials.css";

/** The look's colour for each colour a figure is compiled with, read from the page; it follows a change of look. */
function useFigureColours(): ReadonlyMap<string, string> {
  const read = (): ReadonlyMap<string, string> => {
    const style = getComputedStyle(document.documentElement);
    return new Map(FIGURE_LOOK_COLOURS.flatMap(([from, name]): [string, string][] => (style.getPropertyValue(name).trim() === "" ? [] : [[from, style.getPropertyValue(name).trim()]])));
  };
  const [colours, setColours] = useState(read);
  useEffect(() => {
    const onChange = (): void => setColours(read());
    window.addEventListener("otto-theme-changed", onChange);
    return () => window.removeEventListener("otto-theme-changed", onChange);
  }, []);
  return colours;
}

/** The drawing's width in TeX points, from its root's `width`. */
function widthPt(svg: string): number | null {
  const m = /<svg[^>]*\swidth=['"]([\d.]+)pt['"]/.exec(svg);
  return m === null ? null : Number(m[1]);
}

/** TeX sets a figure's words at 10 points; a figure is shown at the size that makes them one em of the note's text. */
const TEX_TEXT_PT = 10;

interface Props {
  /** The key of the text the figure is of: a note's id, or a lesson's, a question's or a problem's key. */
  owner: string;
  figure: FigureView;
  figures?: readonly FigureView[] | undefined;
}

/** The box that asks what should change in a figure. Its words are optional: with none, the figure is only drawn again. */
function AskBox({ anchor, words, onWords, onSend, onClose }: { anchor: React.RefObject<HTMLButtonElement | null>; words: string; onWords: (words: string) => void; onSend: () => void; onClose: () => void }): ReactElement {
  // The box is placed before it is seen (Popover.tsx), and a field that is not seen takes no focus: it is given at the next
  // frame, when the box shows.
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const at = field.current;
      if (at === null) return;
      at.focus();
      at.setSelectionRange(at.value.length, at.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <Popover anchor={anchor} align="end" onClose={onClose} label="Draw this figure again" className="figure-ask">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <textarea
          ref={field}
          rows={3}
          aria-label="What should change"
          placeholder="What should change (optional)"
          value={words}
          onChange={(e) => onWords(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, as in a chat; Shift and Enter start a new line.
            if (e.key !== "Enter" || e.shiftKey) return;
            e.preventDefault();
            onSend();
          }}
        />
        <button type="submit" className="primary">
          Draw again
        </button>
      </form>
    </Popover>
  );
}

export function NoteFigure({ owner, figure, figures = [] }: Props): ReactElement {
  const colours = useFigureColours();
  const askKey = `figure-ask/${owner}/${figure.id}`;
  const draw = useWork(`figure-draw/${owner}/${figure.id}`, null);
  const [words, setWords] = useLasting(askKey, "");
  const [asking, setAsking] = useState(false);
  const askButton = useRef<HTMLButtonElement>(null);
  const send = (): void => {
    setAsking(false);
    void draw.run(async () => {
      await window.otto.redrawFigure(owner, figure.id, words);
      // Keep the draft if the request failed or the learner edited it in another window.
      if (lasting(askKey, "") === words) forgetLasting(askKey);
    });
  };
  const picture = useMemo(() => {
    if (figure.svg === undefined) return null;
    const width = widthPt(figure.svg);
    return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(inLookColours(figure.svg, colours))}`, width };
  }, [figure.svg, colours]);

  if (figure.state === "drawn" && picture !== null) {
    const { again } = figure;
    return (
      <>
        {draw.error !== null && <WorkError>{draw.error}</WorkError>}
        {again?.state === "failed" && !draw.working && (
          <p className="note-figure-line is-over is-failure" role="status">
            <TriangleAlert size={15} aria-hidden="true" />
            This figure could not be drawn again.
            <HelpTip tip={again.problem} label="Why this figure could not be drawn again" place="above-start" />
            <button
              type="button"
              className="quiet"
              onClick={() => {
                // The words that were sent come back into the box, to send again or to change.
                if (words === "") setWords(again.words);
                setAsking(true);
              }}
            >
              Draw again
            </button>
            <button type="button" className="note-figure-dismiss" aria-label="Dismiss" title="Dismiss" onClick={() => void window.otto.keepFigure(owner, figure.id)}>
              <X size={15} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </p>
        )}
        <figure className={`note-figure${asking ? " is-asking" : ""}`}>
          <img src={picture.src} alt={figure.shows} style={picture.width === null ? undefined : { width: `${(picture.width / TEX_TEXT_PT).toFixed(2)}em` }} />
          {again?.state === "drawing" || draw.working ? (
            <span className="note-figure-again" role="status">
              <span className="spinner" aria-hidden="true" />
              Drawing again…
            </span>
          ) : (
            <button ref={askButton} type="button" className="note-figure-ask" aria-label="Draw this figure again" title="Draw again" aria-expanded={asking} onClick={() => setAsking((open) => !open)}>
              <RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
          {asking && <AskBox anchor={askButton} words={words} onWords={setWords} onSend={send} onClose={() => setAsking(false)} />}
        </figure>
      </>
    );
  }
  if (figure.state === "failed") {
    const failed = figures.filter((f) => f.state === "failed");
    return (
      <>
        {failed.length > 1 && failed[0]?.id === figure.id && <FailedFigures owner={owner} count={failed.length} />}
        <p className="note-figure-line is-failure" role="status">
          <TriangleAlert size={15} aria-hidden="true" />
          This figure could not be drawn.
          <HelpTip tip={figure.problem ?? "No reason was given."} label="Why this figure could not be drawn" place="above-start" />
          <WorkButton className="quiet" working={draw.working} workingLabel="Starting…" tick={false} onClick={() => void draw.run(() => window.otto.drawFigureAgain(owner, figure.id))}>
            Draw again
          </WorkButton>
        </p>
        {draw.error !== null && <WorkError>{draw.error}</WorkError>}
      </>
    );
  }
  return (
    <p className="note-figure-line" role="status">
      {figure.state === "drawing" && <span className="spinner" aria-hidden="true" />}
      {figure.state === "drawing" ? "Drawing this figure…" : "This figure is not drawn yet."}
    </p>
  );
}

function FailedFigures({ owner, count }: { owner: string; count: number }) {
  const again = useWork(`figures-retry/${owner}`);
  return (
    <RetryBanner text={`${count} figures could not be drawn.`}>
      <WorkButton className="quiet" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.drawFailedFigures(owner))}>
        Draw all again
      </WorkButton>
      {again.error !== null && <WorkError>{again.error}</WorkError>}
    </RetryBanner>
  );
}
