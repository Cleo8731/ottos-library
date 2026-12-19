// Sets of parts for the drawing pad (stage E of "Answers that fit the problem", docs/later.md): the symbols of a subject's drawings (a
// circuit's resistors and cells, a chess board and its pieces, a staff and its notes), each with a picture and the named points a wire is
// joined to, or the places other parts sit on. A set is data the app keeps, made when a problem first needs it (stage F) and used by every
// later problem that asks for the same kind of drawing; nothing here is written into the pad's code. Nothing here touches the disk.

/** A named point of a part, in the part's own units: page units at the part's size, from its top-left corner, before it is turned. */
export interface PartPoint {
  id: string;
  x: number;
  y: number;
}

/** One part of a set. */
export interface PartDef {
  /** Unique in its set: lowercase letters, digits and dashes ("resistor", "white-king"). */
  id: string;
  /** What the part is called, as a learner of the subject calls it ("Resistor", "White king"). */
  name: string;
  /** Its picture: a cleaned SVG (figures/svg.ts) in black on nothing, the shape of `width` by `height`. */
  svg: string;
  /** Its size on the pad's page, in page units (a page is 1000 wide). */
  width: number;
  height: number;
  /** Where wires are joined to it ("a" and "b" of a resistor, "+" and "-" of a cell); empty for a part no wire joins (a chess piece). */
  points: PartPoint[];
  /** Where other parts sit on it (a chess board's squares, a staff's lines and spaces); empty for most parts. */
  places: PartPoint[];
}

/** A set of parts, as the app keeps it. */
export interface PartSet {
  id: string;
  /** The kind of drawing it is for, in a few words ("Circuit symbols"): what a problem's writer names to use it. */
  name: string;
  parts: PartDef[];
}

/** The largest part, as a share of the page's width or height: a board as large as a chess board leaves room to write beside it. */
export const PART_MOST = 0.8;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === "string";
const asRecord = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const ID = /^[a-z0-9][a-z0-9-]*$/;
/** A point's or a place's name: short words a judge can quote ("+", "a", "e4", "G4 beat 3"). */
const POINT_ID = /^[^\s"][^"\n]{0,23}$/;

function readPoints(value: unknown): PartPoint[] | null {
  if (!Array.isArray(value)) return null;
  const out: PartPoint[] = [];
  for (const v of value as unknown[]) {
    const p = asRecord(v);
    if (p === null || !isText(p["id"]) || !isNum(p["x"]) || !isNum(p["y"])) return null;
    out.push({ id: p["id"], x: p["x"], y: p["y"] });
  }
  return out;
}

/** A part read from outside (the database, a message from the main process), or null when it is not well formed. Only known fields are copied. */
export function readPart(value: unknown): PartDef | null {
  const p = asRecord(value);
  if (p === null) return null;
  const { id, name, svg, width, height } = p;
  const points = readPoints(p["points"] ?? []);
  const places = readPoints(p["places"] ?? []);
  if (!isText(id) || !isText(name) || !isText(svg) || !isNum(width) || !isNum(height) || points === null || places === null) return null;
  return { id, name, svg, width, height, points, places };
}

/** A set read from outside, or null when it or any of its parts is not well formed. */
export function readPartSet(value: unknown): PartSet | null {
  const s = asRecord(value);
  if (s === null || !isText(s["id"]) || !isText(s["name"]) || !Array.isArray(s["parts"])) return null;
  const parts: PartDef[] = [];
  for (const v of s["parts"] as unknown[]) {
    const part = readPart(v);
    if (part === null) return null;
    parts.push(part);
  }
  return { id: s["id"], name: s["name"], parts };
}

/**
 * What is wrong with a set, in words the set's maker can act on; empty when nothing is. A set the pad can use: at least one part; ids,
 * names and point names unique where they must be; every point and place inside its part; sizes a page holds.
 */
