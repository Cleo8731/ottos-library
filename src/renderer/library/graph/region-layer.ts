// The regions as the canvas draws them (M36.2): the soft colour behind each section, and the names of courses and sections
// over it. The renderer (graph-canvas.ts) hands this layer the dots' places and the camera each frame; the layer knows what a
// region is (regions.ts), what colour it is (region-colors.ts), how its colour is made (region-mix.ts) and how names
// give way to titles (label-fade.ts). It keeps where each name was drawn, so a click on a name can zoom to its region.
import { colorRegions, type RegionColor } from "./region-colors.ts";
import { chosenMix, mixInputOf, type RegionMix } from "./region-mix.ts";
import type { ShadeImage } from "./region-shading.ts";
import type { DisplaySettings } from "./graph-settings.ts";
import { labelsFor } from "./graph-text.ts";
import { nameAlphas, typicalSpacing } from "./label-fade.ts";
import { coreMembers, type RegionModel } from "./regions.ts";

/** A box in graph units (a region's notes) or in pixels (a drawn name). */
export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Where a name was drawn on the screen, so a click can find it. */
export interface NameBox extends Box {
  kind: "course" | "section";
  key: string;
}

interface Place {
  x?: number | undefined;
  y?: number | undefined;
}

/** How far round a note its shading reaches, and how far its edge is softened, as shares of the link length. The shading's own size follows the layout's. */
export const REACH_PER_LINK = 0.65;
export const BLUR_PER_LINK = 0.9;
/** The longest side of the shading's picture, in pixels (an earlier study app's value: a bigger picture costs more and shows nothing more through the blur). */
export const SHADE_PICTURE_SIDE = 256;

/** How much of its strength the shading gives up once titles are fully shown. */
const TITLES_DIM_SHADING = 0.45;

const COURSE_FONT_PX = 21;
const COURSE_MAX_WIDTH_PX = 260;
const SECTION_FONT_PX = 13.5;
const SECTION_LINE_PX = 16;
const SECTION_MAX_WIDTH_PX = 150;
const SECTION_MAX_LINES = 2;
/** A name this faint or fainter cannot be clicked, since the reader can hardly see it. */
const CLICKABLE_FROM = 0.3;
/** The clear space kept round a section's name so two never touch. */
const NAME_CLEARANCE_PX = 6;

/** How far apart the places are that a course's name tries to the side of its first one. */
const COURSE_STEP_PX = 12;
/** The clear space kept at the sides of a course's name. */
const COURSE_CLEARANCE_PX = 8;

/** True when two boxes share any space. */
const touches = (a: Box, b: Box): boolean => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
/** The space two boxes share, in square pixels. */
const shared = (a: Box, b: Box): number => Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));

/**
 * Where a course's name goes. `places` are the places it may take, the best first: `cost` says how many pixels to the side one is worth, so a
 * name moves a little to the side before it leaves the top of its notes. `reach` is how far left and right it may move. It takes the nearest
 * place that touches no other name. When every place touches one, it takes the place where it covers least, and another course's name counts
 * for more than a section's, since two large headings over each other cannot be read.
 */
export function placeCourseName(at: { x: number; width: number; half: number }, places: readonly { y: number; cost: number }[], reach: { left: number; right: number }, courses: readonly Box[], sections: readonly Box[]): { x: number; y: number } {
  const shifts = [0];
  for (let d = COURSE_STEP_PX; d <= Math.max(reach.left, reach.right); d += COURSE_STEP_PX) {
    if (d <= reach.right) shifts.push(d);
    if (d <= reach.left) shifts.push(-d);
  }
  const tries = places.flatMap((p) => shifts.map((d) => ({ x: at.x + d, y: p.y, cost: p.cost + Math.abs(d) }))).sort((a, b) => a.cost - b.cost);
  let best = tries[0] as { x: number; y: number };
  let least = Infinity;
  for (const t of tries) {
    const box: Box = { minX: t.x - at.width / 2 - COURSE_CLEARANCE_PX, maxX: t.x + at.width / 2 + COURSE_CLEARANCE_PX, minY: t.y - at.half, maxY: t.y + at.half };
    const covers = courses.reduce((sum, c) => sum + 10 * shared(box, c), 0) + sections.reduce((sum, s) => sum + shared(box, s), 0);
    if (covers < least) {
      best = t;
      least = covers;
    }
    if (covers === 0) break;
  }
  return { x: best.x, y: best.y };
}

