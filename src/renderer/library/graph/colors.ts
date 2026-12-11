// The graph's colours. A dot's colour says how well the user remembers the note today
// (M36.1): grey for a note never studied, amber for one that is due for review, and a
// scale from terracotta (little chance of recalling it) to teal (a good chance) for the
// rest. The scale runs from orange to teal, which people with red-green colour blindness
// can tell apart.
import type { RecallState } from "../../../shared/notes.ts";
import type { CanvasColors } from "./graph-canvas.ts";

export interface GraphPalette extends CanvasColors {
  never: string;
  due: string;
  recallLow: string;
  recallHigh: string;
}

/** How many colours a theme gives the regions (`--graph-region-0` to `--graph-region-11`): a course takes one, so this is how many courses can look different. */
export const REGION_COLOUR_COUNT = 12;

/** The CSS variables (styles.css) the palette reads, so each theme needs no code here (the colours are set per theme and the graph reads them again when the theme changes). */
const VARIABLES: Record<keyof GraphPalette, string> = {
  never: "--graph-never",
  due: "--graph-due",
  recallLow: "--graph-recall-low",
  recallHigh: "--graph-recall-high",
  prerequisite: "--graph-prerequisite",
  argument: "--graph-argument",
  kindOf: "--graph-kind-of",
  label: "--graph-label",
  hoverLabel: "--ink",
  ring: "--graph-ring",
  shell: "--graph-shell",
  chosen: "--blue",
};

/** The theme's colours for the regions, in order. Values are #rrggbb. */
export function readRegionPalette(): string[] {
  const style = getComputedStyle(document.documentElement);
  return Array.from({ length: REGION_COLOUR_COUNT }, (_, i) => style.getPropertyValue(`--graph-region-${i}`).trim() || "#888888");
}

/** Reads the palette from the page's current theme. Values are #rrggbb. */
export function readPalette(): GraphPalette {
  const style = getComputedStyle(document.documentElement);
  const out = {} as Record<keyof GraphPalette, string>;
  for (const key of Object.keys(VARIABLES) as (keyof GraphPalette)[]) {
    out[key] = style.getPropertyValue(VARIABLES[key]).trim() || "#888888";
  }
  return out;
}

function channels(hex: string): [number, number, number] {
  return [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];
}

/** The colour a fraction of the way from one #rrggbb colour to another. */
export function mixHex(from: string, to: string, fraction: number): string {
  const a = channels(from);
  const b = channels(to);
  const part = (i: number): string =>
    Math.round((a[i] as number) + ((b[i] as number) - (a[i] as number)) * fraction)
      .toString(16)
      .padStart(2, "0");
  return `#${part(0)}${part(1)}${part(2)}`;
}

/** How many steps the recall scale has: few steps keep the number of colours, and so of draw calls, small. */
const RECALL_STEPS = 4;

/** The dot colour for a note, from how well it is remembered. */
export function dotColor(state: RecallState | undefined, palette: GraphPalette): string {
  if (state === undefined || state.kind === "never") return palette.never;
  if (state.due) return palette.due;
  const step = Math.round(Math.min(Math.max(state.recall, 0), 1) * RECALL_STEPS);
  return mixHex(palette.recallLow, palette.recallHigh, step / RECALL_STEPS);
}
