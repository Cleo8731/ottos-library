// Handwriting and drawing in a Practice item done on paper (PD-27; the drawing tools are stage 5 of the answer-input plan in
// docs/later.md): what is on each page of the pad, kept as plain numbers and words so it can be saved as JSON, drawn again when the item is
// reopened, drawn into pictures for the judge, and listed in words beside those pictures. Nothing here touches the disk or a model.

/** A page's size in its own units; the window scales it to fit. A4's shape. */
export const INK_PAGE = { width: 1000, height: 1414 } as const;

/** One stroke of the pen: its points as a flat list x, y, pressure (0 to 1), in page units, and the pen's width at full pressure (a stroke
 * saved before pens had widths has none, and is drawn at the middle width). */
export interface InkStroke {
  points: number[];
  w?: number;
}

/**
 * One end of a line or an arrow: where it is, in page units, and the id of the box, oval or words it is joined to, if any. A joined end is
 * drawn on that shape's edge wherever the shape is moved; x and y keep where it was last drawn, for when the shape is taken away.
 */
export interface InkEnd {
  x: number;
  y: number;
  to?: string;
}

/** A line, with an arrowhead at its second end or none. A bent line passes through `bend` halfway along; a straight one has none. */
export interface InkLine {
  kind: "line";
  id: string;
  a: InkEnd;
  b: InkEnd;
  bend?: { x: number; y: number };
  head: "none" | "end";
  w: number;
}

/** A box or an oval: its top-left corner, its size, and the words written in it, centred and wrapped to its width. */
export interface InkBox {
  kind: "box" | "oval";
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  w: number;
}

/** Words typed on the page, from their top-left corner; a line break starts a new line. */
export interface InkLabel {
  kind: "label";
  id: string;
  x: number;
  y: number;
  text: string;
}

/** A pair of axes over an area: the vertical one up its left edge and the horizontal one along its bottom, each ending in an arrowhead. */
export interface InkAxes {
  kind: "axes";
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  w: number;
}

/** What the drawing tools make; unlike a stroke, each has a kind and an id. */
export type InkShape = InkLine | InkBox | InkLabel | InkAxes;

/** Anything on a page: a stroke of the pen or a shape. */
export type InkMark = InkStroke | InkShape;

/** The handwriting and drawing of one item: its pages, each a list of marks, oldest (lowest) first. */
export interface InkDoc {
  version: 2;
  pages: InkMark[][];
}

export const isShape = (m: InkMark): m is InkShape => "kind" in m;

/** The pages that hold anything, in page order: the ones turned into pictures for the judge, which numbers them from 1 in this order. */
export const shownPages = (doc: InkDoc): InkMark[][] => doc.pages.filter((p) => p.length > 0);

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isNumbers = (v: unknown): v is number[] => Array.isArray(v) && v.length % 3 === 0 && v.every(isNum);
const isText = (v: unknown): v is string => typeof v === "string";
const isWidth = (v: unknown): v is number => isNum(v) && v > 0;
const asRecord = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function readEnd(value: unknown): InkEnd | null {
  const e = asRecord(value);
  if (e === null || !isNum(e["x"]) || !isNum(e["y"])) return null;
  const to = e["to"];
  return isText(to) && to !== "" ? { x: e["x"], y: e["y"], to } : { x: e["x"], y: e["y"] };
}

/** A stroke, or (when `shapes` is true, in a document of version 2) a shape; null when the value is neither, well formed. */
function readMark(value: unknown, shapes: boolean): InkMark | null {
  const m = asRecord(value);
  if (m === null) return null;
  if (!("kind" in m)) {
    if (!isNumbers(m["points"])) return null;
    const w = m["w"];
    return isWidth(w) ? { points: m["points"], w } : { points: m["points"] };
  }
  const id = m["id"];
  if (!shapes || !isText(id) || id === "") return null;
  const { kind, x, y, width, height, w, text } = m;
  switch (kind) {
    case "line": {
      const a = readEnd(m["a"]);
      const b = readEnd(m["b"]);
      const head = m["head"];
      if (a === null || b === null || !isWidth(w) || (head !== "none" && head !== "end")) return null;
      if (m["bend"] === undefined) return { kind, id, a, b, head, w };
      const bend = asRecord(m["bend"]);
      if (bend === null || !isNum(bend["x"]) || !isNum(bend["y"])) return null;
      return { kind, id, a, b, bend: { x: bend["x"], y: bend["y"] }, head, w };
    }
    case "box":
    case "oval":
      if (!isNum(x) || !isNum(y) || !isWidth(width) || !isWidth(height) || !isText(text) || !isWidth(w)) return null;
      return { kind, id, x, y, width, height, text, w };
    case "label":
      if (!isNum(x) || !isNum(y) || !isText(text)) return null;
      return { kind, id, x, y, text };
    case "axes":
      if (!isNum(x) || !isNum(y) || !isWidth(width) || !isWidth(height) || !isWidth(w)) return null;
      return { kind, id, x, y, width, height, w };
    default:
      return null;
  }
}

