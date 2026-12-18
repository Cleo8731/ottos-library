// The handwriting pad of a paper item (the user, 2026-12-06), with its drawing tools (stage 5 of the answer-input plan, docs/later.md):
// pages the user writes and draws on with a pen or a mouse, beside the problem.
// The pad is a window onto one page at a time (A4's shape, in its own units, INK_PAGE), which the user zooms and moves around, so no
// scroll bar is needed and a zoomed-in page holds small writing. The arrows under the page turn the pages.
//   - Zoom: a mouse's scroll wheel, a trackpad's pinch (Ctrl+scroll), two fingers on a touch screen, or the buttons in the corner. The
//     point under the pointer stays where it is.
//   - Move: two fingers on a trackpad, two fingers on a touch screen, the middle mouse button, or Space held while dragging.
// A pen's pressure sets a stroke's width, on top of the width chosen in the tool bar. Once a pen has touched the pad, one finger moves
// the page instead of drawing, so a palm resting on a touch screen leaves no marks. The eraser takes away whole marks it passes over, as
// does the eraser end of a pen.
// The drawing tools add typed words, lines, arrows, boxes, ovals and axes (shared/ink.ts). A line or an arrow that starts or ends on a box,
// an oval or words is joined to it and follows it when it moves (shared/ink-shapes.ts). The shape just drawn stays chosen, so its handles
// can be dragged at once, and dragging a line's middle bends it. Select chooses marks (a press, Shift and a press, or a frame dragged
// around them) to move, reshape, delete or give another width; a double-click on a box, an oval or words changes their words.
// Every change is one step that Undo takes back (Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z to redo).
// The pages are kept as marks, and turned into pictures for the judge only when the work is handed in (renderInkPages, ink-draw.ts).
import { ChevronDown, ChevronLeft, ChevronRight, Circle, Eraser, Minus, MousePointer2, MoveUpRight, PenLine, Plus, Redo, Slash, Square, Type, Undo } from "lucide-react";
import { HelpTip } from "../HelpTip.tsx";
import { Popover } from "../materials/Popover.tsx";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { INK_PAGE, isShape, type InkBox, type InkDoc, type InkLabel, type InkLine, type InkMark, type InkShape } from "../../shared/ink.ts";
import {
  areaOf,
  BOX_TEXT_SIZE,
  boundsOf,
  dragged,
  endsOf,
  handleAt,
  handlesOf,
  idsOf,
  joinable,
  joinAt,
  LABEL_SIZE,
  LINE_HEIGHT,
  markAt,
  MIN_SIDE,
  moveMarks,
  rectFrom,
  settled,
  textWidthOf,
  touchesMark,
  within,
  type Handle,
  type Measure,
  type Pt,
} from "../../shared/ink-shapes.ts";
import { drawMarks, drawStroke, INK_COLOUR, measureWith } from "./ink-draw.ts";
import { useHostWindow } from "../host-window.ts";
import "../materials/materials.css";
import "./ink.css";

/** The line widths at full pressure, in page units (a page is 1000 wide). Medium is the width strokes had before there was a choice. */
const WIDTHS = [
  { name: "Fine", w: 2 },
  { name: "Medium", w: 3.4 },
  { name: "Thick", w: 6 },
] as const;
const MEDIUM = 3.4;
/** How near the eraser must pass to a mark to take it away, in screen pixels, so it feels the same at every zoom. */
const ERASER_REACH_PX = 9;
/** How near a press must come to a mark to take hold of it, in screen pixels. */
const GRAB_PX = 6;
/** How near a press must come to a chosen shape's handle to take hold of it, in screen pixels. */
const HANDLE_PX = 9;
/** A drag shorter than this, in screen pixels, is a click. */
const CLICK_PX = 4;
/** The size of a box, an oval or axes made with a click instead of a drag, in page units. */
const CLICKED_SIZE = { box: [180, 90], oval: [180, 100], axes: [440, 330] } as const;
/** The grid's spacing, in page units: a guide for the eye that is never part of the pictures the judge reads. */
const GRID = 50;
/** The space kept around the page when it fits the window's width, in screen pixels. */
const MARGIN = 14;
/** How far the page zooms, as a share of the zoom that fits its width to the window. */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 6;
/** One notch of a mouse wheel, or one press of a zoom button. */
const ZOOM_STEP = 1.2;

type Tool = "select" | "pen" | "eraser" | "text" | "line" | "arrow" | "box" | "oval" | "axes";
type ShapeTool = "line" | "arrow" | "box" | "oval" | "axes";
const isShapeTool = (t: Tool): t is ShapeTool => t === "line" || t === "arrow" || t === "box" || t === "oval" || t === "axes";
/** The tools whose marks have a line width. */
const usesWidth = (t: Tool): boolean => t === "pen" || isShapeTool(t);

/** Two lines meeting in a corner, each ending in an arrowhead, drawn as lucide draws its icons: the Axes tool's icon. */
function AxesIcon(): ReactElement {
  return (
    <svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 3v16h16" />
      <path d="M2 6l3-3 3 3" />
      <path d="M18 16l3 3-3 3" />
    </svg>
  );
}

const ICON = { size: 17, "aria-hidden": true } as const;
/** The tools, in the tool bar's two groups: what is used on any mark, then the shapes. */
const TOOLS: readonly { tool: Tool; name: string; title?: string; icon: ReactElement }[] = [
  { tool: "select", name: "Select", icon: <MousePointer2 {...ICON} /> },
  { tool: "pen", name: "Pen", icon: <PenLine {...ICON} /> },
  { tool: "eraser", name: "Eraser", title: "Eraser: takes away each mark it passes over", icon: <Eraser {...ICON} /> },
  { tool: "text", name: "Text", icon: <Type {...ICON} /> },
  { tool: "line", name: "Line", icon: <Slash {...ICON} /> },
  { tool: "arrow", name: "Arrow", icon: <MoveUpRight {...ICON} /> },
  { tool: "box", name: "Box", icon: <Square {...ICON} /> },
  { tool: "oval", name: "Oval", icon: <Circle {...ICON} /> },
  { tool: "axes", name: "Axes", icon: <AxesIcon /> },
];

/** A document with one empty page, for an item with no handwriting yet. */
export const emptyInk = (): InkDoc => ({ version: 2, pages: [[]] });

