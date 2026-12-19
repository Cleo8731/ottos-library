// More drawing tools, brought when a figure needs them (the user, 2026-12-13: with no ask and no ceiling on their size). The
// drawing tools hold six of Debian's packages of TeX files (tools.ts). A figure may load a LaTeX package whose files, or the
// files it loads in turn, are in another Debian package. TeX then stops at the first file it cannot find. The compiler
// (compile.ts) looks that file up here, has the Debian package that holds it added to the drawing tools, and compiles again.
//
// The figure writer never names a download: it names a LaTeX package it knows, and this file's table says where each file
// is (debian-files.ts, made from Debian's own lists by scripts/figure-index.ts). A file the table does not have is a plain
// compile error, told to the figure writer.
//
// Adding is one build on top of the tools as they stand, under the same name, so the next compile has the files. The build
// downloads from Debian; the container it makes is only ever run sealed, with no network.
import type { ToolsProgress } from "../../shared/figures.ts";
import type { DockerCli } from "../containers/docker.ts";
import { BUILD_IDLE_TIMEOUT_MS, PROGRESS_OUTPUT_BYTES, type Progress } from "../containers/downloads.ts";
import { FIGURE_TOOLS, MORE_DEBIAN_PACKAGES, NOTATION_PACKAGES, TOOLS_STARTING, toolsProgress } from "./tools.ts";

let table: Promise<Map<string, string>> | null = null;

/**
 * The Debian package that holds a file TeX asked for, or null when none of the list does. The table is two megabytes of
 * file names, so it is read only when a figure first misses a file.
 */
export async function debianPackageOf(file: string): Promise<string | null> {
  table ??= import("./debian-files.ts").then(({ DEBIAN_FILES }) => {
    const byFile = new Map<string, string>();
    for (const name of MORE_DEBIAN_PACKAGES) for (const f of (DEBIAN_FILES[name] ?? "").split(" ")) if (f !== "" && !byFile.has(f)) byFile.set(f, name);
    return byFile;
  });
  return (await table).get(file) ?? null;
}

/**
 * The files TeX's error lines say it could not find, in the order to look them up. A missing package or input file is named
 * whole. A missing font is named by its metrics file. A missing TikZ or pgfplots library is named by the two files pgf looks
 * for.
 */
