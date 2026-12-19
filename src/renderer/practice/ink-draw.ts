// Drawing the pad's pages onto a canvas (InkPad.tsx), the same way in the window and in the pictures the judge reads: the problem's figure
// under the page when it has one, then pen strokes and the shapes the drawing tools made, in the order they were added. A page is always
// dark ink on white, in every theme; over a figure the learner's ink is violet (OVER_FIGURE_INK), so the figure stays the problem's own. A part
// of a set of parts (part-sets.ts) is drawn from its picture, in the page's ink.
import { INK_PAGE, isShape, OVER_FIGURE_INK, shownSheets, underPlace, type InkDoc, type InkMark, type InkShape } from "../../shared/ink.ts";
import { BOX_TEXT_SIZE, controlOf, isBoard, DOT_RADIUS, endsOf, idsOf, LABEL_SIZE, LINE_HEIGHT, MEDIUM_WIDTH, PART_TEXT_SIZE, partLabelPlace, textWidthOf, wrapWords, axesLines, type Measure, type Pt } from "../../shared/ink-shapes.ts";
import { inkedSvg, type PartSet } from "../../shared/part-sets.ts";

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
export function drawStroke(ctx: CanvasRenderingContext2D, points: readonly number[], base: number, from = 0, colour = INK_COLOUR): void {
  const n = points.length / 3;
  if (n === 0) return;
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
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

/** The pictures of the parts of a set, by set, part and ink colour; null for a picture that is not loaded (the part is drawn as a dashed box with its name). */
export type PartPictures = (set: string, part: string, colour: string) => HTMLImageElement | null;
export const noPartPictures: PartPictures = () => null;

/** Loads the picture of every part of the sets in both inks, the page's dark one and the violet one over a figure. */
export async function loadPartPictures(sets: readonly PartSet[]): Promise<PartPictures> {
  const key = (set: string, part: string, colour: string): string => `${set}\u0000${part}\u0000${colour}`;
  const loaded = new Map<string, HTMLImageElement>();
  await Promise.all(
    sets.flatMap((set) =>
      set.parts.flatMap((part) =>
        [INK_COLOUR, OVER_FIGURE_INK].map(async (colour) => {
          const image = new Image();
          image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(inkedSvg(part.svg, colour))}`;
          try {
            await image.decode();
            loaded.set(key(set.id, part.id, colour), image);
          } catch {
            // A picture that does not load leaves its part drawn as a box with its name.
          }
        }),
      ),
    ),
  );
  return (set, part, colour) => loaded.get(key(set, part, colour)) ?? null;
}

/** Draws one shape. `noText` leaves out its words, while they are being typed in a box over it. */
export function drawShape(ctx: CanvasRenderingContext2D, s: InkShape, byId: ReadonlyMap<string, InkShape>, measure: Measure, noText = false, colour = INK_COLOUR, pictures: PartPictures = noPartPictures): void {
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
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
    case "dot": {
      ctx.beginPath();
      ctx.arc(s.x, s.y, DOT_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    case "part": {
      const image = pictures(s.set, s.part, colour);
      // Mirrored first, then turned about its middle: the order partPoint (ink-shapes.ts) places its points in.
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate((s.turn * Math.PI) / 180);
      if (s.flip === true) ctx.scale(-1, 1);
      if (image !== null) ctx.drawImage(image, -s.width / 2, -s.height / 2, s.width, s.height);
      else {
        ctx.lineWidth = shapeWidth(MEDIUM_WIDTH) / 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(-s.width / 2, -s.height / 2, s.width, s.height);
      }
      ctx.restore();
      if (image === null) centredText(ctx, wrapWords(s.name, Math.max(BOX_TEXT_SIZE, s.width - 8), BOX_TEXT_SIZE * 0.7, measure), s.x, s.y, BOX_TEXT_SIZE * 0.7);
      const label = noText ? null : partLabelPlace(s, measure);
      if (label !== null) {
        ctx.font = textFont(PART_TEXT_SIZE);
        ctx.textAlign = label.align;
        ctx.textBaseline = "middle";
        const step = PART_TEXT_SIZE * LINE_HEIGHT;
        const x = label.align === "center" ? label.rect.x + label.rect.w / 2 : label.rect.x;
        s.text.split("\n").forEach((row, i) => ctx.fillText(row, x, label.rect.y + step * (i + 0.5)));
      }
      return;
    }
  }
}

/** Draws a page's marks in order, boards first, leaving out the ones at `hidden` (passed over by the eraser) and the words of the one at `noTextAt`. */
export function drawMarks(ctx: CanvasRenderingContext2D, page: readonly InkMark[], measure: Measure, hidden?: ReadonlySet<number>, noTextAt = -1, colour = INK_COLOUR, pictures: PartPictures = noPartPictures): void {
  const byId = idsOf(page);
  // Boards first, under everything else, so a board placed after its pieces or the lines on it never hides them.
  for (const boards of [true, false])
    page.forEach((m, i) => {
      if (hidden?.has(i) === true || isBoard(m) !== boards) return;
      if (isShape(m)) drawShape(ctx, m, byId, measure, i === noTextAt, colour, pictures);
      else drawStroke(ctx, m.points, m.w ?? MEDIUM_WIDTH, 0, colour);
    });
}

/** The ink a page's marks are drawn in: violet over one of the problem's figures, dark on a blank page. */
export const inkFor = (under: string | null): string => (under === null ? INK_COLOUR : OVER_FIGURE_INK);

/** One of the problem's figures, ready to draw under a page: its picture and its size on paper. */
export interface UnderFigure {
  image: HTMLImageElement;
  widthPt: number;
  heightPt: number;
}

/** A length of an SVG's root in points: "12.5pt", or a bare or "px" number, which is 0.75 of a point; null for anything else. */
function points(value: string | null): number | null {
  const m = value === null ? null : /^\s*([\d.]+)\s*(pt|px)?\s*$/.exec(value);
  if (m === null) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? (m[2] === "pt" ? n : n * 0.75) : null;
}

/** A figure's drawing (a cleaned SVG) loaded as a picture to draw under a page; null when it cannot be read or loaded. */
export async function loadUnderFigure(svg: string): Promise<UnderFigure | null> {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const widthPt = points(root.getAttribute("width")) ?? (box.length === 4 ? (box[2] as number) : null);
  const heightPt = points(root.getAttribute("height")) ?? (box.length === 4 ? (box[3] as number) : null);
  if (widthPt === null || heightPt === null || !(widthPt > 0) || !(heightPt > 0)) return null;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try {
    await image.decode();
  } catch {
    return null;
  }
  return { image, widthPt, heightPt };
}

/** Draws one of the problem's figures where it stands under a page (underPlace), in page units. */
export function drawUnder(ctx: CanvasRenderingContext2D, figure: UnderFigure): void {
  const at = underPlace(figure.widthPt, figure.heightPt);
  // Multiplied onto the white page, so only the figure's lines and fills show and its ground never stands out as a box. The page is white in
  // every theme and has no grid under a figure (InkPad), so this changes nothing in the pictures the judge reads.
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(figure.image, at.x, at.y, at.width, at.height);
  ctx.restore();
}

/**
 * The pictures the judge reads: one PNG for each page that holds anything, in page order, dark ink on white at the page's own size (1000 by
 * 1414 pixels, under the 1568 a model takes without scaling), with the problem's figure under a page drawn over one. Empty pages are left
 * out, and so is the grid. `figures` finds a figure by its mark's id; a page whose figure is not there is drawn without it. With `crop`, each
 * page is cut down to what is drawn on it (a drawn final answer). `pictures` draws the parts of a set of parts.
 */
export async function renderInkPages(doc: InkDoc, figures: (id: string) => UnderFigure | null | Promise<UnderFigure | null> = () => null, crop = false, pictures: PartPictures = noPartPictures): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const sheet of shownSheets(doc)) {
    let canvas = document.createElement("canvas");
    canvas.width = INK_PAGE.width;
    canvas.height = INK_PAGE.height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) continue;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const figure = sheet.under === null ? null : await figures(sheet.under);
    if (figure !== null) drawUnder(ctx, figure);
    drawMarks(ctx, sheet.marks, measureWith(ctx), undefined, -1, inkFor(sheet.under), pictures);
    if (crop) canvas = cropped(canvas, ctx);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (blob !== null) out.push(new Uint8Array(await blob.arrayBuffer()));
  }
  return out;
}

/** The room kept around what is drawn when a page is cut down to it, in page units. */
const CROP_MARGIN = 40;

/**
 * The part of a drawn page that holds anything, with a margin around it: a drawn final answer is shown and read as what was drawn, not as a
 * page that is mostly blank. A page with nothing on it is kept whole.
 */
function cropped(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): HTMLCanvasElement {
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // Anything not near white is drawn: the faintest grey of a figure's grid is about 208 of 255.
      if ((data[i] as number) < 245 || (data[i + 1] as number) < 245 || (data[i + 2] as number) < 245) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  if (right < 0) return canvas;
  const x = Math.max(0, left - CROP_MARGIN);
  const y = Math.max(0, top - CROP_MARGIN);
  const w = Math.min(width, right + CROP_MARGIN + 1) - x;
  const h = Math.min(height, bottom + CROP_MARGIN + 1) - y;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  out.getContext("2d")?.drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return out;
}
