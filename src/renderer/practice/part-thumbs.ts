// The small pictures in the menu of a set's parts (InkPad.tsx). A part's picture often holds blank room: a note's frame reaches below its
// head, so that the head sits on the place it is put on. Fitted whole into a small frame, such a note shrinks to a dot. So each picture is
// cut to what it draws, and the set's pieces are drawn at one scale, so a whole note never looks larger than the quarter note beside it.
// A piece too large for its frame at that scale (a brace, a clef), and a board, are made smaller until they fit (the agent, 2026-12-19).
// Sizes are compared in the page's units, as the pad draws the parts, never by the size a picture states for itself, which a set's parts
// need not share: a part added to a set later may state its size at another scale.
import type { PartDef, PartSet } from "../../shared/part-sets.ts";

/** A box in a picture's own pixels, at its natural size. */
export type PixelBox = { x: number; y: number; w: number; h: number };

/** A menu picture: its address and its size on screen, in CSS pixels. */
export type Thumb = { url: string; width: number; height: number };

/** The room for a picture inside the menu's frame, in CSS pixels: ink.css's .ink-part-thumb, less its padding and its edge. */
export const THUMB_ROOM = { width: 38, height: 26 } as const;

/**
 * Each picture's scale in the menu, for boxes in the order of the set's parts, in page units. A picture is never drawn larger than its size on the page. The
 * pieces share one scale: the middle one of the scales at which each would fit its room, so most of them fit whole at it. A piece that is
 * too large at that scale, and a board, are made smaller until they fit.
 */
export function thumbScales(boxes: readonly { w: number; h: number; board: boolean }[], room: { width: number; height: number } = THUMB_ROOM): number[] {
  const fit = boxes.map((b) => Math.min(1, room.width / b.w, room.height / b.h));
  const pieces = fit.filter((_, i) => boxes[i]?.board !== true).sort((a, b) => a - b);
  const shared = pieces.length === 0 ? 1 : (pieces[Math.floor((pieces.length - 1) / 2)] ?? 1);
  return fit.map((f, i) => (boxes[i]?.board === true ? f : Math.min(f, shared)));
}

/** The picture cut to a box of its natural pixels: its viewBox and its size narrowed to the box, so it draws only that part; null if the picture has no viewBox to narrow. */
export function cutSvg(svg: string, box: PixelBox, natural: { width: number; height: number }): string | null {
  const head = /<svg\b[^>]*>/.exec(svg);
  if (head === null || natural.width <= 0 || natural.height <= 0) return null;
  const viewBox = /\sviewBox=(['"])([^'"]*)\1/.exec(head[0]);
  const vb = viewBox?.[2]?.trim().split(/[\s,]+/).map(Number) ?? [];
  if (vb.length !== 4 || vb.some((n) => !Number.isFinite(n))) return null;
  const [x, y, w, h] = vb as [number, number, number, number];
  const kx = w / natural.width;
  const ky = h / natural.height;
  const cut = [x + box.x * kx, y + box.y * ky, box.w * kx, box.h * ky].map((n) => Number(n.toFixed(3))).join(" ");
  const narrowed = head[0]
    .replace(/\s(width|height|viewBox)=(['"])[^'"]*\2/g, "")
    .replace(/^<svg\b/, `<svg width='${box.w}px' height='${box.h}px' viewBox='${cut}'`);
  return svg.slice(0, head.index) + narrowed + svg.slice(head.index + head[0].length);
}

/** Where a loaded picture draws, in its natural pixels, with a pixel to spare on each side for its smoothed edge; null for a blank one. */
function inkBox(image: HTMLImageElement, doc: Document): PixelBox | null {
  const nw = image.naturalWidth;
  const nh = image.naturalHeight;
  if (nw === 0 || nh === 0) return null;
  // Read at twice the size, so a thin line is not lost between pixels.
  const W = nw * 2;
  const H = nh * 2;
  const ctx = Object.assign(doc.createElement("canvas"), { width: W, height: H }).getContext("2d", { willReadFrequently: true });
  if (ctx === null) return null;
  ctx.drawImage(image, 0, 0, W, H);
  const alpha = ctx.getImageData(0, 0, W, H).data;
  let left = W;
  let top = H;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if ((alpha[(y * W + x) * 4 + 3] ?? 0) <= 20) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  const x0 = Math.max(0, Math.floor(left / 2) - 1);
  const y0 = Math.max(0, Math.floor(top / 2) - 1);
  const x1 = Math.min(nw, Math.ceil((right + 1) / 2) + 1);
  const y1 = Math.min(nh, Math.ceil((bottom + 1) / 2) + 1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The menu pictures of a set's parts, by part id, from their loaded pictures. A part whose picture has not loaded, or cannot be cut, has
 * none, and the menu shows its whole picture instead.
 */
export function partThumbs(set: PartSet, picture: (part: PartDef) => HTMLImageElement | null, doc: Document): ReadonlyMap<string, Thumb> {
  const cut = set.parts.flatMap((part) => {
    const image = picture(part);
    const box = image === null ? null : inkBox(image, doc);
    const svg = image === null || box === null ? null : cutSvg(part.svg, box, { width: image.naturalWidth, height: image.naturalHeight });
    if (image === null || box === null || svg === null) return [];
    // The ink's size on the page: its share of the picture, times the part's size in page units.
    return [{ part, svg, w: (box.w * part.width) / image.naturalWidth, h: (box.h * part.height) / image.naturalHeight }];
  });
  const scales = thumbScales(cut.map((c) => ({ w: c.w, h: c.h, board: c.part.places.length > 0 })));
  return new Map(
    cut.map((c, i) => {
      const s = scales[i] ?? 1;
      const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(c.svg)}`;
      return [c.part.id, { url, width: Number((c.w * s).toFixed(2)), height: Number((c.h * s).toFixed(2)) }] as const;
    }),
  );
}