export function missingFiles(output: string): string[] {
  const text = output.replace(/\r?\n/g, " ");
  const found: string[] = [];
  for (const m of text.matchAll(/File [`']([^`' ]+)' not found/g)) found.push(m[1] as string);
  for (const m of text.matchAll(/I can't find file [`']([^`' ]+)'/g)) found.push(/\.[A-Za-z0-9]+$/.test(m[1] as string) ? (m[1] as string) : `${m[1]}.tex`);
  for (const m of text.matchAll(/Font [^ ]*=([A-Za-z0-9_-]+)(?: at [\d.]+pt| scaled \d+)? not loadable: Metric \(TFM\) file/g)) found.push(`${m[1]}.tfm`);
  for (const m of text.matchAll(/I looked for files named ([A-Za-z0-9._-]+\.code\.tex) and ([A-Za-z0-9._-]+\.code\.tex)/g)) found.push(m[1] as string, m[2] as string);
  return [...new Set(found)];
}

/** The recipe that adds one Debian package to the drawing tools, fixed text but for the package's name, which is one of the list. */
export function moreToolsDockerfile(name: string): string {
  return [`FROM ${FIGURE_TOOLS.reference}`, `RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${name} && rm -rf /var/lib/apt/lists/*`, ""].join("\n");
}

const isListed = (name: string): boolean => (MORE_DEBIAN_PACKAGES as readonly string[]).includes(name) || (NOTATION_PACKAGES as readonly string[]).includes(name);

const lastLine = (text: string): string =>
  text
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .at(-1) ?? "";

/** Whether the drawing tools hold a Debian package, asked of the tools themselves in a container with no network. A look of a second or two. */
export async function debianPackagePresent(docker: DockerCli, name: string): Promise<boolean> {
  if (!isListed(name)) return false;
  const result = await docker.run(["run", "--rm", "--network", "none", FIGURE_TOOLS.reference, "dpkg-query", "-W", "-f", "${db:Status-Status}", name], { timeoutMs: 60_000 });
  return result.exitCode === 0 && result.stdout.trim() === "installed";
}

export type MoreResult = { ok: true } | { ok: false; reason: string };

/**
 * Adds one Debian package to the drawing tools: one build from the recipe, sent on standard input. A build that prints
 * nothing for ten minutes is stopped (the guard the app's other builds have); Docker keeps what it fetched.
 */
export async function addDebianPackage(docker: DockerCli, name: string, onProgress?: (p: Progress) => void): Promise<MoreResult> {
  if (!isListed(name)) return { ok: false, reason: `${name} is not a package the app brings.` };
  const result = await docker.run(["build", "--progress=plain", "--tag", FIGURE_TOOLS.reference, "-"], {
    input: moreToolsDockerfile(name),
    idleTimeoutMs: BUILD_IDLE_TIMEOUT_MS,
    maxOutputBytes: PROGRESS_OUTPUT_BYTES,
    onLine: (line) => onProgress?.({ line, layersTotal: 0, layersDone: 0 }),
  });
  if (result.startError !== null) return { ok: false, reason: `Docker could not be started: ${result.startError}` };
  if (result.timedOut) return { ok: false, reason: "The download stopped moving, so the app stopped it." };
  if (result.exitCode !== 0) return { ok: false, reason: lastLine(result.stderr) || "Docker could not add to the drawing tools." };
  return { ok: true };
}

/**
 * How long a failed download is taken as still failing, so that eight figures that ask for the same package while the
 * computer is offline make one try between them, not eight in a row. A guard: a try that fails for want of a connection
 * takes Debian's installer about half a minute.
 */
const FAILED_FOR_MS = 5 * 60_000;

export interface MoreToolsDeps {
  /** Docker's program when Docker runs, null when it does not. */
  docker: () => Promise<DockerCli | null>;
  present?: (docker: DockerCli, name: string) => Promise<boolean>;
  add?: (docker: DockerCli, name: string, onProgress: (p: Progress) => void) => Promise<MoreResult>;
  now?: () => number;
  onChange?: () => void;
}

/**
 * The one line of additions to the drawing tools. Up to eight figures are compiled at a time, so several ask for the same
 * Debian package in the same second: the first ask starts its build, every later ask for that package joins it, and an ask
 * for another package waits its turn, because each build stands on the one before.
 */
export class MoreTools {
  private readonly deps: MoreToolsDeps;
  private readonly asks = new Map<string, Promise<MoreResult>>();
  private readonly failed = new Map<string, { at: number; reason: string }>();
  private line: Promise<unknown> = Promise.resolve();
  /** How far the build under way has come; null when none runs. */
  getting: ToolsProgress | null = null;

  constructor(deps: MoreToolsDeps) {
    this.deps = deps;
  }

  /** Has a Debian package of the list in the drawing tools when this resolves with ok. */
  bring(name: string): Promise<MoreResult> {
    const running = this.asks.get(name);
    if (running !== undefined) return running;
    const now = this.deps.now ?? Date.now;
    const before = this.failed.get(name);
    if (before !== undefined && now() - before.at < FAILED_FOR_MS) return Promise.resolve({ ok: false, reason: before.reason });
    const ask = this.line.then(() => this.bringNow(name));
    this.line = ask.catch(() => undefined);
    this.asks.set(name, ask);
    void ask
      .then(
        (result) => {
          if (result.ok) this.failed.delete(name);
          else this.failed.set(name, { at: now(), reason: result.reason });
        },
        () => undefined,
      )
      .finally(() => this.asks.delete(name));
    return ask;
  }

  private async bringNow(name: string): Promise<MoreResult> {
    const docker = await this.deps.docker();
    if (docker === null) return { ok: false, reason: "Docker is not running." };
    if (await (this.deps.present ?? debianPackagePresent)(docker, name)) return { ok: true };
    this.getting = TOOLS_STARTING;
    this.deps.onChange?.();
    try {
      return await (this.deps.add ?? addDebianPackage)(docker, name, (p) => {
        const next = toolsProgress(this.getting ?? TOOLS_STARTING, p.line);
        if (next === this.getting) return;
        this.getting = next;
        this.deps.onChange?.();
      });
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    } finally {
      this.getting = null;
      this.deps.onChange?.();
    }
  }
}
