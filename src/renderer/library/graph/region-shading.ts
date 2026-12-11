// The soft colour behind each region of the graph (M36.2), as a small picture of the whole graph's area: one pixel
// is a square of graph units (a "cell"), and the canvas stretches the picture over the graph with smoothing.
//
// The idea is an earlier study app's (`components/graph-canvas.ts`, "splat" regions): paint a disc at every note,
// blur, and draw the result faintly under the dots. Changed:
//  - Each region is blurred on its own and the regions are mixed afterwards. That app painted every cluster into one
//    picture, so two neighbouring clusters blurred into one patch of mixed colour. Here each pixel takes the colour of
//    the region that is strongest there, and where two regions are about equally strong, a thin lighter seam is left,
//    so neighbours stay two shapes.
//  - A pixel's strength is how much of it the regions cover together, so a note in two regions does not make a patch
//    darker than the rest.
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

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};

const channels = (hex: string): [number, number, number] => [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];

/** One round of box blur over a width by height grid, along rows and then along columns, in place with a scratch grid. */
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

/** The picture of the regions, or null when there is nothing to shade. */
export function shadeRegions(regions: readonly ShadedRegion[], options: ShadeOptions): ShadeImage | null {
  const shaded = regions.filter((r) => r.points.length > 0);
  if (shaded.length === 0) return null;
  const pad = options.reach + options.blur * 2;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of shaded) {
    for (const p of r.points) {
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

  // What each pixel has seen: the colour of its strongest region, how strong that is and the next strongest, and how much is covered.
  const first = new Float32Array(width * height);
  const second = new Float32Array(width * height);
  const uncovered = new Float32Array(width * height).fill(1);
  const red = new Float32Array(width * height);
  const green = new Float32Array(width * height);
  const blue = new Float32Array(width * height);
  const weight = new Float32Array(width * height);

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
    const margin = Math.ceil(reachPixels + blurPixels * 3 + 1);
    const left = Math.max(0, Math.floor(x0) - margin);
    const top = Math.max(0, Math.floor(y0) - margin);
    const w = Math.min(width, Math.ceil(x1) + margin + 1) - left;
    const h = Math.min(height, Math.ceil(y1) + margin + 1) - top;
    const grid = new Float32Array(w * h);
    const scratch = new Float32Array(w * h);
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
    for (let i = 0; i < 3; i++) boxBlur(grid, scratch, w, h, blurPixels);

    const [r, g, b] = channels(region.color);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = grid[y * w + x] as number;
        if (d < 0.01) continue;
        const at = (y + top) * width + (x + left);
        // Strengthening the strongest region's say keeps a seam where two meet and a pure colour inside each.
        const share = d * d * d;
        red[at] = (red[at] as number) + share * r;
        green[at] = (green[at] as number) + share * g;
        blue[at] = (blue[at] as number) + share * b;
        weight[at] = (weight[at] as number) + share;
        uncovered[at] = (uncovered[at] as number) * (1 - Math.min(d, 1));
        if (d > (first[at] as number)) {
          second[at] = first[at] as number;
          first[at] = d;
        } else if (d > (second[at] as number)) {
          second[at] = d;
        }
      }
    }
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const w = weight[i] as number;
    if (w <= 0) continue;
    const strongest = first[i] as number;
    const seam = 1 - SEAM_DEPTH * smooth(0.55, 0.95, (second[i] as number) / strongest);
    const cover = 1 - (uncovered[i] as number);
    pixels[i * 4] = (red[i] as number) / w;
    pixels[i * 4 + 1] = (green[i] as number) / w;
    pixels[i * 4 + 2] = (blue[i] as number) / w;
    pixels[i * 4 + 3] = 255 * smooth(SHOW_FROM, SHOW_FULL, cover) * seam;
  }
  return { width, height, pixels, minX, minY, cell };
}
