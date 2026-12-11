// The setup screen's part of the preload bridge (see src/shared/git-setup.ts).
import type { IpcRenderer } from "electron";
import { GIT_SETUP_CHANNELS as CH, type GitSetupApi } from "../shared/git-setup.ts";

export function gitSetupApi(ipc: IpcRenderer): GitSetupApi {
  return {
    getGitState: () => ipc.invoke(CH.getGitState),
    installGit: () => ipc.invoke(CH.installGit),
    checkGitAgain: () => ipc.invoke(CH.checkGitAgain),
  };
}
