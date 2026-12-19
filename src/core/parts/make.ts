// The parts maker (stage F1 of "Answers that fit the problem", docs/later.md): one model job that makes a set of parts for a kind of
// drawing a problem names ("circuit symbols", "chess pieces and board") when the app has no set of that kind yet. Two calls, as the
// figure writer's: it makes the set, then it is shown a sheet of its parts once (sheet.ts) and keeps the set or mends it.
//
// Each part is drawn in TikZ inside a frame of a size the maker gives, in centimetres, with its connection points and a board's places
// given in the same centimetres. Code wraps each part in a picture whose bounding box is that frame, compiles it in the sealed drawing
// tools (figures/compile.ts) and so knows exactly where each point falls on the compiled drawing: the converter adds the same border on
// every side. A part that draws outside its frame makes its drawing larger than the frame, which code sees and sends back.
//
// The maker is given the kind of drawing and never the problem, so a set is the field's ordinary set and never the parts of one answer
// (the user, 2026-12-18, with the rule that specialist tools never do the exercise).
//
// A kept set grows (the user, 2026-12-19): when a problem's writer names parts the set lacks, the same job adds them (growPartSet), in the
// set's own style, and may put the whole set in a better order. The parts already kept never change and are never taken away, since kept
// problems and the learner's answers name them; what they draw, their names, points and places stay as they were. Each part's TikZ and the
// set's loading lines are kept beside the set (PartSource), so the parts added later can be drawn the way the first ones were.
import * as z from "zod/v4";
import type { AuthorTag } from "../calls/author.ts";
import { noAnswerWords, runModelCall, type CallDeps } from "../calls/call.ts";
import type { Outage } from "../calls/outage.ts";
import { defineShape } from "../calls/output-shape.ts";
import type { Compiled, FigureCompiler } from "../figures/compile.ts";
import { FIGURE_COLOURS, FIGURE_DRAWING_PACKAGES, FIGURE_MATHS_PACKAGES, FIGURE_TIKZ_LIBRARIES, figureTextProblems } from "../figures/tex.ts";
import { GROWN_UNITS_PER_POINT } from "../../shared/ink.ts";
import { partSetProblems, type PartDef, type PartPoint, type PartSet } from "../../shared/part-sets.ts";
import { partsSheet } from "./sheet.ts";

/** The job whose model, effort and time limit the parts maker uses: its own, "Parts for drawings" in Settings. */
export const PARTS_JOB = "parts_maker";

/** A centimetre in the compiled drawing's units, PostScript points. */
const CM_PT = 72 / 2.54;
/** The border the drawing tools put on every side of a drawing: 6 TeX points (figures/tex.ts, FIGURE_STEPS), in PostScript points. */
const BORDER_PT = (6 * 72) / 72.27;
/**
 * How much larger than its frame a compiled part may be and still be taken as inside it; anything past the frame is cut off. The converter
 * measures each letter by its exact outline, which can stand past the box TeX gives it: a chess board's file letters, drawn well inside
 * their frame, measured 1.6 pt past it (2026-12-18, a real set). 3 pt is about a millimetre, too little to cut off anything that shows.
 */
const FRAME_SLACK_PT = 3;
/** Page units in a centimetre of a part: twice its size on an A4 sheet, as a figure under a page is drawn (shared/ink.ts). */
export const PART_UNITS_PER_CM = CM_PT * GROWN_UNITS_PER_POINT;
/**
 * How many parts are compiled at once. Each is a run of its own in the sealed tools; a part drawn with a font made by Metafont (chess
 * pieces) took 26 s alone, a TikZ part under 2 s (2026-12-18), so a set of a dozen such pieces is ready in about a minute and a half.
 */
const AT_ONCE = 4;

