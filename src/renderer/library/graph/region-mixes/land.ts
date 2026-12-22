// Common land and stripes: the notes that the same courses share are ground of their own, set beside each section's ground with the
// usual thin seam, in the even mix of the courses' colours (common land) or striped in each of them (stripes), as a map stripes land that
// two countries hold together.
//
// The clouds are made as region-shading.ts makes them: a disc at each note, three rounds of box blur, a soft edge, and a thin lighter
// seam where two regions meet. A shared note's disc is a little larger than another note's, so a shared note that the layout leaves alone
// between two courses gets a small island of colour of its own instead of a faint smudge.
import type { MixInput, MixSection, RegionMix } from "../region-mix.ts";
import type { ShadeImage } from "../region-shading.ts";

/** Where a region starts to show and where it is at full strength, as shares of its blurred density (as region-shading.ts). */
const SHOW_FROM = 0.16;
const SHOW_FULL = 0.5;
/** How much colour a seam between two equally strong regions takes away (as region-shading.ts). */
const SEAM_DEPTH = 0.55;
/** How much larger a shared note's disc is than another note's: a lone shared note's island then reaches full strength. */
const SHARED_REACH = 1.3;
const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};
const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);
const rgbOf = (hex: string): [number, number, number] => [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];

// ---- Colour in OKLab (Björn Ottosson, 2020), where an even mix of two colours looks half way between them ----

type Lab = [number, number, number];
const toLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number): number => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055);
function labOf([r8, g8, b8]: readonly number[]): Lab {
  const r = toLinear(r8 as number);
  const g = toLinear(g8 as number);
  const b = toLinear(b8 as number);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function rgbOfLab([L, A, B]: Lab): [number, number, number] {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * The even mix of several colours, in OKLab. Two hues near each other (a blue and a violet) mix to a clean hue between them, with
 * their colourfulness kept; two hues far apart (a blue and an orange) have no clean colour between them, so their mix stays muted
 * rather than turning into a third course's hue.
 */
function mixOf(colors: readonly (readonly number[])[]): [number, number, number] {
  const labs = colors.map(labOf);
  const n = labs.length;
  const mean: Lab = [labs.reduce((s, c) => s + c[0], 0) / n, labs.reduce((s, c) => s + c[1], 0) / n, labs.reduce((s, c) => s + c[2], 0) / n];
  const chroma = Math.hypot(mean[1], mean[2]);
  const meanChroma = labs.reduce((s, c) => s + Math.hypot(c[1], c[2]), 0) / n;
  if (chroma < 1e-6) return rgbOfLab(mean);
  // How alike the hues are: 1 when they are the same, 0 when they are a right angle or more apart.
  const alike = clamp01((chroma / Math.max(meanChroma, 1e-6)) * 2 - 1);
  const scale = (chroma + (meanChroma - chroma) * alike) / chroma;
  return rgbOfLab([mean[0], mean[1] * scale, mean[2] * scale]);
}

// ---- The picture and the clouds ----

/** The picture's place over the graph and its pixel sizes, chosen as region-shading.ts chooses them. */
interface Frame {
  minX: number;
  minY: number;
  cell: number;
  width: number;
  height: number;
  blurPx: number;
}

function frameOf(input: MixInput): Frame | null {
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
  const pad = input.reach * SHARED_REACH + input.blur * 2;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  const cell = Math.max((maxX - minX) / input.maxSide, (maxY - minY) / input.maxSide, input.blur / 6);
  return {
    minX,
    minY,
    cell,
    width: Math.max(1, Math.ceil((maxX - minX) / cell)),
    height: Math.max(1, Math.ceil((maxY - minY) / cell)),
    blurPx: Math.max(1, Math.round(input.blur / cell / 1.7)),
  };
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

/** A disc at a note: its place and radius, in graph units. */
interface Disc {
  x: number;
  y: number;
  r: number;
}

/** A blurred density over a window of the frame: `left` and `top` are the window's place in the frame, in pixels. */
interface Patch {
  data: Float32Array;
  left: number;
  top: number;
  w: number;
  h: number;
}

/** The blurred density of these discs, in a window just large enough to hold it (so a graph of many regions stays cheap). */
function patchOf(f: Frame, discs: readonly Disc[]): Patch {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let rMax = 0;
  for (const d of discs) {
    x0 = Math.min(x0, (d.x - f.minX) / f.cell);
    y0 = Math.min(y0, (d.y - f.minY) / f.cell);
    x1 = Math.max(x1, (d.x - f.minX) / f.cell);
    y1 = Math.max(y1, (d.y - f.minY) / f.cell);
    rMax = Math.max(rMax, d.r / f.cell);
  }
  const margin = rMax + f.blurPx * 3;
  const left = Math.max(0, Math.ceil(x0 - margin));
  const top = Math.max(0, Math.ceil(y0 - margin));
  const w = Math.max(1, Math.min(f.width, Math.floor(x1 + margin) + 1) - left);
  const h = Math.max(1, Math.min(f.height, Math.floor(y1 + margin) + 1) - top);
  const data = new Float32Array(w * h);
  for (const d of discs) {
    const cx = (d.x - f.minX) / f.cell - left;
    const cy = (d.y - f.minY) / f.cell - top;
    const r = Math.max(1, d.r / f.cell);
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) data[y * w + x] = 1;
      }
    }
  }
  const scratch = new Float32Array(w * h);
  for (let i = 0; i < 3; i++) boxBlur(data, scratch, w, h, f.blurPx);
  return { data, left, top, w, h };
}

