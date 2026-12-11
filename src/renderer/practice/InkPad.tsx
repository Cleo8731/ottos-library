// The handwriting pad of a paper item (the user, 2026-12-06): pages the user writes on with a pen or a mouse, beside the problem.
// The pad is a window onto one page at a time (A4's shape, in its own units, INK_PAGE), which the user zooms and moves around, so no
// scroll bar is needed and a zoomed-in page holds small writing. The arrows in the tool bar turn the pages.
//   - Zoom: a mouse's scroll wheel, a trackpad's pinch (Ctrl+scroll), two fingers on a touch screen, or the buttons in the corner. The
//     point under the pointer stays where it is.
//   - Move: two fingers on a trackpad, two fingers on a touch screen, the middle mouse button, or Space held while dragging.
// A pen's pressure sets a stroke's width, on top of the width chosen in the tool bar. Once a pen has touched the pad, one finger moves
// the page instead of drawing, so a palm resting on a touch screen leaves no marks. The eraser takes away whole strokes it passes over,
// as does the eraser end of a pen. Every change is one step that Undo takes back (Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z to redo).
// The pages are kept as strokes, and turned into pictures for the judge only when the work is handed in (renderInkPages).
import { ChevronLeft, ChevronRight, Eraser, Minus, PenLine, Plus, Redo, Undo } from "lucide-react";
import { HelpTip } from "../HelpTip.tsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { INK_PAGE, type InkDoc, type InkStroke } from "../../shared/ink.ts";
import { useHostWindow } from "../host-window.ts";
import "./ink.css";

/** The pen widths at full pressure, in page units (a page is 1000 wide). Medium is the width strokes had before there was a choice. */
const WIDTHS = [
  { name: "Fine", w: 2 },
  { name: "Medium", w: 3.4 },
  { name: "Thick", w: 6 },
] as const;
const MEDIUM = 3.4;
/** How near the eraser must pass to a stroke to take it away, in screen pixels, so it feels the same at every zoom. */
const ERASER_REACH_PX = 9;
/** The grid's spacing, in page units: a guide for the eye that is never part of the pictures the judge reads. */
const GRID = 50;
/** The ink's colour on the page and in the pictures. */
const INK_COLOUR = "#15191e";
/** The space kept around the page when it fits the window's width, in screen pixels. */
const MARGIN = 14;
/** How far the page zooms, as a share of the zoom that fits its width to the window. */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 6;
/** One notch of a mouse wheel, or one press of a zoom button. */
const ZOOM_STEP = 1.2;

type Tool = "pen" | "eraser";

/** A document with one empty page, for an item with no handwriting yet. */
export const emptyInk = (): InkDoc => ({ version: 1, pages: [[]] });

/** Whether any page holds a stroke. */
export const hasInk = (doc: InkDoc): boolean => doc.pages.some((p) => p.length > 0);

/** A stroke's width for the pen's width and a pressure from 0 to 1. A mouse reports 0.5 while pressed. */
function widthAt(base: number, pressure: number): number {
  return base * (0.45 + 0.75 * Math.min(1, Math.max(0, pressure)));
}

/**
 * Draws the stroke's points from index `from` on (each point is x, y, pressure), as curves through the midpoints of its segments so
 * the line is smooth. With `from` above 0 only the newest piece is drawn, which is how a stroke appears while it is being written.
 */
