// Draws the graph's shading as each mix makes it (src/renderer/library/graph/region-mix.ts), without the app, so a mix can be tried in a
// second or two: crossfade, which the graph uses, and the others kept for later.
//
//   node scripts/mix-preview.ts <out-folder> [mix name ...]
//
// With no names it draws every mix. For each mix it writes two pictures to the folder, named after the mix (its "/" made "--"):
//   <name>.png        the whole graph
//   <name>-close.png  a close-up of the notes that several courses share
// Each picture has the four looks: Glass Workbench on the top row and Reading Room under it, light on the left and dark on the right.
//
// The graph is the sample library of the dummy study "overlap-graph" (342 notes in four courses, 52 of them shared by two), saved in
// scripts/fixtures/region-mix/, laid out with the app's own layout code. The looks' colours were read from the app's styles. The
// shading is drawn as the canvas draws it: stretched smoothly over the graph, at the default "Shading strength" (0.4). This script
// leaves out what the canvas adds when zoomed in (titles and names, and the shading's easing back once titles show), so a close-up
// here is a little stronger than in the app.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { NotePlacement, NoteGraph } from "../src/shared/notes.ts";
import { drawnGraphOf } from "../src/renderer/library/graph/derive.ts";
import { DEFAULT_SETTINGS } from "../src/renderer/library/graph/graph-settings.ts";
import { layOut } from "../src/renderer/library/graph/layout.ts";
import { colorRegions } from "../src/renderer/library/graph/region-colors.ts";
import { BLUR_PER_LINK, REACH_PER_LINK, SHADE_PICTURE_SIDE } from "../src/renderer/library/graph/region-layer.ts";
import { mixInputOf, type RegionMix } from "../src/renderer/library/graph/region-mix.ts";
import { MIXES } from "../src/renderer/library/graph/region-mixes/index.ts";
import type { ShadeImage } from "../src/renderer/library/graph/region-shading.ts";
import { buildRegions, sharedNotes } from "../src/renderer/library/graph/regions.ts";

interface Look {
  page: string;
  regions: string[];
  dot: string;
  link: string;
}

const [out, ...names] = process.argv.slice(2);
if (out === undefined) {
  console.error("usage: node scripts/mix-preview.ts <out-folder> [mix name ...]");
  process.exit(1);
}
const unknown = names.filter((n) => !MIXES.some((m) => m.name === n));
if (unknown.length > 0) {
  console.error(`no mix named ${unknown.join(", ")}; the mixes are: ${MIXES.map((m) => m.name).join(", ")}`);
  process.exit(1);
}
const chosen: readonly RegionMix[] = names.length === 0 ? MIXES : MIXES.filter((m) => names.includes(m.name));

const fixtures = join(import.meta.dirname, "fixtures", "region-mix");
const saved = JSON.parse(readFileSync(join(fixtures, "graph.json"), "utf8")) as { graph: NoteGraph; placements: Record<string, NotePlacement[]> };
const looks = JSON.parse(readFileSync(join(fixtures, "looks.json"), "utf8")) as Record<string, Look>;
const LOOK_ORDER = ["workbench-light", "workbench-dark", "reading-room-light", "reading-room-dark"] as const;

// ---- The graph, laid out as the app lays it out ----

const drawn = drawnGraphOf(saved.graph);
const model = buildRegions(saved.graph.notes, saved.placements);
layOut(drawn.dots, drawn.lines, new Map(), { regions: model });
const notes = drawn.dots.filter((d) => d.kind === "note");
const places = new Map(drawn.dots.map((d) => [d.id, { x: d.x ?? 0, y: d.y ?? 0 }]));
const shared = sharedNotes(saved.placements);
const linkDistance = DEFAULT_SETTINGS.linkDistance;

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
const boxOf = (ids: Iterable<string>): Box => {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const id of ids) {
    const p = places.get(id);
    if (p === undefined) continue;
    box.minX = Math.min(box.minX, p.x);
    box.minY = Math.min(box.minY, p.y);
    box.maxX = Math.max(box.maxX, p.x);
    box.maxY = Math.max(box.maxY, p.y);
  }
  return box;
};
const wholeBox = boxOf(notes.map((n) => n.id));
const sharedBox = boxOf(shared);

