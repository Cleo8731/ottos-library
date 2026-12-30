// Figures in notes (the user, 2026-12-13). A note's writer may ask for a figure where one helps the explanation. It does not
// draw: it puts a mark where the figure goes and says what the figure must show. A figure writer, a model job of its own, then
// draws the figure in TikZ, and the app compiles it in a sealed container and keeps the drawing beside the note.
//
// The mark is a Markdown picture on a line of its own, whose address is the figure's id:
//
//   ![A right triangle with its height drawn](figure:f1)
//
// The words in the brackets say what the figure shows; a screen reader reads them in the drawing's place. The note must read
// whole without the figure: a reader of its text that cannot show the drawing (a lesson's writer, a question's writer, the
// search) is given the text with the figure's line left out (`withoutFigures`).
//
// Beside the note, in the notes folder and its git history: `<note id>.figures.json` (each figure's request and, once drawn, its
// TikZ) and `<note id>.<figure id>.svg` (the drawing). What the window and the main process agree on is here; both import it.
//
// The learner has two ways to shape figures (the user, 2026-12-13). A course can hold the learner's own words for all its
// figures, which the figure writer reads with each request. And any drawn figure can be drawn again on the spot, with words
// that say what should change; the figure in view stays until the new one is drawn.
//
// A lesson, a Review question and a Practice problem have figures too (the user, 2026-12-13). Their writers ask the same
// way: a mark on a line of its own in the text, and a request for each mark. Such a text is kept in the database, so its
// figures are kept there as well (core/figures/kept.ts), under the text's key: "lesson:12", "question:40", "item:7". A
// note's key is its id. A question's or a problem's figure may have something to hide: what the learner is asked to find.

/** A figure's id inside its own text: f1, f2, ... */
export const FIGURE_ID = /^f\d+$/;

// A note's drawn figure that another text shows unchanged goes by one name everywhere: the note's id and the figure's id
// together, "cd-01.f2", as its drawing's file is named (the user, 2026-12-29). A text's own new figures are f1, f2, so a second
// number of the text's own for a note's figure could be taken for another figure of that note.
const NAME = String.raw`(?:[a-z]{2,4}-\d{2,}\.)?f\d+`;

/** A figure's name in a text: one of its own ("f1") or a note's, shown unchanged ("cd-01.f2"). */
export const FIGURE_NAME = new RegExp(`^${NAME}$`);
/** The address of a figure's line, as Markdown reads it: `figure:f1`, `figure:cd-01.f2`. */
export const FIGURE_ADDRESS = new RegExp(`^figure:(${NAME})$`);

const NAMED = new RegExp(`figure:(${NAME})`);
const EXACT_ADDRESS = new RegExp(`^\\(figure:(${NAME})\\)`);
const LOOSE_ADDRESS = new RegExp(`^\\(\\s*<?\\s*figure:(${NAME})`);

/** The name of a note's figure in every other text. */
export const noteFigureName = (note: string, figure: string): string => `${note}.${figure}`;

/** The note and the figure a name stands for, or null when it names a figure of the text's own. */
export function noteFigureOf(name: string): { note: string; figure: string } | null {
  const dot = name.indexOf(".");
  return dot === -1 || !FIGURE_NAME.test(name) ? null : { note: name.slice(0, dot), figure: name.slice(dot + 1) };
}

/** The key of a lesson, a Review question or a Practice item that has figures, by the row's id. */
export const lessonFigures = (lessonId: number): string => `lesson:${lessonId}`;
export const questionFigures = (questionId: number): string => `question:${questionId}`;
export const itemFigures = (itemId: number): string => `item:${itemId}`;
/** The key of a text kept in the database; a note's key is its id (`NOTE_ID_PATTERN`). */
export const KEPT_TEXT_KEY = /^(?:lesson|question|item):\d+$/;

