// Where the shapes drawn with the pad's tools are, and what a press at a point takes hold of (InkPad.tsx): the area each one covers, the
// edge a joined line's end sits on, hits, moves, handles and the wrapping of words. Everything is in page units (INK_PAGE). Words are
// measured by the caller, with a canvas, so this file stays plain arithmetic that tests can run.
import { GROUND_ID, INK_PAGE, isShape, type InkAxes, type InkBox, type InkDot, type InkEnd, type InkLabel, type InkLine, type InkMark, type InkPart, type InkShape, type InkStroke } from "./ink.ts";
import type { PartDef, PartPoint } from "./part-sets.ts";

/** The width of one line of words at a text size, in page units. */
export type Measure = (text: string, size: number) => number;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Pt = [number, number];

/** The size of typed words (page units; a page is 1000 wide, so about the size of print on a sheet seen at the pad's usual zoom). */
export const LABEL_SIZE = 28;
/** The size of the words in a box or an oval, a little smaller so a name fits a small box. */
export const BOX_TEXT_SIZE = 26;
/** The height of a line of words, as a share of their size. */
export const LINE_HEIGHT = 1.25;
/** The room kept around typed words, for a press that takes hold of them and for the end of a line joined to them. */
export const LABEL_PAD = 6;
/** The room between a box's edge and its words. */
export const BOX_PAD = 10;
/** The gap between a joined end and its shape's edge, so an arrowhead never sinks into the edge. */
const JOIN_GAP = 5;
/** The smallest side a box, an oval or axes is resized to. */
export const MIN_SIDE = 12;
/** The pen's width for a stroke saved before pens had widths. */
export const MEDIUM_WIDTH = 3.4;

/** The radius of a junction's dot, in page units. */
export const DOT_RADIUS = 7;
/** How near a part's point or a junction a line's end must come to be joined to it, beyond the press's own reach, in page units. */
const POINT_REACH = 14;
/** How far outside a board a part may be dropped and still sit on the board's nearest place, in page units. */
const SNAP_REACH = 20;
/** The gap between a part and its label, in page units. */
const PART_TEXT_GAP = 6;

/** The shapes a line's end can be joined to. */
export type Joinable = InkBox | InkLabel | InkPart | InkDot;

/**
 * The shapes a line's end can be joined to: boxes, ovals, words, junctions and parts. A board (a part with places, such as a chess board) is
 * not, so an arrow drawn across it stays where it is put; a part on it is.
 */
export const joinable = (m: InkMark | undefined): m is Joinable =>
  m !== undefined && isShape(m) && (m.kind === "box" || m.kind === "oval" || m.kind === "label" || m.kind === "dot" || (m.kind === "part" && (m.places === undefined || m.places.length === 0 || m.points.length > 0)));

/** The page's shapes by id, for working out where joined ends are. */
export const idsOf = (page: readonly InkMark[]): Map<string, InkShape> => new Map(page.filter(isShape).map((s) => [s.id, s]));

/** A rectangle from two corners, either way round. */
export const rectFrom = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });

const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const inRect = (r: Rect, x: number, y: number): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const centreOf = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2];

/** A part's size on the page as it stands: its width and height change places when it is turned onto its side. */
export const turnedSize = (p: InkPart): { w: number; h: number } => (p.turn === 90 || p.turn === 270 ? { w: p.height, h: p.width } : { w: p.width, h: p.height });

/** The area a part covers on the page, as it stands. */
export function partArea(p: InkPart): Rect {
  const { w, h } = turnedSize(p);
  return { x: p.x - w / 2, y: p.y - h / 2, w, h };
}

/** Where a point given in a part's own units (from its top-left, before it is mirrored and turned) is on the page. */
export function partPoint(p: InkPart, lx: number, ly: number): Pt {
  let x = lx - p.width / 2;
  let y = ly - p.height / 2;
  if (p.flip === true) x = -x;
  // Turned clockwise on the page, whose y runs down.
  if (p.turn === 90) [x, y] = [-y, x];
  else if (p.turn === 180) [x, y] = [-x, -y];
  else if (p.turn === 270) [x, y] = [y, -x];
  return [p.x + x, p.y + y];
}

/** Where a part's named point is on the page; null when it has no point of that name. */
export function pointOf(p: InkPart, id: string): Pt | null {
  const pt = p.points.find((q) => q.id === id);
  return pt === undefined ? null : partPoint(p, pt.x, pt.y);
}

/** Where a part's named place is on the page; null when it has no place of that name. */
export function placeOf(p: InkPart, id: string): Pt | null {
  const pt = p.places?.find((q) => q.id === id);
  return pt === undefined ? null : partPoint(p, pt.x, pt.y);
}

/** The words a part's label is drawn in: the size of the words in a box. */
export const PART_TEXT_SIZE = 26;

/**
 * Where a part's label stands, and how it is lined up: centred above a part that is wider than tall (a resistor lying down), and to the
 * right of one that is taller than wide. Null when it has no label.
 */