/** Whether any page holds a mark. */
export const hasInk = (doc: InkDoc): boolean => doc.pages.some((p) => p.length > 0);

/** An id for a new shape, unique on its page for any number of shapes a person draws. */
const newId = (): string => Math.random().toString(36).slice(2, 10);

/** The dot that stands for a line width. */
const dotStyle = (w: number): CSSProperties => ({ width: w * 1.6 + 1, height: w * 1.6 + 1 });

/** The steps Undo and Redo walk through: each a whole document, which is small enough to keep as it was. */
function useHistory(initial: InkDoc, onChange: (doc: InkDoc) => void) {
  const [doc, setDoc] = useState(initial);
  /** The newest document, which a second change in the same event builds on before the pad is drawn again. */
  const current = useRef(initial);
  const past = useRef<InkDoc[]>([]);
  const future = useRef<InkDoc[]>([]);
  const apply = (next: InkDoc): void => {
    current.current = next;
    setDoc(next);
    onChange(next);
  };
  return {
    doc,
    current,
    commit: (next: InkDoc): void => {
      past.current.push(current.current);
      future.current = [];
      apply(next);
    },
    undo: (): void => {
      const prev = past.current.pop();
      if (prev === undefined) return;
      future.current.push(current.current);
      apply(prev);
    },
    redo: (): void => {
      const next = future.current.pop();
      if (next === undefined) return;
      past.current.push(current.current);
      apply(next);
    },
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  };
}

/** Where the page sits in the window: its zoom (1 fits its width to the window) and its top-left corner, in screen pixels. */
interface View {
  zoom: number;
  x: number;
  y: number;
}

/** The range a page's corner may take along one side of the window, so the page never leaves it: centred room when it is smaller, and
 *  no gap past its edge when it is larger. */
function keepIn(at: number, window: number, page: number): number {
  const a = MARGIN;
  const b = window - page - MARGIN;
  return Math.min(Math.max(a, b), Math.max(Math.min(a, b), at));
}

/** A wheel event from a mouse's wheel (whole notches of 120), as opposed to a trackpad's two fingers (any amounts, often sideways too). */
const wheelNotch = (e: WheelEvent): boolean => {
  const notch = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0;
  return e.deltaX === 0 && notch !== 0 && Math.abs(notch) % 120 === 0;
};

/** A drag on the page that is not a stroke: moving the chosen marks, reshaping one by a handle, drawing a new shape, or a frame that chooses. */
type Draft =
  | { kind: "move"; pointer: number; from: Pt; to: Pt; chosen: ReadonlySet<number>; collapseTo: number | null }
  | { kind: "handle"; pointer: number; index: number; handle: Handle; from: Pt; to: Pt; join: string | null }
  | { kind: "new"; pointer: number; tool: ShapeTool; from: Pt; to: Pt; joinA: string | null; joinB: string | null }
  | { kind: "frame"; pointer: number; from: Pt; to: Pt; add: boolean };

/** Words being typed: into the box, oval or words at `index`, or into new words not yet on the page (index null). */
interface Typing {
  index: number | null;
  mark: InkLabel | InkBox;
  text: string;
}

const typable = (m: InkMark | undefined): m is InkLabel | InkBox => m !== undefined && isShape(m) && (m.kind === "label" || m.kind === "box" || m.kind === "oval");

/** The end of a line being drawn with Shift held: on the nearest of the eight directions of a compass rose. */
function straightened(from: Pt, x: number, y: number): Pt {
  const len = Math.hypot(x - from[0], y - from[1]);
  const angle = Math.round(Math.atan2(y - from[1], x - from[0]) / (Math.PI / 4)) * (Math.PI / 4);
  return [from[0] + len * Math.cos(angle), from[1] + len * Math.sin(angle)];
}

/** The far corner of a box or an oval being drawn with Shift held: the corner of a square. */
function squared(from: Pt, x: number, y: number): Pt {
  const side = Math.max(Math.abs(x - from[0]), Math.abs(y - from[1]));
  return [from[0] + Math.sign(x - from[0] || 1) * side, from[1] + Math.sign(y - from[1] || 1) * side];
}

/** The shape a drag with a shape tool makes; a click makes a box, an oval or axes of the usual size around it, and no line. */
function madeShape(d: Extract<Draft, { kind: "new" }>, width: number, clicked: boolean, id: string): InkShape | null {
  if (d.tool === "line" || d.tool === "arrow") {
    if (clicked) return null;
    const end = (p: Pt, to: string | null) => (to === null ? { x: p[0], y: p[1] } : { x: p[0], y: p[1], to });
    return { kind: "line", id, a: end(d.from, d.joinA), b: end(d.to, d.joinB), head: d.tool === "arrow" ? "end" : "none", w: width };
  }
  let r = rectFrom(d.from[0], d.from[1], d.to[0], d.to[1]);
  if (clicked) {
    const [w, h] = CLICKED_SIZE[d.tool];
    r = { x: Math.min(Math.max(0, d.from[0] - w / 2), INK_PAGE.width - w), y: Math.min(Math.max(0, d.from[1] - h / 2), INK_PAGE.height - h), w, h };
  }
  const area = { x: r.x, y: r.y, width: Math.max(r.w, MIN_SIDE), height: Math.max(r.h, MIN_SIDE) };
  return d.tool === "axes" ? { kind: "axes", id, ...area, w: width } : { kind: d.tool, id, ...area, text: "", w: width };
}

interface WindowProps {
  marks: InkMark[];
  tool: Tool;
  width: number;
  disabled: boolean;
  /** A pen has touched the pad: one finger moves the page from now on. */
  penSeen: boolean;
  onPen: () => void;
  /** Changes the page as one step that Undo takes back, from the page as it is now; returns the page after the change. */
  onEdit: (change: (page: InkMark[]) => InkMark[]) => InkMark[];
  /** The chosen marks, as places in the page's list. */
  chosen: readonly number[];
  onChoose: (indexes: number[]) => void;
  measure: Measure;
  /** The zoom changed, for the percentage in the corner. */
  onZoom: (zoom: number) => void;
  /** Set by the window: the zoom buttons' way in (a factor, or null to fit the width again). */
  zoomRef: { current: ((factor: number | null) => void) | null };
  /** Set by the window: Enter's way in, to type in the chosen box, oval or words. */
  typeRef: { current: ((index: number) => void) | null };
}