/** What a text's writer asks the figure writer for. */
export interface FigureRequest {
  id: string;
  /** What the figure shows, in a few words: the words of its mark in the note's text. */
  shows: string;
  /** What the learner should notice in the figure. */
  notice: string;
  /** The ids of the note's claims the figure rests on; empty when it shows the example or the writer's own explanation. */
  claims: string[];
  /** The exact names, values, equations, data or relations the figure must use, where they matter; empty otherwise. */
  details: string;
  /** What the figure must not show or give away, because the learner is asked to find it; absent or empty when nothing is hidden. */
  hidden?: string;
}

/** A figure of a note that is drawn, as a later writer is told of it: it may show that figure unchanged in its own text. */
export interface NoteFigureOffer {
  /** Its name in every text ("cd-01.f2"). */
  name: string;
  shows: string;
  notice: string;
  /** What it is drawn from, so the writer knows everything on it, each label too. */
  tikz: string;
}

/** What the writer of a lesson, a question or a problem gives for one new figure's line in its text: the figure writer draws it. */
export interface FigureAsk {
  id: string;
  notice: string;
  details: string;
  hidden: string;
}

/** A drawn figure's source, kept so it can be compiled again or mended. */
export interface FigureDrawing {
  tikz: string;
  /** The model and effort that drew it, and when. */
  by: string;
  effort: string;
  at: string;
}

/** One figure of a note as its file keeps it: the request, and the drawing once there is one. */
export interface NoteFigure extends FigureRequest {
  drawn?: FigureDrawing;
  /** What the learner asked of this figure when having it drawn again, earliest first. A later drawing still follows each. */
  asks?: string[];
}

/** `<note id>.figures.json`. */
export interface FiguresFile {
  figures: NoteFigure[];
}

// ---- Reading the marks ----
//
// The marks are read the way the pages' Markdown reader reads a picture, so that a line the check lets through is a line the page
// draws, and one the page draws is never refused (the user, 2026-12-20, after every note-writer answer whose figure's words held
// an array such as "[2, 3, 6]" was refused): the words may hold square brackets in pairs, nested too ("[[1, 2], [3, 4]]"), a
// bracket escaped with a backslash ("\[0, 3)"), and code spans. A mark inside fenced or inline code is no mark for the page.
//
// A line that looks meant as a figure's line and that the page would not draw is a slip, with the reason in words, so the writer is
// told what to mend.

/** A figure's mark in a text. */
export interface FigureMark {
  /** The figure's name in the text (`FIGURE_NAME`). */
  id: string;
  /** What the figure shows: the mark's words, as the page reads them (a backslash escape stands for its character). */
  shows: string;
  /** Where the mark starts (its "!") and ends (just after its ")"). */
  at: number;
  end: number;
  /** The whole line the mark stands on. */
  line: string;
  /** True when the mark is inside code, where the page shows it as code and draws nothing. */
  inCode: boolean;
}

/** A line meant as a figure's line that the page would not draw, and why, in words for the writer. */
export interface FigureSlip {
  /** The figure's id when the line names one ("f1"), or null. */
  id: string | null;
  at: number;
  line: string;
  why: string;
}

const PUNCTUATION = /[!-/:-@[-`{-~]/;

/** The parts of a text in code, fenced or inline, as ranges [from, to): no mark or slip is read there. */
function codeRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let at = 0;
  let fence: { char: string; size: number; from: number } | null = null;
  for (const line of text.split("\n")) {
    const opener = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence === null && opener !== null) fence = { char: (opener[1] as string)[0] as string, size: (opener[1] as string).length, from: at };
    else if (fence !== null) {
      const closer = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (closer !== null && (closer[1] as string)[0] === fence.char && (closer[1] as string).length >= fence.size) {
        ranges.push([fence.from, at + line.length]);
        fence = null;
      }
    }
    at += line.length + 1;
  }
  // A fence never closed runs to the end of the text, as the page reads it.
  if (fence !== null) ranges.push([fence.from, text.length]);
  const inFence = (i: number): boolean => ranges.some(([a, b]) => i >= a && i < b);
  for (const m of text.matchAll(/(`+)[^\n]*?(?<!`)\1(?!`)/g)) if (!inFence(m.index)) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
}

/** The line round a place in a text. */
function lineAt(text: string, at: number): string {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const end = text.indexOf("\n", at);
  return text.slice(start, end === -1 ? text.length : end).replace(/\r$/, "");
}

