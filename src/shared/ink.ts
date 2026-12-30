// Handwriting and drawing in a Practice item done on paper (PD-27; the drawing tools are stage 5 of the answer-input plan in
// docs/later.md): what is on each page of the pad, kept as plain numbers and words so it can be saved as JSON, drawn again when the item is
// reopened, drawn into pictures for the judge, and listed in words beside those pictures. Nothing here touches the disk or a model.

import { FIGURE_NAME } from "./figures.ts";
import type { PartPoint } from "./part-sets.ts";

/** A page's size in its own units; the window scales it to fit. A4's shape. */
export const INK_PAGE = { width: 1000, height: 1414 } as const;

/**
 * The id of the board a drawn answer's page starts with, when the problem's set of parts holds the ground the drawing sits on (a chess
 * board, a staff; groundedEditor, answer-record.ts). A page that holds only it holds no answer yet.
 */
export const GROUND_ID = "ground";

/** One stroke of the pen: its points as a flat list x, y, pressure (0 to 1), in page units, and the pen's width at full pressure (a stroke
 * saved before pens had widths has none, and is drawn at the middle width). */
export interface InkStroke {
  points: number[];
  w?: number;
}

/**
 * One end of a line or an arrow: where it is, in page units, and the id of the box, oval, words, part or junction it is joined to, if any. A
 * joined end is drawn on that shape's edge wherever the shape is moved; an end joined to a part is drawn on the part's named `point`, and
 * one joined to a junction on the junction. x and y keep where it was last drawn, for when the shape is taken away.
 */
export interface InkEnd {
  x: number;
  y: number;
  to?: string;
  point?: string;
}

