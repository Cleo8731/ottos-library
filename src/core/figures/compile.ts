// Compiling a figure: its TeX runs in a sealed container (containers/sealed-run.ts), which can reach nothing and holds nothing
// of the user's, because a figure's text is code a model wrote. The container is the drawing tools (tools.ts). What comes out
// is cleaned (svg.ts) before anything keeps it. When TeX stops at a file the tools do not hold, the Debian package that
// holds it is added to the tools and the figure is compiled again (more-tools.ts).
import type { DockerCli } from "../containers/docker.ts";
import { SCRATCH_DIR, type RunKind } from "../containers/languages.ts";
import { runSealed, wakeEngine } from "../containers/sealed-run.ts";
import { debianPackageOf, missingFiles, type MoreResult } from "./more-tools.ts";
import { cleanSvg } from "./svg.ts";
import { FIGURE_FILE, FIGURE_STEPS, TEX_FAILED_LINE, figureDocument, figureTextProblems, texProblem } from "./tex.ts";
import { FIGURE_TOOLS } from "./tools.ts";

export type Compiled =
  | { ok: true; svg: string; widthPt: number; heightPt: number }
  /** `unavailable`: the tools could not run at all (Docker is not running, or the drawing tools are gone), which is not the figure's fault. */
  | { ok: false; problems: string[]; unavailable?: boolean };

export interface FigureCompiler {
  compile(tikz: string): Promise<Compiled>;
}

/**
 * How a figure's document is run in the container: written to the scratch space, then the fixed steps. One figure may take a
 * minute in all, a guard against TeX code that never ends: the slowest of forty test figures took 3.9 s for both steps
 * (2026-12-13, on this app's first computer without a container), and 1 s in the container.
 */
export const TEX_RUN: RunKind = {
  run: { how: "file", file: FIGURE_FILE, steps: FIGURE_STEPS },
  // TeX and the converter write their working files under the scratch space; TeX may open no file above its own folder and
  // run no program. TeX breaks a line of its log at 79 letters unless told otherwise, which cuts a missing file's name in two.
  env: { HOME: SCRATCH_DIR, TMPDIR: SCRATCH_DIR, TEXMFVAR: `${SCRATCH_DIR}/.texmf-var`, openin_any: "p", openout_any: "p", shell_escape: "f", max_print_line: "1000" },
  timeLimitMs: 60_000,
};

/**
 * The compiler that runs in Docker. `docker` gives the program when Docker is running, null when it is not. `bring` has a
 * Debian package added to the drawing tools (MoreTools.bring); without it a missing file is a plain compile error.
 */
export function sealedCompiler(docker: () => Promise<DockerCli | null>, bring?: (debianPackage: string) => Promise<MoreResult>): FigureCompiler {
  return {
    async compile(tikz) {
      const before = figureTextProblems(tikz);
      if (before.length > 0) return { ok: false, problems: before };
      const cli = await docker();
      if (cli === null) return { ok: false, problems: ["Docker is not running, so the figure could not be compiled."], unavailable: true };
      const once = (): ReturnType<typeof runSealed> => runSealed(cli, { image: FIGURE_TOOLS.reference, code: figureDocument(tikz), language: TEX_RUN });
      await wakeEngine(cli, FIGURE_TOOLS.reference);
      let run = await once();
      // A container that stalls looks like a figure that never ends: one of 68 probe compiles ran into the time limit while this
      // computer was busy, where each takes about a second (2026-12-13). A second run tells the two apart before the figure
      // writer is told to draw with less computation.
      if (run.timedOut) run = await once();
      // TeX stops at the first file it cannot find, so a package that needs files of two Debian packages is met in two
      // rounds. Each Debian package is brought at most once for a compile, which ends the rounds.
      const brought = new Set<string>();
      while (bring !== undefined && !run.timedOut && run.startError === null && run.stdout.includes(TEX_FAILED_LINE)) {
        let wanted: string | null = null;
        for (const file of missingFiles(run.stdout)) {
          const holder = await debianPackageOf(file);
          if (holder !== null && !brought.has(holder)) {
            wanted = holder;
            break;
          }
        }
        if (wanted === null) break;
        brought.add(wanted);
        const got = await bring(wanted);
        // The figure writer is told, so its next answer draws the figure with what is there.
        if (!got.ok) return { ok: false, problems: [`The figure loads a package whose files are not on this computer, and they could not be downloaded now (${got.reason}). Draw the figure without that package.`] };
        run = await once();
        if (run.timedOut) run = await once();
      }
      if (run.startError !== null) return { ok: false, problems: [`The drawing tools could not start: ${run.startError}`], unavailable: true };
      if (run.timedOut) return { ok: false, problems: [`The figure did not finish compiling in ${TEX_RUN.timeLimitMs / 1000} seconds. Draw it with less computation.`] };
      if (run.stdout.includes(TEX_FAILED_LINE)) return { ok: false, problems: [texProblem(run.stdout)] };
      // Docker's own failure (the image is not there) is not a fault of the figure.
      if (run.exitCode === 125 || /Unable to find image|No such image/i.test(run.stderr)) return { ok: false, problems: ["The drawing tools are not in Docker."], unavailable: true };
      if (run.outputCut) return { ok: false, problems: ["The compiled figure is too large to keep. Draw it with fewer points or parts."] };
      if (run.exitCode !== 0) return { ok: false, problems: [`The figure compiled, but it could not be turned into a drawing: ${run.stderr.trim().split(/\r?\n/).at(-1)?.slice(0, 300) ?? "no reason was given"}`] };
      const cleaned = cleanSvg(run.stdout);
      return cleaned.ok ? cleaned : { ok: false, problems: [cleaned.problem] };
    },
  };
}