export const PARTS_SYSTEM = String.raw`You make a set of parts for the drawing pad of a personal study app. A learner builds a drawn answer from your parts: they place a part on a page, turn or mirror it, write a label beside it, and draw lines from a connection point of one part to a connection point of another. A piece dropped on a board sits on the nearest of the board's places. The app tells the judge of the answer which points each line joins and which place each piece sits on, so your points and places are what the answer is read by.

What you are given
- The kind of drawing, in a few words. You never see a problem: the set serves every problem of that kind, in any course.

What a good set is
- It is the field's ordinary set for that kind of drawing: the parts a learner of the field expects to find, enough to draw any ordinary drawing of the kind, as printed textbooks of the field draw them. It is never only the parts of one answer, and it holds no part that would do the exercise for the learner (a finished circuit, a solved position, a whole molecule).
- Each part is drawn once, in its plainest position. The learner turns and mirrors it.
- A part carries no label, value or name of its own: those are the learner's. A letter or sign that is part of the symbol itself stays (the V of a voltmeter, the + of a cell's terminal where the field prints it, a chess piece's shape).
- Draw in black, with white fills where the field's symbol is hollow or white (a white chess piece, a lamp's circle). The app draws a part in the learner's ink colour, so use no other colour. Lines are at the field's usual weight (thick for a circuit's lines is too heavy; TikZ's default or semithick).

Each part
- id: lowercase letters, digits and dashes, unique in the set ("resistor", "white-king").
- name: what the field calls it, starting with a capital ("Resistor", "White king").
- width and height: the size of its frame, in centimetres. Draw at the size the part has in a printed diagram of the field: about 2 cm for a two-terminal circuit element with its leads, 1 cm for a chess board's square and a little less for a piece that sits on it. A part is at most 8 cm wide and 11 cm high.
- tikz: the TikZ commands that draw the part, in centimetres, inside the frame from (0,0) at its bottom left to (width,height) at its top right. Only drawing commands: the app puts them inside the tikzpicture and fixes the frame, so write no \begin{tikzpicture} or \end{tikzpicture}. Nothing may reach outside the frame: a drawing that does makes the compiled part larger than its frame and is sent back.
- points: where a line joins the part, each with its name and its place in the frame's centimetres (x from the left, y from the bottom). Put each point at the exact end of the part's lead, where a wire meets it: usually on the frame's edge. Name each as the field names a terminal: + and - for a cell or battery; B, C and E for a transistor; a and b where the two ends of a part are alike. A part no line joins (a chess piece, a note on a staff) has no points.
- places: only for a part others sit on (a board, a staff, a grid): each place with its name as the field names it (a1 to h8 for a chess board, seen from White's side; a staff's lines and spaces by their notes) and its centre in the frame's centimetres. Such a part has no points.

What the app gives you (do not load or define these again)
- Packages that draw: ${FIGURE_DRAWING_PACKAGES.join(", ")}. circuitikz's components draw inside the frame with to[R], to[battery1] and the like; give its node's anchors as points where it has them.
- Packages for the maths in a symbol: amsmath, ${FIGURE_MATHS_PACKAGES.join(", ")}.
- TikZ libraries: ${FIGURE_TIKZ_LIBRARIES.join(", ")}.
- More, when the set needs it: loading lists \usepackage, \usetikzlibrary or \usepgfplotslibrary lines, with names and plain options, for the whole set. The app has any package of TeX Live and fetches one that is not on this computer yet by itself, so name a package you know well, and only where it draws the field's own symbols clearly better than TikZ lines would (chess pieces from chessfss in a node, for example). The parts are compiled with latex and no other engine.
- The colour ink is black; use it, black or white only.

What you return
- name: the set's name, the kind of drawing in a few words starting with a capital ("Circuit symbols", "Chess board and pieces").
- loading, and parts in the order a learner would look for them, the most used first.
- No \documentclass, \input or \include, and no reading or writing of files.
- If the kind of drawing has no standard symbols a set could hold (a free sketch, a graph of a function), give no parts and say so in problem.`;

