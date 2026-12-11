// Which git program the app runs. Every git caller (the notes' history, the backups, the study record check) asks `gitProgram()`.
//
// "git" on the PATH comes first. A Git installed while the app runs (the Install Git button, or the user by hand) is not on the
// running app's PATH, and a restarted app inherits that old PATH too, so Git for Windows' usual install folders are tried next.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

type Env = Readonly<Record<string, string | undefined>>;

/** True when `<program> --version` runs and succeeds. */
export type GitProbe = (program: string) => Promise<boolean>;

/**
 * How long `git --version` may take before it counts as not working. A guard against a hung program, not a limit on anything
 * the user gets: it took 34 ms on this computer (2026-12-06), so 10 seconds is far above it.
 */
export const GIT_PROBE_TIMEOUT_MS = 10_000;

export const realGitProbe: GitProbe = (program) =>
  new Promise((resolve) => {
    execFile(program, ["--version"], { windowsHide: true, timeout: GIT_PROBE_TIMEOUT_MS }, (err) => resolve(err === null));
  });

/** The programs to try, in order: "git" on the PATH, then the folders Git for Windows installs into. */
export function gitCandidates(env: Env = process.env): string[] {
  const out = ["git"];
  const programFiles = env["ProgramFiles"];
  if (programFiles !== undefined && programFiles !== "") out.push(join(programFiles, "Git", "cmd", "git.exe"));
  const localAppData = env["LOCALAPPDATA"];
  if (localAppData !== undefined && localAppData !== "") out.push(join(localAppData, "Programs", "Git", "cmd", "git.exe"));
  return out;
}

export type FindGitResult = { found: true; program: string } | { found: false };

export interface FindGitDeps {
  env?: Env;
  /** Whether a file is there; the PATH's "git" is never checked this way. */
  exists?: (path: string) => boolean;
  probe?: GitProbe;
}

/** Looks for a working git: the PATH first, then each known folder. */
export async function findGit(deps: FindGitDeps = {}): Promise<FindGitResult> {
  const { env = process.env, exists = existsSync, probe = realGitProbe } = deps;
  for (const program of gitCandidates(env)) {
    if (program !== "git" && !exists(program)) continue;
    if (await probe(program)) return { found: true, program };
  }
  return { found: false };
}

// The program every git caller runs. "git" until a look finds another.
let current = "git";

/** The git program to run. */
export function gitProgram(): string {
  return current;
}

/** Looks for git and, when it is found, makes every git caller use what was found. */
export async function resolveGit(deps: FindGitDeps = {}): Promise<FindGitResult> {
  const found = await findGit(deps);
  if (found.found) current = found.program;
  return found;
}