export function partLabelPlace(p: InkPart, measure: Measure): { rect: Rect; align: "center" | "left" } | null {
  if (p.text.trim() === "") return null;
  const r = partArea(p);
  const rows = p.text.split("\n");
  const w = Math.max(...rows.map((row) => measure(row, PART_TEXT_SIZE)));
  const h = rows.length * PART_TEXT_SIZE * LINE_HEIGHT;
  return r.w >= r.h ? { rect: { x: r.x + r.w / 2 - w / 2, y: r.y - PART_TEXT_GAP - h, w, h }, align: "center" } : { rect: { x: r.x + r.w + PART_TEXT_GAP * 1.5, y: r.y + r.h / 2 - h / 2, w, h }, align: "left" };
}

/** A part of a set put on the page with its middle at (x, y), kept inside the page; upright, with no label. */
export function placedPart(def: PartDef, set: string, x: number, y: number, id: string): InkPart {
  const half = { w: def.width / 2, h: def.height / 2 };
  return {
    kind: "part",
    id,
    set,
    part: def.id,
    name: def.name,
    x: Math.min(Math.max(half.w, x), INK_PAGE.width - half.w),
    y: Math.min(Math.max(half.h, y), INK_PAGE.height - half.h),
    width: def.width,
    height: def.height,
    turn: 0,
    text: "",
    points: def.points.map((q) => ({ ...q })),
    ...(def.places.length > 0 ? { places: def.places.map((q) => ({ ...q })) } : {}),
  };
}

/** A part turned a quarter clockwise; the lines joined to its points turn with them. */
export const turnedPart = (p: InkPart): InkPart => ({ ...p, turn: ((p.turn + 90) % 360) as InkPart["turn"] });

/** A part mirrored left to right, or back again. */
export function flippedPart(p: InkPart): InkPart {
  if (p.flip !== true) return { ...p, flip: true };
  const { flip: _gone, ...back } = p;
  return back;
}

/** The area typed words cover: as wide as their longest line, as tall as their lines. Empty words keep a small area, so they can be found. */
export function labelRect(l: InkLabel, measure: Measure): Rect {
  const rows = l.text.split("\n");
  const w = Math.max(LABEL_SIZE * 0.6, ...rows.map((r) => measure(r, LABEL_SIZE)));
  return { x: l.x, y: l.y, w, h: rows.length * LABEL_SIZE * LINE_HEIGHT };
}

/** The area a box, an oval, a pair of axes, typed words, a part or a junction cover. */
export function areaOf(s: InkBox | InkAxes | InkLabel | InkPart | InkDot, measure: Measure): Rect {
  if (s.kind === "label") return labelRect(s, measure);
  if (s.kind === "part") return partArea(s);
  if (s.kind === "dot") return { x: s.x - DOT_RADIUS, y: s.y - DOT_RADIUS, w: 2 * DOT_RADIUS, h: 2 * DOT_RADIUS };
  return { x: s.x, y: s.y, w: s.width, h: s.height };
}

const inOval = (r: Rect, x: number, y: number): boolean => {
  const rx = r.w / 2;
  const ry = r.h / 2;
  if (rx <= 0 || ry <= 0) return false;
  return ((x - r.x - rx) / rx) ** 2 + ((y - r.y - ry) / ry) ** 2 <= 1;
};

/**
 * Where a joined end sits: on the edge of its shape (typed words count their room around them), where the line from the shape's middle
 * toward `aim` leaves it, a small gap outside. The middle itself when `aim` is the middle.
 */
export function edgeToward(s: Joinable, aim: Pt, measure: Measure): Pt {
  if (s.kind === "dot") return [s.x, s.y];
  const r = edgeArea(s, measure);
  const [cx, cy] = centreOf(r);
  const dx = aim[0] - cx;
  const dy = aim[1] - cy;
  const len = Math.hypot(dx, dy);
  const hw = Math.max(r.w / 2, 1);
  const hh = Math.max(r.h / 2, 1);
  if (len < 1e-6) return [cx, cy];
  const t = s.kind === "oval" ? 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2) : Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  const out = t + JOIN_GAP / len;
  return [cx + dx * out, cy + dy * out];
}

/** The area whose edge a line joined to a shape ends on: words with their padding, any other shape as it is. */
const edgeArea = (s: Exclude<Joinable, InkDot>, measure: Measure): Rect => (s.kind === "label" ? grow(labelRect(s, measure), LABEL_PAD) : areaOf(s, measure));

