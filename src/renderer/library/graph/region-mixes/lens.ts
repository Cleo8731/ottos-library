// Lens: each course's region also covers the notes it shares, and where two courses' regions overlap their colours fade into each other.
//
//  - A course reaches over its shared notes. At each shared note its section paints a disc a little larger than an own note's, moved a
//    little toward the course's nearest own note. The two courses' discs at one shared note then overlap round it like a small Venn
//    diagram, each sticking out on its own course's side, and a lone shared note far from its courses is still shaded at full strength.
//  - Each course is shaded on its own as region-shading.ts shades all sections, and the courses are then mixed where they overlap.
// Lens-bridge also joins each shared note to its courses' nearest notes with a soft arm.
import type { MixInput, MixPoint, MixSection, RegionMix } from "../region-mix.ts";
import type { ShadeImage } from "../region-shading.ts";

// ---- Settings ----

/** Where a region starts to show and where it is at full strength, as shares of its blurred density (as region-shading.ts). */
const SHOW_FROM = 0.16;
const SHOW_FULL = 0.5;
/** How much of the colour a seam between two equally strong sections takes away (as region-shading.ts). */
const SEAM_DEPTH = 0.55;
/** A shared note's disc, as a share of an own note's reach, and how far it is moved toward its course, as a share of its own radius. */
const SHARED_REACH = 1.25;
const SHARED_SHIFT = 0.45;

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};

// ---- The picture's grid, and fields on it ----

/** The picture's pixels: one pixel is a square of graph units, sized as region-shading.ts sizes it. */
interface Grid {
  minX: number;
  minY: number;
  cell: number;
  width: number;
  height: number;
  /** The usual reach round a note, as a radius in pixels, and the usual blur, as the radius of one box-blur round in pixels. */
  reach: number;
  blur: number;
}

function gridOf(input: MixInput): Grid | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of input.sections) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (minX === Infinity) return null;
  const pad = input.reach + input.blur * 2;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  // One pixel is never smaller than the blur, so the blur is at least one pixel wide.
  const cell = Math.max((maxX - minX) / input.maxSide, (maxY - minY) / input.maxSide, input.blur / 6);
  return {
    minX,
    minY,
    cell,
    width: Math.max(1, Math.ceil((maxX - minX) / cell)),
    height: Math.max(1, Math.ceil((maxY - minY) / cell)),
    reach: Math.max(1, input.reach / cell),
    blur: Math.max(1, Math.round(input.blur / cell / 1.7)),
  };
}

interface Spot {
  x: number;
  y: number;
}

/** A note's place in pixels of the grid. */
const pixelOf = (grid: Grid, p: Spot): Spot => ({ x: (p.x - grid.minX) / grid.cell, y: (p.y - grid.minY) / grid.cell });

/** A rectangle of the grid's pixels: x from left up to (not including) right, and y likewise. */
interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The smallest rectangle round both. */
const union = (a: Rect, b: Rect): Rect => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });

/** A disc (when a and b are one place) or a capsule round the segment from a to b, in pixels. */
interface Stamp {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  r: number;
}
const disc = (p: Spot, r: number): Stamp => ({ ax: p.x, ay: p.y, bx: p.x, by: p.y, r });

/** A blurred density over a rectangle of the grid: 0 is none, 1 is full. Only the part round its stamps is kept, so many fields stay cheap. */
interface Field extends Rect {
  d: Float32Array;
}

/** One round of box blur along rows and then columns, in place with a scratch grid (as region-shading.ts). */
function boxBlur(grid: Float32Array, scratch: Float32Array, width: number, height: number, radius: number): void {
  if (radius <= 0) return;
  const span = 2 * radius + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const row = y * width;
    for (let x = -radius; x <= radius; x++) sum += grid[row + Math.min(Math.max(x, 0), width - 1)] as number;
    for (let x = 0; x < width; x++) {
      scratch[row + x] = sum / span;
      sum += (grid[row + Math.min(x + radius + 1, width - 1)] as number) - (grid[row + Math.max(x - radius, 0)] as number);
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += scratch[Math.min(Math.max(y, 0), height - 1) * width + x] as number;
    for (let y = 0; y < height; y++) {
      grid[y * width + x] = sum / span;
      sum += (scratch[Math.min(y + radius + 1, height - 1) * width + x] as number) - (scratch[Math.max(y - radius, 0) * width + x] as number);
    }
  }
}

