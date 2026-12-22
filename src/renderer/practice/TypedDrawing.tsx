// A drawn final answer typed in its box's notation instead of drawn (stage F2 of "Answers that fit the problem", docs/later.md): a box for
// the text, and under it the app's picture of what was typed, drawn in the drawing tools when the learner asks (a netlist is read by code
// as it is typed, and has no picture). It is a way in for a learner who knows the notation; "Draw it instead" goes back to the pad, and
// what was typed is kept in the answer while they draw.
import { useEffect, useState, type ReactElement } from "react";
import { Image as ImageIcon } from "lucide-react";
import { NOTATION_MOST, NOTATIONS, drawsPicture, readNetlist, type NotationName } from "../../shared/notations.ts";

interface Props {
  itemId: number;
  notation: NotationName;
  text: string;
  disabled: boolean;
  onText: (text: string) => void;
  onDraw: () => void;
}

/** A picture drawn for one text, or why it could not be; the picture is shown only while the text is the one it was drawn from. */
type Drawn = { text: string; picture: string } | { text: string; reason: string };

/** A failed drawing can be requested again without changing the answer. */
export function pictureAction(current: Drawn | null, drawing: boolean): { label: string; disabled: boolean } {
  if (drawing) return { label: "Drawing…", disabled: true };
  if (current !== null && "reason" in current) return { label: "Try again", disabled: false };
  return { label: "Show picture", disabled: current !== null };
}

/** How much larger than its own size the app draws a typed notation's picture (PICTURE_SCALE in core/notations/draw.ts). */
const DRAWN_SCALE = 1.5;

/** A list said as in a sentence: "1 and 0", "c, b and e". */
const inWords = (items: readonly string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`);

/** Notations written on one line (a position, a molecule) get a short box; the others (a tune, a graph, a netlist) a box of several lines. */
const ONE_LINE: readonly NotationName[] = ["fen", "smiles"];

export function TypedDrawing({ itemId, notation, text, disabled, onText, onDraw }: Props): ReactElement {
  const n = NOTATIONS[notation];
  const pictured = drawsPicture(notation);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [shownWidth, setShownWidth] = useState<number | null>(null);
  const current = drawn !== null && drawn.text === text.trim() ? drawn : null;

  const action = pictureAction(current, drawing);

  async function draw(): Promise<void> {
    const asked = text.trim();
    setDrawing(true);
    try {
      const result = await window.otto.drawPracticeNotation(itemId, asked);
      setDrawn(result.ok ? { text: asked, picture: result.picture } : { text: asked, reason: result.reason });
    } finally {
      setDrawing(false);
    }
  }

  // Coming back to a typed answer shows its picture again: the app keeps the pictures it drew, so this asks for no new drawing.
  useEffect(() => {
    if (pictured && text.trim() !== "") void draw();
    // Only when the box opens: later drawings follow the learner's press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const netlist = notation === "netlist" && text.trim() !== "" ? readNetlist(text) : null;
  return (
    <div className="item-typed">
      <textarea
        className={`written item-typed-box${ONE_LINE.includes(notation) ? " one-line" : ""}`}
        rows={ONE_LINE.includes(notation) ? 2 : 8}
        value={text}
        maxLength={NOTATION_MOST}
        aria-label={`Your answer, typed in ${n.label}`}
        placeholder={n.example}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        onChange={(e) => onText(e.target.value)}
      />
      <div className="item-typed-foot">
        {pictured ? (
          <button type="button" className="ink-tool" disabled={disabled || action.disabled || text.trim() === ""} onClick={() => void draw()}>
            <ImageIcon size={16} aria-hidden="true" /> {action.label}
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="ink-page-link" disabled={disabled} onClick={onDraw}>
          Draw it instead
        </button>
      </div>
      {current !== null && "picture" in current && (
        <img
          className="answer-picture item-typed-picture"
          src={current.picture}
          alt={`What you typed in ${n.label}, drawn by the app`}
          // Drawn at 1.5 times its size to stay sharp for the judge (core/notations/draw.ts); shown at its own size, its letters near the page's.
          onLoad={(e) => setShownWidth(e.currentTarget.naturalWidth / DRAWN_SCALE)}
          style={shownWidth === null ? undefined : { width: shownWidth }}
        />
      )}
      {current !== null && "reason" in current && <p className="practice-problem" role="alert">{current.reason}</p>}
      {netlist !== null &&
        (netlist.ok ? (
          <ul className="item-netlist" aria-label="How the app reads your netlist">
            {netlist.parts.map((p) => (
              <li key={p.name}>
                <code>{p.name}</code>
                {p.value === null ? "" : <> ({p.value})</>} joins nodes {inWords(p.nodes)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="practice-problem">{netlist.problem}</p>
        ))}
    </div>
  );
}
