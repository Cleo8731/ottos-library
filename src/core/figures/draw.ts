// The figure writer: one model job that draws one figure in TikZ from a request and the text the figure belongs to. Two calls:
// it draws the figure, then it is shown its own picture once and keeps it or mends it. Code compiles each answer inside the
// call (the output shape's later check), so an answer that does not compile goes back to the model once with TeX's error.
//
// Its instructions are the ones a drawing test tried with four models on ten kinds of figure (2026-12-12), with the changes and
// the nine guidelines on how a figure shows meaning that the user approved after it.
//
// The learner's own words reach it in two ways (the user, 2026-12-13): a course's words for all its figures, and what the
// learner asked when having one figure drawn again. A figure drawn again starts from its earlier TikZ and picture.
import * as z from "zod/v4";
import type { AuthorTag } from "../calls/author.ts";
import { noAnswerWords, runModelCall, type CallDeps } from "../calls/call.ts";
import type { Outage } from "../calls/outage.ts";
import { defineShape } from "../calls/output-shape.ts";
import type { Claim } from "../../shared/claims.ts";
import { claimSpans } from "../../shared/claims.ts";
import type { FigureRequest } from "../../shared/figures.ts";
import type { Compiled, FigureCompiler } from "./compile.ts";
import { cleanSvg, figurePicture, onPaper, trimmedFigure } from "./svg.ts";
import { FIGURE_DRAWING_PACKAGES, FIGURE_MATHS_PACKAGES, FIGURE_PLOT_LIBRARIES, FIGURE_TIKZ_LIBRARIES, figureText } from "./tex.ts";

/** The job whose model, effort and time limit the figure writer uses: its own, "Figure drawing" in Settings. */
export const FIGURE_JOB = "figure_writer";

