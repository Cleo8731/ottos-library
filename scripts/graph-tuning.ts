// Measures how well the Library graph's layout gathers notes into regions, on the large dummy library
// (scripts/design-graph-large.ts). test/graph-regions.test.ts holds the layout to these numbers; running this file prints them
// for the layout as it was before regions and for the current defaults, which is how the defaults in graph-settings.ts were chosen.
//
//   node scripts/graph-tuning.ts            prints the table
//   node scripts/graph-tuning.ts --try sectionPull=0.3 coursePull=0.1   the same, with settings changed
import { drawnGraphOf } from "../src/renderer/library/graph/derive.ts";
import { DEFAULT_SETTINGS, forcesOf, type GraphSettings } from "../src/renderer/library/graph/graph-settings.ts";
import { layOut, type GraphDot } from "../src/renderer/library/graph/layout.ts";
import { buildRegions, type RegionModel } from "../src/renderer/library/graph/regions.ts";
import { largeLibraryGraph } from "./design-graph-large.ts";

export interface LayoutScore {
  /** Share of the notes in a section whose nearest section middle is one of their own sections. */
  nearestSection: number;
  /** The same for courses. */
  nearestCourse: number;
  /** Share of the notes that lie inside the area of a section they are not in. */
  intrudingSection: number;
  /** The same for courses. */
  intrudingCourse: number;
  /** How much of the sections' area lies in another section's area (0 to 1). */
  sectionOverlap: number;
  /** Average length of a link between two notes of one section, and of any other link, in graph units. */
  linkInside: number;
  linkAcross: number;
  /** The graph's width and height. */
  width: number;
  height: number;
  /** Milliseconds the opening layout took. */
  millis: number;
}

type Place = { x: number; y: number };

/** The middle of each group of notes, and the distance within which 90 in 100 of its notes lie (its area). */
export function areasOf(groups: ReadonlyMap<string, readonly string[]> | { key: string; members: string[] }[], places: ReadonlyMap<string, Place>): { key: string; x: number; y: number; r: number; members: Set<string> }[] {
  const list = Array.isArray(groups) ? groups : [...groups].map(([key, members]) => ({ key, members: [...members] }));
  return list.map((g) => {
    const at = g.members.map((id) => places.get(id)).filter((p): p is Place => p !== undefined);
    const x = at.reduce((s, p) => s + p.x, 0) / at.length;
    const y = at.reduce((s, p) => s + p.y, 0) / at.length;
    const d = at.map((p) => Math.hypot(p.x - x, p.y - y)).sort((a, b) => a - b);
    return { key: g.key, x, y, r: d[Math.min(d.length - 1, Math.floor(d.length * 0.9))] as number, members: new Set(g.members) };
  });
}

/** The share of notes (those in a group) whose nearest group middle is a group they are in, and the share lying inside a group area they are not in. */
export function grouping(areas: ReturnType<typeof areasOf>, ownOf: ReadonlyMap<string, readonly string[]>, places: ReadonlyMap<string, Place>): { nearest: number; intruding: number } {
  let counted = 0;
  let right = 0;
  let inside = 0;
  for (const [id, own] of ownOf) {
    const at = places.get(id);
    if (at === undefined || own.length === 0) continue;
    counted++;
    const near = areas.reduce((best, a) => (Math.hypot(a.x - at.x, a.y - at.y) < Math.hypot(best.x - at.x, best.y - at.y) ? a : best), areas[0] as (typeof areas)[number]);
    if (own.includes(near.key)) right++;
    if (areas.some((a) => !own.includes(a.key) && Math.hypot(a.x - at.x, a.y - at.y) <= a.r)) inside++;
  }
  return { nearest: right / counted, intruding: inside / counted };
}

