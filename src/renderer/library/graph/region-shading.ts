// The soft colour behind each region of the graph (M36.2), as a small picture of the whole graph's area: one pixel
// is a square of graph units (a "cell"), and the canvas stretches the picture over the graph with smoothing.
//
// Paint a disc at each note and blur each region on its own (an earlier study app's "splat" regions), so two neighbouring regions stay
// two clouds rather than one patch. Each pixel takes the colour of the strongest region, and a thin lighter seam is left where two are
// about equally strong. Its strength is how much the regions cover together. The notes that several courses share are coloured over this
// picture (region-crossfade.ts).
// This file draws nothing itself: it returns pixels, so a test (or the canvas) can use them.

export interface ShadedRegion {
  /** Where the region's notes are, in graph units. */
  points: readonly { x: number; y: number }[];
  /** The region's colour, #rrggbb. */
  color: string;
}

export interface ShadeOptions {
  /** How far round a note its region reaches before blurring, in graph units. */
  reach: number;
  /** How far the edge is softened, in graph units. */
  blur: number;
  /** The longest side of the picture, in pixels. */
  maxSide: number;
  /** More places the picture must have room round, though no region here holds them: notes that are coloured over it afterwards. */
  roomFor?: readonly { x: number; y: number }[];
}

export interface ShadeImage {
  width: number;
  height: number;
  /** RGBA, row by row. The alpha is the shading's full strength; the caller scales it. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
  /** The graph position of the picture's top left corner, and the size of one pixel. */
  minX: number;
  minY: number;
  cell: number;
}

/** Where a region starts to show and where it is at full strength, as shares of its blurred density. */
const SHOW_FROM = 0.16;
const SHOW_FULL = 0.5;
/** How much of the colour is taken away along a seam between two equally strong regions. */
const SEAM_DEPTH = 0.55;

export const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** A colour's red, green and blue, 0 to 255, from #rrggbb. */
export const channels = (hex: string): [number, number, number] => [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];

/**
 * One round of box blur over a width by height grid, along rows and then along columns, in place with a scratch grid. Both passes read
 * the grid row by row, as it lies in memory: this runs three times for every region each time a dot moves.
 */
function boxBlur(grid: Float32Array, scratch: Float32Array, sums: Float64Array, width: number, height: number, radius: number): void {
  const span = 2 * radius + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const row = y * width;
    const last = row + width - 1;
    for (let x = -radius; x <= radius; x++) sum += grid[Math.min(Math.max(row + x, row), last)] as number;
    for (let at = row; at <= last; at++) {
      scratch[at] = sum / span;
      sum += (grid[Math.min(at + radius + 1, last)] as number) - (grid[Math.max(at - radius, row)] as number);
    }
  }
  // Each column keeps its own running sum, and all of them move down a row together.
  sums.fill(0, 0, width);
  for (let y = -radius; y <= radius; y++) {
    const row = Math.min(Math.max(y, 0), height - 1) * width;
    for (let x = 0; x < width; x++) sums[x] = (sums[x] as number) + (scratch[row + x] as number);
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const enters = Math.min(y + radius + 1, height - 1) * width;
    const leaves = Math.max(y - radius, 0) * width;
    for (let x = 0; x < width; x++) {
      const sum = sums[x] as number;
      grid[row + x] = sum / span;
      sums[x] = sum + ((scratch[enters + x] as number) - (scratch[leaves + x] as number));
    }
  }
}

/** The picture of the regions, or null when there is nothing to shade. */
export function shadeRegions(regions: readonly ShadedRegion[], options: ShadeOptions): ShadeImage | null {
  const shaded = regions.filter((r) => r.points.length > 0);
  if (shaded.length === 0) return null;
  const pad = options.reach + options.blur * 2;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const points of [...shaded.map((r) => r.points), options.roomFor ?? []]) {
    for (const p of points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  // One pixel is never smaller than the blur, so the blur is at least one pixel wide.
  const cell = Math.max((maxX - minX) / options.maxSide, (maxY - minY) / options.maxSide, options.blur / 6);
  const width = Math.max(1, Math.ceil((maxX - minX) / cell));
  const height = Math.max(1, Math.ceil((maxY - minY) / cell));
  const blurPixels = Math.max(1, Math.round(options.blur / cell / 1.7));
  const reachPixels = Math.max(1, options.reach / cell);

  // The strongest density at each pixel, the runner-up (for the seams), and the share no region covers.
  const first = new Float32Array(width * height);
  const second = new Float32Array(width * height);
  const uncovered = new Float32Array(width * height).fill(1);
  const red = new Float32Array(width * height);
  const green = new Float32Array(width * height);
  const blue = new Float32Array(width * height);
  const weight = new Float32Array(width * height);
  // One region's own picture, blurred; no region's is larger than the whole, so all of them take turns in the same arrays.
  const grid = new Float32Array(width * height);
  const scratch = new Float32Array(width * height);
  const sums = new Float64Array(width);

  for (const region of shaded) {
    // The region's own picture is only as large as the region and its edge, so a graph of many regions stays cheap.
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of region.points) {
      x0 = Math.min(x0, (p.x - minX) / cell);
      y0 = Math.min(y0, (p.y - minY) / cell);
      x1 = Math.max(x1, (p.x - minX) / cell);
      y1 = Math.max(y1, (p.y - minY) / cell);
    }
    // Each blur round spreads a disc by at most one radius. Only pixel centres inside that reach need a grid cell.
    const margin = reachPixels + blurPixels * 3;
    const left = Math.max(0, Math.ceil(x0 - margin));
    const top = Math.max(0, Math.ceil(y0 - margin));
    const w = Math.min(width, Math.floor(x1 + margin) + 1) - left;
    const h = Math.min(height, Math.floor(y1 + margin) + 1) - top;
    grid.fill(0, 0, w * h);
    for (const p of region.points) {
      const cx = (p.x - minX) / cell - left;
      const cy = (p.y - minY) / cell - top;
      const r2 = reachPixels * reachPixels;
      for (let y = Math.max(0, Math.floor(cy - reachPixels)); y <= Math.min(h - 1, Math.ceil(cy + reachPixels)); y++) {
        for (let x = Math.max(0, Math.floor(cx - reachPixels)); x <= Math.min(w - 1, Math.ceil(cx + reachPixels)); x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) grid[y * w + x] = 1;
        }
      }
    }
    // Three rounds of box blur come close to a Gaussian blur.
    for (let i = 0; i < 3; i++) boxBlur(grid, scratch, sums, w, h, blurPixels);

    const [r, g, b] = channels(region.color);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = grid[y * w + x] as number;
        if (d < 0.01) continue;
        const at = (y + top) * width + (x + left);
        const share = d * d * d;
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
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const w = weight[i] as number;
    if (w <= 0) continue;
    const seam = 1 - SEAM_DEPTH * smooth(0.55, 0.95, (second[i] as number) / (first[i] as number));
    const cover = 1 - (uncovered[i] as number);
    pixels[i * 4] = (red[i] as number) / w;
    pixels[i * 4 + 1] = (green[i] as number) / w;
    pixels[i * 4 + 2] = (blue[i] as number) / w;
    pixels[i * 4 + 3] = 255 * smooth(SHOW_FROM, SHOW_FULL, cover) * seam;
  }
  return { width, height, pixels, minX, minY, cell };
}