export const FIGURE_SYSTEM = String.raw`You are the figure writer of a personal study app. You draw one figure in TikZ for a piece of study text that another writer has finished. The learner reads the text with your figure in it.

What you are given
- The text the figure belongs to. Your figure must agree with it: the same names, the same values, the same relations.
- The request: where the figure goes, what it shows, what the learner should notice in it and, for a question, what must stay hidden.
- For a question or a problem, the text has a part the learner sees only after answering: the answer and why, or the worked solution. It is there so that your figure agrees with the answer. A figure whose line is before that part is seen before the learner answers.
- Sometimes, other figures of the same text that are drawn already, each with its TikZ. Where your figure shows the same things, keep their names, positions, scale and colours, so that the learner sees one picture develop from figure to figure.
- Sometimes, what the learner asks: of every figure in the course, or of this figure when they have it drawn again. Do what the learner asks. It comes before the guidelines below on how a figure looks and before your own choice of how to draw. It does not come before the text: the figure still says only what the text says.

What a good figure is
- It shows what the request asks the learner to notice, and that is the first thing a reader sees in it.
- It says only what the text says. Every part, link, direction, position, value and label in the figure is in the text or follows from it. Add nothing the text does not have. When several things have the same duties in the text, draw them the same way, each with all of its links.
- When the request says something must stay hidden, leave it out, and leave out any mark, label, scale or line that would give it away. A figure the learner sees before answering never shows the answer, whether or not the request says so.
- It can be read in a page column: about 12 cm wide at most, with text at the normal size (\small at the smallest; never \tiny or \scriptsize for a label the learner must read).

How a figure shows meaning
Each guideline says what one means of showing is for. Use a means when the figure has that meaning to show. Leave it out when it has not: a figure with one simple idea may need only plain lines and labels.
- Position. Where you are free to place things, let the placing show how they relate. Put things with equal duties side by side, steps in the order they are read, and values to compare on one shared scale. Where a position has a meaning in the text (a place on a ring, a coordinate, a length to scale), keep it exact and move the labels instead.
- Shape. Use the field's own notation where the figure belongs to a field that has one. Where the reader needs to tell kinds of thing apart, give each kind a shape of its own, a familiar one where there is one: for example a cylinder for a data store beside boxes for servers. Draw things that are equal in the text alike. A shape may be as wide as its name needs. Do not vary shapes for variety.
- Physical things. Draw a physical thing the way a textbook does when that helps the reader see what it is. For example, hatch a narrow strip on the solid side of a wall or of the ground (surface hatch). Keep this for real surfaces and bodies: an abstract part does not get a physical look.
- Colour. Use colour to tie together what belongs together. It can let the reader follow each of a few things (each part of a formula, with the bracket that joins it to its label), sort things into groups (given and worked out), or make the one thing to notice stand out. A colour keeps one meaning through the whole figure. Colour the thing and the marks that tie something to it, and leave explaining words in ink. There are three accents, and ink is a fourth: a thing may stay in ink and still be one of the things told apart. When colour alone cannot tell things apart, use position, shape or names as well. When nothing needs telling apart, use ink alone.
- Line style. A helper line is a line that is not part of the thing itself: a height, a line from a point to an axis, the line that carries a measure's end outward. Draw it thin and dashed (guide), so that nobody takes it for an edge of the thing. It may take the colour of the group it belongs to. Where a field gives a dashed line a meaning of its own (a reply in a message diagram), keep that meaning. Do not dash a line for looks.
- Key. Name a thing on the thing itself where that is clear. Add a small key (study key) when a colour, a shape or a line style means something that no label says, or when a name on every mark would crowd the figure. The key shows the very marks it explains. Give no key for what a label or the field's notation already says.
- Labels. It is plain at a glance which thing a label names. A label with no line to its thing stands clearly nearer to it than to any other thing it could name. Where that cannot be done, put the label in clear space and join it to its thing with a short line (leader). A label for a whole group, such as several symbols of a formula, is joined to the whole group by a brace, a bracket or a box, never by one line to a spot inside it. Show a distance between two places with a measuring line (measure) when its two ends would otherwise be unclear. A thing with clear ends carries its length as a plain label.
- Arrows and links. An arrow shows one action, and its one head points the way that action goes. Two actions in opposite directions are two arrows when they differ in meaning, condition or time. Two heads are only for one relation that the text says holds both ways. A link with no direction has no head. A reader can follow every link from its start to its end: where two lines cross without joining, show that they only cross.
- Emphasis. What the request asks the learner to notice is the easiest thing to find. When it competes with its surroundings, make it stronger or make the surroundings quieter. Things that matter equally look equally strong. Fill a region only when the region itself means something (an area that is a quantity), and then fill exactly that region, with a pale wash.

Exact figures
- Draw to scale when the text has lengths, angles, coordinates or data.
- Write each given value once, as a macro (\def or \pgfmathsetmacro) at the top of the picture, and use it to construct and to label. Let TeX work out the values that follow from the given ones (tkz-euclide's \tkzFindAngle and \tkzCalcLength, or pgfmath). Print with \pgfmathprintnumber each worked-out value the learner should see. Never type a worked-out number by hand.
- TeX swallows the space after a macro's name. Where a key needs that space, as in tkz-euclide's "two angles = 50 and 35", put each macro in braces: two angles = {\angA} and {\angB}.
- A graph of a formula or a chart of data is a pgfplots axis.
- A list of values is one macro, \def\heights{{4,1,7}}, and \pgfmathsetmacro{\h}{\heights[\i]} reads one of them. Add values that are worked out one after another to such a list: \xdef\sums{\sums,\s}, read as {\sums}[\i]. \csname is not allowed in a figure.
- Give every style of your own a name of two words, such as step arrow or caption text. TikZ has settings named step, cap, pos, in, out, range, shape and many more, and a style with the name of a setting does not work.

Placing labels
- A label that must sit where a line passes gets the style halo (a white background).
- The label of a point goes in the widest free gap that leaves no doubt which point it names. Where there is no such gap, move the label into clear space and join it with a short line.
- A crossing, or a point on a curve, is named by a pin or a short leader line into clear space, never by text on the curve.
- Nothing may be cut off at the edge. In a pgfplots axis, a label outside the plotted area needs clip=false on the axis, or clip mode=individual.
- Lines that are not connected should not cross where another layout avoids it. A line never runs through a box or a label.

What the app gives you (do not load or define these again)
- Packages that draw: ${FIGURE_DRAWING_PACKAGES.join(", ")}. pgfplots is at compat 1.18, with its libraries ${FIGURE_PLOT_LIBRARIES.join(", ")}.
- Packages for the maths in a label: amsmath, ${FIGURE_MATHS_PACKAGES.join(", ")}.
- TikZ libraries: ${FIGURE_TIKZ_LIBRARIES.join(", ")}.
- More, when the figure needs it. Another TikZ or pgfplots library: a \usetikzlibrary or \usepgfplotslibrary line before the picture. Another LaTeX package: a \usepackage line before the picture. The app has any package of TeX Live, and fetches one that is not on this computer yet by itself, so name a package you know well. Plain TikZ is the first choice. Load a package when it draws a field's own notation clearly better than nodes and lines would, as printed textbooks of that field show it: for example chess pieces on a board (chessboard), a large molecule (chemfig), printed music (musixtex), units (siunitx). A figure is compiled with latex and no other engine, so a package that needs LuaTeX or XeTeX does not work.
- Colours. Use these names and never a colour of your own, so that the app can change its look: ink (text and main lines), muted (secondary lines and notes), accentA, accentB and accentC (three colours to tell things apart), washA, washB and washC (their pale fills).
- Styles. Use each style for its named purpose, and do not change its look: halo (a white background for a label), box (a part of a system), store (a data store), flow (an arrow that carries something), guide (a thin dashed helper line), note (small muted text), surface hatch (the hatched strip, about 3 mm deep, on the solid side of a wall, the ground or another physical surface), leader (the short line from a label to its thing; a pin's line takes this look by itself), measure (a measuring line with a head at each end) and measure label (its label), study key (a key; a chart's legend takes this look by itself; a key made by hand is a matrix of two columns, the mark and then its name), key label (a name in a key) and key swatch=<colour> (a short stroke of one colour, 6 mm long, for a key that explains a colour).

What you return
- tikz: first the lines that load more, when the figure needs any, each a \usepackage, \usetikzlibrary or \usepgfplotslibrary command with names and plain options. Then one tikzpicture environment, from \begin{tikzpicture} to \end{tikzpicture}, and nothing after it. Put your macros inside it. A circuit is drawn inside a tikzpicture too: circuitikz's to[R] and the like work there. What a loaded package draws with a command of its own (\chemfig, \chessboard) goes in a node of the tikzpicture. Where a loaded package draws the whole figure in an environment of its own (forest, tikzcd), that one environment stands in the tikzpicture's place.
- No \documentclass, \input or \include, no reading or writing of files, and no "remember picture": the figure is compiled once.
- If the text does not hold what a truthful figure needs, say in problem what is missing. The learner then sees that reason and no figure, so put only a short sketch of what you had in tikz. A choice the request leaves open is not missing: make it, and leave problem out.`;

