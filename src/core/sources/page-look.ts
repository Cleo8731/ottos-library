// What a PDF page shows besides plain words, read from its drawing instructions (PDF.js's operator list), so a reader can be
// shown the page itself where its taken-out text loses something (the user, 2026-12-14): a picture or a drawing, maths, or a
// scan that carries hidden recognised text.
//
// The measures below were set on two test files made for it on 2026-12-14: a LaTeX article (prose, inline and display maths,
// a booktabs table, a ruled table, a TikZ tree, a pgfplots chart, a photograph, a framed paragraph, a flowchart of three boxes,
// and a logo and a rule on every page) and a page printed by Chromium (bullet lists, rounded code boxes, a bordered table, an
// SVG bar chart and flowchart, a photograph, MathML). Each guess errs towards showing a page: a page shown for nothing costs
// one picture when it is read, while a figure missed is never seen.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

const { OPS } = pdfjs;

/** How PDF.js writes a path's steps (its `DrawOPS`, which it does not export): each code is followed by its points. */
const DRAW = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 } as const;

/** What a page shows besides plain words. */
export interface PageLook {
  /** A picture of a page: an image over most of it and no text a reader can see, as a scan with hidden recognised text is saved. */
  scan: boolean;
  /** A picture or a drawing that is part of the page's matter: a photograph, a diagram, a chart. */
  figure: boolean;
  /** Maths set in a maths font, whose taken-out text loses its shape (a fraction, a power, a root). */
  formula: boolean;
}

/** A thing drawn on a page, by where it sits, so the same thing on most pages can be told apart as the page's furniture. */
interface Drawn {
  key: string;
}

/** What one page's instructions draw; `pageLooks` decides from the marks of every page together. */
export interface PageMarks {
  /** Images large enough to be a picture of something. */
  images: Drawn[];
  /** Drawn shapes that are not plain boxes: anything with a slanted line or a curve, other than a rounded box. */
  shapes: Drawn[];
  /** Plain boxes (square or rounded) narrower than most of the page: a bar of a chart, a box of a flowchart. */
  boxes: Drawn[];
  /** Small pointed marks, of slanted lines only: an arrowhead. */
  arrowheads: Drawn[];
  /** Characters set in a maths font. */
  mathChars: number;
  /** Characters a reader can see. */
  visibleChars: number;
  /** True when one image covers most of the page. */
  covered: boolean;
}

/** A line thinner than this, in points, is a rule (a table's border, an underline, a fraction's bar): LaTeX draws them 0.4 pt, Chromium a pixel. */
const THIN = 2.5;
/** A shape whose longer side is under this, in points, is a mark: a bullet (4 pt) or an arrowhead (3 to 6 pt). */
const TINY = 8;
/** An image covering less of the page than this is an icon or a logo: the test's logo covered 0.4%, its photographs 6% and 7%. */
const IMAGE_SHARE = 0.01;
/** An image covering this much of the page, with no visible text, makes the page a scan. */
const COVER_SHARE = 0.7;
/** A box at least this wide, as a share of the page, is a background behind text (a code box, a note): the test's were 89%. */
const WIDE_BOX = 0.6;
/** This many narrow boxes on a page are a drawing: three made the test's flowchart, four its bar chart. Two do with an arrowhead. */
const BOXES = 3;
/** A page whose visible text is shorter than this has none to speak of, as pdf.ts counts a page of text this short as having none. */
const VISIBLE_CHARS = 20;
/** This many characters in a maths font make a page of maths: one display formula had 6 to 10, a line of inline maths 3. */
const MATH_CHARS = 6;
/** Something drawn in the same place on at least this share of the pages is the pages' furniture: a logo, a rule, a slide's bar. */
const FURNITURE_SHARE = 0.5;
/** Furniture is only looked for in a file of at least this many pages. */
const FURNITURE_PAGES = 4;

/** Fonts that set maths: TeX's maths fonts, the AMS symbols, and any font named for maths (Cambria Math, STIX, Latin Modern Math). */
const MATH_FONT = /CMMI|CMSY|CMEX|CMBSY|MSAM|MSBM|EUFM|EUSM|RSFS|ESINT|STMARY|Math|STIX|Symbol/i;
/** Characters a maths font also sets that are not maths: the bullets of a list. */
const NOT_MATHS = /^[\s•·▪◦‣–]*$/u;