/** The window onto one page: a canvas the window's size, redrawn from the page's marks and the view whenever either changes. */
function PageWindow({ marks, tool, width, disabled, penSeen, onPen, onEdit, chosen, onChoose, measure, onZoom, zoomRef, typeRef }: WindowProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const view = useRef<View>({ zoom: 1, x: MARGIN, y: MARGIN });
  /** The stroke being written, in page units, and the pointer that writes it; or the marks the eraser has passed over so far. */
  const live = useRef<{ pointer: number; points: number[]; erasing: boolean; erased: Set<number> } | null>(null);
  /** Any other drag on the page. */
  const draft = useRef<Draft | null>(null);
  /** A drag that moves the page: the pointer and where it was last. */
  const moving = useRef<{ pointer: number; x: number; y: number } | null>(null);
  /** The fingers on a touch screen, and the pinch they make when there are two. */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; midX: number; midY: number; start: View } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  /** What the mouse is over, for the pointer's shape: a mark, a handle that resizes one way or the other, or a line's handle. */
  const [hover, setHover] = useState("");
  const [typing, setTyping] = useState<Typing | null>(null);
  const typingRef = useRef<Typing | null>(null);
  /** Changes when the view moves while words are typed, so the box they are typed in follows the page. */
  const [, setViewTick] = useState(0);
  /** When the wheel last moved like a trackpad: a notch-sized step soon after is part of the same two-finger move, not a mouse's zoom. */
  const trackpadAt = useRef(0);
  const frame = useRef(0);
  // The window the pad is in (it may be popped out): its frames, its pixel ratio and its size watcher, which go on while the app's own
  // window is minimised.
  const host = useHostWindow();

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const measureBox = (): void => setSize({ w: el.clientWidth, h: el.clientHeight });
    const observer = new host.ResizeObserver(measureBox);
    observer.observe(el);
    measureBox();
    return () => observer.disconnect();
  }, [host]);

  /** Screen pixels per page unit at the zoom that fits the page's width to the window. */
  const fit = size.w > 0 ? (size.w - 2 * MARGIN) / INK_PAGE.width : 1;
  const scaleOf = (v: View): number => fit * v.zoom;

  /** The view moved so the page stays in the window. */
  const kept = (v: View): View => {
    const s = fit * v.zoom;
    return { zoom: v.zoom, x: keepIn(v.x, size.w, INK_PAGE.width * s), y: keepIn(v.y, size.h, INK_PAGE.height * s) };
  };

  /** A chosen shape's reshaping as it stands, given where its handle has been dragged to. */
  function reshaped(m: InkShape, d: Extract<Draft, { kind: "handle" }>, byId: ReadonlyMap<string, InkShape>): InkShape {
    const [x, y] = d.to;
    if (m.kind === "line" && (d.handle === "a" || d.handle === "b")) {
      const end = d.join === null ? { x, y } : { x, y, to: d.join };
      return d.handle === "a" ? { ...m, a: end } : { ...m, b: end };
    }
    if (m.kind === "line" && d.handle === "bend") {
      // Back near the middle of the straight line, the bend goes.
      const { bend: _bend, ...straight } = m;
      const [a, b] = endsOf(straight, byId, measure);
      const near = Math.hypot(x - (a[0] + b[0]) / 2, y - (a[1] + b[1]) / 2) * scaleOf(view.current) < HANDLE_PX;
      return dragged(m, "bend", x, y, near);
    }
    return dragged(m, d.handle, x, y);
  }

  /** The page as it looks with the drag in progress. */
  function displayed(): InkMark[] {
    const d = draft.current;
    if (d === null) return marks;
    if (d.kind === "move") return moveMarks(marks, d.chosen, d.to[0] - d.from[0], d.to[1] - d.from[1], measure);
    if (d.kind === "handle") {
      const byId = idsOf(marks);
      return marks.map((m, i) => (i === d.index && isShape(m) ? reshaped(m, d, byId) : m));
    }
    if (d.kind === "new") {
      const shape = madeShape(d, width, false, "drawing");
      return shape === null ? marks : [...marks, shape];
    }
    return marks;
  }

  /** The app's accent colour, for the marks of what is chosen, which are never part of the page. */
  const accent = (): string => (box.current === null ? "" : host.getComputedStyle(box.current).getPropertyValue("--blue").trim()) || "#2f6fde";

  /** Draws, over the page, what is chosen and what a drag is doing: frames, handles, the shape a line's end would join, the frame being dragged. */
  function drawOverlays(ctx: CanvasRenderingContext2D, page: readonly InkMark[], s: number): void {
    const blue = accent();
    const byId = idsOf(page);
    const d = draft.current;
    ctx.save();
    ctx.strokeStyle = blue;
    ctx.fillStyle = "#ffffff";
    ctx.lineWidth = 1.5 / s;
    // The shapes a line being drawn or reshaped joins, outlined.
    const joins = d?.kind === "new" ? [d.joinA, d.joinB] : d?.kind === "handle" ? [d.join] : [];
    for (const id of joins) {
      const shape = id === null ? undefined : byId.get(id);
      if (!joinable(shape)) continue;
      const r = areaOf(shape, measure);
      const pad = 5 / s;
      ctx.beginPath();
      if (shape.kind === "oval") ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2 + pad, r.h / 2 + pad, 0, 0, Math.PI * 2);
      else ctx.rect(r.x - pad, r.y - pad, r.w + 2 * pad, r.h + 2 * pad);
      ctx.stroke();
    }
    if (d === null || d.kind === "move" || d.kind === "handle") {
      const picked = chosen.filter((i) => page[i] !== undefined);
      const lone = picked.length === 1 ? page[picked[0] as number] : undefined;
      const handles = lone === undefined ? [] : handlesOf(lone, byId, measure);
      // A lone shape shows its handles; anything else chosen shows a dashed frame round it.
      if (handles.length === 0) {
        ctx.setLineDash([4 / s, 3 / s]);
        for (const i of picked) {
          const r = boundsOf(page[i] as InkMark, byId, measure);
          const pad = 4 / s;
          ctx.strokeRect(r.x - pad, r.y - pad, r.w + 2 * pad, r.h + 2 * pad);
        }
        ctx.setLineDash([]);
      }
      for (const h of handles) {
        ctx.beginPath();
        if (h.handle === "bend") ctx.arc(h.at[0], h.at[1], 4.5 / s, 0, Math.PI * 2);
        else ctx.rect(h.at[0] - 4 / s, h.at[1] - 4 / s, 8 / s, 8 / s);
        ctx.fill();
        ctx.stroke();
      }
    }
    if (d?.kind === "frame") {
      const r = rectFrom(d.from[0], d.from[1], d.to[0], d.to[1]);
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = blue;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.globalAlpha = 1;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
    ctx.restore();
  }

  /** Draws the page (white, with its grid), then its marks as they look now, then what is chosen. */
  function redraw(): void {
    const c = canvas.current;
    if (c === null || size.w === 0) return;
    const ratio = host.devicePixelRatio || 1;
    const w = Math.round(size.w * ratio);
    const h = Math.round(size.h * ratio);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext("2d");
    if (ctx === null) return;
    const v = view.current;
    const s = fit * v.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // The sheet, lifted a little off the desk behind it.
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.save();
    ctx.shadowColor = "rgba(20, 24, 32, 0.14)";
    ctx.shadowBlur = 10 * ratio;
    ctx.shadowOffsetY = 1 * ratio;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(v.x, v.y, INK_PAGE.width * s, INK_PAGE.height * s);
    ctx.restore();
    // From here on, page units.
    ctx.setTransform(s * ratio, 0, 0, s * ratio, v.x * ratio, v.y * ratio);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, INK_PAGE.width, INK_PAGE.height);
    ctx.clip();
    // The grid, as faint as squared paper, one screen pixel wide at every zoom.
    ctx.strokeStyle = "rgba(40, 70, 120, 0.13)";
    ctx.lineWidth = 1 / s;
    ctx.beginPath();
    for (let gx = GRID; gx < INK_PAGE.width; gx += GRID) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, INK_PAGE.height);
    }
    for (let gy = GRID; gy < INK_PAGE.height; gy += GRID) {
      ctx.moveTo(0, gy);
      ctx.lineTo(INK_PAGE.width, gy);
    }
    ctx.stroke();
    const page = displayed();
    const erased = live.current?.erasing === true ? live.current.erased : undefined;
    drawMarks(ctx, page, measure, erased, typingRef.current?.index ?? -1);
    ctx.restore();
    ctx.strokeStyle = "rgba(20, 24, 32, 0.16)";
    ctx.lineWidth = 1 / s;
    ctx.strokeRect(0, 0, INK_PAGE.width, INK_PAGE.height);
    drawOverlays(ctx, page, s);
  }
  // Each draw reads the newest props, so the frames scheduled below never draw an old page.
  const redrawRef = useRef(redraw);
  redrawRef.current = redraw;

  /** Draws at the next frame, so a fast drag, pinch or scroll draws once a frame. */
  function paint(): void {
    host.cancelAnimationFrame(frame.current);
    frame.current = host.requestAnimationFrame(() => redrawRef.current());
  }

  /** Sets the view and draws it at the next frame. */
  function show(next: View): void {
    const v = kept(next);
    const zoomChanged = v.zoom !== view.current.zoom;
    view.current = v;
    if (zoomChanged) onZoom(v.zoom);
    if (typingRef.current !== null) setViewTick((t) => t + 1);
    paint();
  }

  /** Zooms by a factor, keeping the page point under (cx, cy), in the window's pixels, where it is. */
  function zoomAt(factor: number, cx: number, cy: number): void {
    const v = view.current;
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
    const k = zoom / v.zoom;
    show({ zoom, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k });
  }
  const showRef = useRef(show);
  showRef.current = show;
  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt;

  // Whenever the page, the window's size or what is chosen changes, the view is kept inside the window and the page drawn again.
  useEffect(() => {
    view.current = kept(view.current);
    redraw();
  });

  // The zoom buttons in the corner zoom about the window's middle; the percentage between them fits the width again.
  useEffect(() => {
    zoomRef.current = (factor) => {
      if (factor === null) showRef.current({ zoom: 1, x: MARGIN, y: view.current.y });
      else zoomAtRef.current(factor, size.w / 2, size.h / 2);
    };
    return () => {
      zoomRef.current = null;
    };
  }, [zoomRef, size]);

  // The wheel: a pinch on a trackpad (which the system sends as Ctrl and the wheel) and a mouse's wheel zoom; two fingers on a trackpad
  // move the page. React's own wheel handler cannot stop the pane from scrolling, so this one is added by hand.
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    function onWheel(e: WheelEvent): void {
      e.preventDefault();
      const rect = (el as HTMLDivElement).getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const now = performance.now();
      if (e.ctrlKey) {
        zoomAtRef.current(Math.min(1.25, Math.max(0.8, Math.exp(-e.deltaY * 0.01))), cx, cy);
        return;
      }
      if (wheelNotch(e) && now - trackpadAt.current > 300) {
        zoomAtRef.current(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, cx, cy);
        return;
      }
      trackpadAt.current = now;
      const v = view.current;
      showRef.current({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Space held down turns a drag into a move, as in drawing programs; the pad has the focus while the user writes.
  useEffect(() => {
    const pad = box.current?.closest<HTMLElement>(".ink-pad");
    if (pad == null) return;
    const down = (e: globalThis.KeyboardEvent): void => {
      const target = (e.target as Element | null)?.tagName;
      if (e.code === "Space" && target !== "BUTTON" && target !== "TEXTAREA") {
        e.preventDefault();
        setSpaceHeld(true);
      }
    };
    const up = (e: globalThis.KeyboardEvent): void => {
      if (e.code === "Space") setSpaceHeld(false);
    };
    const blur = (): void => setSpaceHeld(false);
    pad.addEventListener("keydown", down);
    pad.addEventListener("keyup", up);
    pad.addEventListener("blur", blur);
    return () => {
      pad.removeEventListener("keydown", down);
      pad.removeEventListener("keyup", up);
      pad.removeEventListener("blur", blur);
    };
  }, []);

  /** Opens the box words are typed in: over the box, oval or words at `index`, or for new words (index null). */
  function startTyping(index: number | null, mark: InkLabel | InkBox): void {
    const t = { index, mark, text: mark.text };
    typingRef.current = t;
    setTyping(t);
    // At the next frame, once the box is drawn, and after anything the press itself does to the focus.
    host.requestAnimationFrame(() => {
      const area = textArea.current;
      if (area === null) return;
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
    });
  }

  useEffect(() => {
    typeRef.current = (index) => {
      const m = marks[index];
      if (typable(m)) startTyping(index, m);
    };
    return () => {
      typeRef.current = null;
    };
  });

  /** Puts the typed words on the page: new words with something in them, or the changed words of a box, an oval or words (words left
   *  empty are taken away). One step that Undo takes back. */
  function finishTyping(): void {
    const t = typingRef.current;
    if (t === null) return;
    typingRef.current = null;
    setTyping(null);
    const text = t.text.trim();
    if (t.index === null) {
      if (text !== "") onEdit((page) => [...page, { ...t.mark, text }]);
      return;
    }
    if (text === t.mark.text.trim()) return;
    const index = t.index;
    if (t.mark.kind === "label" && text === "") {
      onEdit((page) => page.filter((_, i) => i !== index));
      onChoose([]);
      return;
    }
    onEdit((page) => page.map((m, i) => (i === index && typable(m) ? { ...m, text } : m)));
  }

  /** The pointer's place in page units, kept on the page. */
  function at(e: PointerEvent | ReactPointerEvent | ReactMouseEvent): Pt {
    const rect = (canvas.current as HTMLCanvasElement).getBoundingClientRect();
    const v = view.current;
    const s = scaleOf(v);
    const x = (e.clientX - rect.left - v.x) / s;
    const y = (e.clientY - rect.top - v.y) / s;
    return [Math.min(INK_PAGE.width, Math.max(0, x)), Math.min(INK_PAGE.height, Math.max(0, y))];
  }

  function eraseAt(x: number, y: number): void {
    const now = live.current;
    if (now === null) return;
    const reach = ERASER_REACH_PX / scaleOf(view.current);
    const byId = idsOf(marks);
    let changed = false;
    marks.forEach((m, i) => {
      if (!now.erased.has(i) && touchesMark(m, x, y, reach, byId, measure)) {
        now.erased.add(i);
        changed = true;
      }
    });
    if (changed) redraw();
  }

  /** The drawing context set to page units, for adding a stroke's newest piece without drawing the whole page again. */
  function pageContext(): CanvasRenderingContext2D | null {
    const ctx = canvas.current?.getContext("2d") ?? null;
    if (ctx === null) return null;
    const ratio = host.devicePixelRatio || 1;
    const v = view.current;
    const s = scaleOf(v);
    ctx.setTransform(s * ratio, 0, 0, s * ratio, v.x * ratio, v.y * ratio);
    return ctx;
  }

  /** Two fingers down: the pinch starts from where they are now. A stroke or drag the first finger began is dropped, as it was the start
   *  of a pinch. */
  function startPinch(): void {
    const [a, b] = [...fingers.current.values()];
    if (a === undefined || b === undefined) return;
    if (live.current !== null || draft.current !== null) {
      live.current = null;
      draft.current = null;
      redraw();
    }
    moving.current = null;
    pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2, start: { ...view.current } };
  }

  /** The chosen shape's handle under (x, y), when one shape is chosen and the tool reshapes. */
  function handleUnder(x: number, y: number): { index: number; handle: Handle } | null {
    if (chosen.length !== 1 || !(tool === "select" || isShapeTool(tool))) return null;
    const index = chosen[0] as number;
    const m = marks[index];
    if (m === undefined || !isShape(m)) return null;
    const handle = handleAt(m, x, y, HANDLE_PX / scaleOf(view.current), idsOf(marks), measure);
    return handle === null ? null : { index, handle };
  }

  function down(e: ReactPointerEvent<HTMLCanvasElement>): void {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (e.pointerType === "pen") onPen();
    const wasTyping = typingRef.current !== null;
    // Focus moves to the pad, so Ctrl+Z right after a stroke undoes it and Space can be held; words being typed go on the page first.
    e.currentTarget.closest<HTMLElement>(".ink-pad")?.focus({ preventScroll: true });
    finishTyping();
    if (e.pointerType === "touch") {
      fingers.current.set(e.pointerId, { x: px, y: py });
      e.currentTarget.setPointerCapture(e.pointerId);
      if (fingers.current.size === 2) {
        startPinch();
        return;
      }
      // One finger on a pad a pen has used is a palm or a move, not writing.
      if (penSeen) {
        moving.current = { pointer: e.pointerId, x: px, y: py };
        return;
      }
    }
    if (live.current !== null || moving.current !== null || draft.current !== null) return;
    if (e.pointerType === "mouse" && (e.button === 1 || (e.button === 0 && spaceHeld))) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      moving.current = { pointer: e.pointerId, x: px, y: py };
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    // The press that puts typed words on the page does nothing else.
    if (wasTyping) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    const reach = GRAB_PX / scaleOf(view.current);
    // The pen's own eraser end (button 5) erases whatever tool is chosen.
    const erasing = tool === "eraser" || (e.pointerType === "pen" && (e.buttons & 32) !== 0);
    if (tool === "pen" || erasing) {
      live.current = { pointer: e.pointerId, points: [x, y, e.pressure || 0.5], erasing, erased: new Set() };
      if (erasing) eraseAt(x, y);
      else {
        const ctx = pageContext();
        if (ctx) drawStroke(ctx, live.current.points, width);
      }
      return;
    }
    if (tool === "text") {
      const hit = markAt(marks, x, y, reach, measure);
      const m = hit >= 0 ? marks[hit] : undefined;
      if (typable(m)) startTyping(hit, m);
      else startTyping(null, { kind: "label", id: newId(), x, y: Math.max(0, y - (LABEL_SIZE * LINE_HEIGHT) / 2), text: "" });
      return;
    }
    const grabbed = handleUnder(x, y);
    if (grabbed !== null) {
      draft.current = { kind: "handle", pointer: e.pointerId, ...grabbed, from: [x, y], to: [x, y], join: null };
      return;
    }
    if (tool === "select") {
      const hit = markAt(marks, x, y, reach, measure);
      if (hit >= 0) {
        if (e.shiftKey) {
          onChoose(chosen.includes(hit) ? chosen.filter((i) => i !== hit) : [...chosen, hit]);
          return;
        }
        const picked = chosen.includes(hit) ? [...chosen] : [hit];
        onChoose(picked);
        // A press on one of several chosen marks, let go without moving, chooses that one alone.
        draft.current = { kind: "move", pointer: e.pointerId, from: [x, y], to: [x, y], chosen: new Set(picked), collapseTo: picked.length > 1 ? hit : null };
        return;
      }
      if (!e.shiftKey) onChoose([]);
      draft.current = { kind: "frame", pointer: e.pointerId, from: [x, y], to: [x, y], add: e.shiftKey };
      return;
    }
    if (isShapeTool(tool)) {
      const joinA = tool === "line" || tool === "arrow" ? (joinAt(marks, x, y, reach, measure)?.id ?? null) : null;
      onChoose([]);
      draft.current = { kind: "new", pointer: e.pointerId, tool, from: [x, y], to: [x, y], joinA, joinB: null };
      paint();
    }
  }

  /** The pointer's shape for what the mouse is over, with no button down. */
  function hoverAt(x: number, y: number): void {
    let over = "";
    const grabbed = handleUnder(x, y);
    if (grabbed !== null) over = grabbed.handle === "nw" || grabbed.handle === "se" ? "over-nwse" : grabbed.handle === "ne" || grabbed.handle === "sw" ? "over-nesw" : "over-handle";
    else if (tool === "select" && markAt(marks, x, y, GRAB_PX / scaleOf(view.current), measure) >= 0) over = "over-mark";
    if (over !== hover) setHover(over);
  }

  function move(e: ReactPointerEvent<HTMLCanvasElement>): void {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (e.pointerType === "touch" && fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: px, y: py });
    const p = pinch.current;
    if (p !== null && e.pointerType === "touch") {
      const [a, b] = [...fingers.current.values()];
      if (a === undefined || b === undefined) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, p.start.zoom * (dist / p.dist)));
      const k = zoom / p.start.zoom;
      // The page point that was under the fingers' middle at the start follows the middle as it moves.
      show({ zoom, x: midX - (p.midX - p.start.x) * k, y: midY - (p.midY - p.start.y) * k });
      return;
    }
    const m = moving.current;
    if (m !== null && m.pointer === e.pointerId) {
      const v = view.current;
      show({ ...v, x: v.x + (px - m.x), y: v.y + (py - m.y) });
      moving.current = { ...m, x: px, y: py };
      return;
    }
    const d = draft.current;
    if (d !== null && d.pointer === e.pointerId) {
      const [x, y] = at(e);
      const reach = GRAB_PX / scaleOf(view.current);
      if (d.kind === "new") {
        const line = d.tool === "line" || d.tool === "arrow";
        d.to = !e.shiftKey ? [x, y] : line ? straightened(d.from, x, y) : d.tool === "axes" ? [x, y] : squared(d.from, x, y);
        if (line) d.joinB = joinAt(marks, x, y, reach, measure, d.joinA ?? undefined)?.id ?? null;
      } else {
        d.to = [x, y];
        if (d.kind === "handle" && (d.handle === "a" || d.handle === "b")) {
          const line = marks[d.index] as InkLine;
          d.join = joinAt(marks, x, y, reach, measure, (d.handle === "a" ? line.b.to : line.a.to) ?? undefined)?.id ?? null;
        }
      }
      paint();
      return;
    }
    const now = live.current;
    if (now === null || now.pointer !== e.pointerId) {
      if (e.pointerType === "mouse" && e.buttons === 0) {
        const [x, y] = at(e);
        hoverAt(x, y);
      }
      return;
    }
    // The events the system gathered since the last one, so a quick stroke keeps every point it passed through.
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ev of events.length > 0 ? events : [e.nativeEvent]) {
      const [x, y] = at(ev);
      if (now.erasing) {
        eraseAt(x, y);
        continue;
      }
      now.points.push(x, y, ev.pressure || 0.5);
      const ctx = pageContext();
      if (ctx) drawStroke(ctx, now.points, width, now.points.length / 3 - 1);
    }
  }

  function up(e: ReactPointerEvent<HTMLCanvasElement>): void {
    if (e.pointerType === "touch") {
      fingers.current.delete(e.pointerId);
      if (pinch.current !== null) {
        if (fingers.current.size < 2) pinch.current = null;
        return;
      }
    }
    if (moving.current?.pointer === e.pointerId) {
      moving.current = null;
      return;
    }
    const d = draft.current;
    if (d !== null && d.pointer === e.pointerId) {
      draft.current = null;
      if (e.type === "pointercancel") {
        paint();
        return;
      }
      const far = Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]) * scaleOf(view.current) >= CLICK_PX;
      if (d.kind === "move") {
        if (far) onEdit((page) => moveMarks(page, d.chosen, d.to[0] - d.from[0], d.to[1] - d.from[1], measure));
        else if (d.collapseTo !== null) onChoose([d.collapseTo]);
      } else if (d.kind === "handle") {
        if (far) {
          const byId = idsOf(marks);
          onEdit((page) => page.map((m, i) => (i === d.index && isShape(m) ? reshaped(m, d, byId) : m)));
        }
      } else if (d.kind === "new") {
        const shape = madeShape(d, width, !far, newId());
        if (shape !== null) {
          const page = onEdit((p) => [...p, shape]);
          const index = page.length - 1;
          onChoose([index]);
          // A new box or oval is ready for its name at once; a press elsewhere leaves it empty.
          if (shape.kind === "box" || shape.kind === "oval") startTyping(index, shape);
        }
      } else if (far) {
        const r = rectFrom(d.from[0], d.from[1], d.to[0], d.to[1]);
        const byId = idsOf(marks);
        const inside = marks.flatMap((m, i) => (within(boundsOf(m, byId, measure), r) ? [i] : []));
        onChoose(d.add ? [...new Set([...chosen, ...inside])] : inside);
      }
      paint();
      return;
    }
    const now = live.current;
    if (now === null || now.pointer !== e.pointerId) return;
    live.current = null;
    if (now.erasing) {
      if (now.erased.size > 0) {
        onEdit((page) => page.filter((_, i) => !now.erased.has(i)));
        onChoose([]);
      }
    } else if (e.type !== "pointercancel") onEdit((page) => [...page, { points: now.points.map((v) => Math.round(v * 10) / 10), w: width }]);
    else redraw();
  }

  /** A double-click with Select on a box, an oval or words types in it. */
  function doubleClick(e: ReactMouseEvent<HTMLCanvasElement>): void {
    if (disabled || tool !== "select") return;
    const [x, y] = at(e);
    const hit = markAt(marks, x, y, GRAB_PX / scaleOf(view.current), measure);
    const m = hit >= 0 ? marks[hit] : undefined;
    if (typable(m)) startTyping(hit, m);
  }

  /** Where the box words are typed in stands, in the window's pixels: at the words, or across the middle of a box or an oval. */
  function typingPlace(t: Typing): CSSProperties {
    const v = view.current;
    const s = scaleOf(v);
    const m = t.mark;
    if (m.kind === "label") return { left: v.x + m.x * s, top: v.y + m.y * s, fontSize: LABEL_SIZE * s, minWidth: LABEL_SIZE * s };
    const r = areaOf(m, measure);
    // Two pixels more than the words may take on the page, for the caret a text field keeps room for at a line's end, so a line that just
    // fits on the page also fits while it is typed.
    const w = textWidthOf(m) * s + 2;
    return { left: v.x + (r.x + r.w / 2) * s - w / 2, top: v.y + (r.y + r.h / 2) * s, width: w, fontSize: BOX_TEXT_SIZE * s };
  }

  const cursor = spaceHeld || moving.current !== null ? "moving" : hover !== "" ? hover : tool;
  return (
    <div ref={box} className={`ink-view tool-${cursor}`}>
      <canvas
        ref={canvas}
        className="ink-canvas"
        style={{ width: size.w, height: size.h }}
        aria-label="The page: write here with a pen or the mouse, or draw with the tools above"
        role="img"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={doubleClick}
        onContextMenu={(e) => e.preventDefault()}
      />
      {typing !== null && (
        <textarea
          ref={textArea}
          className={`ink-typing ${typing.mark.kind === "label" ? "words" : "in-shape"}`}
          style={{ ...typingPlace(typing), color: INK_COLOUR }}
          value={typing.text}
          aria-label={typing.mark.kind === "label" ? "Words on the page" : `Words in the ${typing.mark.kind}`}
          spellCheck={false}
          rows={1}
          onChange={(e) => {
            const next = { ...typing, text: e.target.value };
            typingRef.current = next;
            setTyping(next);
          }}
          onBlur={finishTyping}
          onKeyDown={(e) => {
            // The pad's own keys (Delete, Ctrl+Z) are for the page, not for these words.
            e.stopPropagation();
            if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing)) {
              e.preventDefault();
              finishTyping();
              box.current?.closest<HTMLElement>(".ink-pad")?.focus({ preventScroll: true });
            }
          }}
        />
      )}
    </div>
  );
}