// ---- Drawing into a picture of RGB pixels ----

const PANEL_W = 760;
const PANEL_H = 540;
const GAP = 6;

const rgb = (hex: string): [number, number, number] => [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];

class Picture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Float32Array;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Float32Array(width * height * 3);
  }
  /** Lays a colour over one pixel at a strength from 0 to 1. */
  blend(x: number, y: number, color: readonly number[], alpha: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height || alpha <= 0) return;
    const i = (y * this.width + x) * 3;
    for (let c = 0; c < 3; c++) this.pixels[i + c] = (this.pixels[i + c] as number) * (1 - alpha) + (color[c] as number) * alpha;
  }
}

/** The camera that frames a box in the panel, as the canvas's Fit does (fitTransform, graph-canvas.ts). */
function cameraFor(box: Box, padding: number): { k: number; x: number; y: number } {
  const k = Math.min((PANEL_W - 2 * padding) / Math.max(box.maxX - box.minX, 1e-6), (PANEL_H - 2 * padding) / Math.max(box.maxY - box.minY, 1e-6));
  return { k, x: PANEL_W / 2 - ((box.minX + box.maxX) / 2) * k, y: PANEL_H / 2 - ((box.minY + box.maxY) / 2) * k };
}

/** The shading's picture, sampled smoothly (bilinear, on colours weighted by their alpha, as a canvas does), laid over the page. */
function drawShading(pic: Picture, ox: number, oy: number, image: ShadeImage, camera: { k: number; x: number; y: number }, strength: number): void {
  const at = (ix: number, iy: number): [number, number, number, number] => {
    if (ix < 0 || iy < 0 || ix >= image.width || iy >= image.height) return [0, 0, 0, 0];
    const i = (iy * image.width + ix) * 4;
    const a = (image.pixels[i + 3] as number) / 255;
    return [(image.pixels[i] as number) * a, (image.pixels[i + 1] as number) * a, (image.pixels[i + 2] as number) * a, a];
  };
  for (let py = 0; py < PANEL_H; py++) {
    for (let px = 0; px < PANEL_W; px++) {
      const u = ((px + 0.5 - camera.x) / camera.k - image.minX) / image.cell - 0.5;
      const v = ((py + 0.5 - camera.y) / camera.k - image.minY) / image.cell - 0.5;
      const ix = Math.floor(u);
      const iy = Math.floor(v);
      const fu = u - ix;
      const fv = v - iy;
      const s = [0, 0, 0, 0];
      const corners: [number, number, number][] = [
        [ix, iy, (1 - fu) * (1 - fv)],
        [ix + 1, iy, fu * (1 - fv)],
        [ix, iy + 1, (1 - fu) * fv],
        [ix + 1, iy + 1, fu * fv],
      ];
      for (const [cx, cy, w] of corners) {
        const t = at(cx, cy);
        for (let c = 0; c < 4; c++) s[c] = (s[c] as number) + (t[c] as number) * w;
      }
      const a = s[3] as number;
      if (a <= 0) continue;
      pic.blend(ox + px, oy + py, [(s[0] as number) / a, (s[1] as number) / a, (s[2] as number) / a], a * strength);
    }
  }
}