const IMAGE_OPS: ReadonlySet<number> = new Set([
  OPS.paintImageMaskXObject,
  OPS.paintImageMaskXObjectGroup,
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageXObjectRepeat,
  OPS.paintImageMaskXObjectRepeat,
  OPS.paintSolidColorImageMask,
]);
const TEXT_OPS: ReadonlySet<number> = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const times = (m: Matrix, n: readonly number[]): Matrix => [
  m[0] * (n[0] as number) + m[2] * (n[1] as number),
  m[1] * (n[0] as number) + m[3] * (n[1] as number),
  m[0] * (n[2] as number) + m[2] * (n[3] as number),
  m[1] * (n[2] as number) + m[3] * (n[3] as number),
  m[0] * (n[4] as number) + m[2] * (n[5] as number) + m[4],
  m[1] * (n[4] as number) + m[3] * (n[5] as number) + m[5],
];

/** The box, on the page, that a box in the current drawing space lands on: [left, bottom, right, top]. */
function onPage(m: Matrix, x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
  const xs = [m[0] * x0 + m[2] * y0, m[0] * x1 + m[2] * y0, m[0] * x0 + m[2] * y1, m[0] * x1 + m[2] * y1].map((x) => x + m[4]);
  const ys = [m[1] * x0 + m[3] * y0, m[1] * x1 + m[3] * y0, m[1] * x0 + m[3] * y1, m[1] * x1 + m[3] * y1].map((y) => y + m[5]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** A drawn thing's place, to the nearest 2 points, so the same logo or rule on every page has the same key. */
const keyOf = (kind: string, b: readonly number[]): string => `${kind}:${b.map((v) => Math.round(v / 2)).join(",")}`;

/** How a path's segments run: straight along the page's edges, slanted, or curved, and in how many separate pieces. */
function pathShape(data: ArrayLike<number>): { pieces: number; straight: number; slanted: number; curves: number } {
  let pieces = 0;
  let straight = 0;
  let slanted = 0;
  let curves = 0;
  let x = 0;
  let y = 0;
  for (let k = 0; k < data.length; ) {
    const op = data[k++];
    if (op === DRAW.moveTo) {
      x = data[k] as number;
      y = data[k + 1] as number;
      k += 2;
      pieces++;
    } else if (op === DRAW.lineTo) {
      const nx = data[k] as number;
      const ny = data[k + 1] as number;
      k += 2;
      if (Math.abs(nx - x) < 0.01 || Math.abs(ny - y) < 0.01) straight++;
      else slanted++;
      x = nx;
      y = ny;
    } else if (op === DRAW.curveTo) {
      curves++;
      x = data[k + 4] as number;
      y = data[k + 5] as number;
      k += 6;
    } else if (op === DRAW.quadraticCurveTo) {
      curves++;
      x = data[k + 2] as number;
      y = data[k + 3] as number;
      k += 4;
    } else if (op !== DRAW.closePath) break;
  }
  return { pieces, straight, slanted, curves };
}

/** A font's name, for a font PDF.js has loaded with its extra properties; null when it has none. */
export type FontNames = (id: string) => string | null;

/**
 * What one page draws. `list` is the page's operator list, `view` the page's box ([left, bottom, right, top] in points), and
 * `fontName` names a font by the id the list sets it with.
 */
export function pageMarks(list: { fnArray: readonly number[]; argsArray: readonly unknown[] }, view: readonly number[], fontName: FontNames): PageMarks {
  const width = Math.abs((view[2] as number) - (view[0] as number));
  const area = width * Math.abs((view[3] as number) - (view[1] as number));
  const marks: PageMarks = { images: [], shapes: [], boxes: [], arrowheads: [], mathChars: 0, visibleChars: 0, covered: false };
  let m: Matrix = IDENTITY;
  let mode = 0;
  let maths = false;
  const saved: { m: Matrix; mode: number }[] = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i] as number;
    const args = list.argsArray[i] as unknown[] | null;
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      saved.push({ m, mode });
      const matrix = fn === OPS.paintFormXObjectBegin ? (args?.[0] as number[] | null | undefined) : null;
      if (matrix !== null && matrix !== undefined && matrix.length === 6) m = times(m, matrix);
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) {
      const back = saved.pop();
      if (back !== undefined) ({ m, mode } = back);
    } else if (fn === OPS.transform && args !== null) {
      m = times(m, args as number[]);
    } else if (fn === OPS.setTextRenderingMode && args !== null) {
      mode = args[0] as number;
    } else if (fn === OPS.setFont && args !== null) {
      maths = MATH_FONT.test(fontName(String(args[0])) ?? "");
    } else if (TEXT_OPS.has(fn) && args !== null) {
      const glyphs = Array.isArray(args[0]) ? (args[0] as unknown[]) : [];
      // Render modes 3 and 7 draw nothing: the hidden text a scanner lays over its picture of the page.
      const seen = mode !== 3 && mode !== 7;
      for (const g of glyphs) {
        const unicode = typeof g === "object" && g !== null && "unicode" in g ? String((g as { unicode: unknown }).unicode) : "";
        if (unicode.trim() === "") continue;
        if (seen) marks.visibleChars++;
        if (seen && maths && !NOT_MATHS.test(unicode)) marks.mathChars++;
      }
    } else if (IMAGE_OPS.has(fn)) {
      // An image fills the unit square of the drawing space it is painted in.
      const b = onPage(m, 0, 0, 1, 1);
      const share = ((b[2] - b[0]) * (b[3] - b[1])) / area;
      if (share >= COVER_SHARE) marks.covered = true;
      if (share >= IMAGE_SHARE) marks.images.push({ key: keyOf("image", b) });
    } else if (fn === OPS.constructPath && args !== null) {
      const [paint, data, minMax] = args as [number, ArrayLike<number>[] | null, ArrayLike<number> | null];
      // A path that is only a clip draws nothing.
      if (paint === OPS.endPath || minMax === null || data === null || data[0] === undefined) continue;
      const b = onPage(m, minMax[0] as number, minMax[1] as number, minMax[2] as number, minMax[3] as number);
      const w = b[2] - b[0];
      const h = b[3] - b[1];
      if (Math.min(w, h) < THIN) continue;
      const shape = pathShape(data[0]);
      if (Math.max(w, h) < TINY) {
        // A bullet is round; an arrowhead is a few slanted lines.
        if (shape.slanted >= 2 && shape.curves === 0) marks.arrowheads.push({ key: keyOf("arrowhead", b) });
      } else if (shape.slanted === 0 && shape.straight >= 2 * shape.pieces) {
        if (w < WIDE_BOX * width) marks.boxes.push({ key: keyOf("box", b) });
      } else marks.shapes.push({ key: keyOf("shape", b) });
    }
  }
  return marks;
}

/** What each page shows, from the marks of every page of the file: what sits in the same place on most pages is left out. */
export function pageLooks(all: readonly PageMarks[]): PageLook[] {
  const furniture = new Set<string>();
  if (all.length >= FURNITURE_PAGES) {
    const pagesWith = new Map<string, number>();
    for (const marks of all) for (const key of new Set([...marks.images, ...marks.shapes, ...marks.boxes, ...marks.arrowheads].map((d) => d.key))) pagesWith.set(key, (pagesWith.get(key) ?? 0) + 1);
    for (const [key, count] of pagesWith) if (count >= FURNITURE_SHARE * all.length) furniture.add(key);
  }
  const own = (drawn: readonly Drawn[]): number => drawn.filter((d) => !furniture.has(d.key)).length;
  return all.map((marks) => {
    const scan = marks.covered && marks.visibleChars < VISIBLE_CHARS;
    return {
      scan,
      figure: !scan && (own(marks.images) > 0 || own(marks.shapes) > 0 || own(marks.boxes) >= BOXES || (own(marks.boxes) >= BOXES - 1 && own(marks.arrowheads) > 0)),
      formula: !scan && marks.mathChars >= MATH_CHARS,
    };
  });
}
