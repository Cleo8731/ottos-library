// The graph's canvas drawing (M36.1): every note a dot, every link a line, on one
// canvas, with a camera the user can pan and zoom and dots the user can drag.
//
// Ported from an earlier study app's `components/graph-canvas.ts`. Kept: the single
// canvas and its draw-only-when-something-changed loop, the d3-zoom camera with the eased
// wheel zoom, picking the nearest dot, dragging a dot with the live simulation, the hover
// glow, and the arrow geometry. Cut: the search filter, the right-click menu, the
// saved-positions commit, the settings panel's sizes (fixed here) and the depth modes.
// The regions (M36.2: shading, course and section names) are region-layer.ts.
//
// The class only draws and handles input; the dots' places come from layout.ts and the
// colours from the caller. Module scope has no DOM use, so the pure helpers can be tested.
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import type { GraphLine } from "./derive.ts";
import { DEFAULT_SETTINGS, forcesOf, type DisplaySettings, type ForceSettings } from "./graph-settings.ts";
import { labelOf, labelsFor, type Label } from "./graph-text.ts";
import { nameAlphas } from "./label-fade.ts";
import { REST_ALPHA, createSimulation, isJunction, type GraphDot, type LayoutSimulation } from "./layout.ts";
import { RegionLayer, type Box } from "./region-layer.ts";
import type { RegionModel } from "./regions.ts";

export { labelOf, wrapLabel } from "./graph-text.ts";

// ---- The data the renderer is given ---------------------------------------------------

/** The colours for lines, labels and the dots' outline, as #rrggbb (a canvas wants hex). */
export interface CanvasColors {
  prerequisite: string;
  argument: string;
  kindOf: string;
  label: string;
  hoverLabel: string;
  /** The page's background: used as a thin outline round dots and labels so they stay readable over lines. */
  ring: string;
  /** The outline of a shell (a note not written yet): a pale ring, filled with the page's background. */
  shell: string;
  /** The ring round the note the user has marked (in the outline, in a search, or by a press on its dot). */
  chosen: string;
}

/** What is drawn: the dots (with places), the lines between them, and the regions the notes belong to. */
export interface CanvasData {
  dots: GraphDot[];
  lines: GraphLine[];
  regions?: RegionModel | null;
}

/** How it is drawn. Changing the style (a new theme, a note's recall) does not move any dot. */
export interface CanvasStyle {
  /** The fill of each note's dot, by note id. */
  dotColors: ReadonlyMap<string, string>;
  colors: CanvasColors;
  /** The theme's colours for regions, one for each course to take (region-colors.ts). */
  regionPalette: readonly string[];
  fontFamily: string;
}

export interface RendererCallbacks {
  /** A note's dot was clicked (not dragged). */
  onSelect: (noteId: string) => void;
  /** A course's or a section's name was clicked: the view glides to it, and the page can show the same place in its outline. */
  onRegion: (kind: "course" | "section", key: string) => void;
  /** The camera moved, so the caller can remember it. */
  onCameraMove: (camera: Camera) => void;
}

export interface Camera {
  k: number;
  x: number;
  y: number;
  /** The size of the view this camera was set in, in pixels, for a camera that is kept: the next view may have another size. */
  view?: { width: number; height: number };
}

export interface Pt {
  x: number;
  y: number;
}

// ---- Sizes (graph units: the dots and arrows grow and shrink with the zoom) -------------

const NODE_RADIUS = 4.2;
/**
 * The mark of a note more than one course holds: two short arcs just outside its dot, at its upper left and lower right, so it reads
 * as one dot that belongs to several places. Neither the shell's pale ring nor the marked note's blue ring is used for it, since
 * each already means something (the user, 2026-12-19, chose a graph of one course with shared notes marked).
 */
const SHARED_GAP = 2.2;
const SHARED_ARC = Math.PI / 3.2;
const SHARED_WIDTH_PX = 1.3;
const SHARED_ALPHA = 0.6;
const JUNCTION_RADIUS = 1.7;
const ARROW_LENGTH = 4.2;

// ---- Labels (screen pixels: a title is the same readable size at any zoom) -----------------

const LABEL_FONT_PX = 13;
const LABEL_LINE_PX = 16;
/** A title wraps at this width, to at most two lines; the title under the pointer shows in full. */
const LABEL_MAX_WIDTH_PX = 132;
const LABEL_MAX_LINES = 2;
const HOVER_LABEL_MAX_WIDTH_PX = 220;
/** Space between a dot and its title, and the clear space kept round a title so two never touch. */
const LABEL_GAP_PX = 5;
const LABEL_CLEARANCE_PX = 4;
/** How far a note that is not linked to the pointed-at one fades while a note is pointed at. */
const DIM_ALPHA = 0.18;
/** Line widths on screen, in pixels, whatever the zoom. They are hairlines, like threads of a web, so a graph of hundreds of
    links stays readable; the pointed-at note's links are drawn again thicker and at full strength. */
const WIDTH_PREREQUISITE = 0.7;
const WIDTH_ARGUMENT = 0.9;
const WIDTH_KIND_OF = 0.8;
/** How strong the lines are while no note is pointed at: faint, so the dots and names lead. */
const LINE_REST_ALPHA = 0.38;
/** How much thicker the pointed-at note's links are than the resting lines. */
const HIGHLIGHT_THICKNESS = 1.8;
const KIND_OF_DASH = [3.6, 2.6];

const MAX_FIT_ZOOM = 5;
/** Zooming to a region never goes closer than this, so a section of two or three notes does not fill the view with their dots. */
const REGION_ZOOM_CAP = 4;
/** How long the view takes to glide to a region or back to the whole graph. */
const GLIDE_MS = 520;
/** Opening the graph never zooms in past this, so a few notes stay small dots rather than filling the view. */
const OPENING_ZOOM_CAP = 2.8;
/** Space left round the notes when the view is fitted, in pixels; titles hang below the dots, so this is generous. */
const FIT_PADDING_PX = 72;
/** The same at the top, where the course filter and the zoom buttons take the first 50 px: a title of two lines over the highest dot clears them. */
const FIT_TOP_PX = 96;
/** The corner at the top right that the zoom buttons take, with a little room round them. */
const ZOOM_BUTTONS_PX = { width: 136, height: 58 };
const ZOOM_EXTENT: [number, number] = [0.05, 40];
/**
 * How much of the view the graph keeps when it is panned or zoomed toward an edge (keepInView): this share of the view's width and of its
 * height stays graph, or the whole graph when it is smaller, and some dot stays in the middle part of the view this share wide and high.
 * So the graph is never moved out of sight: zoomed in, its edge comes in no further than the middle of the view (the user, 2026-12-21:
 * an invisible boundary round the graph that follows its size).
 */
const KEEP_IN_VIEW = 0.5;
/** The room kept round the outermost dots, in pixels, so their dots and titles are not cut by the view's edge. */
const KEEP_PADDING_PX = 24;