const POINT_NAME = /^[^\s"][^"\n]{0,23}$/;

const pointSchema = z.object({
  name: z.string().regex(POINT_NAME, "a name is 1 to 24 letters, without quotes or line breaks, not starting with a space").describe("The point's or place's name, as the field names it."),
  x: z.number().describe("Centimetres from the frame's left edge."),
  y: z.number().describe("Centimetres from the frame's bottom edge."),
});

const partSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "an id is lowercase letters, digits and dashes").describe("Lowercase letters, digits and dashes, unique in the set."),
  name: z.string().min(1).describe("What the field calls the part, starting with a capital."),
  width: z.number().positive().max(8).describe("The frame's width in centimetres."),
  height: z.number().positive().max(11).describe("The frame's height in centimetres."),
  tikz: z.string().min(5).describe("The TikZ commands that draw the part inside the frame, from (0,0) at its bottom left to (width,height) at its top right; no tikzpicture environment."),
  points: z.array(pointSchema).describe("Where lines join the part; empty for a part no line joins."),
  places: z.array(pointSchema).describe("For a board, a staff or a grid others sit on: its places; otherwise empty."),
});

const setSchema = z.object({
  name: z.string().min(1).max(60).describe("The set's name: the kind of drawing in a few words, starting with a capital."),
  loading: z.array(z.string()).describe("The \\usepackage, \\usetikzlibrary or \\usepgfplotslibrary lines the set needs beyond what the app gives; usually empty."),
  parts: z.array(partSchema).describe("The parts, the most used first."),
  problem: z.string().optional().describe("Only when the kind of drawing has no standard symbols a set could hold: why. Otherwise leave this out."),
});

const lookSchema = z.object({
  keep: z.boolean().describe("True when the set is right as it is."),
  reason: z.string().describe("One or two sentences: what is wrong on the sheet, or that nothing is."),
  set: setSchema.omit({ problem: true }).optional().describe("Only when keep is false: the corrected set, whole."),
});

type MadeSet = z.infer<typeof setSchema>;
type MadePart = z.infer<typeof partSchema>;

