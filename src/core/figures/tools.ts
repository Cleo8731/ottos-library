// The drawing tools: the container a figure is compiled in. It holds LaTeX with the picture packages (TikZ, pgfplots,
// tkz-euclide, circuitikz), the Latin Modern type, and dvisvgm, on a small Debian. The app puts it together in Docker's own
// store from fixed text, once, after the user's yes; nothing in this file asks, and nothing is downloaded by itself.
//
// Its size, said before the yes (src/shared/figures.ts): about 200 MB to download, and 971 MB in Docker's store as Docker
// lists it. Measured on a real build, 2026-12-13: the six packages bring 122 packages in all, 162 MB to download by Debian's
// installer's own line; the base image is 30 MB on Docker Hub.
import type { ToolsProgress } from "../../shared/figures.ts";
import type { DockerCli } from "../containers/docker.ts";
import { BUILD_IDLE_TIMEOUT_MS, PROGRESS_OUTPUT_BYTES, localImageSize, type Progress } from "../containers/downloads.ts";

export const FIGURE_TOOLS = {
  /** The name in Docker's store. The number changes when the recipe below does, so an older build is not taken for this one. */
  reference: "otto-figures:1",
  base: "debian:trixie-slim",
  // texlive-latex-extra is there for one file: tkz-euclide loads xpatch, which Debian keeps in that package.
  packages: ["texlive-latex-base", "texlive-latex-recommended", "texlive-latex-extra", "texlive-pictures", "lmodern", "dvisvgm"],
} as const;

/**
 * The Debian packages a figure may bring to the tools when it needs them (more-tools.ts), each with what it is for. Where two hold a file of the same name, the earlier one
 * is brought, so the largest stands last. Debian's installer brings what each needs besides (texlive-science needs
 * texlive-lang-greek).
 */
export const MORE_DEBIAN_PACKAGES = [
  // Small files that many packages load: simplekv for chemfig, and other plain TeX macros.
  "texlive-plain-generic",
  // Common symbol fonts: script letters (rsfs), wasysym, marvosym.
  "texlive-fonts-recommended",
  // Science: units (siunitx), chemistry (mhchem, chemformula), physics notation, algorithms, more maths symbols.
  "texlive-science",
  // Games: chess boards and pieces, cards, dice, crosswords, sudoku.
  "texlive-games",
  // Printed music.
  "texlive-music",
  // Linguistics, critical editions, verse.
  "texlive-humanities",
  // Phonetic symbols.
  "tipa",
  // PSTricks, an older drawing system some packages are built on.
  "texlive-pstricks",
  // Publishers' and universities' document styles, which a few packages load pieces of.
  "texlive-publishers",
  // Every other font: the largest by far (610 MB to download, by Debian's list, 2026-12-13).
  "texlive-fonts-extra",
] as const;

/**
 * The Debian packages that draw a learner's typed notation (notations/draw.ts): graphviz for DOT, abcm2ps for ABC, Open Babel for SMILES.
 * Each is brought the first time a notation needs it, with no ask, as a figure's package is. They hold programs, not TeX files, so they
 * stand apart from the list above, which a missing TeX file is looked up in. The three take 63 MB on disk, by Debian's installer
 * (2026-12-18).
 */
export const NOTATION_PACKAGES = ["graphviz", "abcm2ps", "openbabel"] as const;

/** The recipe, fixed text. `--no-install-recommends` leaves out the packages' manuals, which are larger than the packages. */
export function figureToolsDockerfile(): string {
  return [
    `FROM ${FIGURE_TOOLS.base}`,
    'LABEL otto-figures="1"',
    `RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${FIGURE_TOOLS.packages.join(" ")} && rm -rf /var/lib/apt/lists/*`,
    "",
  ].join("\n");
}

const lastLine = (text: string): string =>
  text
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .at(-1) ?? "";

export const TOOLS_STARTING: ToolsProgress = { phase: "starting", downloaded: 0, installed: 0, total: null };

/**
 * How far the build has come after one more line of its output. Debian's installer says how many packages it will install
 * ("143 newly installed"), then prints one "Get:" line for each package it downloads and one "Setting up" line for each it
 * installs. Lines before the count (the list of packages being refreshed) move nothing.
 */
export function toolsProgress(was: ToolsProgress, line: string): ToolsProgress {
  const count = /\b(\d+) newly installed\b/.exec(line);
  if (count !== null) return { phase: "downloading", downloaded: 0, installed: 0, total: Number(count[1]) };
  if (was.total === null) return was;
  if (/\bGet:\d+ /.test(line)) return { ...was, downloaded: Math.min(was.total, was.downloaded + 1) };
  if (/\bSetting up /.test(line)) return { ...was, phase: "installing", downloaded: was.total, installed: Math.min(was.total, was.installed + 1) };
  if (/\b(?:Unpacking|Preparing to unpack|Selecting previously unselected) /.test(line)) return was.phase === "installing" ? was : { ...was, phase: "installing", downloaded: was.total };
  return was;
}

/** Whether the drawing tools are in Docker's store. */
export async function figureToolsPresent(docker: DockerCli): Promise<boolean> {
  return (await localImageSize(docker, FIGURE_TOOLS.reference)).present;
}

export type ToolsResult = { ok: true; alreadyThere: boolean } | { ok: false; reason: string };

/**
 * Puts the drawing tools together: one build from the recipe, sent on standard input, so no folder of the user's is sent to
 * Docker. The build downloads the base image and the packages; the container it makes is only ever run sealed, with no network.
 * A build that prints nothing for ten minutes is stopped (the guard the app's other builds have); Docker keeps the pieces it
 * fetched, so a later yes carries on.
 */
export async function getFigureTools(docker: DockerCli, onProgress?: (p: Progress) => void): Promise<ToolsResult> {
  if (await figureToolsPresent(docker)) return { ok: true, alreadyThere: true };
  const result = await docker.run(["build", "--progress=plain", "--tag", FIGURE_TOOLS.reference, "-"], {
    input: figureToolsDockerfile(),
    idleTimeoutMs: BUILD_IDLE_TIMEOUT_MS,
    maxOutputBytes: PROGRESS_OUTPUT_BYTES,
    onLine: (line) => onProgress?.({ line, layersTotal: 0, layersDone: 0 }),
  });
  if (result.startError !== null) return { ok: false, reason: `Docker could not be started: ${result.startError}` };
  if (result.timedOut) return { ok: false, reason: "The download stopped moving, so the app stopped it. Docker keeps what it fetched; press Download to carry on." };
  if (result.exitCode !== 0) return { ok: false, reason: lastLine(result.stderr) || "Docker could not put the drawing tools together." };
  return (await figureToolsPresent(docker)) ? { ok: true, alreadyThere: false } : { ok: false, reason: "Docker finished, but the drawing tools are not in its store." };
}