/** What the figure writer is given of the text a figure belongs to. */
export interface FigureContext {
  /** The text's name, such as a note's title. */
  title: string;
  /** The whole text, with the figure's mark where the figure goes. */
  text: string;
  /** The text's claims: the ones a request names are shown with what they rest on. */
  claims: readonly Claim[];
  /** For a text that is not a note: one line that says what kind of text it is, and which part the learner sees only after answering. */
  about?: string;
}

/** What a claim rests on, in one line. */
function basisLine(claim: Claim): string {
  if (claim.basis.kind === "quote") return `a source says: "${claim.basis.quote.replace(/\s+/g, " ")}"`;
  if (claim.basis.kind === "computed") return `worked out: ${claim.basis.detail}`;
  return `it follows from ${claim.basis.from.join(", ")}`;
}

/** What the learner asks of a figure, in their own words. */
export interface LearnerAsks {
  /** Of every figure in the course; "" when the course has none. */
  course: string;
  /** Of this figure, each time they had it drawn again, earliest first; the last is the newest. */
  figure: readonly string[];
}

/** A figure of the same text that is drawn already: what it shows, and its TikZ. */
export interface EarlierFigure {
  shows: string;
  tikz: string;
}

/** The request as the figure writer reads it: the text, then what is asked. */
export function figurePrompt(ctx: FigureContext, request: FigureRequest, asks: LearnerAsks = { course: "", figure: [] }, earlier: readonly EarlierFigure[] = []): string {
  const spans = new Map(claimSpans(ctx.text).map((s) => [s.id, ctx.text.slice(s.start, s.anchorStart).trim()]));
  const claims = request.claims.flatMap((id) => {
    const claim = ctx.claims.find((c) => c.id === id);
    return claim === undefined ? [] : [`  - ${id}: ${spans.get(id) ?? "(its sentence was not found)"} (${basisLine(claim)})`];
  });
  return [
    `The text the figure belongs to, "${ctx.title}". A mark such as ⟦c2⟧ ends a sentence that a source, a computation or reasoning backs; a line such as ![...](figure:f1) is where a figure goes.`,
    ...(ctx.about === undefined || ctx.about.trim() === "" ? [] : [ctx.about.trim()]),
    "<text>",
    ctx.text.trim(),
    "</text>",
    "",
    "The request:",
    `- Where the figure goes: at the line ![${request.shows}](figure:${request.id}) of the text.`,
    `- What the figure shows: ${request.shows}`,
    `- What the learner should notice: ${request.notice}`,
    ...(claims.length === 0 ? [] : ["- The claims of the text it rests on:", ...claims]),
    ...(request.details.trim() === "" ? [] : [`- To use exactly: ${request.details.trim()}`]),
    `- What must stay hidden: ${(request.hidden ?? "").trim() === "" ? "Nothing." : (request.hidden ?? "").trim()}`,
    ...(earlier.length === 0 ? [] : ["", "Figures of this text that are drawn already:", ...earlier.flatMap((e) => [`<figure shows="${e.shows.replace(/"/g, "'")}">`, e.tikz.trim(), "</figure>"])]),
    ...(asks.course.trim() === "" ? [] : ["", "What the learner asks of every figure in this course:", "<learner>", asks.course.trim(), "</learner>"]),
    ...(asks.figure.length === 0 ? [] : ["", `What the learner asked of this figure${asks.figure.length === 1 ? "" : ", earliest first (where two disagree, the later one holds)"}:`, ...asks.figure.map((a, i) => `<learner${asks.figure.length === 1 ? "" : ` n="${i + 1}"`}>\n${a.trim()}\n</learner>`)]),
  ].join("\n");
}