/** One part's whole figure text: the set's loading lines, then a picture whose bounding box is the part's frame. */
export function partTikz(loading: readonly string[], part: Pick<MadePart, "width" | "height" | "tikz">): string {
  return [...loading.map((l) => l.trim()).filter((l) => l !== ""), "\\begin{tikzpicture}", `\\path (0,0) rectangle (${part.width},${part.height});`, part.tikz.trim(), "\\end{tikzpicture}"].join("\n");
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** A point given in the frame's centimetres, in the part's page units from its top left. */
const pointOnPage = (p: z.infer<typeof pointSchema>, height: number): PartPoint => ({ id: p.name, x: round1(p.x * PART_UNITS_PER_CM), y: round1((height - p.y) * PART_UNITS_PER_CM) });

/**
 * A compiled part as the pad keeps it, or what is wrong with it. The drawing is cut to its frame (the converter's border taken off every
 * side), the figures' ink is made black so the pad can draw it in the learner's colour, and sizes and points are given in page units.
 */
export function partFromDrawing(part: MadePart, drawing: { svg: string; widthPt: number; heightPt: number }): PartDef | string {
  const frameW = part.width * CM_PT;
  const frameH = part.height * CM_PT;
  const root = /^<svg[^>]*\sviewBox='([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)'[^>]*>/.exec(drawing.svg);
  if (root === null) return `The part "${part.name}" compiled to a drawing the app cannot measure.`;
  const [minX, minY, boxW, boxH] = root.slice(1, 5).map(Number) as [number, number, number, number];
  // The frame fixes the drawing's least size, so a drawing larger than its frame and two borders has something outside the frame.
  const overW = boxW - frameW - 2 * BORDER_PT;
  const overH = boxH - frameH - 2 * BORDER_PT;
  if (overW > FRAME_SLACK_PT || overH > FRAME_SLACK_PT) {
    const by = [overW > FRAME_SLACK_PT ? `${(overW / CM_PT).toFixed(2)} cm wider` : "", overH > FRAME_SLACK_PT ? `${(overH / CM_PT).toFixed(2)} cm taller` : ""].filter((p) => p !== "").join(" and ");
    return `The part "${part.name}" draws outside its frame of ${part.width} by ${part.height} cm: its drawing is ${by} than the frame. Draw everything inside the frame, or make the frame larger.`;
  }
  const svg = drawing.svg
    .replace(/^<svg([^>]*)>/, (_whole, attributes: string) =>
      `<svg${attributes
        .replace(/\swidth='[^']*'/, ` width='${frameW.toFixed(2)}pt'`)
        .replace(/\sheight='[^']*'/, ` height='${frameH.toFixed(2)}pt'`)
        .replace(/\sviewBox='[^']*'/, ` viewBox='${(minX + BORDER_PT).toFixed(2)} ${(minY + BORDER_PT).toFixed(2)} ${frameW.toFixed(2)} ${frameH.toFixed(2)}'`)}>`,
    )
    .replace(new RegExp(`#${FIGURE_COLOURS.ink}\\b`, "gi"), "#000");
  return {
    id: part.id,
    name: part.name.trim(),
    svg,
    width: round1(part.width * PART_UNITS_PER_CM),
    height: round1(part.height * PART_UNITS_PER_CM),
    points: part.points.map((p) => pointOnPage(p, part.height)),
    places: part.places.map((p) => pointOnPage(p, part.height)),
  };
}

/** What is wrong with a part's own text before it is compiled; empty when nothing is. */
function partTextProblems(loading: readonly string[], part: MadePart): string[] {
  if (/\\(?:begin|end)\{tikzpicture\}/.test(part.tikz)) return [`The part "${part.name}": tikz holds only the drawing commands; the app puts them inside the tikzpicture.`];
  return figureTextProblems(partTikz(loading, part)).map((p) => `The part "${part.name}": ${p}`);
}

export type MakeResult =
  | { ok: true; set: Omit<PartSet, "id">; source: PartSource; author: AuthorTag; /** True when the look call changed the first set. */ mended: boolean }
  /**
   * Why there is no set. "unavailable": the drawing tools could not run. "outage": the provider is out of reach or over its limit.
   * "passing": a failure that may pass (a dropped connection). "failed": the maker could not make it; `text` says why.
   */
  | { ok: false; kind: "unavailable" | "outage" | "passing" | "failed"; text: string; outage?: Outage };

/** How a set's parts were drawn: the set's loading lines and each part's TikZ, by its id. A set kept before sources were kept has none. */
export interface PartSource {
  loading: string[];
  tikz: Record<string, string>;
}

export interface MakeDeps {
  call: CallDeps;
  compiler: FigureCompiler;
}

/** Runs `work` on each item, `AT_ONCE` at a time, and gives the results in the items' order. */
async function eachAtOnce<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, lane));
  return out;
}

/** The loading lines of two lists as one, each once, in order. */
const joined = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b].map((l) => l.trim()).filter((l) => l !== ""))];

/** The source of parts drawn with these loading lines. */
const sourceOf = (loading: readonly string[], parts: readonly MadePart[]): PartSource => ({ loading: joined(loading, []), tikz: Object.fromEntries(parts.map((p) => [p.id, p.tikz])) });

/**
 * Compiles a maker's parts into the parts the pad keeps, each text once however often a call's answers repeat it, and says what is wrong
 * with them. When the drawing tools could not run, that is not the parts' fault: `unavailable` says so and the answer is let through.
 */