/** Where a line from `from`, inside a shape, going the way `way`, leaves the shape's edge, with the join's gap beyond it. */
function edgeFrom(s: Exclude<Joinable, InkDot>, from: Pt, way: Pt, measure: Measure): Pt {
  const r = edgeArea(s, measure);
  const len = Math.hypot(way[0], way[1]);
  if (len < 1e-6) return from;
  let t: number;
  if (s.kind === "oval") {
    const [cx, cy] = centreOf(r);
    const hw = Math.max(r.w / 2, 1);
    const hh = Math.max(r.h / 2, 1);
    const [px, py, qx, qy] = [(from[0] - cx) / hw, (from[1] - cy) / hh, way[0] / hw, way[1] / hh];
    const qa = qx * qx + qy * qy;
    const qb = 2 * (px * qx + py * qy);
    const qc = px * px + py * py - 1;
    t = (-qb + Math.sqrt(Math.max(0, qb * qb - 4 * qa * qc))) / (2 * qa);
  } else {
    const tx = way[0] > 0 ? (r.x + r.w - from[0]) / way[0] : way[0] < 0 ? (r.x - from[0]) / way[0] : Infinity;
    const ty = way[1] > 0 ? (r.y + r.h - from[1]) / way[1] : way[1] < 0 ? (r.y - from[1]) / way[1] : Infinity;
    t = Math.min(tx, ty);
  }
  const out = Math.max(0, t) + JOIN_GAP / len;
  return [from[0] + way[0] * out, from[1] + way[1] * out];
}

/** The shape an end is joined to, when it is still on the page and can be joined to. */
const joinedTo = (end: InkEnd, byId: ReadonlyMap<string, InkShape>): Joinable | null => {
  const s = end.to === undefined ? undefined : byId.get(end.to);
  return joinable(s) ? s : null;
};

/** Where an end joined to a junction or to a part's named point is: there exactly, wherever the line runs. Null for an end on an edge. */
function pinnedAt(s: Joinable, end: InkEnd): Pt | null {
  if (s.kind === "dot") return [s.x, s.y];
  if (s.kind === "part" && end.point !== undefined) return pointOf(s, end.point);
  return null;
}

/**
 * A line's two ends as drawn. A free end is where it was put. An end joined to a junction or to a part's point is on it. Any other joined
 * end is on its shape's edge, aimed at the bend of a bent line, or else at the other end: its shape's middle when that end is joined to an
 * edge too, so a line between two shapes runs between their middles.
 */
export function endsOf(line: InkLine, byId: ReadonlyMap<string, InkShape>, measure: Measure): [Pt, Pt] {
  const sa = joinedTo(line.a, byId);
  const sb = joinedTo(line.b, byId);
  const pa = sa === null ? null : pinnedAt(sa, line.a);
  const pb = sb === null ? null : pinnedAt(sb, line.b);
  // One of several lines between the same two shapes runs beside the line between their middles, by its side (sidesOf).
  if (line.side !== undefined && line.side !== 0 && line.bend === undefined && sa !== null && sb !== null && sa.kind !== "dot" && sb.kind !== "dot" && pa === null && pb === null) {
    const ca = centreOf(edgeArea(sa, measure));
    const cb = centreOf(edgeArea(sb, measure));
    const way: Pt = [cb[0] - ca[0], cb[1] - ca[1]];
    const len = Math.hypot(way[0], way[1]);
    if (len > 1e-6) {
      const [nx, ny] = [(way[1] / len) * line.side, (-way[0] / len) * line.side];
      return [edgeFrom(sa, [ca[0] + nx, ca[1] + ny], way, measure), edgeFrom(sb, [cb[0] + nx, cb[1] + ny], [-way[0], -way[1]], measure)];
    }
  }
  const bend: Pt | null = line.bend === undefined ? null : [line.bend.x, line.bend.y];
  const aimA: Pt = bend ?? pb ?? (sb === null ? [line.b.x, line.b.y] : centreOf(areaOf(sb, measure)));
  const aimB: Pt = bend ?? pa ?? (sa === null ? [line.a.x, line.a.y] : centreOf(areaOf(sa, measure)));
  return [sa === null ? [line.a.x, line.a.y] : (pa ?? edgeToward(sa, aimA, measure)), sb === null ? [line.b.x, line.b.y] : (pb ?? edgeToward(sb, aimB, measure))];
}

/** The control point of the curve from a to b that passes through `bend` halfway along; null for a straight line. */
export function controlOf(a: Pt, b: Pt, bend: { x: number; y: number } | undefined): Pt | null {
  return bend === undefined ? null : [2 * bend.x - (a[0] + b[0]) / 2, 2 * bend.y - (a[1] + b[1]) / 2];
}

/** Points along a line as drawn: its two ends, or 25 points along a bent one. */
export function pathOf(line: InkLine, byId: ReadonlyMap<string, InkShape>, measure: Measure): Pt[] {
  const [a, b] = endsOf(line, byId, measure);
  const c = controlOf(a, b, line.bend);
  if (c === null) return [a, b];
  const pts: Pt[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return pts;
}

/** The middle of a line as drawn: where its bend handle is. */
export function middleOf(line: InkLine, byId: ReadonlyMap<string, InkShape>, measure: Measure): Pt {
  if (line.bend !== undefined) return [line.bend.x, line.bend.y];
  const [a, b] = endsOf(line, byId, measure);
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** The distance from a point to the segment between two others. */
export function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const nearPath = (pts: readonly Pt[], x: number, y: number, reach: number): boolean => {
  if (pts.length === 1) return Math.hypot(x - (pts[0] as Pt)[0], y - (pts[0] as Pt)[1]) <= reach;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1] as Pt;
    const q = pts[i] as Pt;
    if (toSegment(x, y, p[0], p[1], q[0], q[1]) <= reach) return true;
  }
  return false;
};