/** Every figure's mark and every slip in a text, in the text's order. */
export function readFigures(text: string): { marks: FigureMark[]; slips: FigureSlip[] } {
  const marks: FigureMark[] = [];
  const slips: FigureSlip[] = [];
  if (!text.includes("figure:")) return { marks, slips };
  const code = codeRanges(text);
  const inCode = (i: number): boolean => code.some(([a, b]) => i >= a && i < b);
  const taken: [number, number][] = [];
  const slip = (at: number, to: number, id: string | null, why: string): void => {
    if (inCode(at)) return;
    slips.push({ id, at, line: lineAt(text, at), why });
    taken.push([at, to]);
  };
  for (let start = text.indexOf("!["); start !== -1; start = text.indexOf("![", start + 2)) {
    let slashes = 0;
    for (let k = start - 1; k >= 0 && text[k] === "\\"; k--) slashes++;
    if (slashes % 2 === 1 || taken.some(([a, b]) => start >= a && start < b)) continue;
    const lineEnd = text.indexOf("\n", start) === -1 ? text.length : text.indexOf("\n", start);
    const rest = text.slice(start, lineEnd);
    const named = NAMED.exec(rest)?.[1] ?? null;
    // The words: up to the "]" that closes the "[" of "![", past brackets in pairs, escapes and code spans.
    let depth = 1;
    let close = -1;
    let open = -1;
    for (let i = start + 2; i < lineEnd; i++) {
      const c = text[i] as string;
      if (c === "\\" && PUNCTUATION.test(text[i + 1] ?? "")) {
        i++;
        continue;
      }
      if (c === "`") {
        const run = /^`+/.exec(text.slice(i))?.[0] ?? "`";
        const after = text.indexOf(run, i + run.length);
        if (after !== -1 && after < lineEnd) i = after + run.length - 1;
        continue;
      }
      if (c === "[") {
        depth++;
        if (open === -1) open = i;
      } else if (c === "]" && --depth === 0) {
        close = i;
        break;
      }
    }
    if (!rest.includes("figure:")) continue;
    if (close === -1) {
      const why = /\\\]\(\s*<?\s*figure:/.test(rest)
        ? `the backslash just before the "]" that ends its words hides that "]"; take the backslash out`
        : `its words have a "[" without its "]"; keep the words and values, and give each "[" its "]", or write a lone one as \\[ (as in an interval such as \\[0, 3))`;
      slip(start, lineEnd, named, why);
      continue;
    }
    const after = text.slice(close + 1, lineEnd);
    const exact = EXACT_ADDRESS.exec(after);
    if (exact !== null) {
      const end = close + 1 + exact[0].length;
      const shows = text.slice(start + 2, close).replace(/\\([!-/:-@[-`{-~])/g, "$1").trim();
      if (!inCode(start)) taken.push([start, end]);
      marks.push({ id: exact[1] as string, shows, at: start, end, line: lineAt(text, start), inCode: inCode(start) });
      continue;
    }
    const address = /^\(\s*<?\s*figure:([^\s)>]*)[^)]*\)/.exec(after);
    if (address !== null) {
      const id = FIGURE_NAME.test(address[1] as string) ? (address[1] as string) : null;
      slip(start, close + 1 + address[0].length, id, id === null
        ? `its address "figure:${address[1]}" has no id such as f1; write (figure:f1)`
        : `it must end in exactly (figure:${id}), with no spaces, angle brackets or title inside the round brackets`);
      continue;
    }
    // The words ended at a "]" before the address: a "]" with no "[" of its own.
    if (/\]\(\s*<?\s*figure:/.test(after)) slip(start, lineEnd, named, `its words have a "]" without its "[" before it; keep the words and values, and give it its "[", or write a lone one as \\]`);
  }
  // An address with no words before it on its line: words broken over two lines, or a line with no "![".
  for (const m of text.matchAll(/\(\s*<?\s*figure:/g)) {
    if (inCode(m.index) || taken.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const id = LOOSE_ADDRESS.exec(text.slice(m.index))?.[1] ?? null;
    slip(m.index, m.index + m[0].length, id, `it has no ![words] before its address on the same line; write the figure's line as ![what the figure shows](figure:${id ?? "f1"}), all on one line`);
  }
  marks.sort((a, b) => a.at - b.at);
  slips.sort((a, b) => a.at - b.at);
  return { marks, slips };
}

/** A figure's line with these words, as a writer copies it: a square bracket without its partner gets the backslash it needs. */
export function figureLine(shows: string, name: string): string {
  const line = (words: string): string => `![${words}](figure:${name})`;
  const { marks, slips } = readFigures(line(shows));
  return slips.length === 0 && marks[0]?.shows === shows ? line(shows) : line(shows.replace(/[\\[\]`]/g, "\\$&"));
}

/** The marks in a note's text, in its order, those inside code too (the checks refuse those; no page draws them). */
export function figureMarks(body: string): FigureMark[] {
  return readFigures(body).marks;
}

/**
 * A note's text for a reader that cannot show a drawing (a lesson's writer, a question's writer, the search): each figure's
 * line is left out, and a mark that shares a line with other words is taken out of it. Nothing is lost, because a note says in
 * words everything its figure shows, and a writer that never sees the mark cannot point a learner to a figure its own page does
 * not have. Code is left as it is.
 */
export function withoutFigures(body: string): string {
  const marks = figureMarks(body).filter((m) => !m.inCode);
  let out = "";
  let from = 0;
  for (const m of marks) {
    const lineStart = body.lastIndexOf("\n", m.at - 1) + 1;
    const nl = body.indexOf("\n", m.end);
    const lineEnd = nl === -1 ? body.length : nl;
    const alone = body.slice(lineStart, m.at).trim() === "" && body.slice(m.end, lineEnd).trim() === "";
    if (alone) {
      out += body.slice(from, lineStart);
      from = nl === -1 ? body.length : nl + 1;
    } else {
      out += body.slice(from, m.at);
      from = m.end;
    }
  }
  return out + body.slice(from);
}

/**
 * The colours a figure is compiled with (core/figures/tex.ts), each with the name of the style variable that holds a look's own
 * colour for it. The compiler writes a colour as lowercase hex, and white and black in their short forms or by name.
 */
export const FIGURE_LOOK_COLOURS: readonly (readonly [string, string])[] = [
  ["#1f2328", "--figure-ink"],
  ["#5f6b7a", "--figure-muted"],
  ["#1f5fbf", "--figure-a"],
  ["#b42318", "--figure-b"],
  ["#1e7b46", "--figure-c"],
  ["#dce8fa", "--figure-wash-a"],
  ["#fbe3df", "--figure-wash-b"],
  ["#ddf1e4", "--figure-wash-c"],
  ["#fff", "--figure-paper"],
  ["#ffffff", "--figure-paper"],
  ["white", "--figure-paper"],
  ["#000", "--figure-ink"],
  ["#000000", "--figure-ink"],
  ["black", "--figure-ink"],
];

/** The mark on a figure's svg element that keeps its own colours in every look, on white (core/figures/svg.ts, `onPaper`): a board game's pieces. */
export const KEPT_COLOURS = "data-colours='kept'";

const COLOUR_IN_SVG = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|(?<=['"])(?:black|white)(?=['"])/gi;

/**
 * A drawing with a look's colours in place of the ones it was compiled with (`colours`: from each compiled colour to the
 * look's). A colour the figure writer mixed by itself stays as drawn, and a figure marked KEPT_COLOURS keeps all of its own.
 */
export function inLookColours(svg: string, colours: ReadonlyMap<string, string>): string {
  if (svg.startsWith(`<svg`) && svg.slice(0, svg.indexOf(">")).includes(KEPT_COLOURS)) return svg;
  return svg.replace(COLOUR_IN_SVG, (c) => colours.get(c.toLowerCase()) ?? c);
}

/** A figure as a page shows it: the note's reader, a lesson, a question, a problem. */
export interface FigureView {
  id: string;
  shows: string;
  /**
   * "drawn": the drawing is there. "waiting": its drawing has not begun. "drawing": it is being drawn for the first time.
   * "failed": the figure writer could not draw it, and Draw again starts it over.
   */
  state: "drawn" | "waiting" | "drawing" | "failed";
  /** The drawing, a cleaned SVG document; only when drawn. */
  svg?: string;
  /** Why it could not be drawn, in a plain sentence; only when failed. */
  problem?: string;
  /**
   * Only for a drawn figure the learner asked to have drawn again, until the new drawing takes its place. "drawing": it is
   * being drawn or waits its turn. "failed": it could not be drawn again, with the reason and the learner's words, so they
   * can be sent once more.
   */
  again?: { state: "drawing" } | { state: "failed"; problem: string; words: string };
}

/** What drawing waits on, when figures wait and none can be drawn. */
export type FiguresNeed =
  /** Docker Desktop is not installed. */
  | "docker-missing"
  /** Docker Desktop is installed and not running. */
  | "docker-stopped"
  /** The drawing tools (a TeX container) are not in Docker yet: the user's yes downloads them. */
  | "tools"
  | null;

/**
 * How far the download of the drawing tools has come. The tools are a set of packages: each is downloaded, then each is
 * installed. `total` is the number of packages, null until Docker has said it.
 */
export interface ToolsProgress {
  phase: "starting" | "downloading" | "installing";
  downloaded: number;
  installed: number;
  total: number | null;
}

export interface FiguresView {
  /** Figures asked for and not drawn yet, over every note and lesson (failed ones are not counted). */
  waiting: number;
  need: FiguresNeed;
  /** The drawing tools are being downloaded and put together: how far that has come; null otherwise. */
  getting: ToolsProgress | null;
  /** True when what is being downloaded is an addition to the tools that a figure asked for, not the tools themselves. */
  more: boolean;
  /** Why the last download of the drawing tools stopped, in a plain sentence; null otherwise. */
  toolsProblem: string | null;
}

/**
 * The drawing tools' size, said before the user's yes. Measured on a real build, 2026-12-13. The download: 162 MB of packages by
 * Debian's installer's own line, 30 MB for the base image, about 10 MB of package lists. The room: what Docker lists the built
 * image at.
 */
export const FIGURE_TOOLS_DOWNLOAD_MB = 200;
export const FIGURE_TOOLS_DISK_MB = 971;

export interface FiguresApi {
  /** The figures of one text, by its key: a note's id, or the key of a lesson, a question or a problem. */
  getFiguresOf(owner: string): Promise<FigureView[]>;
  /** Starts a failed figure over. */
  drawFigureAgain(owner: string, figureId: string): Promise<void>;
  drawFailedFigures(owner: string): Promise<void>;
  /** Has a drawn figure drawn again; `words` say what should change, and may be empty. */
  redrawFigure(owner: string, figureId: string, words: string): Promise<void>;
  /** Keeps the figure in view after a new drawing of it failed: the failure is no longer shown. */
  keepFigure(owner: string, figureId: string): Promise<void>;
  /** The learner's words for every figure of a course ("" when there are none), by the course's code. */
  getFigureWords(subject: string): Promise<string>;
  setFigureWords(subject: string, words: string): Promise<void>;
  getFigures(): Promise<FiguresView>;
  /** The user's yes: downloads and puts together the drawing tools in Docker. */
  getFigureTools(): Promise<FiguresView>;
  /** Starts Docker Desktop for the figures that wait, then draws them. */
  startDockerForFigures(): Promise<void>;
  onFiguresChanged(listener: (view: FiguresView) => void): () => void;
}

export const FIGURES_CHANNELS = {
  figuresOf: "otto:get-figures-of",
  drawAgain: "otto:draw-figure-again",
  drawFailed: "otto:draw-failed-figures",
  redraw: "otto:redraw-figure",
  keep: "otto:keep-figure",
  getWords: "otto:get-figure-words",
  setWords: "otto:set-figure-words",
  get: "otto:get-figures",
  getTools: "otto:get-figure-tools",
  startDocker: "otto:start-docker-for-figures",
  changed: "otto:figures-changed",
} as const;