function partBuilder(compiler: FigureCompiler) {
  const compiled = new Map<string, Compiled>();
  let unavailable: string | null = null;
  const compileOne = async (text: string): Promise<Compiled> => {
    const known = compiled.get(text);
    if (known !== undefined) return known;
    const result = await compiler.compile(text);
    compiled.set(text, result);
    return result;
  };
  const build = async (loading: readonly string[], made: readonly MadePart[]): Promise<{ parts: PartDef[] } | { problems: string[] }> => {
    const before = made.flatMap((part) => partTextProblems(loading, part));
    if (before.length > 0) return { problems: before };
    const results = await eachAtOnce(made, (part) => compileOne(partTikz(loading, part)));
    const problems: string[] = [];
    const parts: PartDef[] = [];
    for (const [i, result] of results.entries()) {
      const part = made[i] as MadePart;
      if (!result.ok) {
        if (result.unavailable === true) unavailable = result.problems[0] ?? "The drawing tools could not run.";
        else problems.push(...result.problems.map((p) => `The part "${part.name}": ${p}`));
        continue;
      }
      const def = partFromDrawing(part, result);
      if (typeof def === "string") problems.push(def);
      else parts.push(def);
    }
    return unavailable !== null ? { problems: [] } : problems.length > 0 ? { problems } : { parts };
  };
  return { build, unavailable: (): string | null => unavailable };
}

/** A failed call as the maker's result. */
function failureOf(result: { outcome: string; reason: string; outage?: Outage }, what: string): { ok: false; kind: "outage" | "passing" | "failed"; text: string; outage?: Outage } {
  if (result.outage !== undefined) return { ok: false, kind: "outage", text: result.reason, outage: result.outage };
  if (result.outcome === "error") return { ok: false, kind: "passing", text: result.reason };
  return { ok: false, kind: "failed", text: result.outcome === "timeout" ? `${what} took too long, so it was stopped.` : result.outcome === "refused_shape" ? (noAnswerWords(result) ?? "The parts did not pass their checks, twice.") : result.reason };
}

/** The sheet's words for the maker: what the picture attached shows. */
const SHEET_WORDS = "The picture attached is a sheet of its parts, each at its size on the page inside a faint dashed frame, with its name under it. Red dots with names are its connection points; blue dots with names are a board's places.";

/**
 * Makes a set of parts for a kind of drawing: the make call, then the look call. A set that passed its checks is kept even when the look
 * call fails. `mustHold` names parts a problem's writer said it needs, which the set is to hold among the rest.
 */