/** Whether a pen stroke passes within `reach` of (x, y). */
export function nearStroke(stroke: InkStroke, x: number, y: number, reach: number): boolean {
  const p = stroke.points;
  const pts: Pt[] = [];
  for (let i = 0; i + 2 < p.length; i += 3) pts.push([p[i] as number, p[i + 1] as number]);
  return pts.length > 0 && nearPath(pts, x, y, reach);
}

/** The outline of a box or an oval as points, an oval's as 48 of them. */
function outlineOf(s: InkBox): Pt[] {
  if (s.kind === "box") return [[s.x, s.y], [s.x + s.width, s.y], [s.x + s.width, s.y + s.height], [s.x, s.y + s.height], [s.x, s.y]];
  const pts: Pt[] = [];
  for (let i = 0; i <= 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    pts.push([s.x + (s.width / 2) * (1 + Math.cos(t)), s.y + (s.height / 2) * (1 + Math.sin(t))]);
  }
  return pts;
}

/** The two lines of a pair of axes: up the left edge, from the corner where they meet, and along the bottom. */
export function axesLines(s: InkAxes): [Pt, Pt, Pt] {
  return [[s.x, s.y], [s.x, s.y + s.height], [s.x + s.width, s.y + s.height]];
}

/**
 * Whether a press at (x, y) touches what the mark draws, within `reach` (beyond half its line's width): a stroke, a line, the edge of a box
 * or an oval, either axis, or anywhere on typed words. The inside of a box or an oval is not touched here (insideOf).
 */
export function touchesMark(m: InkMark, x: number, y: number, reach: number, byId: ReadonlyMap<string, InkShape>, measure: Measure): boolean {
  if (!isShape(m)) return nearStroke(m, x, y, reach + (m.w ?? MEDIUM_WIDTH) / 2);
  switch (m.kind) {
    case "line":
      return nearPath(pathOf(m, byId, measure), x, y, reach + m.w / 2);
    case "box":
    case "oval":
      return nearPath(outlineOf(m), x, y, reach + m.w / 2);
    case "axes":
      return nearPath(axesLines(m), x, y, reach + m.w / 2);
    case "label":
      return inRect(grow(labelRect(m, measure), LABEL_PAD + reach), x, y);
    case "part": {
      // A part is taken hold of anywhere on it or on its label: a symbol is small and mostly thin lines.
      const label = partLabelPlace(m, measure);
      return inRect(grow(partArea(m), reach), x, y) || (label !== null && inRect(grow(label.rect, reach), x, y));
    }
    case "dot":
      return Math.hypot(x - m.x, y - m.y) <= DOT_RADIUS + reach;
  }
}

/** Whether (x, y) is inside a box or an oval. */
export function insideOf(m: InkBox, x: number, y: number): boolean {
  const r = { x: m.x, y: m.y, w: m.width, h: m.height };
  return m.kind === "box" ? inRect(r, x, y) : inOval(r, x, y);
}

/** Whether a mark is a board: a part with places that other parts sit on (a chess board, a staff). */
export const isBoard = (m: InkMark | undefined): boolean => m !== undefined && isShape(m) && m.kind === "part" && (m.places?.length ?? 0) > 0;

/**
 * The mark a press at (x, y) takes hold of, as an index into the page: the newest one whose drawing it touches, a board only when nothing
 * on it is touched (a board is drawn under everything, drawMarks); failing that, the smallest
 * box or oval it is inside, so a name in a box is easy to grab and a box drawn around others does not hide them. -1 when none.
 */
export function markAt(page: readonly InkMark[], x: number, y: number, reach: number, measure: Measure): number {
  const byId = idsOf(page);
  for (let i = page.length - 1; i >= 0; i--) if (!isBoard(page[i]) && touchesMark(page[i] as InkMark, x, y, reach, byId, measure)) return i;
  for (let i = page.length - 1; i >= 0; i--) if (isBoard(page[i]) && !isGround(page[i]) && touchesMark(page[i] as InkMark, x, y, reach, byId, measure)) return i;
  let best = -1;
  let area = Infinity;
  page.forEach((m, i) => {
    if (isShape(m) && (m.kind === "box" || m.kind === "oval") && insideOf(m, x, y) && m.width * m.height < area) {
      best = i;
      area = m.width * m.height;
    }
  });
  return best;
}

/** What a line's end is joined to: a shape, and the named point of a part. */
export interface Join {
  to: string;
  point?: string;
}

/**
 * What a line's end put at (x, y) is joined to. First the nearest junction or part's point within reach. Then a part the end is on: its
 * nearest point, or the part itself when it has no points. Then the smallest box, oval or words the end is inside or within `reach` of.
 * `not` is what the line's other end is joined to, which this end is never joined to as well, since such a line joins nothing; another
 * point of the same part may be (a wire across a part).
 */