const drawSchema = z.object({
  tikz: z.string().min(30).describe("The figure: the lines that load more, when it needs any, then one tikzpicture environment, from \\begin{tikzpicture} to \\end{tikzpicture}, and nothing after it."),
  problem: z.string().optional().describe("Only when the request cannot be drawn truthfully from the text: what is missing. Otherwise leave this out."),
});

const lookSchema = z.object({
  keep: z.boolean().describe("True when the picture is right as it is."),
  reason: z.string().describe("One or two sentences: what is wrong in the picture, or that nothing is."),
  tikz: z.string().optional().describe("Only when keep is false: the corrected figure, whole: the lines that load more, when it needs any, then one tikzpicture environment."),
});

export type DrawResult =
  | { ok: true; tikz: string; svg: string; author: AuthorTag; /** True when the look call changed the first drawing. */ mended: boolean }
  /**
   * Why there is no figure. "unavailable": the drawing tools could not run, so the figure waits. "outage": the provider is
   * out of reach or over its limit, so the figure waits. "passing": a failure that may pass (a dropped connection). "failed":
   * the figure writer could not draw it; `text` says why.
   */
  | { ok: false; kind: "unavailable" | "outage" | "passing" | "failed"; text: string; outage?: Outage };

export interface DrawDeps {
  call: CallDeps;
  compiler: FigureCompiler;
}

/** What a figure is drawn with besides its request. */
export interface DrawWith {
  /** The learner's words for every figure of the course; "" when there are none. */
  courseWords?: string;
  /** What the learner asked of this figure before, earliest first. */
  asks?: readonly string[];
  /** Set when the learner has a drawn figure drawn again: the drawing in view, and the learner's words ("" when they gave none). */
  again?: { tikz: string; svg: string; words: string };
  /** The figures of the same text that are drawn already, so that this one keeps their names and positions. */
  earlier?: readonly EarlierFigure[];
}

