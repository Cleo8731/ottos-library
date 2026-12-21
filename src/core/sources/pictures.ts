// The pictures of a Markdown file the user gives (the user, 2026-12-12): a planner or a writer that reads a stretch of the file
// sees the pictures of that stretch, as a person reading the file would.
//
// A Markdown file names its pictures as files beside it ("![](images/cache.svg)"). When the file is taken, each picture it names is
// read and kept with the source as a PNG or JPEG, which is what a model takes. In the saved text the picture's line becomes a mark
// in square brackets with the picture's number, its description if the file gave one, and the words written in a drawing:
//
//   [Picture 3: The request path. Words in it: Client; Load balancer; Cache]
//
// The mark keeps the picture's place, lets a word search find it, and is how read_source knows which pictures a stretch holds
// (tools.ts). No model describes a picture: whoever reads the stretch is shown the picture itself.
//
// A PNG or JPEG is kept byte for byte. A drawing (SVG) is a list of drawing instructions and not a picture a model takes, so it is
// drawn once; a WebP or GIF is drawn as a PNG, which every provider's tools take. A picture on the web is not fetched, and a
// picture that is missing or cannot be drawn leaves its line as the file had it.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { extname, posix } from "node:path";
import type { ImageFile } from "../calls/call-types.ts";

/** The kinds of picture file a Markdown file may name, by what the name ends with. */
const PICTURE_ENDINGS = new Set([".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif"]);

/**
 * A picture's longer side is at most this many pixels, the size a page of a scanned PDF is drawn at (render-pages.ts): sharp enough
 * to read a diagram's small labels, and inside what each provider takes when one call holds many pictures. A smaller picture keeps
 * its own size.
 */
const MAX_SIDE = 1800;
const JPEG_QUALITY = 90;

export function isPictureName(name: string): boolean {
  return PICTURE_ENDINGS.has(extname(name).toLowerCase());
}

/** A picture kept with a source. */
export interface SourcePicture {
  /** Counted from 1 in the order the file first shows each picture. */
  number: number;
  image: ImageFile;
  width: number;
  height: number;
}

/** Reads the file a Markdown file names from its own place ("images/cache.svg"); null when there is none, or it may not be read. */
export type BesideReader = (reference: string) => Promise<Uint8Array | null>;

// ---- Where a Markdown text shows a picture ------------------------------------------------------------------------------------------

/** One place where a Markdown text shows a picture. */
export interface PictureRef {
  at: number;
  length: number;
  /** The description the file gives the picture; often empty. */
  alt: string;
  /** The file it names, as a path from the Markdown file's folder with "/" between the parts; null for a picture on the web. */
  file: string | null;
}

/**
 * "![alt](target)", where the words may hold square brackets in pairs ("![The list [1, 2]](a.png)"), and the target may hold one
 * pair of round brackets ("figure (1).png") and may be followed by a title.
 */
const MARKDOWN_PICTURE = /!\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/g;
const HTML_PICTURE = /<img\b[^>]*>/gi;

