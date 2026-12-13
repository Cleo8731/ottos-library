// The TeX side of a figure: the app's top part that every figure is compiled with, the checks made on a figure's text before
// it is compiled, and the steps the sealed container runs. The figure writer writes only the tikzpicture; everything else is
// fixed text here, so every model's figures share one set of packages, colours and styles.
//
// The steps: LaTeX compiles the figure to a DVI file, and dvisvgm turns that into an SVG document whose letters are drawn as
// outlines, so a figure looks the same on any computer. Tried on 2026-12-13 with forty figures that four models drew in a test:
// all forty compiled, each in 1.8 to 3.9 s, to an SVG of 9 to 56 KB.

/** The eight colour names a figure may use. The app repaints them for the look the reader has (renderer, figure colours). */
export const FIGURE_COLOURS = {
  ink: "1F2328",
  muted: "5F6B7A",
  accentA: "1F5FBF",
  accentB: "B42318",
  accentC: "1E7B46",
  washA: "DCE8FA",
  washB: "FBE3DF",
  washC: "DDF1E4",
} as const;

// What every figure is compiled with. The figure writer cannot load a package (`figureTextProblems` refuses it), so the
// packages here are all it has, and its instructions name exactly these lists (draw.ts). Each entry is here for a kind of
// figure a course can need, and each is proved by a compile: `npm run smoke:figures -- probes` compiles a small figure for
// every entry in the drawing tools' container. A package's file being in the container does not prove it works there,
// because Debian keeps some packages' own needs in other packages: chemfig's file is there without the file simplekv that it
// loads, and mathrsfs's without its font. Neither is in these lists.
//
// The container holds every TikZ library. The ones most figures use are loaded here; the figure writer may load another
// inside its picture, where TeX accepts \usetikzlibrary. Left out of the lists on purpose: bending, which would change how
// every arrow tip sits on a curve, and packages that draw in an environment of their own (tikz-cd, forest), because a
// figure is one tikzpicture.

/** Packages for the maths in a label. mathtools brings amsmath. Together they hold what a note's own maths can. */
export const FIGURE_MATHS_PACKAGES = ["mathtools", "amssymb", "bm", "cancel", "braket"] as const;

/** The packages that draw. tikz-3dplot turns a three-dimensional drawing to a chosen point of view. */
export const FIGURE_DRAWING_PACKAGES = ["tikz", "pgfplots", "tkz-euclide", "circuitikz", "tikz-3dplot"] as const;

/** pgfplots' libraries: the area between two curves, box plots and histograms, a polar axis, several axes in a grid, dates on an axis. */
export const FIGURE_PLOT_LIBRARIES = ["fillbetween", "statistics", "polar", "groupplots", "dateplot"] as const;

/** TikZ's libraries, a kind of figure to a line. */
export const FIGURE_TIKZ_LIBRARIES = [
  // Arrow tips, by their new names and their old ones.
  ...["arrows.meta", "arrows"],
  // Placing one thing by another, points worked out from points, angles, a circle through a point, crossings.
  ...["positioning", "calc", "angles", "quotes", "through", "intersections"],
  // Shapes: polygons and cylinders, split boxes, rounded and crossed boxes, a cloud, an arrow, a speech bubble.
  ...["shapes.geometric", "shapes.multipart", "shapes.misc", "shapes.symbols", "shapes.arrows", "shapes.callouts"],
  // A frame round several things, and a layer behind them.
  ...["fit", "backgrounds"],
  // A brace, a mark part-way along a line, a spring or a wavy line, words along a line.
  ...["decorations.pathreplacing", "decorations.markings", "decorations.pathmorphing", "decorations.text"],
  // A field's own notation and common layouts: a state machine, a row of linked boxes, a grid, a tree, a graph of nodes
  // and edges.
  ...["automata", "chains", "matrix", "trees", "graphs", "graphs.standard"],
  // Hatches.
  ...["patterns", "patterns.meta"],
  // Depth, and values worked out in the figure.
  ...["3d", "perspective", "math"],
  // An entity-relationship diagram and a Petri net.
  ...["er", "petri"],
] as const;

/**
 * The top part of every figure's document. pgfplots spells two keys of a box plot "box extend" and "whisker extend"; a model
 * writes "extent", and TeX's error did not lead it to the other spelling (a real drawing, 2026-12-13: refused twice), so
 * both spellings work here.
 */
export const FIGURE_TOP = String.raw`\documentclass[dvisvgm]{article}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{${FIGURE_MATHS_PACKAGES.join(",")}}
${FIGURE_DRAWING_PACKAGES.map((name) => `\\usepackage{${name}}${name === "pgfplots" ? `\n\\usepgfplotslibrary{${FIGURE_PLOT_LIBRARIES.join(",")}}` : ""}`).join("\n")}
\usetikzlibrary{${FIGURE_TIKZ_LIBRARIES.join(",")}}
${Object.entries(FIGURE_COLOURS)
  .map(([name, hex]) => `\\definecolor{${name}}{HTML}{${hex}}`)
  .join("\n")}
\tikzset{
  every picture/.append style={line cap=round, line join=round, color=ink, >={Stealth[length=2.2mm]}},
  halo/.style={fill=white, inner sep=1.5pt},
  box/.style={draw=ink, thick, rounded corners=2pt, fill=white, minimum width=22mm, minimum height=9mm, align=center},
  store/.style={draw=ink, thick, shape=cylinder, shape border rotate=90, aspect=0.25, fill=white, minimum width=20mm, minimum height=11mm, align=center},
  flow/.style={->, thick},
  guide/.style={thin, dashed, color=muted},
  note/.style={font=\small, text=muted, align=center},
  surface hatch/.style={pattern=north east lines, pattern color=muted, draw=none},
  leader/.style={thin, solid, draw=muted, -},
  every pin edge/.append style={leader},
  measure/.style={thin, solid, draw=ink, <->},
  measure label/.style={font=\small, text=ink, inner sep=2pt},
  study key/.style={font=\small, text=ink, fill=white, draw=none, inner sep=3pt, row sep=2pt, column sep=4pt},
  key label/.style={font=\small, text=ink, align=left, anchor=west},
  key swatch/.style={solid, line width=1.2pt, draw=#1, -},
  every node/.append style={execute at begin node={\hyphenpenalty 10000 \exhyphenpenalty 10000 }}
}
\pgfplotsset{compat=1.18, boxplot/box extent/.style={/pgfplots/boxplot/box extend={#1}}, boxplot/whisker extent/.style={/pgfplots/boxplot/whisker extend={#1}}, every axis/.append style={axis line style={ink}, tick label style={font=\small}, label style={font=\small}, legend style={font=\small, draw=none, /tikz/study key}, legend cell align=left}}
\pagestyle{empty}
\begin{document}
\noindent
`;