export class RegionLayer {
  private model: RegionModel | null = null;
  /** How the regions are shaded. */
  private readonly mix: RegionMix;
  /** The colour of the page under the graph. */
  private page = "#ffffff";
  /** The notes each name follows. */
  private core: { sections: Map<string, string[]>; courses: Map<string, string[]> } = { sections: new Map(), courses: new Map() };
  private colors: { courses: Map<string, RegionColor>; sections: Map<string, RegionColor> } = { courses: new Map(), sections: new Map() };
  private display: DisplaySettings | null = null;
  private linkDistance = 40;
  private picture: ShadeImage | null = null;
  private pictureCanvas: HTMLCanvasElement | null = null;
  /** The version of the dots' places the picture was made from, and whether it must be made again anyway. */
  private builtVersion = -1;
  private stale = true;
  /** The typical distance between neighbouring notes, in graph units. */
  private spacing = 0;
  private boxes: NameBox[] = [];
  private sectionLabel = labelsFor(SECTION_MAX_WIDTH_PX, SECTION_MAX_LINES);
  private courseLabel = labelsFor(COURSE_MAX_WIDTH_PX, Infinity);
  /** Every name drawn in the last frame, however faint, so the notes' titles can keep clear of them. */
  private drawn: Box[] = [];

  constructor(mix: RegionMix = chosenMix()) {
    this.mix = mix;
  }

  /** Gives the layer its regions, the theme's palette of region colours and the colour of the page under the graph. */
  setRegions(model: RegionModel | null, palette: readonly string[], page?: string): void {
    this.model = model;
    this.page = page ?? "#ffffff";
    this.sectionLabel = labelsFor(SECTION_MAX_WIDTH_PX, SECTION_MAX_LINES);
    this.courseLabel = labelsFor(COURSE_MAX_WIDTH_PX, Infinity);
    this.core = model === null ? { sections: new Map(), courses: new Map() } : coreMembers(model);
    this.colors = model === null ? { courses: new Map(), sections: new Map() } : colorRegions(model, palette, page);
    this.stale = true;
  }

  setDisplay(display: DisplaySettings, linkDistance: number): void {
    this.display = display;
    this.linkDistance = linkDistance;
    this.stale = true;
  }

  /** The spacing of the notes, measured when the layout comes to rest (moving them while it runs changes it little). */
  measure(dots: readonly Place[]): void {
    this.spacing = typicalSpacing(dots.map((d) => ({ x: d.x ?? 0, y: d.y ?? 0 })));
  }

  /** The typical distance between neighbouring notes on the screen, at the camera's zoom. */
  spacingOnScreen(zoom: number): number {
    return this.spacing * zoom;
  }

  hasRegions(): boolean {
    return this.model !== null && this.model.sections.length > 0;
  }

  /** The shading's picture at these dot positions. */
  shade(places: ReadonlyMap<string, Place>): ShadeImage | null {
    if (this.model === null) return null;
    const frame = { reach: this.linkDistance * REACH_PER_LINK, blur: this.linkDistance * BLUR_PER_LINK, maxSide: SHADE_PICTURE_SIDE, page: this.page };
    return this.mix.shade(mixInputOf(this.model, this.colors, places, frame));
  }