/** The stamps filled in, then blurred three times (close to a Gaussian blur), or null when there are none. */
function fieldOf(grid: Grid, stamps: readonly Stamp[], blur: number): Field | null {
  if (stamps.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of stamps) {
    x0 = Math.min(x0, s.ax - s.r, s.bx - s.r);
    y0 = Math.min(y0, s.ay - s.r, s.by - s.r);
    x1 = Math.max(x1, s.ax + s.r, s.bx + s.r);
    y1 = Math.max(y1, s.ay + s.r, s.by + s.r);
  }
  // Each blur round spreads the shape by at most one radius.
  const margin = blur * 3 + 1;
  const left = Math.max(0, Math.floor(x0 - margin));
  const top = Math.max(0, Math.floor(y0 - margin));
  const right = Math.min(grid.width, Math.ceil(x1 + margin) + 1);
  const bottom = Math.min(grid.height, Math.ceil(y1 + margin) + 1);
  const w = right - left;
  const h = bottom - top;
  if (w <= 0 || h <= 0) return null;
  const d = new Float32Array(w * h);
  for (const s of stamps) {
    const dx = s.bx - s.ax;
    const dy = s.by - s.ay;
    const length2 = dx * dx + dy * dy;
    const r2 = s.r * s.r;
    const yFrom = Math.max(0, Math.floor(Math.min(s.ay, s.by) - s.r - top));
    const yTo = Math.min(h - 1, Math.ceil(Math.max(s.ay, s.by) + s.r - top));
    const xFrom = Math.max(0, Math.floor(Math.min(s.ax, s.bx) - s.r - left));
    const xTo = Math.min(w - 1, Math.ceil(Math.max(s.ax, s.bx) + s.r - left));
    for (let y = yFrom; y <= yTo; y++) {
      for (let x = xFrom; x <= xTo; x++) {
        let px = x + left - s.ax;
        let py = y + top - s.ay;
        if (length2 > 0) {
          // The nearest point of the segment.
          const t = Math.min(Math.max((px * dx + py * dy) / length2, 0), 1);
          px -= t * dx;
          py -= t * dy;
        }
        if (px * px + py * py <= r2) d[y * w + x] = 1;
      }
    }
  }
  const scratch = new Float32Array(w * h);
  for (let i = 0; i < 3; i++) boxBlur(d, scratch, w, h, blur);
  return { left, top, right, bottom, d };
}

// ---- Colour ----

type Triple = [number, number, number];

const channels = (hex: string): Triple => [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];