/** The discs of these notes: a shared note's is a little larger. */
function discsOf(input: MixInput, points: MixSection["points"]): Disc[] {
  return points.map((p) => ({ x: p.x, y: p.y, r: input.sharedCourses.has(p.id) ? input.reach * SHARED_REACH : input.reach }));
}

/** Regions put together, at each pixel: the strength (0 to 1, before the user's "Shading strength"), the colour and the strongest density. */
interface Fields {
  alpha: Float32Array;
  red: Float32Array;
  green: Float32Array;
  blue: Float32Array;
  density: Float32Array;
  /** The box of pixels the clouds reach, from (left, top) up to but not including (right, bottom); nothing outside it is shaded. */
  box: { left: number; top: number; right: number; bottom: number };
}

/**
 * Regions put together as region-shading.ts puts them: each pixel takes the colour of the strongest region, a thin lighter seam
 * is left where two are about equally strong, and the strength is how much the regions cover together. For each region listed in
 * `keep`, it also gives that region's share of the colour at each pixel.
 */
function seamedFields(frame: Frame, regions: readonly { discs: readonly Disc[]; color: readonly number[] }[], keep: readonly number[] = []): Fields & { shares: Map<number, Float32Array> } {
  const size = frame.width * frame.height;
  const first = new Float32Array(size);
  const second = new Float32Array(size);
  const uncovered = new Float32Array(size).fill(1);
  const red = new Float32Array(size);
  const green = new Float32Array(size);
  const blue = new Float32Array(size);
  const weight = new Float32Array(size);
  const shares = new Map(keep.map((k) => [k, new Float32Array(size)]));
  const box = { left: frame.width, top: frame.height, right: 0, bottom: 0 };
  regions.forEach((region, index) => {
    if (region.discs.length === 0) return;
    const patch = patchOf(frame, region.discs);
    box.left = Math.min(box.left, patch.left);
    box.top = Math.min(box.top, patch.top);
    box.right = Math.max(box.right, patch.left + patch.w);
    box.bottom = Math.max(box.bottom, patch.top + patch.h);
    const [r, g, b] = region.color as [number, number, number];
    const kept = shares.get(index);
    for (let y = 0; y < patch.h; y++) {
      for (let x = 0; x < patch.w; x++) {
        const d = patch.data[y * patch.w + x] as number;
        if (d < 0.01) continue;
        const at = (y + patch.top) * frame.width + (x + patch.left);
        const share = d * d * d;
        if (kept !== undefined) kept[at] = share;
        red[at] = (red[at] as number) + share * r;
        green[at] = (green[at] as number) + share * g;
        blue[at] = (blue[at] as number) + share * b;
        weight[at] = (weight[at] as number) + share;
        const strongest = first[at] as number;
        uncovered[at] = (uncovered[at] as number) * (1 - Math.min(d, 1));
        second[at] = Math.max(second[at] as number, Math.min(strongest, d));
        first[at] = Math.max(strongest, d);
      }
    }
  });
  // The arrays are reused for the result: `uncovered` becomes the strength, the colour sums become colours. Outside the box the
  // clouds reach, nothing is shaded.
  if (box.right <= box.left || box.bottom <= box.top) {
    uncovered.fill(0);
    box.left = box.top = box.right = box.bottom = 0;
  }
  uncovered.fill(0, 0, box.top * frame.width);
  uncovered.fill(0, box.bottom * frame.width);
  for (let y = box.top; y < box.bottom; y++) {
    uncovered.fill(0, y * frame.width, y * frame.width + box.left);
    uncovered.fill(0, y * frame.width + box.right, (y + 1) * frame.width);
  }
  const kept = [...shares.values()];
  for (let y = box.top; y < box.bottom; y++) {
    for (let i = y * frame.width + box.left; i < y * frame.width + box.right; i++) {
      const w = weight[i] as number;
      if (w <= 0) {
        uncovered[i] = 0;
        continue;
      }
      for (let k = 0; k < kept.length; k++) (kept[k] as Float32Array)[i] = ((kept[k] as Float32Array)[i] as number) / w;
      const seam = 1 - SEAM_DEPTH * smooth(0.55, 0.95, (second[i] as number) / (first[i] as number));
      uncovered[i] = smooth(SHOW_FROM, SHOW_FULL, 1 - (uncovered[i] as number)) * seam;
      red[i] = (red[i] as number) / w;
      green[i] = (green[i] as number) / w;
      blue[i] = (blue[i] as number) / w;
    }
  }
  return { alpha: uncovered, red, green, blue, density: first, box, shares };
}