export async function makePartSet(deps: MakeDeps, kind: string, mustHold: readonly string[] = []): Promise<MakeResult> {
  const builder = partBuilder(deps.compiler);
  /** The set as the pad keeps it, or what is wrong with it. */
  const built = async (made: Omit<MadeSet, "problem">): Promise<{ set: Omit<PartSet, "id"> } | { problems: string[] }> => {
    const result = await builder.build(made.loading, made.parts);
    if ("problems" in result) return result;
    const set = { name: made.name.trim(), parts: result.parts };
    const problems = partSetProblems({ id: "set", ...set });
    return problems.length > 0 ? { problems } : { set };
  };
  const checked = async (made: Omit<MadeSet, "problem">): Promise<string[]> => {
    if ((made as MadeSet).problem !== undefined && made.parts.length === 0) return [];
    const result = await built(made);
    return "problems" in result ? result.problems : [];
  };

  const asked = mustHold.length === 0 ? "" : `\n\nAmong the rest, the set must hold these parts, which a problem needs: ${mustHold.map((n) => `"${n}"`).join(", ")}.`;
  const prompt = `The kind of drawing: ${kind.trim()}${asked}\n\nMake the set of parts for it.`;
  const made = await runModelCall(deps.call, {
    job: PARTS_JOB,
    system: PARTS_SYSTEM,
    prompt,
    shape: defineShape({ name: "give_parts", description: "Give the set of parts.", schema: setSchema, laterChecks: (v) => checked(v) }),
  });
  if (!made.ok) return failureOf(made, "Making the parts");
  const unavailable = builder.unavailable();
  if (unavailable !== null) return { ok: false, kind: "unavailable", text: unavailable };
  const said = made.value.problem?.trim() ?? "";
  if (said !== "" || made.value.parts.length === 0) return { ok: false, kind: "failed", text: `The parts maker made no set for "${kind.trim()}": ${said === "" ? "it gave no parts." : said}` };
  const first = await built(made.value);
  if ("problems" in first) return { ok: false, kind: "failed", text: "The parts were lost before they could be kept." };

  // The look: the maker sees its parts on a sheet, with their points and places marked, once, and keeps the set or gives it again whole.
  const sheet = await partsSheet(first.set);
  const looked = await runModelCall(deps.call, {
    job: PARTS_JOB,
    system: PARTS_SYSTEM,
    prompt: `You made this set of parts earlier. ${SHEET_WORDS}\n\n${prompt}\n\nYour set:\n${JSON.stringify({ name: made.value.name, loading: made.value.loading, parts: made.value.parts })}\n\nLook at each part as the learner will see it. Check that it looks as the field's printed diagrams draw it and can be told apart from the others; that nothing is cut off at its frame; that each red dot sits exactly where a line should join, at the end of a lead; that each blue dot is at the centre of its place, under the right name; and that the set holds what an ordinary drawing of this kind needs. If the set is right, keep it. Otherwise give the corrected set, whole.`,
    shape: defineShape({
      name: "give_verdict",
      description: "Say whether the set is right, and give the corrected set when it is not.",
      schema: lookSchema,
      extraChecks: (v) => (v.keep || v.set !== undefined ? [] : ["keep is false, so give the corrected set in set."]),
      laterChecks: (v) => (v.keep || v.set === undefined ? Promise.resolve([]) : checked(v.set)),
    }),
    attachments: [{ kind: "images", images: [sheet], label: "the sheet of parts" }],
  });
  // An outage or a failed look leaves the first set, which passed its checks.
  if (looked.ok && !looked.value.keep && looked.value.set !== undefined) {
    const mend = await built(looked.value.set);
    if ("set" in mend) return { ok: true, set: mend.set, source: sourceOf(looked.value.set.loading, looked.value.set.parts), author: looked.author, mended: true };
  }
  return { ok: true, set: first.set, source: sourceOf(made.value.loading, made.value.parts), author: made.author, mended: false };
}

const growSchema = z.object({
  loading: z.array(z.string()).describe("The \\usepackage, \\usetikzlibrary or \\usepgfplotslibrary lines the new parts need beyond the set's own and what the app gives; usually empty."),
  parts: z.array(partSchema).describe("Only the new parts. Empty only when every part asked for is already in the set, under another name."),
  order: z.array(z.string()).describe("Every part's id once, the set's and the new ones: the order a learner looks for them in, the most used first, related parts together."),
  reason: z.string().describe("One sentence: what was added, and any part asked for that the set already holds under another name."),
});

const growLookSchema = z.object({
  keep: z.boolean().describe("True when the new parts and the order are right as they are."),
  reason: z.string().describe("One or two sentences: what is wrong on the sheet, or that nothing is."),
  growth: growSchema.optional().describe("Only when keep is false: the corrected addition, whole: loading, the new parts and the order."),
});

type Growth = z.infer<typeof growSchema>;

export type GrowResult =
  | {
      ok: true;
      /** The new parts, as the pad keeps them. */
      added: PartDef[];
      /** Every part's id, old and new, in the set's new order. */
      order: string[];
      /** How the new parts were drawn. */
      source: PartSource;
      author: AuthorTag;
      /** True when the look call changed the first addition. */
      mended: boolean;
    }
  /** As MakeResult's: "failed" also when the maker added nothing, every part asked for being in the set already. */
  | { ok: false; kind: "unavailable" | "outage" | "passing" | "failed"; text: string; outage?: Outage };

/** A length in page units, in a part's centimetres, as the maker gives sizes and points. */
const inCm = (units: number): number => Number((units / PART_UNITS_PER_CM).toFixed(2));

