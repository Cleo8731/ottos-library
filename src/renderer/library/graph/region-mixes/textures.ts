// Silk and bands: the ground round shared notes is patterned in its courses' colours, in wide ribbons (silk) or fine diagonal stripes
// (bands), so both colours stay as they are instead of mixing.
import type { MixInput, MixPoint, RegionMix } from "../region-mix.ts";
import { shadeRegions, type ShadeImage } from "../region-shading.ts";

type Colour = [number, number, number];
type Texture = "bands" | "silk";

interface Stamp extends MixPoint {
  colours: Colour[];
  // Starting angle for notes with more than two courses.
  angle: number;
}

const TAU = 2 * Math.PI;
const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

function rgb(hex: string): Colour {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

// Each shared note contributes just once. Keep the colours in a consistent
// order across sections, even for notes listing the same courses in reverse.
function stampsOf(input: MixInput): Stamp[] {
  const notes = new Map<string, { point: MixPoint; fills: Map<string, string> }>();
  const centres = new Map<string, { x: number; y: number; count: number }>();
  for (const s of input.sections) {
    const c = centres.get(s.courseKey) ?? { x: 0, y: 0, count: 0 };
    for (const p of s.points) {
      if (input.sharedCourses.has(p.id)) {
        const note = notes.get(p.id) ?? { point: p, fills: new Map<string, string>() };
        note.fills.set(s.courseKey, s.fill);
        notes.set(p.id, note);
      } else {
        c.x += p.x;
        c.y += p.y;
        c.count++;
      }
    }
    centres.set(s.courseKey, c);
  }
  const stamps: Stamp[] = [];
  for (const { point: p, fills } of notes.values()) {
    const courses = [...input.sharedCourses.get(p.id)!].sort().map((key) => {
      const centre = centres.get(key);
      const x = centre?.count ? centre.x / centre.count - p.x : 0;
      const y = centre?.count ? centre.y / centre.count - p.y : 0;
      return { x, y, angle: Math.atan2(y, x), colour: rgb(fills.get(key) ?? input.courseFills.get(key) ?? "#888888") };
    });
    const n = courses.length;
    // For three or more, give each colour a soft sector. Rotate the set so
    // that the sectors face their own courses as closely as possible.
    let angle = 0;
    if (n > 2) {
      courses.sort((a, b) => a.angle - b.angle);
      angle = courses.reduce((sum, c, i) => sum + c.angle - i * TAU / n, 0) / n;
    }
    stamps.push({ ...p, colours: courses.map((c) => c.colour), angle });
  }
  return stamps;
}

// Insert one sample between every pair of pixel centres. Interpolate in
// premultiplied colour so the transparent edge doesn't turn black.
function finer(base: ShadeImage): ShadeImage {
  const width = base.width * 2 - 1;
  const height = base.height * 2 - 1;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const words = new Uint32Array(pixels.buffer);
  const source = new Uint32Array(base.pixels.buffer);

  function midpoint(i: number, stride: number): void {
    const a = i - stride;
    const b = i + stride;
    const sum = pixels[a + 3]! + pixels[b + 3]!;
    if (sum === 0) return;
    const f = pixels[b + 3]! / sum;
    for (let k = 0; k < 3; k++) pixels[i + k] = pixels[a + k]! * (1 - f) + pixels[b + k]! * f;
    pixels[i + 3] = sum / 2;
  }

  for (let y = 0; y < height; y += 2) {
    const row = y * width;
    for (let x = 0; x < width; x += 2) words[row + x] = source[(y * base.width + x) / 2]!;
    for (let x = 1; x < width; x += 2) midpoint((row + x) * 4, 4);
    if (y > 0) for (let x = 0; x < width; x++) midpoint((row - width + x) * 4, 4 * width);
  }
  const cell = base.cell / 2;
  return { width, height, pixels, cell, minX: base.minX + cell / 2, minY: base.minY + cell / 2 };
}

// One unit of phase takes us from one colour to the next. Coordinates are
// in units of reach. The pattern stays anchored in graph space as the frame
// changes, except for the sectors of a note with more than two courses (dx, dy).
function phase(texture: Texture, p: Stamp, x: number, y: number, dx: number, dy: number): number {
  if (p.colours.length > 2) return (Math.atan2(dy, dx) - p.angle) * p.colours.length / TAU;
  if (texture === "bands") return (x + y) * 2.05;
  return 0.65 * x + 1.1 * y + 0.33 * Math.sin(x * 1.8 - 0.6 * y) + 0.13 * Math.sin(1.5 * y + x);
}

function paint(input: MixInput, texture: Texture): ShadeImage | null {
  // Keep the usual section seams. A shared note is in all its clouds, and
  // we'll replace the seam locally with the colours of its actual sections.
  const base = shadeRegions(input.sections.map((s) => ({ points: s.points, color: s.fill })), input);
  if (!base || !input.sharedCourses.size) return base;
  const stamps = stampsOf(input);
  if (!stamps.length) return base;
  const fine = texture === "bands";
  const out = fine ? finer(base) : base;
  const { minX, minY, cell, width, height, pixels } = out;
  const radius = Math.max(input.reach + input.blur, 3 * cell);
  const scale = Math.max(input.reach, (fine ? 7 : 4) * cell);
  const slope = texture === "silk" ? 1.12 : 1.58;
  const patches = stamps.map((p) => {
    const span = Math.max(...p.colours[0]!.map((c, i) => Math.abs(c - p.colours[1]![i]!)));
    // Reduce the contrast of very different colours in a fine pattern.
    // Give similar colours a small difference in opacity instead.
    const contrast = p.colours.length > 2 ? 1 : Math.min(1, (fine ? 88 : 144) / span);
    const lift = p.colours.length > 2 ? 0 : Math.min(17, Math.max(0, (99 - span) * 0.4));
    return {
      p, contrast, lift,
      left: Math.max(0, Math.floor((p.x - radius - minX) / cell)),
      right: Math.min(width, Math.ceil((p.x + radius - minX) / cell)),
    };
  });

  // A single row of scratch space even for a large picture.
  const density = new Float32Array(width);
  const ink = new Float32Array(width * 5); // Weighted R, G, B, alpha and total weight.
  for (let row = 0; row < height; row++) {
    const y = minY + (row + 0.5) * cell;
    let left = width;
    let right = 0;
    for (const patch of patches) {
      const p = patch.p;
      const dy = y - p.y;
      if (Math.abs(dy) >= radius) continue;
      left = Math.min(left, patch.left);
      right = Math.max(right, patch.right);
      for (let col = patch.left; col < patch.right; col++) {
        const x = minX + (col + 0.5) * cell;
        const dx = x - p.x;
        const q = 1 - (dx * dx + dy * dy) / (radius * radius);
        if (q <= 0.24) continue; // Less than 0.004 after the fourth power.
        const mask = q * q * q * q;
        density[col] = density[col]! + mask;
        const t = phase(texture, p, x / scale, y / scale, dx / scale, dy / scale);
        const start = Math.floor(t);
        const n = p.colours.length;
        const index = n === 2 ? start & 1 : ((start % n) + n) % n;
        const f = 0.5 + patch.contrast * (smooth((t - start - 0.5) * slope + 0.5) - 0.5);
        const a = p.colours[index]!;
        const b = p.colours[index + 1] ?? p.colours[0]!;
        // Ease back immediately under a note so its ring stays legible.
        const strength = 219 + (index === 0 ? 1 - 2 * f : 2 * f - 1) * patch.lift - 34 * mask * mask * mask * mask;
        const i = col * 5;
        ink[i] = ink[i]! + mask * (a[0] + (b[0] - a[0]) * f);
        ink[i + 1] = ink[i + 1]! + mask * (a[1] + (b[1] - a[1]) * f);
        ink[i + 2] = ink[i + 2]! + mask * (a[2] + (b[2] - a[2]) * f);
        ink[i + 3] = ink[i + 3]! + strength * mask;
        ink[i + 4] = ink[i + 4]! + mask;
      }
    }

    // Cross-fade into a single wash, so piling up notes can't darken it.
    for (let col = left; col < right; col++) {
      const d = density[col]!;
      if (d < 0.018) continue;
      const i = col * 5;
      const w = ink[i + 4]!;
      const dst = (row * width + col) * 4;
      const coverage = smooth(d / 0.68);
      const ownAlpha = pixels[dst + 3]! * (1 - coverage);
      const sharedAlpha = ink[i + 3]! / w * coverage;
      const alpha = ownAlpha + sharedAlpha;
      if (alpha < 0.5) continue;
      const ratio = sharedAlpha / w;
      for (let j = 0; j < 3; j++) pixels[dst + j] = (pixels[dst + j]! * ownAlpha + ink[i + j]! * ratio) / alpha;
      // Reserve contrast for light lettering over another course's fill.
      pixels[dst + 3] = input.dark ? Math.min(alpha, 255 - 35 * smooth(d / 0.25)) : alpha;
    }
    density.fill(0, left, right);
    ink.fill(0, left * 5, right * 5);
  }
  return out;
}

function mix(texture: Texture, idea: string): RegionMix {
  return { name: texture, idea, shade: (input) => paint(input, texture) };
}

export const mixes: readonly RegionMix[] = [
  mix("bands", "Fine diagonal stripes alternate the section colours across a group of shared notes."),
  mix("silk", "Wide, gently curving ribbons of both colours run through the shared notes."),
];