interface Props {
  initial: InkDoc;
  disabled: boolean;
  /** Every change, as the whole document. */
  onChange: (doc: InkDoc) => void;
}

/** The pad: the tool bar (tools, shapes, line width, Undo and Redo), then the window onto the page, then the pages. */
export function InkPad({ initial, disabled, onChange }: Props): ReactElement {
  const history = useHistory(initial.pages.length === 0 ? emptyInk() : initial, onChange);
  const { doc } = history;
  const [tool, setToolState] = useState<Tool>("pen");
  const [width, setWidth] = useState<number>(MEDIUM);
  const [widthOpen, setWidthOpen] = useState(false);
  const widthButton = useRef<HTMLButtonElement>(null);
  const [penSeen, setPenSeen] = useState(false);
  const [shown, setShown] = useState(0);
  const [chosen, setChosen] = useState<number[]>([]);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef<((factor: number | null) => void) | null>(null);
  const typeRef = useRef<((index: number) => void) | null>(null);
  const host = useHostWindow();
  // Words are measured on a canvas of the window the pad is in, in the face they are drawn in. The canvas is made at the first
  // measure, which comes after the pad is on screen, so drawing the pad needs no canvas.
  const measure = useMemo((): Measure => {
    let measureText: Measure | null = null;
    return (text, size) => {
      if (measureText === null) {
        const ctx = host.document.createElement("canvas").getContext("2d");
        measureText = ctx === null ? (t, s) => t.length * s * 0.5 : measureWith(ctx);
      }
      return measureText(text, size);
    };
  }, [host]);
  // Undo and Redo can take pages away, so the page on screen is always one that exists.
  const page = Math.min(shown, doc.pages.length - 1);
  const marks = doc.pages[page] ?? [];
  const total = doc.pages.length;

  /** Changes the page on screen, from the newest document, as one step; returns the page after the change. */
  function edit(change: (marks: InkMark[]) => InkMark[]): InkMark[] {
    const now = history.current.current;
    const index = Math.min(shown, now.pages.length - 1);
    const next = settled(change(now.pages[index] ?? []), measure);
    history.commit({ ...now, pages: now.pages.map((p, i) => (i === index ? next : p)) });
    return next;
  }

  /** Chooses a tool; what was chosen stays chosen only for Select. */
  function setTool(next: Tool): void {
    setToolState(next);
    if (next !== "select") setChosen([]);
  }

  /** A line width: for what is chosen, and for what is drawn next. With a tool that draws no line, the pen is taken up. */
  function pickWidth(w: number): void {
    setWidth(w);
    setWidthOpen(false);
    if (chosen.length > 0) {
      const picked = new Set(chosen);
      edit((page) => page.map((m, i) => (!picked.has(i) || (isShape(m) && m.kind === "label") ? m : { ...m, w })));
    } else if (!usesWidth(tool)) setTool("pen");
  }

  function turnTo(index: number): void {
    setShown(index);
    setChosen([]);
  }

  function undo(): void {
    history.undo();
    setChosen([]);
  }

  function redo(): void {
    history.redo();
    setChosen([]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (disabled) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (ctrl && key === "z" && !e.shiftKey) undo();
    else if (ctrl && (key === "y" || (key === "z" && e.shiftKey))) redo();
    else if (ctrl && key === "a") {
      setToolState("select");
      setChosen(marks.map((_, i) => i));
    } else if (!ctrl && (e.key === "Delete" || e.key === "Backspace") && chosen.length > 0) {
      const picked = new Set(chosen);
      edit((page) => page.filter((_, i) => !picked.has(i)));
      setChosen([]);
    } else if (e.key === "Escape" && chosen.length > 0) setChosen([]);
    else if (e.key === "Enter" && chosen.length === 1 && typable(marks[chosen[0] as number])) typeRef.current?.(chosen[0] as number);
    else return;
    e.preventDefault();
  }

  const widthName = WIDTHS.find((w) => w.w === width)?.name ?? "Medium";
  const toolButton = (t: (typeof TOOLS)[number]): ReactElement => (
    <button key={t.tool} type="button" role="radio" aria-checked={tool === t.tool} aria-label={t.name} title={t.title ?? t.name} className="ink-icon" disabled={disabled} onClick={() => setTool(t.tool)}>
      {t.icon}
    </button>
  );

  return (
    <div className="ink-pad" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="ink-tools" role="toolbar" aria-label="Handwriting and drawing tools">
        <div className="ink-group" role="radiogroup" aria-label="Tool">
          {TOOLS.slice(0, 4).map(toolButton)}
        </div>
        <div className="ink-group" role="radiogroup" aria-label="Shape">
          {TOOLS.slice(4).map(toolButton)}
        </div>
        <div className="ink-group">
          <button
            ref={widthButton}
            type="button"
            className="ink-icon ink-width-pick"
            aria-haspopup="menu"
            aria-expanded={widthOpen}
            aria-label={`Line width: ${widthName}`}
            title={`Line width: ${widthName}`}
            disabled={disabled}
            onClick={() => setWidthOpen(!widthOpen)}
          >
            <span className="ink-width-dot" style={dotStyle(width)} aria-hidden="true" />
            <ChevronDown size={13} aria-hidden="true" />
          </button>
          {widthOpen && (
            <Popover anchor={widthButton} onClose={() => setWidthOpen(false)} className="pop-menu ink-width-menu" label="Line width" role="menu">
              {WIDTHS.map((w) => (
                <button key={w.name} type="button" role="menuitemradio" aria-checked={width === w.w} onClick={() => pickWidth(w.w)}>
                  <span className="ink-width-slot" aria-hidden="true">
                    <span className="ink-width-dot" style={dotStyle(w.w)} />
                  </span>
                  {w.name}
                </button>
              ))}
            </Popover>
          )}
        </div>
        <div className="ink-group">
          <button type="button" className="ink-icon" disabled={disabled || !history.canUndo} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Undo size={17} aria-hidden="true" />
          </button>
          <button type="button" className="ink-icon" disabled={disabled || !history.canRedo} onClick={redo} title="Redo (Ctrl+Y)" aria-label="Redo">
            <Redo size={17} aria-hidden="true" />
          </button>
        </div>
        <HelpTip
          label="How the drawing tools work"
          place="below-end"
          tip="A line or an arrow that starts or ends on a box, an oval or words stays joined to it when it moves, and the dot in a chosen line's middle bends it. Double-click a box, an oval or words to change the words; Shift keeps a line straight and a box square."
        />
      </div>
      <div className="ink-stage">
        {/* One window for every page, so turning a page keeps the zoom and the place on the sheet. */}
        <PageWindow
          marks={marks}
          tool={tool}
          width={width}
          disabled={disabled}
          penSeen={penSeen}
          onPen={() => setPenSeen(true)}
          onEdit={edit}
          chosen={chosen}
          onChoose={setChosen}
          measure={measure}
          onZoom={setZoom}
          zoomRef={zoomRef}
          typeRef={typeRef}
        />
        <div className="ink-zoom" role="group" aria-label="Zoom">
          <HelpTip label="How to zoom and move the page" place="above-end" tip="Mouse: the wheel zooms, and dragging with Space held moves the page. Touch: pinch to zoom, and two fingers move the page." />
          <button type="button" className="ink-icon" onClick={() => zoomRef.current?.(1 / ZOOM_STEP)} disabled={zoom <= ZOOM_MIN} title="Zoom out" aria-label="Zoom out">
            <Minus size={16} aria-hidden="true" />
          </button>
          <button type="button" className="ink-zoom-level" onClick={() => zoomRef.current?.(null)} title="Fit the page's width" aria-label={`Zoom ${Math.round(zoom * 100)}%: fit the page's width`}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className="ink-icon" onClick={() => zoomRef.current?.(ZOOM_STEP)} disabled={zoom >= ZOOM_MAX} title="Zoom in" aria-label="Zoom in">
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="ink-foot">
        <span className="ink-turn" role="group" aria-label="Pages">
          <button type="button" className="ink-icon" disabled={page === 0} onClick={() => turnTo(page - 1)} title="The page before" aria-label="The page before">
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <span className="ink-page-of" aria-live="polite" aria-label={`Page ${page + 1} of ${total}`} title={`Page ${page + 1} of ${total}`}>
            {page + 1} of {total}
          </span>
          <button type="button" className="ink-icon" disabled={page === total - 1} onClick={() => turnTo(page + 1)} title="The next page" aria-label="The next page">
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ink-tool"
            disabled={disabled}
            onClick={() => {
              history.commit({ ...history.current.current, pages: [...history.current.current.pages, []] });
              turnTo(total);
            }}
          >
            <Plus size={16} aria-hidden="true" /> Add a page
          </button>
        </span>
        <span className="ink-page-actions">
          <button
            type="button"
            className="ink-page-link"
            disabled={disabled || marks.length === 0}
            onClick={() => {
              edit(() => []);
              setChosen([]);
            }}
          >
            Clear page
          </button>
          {total > 1 && (
            <button
              type="button"
              className="ink-page-link"
              disabled={disabled}
              onClick={() => {
                const now = history.current.current;
                history.commit({ ...now, pages: now.pages.filter((_, i) => i !== page) });
                turnTo(Math.max(0, page - 1));
              }}
            >
              Remove page
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