function drawStroke(ctx: CanvasRenderingContext2D, points: readonly number[], base: number, from = 0): void {
  const n = points.length / 3;
  if (n === 0) return;
  ctx.strokeStyle = INK_COLOUR;
  ctx.fillStyle = INK_COLOUR;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const x = (i: number): number => points[i * 3] ?? 0;
  const y = (i: number): number => points[i * 3 + 1] ?? 0;
  const p = (i: number): number => points[i * 3 + 2] ?? 0.5;
  if (n === 1) {
    ctx.beginPath();
    ctx.arc(x(0), y(0), widthAt(base, p(0)) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const midX = (i: number): number => (x(i) + x(i + 1)) / 2;
  const midY = (i: number): number => (y(i) + y(i + 1)) / 2;
  for (let i = Math.max(1, from); i < n; i++) {
    ctx.beginPath();
    ctx.lineWidth = widthAt(base, (p(i - 1) + p(i)) / 2);
    // From the middle of the segment before to the middle of this one, bending through the point between them.
    if (i === 1) ctx.moveTo(x(0), y(0));
    else ctx.moveTo(midX(i - 2), midY(i - 2));
    if (i === n - 1) ctx.quadraticCurveTo(x(i - 1), y(i - 1), x(i), y(i));
    else ctx.quadraticCurveTo(x(i - 1), y(i - 1), midX(i - 1), midY(i - 1));
    ctx.stroke();
  }
}

/** The distance from a point to the segment between two others. */
function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whether the eraser at (x, y) touches the stroke, `reach` page units around it. */
function touches(stroke: InkStroke, x: number, y: number, reach: number): boolean {
  const pts = stroke.points;
  if (pts.length <= 3) return Math.hypot(x - (pts[0] ?? 0), y - (pts[1] ?? 0)) <= reach;
  for (let i = 3; i < pts.length; i += 3) {
    if (toSegment(x, y, pts[i - 3] ?? 0, pts[i - 2] ?? 0, pts[i] ?? 0, pts[i + 1] ?? 0) <= reach) return true;
  }
  return false;
}

/**
 * The pictures the judge reads: one PNG for each page that has writing on it, in page order, black ink on white at the page's own size
 * (1000 by 1414 pixels, under the 1568 a model takes without scaling). Empty pages are left out, and so is the grid.
 */
export async function renderInkPages(doc: InkDoc): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const page of doc.pages) {
    if (page.length === 0) continue;
    const canvas = document.createElement("canvas");
    canvas.width = INK_PAGE.width;
    canvas.height = INK_PAGE.height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) continue;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const stroke of page) drawStroke(ctx, stroke.points, stroke.w ?? MEDIUM);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (blob !== null) out.push(new Uint8Array(await blob.arrayBuffer()));
  }
  return out;
}