function imageOf(frame: Frame, fields: Fields): ShadeImage {
  const size = frame.width * frame.height;
  const pixels = new Uint8ClampedArray(size * 4);
  const { box } = fields;
  for (let y = box.top; y < box.bottom; y++) {
    for (let i = y * frame.width + box.left; i < y * frame.width + box.right; i++) {
      const a = fields.alpha[i] as number;
      if (a <= 0) continue;
      pixels[i * 4] = fields.red[i] as number;
      pixels[i * 4 + 1] = fields.green[i] as number;
      pixels[i * 4 + 2] = fields.blue[i] as number;
      pixels[i * 4 + 3] = 255 * a;
    }
  }
  return { width: frame.width, height: frame.height, pixels, minX: frame.minX, minY: frame.minY, cell: frame.cell };
}

/** A smooth sample of a picture's array between four of its pixels, with their weights (which add up to 1). */
function sample(arr: Float32Array, i00: number, i10: number, i01: number, i11: number, w00: number, w10: number, w01: number, w11: number): number {
  return (arr[i00] as number) * w00 + (arr[i10] as number) * w10 + (arr[i01] as number) * w01 + (arr[i11] as number) * w11;
}

// ---- The looks of shared ground ----

/** The stripes' period and how much of it each change of colour takes, in graph units, and their angle (a map's hatching runs at 45 degrees). */
const STRIPE_PERIOD = 16;
const STRIPE_EDGE = 3.5;
const STRIPE_ANGLE = Math.PI / 4;
/** The finest a stripe may be drawn, in pixels of the picture, before it is faded towards an even mix so it does not shimmer. */
const STRIPE_MIN_PIXELS = 4;
/** How many times finer than the usual picture the striped one may be (a guard on its cost): the sample library (342 notes) needs 2. */
const STRIPE_MAX_SCALE = 2;

/** How strongly stripes show in a picture whose pixel is `cell` graph units: stripes too fine for it fade towards an even mix. */
function stripeContrast(cell: number): number {
  return clamp01((STRIPE_PERIOD / cell - STRIPE_MIN_PIXELS * 0.6) / (STRIPE_MIN_PIXELS * 0.4));
}

const STRIPE_COS = Math.cos(STRIPE_ANGLE);
const STRIPE_SIN = Math.sin(STRIPE_ANGLE);

/**
 * The colour of the stripes at (x, y), in graph units, written into `out`: each of the `count` colours has a band of every period, as
 * wide as its share in `shares` (the shares add up to 1).
 */