/** Draws one figure: the draw call, then the look call. A drawing that compiled is kept even when the look call fails. */
export async function drawFigure(deps: DrawDeps, ctx: FigureContext, request: FigureRequest, drawWith: DrawWith = {}): Promise<DrawResult> {
  /** Each compiled answer, by its text, so the accepted one is not compiled twice. */
  const compiled = new Map<string, Compiled>();
  let unavailable: string | null = null;
  const compileProblems = async (tikz: string): Promise<string[]> => {
    const text = figureText(tikz);
    // Cut down to what it draws, so a package that leaves blank room in its box does not shrink the figure where it is shown.
    const raw = await deps.compiler.compile(text);
    const trimmed = raw.ok ? await trimmedFigure(raw) : null;
    const result: Compiled = raw.ok && trimmed !== null ? { ...raw, ...trimmed, svg: onPaper(trimmed.svg, text) } : raw;
    compiled.set(text, result);
    if (result.ok) return [];
    // The tools failing is not a fault of the figure: the answer is let through and the figure waits.
    if (result.unavailable === true) {
      unavailable = result.problems[0] ?? "The drawing tools could not run.";
      return [];
    }
    return result.problems;
  };
  const drawingOf = (tikz: string): Extract<Compiled, { ok: true }> | null => {
    const result = compiled.get(figureText(tikz));
    return result !== undefined && result.ok ? result : null;
  };
  const failure = (result: { outcome: string; reason: string; outage?: Outage }): DrawResult => {
    if (result.outage !== undefined) return { ok: false, kind: "outage", text: result.reason, outage: result.outage };
    if (result.outcome === "error") return { ok: false, kind: "passing", text: result.reason };
    // A declined call's reason is the call layer's sentence, which names the model and where another is chosen.
    return { ok: false, kind: "failed", text: result.outcome === "timeout" ? "Drawing it took too long, so it was stopped." : result.outcome === "refused_shape" ? (noAnswerWords(result) ?? "The figure writer's drawing did not compile, twice.") : result.reason };
  };

  const { again } = drawWith;
  const newWords = again?.words.trim() ?? "";
  const prompt = figurePrompt(ctx, request, { course: drawWith.courseWords ?? "", figure: [...(drawWith.asks ?? []), ...(newWords === "" ? [] : [newWords])] }, drawWith.earlier ?? []);
  // A figure drawn again starts from the drawing in view: the figure writer gets its TikZ and its picture.
  const earlier = again === undefined ? null : cleanSvg(again.svg);
  const earlierPicture = earlier !== null && earlier.ok ? await figurePicture(earlier.svg, earlier.widthPt, earlier.heightPt) : null;
  const task =
    again === undefined
      ? "Draw the figure."
      : `The learner has asked for this figure to be drawn again.${earlierPicture === null ? "" : " The picture attached is the figure as the learner sees it now."}\n\nIts TikZ now:\n${again.tikz}\n\n${
          newWords === "" ? "The learner did not say what to change. Look for what is wrong, unclear or hard to read in the earlier figure, and draw the figure again, whole, better." : "Draw the figure again, whole, so that it does what the learner asked last. Keep what the learner did not ask to change."
        }`;
  const drawn = await runModelCall(deps.call, {
    job: FIGURE_JOB,
    system: FIGURE_SYSTEM,
    prompt: `${prompt}\n\n${task}`,
    shape: defineShape({
      name: "give_figure",
      description: "Give the figure.",
      schema: drawSchema,
      // A figure that names something missing is never shown, so whether it compiles does not matter.
      laterChecks: (v) => ((v.problem ?? "").trim() === "" ? compileProblems(v.tikz) : Promise.resolve([])),
    }),
    ...(earlierPicture === null ? {} : { attachments: [{ kind: "images" as const, images: [earlierPicture], label: "the earlier figure" }] }),
  });
  if (!drawn.ok) return failure(drawn);
  if (unavailable !== null) return { ok: false, kind: "unavailable", text: unavailable };
  const said = drawn.value.problem?.trim() ?? "";
  if (said !== "") return { ok: false, kind: "failed", text: `The figure writer could not draw it truthfully from the text: ${said}` };
  const first = drawingOf(drawn.value.tikz);
  if (first === null) return { ok: false, kind: "failed", text: "The drawing was lost before it could be kept." };
  const firstTikz = figureText(drawn.value.tikz);

  // The look: the model sees its picture as the learner will, once, and keeps it or gives it again whole.
  const picture = await figurePicture(first.svg, first.widthPt, first.heightPt);
  const looked = await runModelCall(deps.call, {
    job: FIGURE_JOB,
    system: FIGURE_SYSTEM,
    prompt: `You drew this figure earlier. The picture attached is your figure as the learner will see it.\n\n${prompt}\n\nYour TikZ:\n${firstTikz}\n\nRead what the figure was asked to show. Look at the picture as the learner will see it. Check that each connection, direction, position, value and label says what the text says. Check that the picture leaves out everything that must stay hidden. Where the request has the learner's words, check each thing the learner asks against the picture itself, not against your TikZ: a setting that the TikZ names may have had no effect in the picture. Then check that the marks and words can be read, that nothing is cut off, that no line runs through a box or a label, and that it is clear what each label belongs to. If the picture is right, keep it. Otherwise give the corrected figure, whole.`,
    shape: defineShape({
      name: "give_verdict",
      description: "Say whether the picture is right, and give the corrected figure when it is not.",
      schema: lookSchema,
      extraChecks: (v) => (v.keep || (v.tikz !== undefined && v.tikz.trim() !== "") ? [] : ["keep is false, so give the corrected figure in tikz."]),
      laterChecks: (v) => (v.keep || v.tikz === undefined ? Promise.resolve([]) : compileProblems(v.tikz)),
    }),
    attachments: [{ kind: "images", images: [picture], label: "the figure as drawn" }],
  });
  // An outage or a failed look leaves the first drawing, which compiled and answers the request.
  const mend = looked.ok && !looked.value.keep && looked.value.tikz !== undefined ? drawingOf(looked.value.tikz) : null;
  if (looked.ok && mend !== null && looked.value.tikz !== undefined) return { ok: true, tikz: figureText(looked.value.tikz), svg: mend.svg, author: looked.author, mended: true };
  return { ok: true, tikz: firstTikz, svg: first.svg, author: drawn.author, mended: false };
}