export function joinAt(page: readonly InkMark[], x: number, y: number, reach: number, measure: Measure, not?: Join | null): Join | null {
  const same = (to: string, point?: string): boolean => not != null && not.to === to && not.point === point;
  let best: Join | null = null;
  let dist = Infinity;
  for (const m of page) {
    if (!joinable(m)) continue;
    if (m.kind === "dot") {
      const d = Math.hypot(x - m.x, y - m.y);
      if (d <= DOT_RADIUS + reach + POINT_REACH && d < dist && !same(m.id)) [best, dist] = [{ to: m.id }, d];
    } else if (m.kind === "part")
      for (const pt of m.points) {
        const [px, py] = partPoint(m, pt.x, pt.y);
        const d = Math.hypot(x - px, y - py);
        if (d <= reach + POINT_REACH && d < dist && !same(m.id, pt.id)) [best, dist] = [{ to: m.id, point: pt.id }, d];
      }
  }
  if (best !== null) return best;
  let part: InkPart | null = null;
  let area = Infinity;
  for (const m of page) {
    if (!joinable(m) || m.kind !== "part") continue;
    const r = partArea(m);
    if (inRect(grow(r, reach), x, y) && r.w * r.h < area) [part, area] = [m, r.w * r.h];
  }
  if (part !== null) {
    if (part.points.length === 0) return same(part.id) ? null : { to: part.id };
    let near: PartPoint | null = null;
    let d = Infinity;
    for (const pt of part.points) {
      const [px, py] = partPoint(part, pt.x, pt.y);
      if (!same(part.id, pt.id) && Math.hypot(x - px, y - py) < d) [near, d] = [pt, Math.hypot(x - px, y - py)];
    }
    return near === null ? null : { to: part.id, point: near.id };
  }
  let shape: InkBox | InkLabel | null = null;
  area = Infinity;
  for (const m of page) {
    if (!joinable(m) || m.kind === "part" || m.kind === "dot" || same(m.id)) continue;
    const r = areaOf(m, measure);
    const near = m.kind === "oval" ? inOval(grow(r, reach), x, y) : inRect(grow(r, reach + (m.kind === "label" ? LABEL_PAD : 0)), x, y);
    if (near && r.w * r.h < area) [shape, area] = [m, r.w * r.h];
  }
  return shape === null ? null : { to: shape.id };
}

/** Where a join puts a line's end, to show it while the end is dragged: on a junction or a part's point; null for an edge. */
export function joinPoint(page: readonly InkMark[], join: Join | null): Pt | null {
  const s = join === null ? undefined : page.find((m): m is InkShape => isShape(m) && m.id === join.to);
  if (s === undefined || !joinable(s)) return null;
  return pinnedAt(s, { x: 0, y: 0, ...(join?.point === undefined ? {} : { point: join.point }) });
}

/** The board a page starts with (answer-record.ts, `groundedEditor`): it stays where it is, under everything, and is never picked or erased. */
export const isGround = (m: InkMark | undefined): boolean => m !== undefined && isShape(m) && m.id === GROUND_ID;

/**
 * Whether two parts take a place the same way: parts of one size are one kind of piece (a set draws every chess piece, every note head, in
 * a frame of one size), so one put on a place where another sits takes its place. A part of another size sits beside it on that place, as
 * the sharp, dot or ledger line a set draws to stand by a note on the note's own place (the agent, 2026-12-18). The 0.5 units only absorb
 * rounding: sizes are kept to a tenth of a unit.
 */
const alikeParts = (a: InkPart, b: InkPart): boolean => Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;

/**
 * The board and place a part dropped at its middle (x, y) sits on: the nearest place of the board it is over (or within SNAP_REACH of),
 * where a board is a part with places and never the part itself. Null when it is over no board. A board is never put on another.
 */
export function placeFor(page: readonly InkMark[], part: InkPart): { board: InkPart; place: string; at: Pt } | null {
  if ((part.places?.length ?? 0) > 0) return null;
  let best: { board: InkPart; place: string; at: Pt; d: number } | null = null;
  for (const m of page) {
    if (!isShape(m) || m.kind !== "part" || m.id === part.id || (m.places?.length ?? 0) === 0 || !inRect(grow(partArea(m), SNAP_REACH), part.x, part.y)) continue;
    for (const place of m.places ?? []) {
      const at = partPoint(m, place.x, place.y);
      const d = Math.hypot(at[0] - part.x, at[1] - part.y);
      if (best === null || d < best.d) best = { board: m, place: place.id, at, d };
    }
  }
  return best === null ? null : { board: best.board, place: best.place, at: best.at };
}

/**
 * The page with the parts at `chosen` put on the place of a board they were dropped over, or let go of one they were moved off. A part put
 * on a place where a part like it sits takes its place, and the one there is taken off the page, as a piece put on a taken square of a board
 * editor replaces the piece there; of two chosen parts put on one place, the later stays (the agent, 2026-12-18). Undo brings a replaced one
 * back.
 */
