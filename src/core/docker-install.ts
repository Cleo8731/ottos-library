// Installs Docker Desktop for the user with Windows' own installer, winget, when the computer has none. Modelled on git-install.ts.
import type { DockerInstallResult } from "../shared/checking.ts";
import type { DockerState } from "./containers/docker.ts";
import { lastOutputLine, quoteLine, stripEscapes, type ProcessStarter } from "./process.ts";

/**
 * What the app runs. Docker.DockerDesktop is Docker Desktop's id in winget's own catalogue (checked with
 * `winget show --id Docker.DockerDesktop -e --source winget`, 2026-12-06: version 4.101.0, released 2026-11-28, an "exe" installer
 * (Docker Desktop Installer.exe, from desktop.docker.com), en-US, proprietary licence: Docker's subscription service agreement, free
 * for personal use). winget does not show the download's size. No `--scope`: the catalogue's entry does not name one, so winget's
 * default applies (the whole computer; Windows asks the user for permission), and nothing was installed while this was built.
 *   --silent                       the installer shows no wizard
 *   --accept-package-agreements    Docker's subscription service agreement, which the screen tells the user about
 *   --accept-source-agreements     winget's own catalogue terms, asked once on a computer that never used winget
 *   --disable-interactivity        winget never waits for a key press that nobody can give
 */
export const WINGET_DOCKER_ARGS: readonly string[] = ["install", "--id", "Docker.DockerDesktop", "-e", "--source", "winget", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"];

/**
 * How long the installer may run before the app stops it. A guard against a hung installer, not a limit on anything the user gets.
 * Not measured: nothing is installed while this is built. Sized for a download of several hundred megabytes plus the installer's own
 * work (it turns on Windows features Docker needs), so 30 minutes is a guess that sits far above a normal install.
 */
export const DOCKER_INSTALL_TIMEOUT_MS = 30 * 60_000;

/** The exit code Windows' installers give when the install worked and a restart is needed. */
const EXIT_RESTART_NEEDED = 3010;

export interface DockerInstallDeps {
  start: ProcessStarter;
  /** Looks for Docker again; called once the installer has ended, whatever its exit code. */
  find: () => Promise<DockerState>;
  timeoutMs?: number;
  /** The program to run; "winget" on the PATH. */
  winget?: string;
}

/**
 * Runs the installer and looks for Docker when it ends. Docker counts as installed whenever it is found afterwards (stopped or
 * running), even if winget's exit code says it failed: winget exits with an error when Docker Desktop was already there.
 */
export async function installDocker(deps: DockerInstallDeps): Promise<DockerInstallResult> {
  const { start, find, timeoutMs = DOCKER_INSTALL_TIMEOUT_MS, winget = "winget" } = deps;
  const handle = start(winget, WINGET_DOCKER_ARGS, { stdin: "closed" });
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
      message: "Windows' installer (winget) could not be started on this computer, so the app cannot install Docker Desktop for you. Use Download Docker Desktop instead.",
    };
  }
  if ((await find()).kind !== "missing") return { ok: true, restartNeeded: exit.code === EXIT_RESTART_NEEDED || /restart|reboot/i.test(stripEscapes(output)) };
  if (timedOut) {
    const minutes = Math.round(timeoutMs / 60_000);
    return {
      ok: false,
      why: "timed_out",
      message: `The install took more than ${minutes} minutes, so the app stopped it. If Docker Desktop finished installing anyway, it shows here in a moment. Otherwise use Download Docker Desktop instead.`,
    };
  }
  if (exit.code === 0 || exit.code === EXIT_RESTART_NEEDED) {
    return {
      ok: false,
      why: "not_found_after",
      message: "The installer finished, but the app still cannot find Docker Desktop. If Windows asked you to restart, restart and open the app again. Otherwise use Download Docker Desktop instead.",
    };
  }
  const last = lastOutputLine(output);
  return { ok: false, why: "failed", message: `Windows' installer stopped before Docker Desktop was in. ${last === null ? "It gave no reason." : `It said: ${quoteLine(last)}`}` };
}

/** The Install button's service: one install at a time. */
export class DockerInstaller {
  private installing = false;
  private readonly deps: DockerInstallDeps;

  constructor(deps: DockerInstallDeps) {
    this.deps = deps;
  }

  /** Runs the installer. A press while one runs is told so, and starts nothing. */
  async install(): Promise<DockerInstallResult> {
    if (this.installing) return { ok: false, why: "busy", message: "Docker Desktop is already being installed." };
    this.installing = true;
    try {
      return await installDocker(this.deps);
    } finally {
      this.installing = false;
    }
  }
}
