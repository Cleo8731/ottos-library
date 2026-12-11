// The "Checking code" side of the bridge (RD-59, RD-62): tells Settings whether Docker Desktop is installed and
// running, starts it and installs it, lists the containers the app recorded, and removes one after the user's yes.
// Looking downloads, builds and runs nothing; Remove removes only a container the app recorded.
import { BrowserWindow, ipcMain } from "electron";
import type { StudyDb } from "../core/db.ts";
import { checkingStateOf, dockerCliOf, findDocker } from "../core/containers/docker.ts";
import { containerList, removeListed } from "../core/containers/list.ts";
import { CHECKING_CHANNELS as CH, type CheckingState, type ContainersView, type DockerInstallResult, type DockerStartStatus, type RemoveContainerResult } from "../shared/checking.ts";
import { LIBRARIAN_CHANNELS } from "../shared/librarian-api.ts";
import type { DockerSetup } from "./docker-setup.ts";

/** Tells every window to look at the courses again: their tool cards show Docker's state. */
function coursesChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(LIBRARIAN_CHANNELS.coursesChanged);
}

/** Tells every window the start's status, and, once a start has ended, the courses (their tool cards look again). */
export function broadcastDockerStart(status: DockerStartStatus): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(CH.dockerStartChanged, status);
  if (status.state === "started" || status.state === "failed") coursesChanged();
}

export function registerCheckingBridge(db: StudyDb, docker: DockerSetup): void {
  const { runner, starter, installer } = docker;
  ipcMain.handle(CH.getCheckingState, async (): Promise<CheckingState> => checkingStateOf(await findDocker(runner)));
  ipcMain.handle(CH.getContainers, async (): Promise<ContainersView> => {
    const state = await findDocker(runner);
    return containerList(db, dockerCliOf(runner, state), state.kind);
  });
  ipcMain.handle(CH.removeContainer, async (_e, reference: unknown): Promise<RemoveContainerResult> => {
    if (typeof reference !== "string" || reference.length === 0 || reference.length > 300) return { ok: false, reason: "That container could not be read." };
    const cli = dockerCliOf(runner, await starter.ensure());
    if (cli === null) return { ok: false, reason: "Docker Desktop did not start. Open it from the Start menu, then press Remove." };
    const result = await removeListed(cli, db, reference);
    // The courses' cards show the tools, so they refresh with the courses.
    coursesChanged();
    return result.ok ? { ok: true } : result;
  });
  ipcMain.handle(CH.startDocker, async (): Promise<DockerStartStatus> => {
    await starter.ensure();
    return starter.status();
  });
  ipcMain.handle(CH.getDockerStart, (): DockerStartStatus => starter.status());
  ipcMain.handle(CH.installDocker, async (): Promise<DockerInstallResult> => {
    const result = await installer.install();
    coursesChanged();
    return result;
  });
}