/** The steps Undo and Redo walk through: each a whole document, which is small enough to keep as it was. */
function useHistory(initial: InkDoc, onChange: (doc: InkDoc) => void) {
  const [doc, setDoc] = useState(initial);
  const past = useRef<InkDoc[]>([]);
  const future = useRef<InkDoc[]>([]);
  const [, setVersion] = useState(0);
  const apply = useCallback(
    (next: InkDoc) => {
      setDoc(next);
      setVersion((v) => v + 1);
      onChange(next);
    },
    [onChange],
  );
  return {
    doc,
    commit: (next: InkDoc) => {
      past.current.push(doc);
      future.current = [];
      apply(next);
    },
    undo: () => {
      const prev = past.current.pop();
      if (prev === undefined) return;
      future.current.push(doc);
      apply(prev);
    },
    redo: () => {
      const next = future.current.pop();
      if (next === undefined) return;
      past.current.push(doc);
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

interface WindowProps {
  strokes: InkStroke[];
  tool: Tool;
  width: number;
  disabled: boolean;
  /** A pen has touched the pad: one finger moves the page from now on. */
  penSeen: boolean;
  onPen: () => void;
  onStroke: (stroke: InkStroke) => void;
  onErase: (indexes: Set<number>) => void;
  /** The zoom changed, for the percentage in the corner. */
  onZoom: (zoom: number) => void;
  /** Set by the window: the zoom buttons' way in (a factor, or null to fit the width again). */
  zoomRef: { current: ((factor: number | null) => void) | null };
}

/** The window onto one page: a canvas the window's size, redrawn from the page's strokes and the view whenever either changes. */
function PageWindow({ strokes, tool, width, disabled, penSeen, onPen, onStroke, onErase, onZoom, zoomRef }: WindowProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const view = useRef<View>({ zoom: 1, x: MARGIN, y: MARGIN });
  /** The stroke being written, in page units, and the pointer that writes it. */
  const live = useRef<{ pointer: number; points: number[]; erasing: boolean; erased: Set<number> } | null>(null);
  /** A drag that moves the page: the pointer and where it was last. */
  const moving = useRef<{ pointer: number; x: number; y: number } | null>(null);
  /** The fingers on a touch screen, and the pinch they make when there are two. */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; midX: number; midY: number; start: View } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  /** When the wheel last moved like a trackpad: a notch-sized step soon after is part of the same two-finger move, not a mouse's zoom. */
  const trackpadAt = useRef(0);
  const frame = useRef(0);
  // The window the pad is in (it may be popped out): its frames, its pixel ratio and its size watcher, which go on while the app's own
  // window is minimised.
  const host = useHostWindow();

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const measure = (): void => setSize({ w: el.clientWidth, h: el.clientHeight });
    const observer = new host.ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [host]);

  /** Screen pixels per page unit at the zoom that fits the page's width to the window. */
  const fit = size.w > 0 ? (size.w - 2 * MARGIN) / INK_PAGE.width : 1;
  const scaleOf = (v: View): number => fit * v.zoom;

  /** The view moved so the page stays in the window. */
  const kept = useCallback(
    (v: View): View => {
      const s = fit * v.zoom;
      return { zoom: v.zoom, x: keepIn(v.x, size.w, INK_PAGE.width * s), y: keepIn(v.y, size.h, INK_PAGE.height * s) };
    },
    [fit, size.w, size.h],
  );

  /** Draws the page (white, with its grid), then its strokes, leaving out the ones the eraser is passing over. */
  const redraw = useCallback(
    (hidden?: Set<number>) => {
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
      strokes.forEach((st, i) => {
        if (hidden === undefined || !hidden.has(i)) drawStroke(ctx, st.points, st.w ?? MEDIUM);
      });
      ctx.restore();
      ctx.strokeStyle = "rgba(20, 24, 32, 0.16)";
      ctx.lineWidth = 1 / s;
      ctx.strokeRect(0, 0, INK_PAGE.width, INK_PAGE.height);
    },
    [strokes, size, fit, host],
  );

  /** Sets the view and draws it at the next frame, so a fast pinch or scroll draws once a frame. */
  const show = useCallback(
    (next: View) => {
      const v = kept(next);
      const zoomChanged = v.zoom !== view.current.zoom;
      view.current = v;
      if (zoomChanged) onZoom(v.zoom);
      host.cancelAnimationFrame(frame.current);
      frame.current = host.requestAnimationFrame(() => redraw(live.current?.erasing === true ? live.current.erased : undefined));
    },
    [kept, onZoom, redraw, host],
  );

  /** Zooms by a factor, keeping the page point under (cx, cy), in the window's pixels, where it is. */
  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      const v = view.current;
      const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
      const k = zoom / v.zoom;
      show({ zoom, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k });
    },
    [show],
  );

  // The view is kept inside the window whenever the window changes size, and the page is drawn again.
  useEffect(() => {
    view.current = kept(view.current);
    redraw();
  }, [kept, redraw]);

  // The zoom buttons in the corner zoom about the window's middle; the percentage between them fits the width again.
  useEffect(() => {
    zoomRef.current = (factor) => {
      if (factor === null) show({ zoom: 1, x: MARGIN, y: view.current.y });
      else zoomAt(factor, size.w / 2, size.h / 2);
    };
    return () => {
      zoomRef.current = null;
    };
  }, [zoomRef, show, zoomAt, size]);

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
        zoomAt(Math.min(1.25, Math.max(0.8, Math.exp(-e.deltaY * 0.01))), cx, cy);
        return;
      }
      if (wheelNotch(e) && now - trackpadAt.current > 300) {
        zoomAt(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, cx, cy);
        return;
      }
      trackpadAt.current = now;
      const v = view.current;
      show({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, show]);

  // Space held down turns a drag into a move, as in drawing programs; the pad has the focus while the user writes.
  useEffect(() => {
    const pad = box.current?.closest<HTMLElement>(".ink-pad");
    if (pad == null) return;
    const down = (e: globalThis.KeyboardEvent): void => {
      if (e.code === "Space" && (e.target as Element | null)?.tagName !== "BUTTON") {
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

  /** The pointer's place in page units, kept on the page. */
  function at(e: PointerEvent | ReactPointerEvent): [number, number] {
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
    let changed = false;
    strokes.forEach((s, i) => {
      if (!now.erased.has(i) && touches(s, x, y, reach)) {
        now.erased.add(i);
        changed = true;
      }
    });
    if (changed) redraw(now.erased);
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

  /** Two fingers down: the pinch starts from where they are now. A stroke the first finger began is dropped, as it was the start of a pinch. */
  function startPinch(): void {
    const [a, b] = [...fingers.current.values()];
    if (a === undefined || b === undefined) return;
    if (live.current !== null) {
      live.current = null;
      redraw();
    }
    moving.current = null;
    pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2, start: { ...view.current } };
  }

  function down(e: ReactPointerEvent<HTMLCanvasElement>): void {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (e.pointerType === "pen") onPen();
    // Focus moves to the pad, so Ctrl+Z right after a stroke undoes it and Space can be held.
    e.currentTarget.closest<HTMLElement>(".ink-pad")?.focus({ preventScroll: true });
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
    if (live.current !== null || moving.current !== null) return;
    if (e.pointerType === "mouse" && (e.button === 1 || (e.button === 0 && spaceHeld))) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      moving.current = { pointer: e.pointerId, x: px, y: py };
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // The pen's own eraser end (button 5) erases whatever tool is chosen.
    const erasing = tool === "eraser" || (e.pointerType === "pen" && (e.buttons & 32) !== 0);
    const [x, y] = at(e);
    live.current = { pointer: e.pointerId, points: [x, y, e.pressure || 0.5], erasing, erased: new Set() };
    if (erasing) eraseAt(x, y);
    else {
      const ctx = pageContext();
      if (ctx) drawStroke(ctx, live.current.points, width);
    }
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
    const now = live.current;
    if (now === null || now.pointer !== e.pointerId) return;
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
    const now = live.current;
    if (now === null || now.pointer !== e.pointerId) return;
    live.current = null;
    if (now.erasing) {
      if (now.erased.size > 0) onErase(now.erased);
    } else if (e.type !== "pointercancel") onStroke({ points: now.points.map((v) => Math.round(v * 10) / 10), w: width });
    else redraw();
  }

  const cursor = spaceHeld || moving.current !== null ? "moving" : tool === "eraser" ? "erasing" : "";
  return (
    <div ref={box} className={`ink-view ${cursor}`}>
      <canvas
        ref={canvas}
        className="ink-canvas"
        style={{ width: size.w, height: size.h }}
        aria-label="The page: write here with a pen or the mouse"
        role="img"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}

interface Props {
  initial: InkDoc;
  disabled: boolean;
  /** Every change, as the whole document. */
  onChange: (doc: InkDoc) => void;
}

/** The pad: the tool bar (tools, pen widths, Undo and Redo, the pages), then the window onto the page, then a line on how to move it. */
export function InkPad({ initial, disabled, onChange }: Props): ReactElement {
  const history = useHistory(initial.pages.length === 0 ? emptyInk() : initial, onChange);
  const { doc } = history;
  const [tool, setTool] = useState<Tool>("pen");
  const [width, setWidth] = useState<number>(MEDIUM);
  const [penSeen, setPenSeen] = useState(false);
  const [shown, setShown] = useState(0);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef<((factor: number | null) => void) | null>(null);
  // Undo and Redo can take pages away, so the page on screen is always one that exists.
  const page = Math.min(shown, doc.pages.length - 1);
  const strokes = doc.pages[page] ?? [];
  const total = doc.pages.length;

  const setPage = (index: number, next: InkStroke[]): void => history.commit({ ...doc, pages: doc.pages.map((p, i) => (i === index ? next : p)) });

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (!(e.ctrlKey || e.metaKey) || disabled) return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) history.undo();
    else if (key === "y" || (key === "z" && e.shiftKey)) history.redo();
    else return;
    e.preventDefault();
  }

  return (
    <div className="ink-pad" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="ink-tools" role="toolbar" aria-label="Handwriting tools">
        <div className="ink-group" role="radiogroup" aria-label="Tool">
          <button type="button" role="radio" aria-checked={tool === "pen"} aria-label="Pen" className="ink-icon" disabled={disabled} onClick={() => setTool("pen")} title="Pen">
            <PenLine size={17} aria-hidden="true" />
          </button>
          <button type="button" role="radio" aria-checked={tool === "eraser"} aria-label="Eraser" className="ink-icon" disabled={disabled} onClick={() => setTool("eraser")} title="Eraser: takes away each stroke it passes over">
            <Eraser size={17} aria-hidden="true" />
          </button>
        </div>
        <div className="ink-group" role="radiogroup" aria-label="Pen width">
          {WIDTHS.map((w) => (
            <button
              key={w.name}
              type="button"
              role="radio"
              aria-checked={tool === "pen" && width === w.w}
              aria-label={`${w.name} pen`}
              title={`${w.name} pen`}
              className="ink-icon ink-width"
              disabled={disabled}
              onClick={() => {
                setWidth(w.w);
                setTool("pen");
              }}
            >
              <span className="ink-width-dot" style={{ width: w.w * 1.6 + 1, height: w.w * 1.6 + 1 }} aria-hidden="true" />
            </button>
          ))}
        </div>
        <div className="ink-group">
          <button type="button" className="ink-icon" disabled={disabled || !history.canUndo} onClick={history.undo} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Undo size={17} aria-hidden="true" />
          </button>
          <button type="button" className="ink-icon" disabled={disabled || !history.canRedo} onClick={history.redo} title="Redo (Ctrl+Y)" aria-label="Redo">
            <Redo size={17} aria-hidden="true" />
          </button>
        </div>
        <div className="ink-group ink-turn" aria-label="Pages">
          <button type="button" className="ink-icon" disabled={page === 0} onClick={() => setShown(page - 1)} title="The page before" aria-label="The page before">
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <span className="ink-page-of" aria-live="polite" aria-label={`Page ${page + 1} of ${total}`} title={`Page ${page + 1} of ${total}`}>
            {page + 1} of {total}
          </span>
          <button type="button" className="ink-icon" disabled={page === total - 1} onClick={() => setShown(page + 1)} title="The next page" aria-label="The next page">
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          className="ink-tool"
          disabled={disabled}
          onClick={() => {
            history.commit({ ...doc, pages: [...doc.pages, []] });
            setShown(total);
          }}
        >
          <Plus size={16} aria-hidden="true" /> Add a page
        </button>
      </div>
      <div className="ink-stage">
        {/* One window for every page, so turning a page keeps the zoom and the place on the sheet. */}
        <PageWindow
          strokes={strokes}
          tool={tool}
          width={width}
          disabled={disabled}
          penSeen={penSeen}
          onPen={() => setPenSeen(true)}
          onStroke={(s) => setPage(page, [...strokes, s])}
          onErase={(gone) => setPage(page, strokes.filter((_, i) => !gone.has(i)))}
          onZoom={setZoom}
          zoomRef={zoomRef}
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
        <span className="ink-page-actions">
          <button type="button" className="ink-page-link" disabled={disabled || strokes.length === 0} onClick={() => setPage(page, [])}>
            Clear page
          </button>
          {total > 1 && (
            <button
              type="button"
              className="ink-page-link"
              disabled={disabled}
              onClick={() => {
                history.commit({ ...doc, pages: doc.pages.filter((_, i) => i !== page) });
                setShown(Math.max(0, page - 1));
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
