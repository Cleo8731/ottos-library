// Where the shapes drawn with the pad's tools are, and what a press at a point takes hold of (InkPad.tsx): the area each one covers, the
// edge a joined line's end sits on, hits, moves, handles and the wrapping of words. Everything is in page units (INK_PAGE). Words are
// measured by the caller, with a canvas, so this file stays plain arithmetic that tests can run.
import { isShape, type InkAxes, type InkBox, type InkEnd, type InkLabel, type InkLine, type InkMark, type InkShape, type InkStroke } from "./ink.ts";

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

/** The shapes a line's end can be joined to: boxes, ovals and words. */
export const joinable = (m: InkMark | undefined): m is InkBox | InkLabel => m !== undefined && isShape(m) && (m.kind === "box" || m.kind === "oval" || m.kind === "label");

/** The page's shapes by id, for working out where joined ends are. */
export const idsOf = (page: readonly InkMark[]): Map<string, InkShape> => new Map(page.filter(isShape).map((s) => [s.id, s]));

/** A rectangle from two corners, either way round. */
export const rectFrom = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });

const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const inRect = (r: Rect, x: number, y: number): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const centreOf = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2];

/** The area typed words cover: as wide as their longest line, as tall as their lines. Empty words keep a small area, so they can be found. */
export function labelRect(l: InkLabel, measure: Measure): Rect {
  const rows = l.text.split("\n");
  const w = Math.max(LABEL_SIZE * 0.6, ...rows.map((r) => measure(r, LABEL_SIZE)));
  return { x: l.x, y: l.y, w, h: rows.length * LABEL_SIZE * LINE_HEIGHT };
}