export function snapped(page: readonly InkMark[], chosen: ReadonlySet<number>): InkMark[] {
  const placed = page.map((m, i) => {
    if (!chosen.has(i) || !isShape(m) || m.kind !== "part" || (m.places?.length ?? 0) > 0) return m;
    const target = placeFor(page, m);
    const { on: _old, ...free } = m;
    return target === null ? free : { ...free, x: tenth(target.at[0]), y: tenth(target.at[1]), on: { part: target.board.id, place: target.place } };
  });
  const replaced = new Set<number>();
  placed.forEach((m, i) => {
    if (!chosen.has(i) || !isShape(m) || m.kind !== "part" || m.on === undefined) return;
    const on = m.on;
    placed.forEach((other, j) => {
      if (j === i || !isShape(other) || other.kind !== "part" || other.on?.part !== on.part || other.on.place !== on.place || !alikeParts(m, other)) return;
      // A part already there gives way, and so does a chosen one placed before this one.
      if (!chosen.has(j) || j < i) replaced.add(j);
    });
  });
  return replaced.size === 0 ? placed : placed.filter((_, i) => !replaced.has(i));
}

/**
 * The page with the junction at `dotIndex` joined to what it was put on: each free line end within `reach` of it is joined to it, and each
 * straight line that passes within `reach` of it is split there into two lines joined to it, so the lines meeting there are joined. The
 * junction moves onto the first line it splits. `newId` names each line's second half.
 */