/** The ring round the marked note: how far it stands off the dot and how thick it is, in screen pixels at any zoom. */
const CHOSEN_GAP_PX = 4;
const CHOSEN_WIDTH_PX = 2.5;
/** Bringing a note into view zooms in at least this far, so its neighbours' titles can be read. */
const NOTE_ZOOM = 1.6;
/** A marked note nearer the edge of the view than this, in pixels, is brought to the middle. */
const NOTE_MARGIN_PX = 64;

const GLOW_SCALE = 1.7;
const GLOW_ALPHA = 0.3;
const HOVER_FADE_MS = 180;
/** The wheel zoom glides: this is the time constant of the easing, in milliseconds. */
const ZOOM_EASE_MS = 45;
/** Extra pixels around a dot that still count as touching it. */
const PICKING_PAD = 10;
/** Pointer travel under this many pixels is a click, not a drag. */
const CLICK_SLOP = 4;
/** While the simulation is live it cools quickly; a held dot keeps it warm. */
const LIVE_ALPHA_DECAY = 0.05;
const DRAG_ALPHA_TARGET = 0.3;
/** How hot the layout is made when a setting changes: enough to be seen moving, not enough to re-form the graph. */
const SETTING_ALPHA = 0.6;

// ---- Pure helpers (tested) ---------------------------------------------------------------

/**
 * The camera moved as little as needed to keep the graph in sight; the zoom is not changed. Two rules hold, both in pixels on the screen:
 * - The box round the dots keeps its part of the view (KEEP_IN_VIEW of its width and of its height, or the whole box when it is smaller).
 * - Some dot lies in the middle of the view (the middle KEEP_IN_VIEW of its width and of its height), so a view zoomed in over the box's
 *   empty corners or the gaps between courses is never blank. The camera moves to the dot that needs the shortest move.
 * The same camera comes back when nothing needs to move, and when there are no dots.
 */
export function keepInView(camera: Camera, dots: readonly { x?: number | undefined; y?: number | undefined }[], width: number, height: number): Camera {
  if (dots.length === 0 || width <= 0 || height <= 0) return camera;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of dots) {
    minX = Math.min(minX, d.x ?? 0);
    maxX = Math.max(maxX, d.x ?? 0);
    minY = Math.min(minY, d.y ?? 0);
    maxY = Math.max(maxY, d.y ?? 0);
  }
  const k = camera.k;
  const boxAxis = (t: number, min: number, max: number, view: number): number => {
    const near = min * k - KEEP_PADDING_PX;
    const far = max * k + KEEP_PADDING_PX;
    const need = Math.min(far - near, view * KEEP_IN_VIEW);
    // The box's far edge stays at least `need` past the view's start, and its near edge at least `need` short of the view's end.
    return Math.min(Math.max(t, need - far), view - need - near);
  };
  let x = boxAxis(camera.x, minX, maxX, width);
  let y = boxAxis(camera.y, minY, maxY, height);

  // How far a dot at screen place s must move to come inside the middle of a view this long (0 when it is already inside).
  const into = (s: number, view: number): number => {
    const from = (view * (1 - KEEP_IN_VIEW)) / 2;
    const to = view - from;
    return s < from ? from - s : s > to ? to - s : 0;
  };
  let best: { dx: number; dy: number } | null = null;
  for (const d of dots) {
    const dx = into((d.x ?? 0) * k + x, width);
    const dy = into((d.y ?? 0) * k + y, height);
    if (dx === 0 && dy === 0) {
      best = null;
      break;
    }
    if (best === null || Math.hypot(dx, dy) < Math.hypot(best.dx, best.dy)) best = { dx, dy };
  }
  if (best !== null) {
    x += best.dx;
    y += best.dy;
  }
  return x === camera.x && y === camera.y ? camera : { k, x, y };
}

const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);

/**
 * A kept camera for a view of another size: what stood in the middle of the old view stands in the middle of the new one. The graph's
 * room changes between visits with the window and with the cards over the page, which come in a moment after the graph.
 */
export function atSize(camera: Camera, width: number, height: number): Camera {
  const from = camera.view;
  if (from === undefined || from.width <= 0 || from.height <= 0 || width <= 0 || height <= 0) return camera;
  return { k: camera.k, x: camera.x + (width - from.width) / 2, y: camera.y + (height - from.height) / 2 };
}

/** The camera that frames a box in a width by height view, with padding, a cap on the zoom, and more room at the top where it is asked for. */
export function fitTransform(
  box: { minX: number; maxX: number; minY: number; maxY: number },
  width: number,
  height: number,
  padding: number,
  maxZoom = MAX_FIT_ZOOM,
  top = padding,
): Camera {
  const bw = Math.max(box.maxX - box.minX, 1e-6);
  const bh = Math.max(box.maxY - box.minY, 1e-6);
  const k = Math.min((width - 2 * padding) / bw, (height - top - padding) / bh, maxZoom);
  return { x: width / 2 - ((box.minX + box.maxX) / 2) * k, y: (height + top - padding) / 2 - ((box.minY + box.maxY) / 2) * k, k };
}

/** One arrow from a to b: where the line starts and ends clear of both discs, and the head's three corners. */
export interface ArrowGeom {
  shaftFrom: Pt;
  shaftTo: Pt;
  tip: Pt;
  left: Pt;
  right: Pt;
}

export function arrowGeometry(a: Pt, b: Pt, fromRadius: number, toRadius: number, headLength: number): ArrowGeom | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null; // the two dots sit on each other
  const ux = dx / len;
  const uy = dy / len;
  const tip = { x: b.x - ux * toRadius, y: b.y - uy * toRadius };
  const base = { x: tip.x - ux * headLength, y: tip.y - uy * headLength };
  const halfWidth = 0.4 * headLength;
  return {
    shaftFrom: { x: a.x + ux * fromRadius, y: a.y + uy * fromRadius },
    shaftTo: base,
    tip,
    left: { x: base.x - uy * halfWidth, y: base.y + ux * halfWidth },
    right: { x: base.x + uy * halfWidth, y: base.y - ux * halfWidth },
  };
}

/** The nearest point within maxDist of (px, py), or null. */
export function pickNearest<T extends { x: number; y: number }>(points: readonly T[], px: number, py: number, maxDist: number): T | null {
  let best: T | null = null;
  let bestSquared = maxDist * maxDist;
  for (const p of points) {
    const d = (p.x - px) ** 2 + (p.y - py) ** 2;
    if (d < bestSquared) {
      bestSquared = d;
      best = p;
    }
  }
  return best;
}

