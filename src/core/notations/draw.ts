// Drawing a learner's typed notation (stage F2 of "Answers that fit the problem", docs/later.md): the text runs through fixed steps in the
// sealed drawing tools (figures/tools.ts), which hold nothing of the user's and reach nothing, and only a cleaned picture comes back.
// FEN is drawn by the chessboard package through the figure compiler. DOT is drawn by graphviz and ABC by abcm2ps, each to PostScript,
// which the converter turns into shapes alone (letters as outlines), cleaned as a figure is (figures/svg.ts). SMILES is drawn by Open
// Babel to a PNG, which the app draws again before it keeps it. A netlist has no picture: code reads it (shared/notations.ts). A program
// the tools lack is added once, with no ask, as a figure's package is (more-tools.ts; the user, 2026-12-18, "the way figures get their
// packages").
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import type { ImageFile } from "../calls/call-types.ts";
import type { DockerCli } from "../containers/docker.ts";
import { SCRATCH_DIR, type RunKind } from "../containers/languages.ts";
import { runSealed, wakeEngine } from "../containers/sealed-run.ts";
import type { FigureCompiler } from "../figures/compile.ts";
import type { MoreResult } from "../figures/more-tools.ts";
import { cleanSvg, sizedSvg } from "../figures/svg.ts";
import { FIGURE_TOOLS } from "../figures/tools.ts";
import { notationProblems, type NotationName } from "../../shared/notations.ts";

export type NotationPicture =
  | { ok: true; picture: ImageFile }
  /** `unavailable`: the tools could not run (Docker is not running, the drawing tools are not set up), which is not the text's fault. */
  | { ok: false; problems: string[]; unavailable?: boolean };

/** The line the steps print before the program's own error lines when it could not draw the text. */
export const NOTATION_FAILED_LINE = "OTTO-NOTATION-FAILED";

/** The converter's steps for a PostScript drawing: the figures' own (figures/tex.ts), reading PostScript instead of TeX's output. */
const TO_SHAPES = "exec dvisvgm --eps --no-fonts --exact-bbox --bbox=6pt --precision=2 --verbosity=1 --cache=none --stdout";

/** How a notation drawn by a program of its own is run: its text written to `file`, then the fixed `steps`, which never hold the text. */
interface ProgramRun {
  /** The Debian package that holds the program, brought when the program is missing (the steps then end with 127, the shell's "not found"). */
  debian: string;
  file: string;
  steps: string;
  /** True when the steps print a PNG in base64; otherwise they print an SVG document. */
  png: boolean;
}

/** PostScript's user-path painting, as the plain painting of the same path (PostScript Language Reference, 4.6). */
const USER_PATH_FILLS = "/ufill{gsave newpath uappend fill grestore}def /ueofill{gsave newpath uappend eofill grestore}def /ustroke{gsave newpath uappend stroke grestore}def";

/** dot's PostScript line that spreads a label's letters to the width it guessed, and the line that draws the label at its own width, centred. */
const SPREAD_TEXT = "text stringwidth pop width exch sub text length div 0 text ashow";
const CENTRED_TEXT = "width text stringwidth pop sub 2 div 0 rmoveto text show";

const failed = (from: string): string => `{ echo ${NOTATION_FAILED_LINE}; ${from}; exit 3; }`;

export const PROGRAM_RUNS: Record<"dot" | "abc" | "smiles", ProgramRun> = {
  dot: {
    debian: "graphviz",
    file: "graph.dot",
    // The tools hold no font measurements for dot, so it guesses each label too wide and spreads its letters to fill the guess (its
    // `alignedtext`, with `ashow`); each label is drawn at its own width instead, centred in the guess.
    steps: `command -v dot >/dev/null || exit 127; dot -Teps graph.dot > graph.eps 2> err.txt || ${failed("head -c 1500 err.txt")}; sed -i 's/${SPREAD_TEXT}/${CENTRED_TEXT}/' graph.eps; ${TO_SHAPES} graph.eps`,
    png: false,
  },
  abc: {
    debian: "abcm2ps",
    file: "tune.abc",
    // One staff line 16 cm long, at one and a half times abcm2ps's own size (its 0.75 drew the staff at half the size of the staff in a
    // problem's figure); only the first page is drawn, which holds any tune short enough to be an answer. abcm2ps draws its clefs and
    // noteheads with PostScript's user-path fills, which the converter does not see, so each is first defined as the plain fill of the
    // same path, ahead of abcm2ps's own definitions (which bind the names they use when they are read).
    steps: `command -v abcm2ps >/dev/null || exit 127; abcm2ps -E -s 1.5 -w 16cm -O tune tune.abc > out.txt 2>&1; [ -f tune001.eps ] || ${failed("grep -i 'error' out.txt | head -n 8")}; sed -i '/^%%EndComments/a ${USER_PATH_FILLS}' tune001.eps; ${TO_SHAPES} tune001.eps`,
    png: false,
  },
  smiles: {
    debian: "openbabel",
    file: "molecule.smi",
    steps: `command -v obabel >/dev/null || exit 127; obabel -ismi molecule.smi -opng -xp 600 -O molecule.png > out.txt 2>&1; [ -s molecule.png ] || ${failed("grep -v 'converted' out.txt | head -n 6")}; exec base64 -w 0 molecule.png`,
    png: true,
  },
};