/**
 * The handwriting in a value that came from outside (a saved column, a message from the window), or null when it is not well formed: a
 * version other than 1 or 2, a page that is not a list, or a mark that is not a whole stroke or (in version 2) a whole shape. A document of
 * version 1, saved before the drawing tools, holds strokes only and is read as version 2. Only the fields it knows are copied, so nothing
 * else rides along.
 */
export function readInk(value: unknown): InkDoc | null {
  const doc = asRecord(value);
  if (doc === null || (doc["version"] !== 1 && doc["version"] !== 2) || !Array.isArray(doc["pages"])) return null;
  const shapes = doc["version"] === 2;
  const pages: InkMark[][] = [];
  for (const page of doc["pages"] as unknown[]) {
    if (!Array.isArray(page)) return null;
    const marks: InkMark[] = [];
    for (const value of page as unknown[]) {
      const mark = readMark(value, shapes);
      if (mark === null) return null;
      marks.push(mark);
    }
    pages.push(marks);
  }
  return { version: 2, pages };
}

/** The handwriting saved as text; null when there is none or the text is not well formed, so a bad saved value never breaks the item screen. */
export function parseInk(text: string | null): InkDoc | null {
  if (text === null) return null;
  try {
    return readInk(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Words for a model, in quotes, on one line. */
const quoted = (text: string): string => JSON.stringify(text.trim().replace(/\s*\n\s*/g, " / "));

/**
 * The shapes on the pad's pages, in words for whoever reads the pictures (the judge, a hint, the conversation): the words typed in each box,
 * oval and label exactly, and which shapes each line or arrow joins, which a picture can leave in doubt. Pages are numbered as the pictures
 * are (shownPages). Null when no page holds a shape, so work written with the pen alone gets no list.
 */
export function describeDrawing(doc: InkDoc): string | null {
  const out: string[] = [];
  shownPages(doc).forEach((page, i) => {
    const shapes = page.filter(isShape);
    if (shapes.length === 0) return;
    const byId = new Map(shapes.map((s) => [s.id, s]));
    const name = (s: InkShape): string => {
      switch (s.kind) {
        case "box":
          return s.text.trim() === "" ? "a box with no words" : `the box ${quoted(s.text)}`;
        case "oval":
          return s.text.trim() === "" ? "an oval with no words" : `the oval ${quoted(s.text)}`;
        case "label":
          return `the words ${quoted(s.text)}`;
        case "axes":
          return "a pair of axes";
        case "line": {
          const end = (to: string | undefined): string => {
            const shape = to === undefined ? undefined : byId.get(to);
            return shape === undefined || shape.kind === "line" || shape.kind === "axes" ? "a free point" : name(shape);
          };
          const what = `${s.head === "end" ? "an arrow" : "a line"}${s.bend === undefined ? "" : ", bent,"}`;
          const from = end(s.a.to);
          const to = end(s.b.to);
          return from === "a free point" && to === "a free point" ? `${what} joined to nothing` : `${what} from ${from} to ${to}`;
        }
      }
    };
    const strokes = page.length - shapes.length;
    const pen = strokes === 0 ? "" : `; and ${strokes} ${strokes === 1 ? "stroke" : "strokes"} written with the pen`;
    out.push(`Page ${i + 1}: ${shapes.map(name).join("; ")}${pen}.`);
  });
  return out.length === 0 ? null : out.join("\n");
}