const BEGIN = "\\begin{tikzpicture}";
const END = "\\end{tikzpicture}";

/**
 * A figure's text as it is checked and compiled: trimmed, and cut after the first end of the picture. One model's answers
 * ended with a few stray words after the figure (six of its ten first answers in the drawing test, 2026-12-12); with the cut
 * all six compiled.
 */
export function figureText(tikz: string): string {
  const t = tikz.trim();
  const end = t.indexOf(END);
  return end === -1 ? t : t.slice(0, end + END.length);
}

/** The whole document of one figure. */
export function figureDocument(tikz: string): string {
  return `${FIGURE_TOP}${figureText(tikz)}\n\\end{document}\n`;
}

// A figure is drawing commands and nothing else. A command whose name holds one of these words reads or writes a file, loads
// more TeX, changes how TeX reads its input, or writes raw output, so it is refused before the figure is compiled. The
// container the figure is compiled in holds nothing of the user's and reaches nothing; this check tells the model plainly
// what to change, and keeps raw SVG out of a drawing.
const FORBIDDEN = /input|include|openin|openout|read|write|file|catcode|csname|makeat|explsyntax|scantokens|special|lua|immediate|package|documentclass|loadclass|shell|pdf|verbatim|listing/i;
const DATA_FILE = /\b(table|file)\s*(\[[^\]]*\])?\s*\{\s*[^\s{}\\]*[A-Za-z:/.][^\s{}\\]*\s*\}/;

/** What is wrong with a figure's text before it is compiled, one plain sentence each; empty when it may be compiled. */
export function figureTextProblems(tikz: string): string[] {
  const t = figureText(tikz);
  const problems: string[] = [];
  if (!t.startsWith(BEGIN) || !t.endsWith(END)) problems.push(`tikz must be one tikzpicture environment: it starts with ${BEGIN} and ends with ${END}, with nothing before it.`);
  if (t.split(BEGIN).length !== 2) problems.push("tikz must hold exactly one tikzpicture environment.");
  const bad = (t.match(/\\[A-Za-z@]+/g) ?? []).find((command) => FORBIDDEN.test(command));
  if (bad !== undefined) problems.push(`The command ${bad} is not allowed in a figure.`);
  if (DATA_FILE.test(t)) problems.push("Data must be written in the figure itself, never read from a file.");
  if (/remember picture/.test(t)) problems.push('"remember picture" is not allowed: the figure is compiled once.');
  return problems;
}

/** The file the figure's document is written to in the container's scratch space. */
export const FIGURE_FILE = "fig.tex";

/** The line the steps print before LaTeX's error lines when the figure did not compile. */
export const TEX_FAILED_LINE = "OTTO-TEX-FAILED";

/**
 * The container's steps, fixed text: nothing a model writes is part of them. LaTeX compiles the document. When it fails, the
 * steps print the failure line and the error lines of LaTeX's log; otherwise dvisvgm prints the SVG document. The border is
 * 6 pt on each side, and each letter is a drawn outline (--no-fonts).
 */
export const FIGURE_STEPS = [
  `latex -interaction=nonstopmode -halt-on-error -no-shell-escape ${FIGURE_FILE} > latex.out 2>&1`,
  `|| { echo ${TEX_FAILED_LINE}; grep -A 12 '^!' fig.log 2>/dev/null | head -n 60; tail -n 5 latex.out; exit 3; }`,
  "; exec dvisvgm --no-fonts --exact-bbox --bbox=6pt --precision=2 --verbosity=1 --cache=none --stdout fig.dvi",
].join(" ");

/** The problem to tell the figure writer, from the error lines LaTeX printed. */
export function texProblem(output: string): string {
  const lines = output.split(/\r?\n/);
  const errors: string[] = [];
  for (let i = 0; i < lines.length && errors.length < 3; i++) {
    if (!(lines[i] as string).startsWith("!")) continue;
    const upTo = lines.slice(i, i + 12);
    const at = upTo.findIndex((l) => /^l\.\d+/.test(l));
    errors.push(
      upTo
        .slice(0, at === -1 ? 4 : at + 1)
        .join(" ")
        .replace(/\s+/g, " ")
        // The line's number counts the app's own lines above the figure, so it would only mislead.
        .replace(/\bl\.\d+ /g, "")
        .slice(0, 400),
    );
  }
  return `The figure did not compile with LaTeX. ${errors.length > 0 ? errors.join(" | ") : "No error line was found in the log."}`;
}
