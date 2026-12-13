// One figure of a note, at its place in the note's text (src/shared/figures.ts). A drawn figure is an SVG document, shown as a
// picture so that nothing in it can reach the page, in the colours of the look that is on. A figure that is not drawn yet, or
// that could not be drawn, is one quiet line in its place.
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { FIGURE_LOOK_COLOURS, inLookColours, type FigureView } from "../../shared/figures.ts";
import { HelpTip } from "../HelpTip.tsx";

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
  figure: FigureView;
  onDrawAgain: (figureId: string) => void;
}

export function NoteFigure({ figure, onDrawAgain }: Props): ReactElement {
  const colours = useFigureColours();
  const picture = useMemo(() => {
    if (figure.svg === undefined) return null;
    const width = widthPt(figure.svg);
    return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(inLookColours(figure.svg, colours))}`, width };
  }, [figure.svg, colours]);

  if (figure.state === "drawn" && picture !== null) {
    return (
      <figure className="note-figure">
        <img src={picture.src} alt={figure.shows} style={picture.width === null ? undefined : { width: `${(picture.width / TEX_TEXT_PT).toFixed(2)}em` }} />
      </figure>
    );
  }
  if (figure.state === "failed") {
    return (
      <p className="note-figure-line" role="status">
        This figure could not be drawn.
        <HelpTip tip={figure.problem ?? "No reason was given."} label="Why this figure could not be drawn" place="above-start" />
        <button type="button" className="quiet" onClick={() => onDrawAgain(figure.id)}>
          Draw again
        </button>
      </p>
    );
  }
  return <p className="note-figure-line">This figure is not drawn yet.</p>;
}
