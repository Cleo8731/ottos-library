// The setup screen's side of the bridge: whether git is there, Install Git, and the screen's own look for a git installed by hand. It is registered on every start; the rest
// of the bridge is registered only when git is there (src/main/index.ts), so on the setup screen nothing else can be called.
import { ipcMain } from "electron";
import type { GitSetup } from "../core/git-setup.ts";
import { GIT_SETUP_CHANNELS as CH, type GitSetupResult, type GitState } from "../shared/git-setup.ts";

export function registerGitSetupBridge(setup: GitSetup, isReady: () => boolean): void {
  ipcMain.handle(CH.getGitState, (): GitState => ({ ready: isReady() }));
  ipcMain.handle(CH.installGit, (): Promise<GitSetupResult> => setup.install());
  ipcMain.handle(CH.checkGitAgain, (): Promise<GitSetupResult> => setup.checkAgain());
}
