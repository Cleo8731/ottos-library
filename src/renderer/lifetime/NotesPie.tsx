// A pie of the Library's notes with its legend, a table, on one card (Stats; the user, 2026-12-15, after Anki's card counts). The
// slices go clockwise from twelve o'clock in the table's order, which never changes with their sizes; a category with no notes keeps
// its row and has no slice, and a pie of one category is a whole circle. Pointing at a slice or a row marks the two together and fades
// the other slices; a row with no notes fades nothing. A line of the card's fill parts the slices, except beside a slice too thin to
// keep its colour under one. The fills are the card's own (lifetime.css): neutral greys for what is not asked or not started, then one
// hue from light to full.
import { useId, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { FloatTip } from "../HoverNote.tsx";
import { count, share } from "./words.ts";

export interface Slice {
  key: string;
  name: string;
  count: number;
  /** The fill: one of the card's colours, "ref", "none", "1", "2" or "3" (lifetime.css, `--p-…`). */
  fill: "ref" | "none" | "1" | "2" | "3";
  /** Striped, to set it apart from a slice of the same fill. */
  striped?: boolean;
}

interface Props {
  /** The legend's head, which names what the pie sorts the notes by. */
  title: string;
  tip: ReactNode;
  slices: Slice[];
  /** The colour the slices are drawn in: a variable of lifetime.css, "--st-review" or "--st-depth". */
  hue: string;
}

/** The pie's size in pixels: two cards of a pie and its table fit side by side in a tray 66rem wide. */
const SIZE = 148;
const R = SIZE / 2;
/** The narrowest slice, along the pie's edge in pixels, that keeps its colour beside a parting line. */
const LEAST_ARC = 6;

/** A point on the pie's edge, `turn` of the way round clockwise from twelve o'clock. */
function edgeAt(turn: number): { x: number; y: number } {
  const a = turn * 2 * Math.PI - Math.PI / 2;
  return { x: R + R * Math.cos(a), y: R + R * Math.sin(a) };
}

function slicePath(from: number, to: number): string {
  const a = edgeAt(from);
  const b = edgeAt(to);
  return `M ${R} ${R} L ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${R} ${R} 0 ${to - from > 0.5 ? 1 : 0} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)} Z`;
}

export function NotesPie({ title, tip, slices, hue }: Props): ReactElement {
  const [hot, setHot] = useState<string | null>(null);
  const stripes = `pie-stripes-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const total = slices.reduce((t, s) => t + s.count, 0);
  const filled = slices.filter((s) => s.count > 0);
  const fillOf = (s: Slice): string => (s.striped === true ? `url(#${stripes}-${s.fill})` : `var(--p-${s.fill})`);
  const hotSlice = filled.some((s) => s.key === hot) ? hot : null;
  // Where each slice begins and ends, as turns from twelve o'clock, and the lines that part neighbours wide enough to keep a line.
  const turns = filled.map((s, i) => {
    const from = filled.slice(0, i).reduce((t, x) => t + x.count / total, 0);
    return { s, from, to: from + s.count / total };
  });
  const wide = (i: number): boolean => {
    const t = turns[(i + turns.length) % turns.length];
    return t !== undefined && (t.to - t.from) * 2 * Math.PI * R >= LEAST_ARC;
  };
  const partings = turns.length < 2 ? [] : turns.filter((_, i) => wide(i) && wide(i - 1)).map((t) => edgeAt(t.from));
  return (
    <div className="tray-card pie-card" style={{ "--hue": `var(${hue})` } as CSSProperties}>
      <svg className="pie" width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <defs>
          {slices
            .filter((s) => s.striped === true)
            .map((s) => (
              <pattern key={s.key} id={`${stripes}-${s.fill}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" style={{ fill: `var(--p-${s.fill})` }} />
                <line x1="1.5" y1="0" x2="1.5" y2="6" style={{ stroke: "var(--pop)", strokeWidth: 2 }} />
              </pattern>
            ))}
        </defs>
        {filled.length === 1 && filled[0] !== undefined ? (
          <circle cx={R} cy={R} r={R} style={{ fill: fillOf(filled[0]) }} onPointerEnter={() => setHot(filled[0]?.key ?? null)} onPointerLeave={() => setHot(null)} />
        ) : (
          turns.map(({ s, from, to }) => (
            <path
              key={s.key}
              className={`pie-slice${hotSlice !== null && hotSlice !== s.key ? " is-quiet" : ""}`}
              d={slicePath(from, to)}
              style={{ fill: fillOf(s) }}
              onPointerEnter={() => setHot(s.key)}
              onPointerLeave={() => setHot(null)}
            />
          ))
        )}
        {partings.map((p, i) => (
          <line key={i} className="pie-parting" x1={R} y1={R} x2={p.x} y2={p.y} />
        ))}
      </svg>
      <table className="plan-table pie-table">
        <thead>
          <tr>
            <th scope="col" className="plan-col-name">
              <span className="plan-col-title">
                {title}
                <FloatTip tip={tip} label={`About ${title.toLowerCase()}`} />
              </span>
            </th>
            <th scope="col" className="num">
              Notes
            </th>
            <th scope="col" className="num">
              Share
            </th>
          </tr>
        </thead>
        <tbody>
          {slices.map((s) => (
            <tr key={s.key} className={hot === s.key ? "is-hot" : undefined} onPointerEnter={() => setHot(s.key)} onPointerLeave={() => setHot(null)}>
              <th scope="row" className="plan-name">
                <i className={`pie-swatch${s.striped === true ? " is-striped" : ""}`} style={{ "--fill": `var(--p-${s.fill})` } as CSSProperties} aria-hidden="true" />
                {s.name}
              </th>
              <td className="num">{count(s.count)}</td>
              <td className="num">{share(s.count, total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