/** A line, with an arrowhead at its second end or none. A bent line passes through `bend` halfway along; a straight one has none. */
export interface InkLine {
  kind: "line";
  id: string;
  a: InkEnd;
  b: InkEnd;
  bend?: { x: number; y: number };
  /**
   * How far this line runs beside the line between the middles of the two shapes it joins, in page units, to the left of its own way from a
   * to b: set by the page itself (settled, ink-shapes.ts) when several lines join the same two shapes, as a double bond or arrows both ways.
   */
  side?: number;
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

/**
 * One part of a set of parts (part-sets.ts) put on the page: a resistor, a chess piece, a note on a staff. It keeps what the page needs of
 * the part (its name, size, points and places), so the page reads the same if the set changes, and its picture is drawn from the set. It
 * stands with its middle at (x, y), turned clockwise by `turn` degrees after it is mirrored left to right when `flip` is set. `text` is its
 * label: a name or a value that belongs to it ("R1", "10 kΩ"). A part dropped on a place of another part (a square of a board) sits there,
 * `on` it, and moves and turns with it; x and y keep where it was last drawn.
 */
export interface InkPart {
  kind: "part";
  id: string;
  set: string;
  part: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  turn: 0 | 90 | 180 | 270;
  flip?: true;
  text: string;
  points: PartPoint[];
  places?: PartPoint[];
  on?: { part: string; place: string };
}

/** A junction: a dot where lines are joined to each other. Lines that only cross are not joined (the user, 2026-12-18; docs/later.md). */
export interface InkDot {
  kind: "dot";
  id: string;
  x: number;
  y: number;
}

/** What the drawing tools make; unlike a stroke, each has a kind and an id. */
export type InkShape = InkLine | InkBox | InkLabel | InkAxes | InkPart | InkDot;

/** Anything on a page: a stroke of the pen or a shape. */
export type InkMark = InkStroke | InkShape;

/**
 * The handwriting and drawing of one item: its pages, each a list of marks, oldest (lowest) first. `under` says, page by page, which of the
 * problem's figures is drawn under the page (its mark's id, "f1"), or null for a blank page (stage E of "Answers that fit the problem",
 * docs/later.md): the learner draws over the figure as on a printed sheet, and their marks on that page are drawn in `OVER_FIGURE_INK`, so
 * what the problem gave and what the learner added are told apart in the window and in the pictures. It is absent when no page has one, and
 * a page past its end has none.
 */
export interface InkDoc {
  version: 2;
  pages: InkMark[][];
  under?: (string | null)[];
}

export const isShape = (m: InkMark): m is InkShape => "kind" in m;

/**
 * The colour of the learner's marks on a page drawn over one of the problem's figures: a violet that no figure uses (FIGURE_COLOURS,
 * core/figures/tex.ts, are black, grey, blue, red and green), so a figure's own blue line is never taken for the learner's (the agent,
 * 2026-12-18, after a review found the earlier blue all but the figures' own).
 */
export const OVER_FIGURE_INK = "#6d28d9";

/**
 * Whether a page shows the pad's squared paper. A page over one of the problem's figures has none, even while the figure's picture loads,
 * and nor does a page with a board on it (a part with places, such as a chess board or a staff): the figure or the board is the page's
 * guide, and its own lines never line up with the pad's squares (the user, 2026-12-18).
 */
export const squaredPaper = (under: string | null, marks: readonly InkMark[]): boolean =>
  under === null && !marks.some((m) => isShape(m) && m.kind === "part" && (m.places?.length ?? 0) > 0);

/** The id of the problem's figure under a page, or null for a blank page. */
export const underOf = (doc: InkDoc, index: number): string | null => doc.under?.[index] ?? null;

/** The document with a page added at its end, blank or over one of the problem's figures. */
export function withPageAdded(doc: InkDoc, under: string | null): InkDoc {
  const pages = [...doc.pages, []];
  if (under === null && doc.under === undefined) return { ...doc, pages };
  return { ...doc, pages, under: pages.map((_, i) => (i === pages.length - 1 ? under : underOf(doc, i))) };
}

/** The document without the page at `index`. */
export function withPageRemoved(doc: InkDoc, index: number): InkDoc {
  const pages = doc.pages.filter((_, i) => i !== index);
  if (doc.under === undefined) return { ...doc, pages };
  const under = doc.under.filter((_, i) => i !== index);
  return under.some((u) => u !== null) ? { ...doc, pages, under } : { version: 2, pages };
}

/** One page as it is turned into a picture: its marks and the figure under it. */
export interface InkSheet {
  marks: InkMark[];
  under: string | null;
}

/** The pages that hold anything, in page order: the ones turned into pictures for the judge, which numbers them from 1 in this order. */
export const shownSheets = (doc: InkDoc): InkSheet[] =>
  doc.pages.flatMap((marks, i) => (marks.length > 0 ? [{ marks, under: underOf(doc, i) }] : []));

export const shownPages = (doc: InkDoc): InkMark[][] => shownSheets(doc).map((s) => s.marks);

/** An A4 page's width in points, beside the pad's page width: the size a figure has on paper, the start of its size under a page. */
const PAGE_POINTS = 595.3;
/** The room kept around a figure under a page, in page units. */
const UNDER_MARGIN = 60;
/** A figure under a page is drawn at up to twice its size on an A4 sheet, so a sketch over it has room for a pen. */
const UNDER_GROWTH = 2;
/** The most of a page's height a figure takes, so the rest of the page is left for working below it. */
const UNDER_MOST_HEIGHT = 0.6;
/** Page units in one point of a drawing shown at twice its A4 size: the size a set's parts are made at (core/parts/make.ts), as a figure under a page. */
export const GROWN_UNITS_PER_POINT = (INK_PAGE.width / PAGE_POINTS) * UNDER_GROWTH;

/**
 * Where a figure of `widthPt` by `heightPt` points stands on a page: at twice the size it would have on an A4 sheet, made smaller when that
 * would pass the margins or take more than six tenths of the page's height; centred, at the top.
 */
export function underPlace(widthPt: number, heightPt: number): { x: number; y: number; width: number; height: number } {
  const perPoint = INK_PAGE.width / PAGE_POINTS;
  const room = { width: INK_PAGE.width - 2 * UNDER_MARGIN, height: INK_PAGE.height * UNDER_MOST_HEIGHT };
  const natural = { width: Math.max(1, widthPt) * perPoint, height: Math.max(1, heightPt) * perPoint };
  const scale = Math.min(UNDER_GROWTH, room.width / natural.width, room.height / natural.height);
  const width = natural.width * scale;
  const height = natural.height * scale;
  return { x: (INK_PAGE.width - width) / 2, y: UNDER_MARGIN, width, height };
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isNumbers = (v: unknown): v is number[] => Array.isArray(v) && v.length % 3 === 0 && v.every(isNum);
const isText = (v: unknown): v is string => typeof v === "string";
const isWidth = (v: unknown): v is number => isNum(v) && v > 0;
const asRecord = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function readEnd(value: unknown): InkEnd | null {
  const e = asRecord(value);
  if (e === null || !isNum(e["x"]) || !isNum(e["y"])) return null;
  const to = e["to"];
  const point = e["point"];
  if (!isText(to) || to === "") return { x: e["x"], y: e["y"] };
  return isText(point) && point !== "" ? { x: e["x"], y: e["y"], to, point } : { x: e["x"], y: e["y"], to };
}

/** A part's points or places; null when the value is not a list of named points. */
function readPartPoints(value: unknown): PartPoint[] | null {
  if (!Array.isArray(value)) return null;
  const out: PartPoint[] = [];
  for (const v of value as unknown[]) {
    const p = asRecord(v);
    if (p === null || !isText(p["id"]) || !isNum(p["x"]) || !isNum(p["y"])) return null;
    out.push({ id: p["id"], x: p["x"], y: p["y"] });
  }
  return out;
}

const TURNS = [0, 90, 180, 270] as const;

function readPart(m: Record<string, unknown>, id: string): InkPart | null {
  const { set, part, name, x, y, width, height, turn, text } = m;
  const points = readPartPoints(m["points"] ?? []);
  const places = readPartPoints(m["places"] ?? []);
  const turned = TURNS.find((t) => t === turn);
  if (!isText(set) || !isText(part) || !isText(name) || !isNum(x) || !isNum(y) || !isWidth(width) || !isWidth(height) || !isText(text) || points === null || places === null || turned === undefined) return null;
  const on = asRecord(m["on"]);
  return {
    kind: "part",
    id,
    set,
    part,
    name,
    x,
    y,
    width,
    height,
    turn: turned,
    ...(m["flip"] === true ? { flip: true as const } : {}),
    text,
    points,
    ...(places.length > 0 ? { places } : {}),
    ...(on !== null && isText(on["part"]) && isText(on["place"]) ? { on: { part: on["part"], place: on["place"] } } : {}),
  };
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
      const side = m["side"];
      if (side !== undefined && !isNum(side)) return null;
      const beside = side === undefined ? {} : { side };
      if (m["bend"] === undefined) return { kind, id, a, b, ...beside, head, w };
      const bend = asRecord(m["bend"]);
      if (bend === null || !isNum(bend["x"]) || !isNum(bend["y"])) return null;
      return { kind, id, a, b, bend: { x: bend["x"], y: bend["y"] }, ...beside, head, w };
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
    case "part":
      return readPart(m, id);
    case "dot":
      if (!isNum(x) || !isNum(y)) return null;
      return { kind, id, x, y };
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
  const rawUnder = doc["under"];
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
  // A figure under a page is a mark's id ("f1", "cd-01.f2"); anything else there is read as a blank page.
  const under = Array.isArray(rawUnder) ? pages.map((_, i) => { const u = (rawUnder as unknown[])[i]; return isText(u) && FIGURE_NAME.test(u) ? u : null; }) : [];
  return under.some((u) => u !== null) ? { version: 2, pages, under } : { version: 2, pages };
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
 * What a page's lines join together, through junctions: each group of parts' points (and junctions) that lines join to one another, and the
 * parts' points no line reaches. A line joins its two ends' shapes; a line with a free end joins nothing to anything. An end joined to a part
 * with no points joins the part as a whole. Groups come in the order their first member was added to the page.
 */
export function joinsOf(page: readonly InkMark[]): { groups: string[][]; alone: string[] } {
  const shapes = page.filter(isShape);
  const byId = new Map(shapes.map((s) => [s.id, s]));
  // A node is a part's point ("p", id, point), a part with no points ("p", id), or a junction ("d", id).
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    parent.set(k, r);
    return r;
  };
  const add = (k: string): void => {
    if (!parent.has(k)) parent.set(k, k);
  };
  const order: string[] = [];
  for (const s of shapes) {
    if (s.kind === "dot") order.push(`d\u0000${s.id}`);
    else if (s.kind === "part") {
      if (s.points.length === 0) order.push(`p\u0000${s.id}`);
      else for (const pt of s.points) order.push(`p\u0000${s.id}\u0000${pt.id}`);
    }
  }
  order.forEach(add);
  const nodeOf = (e: InkEnd): string | null => {
    const s = e.to === undefined ? undefined : byId.get(e.to);
    if (s === undefined) return null;
    if (s.kind === "dot") return `d\u0000${s.id}`;
    if (s.kind !== "part") return null;
    if (s.points.length === 0) return `p\u0000${s.id}`;
    return e.point !== undefined && s.points.some((pt) => pt.id === e.point) ? `p\u0000${s.id}\u0000${e.point}` : null;
  };
  const touched = new Set<string>();
  for (const s of shapes) {
    if (s.kind !== "line") continue;
    const a = nodeOf(s.a);
    const b = nodeOf(s.b);
    if (a !== null) touched.add(a);
    if (b !== null) touched.add(b);
    if (a !== null && b !== null) parent.set(find(a), find(b));
  }
  const groups = new Map<string, string[]>();
  for (const k of order) {
    const r = find(k);
    groups.set(r, [...(groups.get(r) ?? []), k]);
  }
  return {
    groups: [...groups.values()].filter((g) => g.length > 1),
    alone: order.filter((k) => k.startsWith("p\u0000") && k.split("\u0000").length === 3 && !touched.has(k)),
  };
}

/**
 * The shapes on the pad's pages, in words for whoever reads the pictures (the judge, a hint, the conversation): the words typed in each box,
 * oval and label exactly, and which shapes each line or arrow joins, which a picture can leave in doubt; each part with its label, and the
 * point of it a line is joined to; what lines and junctions join together, and the points nothing is joined to; and for a page drawn over
 * one of the problem's figures, that the figure is the problem's and the learner's marks are the violet ones. Pages are named as the pictures
 * are numbered (shownSheets) by `label`. Null when no page holds a shape or a figure, so work written with the pen alone gets no list.
 */
export function describeDrawing(doc: InkDoc, label = (i: number): string => `Page ${i + 1}`): string | null {
  const out: string[] = [];
  shownSheets(doc).forEach(({ marks: page, under }, i) => {
    const shapes = page.filter(isShape);
    const over = under === null ? "" : `${label(i)} is drawn over the problem's figure marked figure:${under}: the figure is the problem's; the learner's marks are the violet ones.`;
    if (shapes.length === 0) {
      if (over !== "") out.push(over);
      return;
    }
    const byId = new Map(shapes.map((s) => [s.id, s]));
    // Parts and junctions are numbered on their page in the order they were added, so lines and the joins can name them.
    const partNo = new Map<string, number>();
    const dotNo = new Map<string, number>();
    for (const s of shapes) {
      if (s.kind === "part") partNo.set(s.id, partNo.size + 1);
      else if (s.kind === "dot") dotNo.set(s.id, dotNo.size + 1);
    }
    const pointName = (partId: string, point?: string): string => `part ${partNo.get(partId) ?? "?"}${point === undefined ? "" : `'s point ${quoted(point)}`}`;
    const nodeName = (k: string): string => {
      const [kind, id, point] = k.split("\u0000") as [string, string, string | undefined];
      return kind === "d" ? `junction ${dotNo.get(id) ?? "?"}` : pointName(id, point);
    };
    const nameOf = (s: InkShape): string => {
      switch (s.kind) {
        case "box":
          return s.text.trim() === "" ? "a box with no words" : `the box ${quoted(s.text)}`;
        case "oval":
          return s.text.trim() === "" ? "an oval with no words" : `the oval ${quoted(s.text)}`;
        case "label":
          return `the words ${quoted(s.text)}`;
        case "axes":
          return "a pair of axes";
        case "dot":
          return `junction ${dotNo.get(s.id) ?? "?"}`;
        case "part": {
          const board = s.on === undefined ? undefined : byId.get(s.on.part);
          const how = [
            s.text.trim() === "" ? "" : ` labelled ${quoted(s.text)}`,
            s.turn === 0 ? "" : `, turned ${s.turn}\u00b0 clockwise`,
            s.flip === true ? ", mirrored" : "",
            board?.kind === "part" && s.on !== undefined ? `, on the place ${quoted(s.on.place)} of part ${partNo.get(board.id) ?? "?"}` : "",
          ].join("");
          return `part ${partNo.get(s.id) ?? "?"}, ${quoted(s.name)}${how}`;
        }
        case "line": {
          const end = (e: InkEnd): string => {
            const shape = e.to === undefined ? undefined : byId.get(e.to);
            if (shape === undefined || shape.kind === "line" || shape.kind === "axes") return "a free point";
            if (shape.kind === "part") return pointName(shape.id, e.point !== undefined && shape.points.some((pt) => pt.id === e.point) ? e.point : undefined);
            return shape.kind === "dot" ? `junction ${dotNo.get(shape.id) ?? "?"}` : nameOf(shape);
          };
          const what = `${s.head === "end" ? "an arrow" : "a line"}${s.bend === undefined ? "" : ", bent,"}`;
          const from = end(s.a);
          const to = end(s.b);
          return from === "a free point" && to === "a free point" ? `${what} joined to nothing` : `${what} from ${from} to ${to}`;
        }
      }
    };
    const strokes = page.length - shapes.length;
    const pen = strokes === 0 ? "" : `; and ${strokes} ${strokes === 1 ? "stroke" : "strokes"} written with the pen`;
    out.push(`${over === "" ? "" : `${over} `}${label(i)}: ${shapes.map(nameOf).join("; ")}${pen}.`);
    // What joins what is said apart, as a list a judge can check a circuit or a graph against.
    if (shapes.some((s) => s.kind === "dot" || (s.kind === "part" && s.points.length > 0))) {
      const { groups, alone } = joinsOf(page);
      const joined = groups.map((g, n) => `(${n + 1}) ${g.map(nodeName).join(", ")}`).join("; ");
      out.push(`On ${label(i).replace(/^[A-Z]/, (c) => c.toLowerCase())}, joined to each other by lines and junctions: ${joined === "" ? "nothing" : joined}.${alone.length === 0 ? "" : ` No line reaches ${alone.map(nodeName).join(", ")}.`}`);
    }
  });
  return out.length === 0 ? null : out.join("\n");
}