/** A kept part as the maker wrote it, in centimetres from its frame's bottom left, with its TikZ where it was kept. */
function partAsMade(part: PartDef, tikz: string | undefined): Record<string, unknown> {
  const at = (p: PartPoint): { name: string; x: number; y: number } => ({ name: p.id, x: inCm(p.x), y: inCm(part.height - p.y) });
  return { id: part.id, name: part.name, width: inCm(part.width), height: inCm(part.height), ...(tikz === undefined ? {} : { tikz }), points: part.points.map(at), places: part.places.map(at) };
}

/**
 * Adds parts a problem needs to a kept set: the grow call, then a look at the whole set on a sheet. The set's parts stay exactly as they
 * are; the maker gives only the new parts, drawn as the set's own, and the order of the whole set. Null source: a set kept before sources
 * were, whose parts the maker sees only on the sheet.
 */
export async function growPartSet(deps: MakeDeps, set: PartSet, source: PartSource | null, wanted: readonly string[]): Promise<GrowResult> {
  const builder = partBuilder(deps.compiler);
  const ids = new Set(set.parts.map((p) => p.id));
  const names = new Set(set.parts.map((p) => p.name.trim().toLowerCase()));
  const loadingOf = (g: Pick<Growth, "loading">): string[] => joined(source?.loading ?? [], g.loading);
  /** The new parts as the pad keeps them and the set in its new order, or what is wrong. */
  const built = async (g: Growth): Promise<{ added: PartDef[]; parts: PartDef[] } | { problems: string[] }> => {
    const problems: string[] = [];
    const fresh = new Set<string>();
    for (const part of g.parts) {
      if (ids.has(part.id) || fresh.has(part.id)) problems.push(`The new part "${part.name}" has the id "${part.id}", which the set already uses: give a new part an id of its own.`);
      if (names.has(part.name.trim().toLowerCase())) problems.push(`The set already holds a part named "${part.name}": leave it as it is, and give only new parts.`);
      fresh.add(part.id);
    }
    const every = [...ids, ...fresh];
    const missing = every.filter((id) => !g.order.includes(id));
    const unknown = g.order.filter((id) => !ids.has(id) && !fresh.has(id));
    if (missing.length > 0 || unknown.length > 0 || new Set(g.order).size !== g.order.length) {
      problems.push(`order lists every part's id once, the set's and the new ones${missing.length > 0 ? `; it leaves out ${missing.map((i) => `"${i}"`).join(", ")}` : ""}${unknown.length > 0 ? `; no part has the id ${unknown.map((i) => `"${i}"`).join(", ")}` : ""}.`);
    }
    if (problems.length > 0) return { problems };
    const result = await builder.build(loadingOf(g), g.parts);
    if ("problems" in result) return result;
    const byId = new Map([...set.parts, ...result.parts].map((p) => [p.id, p]));
    const parts = g.order.map((id) => byId.get(id) as PartDef);
    const setProblems = partSetProblems({ id: set.id, name: set.name, parts });
    return setProblems.length > 0 ? { problems: setProblems } : { added: result.parts, parts };
  };
  const checked = async (g: Growth): Promise<string[]> => {
    if (g.parts.length === 0) return [];
    const result = await built(g);
    return "problems" in result ? result.problems : [];
  };

  const asked = wanted.map((n) => `"${n}"`).join(", ");
  const kept = JSON.stringify(set.parts.map((p) => partAsMade(p, source?.tikz[p.id])));
  const loadingLine = source === null ? "Its loading lines were not kept: give any your new parts need." : `Its loading lines: ${source.loading.length === 0 ? "none" : JSON.stringify(source.loading)}.`;
  const prompt = `The kind of drawing: ${set.name}\n\nThe app keeps this set of parts for it, and every problem of the kind draws with it. ${SHEET_WORDS}\n${loadingLine}\nIts parts, in their order${set.parts.some((p) => source?.tikz[p.id] === undefined) ? " (a part given with no tikz was kept without it: see it on the sheet)" : ""}:\n${kept}\n\nA problem needs parts the set lacks: ${asked}.\n\nAdd them. Draw each new part as the set's own are drawn: at the size the set's parts of that kind have (a new piece as large as the pieces there), with the same lines and style, the same way of naming points and places, and with the same package where the set draws with one. With them, add the other parts of their family that the set lacks (asked for a white queen, add the black queen too, and any other chess piece the set lacks): the learner then chooses among the field's parts, and the new parts never point to one answer. Leave out a part asked for that the set already holds under another name, and say so in reason.\nThe parts already in the set stay exactly as they are: never change, rename or take away one, and give a new part an id and a name the set does not use.\nThen give order: every part's id once, the set's and the new ones, in the order a learner looks for them, the most used first, related parts together (a new piece among the pieces, a new note value beside the other notes). You may move the set's own parts too.`;
  const sheetBefore = await partsSheet(set);
  const grown = await runModelCall(deps.call, {
    job: PARTS_JOB,
    system: PARTS_SYSTEM,
    prompt,
    shape: defineShape({ name: "give_new_parts", description: "Give the new parts and the order of the whole set.", schema: growSchema, laterChecks: (v) => checked(v) }),
    attachments: [{ kind: "images", images: [sheetBefore], label: "the sheet of the set's parts" }],
  });
  if (!grown.ok) return failureOf(grown, "Adding the parts");
  const unavailable = builder.unavailable();
  if (unavailable !== null) return { ok: false, kind: "unavailable", text: unavailable };
  if (grown.value.parts.length === 0) return { ok: false, kind: "failed", text: `Nothing was added to "${set.name}": ${grown.value.reason}` };
  const first = await built(grown.value);
  if ("problems" in first) return { ok: false, kind: "failed", text: "The new parts were lost before they could be kept." };

  // The look: the whole set, in its new order, on one sheet, so the new parts are seen beside the old.
  const sheet = await partsSheet({ parts: first.parts });
  const looked = await runModelCall(deps.call, {
    job: PARTS_JOB,
    system: PARTS_SYSTEM,
    prompt: `You added parts to a kept set earlier. ${SHEET_WORDS} It shows the whole set, in the order you gave.\n\n${prompt}\n\nYour addition:\n${JSON.stringify(grown.value)}\n\nLook at each new part beside the set's own. Check that it is drawn as they are, at the size of its kind, and can be told apart from them; that nothing is cut off at its frame; that each red dot sits where a line should join and each blue dot at the centre of its place; and that the order puts related parts together. If the addition is right, keep it. Otherwise give the corrected addition, whole. The set's own parts stay as they are.`,
    shape: defineShape({
      name: "give_verdict",
      description: "Say whether the addition is right, and give the corrected addition when it is not.",
      schema: growLookSchema,
      extraChecks: (v) => (v.keep || (v.growth !== undefined && v.growth.parts.length > 0) ? [] : ["keep is false, so give the corrected addition, with its new parts, in growth."]),
      laterChecks: (v) => (v.keep || v.growth === undefined ? Promise.resolve([]) : checked(v.growth)),
    }),
    attachments: [{ kind: "images", images: [sheet], label: "the sheet of the grown set" }],
  });
  // An outage or a failed look leaves the first addition, which passed its checks.
  if (looked.ok && !looked.value.keep && looked.value.growth !== undefined) {
    const g = looked.value.growth;
    const mend = await built(g);
    if ("added" in mend) return { ok: true, added: mend.added, order: g.order, source: sourceOf(g.loading, g.parts), author: looked.author, mended: true };
  }
  return { ok: true, added: first.added, order: grown.value.order, source: sourceOf(grown.value.loading, grown.value.parts), author: grown.author, mended: false };
}