/**
 * How long one drawing may take: a guard against text that never finishes drawing. Each of the probe drawings took under a second in the
 * tools, and the container about two seconds to start (2026-12-18); the figures' own guard (figures/compile.ts) is the same minute.
 */
const DRAW_TIME_MS = 60_000;

const runKind = (run: ProgramRun): RunKind => ({
  run: { how: "file", file: run.file, steps: run.steps },
  env: { HOME: SCRATCH_DIR, TMPDIR: SCRATCH_DIR, XDG_CACHE_HOME: `${SCRATCH_DIR}/.cache` },
  timeLimitMs: DRAW_TIME_MS,
});

/** A FEN position as a figure: the chessboard package's board, with the files and ranks named. Only the board and the side to move are used. */
export function fenFigure(text: string): string {
  const [board, mover] = text.trim().split(/\s+/);
  return ["\\usepackage{chessboard}", "\\begin{tikzpicture}", `\\node[inner sep=0pt] {\\chessboard[setfen={${board} ${mover ?? "w"}},showmover=false]};`, "\\end{tikzpicture}"].join("\n");
}

/**
 * A tune as abcm2ps reads it: a tune needs its number line (X:) first and its key line (K:) last among its head lines, which a learner
 * typing a few bars may leave out. Each is added only when missing, X:1 first and K:C after the head lines; the notes are never touched.
 */
export function abcTune(text: string): string {
  const lines = text.trim().split(/\r?\n/);
  if (!lines.some((l) => /^K:/.test(l))) {
    const head = lines.findIndex((l) => !/^[A-Za-z]:/.test(l));
    lines.splice(head === -1 ? lines.length : head, 0, "K:C");
  }
  if (!/^X:/.test(lines[0] ?? "")) lines.unshift("X:1");
  return `${lines.join("\n")}\n`;
}

/** The most pictures kept for drawing again at once: a guard against memory, well above a learner's tries at one typed answer. */
const KEPT = 24;

export interface NotationDeps {
  /** Docker's program when Docker is running, null when it is not. */
  docker: () => Promise<DockerCli | null>;
  /** Has a Debian package added to the drawing tools (MoreTools.bring). */
  bring?: (debianPackage: string) => Promise<MoreResult>;
  /** The figure compiler, which draws FEN through the chessboard package. */
  compiler: FigureCompiler;
}

/** Draws typed notations. The same text asked for again while it is drawn, or after, gets the same picture. */
export class NotationDrawer {
  private readonly deps: NotationDeps;
  private readonly kept = new Map<string, Promise<NotationPicture>>();

  constructor(deps: NotationDeps) {
    this.deps = deps;
  }

  draw(kind: NotationName, text: string): Promise<NotationPicture> {
    const before = notationProblems(kind, text);
    if (before.length > 0) return Promise.resolve({ ok: false, problems: before });
    if (kind === "netlist") return Promise.resolve({ ok: false, problems: ["A netlist is read, not drawn."] });
    const key = `${kind}\n${text.trim()}`;
    const known = this.kept.get(key);
    if (known !== undefined) return known;
    const drawing = this.drawNow(kind, text.trim());
    this.kept.set(key, drawing);
    while (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value as string);
    // A drawing the tools could not make is tried again the next time it is asked for.
    void drawing.then((d) => {
      if (!d.ok && d.unavailable === true) this.kept.delete(key);
    });
    return drawing;
  }

