// Installs Git for the user with Windows' own installer, winget, when the computer has none.
import type { FindGitResult } from "./git-program.ts";
import { lastOutputLine, quoteLine, type ProcessStarter } from "./process.ts";

/**
 * What the app runs. Git.Git is Git for Windows' id in winget's own catalogue (checked with `winget show --id Git.Git -e`,
 * 2026-12-06: an Inno Setup installer, version 2.56.1). No `--scope`: the catalogue's entry does not name one, winget's default is
 * the whole computer (Windows asks the user for permission, and Git goes to Program Files, a folder `findGit` looks in), and a
 * per-user install was not tried because nothing was installed while this was built.
 *   --silent                       the installer shows no wizard
 *   --accept-package-agreements    Git's licence (GPL-2.0), which the screen tells the user about
 *   --accept-source-agreements     winget's own catalogue terms, asked once on a computer that never used winget
 *   --disable-interactivity        winget never waits for a key press that nobody can give
 */
export const WINGET_GIT_ARGS: readonly string[] = ["install", "--id", "Git.Git", "-e", "--source", "winget", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"];

/**
 * How long the installer may run before the app stops it. A guard against a hung installer, not a limit on anything the user
 * gets. A Git install takes about 1 to 2 minutes on a normal connection (the download is about 60 MB, and winget checks the
 * file's hash before it runs it); nothing was installed while this was built, so 15 minutes is a guess that sits far above that.
 */
export const GIT_INSTALL_TIMEOUT_MS = 15 * 60_000;

export type GitInstallResult =
  | { ok: true; program: string }
  | {
      ok: false;
      why: "winget_missing" | "failed" | "timed_out" | "not_found_after";
      /** In plain words, for the screen. */
      message: string;
    };

export interface GitInstallDeps {
  start: ProcessStarter;
  /** Looks for git again; called once the installer has ended, whatever its exit code. */
  find: () => Promise<FindGitResult>;
  timeoutMs?: number;
  /** The program to run; "winget" on the PATH. */
  winget?: string;
}

/**
 * Runs the installer and looks for git when it ends. Git counts as installed whenever it is found afterwards, even if winget's exit
 * code says it failed: winget exits with an error when Git was already there and has no newer version to put in.
 */
export async function installGit(deps: GitInstallDeps): Promise<GitInstallResult> {
  const { start, find, timeoutMs = GIT_INSTALL_TIMEOUT_MS, winget = "winget" } = deps;
  const handle = start(winget, WINGET_GIT_ARGS, { stdin: "closed" });
  let output = "";
  handle.onOutput((text) => {
    output += text;
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    handle.kill();
  }, timeoutMs);
  const exit = await handle.exited;
  clearTimeout(timer);

  if (exit.startError !== undefined) {
    return {
      ok: false,
      why: "winget_missing",
      message: "Windows' installer (winget) could not be started on this computer, so the app cannot install Git for you. Use the link below to install Git yourself. The app goes on by itself once Git is installed.",
    };
  }
  const found = await find();
  if (found.found) return { ok: true, program: found.program };
  if (timedOut) {
    const minutes = Math.round(timeoutMs / 60_000);
    return {
      ok: false,
      why: "timed_out",
      message: `The install took more than ${minutes} minutes, so the app stopped it. If Git finished installing anyway, the app goes on by itself in a moment. Otherwise use the link below to install Git yourself.`,
    };
  }
  if (exit.code === 0) {
    return { ok: false, why: "not_found_after", message: "The installer finished, but the app still cannot find Git. It keeps looking, and goes on by itself when it finds it. If that does not happen within a minute, use the link below to install Git yourself." };
  }
  const last = lastOutputLine(output);
  return {
    ok: false,
    why: "failed",
    message: `Windows' installer stopped before Git was in. ${last === null ? "It gave no reason." : `It said: ${quoteLine(last)}`}`,
  };
}