/** The path of the file a picture's target names; null for a web address, embedded data or a path that starts at a drive or a root. */
export function fileOfTarget(target: string): string | null {
  let t = target.trim();
  const angled = /^<([^>]*)>/.exec(t);
  // A title may follow the file: ![](cache.png "The cache").
  t = angled !== null ? (angled[1] as string) : t.replace(/\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/, "");
  t = t.trim().replace(/\\/g, "/");
  if (t === "" || /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith("/")) return null;
  t = t.replace(/[?#].*$/, "");
  try {
    t = decodeURIComponent(t);
  } catch {
    // A "%" that is not an escape is part of the name.
  }
  return isPictureName(t) ? t : null;
}

/** Every place where the text shows a picture, in the text's order. */
export function pictureRefs(markdown: string): PictureRef[] {
  const refs: PictureRef[] = [];
  for (const m of markdown.matchAll(MARKDOWN_PICTURE)) refs.push({ at: m.index, length: m[0].length, alt: m[1] as string, file: fileOfTarget(m[2] as string) });
  for (const m of markdown.matchAll(HTML_PICTURE)) {
    const attr = (name: string): string | undefined => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(m[0])?.slice(1).find((v) => v !== undefined);
    const src = attr("src");
    if (src !== undefined) refs.push({ at: m.index, length: m[0].length, alt: attr("alt") ?? "", file: fileOfTarget(src) });
  }
  return refs.sort((a, b) => a.at - b.at);
}

/**
 * The place of a file named from a folder, with "." and ".." worked out: "notes/week 2" and "../images/a.png" give
 * "notes/images/a.png". Null when the name leads out of the top folder.
 */
export function placeBeside(folder: string, reference: string): string | null {
  const joined = posix.normalize(folder === "" ? reference : `${folder}/${reference}`);
  return joined === ".." || joined.startsWith("../") || joined.startsWith("/") ? null : joined;
}

// ---- A picture as a model takes it --------------------------------------------------------------------------------------------------

/**
 * A drawing that gives its frame (viewBox) and no size is drawn at the frame's own size, one pixel to a unit, or smaller when that
 * is over the largest side. Without a size the drawing library draws every such file 300 by 150.
 */
function sizedSvg(bytes: Uint8Array): Uint8Array {
  const svg = new TextDecoder("utf-8").decode(bytes);
  const root = /<svg\b[^>]*>/i.exec(svg);
  if (root === null || /\swidth\s*=/.test(root[0]) || /\sheight\s*=/.test(root[0])) return bytes;
  const frame = /\sviewBox\s*=\s*["']([^"']+)["']/.exec(root[0])?.[1]?.trim().split(/[\s,]+/).map(Number);
  const [, , w, h] = frame ?? [];
  if (w === undefined || h === undefined || !(w > 0) || !(h > 0)) return bytes;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const sized = `${svg.slice(0, root.index)}<svg width="${Math.max(1, Math.round(w * scale))}" height="${Math.max(1, Math.round(h * scale))}"${svg.slice(root.index + 4)}`;
  return new TextEncoder().encode(sized);
}

/** A picture file as a model takes it, with its size; null when the file cannot be drawn. */
export async function drawPicture(bytes: Uint8Array, name: string): Promise<Omit<SourcePicture, "number"> | null> {
  const ending = extname(name).toLowerCase();
  try {
    const image = await loadImage(Buffer.from(ending === ".svg" ? sizedSvg(bytes) : bytes));
    if (!(image.width > 0) || !(image.height > 0)) return null;
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const jpeg = ending === ".jpg" || ending === ".jpeg";
    // A PNG or JPEG that is small enough goes to the model as the file has it.
    if (scale === 1 && (jpeg || ending === ".png")) return { image: { data: bytes, mediaType: jpeg ? "image/jpeg" : "image/png" }, width: image.width, height: image.height };
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    // A drawing with no background of its own is dark lines on nothing: it is drawn on white.
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const data = jpeg ? canvas.toBuffer("image/jpeg", JPEG_QUALITY) : canvas.toBuffer("image/png");
    return { image: { data: new Uint8Array(data), mediaType: jpeg ? "image/jpeg" : "image/png" }, width, height };
  } catch {
    return null;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The words written in a drawing, in the drawing's own order, each piece once: the text of its `<text>` elements. */
export function svgWords(bytes: Uint8Array): string[] {
  const svg = new TextDecoder("utf-8").decode(bytes);
  const words: string[] = [];
  const seen = new Set<string>();
  for (const m of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)) {
    const piece = decodeEntities((m[1] as string).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (piece === "" || seen.has(piece)) continue;
    seen.add(piece);
    words.push(piece);
  }
  return words;
}

// ---- The mark in the saved text -----------------------------------------------------------------------------------------------------

/** The mark that stands where a picture stood. Square brackets inside it become round ones, so the mark ends at its own bracket. */
export function pictureMark(number: number, alt: string, words: readonly string[]): string {
  const clean = (s: string): string => s.replace(/\s+/g, " ").replace(/\[/g, "(").replace(/\]/g, ")").trim();
  const name = clean(alt);
  const inside = words.map(clean).filter((w) => w !== "");
  return `[Picture ${number}${name === "" ? "" : `: ${name}`}${inside.length === 0 ? "" : `. Words in it: ${inside.join("; ")}`}]`;
}

const MARK = /\[Picture (\d+)(?:[:.][^\]]*)?\]/g;

/** The marks that lie, whole or in part, in a stretch of a saved text, in the text's order: each one's picture and where the mark starts. */
export function marksIn(text: string, from: number, to: number): { number: number; at: number }[] {
  const marks: { number: number; at: number }[] = [];
  for (const m of text.matchAll(MARK)) {
    if (m.index >= to) break;
    if (m.index + m[0].length > from) marks.push({ number: Number(m[1]), at: m.index });
  }
  return marks;
}

/**
 * A Markdown text with each picture it names kept and its line turned into a mark. The same file shown twice is one picture, with
 * the same mark at both places.
 */
export async function keepPictures(markdown: string, beside: BesideReader): Promise<{ text: string; pictures: SourcePicture[] }> {
  const pictures: SourcePicture[] = [];
  /** A file's mark, or null when the file is missing or cannot be drawn. */
  const marks = new Map<string, string | null>();
  let text = "";
  let done = 0;
  for (const ref of pictureRefs(markdown)) {
    // A picture written inside another's description is part of that one.
    if (ref.file === null || ref.at < done) continue;
    if (!marks.has(ref.file)) {
      const bytes = await beside(ref.file);
      const drawn = bytes === null ? null : await drawPicture(bytes, ref.file);
      if (bytes === null || drawn === null) marks.set(ref.file, null);
      else {
        const number = pictures.length + 1;
        pictures.push({ number, ...drawn });
        marks.set(ref.file, pictureMark(number, ref.alt, extname(ref.file).toLowerCase() === ".svg" ? svgWords(bytes) : []));
      }
    }
    const mark = marks.get(ref.file) ?? null;
    if (mark === null) continue;
    text += markdown.slice(done, ref.at) + mark;
    done = ref.at + ref.length;
  }
  return { text: text + markdown.slice(done), pictures };
}
