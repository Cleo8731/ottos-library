// Drawing the pad's pages onto a canvas (InkPad.tsx), the same way in the window and in the pictures the judge reads: pen strokes, then the
// shapes the drawing tools made, in the order they were added. A page is always dark ink on white, in every theme.
import { INK_PAGE, isShape, shownPages, type InkDoc, type InkMark, type InkShape } from "../../shared/ink.ts";
import { BOX_TEXT_SIZE, controlOf, endsOf, idsOf, LABEL_SIZE, LINE_HEIGHT, MEDIUM_WIDTH, textWidthOf, wrapWords, axesLines, type Measure, type Pt } from "../../shared/ink-shapes.ts";

/** The ink's colour on the page and in the pictures. */
export const INK_COLOUR = "#15191e";

/** The face typed words are drawn in: the app's own, then Windows' own. */
export const textFont = (size: number): string => `${size}px "Source Sans 3 Variable", "Segoe UI", sans-serif`;

/** A Measure that uses a canvas's own text measuring, so words are measured in the face they are drawn in. */
export function measureWith(ctx: CanvasRenderingContext2D): Measure {
  return (text, size) => {
    ctx.save();
    ctx.font = textFont(size);
    const w = ctx.measureText(text).width;
    ctx.restore();
    return w;
  };
}

/** A stroke's width for the pen's width and a pressure from 0 to 1. A mouse reports 0.5 while pressed. */
export function widthAt(base: number, pressure: number): number {
  return base * (0.45 + 0.75 * Math.min(1, Math.max(0, pressure)));
}

/** The width a shape's line is drawn at for a pen width: the width a pen stroke has at a mouse's pressure, so both look alike. */
const shapeWidth = (w: number): number => widthAt(w, 0.5);

/**
 * Draws the stroke's points from index `from` on (each point is x, y, pressure), as curves through the midpoints of its segments so the
 * line is smooth. With `from` above 0 only the newest piece is drawn, which is how a stroke appears while it is being written.
 */
export function drawStroke(ctx: CanvasRenderingContext2D, points: readonly number[], base: number, from = 0): void {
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

/** The length of an arrowhead for a line's width: large enough to read in the judge's picture at a fine width. */
const headLength = (w: number): number => 12 + 2.4 * w;

/** A filled arrowhead with its tip at `tip`, pointing away from `from`; returns where the line should stop so it does not show past the tip. */
function arrowhead(ctx: CanvasRenderingContext2D, from: Pt, tip: Pt, w: number): Pt {
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return tip;
  const ux = dx / len;
  const uy = dy / len;
  const l = Math.min(headLength(w), len * 0.6);
  const half = l * 0.42;
  const bx = tip[0] - ux * l;
  const by = tip[1] - uy * l;
  ctx.beginPath();
  ctx.moveTo(tip[0], tip[1]);
  ctx.lineTo(bx - uy * half, by + ux * half);
  ctx.lineTo(bx + uy * half, by - ux * half);
  ctx.closePath();
  ctx.fill();
  return [tip[0] - ux * l * 0.7, tip[1] - uy * l * 0.7];
}

/** Lines of words centred on (cx, cy). */
function centredText(ctx: CanvasRenderingContext2D, rows: readonly string[], cx: number, cy: number, size: number): void {
  ctx.font = textFont(size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const step = size * LINE_HEIGHT;
  const top = cy - (rows.length * step) / 2 + step / 2;
  rows.forEach((row, i) => ctx.fillText(row, cx, top + i * step));
}

/** Draws one shape. `noText` leaves out its words, while they are being typed in a box over it. */
export function drawShape(ctx: CanvasRenderingContext2D, s: InkShape, byId: ReadonlyMap<string, InkShape>, measure: Measure, noText = false): void {
  ctx.strokeStyle = INK_COLOUR;
  ctx.fillStyle = INK_COLOUR;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (s.kind) {
    case "line": {
      ctx.lineWidth = shapeWidth(s.w);
      const [a, b] = endsOf(s, byId, measure);
      const c = controlOf(a, b, s.bend);
      const end = s.head === "end" ? arrowhead(ctx, c ?? a, b, s.w) : b;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      if (c === null) ctx.lineTo(end[0], end[1]);
      else ctx.quadraticCurveTo(c[0], c[1], end[0], end[1]);
      ctx.stroke();
      return;
    }
    case "box":
    case "oval": {
      ctx.lineWidth = shapeWidth(s.w);
      ctx.beginPath();
      if (s.kind === "box") ctx.rect(s.x, s.y, s.width, s.height);
      else ctx.ellipse(s.x + s.width / 2, s.y + s.height / 2, s.width / 2, s.height / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (!noText && s.text.trim() !== "") centredText(ctx, wrapWords(s.text.trim(), textWidthOf(s), BOX_TEXT_SIZE, measure), s.x + s.width / 2, s.y + s.height / 2, BOX_TEXT_SIZE);
      return;
    }
    case "label": {
      if (noText) return;
      ctx.font = textFont(LABEL_SIZE);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const step = LABEL_SIZE * LINE_HEIGHT;
      s.text.split("\n").forEach((row, i) => ctx.fillText(row, s.x, s.y + step * (i + 0.5)));
      return;
    }
    case "axes": {
      ctx.lineWidth = shapeWidth(s.w);
      const [top, corner, right] = axesLines(s);
      const upTo = arrowhead(ctx, corner, top, s.w);
      const alongTo = arrowhead(ctx, corner, right, s.w);
      ctx.beginPath();
      ctx.moveTo(upTo[0], upTo[1]);
      ctx.lineTo(corner[0], corner[1]);
      ctx.lineTo(alongTo[0], alongTo[1]);
      ctx.stroke();
      return;
    }
  }
}

/** Draws a page's marks in order, leaving out the ones at `hidden` (passed over by the eraser) and the words of the one at `noTextAt`. */
export function drawMarks(ctx: CanvasRenderingContext2D, page: readonly InkMark[], measure: Measure, hidden?: ReadonlySet<number>, noTextAt = -1): void {
  const byId = idsOf(page);
  page.forEach((m, i) => {
    if (hidden?.has(i) === true) return;
    if (isShape(m)) drawShape(ctx, m, byId, measure, i === noTextAt);
    else drawStroke(ctx, m.points, m.w ?? MEDIUM_WIDTH);
  });
}

/**
 * The pictures the judge reads: one PNG for each page that holds anything, in page order, dark ink on white at the page's own size (1000 by
 * 1414 pixels, under the 1568 a model takes without scaling). Empty pages are left out, and so is the grid.
 */
export async function renderInkPages(doc: InkDoc): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const page of shownPages(doc)) {
    const canvas = document.createElement("canvas");
    canvas.width = INK_PAGE.width;
    canvas.height = INK_PAGE.height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) continue;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawMarks(ctx, page, measureWith(ctx));
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (blob !== null) out.push(new Uint8Array(await blob.arrayBuffer()));
  }
  return out;
}
