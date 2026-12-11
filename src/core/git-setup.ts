// What the app does about git at its start, and on the setup screen it opens when git is missing. The notes keep their history in
// git, so without it the app cannot open the study record.
import { GIT_DOWNLOAD_URL, type GitSetupResult } from "../shared/git-setup.ts";
import { installGit } from "./git-install.ts";
import type { FindGitResult } from "./git-program.ts";
import type { ProcessStarter } from "./process.ts";

/** What the window opens on: the app, or the setup screen when git is missing. */
export type StartupScreen = "app" | "setup";

export async function chooseStartup(find: () => Promise<FindGitResult>): Promise<StartupScreen> {
  return (await find()).found ? "app" : "setup";
}

export interface GitSetupDeps {
  find: () => Promise<FindGitResult>;
  /** Starts Windows' installer (winget). */
  start: ProcessStarter;
  /** Called once git is found: the app restarts into itself. */
  onFound: () => void | Promise<void>;
  timeoutMs?: number;
}

/** The setup screen's button, Install Git, and its own look for a git that was installed by hand. */
export class GitSetup {
  private installing: Promise<GitSetupResult> | undefined;
  private readonly deps: GitSetupDeps;

  constructor(deps: GitSetupDeps) {
    this.deps = deps;
  }

  /** Runs the installer. A second press while it runs gets the answer of the run already going. */
  install(): Promise<GitSetupResult> {
    this.installing ??= this.run().finally(() => {
      this.installing = undefined;
    });
    return this.installing;
  }

  private async run(): Promise<GitSetupResult> {
    const result = await installGit({ start: this.deps.start, find: this.deps.find, ...(this.deps.timeoutMs === undefined ? {} : { timeoutMs: this.deps.timeoutMs }) });
    if (!result.ok) return { ok: false, reason: result.message };
    await this.deps.onFound();
    return { ok: true };
  }

  /**
   * Looks for git again, for a user who installed it by hand: the setup screen asks every few seconds and when its window comes back to
   * the front. While the app's own install runs it does not look, because git's program is on the disk before its installer is done, and
   * the install's own end looks for it.
   */
  async checkAgain(): Promise<GitSetupResult> {
    if (this.installing !== undefined) return { ok: false, reason: "Git is being installed." };
    if (!(await this.deps.find()).found) {
      return { ok: false, reason: `Git is still not found on this computer. Install it with the button above or from ${GIT_DOWNLOAD_URL}.` };
    }
    await this.deps.onFound();
    return { ok: true };
  }
}