function stripeAt(out: Float64Array, count: number, shares: Float64Array, colors: readonly (Float64Array | readonly number[])[], x: number, y: number, contrast: number): void {
  const edge = STRIPE_EDGE / STRIPE_PERIOD;
  const phase = (x * STRIPE_COS + y * STRIPE_SIN) / STRIPE_PERIOD;
  const u = phase - Math.floor(phase);
  let r = 0;
  let g = 0;
  let b = 0;
  let total = 0;
  let start = 0;
  for (let k = 0; k < count; k++) {
    const share = shares[k] as number;
    // How far this place lies inside the band [start, start + share), round the period, in shares of the period.
    let off = Math.abs(u - (start + share / 2));
    off = Math.min(off, 1 - off);
    const weight = share + (smooth(-edge / 2, edge / 2, share / 2 - off) - share) * contrast;
    const c = colors[k] as readonly number[];
    r += weight * (c[0] as number);
    g += weight * (c[1] as number);
    b += weight * (c[2] as number);
    total += weight;
    start += share;
  }
  out[0] = r / total;
  out[1] = g / total;
  out[2] = b / total;
}

/** How many times finer than the usual picture the striped picture is, so a stripe spans at least STRIPE_MIN_PIXELS pixels. */
function stripeScale(frame: Frame): number {
  return Math.min(STRIPE_MAX_SCALE, Math.max(1, Math.ceil((STRIPE_MIN_PIXELS * frame.cell) / STRIPE_PERIOD)));
}

/** The regions of the land mixes: each section round the notes only it holds, then one region for the notes each set of courses shares. */
function landRegions(input: MixInput): { regions: { discs: Disc[]; color: readonly number[] }[]; commons: { index: number; colors: [number, number, number][] }[] } {
  const regions: { discs: Disc[]; color: readonly number[] }[] = [];
  for (const s of input.sections) {
    const own = s.points.filter((p) => !input.sharedCourses.has(p.id));
    regions.push({ discs: discsOf(input, own), color: rgbOf(s.fill) });
  }
  const groups = new Map<string, Map<string, MixSection["points"][number]>>();
  for (const s of input.sections) {
    for (const p of s.points) {
      const courses = input.sharedCourses.get(p.id);
      if (courses === undefined) continue;
      const key = [...courses].sort().join("|");
      const group = groups.get(key) ?? new Map();
      group.set(p.id, p);
      groups.set(key, group);
    }
  }
  const commons: { index: number; colors: [number, number, number][] }[] = [];
  for (const [key, points] of groups) {
    const colors = key.split("|").map((k) => rgbOf(input.courseFills.get(k) ?? "#888888"));
    commons.push({ index: regions.length, colors });
    regions.push({ discs: discsOf(input, [...points.values()]), color: mixOf(colors) });
  }
  return { regions, commons };
}

/**
 * The shared notes as ground of their own: each section is shaded round the notes only it holds, and the notes that the
 * same courses share make one more region, in the even mix of those courses' colours. The regions meet with the usual seams.
 */
function commonLand(input: MixInput): ShadeImage | null {
  const frame = frameOf(input);
  if (frame === null) return null;
  return imageOf(frame, seamedFields(frame, landRegions(input).regions));
}

/**
 * Common land, striped: the regions as in common land, but the ground that courses share is striped in each course's own colour
 * instead of their mix. The picture is finer than the usual one, so the stripes stay sharp.
 */
