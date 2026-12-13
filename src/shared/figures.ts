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

/** A figure's mark in a note's text: `![what it shows](figure:f1)`. The first group is the words, the second the id. */
export const FIGURE_MARK = /!\[([^\]\n]*)\]\(figure:(f\d+)\)/g;

/** A figure's id inside its note: f1, f2, ... */
export const FIGURE_ID = /^f\d+$/;
/** The address of a figure's line, as Markdown reads it: `figure:f1`. */
export const FIGURE_ADDRESS = /^figure:(f\d+)$/;

/** What the note's writer asks the figure writer for. */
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
}

/** `<note id>.figures.json`. */
export interface FiguresFile {
  figures: NoteFigure[];
}

/** The marks in a note's text, in its order. */
export function figureMarks(body: string): { id: string; shows: string; at: number; line: string }[] {
  const marks: { id: string; shows: string; at: number; line: string }[] = [];
  for (const m of body.matchAll(FIGURE_MARK)) {
    const start = body.lastIndexOf("\n", m.index - 1) + 1;
    const end = body.indexOf("\n", m.index);
    marks.push({ id: m[2] as string, shows: (m[1] as string).trim(), at: m.index, line: body.slice(start, end === -1 ? body.length : end) });
  }
  return marks;
}

/**
 * A note's text for a reader that cannot show a drawing (a lesson's writer, a question's writer, the search): each figure's
 * line is left out. Nothing is lost, because a note says in words everything its figure shows, and a writer that never sees
 * the mark cannot point a learner to a figure its own page does not have.
 */
export function withoutFigures(body: string): string {
  return body.replace(/^[ \t]*!\[[^\]\n]*\]\(figure:f\d+\)[ \t]*\r?\n?/gm, "").replace(FIGURE_MARK, "");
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

const COLOUR_IN_SVG = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|(?<=['"])(?:black|white)(?=['"])/gi;

/**
 * A drawing with a look's colours in place of the ones it was compiled with (`colours`: from each compiled colour to the
 * look's). A colour the figure writer mixed by itself stays as drawn.
 */
export function inLookColours(svg: string, colours: ReadonlyMap<string, string>): string {
  return svg.replace(COLOUR_IN_SVG, (c) => colours.get(c.toLowerCase()) ?? c);
}

/** A figure as the note's reader shows it. */
export interface FigureView {
  id: string;
  shows: string;
  /**
   * "drawn": the drawing is there. "waiting": not drawn yet. "failed": the figure writer could not draw it, and Draw again
   * starts it over.
   */
  state: "drawn" | "waiting" | "failed";
  /** The drawing, a cleaned SVG document; only when drawn. */
  svg?: string;
  /** Why it could not be drawn, in a plain sentence; only when failed. */
  problem?: string;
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
  /** Figures asked for and not drawn yet, over every note (failed ones are not counted). */
  waiting: number;
  need: FiguresNeed;
  /** The drawing tools are being downloaded and put together: how far that has come; null otherwise. */
  getting: ToolsProgress | null;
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
  getNoteFigures(noteId: string): Promise<FigureView[]>;
  /** Starts a failed figure over. */
  drawFigureAgain(noteId: string, figureId: string): Promise<void>;
  getFigures(): Promise<FiguresView>;
  /** The user's yes: downloads and puts together the drawing tools in Docker. */
  getFigureTools(): Promise<FiguresView>;
  /** Starts Docker Desktop for the figures that wait, then draws them. */
  startDockerForFigures(): Promise<void>;
  onFiguresChanged(listener: (view: FiguresView) => void): () => void;
}

export const FIGURES_CHANNELS = {
  noteFigures: "otto:get-note-figures",
  drawAgain: "otto:draw-figure-again",
  get: "otto:get-figures",
  getTools: "otto:get-figure-tools",
  startDocker: "otto:start-docker-for-figures",
  changed: "otto:figures-changed",
} as const;