/** How much of the circles' area lies where another circle also is, pair by pair. */
function overlapShare(areas: ReturnType<typeof areasOf>): number {
  const lens = (r1: number, r2: number, d: number): number => {
    if (d >= r1 + r2) return 0;
    if (d <= Math.abs(r1 - r2)) return Math.PI * Math.min(r1, r2) ** 2;
    const a = r1 * r1 * Math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1));
    const b = r2 * r2 * Math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2));
    return a + b - 0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  };
  let overlap = 0;
  let total = 0;
  areas.forEach((a, i) => {
    total += Math.PI * a.r * a.r;
    for (const b of areas.slice(i + 1)) overlap += lens(a.r, b.r, Math.hypot(a.x - b.x, a.y - b.y));
  });
  return overlap / total;
}

/** Lays the large dummy library out as the Library would open it, and scores the result. */
export function scoreLayout(settings: GraphSettings, withRegions: boolean): LayoutScore {
  const library = largeLibraryGraph();
  const drawn = drawnGraphOf(library.graph);
  const model: RegionModel = buildRegions(library.graph.notes, library.placements);
  const dots: GraphDot[] = drawn.dots.map((d) => ({ ...d }));
  const started = performance.now();
  layOut(dots, drawn.lines, new Map(), { forces: forcesOf(settings), regions: withRegions ? model : null });
  const millis = performance.now() - started;
  const places = new Map<string, Place>(dots.filter((d) => d.kind === "note").map((d) => [d.id, { x: d.x as number, y: d.y as number }]));

  const sections = grouping(areasOf(model.sections, places), model.sectionsOf, places);
  const courses = grouping(areasOf(model.courses, places), model.coursesOf, places);
  const inside: number[] = [];
  const across: number[] = [];
  for (const l of library.graph.prerequisites) {
    const a = places.get(l.from) as Place;
    const b = places.get(l.to) as Place;
    const shared = (model.sectionsOf.get(l.from) ?? []).some((k) => (model.sectionsOf.get(l.to) ?? []).includes(k));
    (shared ? inside : across).push(Math.hypot(a.x - b.x, a.y - b.y));
  }
  const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / Math.max(v.length, 1);
  const xs = [...places.values()].map((p) => p.x);
  const ys = [...places.values()].map((p) => p.y);
  return {
    nearestSection: sections.nearest,
    nearestCourse: courses.nearest,
    intrudingSection: sections.intruding,
    intrudingCourse: courses.intruding,
    sectionOverlap: overlapShare(areasOf(model.sections, places)),
    linkInside: mean(inside),
    linkAcross: mean(across),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    millis,
  };
}

/** The layout of the Library before regions: the same forces, but nothing gathers notes, and the pull to the middle as it then was. */
export const BEFORE_SETTINGS: GraphSettings = { ...DEFAULT_SETTINGS, middlePull: 0.25 };

const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
const row = (name: string, s: LayoutScore): string =>
  `${name.padEnd(22)} nearest section ${pct(s.nearestSection).padStart(4)}  nearest course ${pct(s.nearestCourse).padStart(4)}  in a foreign section ${pct(s.intrudingSection).padStart(4)}  in a foreign course ${pct(s.intrudingCourse).padStart(4)}  section overlap ${pct(s.sectionOverlap).padStart(4)}  links in/across ${s.linkInside.toFixed(0)}/${s.linkAcross.toFixed(0)}  size ${s.width.toFixed(0)}x${s.height.toFixed(0)}  ${s.millis.toFixed(0)} ms`;

if (import.meta.main) {
  const tryAt = process.argv.indexOf("--try");
  const changed: Record<string, number> = {};
  if (tryAt >= 0) for (const pair of process.argv.slice(tryAt + 1)) changed[pair.split("=")[0] as string] = Number(pair.split("=")[1]);
  console.log(row("before (no regions)", scoreLayout(BEFORE_SETTINGS, false)));
  console.log(row("defaults", scoreLayout(DEFAULT_SETTINGS, true)));
  if (tryAt >= 0) console.log(row(`try ${Object.keys(changed).join(",")}`, scoreLayout({ ...DEFAULT_SETTINGS, ...changed }, true)));
}