  /**
   * The shading, in graph units: call with the camera's transform already set. `version` changes whenever a dot moves; `zoom`
   * is the camera's, so the shading can ease back as titles come in (a close-up needs the colour less, and the text more).
   */
  drawShading(ctx: CanvasRenderingContext2D, places: ReadonlyMap<string, Place>, version: number, zoom: number): void {
    const model = this.model;
    const display = this.display;
    if (model === null || display === null || !display.shading || model.sections.length === 0) return;
    if (this.stale || this.builtVersion !== version) {
      this.builtVersion = version;
      this.stale = false;
      this.picture = this.shade(places);
      if (this.picture !== null) {
        const canvas = this.pictureCanvas ?? document.createElement("canvas");
        this.pictureCanvas = canvas;
        canvas.width = this.picture.width;
        canvas.height = this.picture.height;
        canvas.getContext("2d")?.putImageData(new ImageData(this.picture.pixels, this.picture.width, this.picture.height), 0, 0);
      }
    }
    const picture = this.picture;
    if (picture === null || this.pictureCanvas === null) return;
    ctx.save();
    ctx.globalAlpha = display.shadingStrength * (1 - TITLES_DIM_SHADING * nameAlphas(this.spacingOnScreen(zoom), display.titleSpacing).title);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.pictureCanvas, picture.minX, picture.minY, picture.width * picture.cell, picture.height * picture.cell);
    ctx.restore();
  }

  /**
   * The names of courses and sections, in screen pixels, over everything else. `camera` maps graph units to the screen.
   * `view.buttons` is the corner under the graph's buttons, which a course's name keeps clear of. The boxes it draws are kept for `nameAt`.
   */
  drawNames(ctx: CanvasRenderingContext2D, camera: { x: number; y: number; k: number }, view: { width: number; height: number; buttons?: Box }, fontFamily: string, halo: string, places: ReadonlyMap<string, Place>): void {
    this.boxes = [];
    this.drawn = [];
    const model = this.model;
    const display = this.display;
    if (model === null || display === null || !display.names) return;
    const alphas = nameAlphas(this.spacingOnScreen(camera.k), display.titleSpacing);
    if (alphas.course < 0.02 && alphas.section < 0.02) return;

    /** The middle of a group of notes on the screen, and the box round the notes. */
    const middleOf = (ids: readonly string[]): { x: number; y: number } | null => {
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const id of ids) {
        const at = places.get(id);
        if (at === undefined) continue;
        sx += (at.x ?? 0) * camera.k + camera.x;
        sy += (at.y ?? 0) * camera.k + camera.y;
        n++;
      }
      return n === 0 ? null : { x: sx / n, y: sy / n };
    };
    const onScreen = (p: { x: number; y: number }): boolean => p.x > -200 && p.x < view.width + 200 && p.y > -60 && p.y < view.height + 60;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.strokeStyle = halo;

    // A course with one section shows its name in the section's place: the section's name would only repeat it.
    const sectionCount = new Map(model.courses.map((c) => [c.key, c.sectionKeys.length]));

    // Section names are placed first: the biggest sections first, and a name that would touch one already placed is left out until
    // the view is closer. Nothing is drawn yet; the course names must find room round them.
    ctx.font = `600 ${SECTION_FONT_PX}px ${fontFamily}`;
    const measure = (text: string): number => ctx.measureText(text).width;
    const placed: Box[] = [];
    const sectionNames: { key: string; lines: string[]; x: number; box: Box }[] = [];
    if (alphas.section >= 0.02) {
      const order = [...model.sections].sort((a, b) => b.members.length - a.members.length || a.key.localeCompare(b.key));
      for (const section of order) {
        if (sectionCount.get(section.courseKey) === 1 && model.oneCourse !== true) continue;
        const middle = middleOf(this.core.sections.get(section.key) ?? section.members);
        if (middle === null || !onScreen(middle)) continue;
        const label = this.sectionLabel(section.title, measure);
        const height = label.lines.length * SECTION_LINE_PX;
        const box: Box = { minX: middle.x - label.width / 2, maxX: middle.x + label.width / 2, minY: middle.y - height / 2, maxY: middle.y + height / 2 };
        const padded = { minX: box.minX - NAME_CLEARANCE_PX, maxX: box.maxX + NAME_CLEARANCE_PX, minY: box.minY - NAME_CLEARANCE_PX, maxY: box.maxY + NAME_CLEARANCE_PX };
        if (placed.some((p) => touches(padded, p))) continue;
        placed.push(padded);
        sectionNames.push({ key: section.key, lines: label.lines, x: middle.x, box });
      }
    }

    // Course names: large, wide-set capitals, so they read as a heading to the whole area and never hide a note. They are drawn at
    // full strength, since a faint name on its shading falls below 4.5 to 1 contrast. A name
    // goes just above its course's notes; if a section's or another course's name is there, a little to the side, then below them, then
    // further out, then over the middle.
    ctx.font = `700 ${COURSE_FONT_PX}px ${fontFamily}`;
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "3px";
    const courseBoxes: Box[] = [];
    // A course shown alone is named by the switch over the graph, so its name is not drawn again here.
    for (const course of model.oneCourse === true ? [] : [...model.courses].sort((a, b) => b.members.length - a.members.length || a.key.localeCompare(b.key))) {
      const alone = sectionCount.get(course.key) === 1;
      const alpha = alone ? Math.max(alphas.course, alphas.section) : alphas.course;
      const members = this.core.courses.get(course.key) ?? course.members;
      const middle = middleOf(members);
      if (alpha < 0.02 || middle === null || !onScreen(middle)) continue;
      const { lines, width } = this.courseLabel(course.name.toUpperCase(), measure);
      // Keep a long heading inside the pane and include every line in its hit area.
      const wrap = lines.length > 1 && middle.x >= 0 && middle.x <= view.width && middle.y >= 0 && middle.y <= view.height;
      const middleX = wrap ? Math.max(width / 2 + 8, Math.min(middle.x, view.width - width / 2 - 8)) : middle.x;
      const half = COURSE_FONT_PX * (0.7 + (lines.length - 1) * 0.6);
      // Where the course's notes begin and end on the screen, leaving out the few furthest out (a note two courses share can lie far off).
      const ys = members.flatMap((id) => (places.has(id) ? [(places.get(id)?.y ?? 0) * camera.k + camera.y] : [])).sort((a, b) => a - b);
      const top = ys[Math.floor(ys.length * 0.04)] ?? middle.y;
      const bottom = ys[Math.ceil(ys.length * 0.96) - 1] ?? middle.y;
      const space = half + COURSE_FONT_PX * 0.3;
      const fit = (at: number) => wrap ? Math.max(half + 8, Math.min(at, view.height - half - 8)) : at;
      const heights = [top - space, bottom + space, top - space * 2.2, bottom + space * 2.2, middle.y].map((at, i) => ({ y: fit(at), cost: i * 60 }));
      // To the side, its middle stays over its own notes, and a name that is whole in the pane stays whole.
      const xs = members.flatMap((id) => (places.has(id) ? [(places.get(id)?.x ?? 0) * camera.k + camera.x] : [])).sort((a, b) => a - b);
      const whole = middleX - width / 2 >= 0 && middleX + width / 2 <= view.width;
      const reach = {
        left: Math.min(middleX - (xs[Math.floor(xs.length * 0.04)] ?? middleX), whole ? middleX - width / 2 - 8 : Infinity),
        right: Math.min((xs[Math.ceil(xs.length * 0.96) - 1] ?? middleX) - middleX, whole ? view.width - 8 - middleX - width / 2 : Infinity),
      };
      const { x, y } = placeCourseName({ x: middleX, width, half }, heights, reach, view.buttons === undefined ? courseBoxes : [view.buttons, ...courseBoxes], placed);
      const box: Box = { minX: x - width / 2, maxX: x + width / 2, minY: y - half, maxY: y + half };
      courseBoxes.push(box);
      this.drawn.push(box);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 5;
      ctx.fillStyle = this.colors.courses.get(course.key)?.ink ?? "#444444";
      lines.forEach((line, i) => {
        const at = y + (i - (lines.length - 1) / 2) * COURSE_FONT_PX * 1.2;
        ctx.strokeText(line, x, at);
        ctx.fillText(line, x, at);
      });
      if (alpha >= CLICKABLE_FROM) this.boxes.push({ kind: "course", key: course.key, ...box });
    }
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "0px";

    // Section names, over the course names.
    ctx.font = `600 ${SECTION_FONT_PX}px ${fontFamily}`;
    for (const name of sectionNames) {
      this.drawn.push(name.box);
      ctx.globalAlpha = alphas.section;
      ctx.lineWidth = 4;
      ctx.fillStyle = this.colors.sections.get(name.key)?.ink ?? "#444444";
      name.lines.forEach((line, i) => {
        const y = name.box.minY + SECTION_LINE_PX * (i + 0.5);
        ctx.strokeText(line, name.x, y);
        ctx.fillText(line, name.x, y);
      });
      if (alphas.section >= CLICKABLE_FROM) this.boxes.push({ kind: "section", key: name.key, ...name.box });
    }
    ctx.restore();
  }

  /** Every name drawn in the last frame, however faint, in screen pixels. */
  drawnBoxes(): readonly Box[] {
    return this.drawn;
  }

  /** Every name drawn in the last frame, for a test or a screenshot run that wants to press one. */
  nameBoxes(): readonly NameBox[] {
    return this.boxes;
  }

  /** The name drawn under a screen point, if any. A section's name is on top of its course's. */
  nameAt(x: number, y: number): NameBox | null {
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const b = this.boxes[i] as NameBox;
      if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) return b;
    }
    return null;
  }

  /** The box round a course's or a section's notes, in graph units, or null when it has none. */
  boundsOf(name: Pick<NameBox, "kind" | "key">, places: ReadonlyMap<string, Place>): Box | null {
    const model = this.model;
    if (model === null) return null;
    const members = name.kind === "course" ? model.courses.find((c) => c.key === name.key)?.members : model.sections.find((s) => s.key === name.key)?.members;
    let box: Box | null = null;
    for (const id of members ?? []) {
      const at = places.get(id);
      if (at === undefined) continue;
      const x = at.x ?? 0;
      const y = at.y ?? 0;
      box = box === null ? { minX: x, maxX: x, minY: y, maxY: y } : { minX: Math.min(box.minX, x), maxX: Math.max(box.maxX, x), minY: Math.min(box.minY, y), maxY: Math.max(box.maxY, y) };
    }
    return box;
  }
}