/** The area a box, an oval, a pair of axes or typed words cover. */
export function areaOf(s: InkBox | InkAxes | InkLabel, measure: Measure): Rect {
  return s.kind === "label" ? labelRect(s, measure) : { x: s.x, y: s.y, w: s.width, h: s.height };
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
export function edgeToward(s: InkBox | InkLabel, aim: Pt, measure: Measure): Pt {
  const r = s.kind === "label" ? grow(labelRect(s, measure), LABEL_PAD) : areaOf(s, measure);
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

/** The shape an end is joined to, when it is still on the page and can be joined to. */
const joinedTo = (end: InkEnd, byId: ReadonlyMap<string, InkShape>): InkBox | InkLabel | null => {
  const s = end.to === undefined ? undefined : byId.get(end.to);
  return joinable(s) ? s : null;
};

/**
 * A line's two ends as drawn. A free end is where it was put. A joined end is on its shape's edge, aimed at the bend of a bent line, or
 * else at the other end: its shape's middle when that end is joined too, so a line between two shapes runs between their middles.
 */
export function endsOf(line: InkLine, byId: ReadonlyMap<string, InkShape>, measure: Measure): [Pt, Pt] {
  const sa = joinedTo(line.a, byId);
  const sb = joinedTo(line.b, byId);
  const bend: Pt | null = line.bend === undefined ? null : [line.bend.x, line.bend.y];
  const aimA: Pt = bend ?? (sb === null ? [line.b.x, line.b.y] : centreOf(areaOf(sb, measure)));
  const aimB: Pt = bend ?? (sa === null ? [line.a.x, line.a.y] : centreOf(areaOf(sa, measure)));
  return [sa === null ? [line.a.x, line.a.y] : edgeToward(sa, aimA, measure), sb === null ? [line.b.x, line.b.y] : edgeToward(sb, aimB, measure)];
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
  }
}

/** Whether (x, y) is inside a box or an oval. */
export function insideOf(m: InkBox, x: number, y: number): boolean {
  const r = { x: m.x, y: m.y, w: m.width, h: m.height };
  return m.kind === "box" ? inRect(r, x, y) : inOval(r, x, y);
}

/**
 * The mark a press at (x, y) takes hold of, as an index into the page: the newest one whose drawing it touches; failing that, the smallest
 * box or oval it is inside, so a name in a box is easy to grab and a box drawn around others does not hide them. -1 when none.
 */
export function markAt(page: readonly InkMark[], x: number, y: number, reach: number, measure: Measure): number {
  const byId = idsOf(page);
  for (let i = page.length - 1; i >= 0; i--) if (touchesMark(page[i] as InkMark, x, y, reach, byId, measure)) return i;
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

/**
 * The box, oval or words that a line's end put at (x, y) is joined to: the smallest one the point is inside or within `reach` of. None when
 * there is none, or when the only one is `not` (the shape the line's other end is joined to), since a line from a shape to itself joins
 * nothing.
 */
export function joinAt(page: readonly InkMark[], x: number, y: number, reach: number, measure: Measure, not?: string): InkBox | InkLabel | null {
  let best: InkBox | InkLabel | null = null;
  let area = Infinity;
  for (const m of page) {
    if (!joinable(m) || m.id === not) continue;
    const r = areaOf(m, measure);
    const near = m.kind === "oval" ? inOval(grow(r, reach), x, y) : inRect(grow(r, reach + (m.kind === "label" ? LABEL_PAD : 0)), x, y);
    if (near && r.w * r.h < area) {
      best = m;
      area = r.w * r.h;
    }
  }
  return best;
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
 * is joined to a moved shape follows it by itself, since its end is worked out from the shape.
 */
export function moveMarks(page: readonly InkMark[], chosen: ReadonlySet<number>, dx: number, dy: number, measure: Measure): InkMark[] {
  const byId = idsOf(page);
  const moving = new Set<string>();
  for (const i of chosen) {
    const m = page[i];
    if (m !== undefined && isShape(m)) moving.add(m.id);
  }
  return page.map((m, i) => {
    if (!chosen.has(i)) return m;
    if (!isShape(m) || m.kind !== "line") return shifted(m, dx, dy);
    const [a, b] = endsOf(m, byId, measure);
    const end = (e: InkEnd, p: Pt): InkEnd => (e.to !== undefined && moving.has(e.to) ? { x: p[0] + dx, y: p[1] + dy, to: e.to } : { x: p[0] + dx, y: p[1] + dy });
    return { ...m, a: end(m.a, a), b: end(m.b, b), ...(m.bend === undefined ? {} : { bend: { x: m.bend.x + dx, y: m.bend.y + dy } }) };
  });
}

const tenth = (v: number): number => Math.round(v * 10) / 10;

/**
 * The page with every line's ends written where they are drawn (to a tenth of a unit), and joins to shapes that are no longer on the page
 * let go. The pad saves a page this way after each change, so a saved end is always where it was last seen, even once its shape is gone.
 */
export function settled(page: readonly InkMark[], measure: Measure): InkMark[] {
  const byId = idsOf(page);
  return page.map((m) => {
    if (!isShape(m) || m.kind !== "line") return m;
    const [a, b] = endsOf(m, byId, measure);
    const end = (e: InkEnd, p: Pt): InkEnd => (joinedTo(e, byId) === null ? { x: tenth(p[0]), y: tenth(p[1]) } : { x: tenth(p[0]), y: tenth(p[1]), to: e.to as string });
    return { ...m, a: end(m.a, a), b: end(m.b, b) };
  });
}

/** The places on a chosen shape that a drag reshapes: a line's two ends and its middle, the corners of a box, an oval or axes. */
export type Handle = "a" | "b" | "bend" | "nw" | "ne" | "sw" | "se";

/** A chosen shape's handles and where they are. Strokes and typed words have none: they are only moved. */
export function handlesOf(m: InkMark, byId: ReadonlyMap<string, InkShape>, measure: Measure): { handle: Handle; at: Pt }[] {
  if (!isShape(m) || m.kind === "label") return [];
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
  if (m.kind === "label") return m;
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