  private async drawNow(kind: Exclude<NotationName, "netlist">, text: string): Promise<NotationPicture> {
    if (kind === "fen") {
      const compiled = await this.deps.compiler.compile(fenFigure(text));
      if (!compiled.ok) return compiled.unavailable === true ? { ok: false, problems: compiled.problems, unavailable: true } : { ok: false, problems: ["The app could not draw that position."] };
      return trimmed(await loadImage(Buffer.from(sizedSvg(compiled.svg, compiled.widthPt, compiled.heightPt, PICTURE_SCALE))));
    }
    const cli = await this.deps.docker();
    if (cli === null) return { ok: false, problems: ["Docker is not running, so the picture could not be drawn."], unavailable: true };
    const program = PROGRAM_RUNS[kind];
    const input = kind === "abc" ? abcTune(text) : `${text}\n`;
    const once = (): ReturnType<typeof runSealed> => runSealed(cli, { image: FIGURE_TOOLS.reference, code: input, language: runKind(program) });
    await wakeEngine(cli, FIGURE_TOOLS.reference);
    let run = await once();
    if (run.exitCode === 127 && this.deps.bring !== undefined) {
      const got = await this.deps.bring(program.debian);
      if (!got.ok) return { ok: false, problems: [`The program that draws this could not be added to the drawing tools: ${got.reason}`], unavailable: true };
      run = await once();
    }
    if (run.startError !== null || run.exitCode === 125 || /Unable to find image|No such image/i.test(run.stderr)) return { ok: false, problems: ["The drawing tools are not set up, so the picture could not be drawn."], unavailable: true };
    if (run.exitCode === 127) return { ok: false, problems: ["The drawing tools do not have the program that draws this yet."], unavailable: true };
    if (run.timedOut) return { ok: false, problems: [`It did not finish drawing in ${DRAW_TIME_MS / 1000} seconds.`] };
    if (run.stdout.includes(NOTATION_FAILED_LINE)) {
      const said = programSaid(run.stdout.slice(run.stdout.indexOf(NOTATION_FAILED_LINE) + NOTATION_FAILED_LINE.length));
      return { ok: false, problems: [said === "" ? "The app could not draw that." : `The app could not draw that: ${said.slice(0, 300)}`] };
    }
    if (run.exitCode !== 0 || run.outputCut) return { ok: false, problems: ["The app could not draw that."] };
    try {
      if (program.png) {
        // A PNG printed in base64, read as a picture and drawn again, so only its pixels are kept.
        const base64 = run.stdout.trim();
        if (!/^[A-Za-z0-9+/=]+$/.test(base64)) throw new Error("not base64");
        return trimmed(await loadImage(Buffer.from(base64, "base64")));
      }
      const cleaned = cleanSvg(run.stdout);
      if (!cleaned.ok) throw new Error(cleaned.problem);
      return trimmed(await loadImage(Buffer.from(sizedSvg(cleaned.svg, cleaned.widthPt, cleaned.heightPt, PICTURE_SCALE))));
    } catch {
      return { ok: false, problems: ["The app could not draw that."] };
    }
  }
}

/**
 * What the program said was wrong, as the learner reads it: its own lines, without the file name the app gave the text, the program's
 * banners and rules, or its count of what it converted.
 */
export function programSaid(output: string): string {
  return output
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^(?:Error:\s*)?(?:graph\.dot|tune\.abc|molecule\.smi|<stdin>):\s*/i, "").replace(/^error:\s*/i, ""))
    .filter((l) => l !== "" && !/^[=*-]+$/.test(l) && !/^\*{3}/.test(l) && !/molecules? converted/.test(l))
    .slice(0, 3)
    .join(" ");
}

/** A drawing's size in its picture, against its size on a printed page: one and a half times, as a figure is shown to a model. */
const PICTURE_SCALE = 1.5;
/** The white kept around what is drawn when a picture is cut down to it, in pixels. */
const TRIM_MARGIN = 16;

/**
 * The picture on white, cut down to what is drawn with a margin around it: a staff is as long as the line it is set on, and a board's
 * package leaves room around the board, which would only make the drawing small where it is shown. Anything not near white is drawn, as
 * when a drawn answer's page is cut down (renderer/practice/ink-draw.ts).
 */
function trimmed(image: Image): NotationPicture {
  const whole = createCanvas(image.width, image.height);
  const ctx = whole.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.drawImage(image, 0, 0);
  const { width, height } = whole;
  const data = ctx.getImageData(0, 0, width, height).data;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if ((data[i] as number) < 245 || (data[i + 1] as number) < 245 || (data[i + 2] as number) < 245) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  if (right < 0) return { ok: false, problems: ["The picture is empty: nothing in the text could be drawn."] };
  const x = Math.max(0, left - TRIM_MARGIN);
  const y = Math.max(0, top - TRIM_MARGIN);
  const w = Math.min(width, right + TRIM_MARGIN + 1) - x;
  const h = Math.min(height, bottom + TRIM_MARGIN + 1) - y;
  const out = createCanvas(w, h);
  out.getContext("2d").drawImage(whole, x, y, w, h, 0, 0, w, h);
  return { ok: true, picture: { data: new Uint8Array(out.toBuffer("image/png")), mediaType: "image/png" } };
}
