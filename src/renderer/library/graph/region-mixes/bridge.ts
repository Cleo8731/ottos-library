// Bridge: at a shared note, each of its courses' colours reaches out towards that course's nearby notes, so the two regions run into each
// other through the notes they share. The ground and the last step are crossfade's (region-crossfade.ts).
import { groundOf, layWash, pixelsRound, type Ground, type Side, type Wash } from "../region-crossfade.ts";
import type { MixInput, MixPoint, RegionMix } from "../region-mix.ts";
import type { ShadeImage } from "../region-shading.ts";

/** The colour one course adds at the shared notes: its density in the first of each pixel's four numbers, and the pixels it touched. */
interface Reach {
  field: Float32Array;
  touched: number[];
}

/** Adds a soft disc, moved (dx, dy) pixels from the note. */
function addDisc(ground: Ground, { field, touched }: Reach, p: MixPoint, scale: number, dx = 0, dy = 0, strength = 1): void {
  const { image } = ground;
  const size = ground.radius * scale;
  const cx = (p.x - image.minX) / image.cell - 0.5 + dx;
  const cy = (p.y - image.minY) / image.cell - 0.5 + dy;
  const { left, right, top, bottom } = pixelsRound(image, cx, cy, size);
  for (let y = top; y < bottom; y++) {
    const v = (y - cy) / size;
    for (let x = left; x < right; x++) {
      const u = (x - cx) / size;
      const near = 1 - u * u - v * v;
      if (near <= 0) continue;
      const i = 4 * (y * image.width + x);
      if (field[i] === 0) touched.push(i);
      field[i] = (field[i] as number) + strength * near * near * near * near;
    }
  }
}

/**
 * One course's colour at a shared note: a disc, and three smaller ones reaching out towards the course's notes nearby. The direction is
 * their weighted middle, so it turns smoothly while a dot is dragged; with none nearby it is the way the whole course lies.
 */
function addBridge(ground: Ground, reach: Reach, p: MixPoint, side: Side): void {
  const { radius, image: { cell } } = ground;
  let vx = 0;
  let vy = 0;
  let sum = 0;
  for (const q of ground.ownOf.get(side.courseKey) ?? []) {
    const dx = (q.x - p.x) / cell;
    const dy = (q.y - p.y) / cell;
    const d2 = (dx * dx + dy * dy) / (radius * radius);
    if (d2 > 9) continue;
    const w = (1 - d2 / 9) ** 2 / (0.3 + d2) ** 2;
    vx += w * dx;
    vy += w * dy;
    sum += w;
  }
  const dx = (vx + 0.055 * radius * side.x) / (sum + 0.055);
  const dy = (vy + 0.055 * radius * side.y) / (sum + 0.055);
  const length = Math.min(0.78, (radius * 0.84) / Math.max(1, Math.hypot(dx, dy)));
  addDisc(ground, reach, p, 0.75);
  for (let step = 1; step <= 3; step++) {
    const t = (length * step) / 3;
    addDisc(ground, reach, p, 0.9 - step * 0.08, t * dx, t * dy, 0.72 - step * 0.13);
  }
}

function shadeBridge(input: MixInput): ShadeImage | null {
  const ground = groundOf(input);
  if (ground === null || ground.groups.length === 0) return ground?.image ?? null;
  const wash: Wash = new Float32Array(ground.image.pixels.length);
  const field = new Float32Array(wash.length);
  const reach: Reach = { field, touched: [] };
  for (const group of ground.groups) {
    for (const side of group.sides) {
      for (const p of group.points) addBridge(ground, reach, p, side);
      for (const i of reach.touched) {
        const w = field[i] as number;
        field[i] = 0;
        for (let c = 0; c < 3; c++) wash[i + c] = (wash[i + c] as number) + w * (side.color[c] as number);
        wash[i + 3] = (wash[i + 3] as number) + w;
      }
      reach.touched.length = 0;
    }
  }
  return layWash(ground, wash, field, { from: 0.04, full: 1.31, strength: 0.77 });
}

export const mixes: readonly RegionMix[] = [
  { name: "bridge", idea: "The colour at a shared note reaches towards nearby notes in each course, so the regions run into each other through the notes they share.", shade: shadeBridge },
];
