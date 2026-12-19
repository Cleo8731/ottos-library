// A compiled figure's SVG document: cleaned before it is kept, measured, and drawn to a picture for the figure writer's look.
//
// The cleaning is a strict allow-list. The document comes from a program run on TeX a model wrote, and the window shows it,
// so nothing is kept but the drawing elements and attributes a figure is made of: no script, no style sheet, no link, no
// outside address, no text. A document with anything else is refused, and the figure writer is told what to leave out.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { ImageFile } from "../calls/call-types.ts";
import { KEPT_COLOURS } from "../../shared/figures.ts";

const ELEMENTS = new Set(["svg", "defs", "g", "path", "use", "symbol", "pattern", "clipPath", "mask", "rect", "circle", "ellipse", "line", "polyline", "polygon", "linearGradient", "radialGradient", "stop"]);

const ATTRIBUTES = new Set([
  "version", "xmlns", "xmlns:xlink", "width", "height", "viewBox", "id", "d", "transform", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "points",
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
  "opacity", "clip-path", "clip-rule", "mask", "xlink:href", "href", "patternUnits", "patternTransform", "patternContentUnits", "gradientUnits", "gradientTransform", "spreadMethod",
  "offset", "stop-color", "stop-opacity", "overflow", "preserveAspectRatio",
  // The app's own mark that a figure keeps its colours (onPaper, below).
  "data-colours",
]);

/**
 * The parts of a `style` that are kept. The converter writes a shaded fill as a style ("fill:url(#pgfsh2); stroke:none")
 * where it writes every other fill as attributes; each part is kept as the attribute of its name, under the same checks.
 */