export function partSetProblems(set: PartSet): string[] {
  const out: string[] = [];
  if (set.name.trim() === "") out.push("The set has no name.");
  if (set.parts.length === 0) out.push("The set has no parts.");
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const part of set.parts) {
    const who = `The part "${part.name || part.id}"`;
    if (!ID.test(part.id)) out.push(`${who} has the id "${part.id}"; an id is lowercase letters, digits and dashes.`);
    if (ids.has(part.id)) out.push(`Two parts have the id "${part.id}".`);
    ids.add(part.id);
    const name = part.name.trim().toLowerCase();
    if (name === "") out.push(`The part "${part.id}" has no name.`);
    else if (names.has(name)) out.push(`Two parts are named "${part.name}".`);
    names.add(name);
    if (part.svg.trim() === "") out.push(`${who} has no picture.`);
    if (!(part.width > 0) || !(part.height > 0)) out.push(`${who} has no size.`);
    if (part.width > 1000 * PART_MOST || part.height > 1414 * PART_MOST) out.push(`${who} is larger than a page holds with room to write.`);
    for (const [kind, list] of [["point", part.points], ["place", part.places]] as const) {
      const seen = new Set<string>();
      for (const p of list) {
        if (!POINT_ID.test(p.id)) out.push(`${who} has a ${kind} named "${p.id}"; a name is 1 to 24 letters without quotes or line breaks.`);
        if (seen.has(p.id)) out.push(`${who} has two ${kind}s named "${p.id}".`);
        seen.add(p.id);
        if (p.x < 0 || p.y < 0 || p.x > part.width || p.y > part.height) out.push(`${who}'s ${kind} "${p.id}" is outside the part.`);
      }
    }
  }
  return out;
}

/** The part of a set by its id. */
export const partOf = (set: PartSet, id: string): PartDef | undefined => set.parts.find((p) => p.id === id);

/**
 * A part's picture in an ink colour: the SVG with black drawn in that colour instead (a part drawn over one of the problem's figures is in
 * the learner's blue, as their other marks there are). Black given in any of the usual ways is changed, and the picture's own default fill
 * is set, which is black too; white and other colours stay as they are.
 */
export function inkedSvg(svg: string, colour: string): string {
  const black = /(fill|stroke)(\s*[:=]\s*["']?)(?:#000000|#000|black|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\))(?=["';\s)>/]|$)/gi;
  const changed = svg.replace(black, (_m, what: string, sep: string) => `${what}${sep}${colour}`);
  // The root's own fill, which its shapes take when they name none, is set only where the root names none (a root's "none" stays).
  const root = /<svg\b[^>]*>/.exec(changed);
  if (root === null || /\sfill\s*=/.test(root[0])) return changed;
  return changed.replace(root[0], root[0].replace(/^<svg\b/, `<svg fill='${colour}'`));
}

/** The parts of a set that others sit on: a chess board, a staff, a grid. */
export const boardsOf = (set: PartSet): PartDef[] => set.parts.filter((p) => p.places.length > 0);

/** The words of a name or a text, lowercased: "Treble staff" is "treble" and "staff". */
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) ?? [];

/**
 * The board of a set that a problem's drawing sits on, read from the problem's own words, or null when the set has no board or the words
 * do not single one out. A set with one board (a chess board) gives it; with several (a treble staff, a bass staff, a staff without a
 * clef), the board with the largest share of its name's words in the first text that tells them apart: the words of an empty ground's
 * figure, then the form the answer is asked in, then the statement. A word counts when the text holds it, so "chessboard" holds "chess"
 * and "board", and "an empty treble staff" holds all of "Treble staff" but only one word of "Staff without clef".
 */
export function groundOf(set: PartSet, texts: readonly string[]): PartDef | null {
  const boards = boardsOf(set);
  if (boards.length <= 1) return boards[0] ?? null;
  for (const text of texts) {
    const lower = text.toLowerCase();
    const scored = boards.map((b) => {
      const words = wordsOf(b.name).filter((w) => w.length > 1);
      return { b, score: words.length === 0 ? 0 : words.filter((w) => lower.includes(w)).length / words.length };
    });
    const best = Math.max(...scored.map((s) => s.score));
    const top = scored.filter((s) => s.score === best);
    if (best > 0 && top.length === 1) return (top[0] as { b: PartDef }).b;
  }
  return null;
}
