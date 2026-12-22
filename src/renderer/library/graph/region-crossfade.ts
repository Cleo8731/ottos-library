// How the graph is shaded: "crossfade", which the user chose for the notes that several courses share (2026-12-21).
//
// Each section's own notes are shaded as clouds with seams between them (region-shading.ts). A note that several courses share is in none
// of those clouds. The notes that the same sections share are a group, and a second pass lays one wash of colour over each group, which
// runs from one course's colour to the other's: on each side the group has the colour of the course that lies that way. So a shared note
// sits inside colour, and the reader sees both of its courses there.
//
// The ground (the clouds, and the groups to lay over them) and the last step (laying a wash over the clouds) are apart from the wash
// itself, so another way to colour the shared notes can use them (region-mixes/bridge.ts).
import type { MixInput, MixPoint, MixSection } from "./region-mix.ts";
import { channels, shadeRegions, smooth, type ShadeImage } from "./region-shading.ts";

/** One of a group's colours, and the direction its course lies in, as a unit vector. */
export interface Side {
  courseKey: string;
  color: readonly [number, number, number];
  x: number;
  y: number;
}

/** The notes that the same sections share. */
export interface SharedGroup {
  points: readonly MixPoint[];
  sides: readonly Side[];
}

export interface Ground {
  /** The clouds of the sections' own notes. The wash is laid into this picture. */
  image: ShadeImage;
  groups: readonly SharedGroup[];
  /** The notes only one course holds, by course key. */
  ownOf: ReadonlyMap<string, readonly MixPoint[]>;
  /** How far a note's colour reaches in the second pass, in pixels: about as far as a cloud reaches round its notes. */
  radius: number;
}

/** The wash of all groups added up. Each pixel has four numbers: its red, green and blue times its density, then its density. */
export type Wash = Float32Array;

/** The middle of some places. */
function middleOf(points: readonly { x: number; y: number }[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / points.length, y: y / points.length };
}

/** A group's colours, each with the direction from the middle of the group's courses to its own course. */
function sidesOf(sections: readonly MixSection[], middles: ReadonlyMap<string, { x: number; y: number }>): Side[] {
  const places = sections.map((s) => middles.get(s.courseKey) ?? { x: 0, y: 0 });
  const middle = middleOf(places);
  return sections.map((s, i) => {
    const x = (places[i] as { x: number }).x - middle.x;
    const y = (places[i] as { y: number }).y - middle.y;
    const length = Math.hypot(x, y);
    // Courses with the same middle have no direction to go by, so their colours are spread evenly round the group.
    const angle = (2 * Math.PI * i) / sections.length;
    return { courseKey: s.courseKey, color: channels(s.fill), x: length > 0 ? x / length : Math.cos(angle), y: length > 0 ? y / length : Math.sin(angle) };
  });
}

/** The clouds of the sections' own notes, and the groups of shared notes to colour over them; null when there is nothing to shade. */
export function groundOf(input: MixInput): Ground | null {
  const ownOf = new Map<string, MixPoint[]>();
  const shared = new Map<string, { point: MixPoint; sections: MixSection[] }>();
  const regions = input.sections.map((section) => {
    const own: MixPoint[] = [];
    const ofCourse = ownOf.get(section.courseKey) ?? [];
    ownOf.set(section.courseKey, ofCourse);
    for (const p of section.points) {
      if (!input.sharedCourses.has(p.id)) {
        ofCourse.push(p);
        if ((input.sectionsOf.get(p.id)?.length ?? 1) <= 1) own.push(p);
        continue;
      }
      const note = shared.get(p.id) ?? { point: p, sections: [] };
      shared.set(p.id, note);
      if (!note.sections.some((s) => s.courseKey === section.courseKey)) note.sections.push(section);
    }
    // A section with fewer than two notes of its own is shaded round all its notes, and so is its name placed (coreMembers, regions.ts).
    return { points: own.length < 2 ? section.points : own, color: section.fill };
  });
  const image = shadeRegions(regions, { reach: input.reach, blur: input.blur, maxSide: input.maxSide, roomFor: Array.from(shared.values(), (note) => note.point) });
  if (image === null) return null;

  // A course lies where its own notes are; a course that shares every note it holds, where all of them are.
  const middles = new Map<string, { x: number; y: number }>();
  for (const [key, own] of ownOf) {
    const points = own.length > 0 ? own : input.sections.filter((s) => s.courseKey === key).flatMap((s) => s.points);
    if (points.length > 0) middles.set(key, middleOf(points));
  }
  const groups = new Map<string, { points: MixPoint[]; sides: Side[] }>();
  for (const { point, sections } of shared.values()) {
    const key = JSON.stringify(sections.map((s) => s.key));
    const group = groups.get(key) ?? { points: [], sides: sidesOf(sections, middles) };
    groups.set(key, group);
    group.points.push(point);
  }
  return { image, groups: [...groups.values()], ownOf, radius: Math.max(2, (input.reach + 1.4 * input.blur) / image.cell) };
}

/** The pixels a circle can touch, kept inside the picture: x from left up to (not including) right, and y likewise. */
export function pixelsRound(image: ShadeImage, cx: number, cy: number, radius: number): { left: number; right: number; top: number; bottom: number } {
  return {
    left: Math.max(0, Math.floor(cx - radius)),
    right: Math.min(image.width, Math.ceil(cx + radius)),
    top: Math.max(0, Math.floor(cy - radius)),
    bottom: Math.min(image.height, Math.ceil(cy + radius)),
  };
}

/** How wide the blur that finds a pixel's place in its group is, as a share of a note's own reach: wide enough to cross several notes. */
const PLACE_REACH = 1.85;
/** How far from the middle of a group, as a share of a note's reach, a pixel must lie before it has one course's colour alone. */
const FADE_WIDTH = 0.34;