/** sRGB (0 to 255) to OKLab, so two courses' colours mix without going grey or dark in the middle. */
function oklabOf([r, g, b]: Triple): Triple {
  const linear = (c: number): number => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** Linear light (0 to 1, in 4096 steps) to an sRGB channel (0 to 255): a table, since the curve is the costliest part of a pixel. */
const GAMMA_STEPS = 4096;
const GAMMA = Float32Array.from({ length: GAMMA_STEPS + 1 }, (_, i) => {
  const v = i / GAMMA_STEPS;
  return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
});
const gamma = (v: number): number => GAMMA[Math.round(Math.min(Math.max(v, 0), 1) * GAMMA_STEPS)] as number;

/** Writes one pixel of the picture from an OKLab colour and a strength from 0 to 1. */
function put(pixels: Uint8ClampedArray, i: number, L: number, A: number, B: number, alpha: number): void {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  pixels[i * 4] = gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  pixels[i * 4 + 1] = gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  pixels[i * 4 + 2] = gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  pixels[i * 4 + 3] = 255 * Math.min(Math.max(alpha, 0), 1);
}

// ---- Who holds what ----

const isShared = (input: MixInput, p: MixPoint): boolean => input.sharedCourses.has(p.id);

/** Each course's own notes (those no other course holds), by course key. */
function ownByCourse(input: MixInput): Map<string, MixPoint[]> {
  const own = new Map<string, MixPoint[]>();
  for (const s of input.sections) {
    const list = own.get(s.courseKey) ?? [];
    for (const p of s.points) if (!isShared(input, p)) list.push(p);
    own.set(s.courseKey, list);
  }
  return own;
}

/** The nearest of these points to p, or null when there are none. */
function nearest(points: readonly MixPoint[], p: Spot): MixPoint | null {
  let best: MixPoint | null = null;
  let bestD = Infinity;
  for (const q of points) {
    const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** The disc a section paints at one of its notes: the usual one at an own note; at a shared note a larger one moved toward the course. */
function stampOf(grid: Grid, input: MixInput, own: ReadonlyMap<string, readonly MixPoint[]>, section: MixSection, p: MixPoint): Stamp {
  const at = pixelOf(grid, p);
  if (!isShared(input, p)) return disc(at, grid.reach);
  const r = grid.reach * SHARED_REACH;
  const q = nearest(own.get(section.courseKey) ?? [], p);
  if (q === null) return disc(at, r);
  const to = pixelOf(grid, q);
  const length = Math.hypot(to.x - at.x, to.y - at.y);
  if (length === 0) return disc(at, r);
  const move = Math.min(r * SHARED_SHIFT, length / 2);
  return disc({ x: at.x + ((to.x - at.x) / length) * move, y: at.y + ((to.y - at.y) / length) * move }, r);
}

// ---- Each course's shading on its own ----

/**
 * One course's shading. Its arrays cover only `rect`, the part of the grid round its notes, row by row, so a graph of many courses stays
 * cheap. Its strength is 0 to 1: the soft edge of what its sections cover together, less a seam between two of them. Its colour is in
 * OKLab: its sections' colours weighted by the cube of their density.
 */
interface CourseLayer {
  rect: Rect;
  alpha: Float32Array;
  L: Float32Array;
  A: Float32Array;
  B: Float32Array;
}

/** Each course's shading, from the stamps each of its sections paints. */
function courseLayers(grid: Grid, input: MixInput, stampsOf: (section: MixSection) => readonly Stamp[]): CourseLayer[] {
  const byCourse = new Map<string, MixSection[]>();
  for (const s of input.sections) byCourse.set(s.courseKey, [...(byCourse.get(s.courseKey) ?? []), s]);
  const layers: CourseLayer[] = [];
  for (const sections of byCourse.values()) {
    const fields = sections.flatMap((s) => {
      const field = fieldOf(grid, stampsOf(s), grid.blur);
      return field === null ? [] : [{ field, lab: oklabOf(channels(s.fill)) }];
    });
    const first = fields[0];
    if (first === undefined) continue;
    const rect = fields.reduce<Rect>((r, { field }) => union(r, field), first.field);
    const size = (rect.right - rect.left) * (rect.bottom - rect.top);
    const layer: CourseLayer = {
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      alpha: new Float32Array(size),
      L: new Float32Array(size),
      A: new Float32Array(size),
      B: new Float32Array(size),
    };
    const densest = new Float32Array(size);
    const second = new Float32Array(size);
    const weight = new Float32Array(size);
    const uncovered = new Float32Array(size).fill(1);
    const rw = rect.right - rect.left;
    for (const { field, lab } of fields) {
      const fw = field.right - field.left;
      for (let y = field.top; y < field.bottom; y++) {
        const from = (y - field.top) * fw - field.left;
        const to = (y - rect.top) * rw - rect.left;
        for (let x = field.left; x < field.right; x++) {
          const d = field.d[from + x] as number;
          if (d < 0.01) continue;
          const at = to + x;
          const share = d * d * d;
          layer.L[at] = (layer.L[at] as number) + share * lab[0];
          layer.A[at] = (layer.A[at] as number) + share * lab[1];
          layer.B[at] = (layer.B[at] as number) + share * lab[2];
          weight[at] = (weight[at] as number) + share;
          uncovered[at] = (uncovered[at] as number) * (1 - Math.min(d, 1));
          const strongest = densest[at] as number;
          second[at] = Math.max(second[at] as number, Math.min(strongest, d));
          densest[at] = Math.max(strongest, d);
        }
      }
    }
    for (let at = 0; at < size; at++) {
      const w = weight[at] as number;
      if (w <= 0) continue;
      layer.L[at] = (layer.L[at] as number) / w;
      layer.A[at] = (layer.A[at] as number) / w;
      layer.B[at] = (layer.B[at] as number) / w;
      const seam = 1 - SEAM_DEPTH * smooth(0.55, 0.95, (second[at] as number) / (densest[at] as number));
      layer.alpha[at] = smooth(SHOW_FROM, SHOW_FULL, 1 - (uncovered[at] as number)) * seam;
    }
    layers.push(layer);
  }
  return layers;
}

/** The stamps of a section that reaches over its shared notes (the first step of lens). */
const reachingStamps =
  (grid: Grid, input: MixInput, own: ReadonlyMap<string, readonly MixPoint[]>) =>
  (section: MixSection): Stamp[] =>
    section.points.map((p) => stampOf(grid, input, own, section, p));

// ---- Putting the courses together ----

/** The picture being made: an OKLab colour and a strength (0 to 1) for every pixel of the grid, row by row. */
interface Paint {
  L: Float32Array;
  A: Float32Array;
  B: Float32Array;
  alpha: Float32Array;
}

const paintOf = (grid: Grid): Paint => {
  const n = grid.width * grid.height;
  return { L: new Float32Array(n), A: new Float32Array(n), B: new Float32Array(n), alpha: new Float32Array(n) };
};

// The loops below go over one rectangle's pixels with two indexes: i into the grid's arrays and j into the rectangle's own.
// They are written out rather than shared through a callback, since these run for every pixel each time a dot moves.

/**
 * The courses mixed where they overlap, with no seam between two courses: each course's colour weighted by its strength squared, or
 * cubed when `power` is 3 (which keeps each course's own colour further into the overlap), and the strength of the strongest course, so
 * an overlap is never stronger than one region.
 */
function mixedPaint(grid: Grid, layers: readonly CourseLayer[], power: 2 | 3): Paint {
  const paint = paintOf(grid);
  const total = new Float32Array(paint.alpha.length);
  for (const layer of layers) {
    const { left, top, right, bottom } = layer.rect;
    for (let y = top, j = 0; y < bottom; y++) {
      for (let x = left, i = y * grid.width + left; x < right; x++, i++, j++) {
        const a = layer.alpha[j] as number;
        if (a <= 0) continue;
        const w = power === 3 ? a * a * a : a * a;
        total[i] = (total[i] as number) + w;
        paint.L[i] = (paint.L[i] as number) + w * (layer.L[j] as number);
        paint.A[i] = (paint.A[i] as number) + w * (layer.A[j] as number);
        paint.B[i] = (paint.B[i] as number) + w * (layer.B[j] as number);
        paint.alpha[i] = Math.max(paint.alpha[i] as number, a);
      }
    }
  }
  for (let i = 0; i < total.length; i++) {
    const w = total[i] as number;
    if (w <= 0) continue;
    paint.L[i] = (paint.L[i] as number) / w;
    paint.A[i] = (paint.A[i] as number) / w;
    paint.B[i] = (paint.B[i] as number) / w;
  }
  return paint;
}

/** The finished picture. */
function pictureOf(grid: Grid, paint: Paint): ShadeImage {
  const pixels = new Uint8ClampedArray(paint.alpha.length * 4);
  for (let i = 0; i < paint.alpha.length; i++) {
    const alpha = paint.alpha[i] as number;
    if (alpha > 0) put(pixels, i, paint.L[i] as number, paint.A[i] as number, paint.B[i] as number, alpha);
  }
  return { width: grid.width, height: grid.height, pixels, minX: grid.minX, minY: grid.minY, cell: grid.cell };
}

// ---- The mixes ----

/** Lens: the courses reach over their shared notes and fade into each other where they overlap, with no line and no seam between them. */
function shadeLens(input: MixInput): ShadeImage | null {
  const grid = gridOf(input);
  if (grid === null) return null;
  const layers = courseLayers(grid, input, reachingStamps(grid, input, ownByCourse(input)));
  return pictureOf(grid, mixedPaint(grid, layers, 2));
}

/** How far an arm may reach from a shared note to its course's nearest own note, as a share of the usual reach. */
const ARM_LONGEST = 4.5;
/** An arm's half width, as a share of the usual reach. */
const ARM_WIDTH = 0.75;

/**
 * Lens-bridge: as the lens, and a shared note is also joined to each of its courses whose nearest own note is close by a soft arm, so where
 * two courses share notes their regions run into each other through those notes.
 */
function shadeLensBridge(input: MixInput): ShadeImage | null {
  const grid = gridOf(input);
  if (grid === null) return null;
  const own = ownByCourse(input);
  const longest = grid.reach * ARM_LONGEST;
  const layers = courseLayers(grid, input, (s) =>
    s.points.flatMap((p) => {
      const lens = stampOf(grid, input, own, s, p);
      if (!isShared(input, p)) return [lens];
      const q = nearest(own.get(s.courseKey) ?? [], p);
      if (q === null) return [lens];
      const at = pixelOf(grid, p);
      const to = pixelOf(grid, q);
      return Math.hypot(to.x - at.x, to.y - at.y) <= longest ? [lens, { ax: at.x, ay: at.y, bx: to.x, by: to.y, r: grid.reach * ARM_WIDTH }] : [lens];
    }),
  );
  return pictureOf(grid, mixedPaint(grid, layers, 3));
}

export const mixes: readonly RegionMix[] = [
  {
    name: "lens",
    idea: "Each course's region also covers the notes it shares, and where two courses overlap their colours fade into each other, with no line or seam between them. A shared note far from the rest sits in a small patch of both colours, each colour on its own course's side.",
    shade: shadeLens,
  },
  {
    name: "lens-bridge",
    idea: "As the lens, and each shared note is also joined to each nearby course by a soft band, so two courses that share notes flow into each other through them.",
    shade: shadeLensBridge,
  },
];