export function joinedAtDot(page: readonly InkMark[], dotIndex: number, reach: number, measure: Measure, newId: () => string): InkMark[] {
  const first = page[dotIndex];
  if (first === undefined || !isShape(first) || first.kind !== "dot") return [...page];
  let dot: InkDot = first;
  const byId = idsOf(page);
  const out: InkMark[] = [];
  for (const m of page) {
    if (!isShape(m) || m.kind !== "line" || m.a.to === dot.id || m.b.to === dot.id) {
      out.push(m);
      continue;
    }
    const [a, b] = endsOf(m, byId, measure);
    const nearA = m.a.to === undefined && Math.hypot(a[0] - dot.x, a[1] - dot.y) <= reach + DOT_RADIUS;
    const nearB = m.b.to === undefined && Math.hypot(b[0] - dot.x, b[1] - dot.y) <= reach + DOT_RADIUS;
    if (nearA || nearB) {
      out.push({ ...m, ...(nearA ? { a: { x: dot.x, y: dot.y, to: dot.id } } : {}), ...(nearB ? { b: { x: dot.x, y: dot.y, to: dot.id } } : {}) });
      continue;
    }
    const atEnd = Math.hypot(a[0] - dot.x, a[1] - dot.y) <= reach + DOT_RADIUS || Math.hypot(b[0] - dot.x, b[1] - dot.y) <= reach + DOT_RADIUS;
    if (m.bend !== undefined || atEnd || toSegment(dot.x, dot.y, a[0], a[1], b[0], b[1]) > reach + DOT_RADIUS) {
      out.push(m);
      continue;
    }
    if (out.every((o) => !isShape(o) || o.kind !== "line" || (o.a.to !== dot.id && o.b.to !== dot.id))) {
      // The first line split takes the junction onto itself, at the nearest point along it.
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((dot.x - a[0]) * dx + (dot.y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      dot = { ...dot, x: tenth(a[0] + t * dx), y: tenth(a[1] + t * dy) };
    }
    const at = { x: dot.x, y: dot.y, to: dot.id };
    out.push({ ...m, b: at, head: "none" }, { ...m, id: newId(), a: at });
  }
  return out.map((m) => (m === first ? dot : m));
}

/** The area a mark covers, its line's width included. */
export function boundsOf(m: InkMark, byId: ReadonlyMap<string, InkShape>, measure: Measure): Rect {
  const of = (pts: readonly Pt[], pad: number): Rect => {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return grow(rectFrom(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), pad);
  };
  if (!isShape(m)) {
    const pts: Pt[] = [];
    for (let i = 0; i + 2 < m.points.length; i += 3) pts.push([m.points[i] as number, m.points[i + 1] as number]);
    return pts.length === 0 ? { x: 0, y: 0, w: 0, h: 0 } : of(pts, (m.w ?? MEDIUM_WIDTH) / 2);
  }
  switch (m.kind) {
    case "line":
      return of(pathOf(m, byId, measure), m.w / 2);
    case "label":
      return labelRect(m, measure);
    case "dot":
      return areaOf(m, measure);
    case "part": {
      const r = partArea(m);
      const label = partLabelPlace(m, measure)?.rect;
      return label === undefined ? r : rectFrom(Math.min(r.x, label.x), Math.min(r.y, label.y), Math.max(r.x + r.w, label.x + label.w), Math.max(r.y + r.h, label.y + label.h));
    }
    default:
      return grow(areaOf(m, measure), m.w / 2);
  }
}

/** Whether one area lies wholly inside another: how a dragged frame chooses marks. */
export const within = (inner: Rect, outer: Rect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** A mark moved by (dx, dy); a line's ends keep their joins (moveMarks decides which stay). */
export function shifted(m: InkMark, dx: number, dy: number): InkMark {
  if (!isShape(m)) return { ...m, points: m.points.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v)) };
  if (m.kind === "line") {
    const end = (e: InkEnd): InkEnd => ({ ...e, x: e.x + dx, y: e.y + dy });
    return { ...m, a: end(m.a), b: end(m.b), ...(m.bend === undefined ? {} : { bend: { x: m.bend.x + dx, y: m.bend.y + dy } }) };
  }
  return { ...m, x: m.x + dx, y: m.y + dy };
}

/**
 * The page with the marks at `chosen` moved by (dx, dy). A moved line starts from where its ends are drawn, and an end stays joined only
 * when its shape moves with it; otherwise the line has been pulled away from the shape and the end is let go. A line that is not moved but
 * is joined to a moved shape follows it by itself, since its end is worked out from the shape. A part on a moved board moves with it; a
 * moved part keeps its place on a board only when the board moves too (snapped puts it on another).
 */
export function moveMarks(page: readonly InkMark[], chosen: ReadonlySet<number>, dx: number, dy: number, measure: Measure): InkMark[] {
  const byId = idsOf(page);
  const moving = new Set<string>();
  for (const i of chosen) {
    const m = page[i];
    if (m !== undefined && isShape(m)) moving.add(m.id);
  }
  return page.map((m, i) => {
    if (!chosen.has(i)) return isShape(m) && m.kind === "part" && m.on !== undefined && moving.has(m.on.part) ? shifted(m, dx, dy) : m;
    if (isShape(m) && m.kind === "part" && m.on !== undefined && !moving.has(m.on.part)) {
      const { on: _off, ...free } = m;
      return shifted(free, dx, dy);
    }
    if (!isShape(m) || m.kind !== "line") return shifted(m, dx, dy);
    const [a, b] = endsOf(m, byId, measure);
    const end = (e: InkEnd, p: Pt): InkEnd => (e.to !== undefined && moving.has(e.to) ? { x: p[0] + dx, y: p[1] + dy, to: e.to, ...(e.point === undefined ? {} : { point: e.point }) } : { x: p[0] + dx, y: p[1] + dy });
    return { ...m, a: end(m.a, a), b: end(m.b, b), ...(m.bend === undefined ? {} : { bend: { x: m.bend.x + dx, y: m.bend.y + dy } }) };
  });
}

const tenth = (v: number): number => Math.round(v * 10) / 10;

/** The page with each part that sits on a board moved onto its place there, and let go of a board or place that is gone. */
export function followed(page: readonly InkMark[]): InkMark[] {
  const byId = idsOf(page);
  return page.map((m) => {
    if (!isShape(m) || m.kind !== "part" || m.on === undefined) return m;
    const board = byId.get(m.on.part);
    const at = board?.kind === "part" ? placeOf(board, m.on.place) : null;
    if (at === null) {
      const { on: _gone, ...free } = m;
      return free;
    }
    return { ...m, x: tenth(at[0]), y: tenth(at[1]) };
  });
}

/**
 * How far apart lines that join the same two shapes are drawn, side by side, in page units: a double bond's two strokes, or arrows both ways
 * between two states, clear of each other's heads (the agent, 2026-12-18).
 */
const SIDE_GAP = 14;

/**
 * The side of each straight line that joins the edges of the same two shapes as another: spread evenly about the line between the shapes'
 * middles, in the order they were drawn. A line joined to a junction or a part's point is pinned there and takes no side.
 */
function sidesOf(page: readonly InkMark[], byId: ReadonlyMap<string, InkShape>): Map<string, number> {
  const pairs = new Map<string, { id: string; reversed: boolean }[]>();
  for (const m of page) {
    if (!isShape(m) || m.kind !== "line" || m.bend !== undefined) continue;
    const sa = joinedTo(m.a, byId);
    const sb = joinedTo(m.b, byId);
    if (sa === null || sb === null || sa.id === sb.id || pinnedAt(sa, m.a) !== null || pinnedAt(sb, m.b) !== null) continue;
    // One way round for the pair, so a line drawn from the second shape to the first is spread with the others.
    const reversed = sa.id > sb.id;
    const key = reversed ? `${sb.id} ${sa.id}` : `${sa.id} ${sb.id}`;
    pairs.set(key, [...(pairs.get(key) ?? []), { id: m.id, reversed }]);
  }
  const sides = new Map<string, number>();
  for (const lines of pairs.values()) {
    if (lines.length < 2) continue;
    lines.forEach((l, k) => {
      const side = (k - (lines.length - 1) / 2) * SIDE_GAP;
      sides.set(l.id, l.reversed ? -side : side);
    });
  }
  return sides;
}

/**
 * The page with parts on boards where their places are (followed), every line's ends written where they are drawn (to a tenth of a unit),
 * and joins to shapes or points that are no longer on the page let go. The pad saves a page this way after each change, so a saved end is
 * always where it was last seen, even once its shape is gone.
 */
export function settled(page: readonly InkMark[], measure: Measure): InkMark[] {
  const placed = followed(page);
  const byId = idsOf(placed);
  const sides = sidesOf(placed, byId);
  return placed.map((drawn) => {
    if (!isShape(drawn) || drawn.kind !== "line") return drawn;
    const { side: _was, ...rest } = drawn;
    const side = sides.get(drawn.id);
    const m: InkLine = side === undefined ? rest : { ...rest, side };
    const [a, b] = endsOf(m, byId, measure);
    const end = (e: InkEnd, p: Pt): InkEnd => {
      const s = joinedTo(e, byId);
      const at = { x: tenth(p[0]), y: tenth(p[1]) };
      if (s === null) return at;
      const point = s.kind === "part" && e.point !== undefined && s.points.some((q) => q.id === e.point) ? e.point : undefined;
      return point === undefined ? { ...at, to: e.to as string } : { ...at, to: e.to as string, point };
    };
    return { ...m, a: end(m.a, a), b: end(m.b, b) };
  });
}

/** The places on a chosen shape that a drag reshapes: a line's two ends and its middle, the corners of a box, an oval or axes. */
export type Handle = "a" | "b" | "bend" | "nw" | "ne" | "sw" | "se";

/** A chosen shape's handles and where they are. Strokes, typed words, parts and junctions have none: they are only moved (and parts turned). */
export function handlesOf(m: InkMark, byId: ReadonlyMap<string, InkShape>, measure: Measure): { handle: Handle; at: Pt }[] {
  if (!isShape(m) || m.kind === "label" || m.kind === "part" || m.kind === "dot") return [];
  if (m.kind === "line") {
    const [a, b] = endsOf(m, byId, measure);
    return [
      { handle: "a", at: a },
      { handle: "b", at: b },
      { handle: "bend", at: middleOf(m, byId, measure) },
    ];
  }
  const r = areaOf(m, measure);
  return [
    { handle: "nw", at: [r.x, r.y] },
    { handle: "ne", at: [r.x + r.w, r.y] },
    { handle: "sw", at: [r.x, r.y + r.h] },
    { handle: "se", at: [r.x + r.w, r.y + r.h] },
  ];
}

/** The handle of a chosen shape within `reach` of (x, y), nearest first; null when none is. */
export function handleAt(m: InkMark, x: number, y: number, reach: number, byId: ReadonlyMap<string, InkShape>, measure: Measure): Handle | null {
  let best: Handle | null = null;
  let dist = reach;
  for (const h of handlesOf(m, byId, measure)) {
    const d = Math.hypot(x - h.at[0], y - h.at[1]);
    if (d <= dist) {
      best = h.handle;
      dist = d;
    }
  }
  return best;
}

/**
 * A shape with one handle dragged to (x, y). A line's end dragged comes free (the pad joins it again where it is dropped). A line's middle
 * dragged bends it through that point, and `straighten` (true when the point is back near the straight middle) makes it straight again. A
 * corner dragged moves that corner, the opposite one staying put, and the area never turns inside out or gets smaller than MIN_SIDE.
 */
export function dragged(m: InkShape, handle: Handle, x: number, y: number, straighten = false): InkShape {
  if (m.kind === "line") {
    if (handle === "a") return { ...m, a: { x, y } };
    if (handle === "b") return { ...m, b: { x, y } };
    if (handle !== "bend") return m;
    if (straighten) {
      const { bend: _gone, ...straight } = m;
      return straight;
    }
    return { ...m, bend: { x, y } };
  }
  if (m.kind === "label" || m.kind === "part" || m.kind === "dot") return m;
  const left = handle === "nw" || handle === "sw";
  const top = handle === "nw" || handle === "ne";
  const fixedX = left ? m.x + m.width : m.x;
  const fixedY = top ? m.y + m.height : m.y;
  const nx = left ? Math.min(x, fixedX - MIN_SIDE) : Math.max(x, fixedX + MIN_SIDE);
  const ny = top ? Math.min(y, fixedY - MIN_SIDE) : Math.max(y, fixedY + MIN_SIDE);
  const r = rectFrom(fixedX, fixedY, nx, ny);
  return { ...m, x: r.x, y: r.y, width: r.w, height: r.h };
}

/**
 * Words broken into lines no wider than `width` at a text size: at the typed line breaks, then between words, and inside a word only when
 * the word alone is too wide.
 */
export function wrapWords(text: string, width: number, size: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const typed of text.split("\n")) {
    let line = "";
    for (const word of typed.split(/\s+/).filter((w) => w !== "")) {
      const tried = line === "" ? word : `${line} ${word}`;
      if (measure(tried, size) <= width) {
        line = tried;
        continue;
      }
      if (line !== "") out.push(line);
      line = word;
      // A word wider than the box is broken where it reaches the edge.
      while (measure(line, size) > width && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut), size) > width) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line);
  }
  return out;
}

/** The width words in a box or an oval may take: the box's inside, or the widest band across the middle of an oval. */
export const textWidthOf = (s: InkBox): number => Math.max(BOX_TEXT_SIZE, (s.kind === "box" ? s.width : s.width * 0.75) - 2 * BOX_PAD);