function stripedLand(input: MixInput): ShadeImage | null {
  const frame = frameOf(input);
  if (frame === null) return null;
  const { regions, commons } = landRegions(input);
  const fields = seamedFields(frame, regions, commons.map((c) => c.index));
  const size = frame.width * frame.height;
  // Colours and shares are multiplied by the density, so they can be taken between pixels even at a cloud's faint rim.
  // `common` marks the pixels where some common region has a share, so the others skip the stripes.
  const kept = [...fields.shares.values()];
  const common = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const d = fields.density[i] as number;
    if (d <= 0) continue;
    fields.red[i] = (fields.red[i] as number) * d;
    fields.green[i] = (fields.green[i] as number) * d;
    fields.blue[i] = (fields.blue[i] as number) * d;
    for (let k = 0; k < kept.length; k++) {
      const share = (kept[k] as Float32Array)[i] as number;
      if (share <= 0) continue;
      (kept[k] as Float32Array)[i] = share * d;
      common[i] = 1;
    }
  }
  const scale = commons.length > 0 ? stripeScale(frame) : 1;
  const width = frame.width * scale;
  const height = frame.height * scale;
  const cell = frame.cell / scale;
  const contrast = stripeContrast(cell);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const striped = new Float64Array(3);
  const shareList = commons.map((c) => ({ share: fields.shares.get(c.index) as Float32Array, colors: c.colors, flat: regions[c.index]?.color as readonly number[], even: new Float64Array(c.colors.length).fill(1 / c.colors.length) }));
  const fw = frame.width;
  const fh = frame.height;
  for (let oy = 0; oy < height; oy++) {
    const v = Math.min(Math.max((oy + 0.5) / scale - 0.5, 0), fh - 1);
    const iy = Math.max(0, Math.min(Math.floor(v), fh - 2));
    const fv = fh === 1 ? 0 : v - iy;
    const gy = frame.minY + (oy + 0.5) * cell;
    for (let ox = 0; ox < width; ox++) {
      const u = Math.min(Math.max((ox + 0.5) / scale - 0.5, 0), fw - 1);
      const ix = Math.max(0, Math.min(Math.floor(u), fw - 2));
      const fu = fw === 1 ? 0 : u - ix;
      const i00 = iy * fw + ix;
      const i10 = fw === 1 ? i00 : i00 + 1;
      const i01 = fh === 1 ? i00 : i00 + fw;
      const i11 = fh === 1 ? i10 : i10 + fw;
      const w00 = (1 - fu) * (1 - fv);
      const w10 = fu * (1 - fv);
      const w01 = (1 - fu) * fv;
      const w11 = fu * fv;
      const a = sample(fields.alpha, i00, i10, i01, i11, w00, w10, w01, w11);
      if (a <= 0) continue;
      const d = sample(fields.density, i00, i10, i01, i11, w00, w10, w01, w11);
      let r = sample(fields.red, i00, i10, i01, i11, w00, w10, w01, w11) / d;
      let g = sample(fields.green, i00, i10, i01, i11, w00, w10, w01, w11) / d;
      let b = sample(fields.blue, i00, i10, i01, i11, w00, w10, w01, w11) / d;
      // Each common region's flat mix is swapped for its stripes, in proportion to its share of the colour here.
      const gx = frame.minX + (ox + 0.5) * cell;
      const anyCommon = (common[i00] as number) | (common[i10] as number) | (common[i01] as number) | (common[i11] as number);
      for (let k = 0; anyCommon !== 0 && k < shareList.length; k++) {
        const c = shareList[k] as (typeof shareList)[number];
        const share = sample(c.share, i00, i10, i01, i11, w00, w10, w01, w11) / d;
        if (share <= 1e-4) continue;
        stripeAt(striped, c.colors.length, c.even, c.colors, gx, gy, contrast);
        r += share * ((striped[0] as number) - (c.flat[0] as number));
        g += share * ((striped[1] as number) - (c.flat[1] as number));
        b += share * ((striped[2] as number) - (c.flat[2] as number));
      }
      const o = (oy * width + ox) * 4;
      pixels[o] = r;
      pixels[o + 1] = g;
      pixels[o + 2] = b;
      pixels[o + 3] = 255 * a;
    }
  }
  return { width, height, pixels, minX: frame.minX, minY: frame.minY, cell };
}

export const mixes: readonly RegionMix[] = [
  {
    name: "common-land",
    idea: "The shared notes become a territory of their own, in the even mix of their courses' colours, set beside each course's own ground with the usual thin seam, as a map shows land two neighbours hold in common. Look at the mixed colour: clean for two near colours (blue and pink make violet), muted for two far ones (blue and orange make a grey).",
    shade: commonLand,
  },
  {
    name: "stripes",
    idea: "Common land, striped: the shared notes are a territory of their own, set beside each course's own ground with the usual thin seam, and striped in each course's own colour instead of their mix. Look for the clear border round the shared ground and the stripes inside it, which stay clean for any two colours.",
    shade: stripedLand,
  },
];