function rgba(hex: string, alpha: number): string {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ---- The renderer --------------------------------------------------------------------------

export class GraphCanvasRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: RendererCallbacks;
  private readonly zoomBehavior: ZoomBehavior<HTMLCanvasElement, unknown>;
  private readonly resizeObserver: ResizeObserver;
  private transform: ZoomTransform = zoomIdentity;
  /** Set once the graph has been framed, or a remembered camera was given; the camera then stays put. */
  private hasFit = false;
  private viewW = 0;
  private viewH = 0;

  private data: CanvasData | null = null;
  private style: CanvasStyle | null = null;
  private dotById = new Map<string, GraphDot>();

  // The live simulation. It moves the same dot objects the draw reads, so there is no copying.
  private sim: LayoutSimulation | null = null;
  private simActive = false;
  private physicsOn = true;
  private forces: ForceSettings = forcesOf(DEFAULT_SETTINGS);
  private display: DisplaySettings = DEFAULT_SETTINGS;
  /** The regions: their shading and names. */
  private readonly regions: RegionLayer;
  /** The view gliding to a region or to the whole graph, until it arrives. */
  private glide: { fromCenter: Pt; fromK: number; to: Camera; toCenter: Pt; start: number } | null = null;
  private dragId: string | null = null;
  private dragOrigin: Pt | null = null;
  private dragMoved = false;
  private downPos: Pt | null = null;

  private frameId: number | null = null;
  /** True while tick() runs, so a change made inside it does not schedule a second frame. */
  private inTick = false;
  private animating = false;
  private lastTickAt = 0;

  /** The note the user has marked, ringed and named at any zoom; null for none. */
  private chosenId: string | null = null;
  private hoverId: string | null = null;
  /** The dot the glow is drawn on. It outlives hoverId so the glow can fade out. */
  private hoverDot: GraphDot | null = null;
  private hoverFade = 0;
  private hoverFrom = 0;
  private hoverTarget = 0;
  private hoverStart = 0;
  private zoomTarget: { k: number; x: number; y: number } | null = null;

  // Drawing paths, rebuilt only when positions or data change (geometryVersion), not on every camera move.
  private geometryVersion = 0;
  private builtVersion = -1;
  private discPaths = new Map<string, Path2D>();
  /** The shells (notes not written yet): drawn as outlined rings, not filled discs. */
  private shellPath = new Path2D();
  /** The arcs that mark notes more than one course holds. */
  private sharedPath = new Path2D();
  private junctionPath = new Path2D();
  private linePaths: LinePaths = emptyLinePaths();
  /** Titles are measured as they come into view. Moving the dots leaves their text and font alone. */
  private title = labelsFor(LABEL_MAX_WIDTH_PX, LABEL_MAX_LINES);
  /** The notes in the order their titles are tried: the most linked first, so crowded titles keep the important ones. */
  private labelOrder: GraphDot[] = [];
  private labelFont = "";
  /** The links of the note under the pointer, with the notes at their ends; drawn on top of the dimmed rest. */
  private highlight: { id: string; version: number; ids: Set<string>; paths: LinePaths } | null = null;

  constructor(canvas: HTMLCanvasElement, callbacks: RendererCallbacks, initialCamera?: Camera | null) {
    this.canvas = canvas;
    this.regions = new RegionLayer();
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("the 2d canvas is not available");
    this.ctx = ctx;
    this.callbacks = callbacks;

    // d3-zoom supplies the panning and the zoom maths; every change only marks the canvas dirty.
    this.zoomBehavior = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent(ZOOM_EXTENT)
      // Every pan by hand is held inside the boundary round the graph. The app's own moves (the wheel's glide, Fit, a glide to a note
      // or a region) set the camera directly; the wheel's glide keeps to the boundary itself (advanceZoom).
      .constrain((transform: ZoomTransform) => {
        const kept = keepInView({ k: transform.k, x: transform.x, y: transform.y }, this.data?.dots ?? [], this.viewW, this.viewH);
        return kept.x === transform.x && kept.y === transform.y ? transform : zoomIdentity.translate(kept.x, kept.y).scale(kept.k);
      })
      .on("zoom", ({ transform }: { transform: ZoomTransform }) => {
        this.transform = transform;
        this.markDirty();
        this.callbacks.onCameraMove({ k: transform.k, x: transform.x, y: transform.y, view: { width: this.viewW, height: this.viewH } });
      });
    select(canvas)
      .call(this.zoomBehavior)
      .on("dblclick.zoom", null)
      // The wheel is handled below, with an eased glide instead of d3's jump.
      .on("wheel.zoom", null);

    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);

    if (initialCamera && [initialCamera.k, initialCamera.x, initialCamera.y].every(Number.isFinite) && initialCamera.k > 0) {
      this.hasFit = true;
      this.syncSize();
      const camera = atSize(initialCamera, this.viewW, this.viewH);
      select(canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(camera.x, camera.y).scale(camera.k));
    }

    this.resizeObserver = new ResizeObserver(() => {
      // Keep the world point at the middle of the view where it was while the window changes size.
      const { x: tx, y: ty, k } = this.transform;
      const wx = (this.viewW / 2 - tx) / k;
      const wy = (this.viewH / 2 - ty) / k;
      const hadSize = this.viewW > 0 && this.viewH > 0;
      this.syncSize();
      if (!this.hasFit) this.fit();
      else {
        if (hadSize && this.viewW > 0 && this.viewH > 0) {
          select(canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(this.viewW / 2 - wx * k, this.viewH / 2 - wy * k).scale(k));
        }
      }
      // Draw now: resizing clears the canvas, and frames are not given during a live resize.
      this.draw();
    });
    this.resizeObserver.observe(canvas);
    this.syncSize();
  }

  // ---- What the page can ask for ----

  /** Gives the renderer the dots (with places) and lines. The camera stays where it is. */
  setData(data: CanvasData): void {
    this.data = data;
    this.dotById = new Map(data.dots.map((d) => [d.id, d]));
    this.title = labelsFor(LABEL_MAX_WIDTH_PX, LABEL_MAX_LINES);
    const links = new Map<string, number>();
    for (const line of data.lines) {
      links.set(line.from, (links.get(line.from) ?? 0) + 1);
      links.set(line.to, (links.get(line.to) ?? 0) + 1);
    }
    this.labelOrder = data.dots.filter((d) => d.kind === "note").sort((x, y) => (links.get(y.id) ?? 0) - (links.get(x.id) ?? 0) || x.id.localeCompare(y.id));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const d of data.dots) {
      const x = d.x ?? 0;
      const y = d.y ?? 0;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    if (!this.hasFit && data.dots.length > 0) this.fit();
    else this.keepGraphInView();
    this.dragId = null;
    this.simActive = false;
    this.sim = createSimulation(data.dots, data.lines, {
      forces: this.forces,
      regions: data.regions ?? null,
      alphaDecay: LIVE_ALPHA_DECAY,
      center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    });
    // Starts at rest, so the first drag warms it gently instead of re-forming the whole graph.
    this.sim.alpha(REST_ALPHA);
    this.regions.setRegions(data.regions ?? null, this.style?.regionPalette ?? [], this.style?.colors.ring);
    this.regions.measure(data.dots.filter((d) => d.kind === "note"));
    this.geometryVersion++;
    this.markDirty();
  }

  /** Gives the renderer its colours and font. */
  setStyle(style: CanvasStyle): void {
    this.style = style;
    this.labelFont = `600 ${LABEL_FONT_PX}px ${style.fontFamily}`;
    // A font finishing loading can change widths even with the same family name.
    this.title = labelsFor(LABEL_MAX_WIDTH_PX, LABEL_MAX_LINES);
    this.regions.setRegions(this.data?.regions ?? null, style.regionPalette, style.colors.ring);
    this.geometryVersion++;
    this.markDirty();
  }

  /** New strengths for the layout's forces. The layout moves to meet them, whether or not the user has paused it. */
  setForces(forces: ForceSettings, reheat = true): void {
    this.forces = forces;
    this.regions.setDisplay(this.display, forces.linkDistance);
    if (this.sim === null) return;
    this.sim.setForces(forces);
    if (!reheat) return;
    this.sim.alphaTarget(0).alpha(SETTING_ALPHA);
    this.simActive = true;
    this.markDirty();
  }

  /** New display settings: the shading, the names and when titles appear. Nothing moves. */
  setDisplay(display: DisplaySettings): void {
    this.display = display;
    this.regions.setDisplay(display, this.forces.linkDistance);
    this.geometryVersion++;
    this.markDirty();
  }

  /** Physics on: dots push and pull each other as one is dragged. Off: the layout stays fixed and a dragged dot moves alone. */
  setPhysics(on: boolean): void {
    if (on === this.physicsOn) return;
    this.physicsOn = on;
    if (on && this.sim !== null) {
      // Turning it on lets the layout re-form from where it is, so the effect is visible at once.
      this.sim.alpha(0.6);
      this.simActive = true;
    } else {
      this.simActive = false;
    }
    this.markDirty();
  }

  /** Frames the whole graph: at once, or (for the Fit button) by gliding there. */
  fit(glide = false): void {
    if (this.data === null || this.data.dots.length === 0) return;
    // The page may ask for this in the same moment the graph's room changes (a side of the Library shown or closed), before
    // the resize observer has run. Taking the new size now means the observer, when it runs, finds nothing left to move.
    this.syncSize();
    const w = this.viewW;
    const h = this.viewH;
    if (w < 10 || h < 10) return; // not laid out yet; the resize observer tries again
    // The box is read from where the dots are now, so a graph that has moved since it opened is framed as it is.
    const box = this.boxOfDots();
    if (box === null) return;
    const camera = fitTransform(box, w, h, FIT_PADDING_PX, OPENING_ZOOM_CAP, FIT_TOP_PX);
    this.hasFit = true;
    if (glide) this.glideTo(camera);
    else select(this.canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(camera.x, camera.y).scale(camera.k));
  }

  /**
   * Puts the camera where a view of the graph last left it, at once; with null, frames the whole graph. For a switch between the whole
   * Library and one course, which each keep their own camera.
   */
  setCamera(camera: Camera | null): void {
    this.glide = null;
    this.zoomTarget = null;
    if (camera === null || ![camera.k, camera.x, camera.y].every(Number.isFinite) || camera.k <= 0) {
      this.fit();
      return;
    }
    this.hasFit = true;
    select(this.canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(camera.x, camera.y).scale(camera.k));
    this.keepGraphInView();
  }

  /** Zooms to a course or a section: the same move as pressing its name on the canvas, for the keyboard route (the list of regions under the canvas). */
  zoomToRegion(kind: "course" | "section", key: string): void {
    const box = this.regions.boundsOf({ kind, key }, this.dotById);
    if (box !== null) this.focusOn(box);
  }

  /** Marks a note with a ring and keeps its title on show, or (with null) marks none. Nothing moves. */
  setChosen(id: string | null): void {
    if (id === this.chosenId) return;
    this.chosenId = id;
    this.markDirty();
  }

  /**
   * Brings a note into view: the view glides to put it in the middle, zoomed in far enough to read the titles round it. A note that
   * is already well inside the view at such a zoom is left where it is, so marking a neighbour does not move the graph.
   */
  showNote(id: string): void {
    const dot = this.dotById.get(id);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (dot === undefined || w < 10 || h < 10) return;
    // A glide under way is judged by where it will end.
    const at = this.glide?.to ?? this.transform;
    const sx = (dot.x ?? 0) * at.k + at.x;
    const sy = (dot.y ?? 0) * at.k + at.y;
    const k = Math.max(at.k, NOTE_ZOOM);
    const inside = sx > NOTE_MARGIN_PX && sx < w - NOTE_MARGIN_PX && sy > NOTE_MARGIN_PX && sy < h - NOTE_MARGIN_PX;
    if (inside && k === at.k) return;
    this.glideTo({ k, x: w / 2 - (dot.x ?? 0) * k, y: h / 2 - (dot.y ?? 0) * k });
  }

  /** Glides the view to frame a region's notes (the user clicked its name). */
  private focusOn(box: Box): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w < 10 || h < 10) return;
    this.glideTo(fitTransform(box, w, h, FIT_PADDING_PX, REGION_ZOOM_CAP, FIT_TOP_PX));
  }

  /** Moves the camera back inside the boundary round the graph (keepInView), if it is outside. */
  private keepGraphInView(): void {
    if (this.viewW < 10 || this.viewH < 10) return;
    const t = this.transform;
    const kept = keepInView({ k: t.k, x: t.x, y: t.y }, this.data?.dots ?? [], this.viewW, this.viewH);
    if (kept.x !== t.x || kept.y !== t.y) select(this.canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(kept.x, kept.y).scale(kept.k));
  }

  /** The box round every dot where it is now. */
  private boxOfDots(): Box | null {
    let box: Box | null = null;
    for (const d of this.data?.dots ?? []) {
      const x = d.x ?? 0;
      const y = d.y ?? 0;
      box = box === null ? { minX: x, maxX: x, minY: y, maxY: y } : { minX: Math.min(box.minX, x), maxX: Math.max(box.maxX, x), minY: Math.min(box.minY, y), maxY: Math.max(box.maxY, y) };
    }
    return box;
  }

  /** Starts a glide to a camera. It moves the point at the middle of the view and the zoom together, so the move reads as one sweep. */
  private glideTo(to: Camera): void {
    const t = this.transform;
    this.zoomTarget = null;
    this.glide = {
      fromCenter: { x: (this.viewW / 2 - t.x) / t.k, y: (this.viewH / 2 - t.y) / t.k },
      fromK: t.k,
      to,
      toCenter: { x: (this.viewW / 2 - to.x) / to.k, y: (this.viewH / 2 - to.y) / to.k },
      start: performance.now(),
    };
    this.animating = true;
    this.markDirty();
  }

  /** Zooms about the middle of the view; used by the + and - buttons. */
  zoomBy(factor: number): void {
    const current = this.zoomTarget?.k ?? this.transform.k;
    const k = Math.min(Math.max(current * factor, ZOOM_EXTENT[0]), ZOOM_EXTENT[1]);
    this.zoomTarget = { k, x: this.viewW / 2, y: this.viewH / 2 };
    this.lastTickAt = performance.now();
    this.markDirty();
  }

  /** Where every dot is now, so the layout can be remembered across screens. */
  getPlaces(): Map<string, Pt> {
    return new Map((this.data?.dots ?? []).map((d) => [d.id, { x: d.x ?? 0, y: d.y ?? 0 }]));
  }

  getCamera(): Camera {
    return { k: this.transform.k, x: this.transform.x, y: this.transform.y };
  }

  destroy(): void {
    if (this.frameId !== null) cancelAnimationFrame(this.frameId);
    this.sim = null;
    this.simActive = false;
    this.resizeObserver.disconnect();
    select(this.canvas).on(".zoom", null);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.style.cursor = "";
  }

  // ---- Input ----

  private eventPos(e: { clientX: number; clientY: number }): Pt {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.glide = null; // the wheel takes over from a glide
    const delta = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002);
    const { x, y } = this.eventPos(e);
    const current = this.zoomTarget?.k ?? this.transform.k;
    const k = Math.min(Math.max(current * Math.exp(delta), ZOOM_EXTENT[0]), ZOOM_EXTENT[1]);
    this.zoomTarget = { k, x, y };
    this.lastTickAt = performance.now(); // the glide starts gently
    this.markDirty();
  };

  private onPointerMove = (e: PointerEvent): void => {
    const pos = this.eventPos(e);
    if (this.dragId !== null) {
      const dot = this.dotById.get(this.dragId);
      if (dot === undefined) return;
      if (!this.dragMoved && this.dragOrigin !== null && Math.hypot(pos.x - this.dragOrigin.x, pos.y - this.dragOrigin.y) > CLICK_SLOP) {
        this.dragMoved = true;
        if (this.physicsOn) {
          this.sim?.alphaTarget(DRAG_ALPHA_TARGET);
          this.simActive = true;
        }
      }
      if (this.dragMoved) {
        const { x: tx, y: ty, k } = this.transform;
        const wx = (pos.x - tx) / k;
        const wy = (pos.y - ty) / k;
        if (this.physicsOn) {
          // The simulation holds the dot under the pointer and moves the rest around it.
          dot.fx = wx;
          dot.fy = wy;
        } else {
          dot.x = wx;
          dot.y = wy;
          this.geometryVersion++;
        }
        this.markDirty();
      }
      return;
    }
    const hit = this.regions.nameAt(pos.x, pos.y) !== null ? null : this.pickAt(pos.x, pos.y);
    if ((hit?.id ?? null) !== this.hoverId) this.setHover(hit?.id ?? null);
    // A region's name can be pressed to zoom to the region.
    this.canvas.style.cursor = hit !== null || this.regions.nameAt(pos.x, pos.y) !== null ? "pointer" : "";
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const pos = this.eventPos(e);
    // A name is drawn over the dots, so a press on a name is a press on the name, not on a dot beneath it.
    const hit = this.regions.nameAt(pos.x, pos.y) !== null ? null : this.pickAt(pos.x, pos.y);
    if (hit !== null) {
      // Pressing a dot holds it. preventDefault stops the page's own mouse events, so d3 does not start a pan.
      e.preventDefault();
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Pointer capture only helps when the pointer leaves the canvas mid-drag.
      }
      this.dragId = hit.id;
      this.dragOrigin = pos;
      this.dragMoved = false;
      hit.fx = hit.x;
      hit.fy = hit.y;
      this.canvas.style.cursor = "grabbing";
      return;
    }
    this.downPos = pos;
    this.zoomTarget = null; // a pan takes over from any zoom glide
    this.glide = null;
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (this.dragId !== null) {
      const id = this.dragId;
      const moved = this.dragMoved;
      this.dragId = null;
      this.dragOrigin = null;
      this.dragMoved = false;
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Already released.
      }
      this.canvas.style.cursor = "";
      const dot = this.dotById.get(id);
      if (dot !== undefined) {
        dot.fx = null;
        dot.fy = null;
      }
      if (moved) {
        this.sim?.alphaTarget(0); // the layout cools to a new rest
        this.markDirty();
      } else {
        this.callbacks.onSelect(id);
      }
      return;
    }
    if (this.downPos === null) return;
    const pos = this.eventPos(e);
    const moved = Math.hypot(pos.x - this.downPos.x, pos.y - this.downPos.y) > CLICK_SLOP;
    this.downPos = null;
    // A press on empty space that did not move, on a region's name, zooms to the region.
    const name = moved ? null : this.regions.nameAt(pos.x, pos.y);
    const box = name === null ? null : this.regions.boundsOf(name, this.dotById);
    if (name === null || box === null) return;
    this.focusOn(box);
    this.callbacks.onRegion(name.kind, name.key);
  };

  private onPointerLeave = (): void => {
    if (this.dragId !== null) return; // pointer capture keeps the drag going
    this.downPos = null;
    this.setHover(null);
  };

  /** The note's dot nearest to a screen point, if it is close enough to touch. */
  private pickAt(px: number, py: number): GraphDot | null {
    if (this.data === null) return null;
    const { x: tx, y: ty, k } = this.transform;
    const notes = this.data.dots.filter((d) => d.kind === "note").map((d) => ({ dot: d, x: (d.x ?? 0) * k + tx, y: (d.y ?? 0) * k + ty }));
    return pickNearest(notes, px, py, NODE_RADIUS * k + PICKING_PAD)?.dot ?? null;
  }

  private setHover(id: string | null): void {
    if (id === this.hoverId && this.hoverTarget === (id !== null ? 1 : 0)) return;
    this.hoverId = id;
    if (id !== null) this.hoverDot = this.dotById.get(id) ?? null;
    this.hoverFrom = this.hoverFade;
    this.hoverTarget = id !== null ? 1 : 0;
    this.hoverStart = performance.now();
    this.animating = true;
    this.markDirty();
  }

  // ---- The frame loop ----

  private markDirty(): void {
    if (this.frameId === null && !this.inTick) {
      this.frameId = requestAnimationFrame(() => {
        this.frameId = null;
        this.tick();
      });
    }
  }

  private tick(): void {
    this.inTick = true;
    try {
      const now = performance.now();
      const dt = Math.min(Math.max(now - this.lastTickAt, 8), 100);
      this.lastTickAt = now;
      const hovering = this.advanceHover();
      const zooming = this.advanceZoom(dt);
      const gliding = this.advanceGlide();
      const moving = this.advanceSim();
      this.draw();
      // Frames keep coming only while something moves; a still graph schedules none.
      this.animating = hovering || zooming || gliding || moving;
    } finally {
      this.inTick = false;
    }
    if (this.animating) {
      this.frameId = requestAnimationFrame(() => {
        this.frameId = null;
        this.tick();
      });
    }
  }

  /** One step of the live layout; true while it is still moving. */
  private advanceSim(): boolean {
    if (this.sim === null || !this.simActive) return false;
    this.sim.tick();
    this.geometryVersion++;
    if (this.dragId === null && this.sim.alpha() < REST_ALPHA) {
      this.simActive = false;
      // At rest the notes' spacing is known again, for the fade from names to titles.
      this.regions.measure((this.data?.dots ?? []).filter((d) => d.kind === "note"));
      return false;
    }
    return true;
  }

  /** One step of the glide to a region: the zoom and the point at the view's middle both ease out. */
  private advanceGlide(): boolean {
    const g = this.glide;
    if (g === null) return false;
    const t = Math.min((performance.now() - g.start) / GLIDE_MS, 1);
    const eased = 1 - (1 - t) ** 3;
    // The zoom changes by a constant ratio each moment, so it feels even; the middle point moves in a straight line.
    const k = g.fromK * (g.to.k / g.fromK) ** eased;
    const cx = g.fromCenter.x + (g.toCenter.x - g.fromCenter.x) * eased;
    const cy = g.fromCenter.y + (g.toCenter.y - g.fromCenter.y) * eased;
    select(this.canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(this.viewW / 2 - cx * k, this.viewH / 2 - cy * k).scale(k));
    if (t >= 1) this.glide = null;
    return t < 1;
  }

  private advanceHover(): boolean {
    if (this.hoverFade === this.hoverTarget) return false;
    const t = Math.min((performance.now() - this.hoverStart) / HOVER_FADE_MS, 1);
    this.hoverFade = this.hoverFrom + (this.hoverTarget - this.hoverFrom) * t;
    if (this.hoverTarget === 0 && this.hoverFade === 0) this.hoverDot = null;
    return t < 1;
  }

  /** Eases the zoom toward the wheel's target, keeping the point under the cursor still. */
  private advanceZoom(dt: number): boolean {
    const target = this.zoomTarget;
    if (target === null) return false;
    const t = this.transform;
    const blend = 1 - Math.exp(-dt / ZOOM_EASE_MS);
    let k = t.k + (target.k - t.k) * blend;
    let done = false;
    if (Math.abs(target.k - k) / target.k < 0.002) {
      k = target.k;
      done = true;
    }
    const scale = k / t.k;
    // Zooming in over empty space would push the graph away from the cursor; it stops at the boundary round the graph instead.
    const kept = keepInView({ k, x: target.x - (target.x - t.x) * scale, y: target.y - (target.y - t.y) * scale }, this.data?.dots ?? [], this.viewW, this.viewH);
    if (done) this.zoomTarget = null;
    select(this.canvas).call(this.zoomBehavior.transform, zoomIdentity.translate(kept.x, kept.y).scale(k));
    return !done;
  }

  // ---- Sizes and geometry ----

  private syncSize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewW = w;
    this.viewH = h;
  }

  /** Builds the dots' and lines' paths from the current places. Runs only when a place or the data changed. */
  private buildGeometry(): void {
    this.builtVersion = this.geometryVersion;
    const data = this.data;
    const style = this.style;
    if (data === null || style === null) return;

    this.discPaths = new Map();
    this.shellPath = new Path2D();
    this.sharedPath = new Path2D();
    this.junctionPath = new Path2D();
    for (const d of data.dots) {
      const x = d.x ?? 0;
      const y = d.y ?? 0;
      if (d.shared === true) {
        const r = NODE_RADIUS + SHARED_GAP;
        for (const middle of [Math.PI * 1.25, Math.PI * 0.25]) {
          this.sharedPath.moveTo(x + r * Math.cos(middle - SHARED_ARC / 2), y + r * Math.sin(middle - SHARED_ARC / 2));
          this.sharedPath.arc(x, y, r, middle - SHARED_ARC / 2, middle + SHARED_ARC / 2);
        }
      }
      if (d.kind === "junction") {
        this.junctionPath.moveTo(x + JUNCTION_RADIUS, y);
        this.junctionPath.arc(x, y, JUNCTION_RADIUS, 0, Math.PI * 2);
        continue;
      }
      if (d.shell === true) {
        this.shellPath.moveTo(x + NODE_RADIUS, y);
        this.shellPath.arc(x, y, NODE_RADIUS, 0, Math.PI * 2);
        continue;
      }
      const color = style.dotColors.get(d.id) ?? "#888888";
      let path = this.discPaths.get(color);
      if (path === undefined) {
        path = new Path2D();
        this.discPaths.set(color, path);
      }
      path.moveTo(x + NODE_RADIUS, y);
      path.arc(x, y, NODE_RADIUS, 0, Math.PI * 2);
    }

    this.linePaths = this.pathsOf(data.lines);
  }

  /** The paths of a set of lines, drawn from the dots' current places. */
  private pathsOf(lines: readonly GraphLine[]): LinePaths {
    const paths = emptyLinePaths();
    for (const line of lines) {
      const a = this.dotById.get(line.from);
      const b = this.dotById.get(line.to);
      if (a === undefined || b === undefined) continue;
      const from = { x: a.x ?? 0, y: a.y ?? 0 };
      const to = { x: b.x ?? 0, y: b.y ?? 0 };
      switch (line.kind) {
        case "prerequisite": {
          const g = arrowGeometry(from, to, NODE_RADIUS, NODE_RADIUS, ARROW_LENGTH);
          if (g !== null) addArrow(paths.prerequisiteShafts, paths.prerequisiteHeads, g);
          break;
        }
        case "premise": {
          // Ends at the junction's centre, with no head: the premises meet in a point.
          const g = arrowGeometry(from, to, NODE_RADIUS, 0, ARROW_LENGTH);
          if (g !== null) {
            paths.argumentShafts.moveTo(g.shaftFrom.x, g.shaftFrom.y);
            paths.argumentShafts.lineTo(g.tip.x, g.tip.y);
          }
          break;
        }
        case "conclusion": {
          const g = arrowGeometry(from, to, 0, NODE_RADIUS, ARROW_LENGTH);
          if (g !== null) addArrow(paths.argumentShafts, paths.argumentHeads, g);
          break;
        }
        case "kindOf": {
          const g = arrowGeometry(from, to, NODE_RADIUS, NODE_RADIUS, 0);
          if (g !== null) {
            paths.kindOfShafts.moveTo(g.shaftFrom.x, g.shaftFrom.y);
            paths.kindOfShafts.lineTo(g.tip.x, g.tip.y);
          }
          break;
        }
      }
    }
    return paths;
  }

  /**
   * The links of one note, and the dots at their ends. An argument's lines go together: a note
   * that is a premise lights the whole argument (its other premises and its conclusion).
   */
  private highlightOf(id: string): { ids: Set<string>; paths: LinePaths } {
    const lines = this.data?.lines ?? [];
    const own = lines.filter((l) => l.from === id || l.to === id);
    const junctions = new Set(own.flatMap((l) => [l.from, l.to]).filter(isJunction));
    const chosen = lines.filter((l) => own.includes(l) || junctions.has(l.from) || junctions.has(l.to));
    return { ids: new Set([id, ...chosen.flatMap((l) => [l.from, l.to])]), paths: this.pathsOf(chosen) };
  }

  /** One frame: every layer under the same camera, then the titles in screen pixels. */
  private draw(): void {
    const data = this.data;
    const style = this.style;
    const ctx = this.ctx;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (data === null || style === null) return;
    if (this.builtVersion !== this.geometryVersion) this.buildGeometry();

    const { x: tx, y: ty, k } = this.transform;
    const colors = style.colors;
    // While a note is pointed at, everything not linked to it fades back.
    const fade = this.hoverDot !== null ? this.hoverFade : 0;
    const highlight = fade > 0.02 && this.hoverDot !== null ? this.highlightFor(this.hoverDot.id) : null;
    const baseAlpha = 1 - (1 - DIM_ALPHA) * (highlight === null ? 0 : fade);

    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty);
    // The regions' colour lies under everything else.
    this.regions.drawShading(ctx, this.dotById, this.geometryVersion, k);
    ctx.globalAlpha = baseAlpha * LINE_REST_ALPHA;
    this.drawLines(this.linePaths, colors, k, 1);
    // The small dots where an argument's premises meet, as faint as the lines they join.
    ctx.fillStyle = colors.argument;
    ctx.fill(this.junctionPath);
    ctx.globalAlpha = baseAlpha;
    this.drawDiscs(this.discPaths, colors.ring, k);
    this.drawShells(this.shellPath, colors, k);
    ctx.globalAlpha = baseAlpha * SHARED_ALPHA;
    ctx.strokeStyle = colors.label;
    ctx.lineWidth = SHARED_WIDTH_PX / k;
    ctx.lineCap = "round";
    ctx.stroke(this.sharedPath);
    ctx.globalAlpha = 1;

    // The pointed-at note's links, drawn again at full strength and a little thicker.
    if (highlight !== null) {
      ctx.globalAlpha = fade;
      this.drawLines(highlight.paths, colors, k, HIGHLIGHT_THICKNESS);
      const discs = new Map<string, Path2D>();
      const shells = new Path2D();
      for (const id of highlight.ids) {
        const d = this.dotById.get(id);
        if (d === undefined || d.kind !== "note") continue;
        if (d.shell === true) {
          shells.moveTo((d.x ?? 0) + NODE_RADIUS, d.y ?? 0);
          shells.arc(d.x ?? 0, d.y ?? 0, NODE_RADIUS, 0, Math.PI * 2);
          continue;
        }
        const color = style.dotColors.get(id) ?? "#888888";
        const path = discs.get(color) ?? new Path2D();
        path.moveTo((d.x ?? 0) + NODE_RADIUS, d.y ?? 0);
        path.arc(d.x ?? 0, d.y ?? 0, NODE_RADIUS, 0, Math.PI * 2);
        discs.set(color, path);
      }
      this.drawDiscs(discs, colors.ring, k);
      this.drawShells(shells, colors, k);
      ctx.globalAlpha = 1;
    }

    // The dot under the pointer: a soft halo in its own colour.
    const hovered = this.hoverDot;
    if (hovered !== null && this.hoverFade > 0.02) {
      const x = hovered.x ?? 0;
      const y = hovered.y ?? 0;
      const color = style.dotColors.get(hovered.id) ?? "#888888";
      const outer = NODE_RADIUS * GLOW_SCALE;
      const glow = ctx.createRadialGradient(x, y, NODE_RADIUS, x, y, outer);
      glow.addColorStop(0, rgba(color, GLOW_ALPHA * this.hoverFade));
      glow.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, outer, 0, Math.PI * 2);
      ctx.arc(x, y, NODE_RADIUS, 0, Math.PI * 2, true);
      ctx.fill("evenodd");
    }

    // The marked note: a ring in the theme's blue, the same thickness on screen at any zoom.
    const chosen = this.chosenId === null ? undefined : this.dotById.get(this.chosenId);
    if (chosen !== undefined) {
      ctx.beginPath();
      ctx.arc(chosen.x ?? 0, chosen.y ?? 0, NODE_RADIUS + CHOSEN_GAP_PX / k, 0, Math.PI * 2);
      ctx.lineWidth = CHOSEN_WIDTH_PX / k;
      ctx.strokeStyle = colors.chosen;
      ctx.stroke();
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The names of courses and sections are placed before the titles, with a halo, so they stay readable over dots and lines,
    // and the titles then keep clear of them.
    const buttons = { minX: w - ZOOM_BUTTONS_PX.width, maxX: w, minY: 0, maxY: ZOOM_BUTTONS_PX.height };
    this.regions.drawNames(ctx, this.transform, { width: w, height: h, buttons }, style.fontFamily, colors.ring, this.dotById);
    this.drawTitles(highlight?.ids ?? null, fade, this.regions.drawnBoxes());
    // The screenshot runner (scripts/design-tour/graph-large.json) asks for the names' places by setting this on the page; nothing else does.
    if (document.documentElement.dataset["graphNames"] === "on") this.canvas.dataset["regionNames"] = JSON.stringify(this.regions.nameBoxes());
  }

  /** The highlight of one note, rebuilt only when the note or the dots' places change. */
  private highlightFor(id: string): { ids: Set<string>; paths: LinePaths } {
    if (this.highlight === null || this.highlight.id !== id || this.highlight.version !== this.geometryVersion) {
      this.highlight = { id, version: this.geometryVersion, ...this.highlightOf(id) };
    }
    return this.highlight;
  }

  private drawLines(paths: LinePaths, colors: CanvasColors, k: number, thickness: number): void {
    const ctx = this.ctx;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = colors.prerequisite;
    ctx.fillStyle = colors.prerequisite;
    ctx.lineWidth = (WIDTH_PREREQUISITE * thickness) / k;
    ctx.stroke(paths.prerequisiteShafts);
    ctx.fill(paths.prerequisiteHeads);

    ctx.strokeStyle = colors.argument;
    ctx.fillStyle = colors.argument;
    ctx.lineWidth = (WIDTH_ARGUMENT * thickness) / k;
    ctx.stroke(paths.argumentShafts);
    ctx.fill(paths.argumentHeads);

    ctx.strokeStyle = colors.kindOf;
    ctx.lineWidth = (WIDTH_KIND_OF * thickness) / k;
    ctx.setLineDash(KIND_OF_DASH);
    ctx.stroke(paths.kindOfShafts);
    ctx.setLineDash([]);
  }

  /** The notes' dots, one fill for each colour, with a thin outline in the panel's colour. */
  private drawDiscs(discs: ReadonlyMap<string, Path2D>, ring: string, k: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = ring;
    ctx.lineWidth = 1.2 / k;
    for (const [color, path] of discs) {
      ctx.fillStyle = color;
      ctx.fill(path);
      ctx.stroke(path);
    }
  }

  /** The shells (notes not written yet): the page's colour inside a pale ring, so they read as empty beside the filled discs. */
  private drawShells(shells: Path2D, colors: CanvasColors, k: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = colors.ring;
    ctx.fill(shells);
    ctx.strokeStyle = colors.shell;
    ctx.lineWidth = 1.4 / k;
    ctx.stroke(shells);
  }

  /**
   * The notes' titles, at one readable size whatever the zoom. A title is drawn only if it
   * would not touch one already placed, a course's or section's name, or sit on a dot, so crowded graphs show the most
   * linked notes' titles and the rest appear as the view zooms in. The pointed-at note's
   * title and the marked note's are always drawn, in full, and the titles of the notes linked to the pointed-at one come next.
   */
  private drawTitles(linked: ReadonlySet<string> | null, fade: number, names: readonly Box[]): void {
    const style = this.style;
    const ctx = this.ctx;
    if (style === null) return;
    const { x: tx, y: ty, k } = this.transform;
    const alpha = nameAlphas(this.regions.spacingOnScreen(k), this.display.titleSpacing).title;
    const hovered = this.hoverDot !== null && fade > 0.02 ? this.hoverDot : null;
    const chosen = this.chosenId === null || this.chosenId === hovered?.id ? null : (this.dotById.get(this.chosenId) ?? null);
    if (alpha < 0.01 && hovered === null && chosen === null) return;
    const viewW = this.canvas.clientWidth;
    const viewH = this.canvas.clientHeight;
    const radius = NODE_RADIUS * k;

    const screen = (d: GraphDot): Pt => ({ x: (d.x ?? 0) * k + tx, y: (d.y ?? 0) * k + ty });
    const dotsOnScreen = this.labelOrder.map((d) => ({ id: d.id, ...screen(d) }));
    const taken: Rect[] = names.map((b) => ({ x0: b.minX, y0: b.minY, x1: b.maxX, y1: b.maxY }));
    const clear = (r: Rect, ownId: string): boolean =>
      taken.every((t) => !overlaps(r, t)) &&
      dotsOnScreen.every((p) => p.id === ownId || !overlaps(r, { x0: p.x - radius - 2, y0: p.y - radius - 2, x1: p.x + radius + 2, y1: p.y + radius + 2 }));

    ctx.font = this.labelFont;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3.5;

    /** Where a title can sit: under its dot, above it, or to its right. The first that is clear is used. */
    const SPOTS = ["below", "above", "right"] as const;
    interface Spot {
      /** The space the title takes, with its clear margin. */
      rect: Rect;
      /** Where the first line is drawn, and how the lines are aligned to that x. */
      x: number;
      top: number;
      align: CanvasTextAlign;
    }
    const spotOf = (d: GraphDot, label: Label, where: (typeof SPOTS)[number]): Spot => {
      const p = screen(d);
      const height = label.lines.length * LABEL_LINE_PX;
      const pad = LABEL_CLEARANCE_PX / 2;
      if (where === "right") {
        const x = p.x + radius + LABEL_GAP_PX;
        const top = p.y - height / 2;
        return { rect: { x0: x - pad, y0: top - pad, x1: x + label.width + pad, y1: top + height + pad }, x, top, align: "left" };
      }
      const top = where === "below" ? p.y + radius + LABEL_GAP_PX : p.y - radius - LABEL_GAP_PX - height;
      const half = label.width / 2 + pad;
      return { rect: { x0: p.x - half, y0: top - pad, x1: p.x + half, y1: top + height + pad }, x: p.x, top, align: "center" };
    };
    const draw = (spot: Spot, label: Label, color: string, opacity: number): void => {
      ctx.globalAlpha = opacity;
      ctx.textAlign = spot.align;
      ctx.strokeStyle = style.colors.ring;
      ctx.fillStyle = color;
      label.lines.forEach((line, i) => {
        ctx.strokeText(line, spot.x, spot.top + i * LABEL_LINE_PX);
        ctx.fillText(line, spot.x, spot.top + i * LABEL_LINE_PX);
      });
    };

    // The pointed-at title first, whole, so nothing placed after it can cover it.
    if (hovered !== null) {
      const full = this.fullLabel(hovered);
      const spot = spotOf(hovered, full, "below");
      taken.push(spot.rect);
      draw(spot, full, style.colors.hoverLabel, fade);
    }
    // The marked note's title is on show at any zoom, whole, so the note can be told from its neighbours.
    if (chosen !== null) {
      const full = this.fullLabel(chosen);
      const spot = spotOf(chosen, full, "below");
      taken.push(spot.rect);
      draw(spot, full, style.colors.hoverLabel, 1);
    }
    // Then the titles of the notes linked to it, then the rest, the most linked first.
    if (alpha === 0) {
      ctx.globalAlpha = 1;
      return;
    }
    const measure = (text: string): number => ctx.measureText(text).width;
    const order = linked === null ? this.labelOrder : [...this.labelOrder].sort((x, y) => Number(!linked.has(x.id)) - Number(!linked.has(y.id)));
    for (const d of order) {
      if (d.id === hovered?.id || d.id === chosen?.id) continue;
      const p = screen(d);
      if (p.x < -LABEL_MAX_WIDTH_PX || p.x > viewW + LABEL_MAX_WIDTH_PX || p.y < -radius || p.y > viewH + radius) continue;
      const label = this.title(d.label, measure);
      const spot = SPOTS.map((where) => spotOf(d, label, where)).find((s) => clear(s.rect, d.id));
      if (spot === undefined) continue;
      taken.push(spot.rect);
      const isLinked = linked === null || linked.has(d.id);
      draw(spot, label, isLinked && linked !== null ? style.colors.hoverLabel : style.colors.label, alpha * (isLinked ? 1 : 1 - (1 - DIM_ALPHA) * fade));
    }
    ctx.globalAlpha = 1;
  }

  /** A note's whole title, wrapped wide, for the one under the pointer. */
  private fullLabel(dot: GraphDot): Label {
    const ctx = this.ctx;
    const before = ctx.font;
    ctx.font = this.labelFont;
    const label = labelOf((s) => ctx.measureText(s).width, dot.label, HOVER_LABEL_MAX_WIDTH_PX, 6);
    ctx.font = before;
    return label;
  }
}

/** The paths of the three kinds of line and their arrowheads. */
interface LinePaths {
  prerequisiteShafts: Path2D;
  prerequisiteHeads: Path2D;
  argumentShafts: Path2D;
  argumentHeads: Path2D;
  kindOfShafts: Path2D;
}

const emptyLinePaths = (): LinePaths => ({
  prerequisiteShafts: new Path2D(),
  prerequisiteHeads: new Path2D(),
  argumentShafts: new Path2D(),
  argumentHeads: new Path2D(),
  kindOfShafts: new Path2D(),
});

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const overlaps = (a: Rect, b: Rect): boolean => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

function addArrow(shafts: Path2D, heads: Path2D, g: ArrowGeom): void {
  shafts.moveTo(g.shaftFrom.x, g.shaftFrom.y);
  shafts.lineTo(g.shaftTo.x, g.shaftTo.y);
  heads.moveTo(g.tip.x, g.tip.y);
  heads.lineTo(g.left.x, g.left.y);
  heads.lineTo(g.right.x, g.right.y);
  heads.closePath();
}