const STYLE_PARTS = new Set(["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "opacity"]);

/** Attributes that point at another part of the same document, and only there. */
const LOCAL_LINKS = new Set(["xlink:href", "href"]);
const NAMESPACES: Record<string, string> = { xmlns: "http://www.w3.org/2000/svg", "xmlns:xlink": "http://www.w3.org/1999/xlink" };

const TAG = /^<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:'[^'<]*'|"[^"<]*"))*)\s*(\/?)>/;
const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g;

export type CleanSvg = { ok: true; svg: string; widthPt: number; heightPt: number } | { ok: false; problem: string };

/** The document with nothing but allowed drawing parts, written again from its pieces; or why it is refused. */
export function cleanSvg(raw: string): CleanSvg {
  const refuse = (what: string): CleanSvg => ({ ok: false, problem: `The compiled figure holds ${what}, which the app does not keep. Draw the figure with plain TikZ drawing commands.` });
  let rest = raw.replace(/^﻿/, "");
  const out: string[] = [];
  const open: string[] = [];
  let size: { widthPt: number; heightPt: number } | null = null;
  while (rest.length > 0) {
    const space = /^\s+/.exec(rest);
    if (space !== null) {
      rest = rest.slice(space[0].length);
      continue;
    }
    // The XML line and comments (the converter's own note) carry nothing of the drawing.
    const skipped = /^<\?xml[^>]*\?>|^<!--[\s\S]*?-->/.exec(rest);
    if (skipped !== null) {
      rest = rest.slice(skipped[0].length);
      continue;
    }
    const tag = TAG.exec(rest);
    if (tag === null) return refuse(rest.startsWith("<") ? `a part the app cannot read ("${rest.slice(0, 30)}")` : "text outside its drawing elements");
    rest = rest.slice(tag[0].length);
    const [, closing, name, attributeText, selfClosing] = tag as unknown as [string, string, string, string, string];
    if (!ELEMENTS.has(name)) return refuse(`a <${name}> element`);
    if (closing === "/") {
      if (open.pop() !== name) return refuse("elements that do not close in order");
      out.push(`</${name}>`);
      continue;
    }
    // By name, so a style's part takes the place of an attribute of the same name, as it does when the drawing is shown.
    const attributes = new Map<string, string>();
    for (const a of attributeText.matchAll(ATTRIBUTE)) {
      const written = a[1] as string;
      const whole = a[2] ?? a[3] ?? "";
      const parts =
        written === "style"
          ? whole
              .split(";")
              .filter((part) => part.trim() !== "")
              .map((part): [string, string] => [part.slice(0, Math.max(0, part.indexOf(":"))).trim(), part.slice(part.indexOf(":") + 1).trim()])
          : ([[written, whole]] as [string, string][]);
      for (const [key, value] of parts) {
        if (written === "style" ? !STYLE_PARTS.has(key) : !ATTRIBUTES.has(key)) return refuse(written === "style" ? `a style the app cannot read ("${whole.slice(0, 60)}")` : `the attribute ${key}`);
        if (key in NAMESPACES && value !== NAMESPACES[key]) return refuse(`another kind of document (${key})`);
        if (LOCAL_LINKS.has(key) && !/^#[\w.:-]+$/.test(value)) return refuse("a link to something outside the figure");
        // A value may name another part of the figure, as url(#id), and nothing else by address.
        if (/url\s*\(/i.test(value) && !/^url\(#[\w.:-]+\)$/.test(value.trim())) return refuse("an address outside the figure");
        if (/[<>&"']|javascript:|data:/i.test(value)) return refuse(`a value the app cannot read (${key})`);
        attributes.set(key, value);
      }
    }
    if (name === "svg" && open.length === 0 && size === null) {
      const width = /^([\d.]+)pt$/.exec(attributes.get("width") ?? "");
      const height = /^([\d.]+)pt$/.exec(attributes.get("height") ?? "");
      if (width === null || height === null || !(Number(width[1]) > 0) || !(Number(height[1]) > 0)) return refuse("no size");
      size = { widthPt: Number(width[1]), heightPt: Number(height[1]) };
    } else if (open.length === 0) {
      return refuse("more than one drawing");
    }
    out.push(`<${name}${[...attributes].map(([key, value]) => ` ${key}='${value}'`).join("")}${selfClosing === "/" ? "/" : ""}>`);
    if (selfClosing !== "/") open.push(name);
  }
  if (size === null || open.length > 0) return refuse("a drawing that does not end");
  return { ok: true, svg: out.join(""), ...size };
}

/** A printer's point in CSS pixels. */
const PX_PER_PT = 96 / 72;

/** A cleaned figure with its root's size set in pixels, `scale` times the size it has on the page. */
export function sizedSvg(svg: string, widthPt: number, heightPt: number, scale: number): string {
  const width = Math.max(1, Math.round(widthPt * PX_PER_PT * scale));
  const height = Math.max(1, Math.round(heightPt * PX_PER_PT * scale));
  return svg.replace(/^<svg([^>]*)>/, (_whole, attributes: string) => `<svg${attributes.replace(/\swidth='[^']*'/, ` width='${width}'`).replace(/\sheight='[^']*'/, ` height='${height}'`)}>`);
}

/** The figure as a picture a model can look at: on white, at one and a half times its size on the page, so small labels can be read. */
export async function figurePicture(svg: string, widthPt: number, heightPt: number): Promise<ImageFile> {
  const image = await loadImage(Buffer.from(sizedSvg(svg, widthPt, heightPt, 1.5)));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.drawImage(image, 0, 0);
  return { data: new Uint8Array(canvas.toBuffer("image/png")), mediaType: "image/png" };
}

/** The white a figure keeps around what it draws, in points: the converter's own border (tex.ts, `--bbox=6pt`). */
const FIGURE_MARGIN_PT = 6;
/** Blank room past that margin a side may keep before it is cut away, in points, so a figure the converter already fitted is left as it is. */
const SPARE_PT = 12;

/**
 * A cleaned figure cut down to what it draws. The converter fits the figure to the box TeX gives it, and a package can leave room in that
 * box where nothing is drawn (the chessboard package leaves a band above its board): drawn on white, the parts that are not near white
 * are measured, and a side with more than SPARE_PT of blank room past the margin has its view moved in (the agent, 2026-12-18). Anything
 * the figure draws stays; a figure whose view cannot be read is kept as it is.
 */
export async function trimmedFigure(figure: { svg: string; widthPt: number; heightPt: number }): Promise<{ svg: string; widthPt: number; heightPt: number }> {
  const box = /^<svg[^>]*\sviewBox='([^']*)'/.exec(figure.svg)?.[1]?.trim().split(/[\s,]+/).map(Number);
  if (box === undefined || box.length !== 4 || box.some((n) => !Number.isFinite(n))) return figure;
  const [vx, vy, vw, vh] = box as [number, number, number, number];
  const scale = 2;
  const image = await loadImage(Buffer.from(sizedSvg(figure.svg, figure.widthPt, figure.heightPt, scale)));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      if ((data[i] as number) < 245 || (data[i + 1] as number) < 245 || (data[i + 2] as number) < 245) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  if (right < 0) return figure;
  // Pixels to the view's own units, which are points for the converter's documents.
  const perUnit = image.width / vw;
  // Only a side with wide blank room is moved in; the others keep their view as the converter set it.
  const spare = (blankPx: number): number => {
    const blank = blankPx / perUnit - FIGURE_MARGIN_PT;
    return blank > SPARE_PT ? blank : 0;
  };
  const cut = { left: spare(left), top: spare(top), right: spare(image.width - 1 - right), bottom: spare(image.height - 1 - bottom) };
  if (cut.left + cut.top + cut.right + cut.bottom === 0) return figure;
  const round = (n: number): number => Math.round(n * 100) / 100;
  const x = vx + cut.left;
  const y = vy + cut.top;
  const w = vw - cut.left - cut.right;
  const h = vh - cut.top - cut.bottom;
  const svg = figure.svg.replace(/^<svg([^>]*)>/, (_whole, attributes: string) =>
    `<svg${attributes
      .replace(/\sviewBox='[^']*'/, ` viewBox='${round(x)} ${round(y)} ${round(w)} ${round(h)}'`)
      .replace(/\swidth='[^']*'/, ` width='${round(w)}pt'`)
      .replace(/\sheight='[^']*'/, ` height='${round(h)}pt'`)}>`,
  );
  return { svg, widthPt: round(w), heightPt: round(h) };
}

/** Packages that draw a board game's pieces, whose black and white are the two sides themselves. */
const BOARD_GAME_PACKAGES = new Set(["chessboard", "skak", "xskak", "chessfss", "igo"]);

/**
 * A figure drawn with a board game's package, kept in its own colours on white (KEPT_COLOURS, shared/figures.ts). Its white pieces are
 * outlines that show the paper through, so a dark look, which swaps ink and paper, would draw White's pieces dark and Black's light (the
 * agent, 2026-12-18). Any other figure, and one already kept, is returned as it is.
 */
export function onPaper(svg: string, tikz: string): string {
  const loaded = [...tikz.matchAll(/\\usepackage(?:\[[^\]]*\])?\{([^}]*)\}/g)].flatMap((m) => (m[1] ?? "").split(",").map((p) => p.trim()));
  if (!loaded.some((p) => BOARD_GAME_PACKAGES.has(p)) || svg.slice(0, svg.indexOf(">")).includes(KEPT_COLOURS)) return svg;
  const box = /^<svg[^>]*\sviewBox='([^']*)'/.exec(svg)?.[1]?.trim().split(/[\s,]+/);
  if (box === undefined || box.length !== 4) return svg;
  const [x, y, w, h] = box as [string, string, string, string];
  return svg.replace(/^<svg([^>]*)>/, (_whole, attributes: string) => `<svg${attributes} ${KEPT_COLOURS}><rect x='${x}' y='${y}' width='${w}' height='${h}' fill='#fff'/>`);
}