/** The links as thin lines and the notes as dots; a shared note has a ring round it, as the canvas marks it with arcs. */
function drawNotes(pic: Picture, ox: number, oy: number, camera: { k: number; x: number; y: number }, look: Look): void {
  const screen = (id: string): { x: number; y: number } | null => {
    const p = places.get(id);
    return p === undefined ? null : { x: p.x * camera.k + camera.x, y: p.y * camera.k + camera.y };
  };
  // Each line is counted once per pixel, so crossing lines do not darken each other.
  const cover = new Float32Array(PANEL_W * PANEL_H);
  for (const line of drawn.lines) {
    const a = screen(line.from);
    const b = screen(line.to);
    if (a === null || b === null) continue;
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2) + 1;
    for (let s = 0; s <= steps; s++) {
      const x = a.x + ((b.x - a.x) * s) / steps;
      const y = a.y + ((b.y - a.y) * s) / steps;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      if (ix < 0 || iy < 0 || ix >= PANEL_W || iy >= PANEL_H) continue;
      cover[iy * PANEL_W + ix] = 1;
    }
  }
  const linkColor = rgb(look.link);
  for (let i = 0; i < cover.length; i++) if ((cover[i] as number) > 0) pic.blend(ox + (i % PANEL_W), oy + Math.floor(i / PANEL_W), linkColor, 0.22);

  const dotColor = rgb(look.dot);
  const radius = Math.max(2.2, 4.2 * camera.k);
  for (const note of notes) {
    const p = screen(note.id);
    if (p === null) continue;
    const ring = shared.has(note.id);
    const reach = radius + (ring ? 3.5 : 1);
    for (let y = Math.floor(p.y - reach); y <= Math.ceil(p.y + reach); y++) {
      for (let x = Math.floor(p.x - reach); x <= Math.ceil(p.x + reach); x++) {
        if (x < 0 || y < 0 || x >= PANEL_W || y >= PANEL_H) continue;
        const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
        pic.blend(ox + x, oy + y, dotColor, Math.min(Math.max(radius + 0.5 - d, 0), 1));
        if (ring) pic.blend(ox + x, oy + y, dotColor, Math.min(Math.max(0.9 - Math.abs(d - (radius + 2.4)), 0), 1));
      }
    }
  }
}

// ---- Writing a PNG ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
function png(pic: Picture): Buffer {
  const rows = Buffer.alloc((pic.width * 3 + 1) * pic.height);
  for (let y = 0; y < pic.height; y++) {
    rows[y * (pic.width * 3 + 1)] = 0;
    for (let x = 0; x < pic.width * 3; x++) rows[y * (pic.width * 3 + 1) + 1 + x] = Math.round(Math.min(Math.max(pic.pixels[y * pic.width * 3 + x] as number, 0), 255));
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(pic.width, 0);
  header.writeUInt32BE(pic.height, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]);
}

// ---- Each mix, in the four looks ----

mkdirSync(out, { recursive: true });
const views = [
  { suffix: "", box: wholeBox, padding: 30 },
  { suffix: "-close", box: sharedBox, padding: 10 },
];
for (const mix of chosen) {
  const started = performance.now();
  for (const view of views) {
    const pic = new Picture(PANEL_W * 2 + GAP, PANEL_H * 2 + GAP);
    pic.pixels.fill(128);
    LOOK_ORDER.forEach((name, i) => {
      const look = looks[name] as Look;
      const ox = (i % 2) * (PANEL_W + GAP);
      const oy = Math.floor(i / 2) * (PANEL_H + GAP);
      const page = rgb(look.page);
      for (let y = 0; y < PANEL_H; y++) for (let x = 0; x < PANEL_W; x++) pic.blend(ox + x, oy + y, page, 1);
      const camera = cameraFor(view.box, view.padding);
      const colors = colorRegions(model, look.regions, look.page);
      const input = mixInputOf(model, colors, places, { reach: linkDistance * REACH_PER_LINK, blur: linkDistance * BLUR_PER_LINK, maxSide: SHADE_PICTURE_SIDE, page: look.page });
      const image = mix.shade(input);
      if (image !== null) drawShading(pic, ox, oy, image, camera, DEFAULT_SETTINGS.shadingStrength);
      drawNotes(pic, ox, oy, camera, look);
    });
    writeFileSync(join(out, `${mix.name.replaceAll("/", "--")}${view.suffix}.png`), png(pic));
  }
  console.log(`${mix.name}: ${Math.round(performance.now() - started)} ms (four looks, two views)`);
}