/** Adds one group's wash: at each pixel its density, and a colour that depends on which side of the group the pixel lies. */
function addCrossfade(ground: Ground, group: SharedGroup, wash: Wash, field: Float32Array): void {
  const { image, radius } = ground;
  // The field holds four numbers a pixel: the group's density, then its notes' offsets from the pixel, blurred widely, and that blur's
  // weight. The blurred offset says where the pixel lies in the group. Only the box round the group is used, and it is cleared after.
  const box = { left: image.width, right: 0, top: image.height, bottom: 0 };
  const wide2 = PLACE_REACH * PLACE_REACH;
  for (const p of group.points) {
    const cx = (p.x - image.minX) / image.cell - 0.5;
    const cy = (p.y - image.minY) / image.cell - 0.5;
    const { left, right, top, bottom } = pixelsRound(image, cx, cy, radius * PLACE_REACH);
    box.left = Math.min(box.left, left);
    box.right = Math.max(box.right, right);
    box.top = Math.min(box.top, top);
    box.bottom = Math.max(box.bottom, bottom);
    for (let y = top; y < bottom; y++) {
      const v = (y - cy) / radius;
      for (let x = left, i = 4 * (y * image.width + left); x < right; x++, i += 4) {
        const u = (x - cx) / radius;
        const d2 = u * u + v * v;
        if (d2 >= wide2) continue;
        const near = 1 - d2;
        if (near > 0) field[i] = (field[i] as number) + near * near * near * near;
        const wide = 1 - d2 / wide2;
        const w = wide * wide * wide * wide;
        field[i + 1] = (field[i + 1] as number) + w * u;
        field[i + 2] = (field[i + 2] as number) + w * v;
        field[i + 3] = (field[i + 3] as number) + w;
      }
    }
  }
  for (let y = box.top; y < box.bottom; y++) {
    const from = 4 * (y * image.width + box.left);
    const to = 4 * (y * image.width + box.right);
    for (let i = from; i < to; i += 4) {
      const density = field[i] as number;
      if (density < 0.01) continue;
      const weight = field[i + 3] as number;
      const dx = (field[i + 1] as number) / weight;
      const dy = (field[i + 2] as number) / weight;
      let r = 0;
      let g = 0;
      let b = 0;
      let sum = 0;
      for (const side of group.sides) {
        const share = smooth(-FADE_WIDTH, FADE_WIDTH, side.x * dx + side.y * dy);
        r += side.color[0] * share;
        g += side.color[1] * share;
        b += side.color[2] * share;
        sum += share;
      }
      wash[i] = (wash[i] as number) + (r / sum) * density;
      wash[i + 1] = (wash[i + 1] as number) + (g / sum) * density;
      wash[i + 2] = (wash[i + 2] as number) + (b / sum) * density;
      wash[i + 3] = (wash[i + 3] as number) + density;
    }
    field.fill(0, from, to);
  }
}

/** How a wash is laid over the clouds: the densities where it starts to show and is full, and its strength (0 to 1) where it is full. */
export interface Laying {
  from: number;
  full: number;
  strength: number;
}

/** How far round a note of one course its cloud is kept from the wash, as a share of a shared note's reach, and how much of it. */
const KEEP_REACH = 0.6;
const KEEP = 0.9;

/**
 * Lays the wash over the clouds, and gives back the picture. Round a note that one course holds alone, its section's own colour is kept,
 * so such a note never seems to be shared. `field` is a cleared array of the wash's size.
 */
export function layWash(ground: Ground, wash: Wash, field: Float32Array, laying: Laying): ShadeImage {
  const { image } = ground;
  const { pixels, width } = image;
  const reach = ground.radius * KEEP_REACH;
  for (const points of ground.ownOf.values()) {
    for (const p of points) {
      const cx = (p.x - image.minX) / image.cell - 0.5;
      const cy = (p.y - image.minY) / image.cell - 0.5;
      const { left, right, top, bottom } = pixelsRound(image, cx, cy, reach);
      for (let y = top; y < bottom; y++) {
        const v = (y - cy) / reach;
        for (let x = left, i = 4 * (y * width + left); x < right; x++, i += 4) {
          if (wash[i + 3] === 0) continue;
          const u = (x - cx) / reach;
          const near = 1 - u * u - v * v;
          if (near > 0) field[i] = (field[i] as number) + near * near * near * near;
        }
      }
    }
  }
  for (let i = 0; i < wash.length; i += 4) {
    const density = wash[i + 3] as number;
    if (density === 0) continue;
    const over = smooth(laying.from, laying.full, density) * (1 - KEEP * Math.min(field[i] as number, 1));
    if (over === 0) continue;
    const under = (1 - over) * ((pixels[i + 3] as number) / 255);
    const alpha = over + under;
    pixels[i] = (over * ((wash[i] as number) / density) + under * (pixels[i] as number)) / alpha;
    pixels[i + 1] = (over * ((wash[i + 1] as number) / density) + under * (pixels[i + 1] as number)) / alpha;
    pixels[i + 2] = (over * ((wash[i + 2] as number) / density) + under * (pixels[i + 2] as number)) / alpha;
    pixels[i + 3] = 255 * alpha * (1 - (1 - laying.strength) * over);
  }
  return image;
}

/** The graph's shading. */
export function shadeCrossfade(input: MixInput): ShadeImage | null {
  const ground = groundOf(input);
  if (ground === null || ground.groups.length === 0) return ground?.image ?? null;
  const wash: Wash = new Float32Array(ground.image.pixels.length);
  const field = new Float32Array(wash.length);
  for (const group of ground.groups) addCrossfade(ground, group, wash, field);
  return layWash(ground, wash, field, { from: 0.06, full: 0.95, strength: 0.87 });
}
