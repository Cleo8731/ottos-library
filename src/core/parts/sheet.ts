// A sheet of a set's parts, drawn for the parts maker's look (make.ts): each part at its size on the pad's page, inside a faint dashed
// frame, with its name under it, its connection points as red dots and a board's places as blue dots, each with its name. The maker
// checks on it that each part looks as its field draws it and that each point sits where a line should join.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { ImageFile } from "../calls/call-types.ts";
import type { PartDef, PartSet } from "../../shared/part-sets.ts";

/** The sheet's width in pixels, one pixel to a page unit: a page is 1000 wide, so the widest part a page holds fits with room. */
const SHEET_WIDTH = 1400;
const MARGIN = 28;
const GAP = 40;
const NAME_SIZE = 15;
const POINT_RADIUS = 5;
const PLACE_RADIUS = 3;

/** A part's picture with its root sized in pixels, so it is drawn at its page size. */
function sized(part: PartDef): string {
  return part.svg.replace(/^<svg([^>]*)>/, (_whole, attributes: string) => `<svg${attributes.replace(/\swidth='[^']*'/, ` width='${Math.max(1, Math.round(part.width))}'`).replace(/\sheight='[^']*'/, ` height='${Math.max(1, Math.round(part.height))}'`)}>`);
}

/** Where each part stands on the sheet: rows from the left, a new row when the next part would pass the sheet's width. */
function layout(parts: readonly PartDef[]): { places: { x: number; y: number }[]; height: number } {
  const places: { x: number; y: number }[] = [];
  let x = MARGIN;
  let y = MARGIN;
  let rowHeight = 0;
  for (const part of parts) {
    const cellWidth = Math.max(part.width, 90);
    if (x > MARGIN && x + cellWidth > SHEET_WIDTH - MARGIN) {
      x = MARGIN;
      y += rowHeight + GAP;
      rowHeight = 0;
    }
    places.push({ x, y });
    x += cellWidth + GAP;
    rowHeight = Math.max(rowHeight, part.height + NAME_SIZE + 12);
  }
  return { places, height: y + rowHeight + MARGIN };
}

/** The sheet as a picture a model can look at. A part whose picture cannot be read shows its frame and name alone. */
export async function partsSheet(set: Pick<PartSet, "parts">): Promise<ImageFile> {
  const { places, height } = layout(set.parts);
  const canvas = createCanvas(SHEET_WIDTH, Math.max(120, Math.ceil(height)));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, part] of set.parts.entries()) {
    const at = places[i] as { x: number; y: number };
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#b8bec7";
    ctx.lineWidth = 1;
    ctx.strokeRect(at.x - 0.5, at.y - 0.5, part.width + 1, part.height + 1);
    ctx.restore();
    try {
      const image = await loadImage(Buffer.from(sized(part)));
      ctx.drawImage(image, at.x, at.y, part.width, part.height);
    } catch {
      // The frame and the name still show where the part is; the maker is told by the missing drawing.
    }
    ctx.fillStyle = "#1f2328";
    ctx.font = `${NAME_SIZE}px sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(part.name, at.x, at.y + part.height + 8);
    for (const [list, colour, radius, size] of [
      [part.places, "#1f5fbf", PLACE_RADIUS, 10],
      [part.points, "#d1242f", POINT_RADIUS, 13],
    ] as const) {
      for (const p of list) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(at.x + p.x, at.y + p.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `${size}px sans-serif`;
        ctx.textBaseline = "bottom";
        ctx.fillText(p.id, at.x + p.x + radius + 1, at.y + p.y - radius + 1);
      }
    }
  }
  return { data: new Uint8Array(canvas.toBuffer("image/png")), mediaType: "image/png" };
}
