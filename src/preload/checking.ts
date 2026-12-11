// Checking code's part of the preload bridge (see src/shared/checking.ts).
import type { IpcRenderer, IpcRendererEvent } from "electron";
import { CHECKING_CHANNELS as CH, type CheckingApi, type DockerStartStatus } from "../shared/checking.ts";

export function checkingApi(ipc: IpcRenderer): CheckingApi {
  return {
    getCheckingState: () => ipc.invoke(CH.getCheckingState),
    getContainers: () => ipc.invoke(CH.getContainers),
    removeContainer: (reference) => ipc.invoke(CH.removeContainer, reference),
    startDocker: () => ipc.invoke(CH.startDocker),
    getDockerStart: () => ipc.invoke(CH.getDockerStart),
    onDockerStartChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, status: DockerStartStatus): void => listener(status);
      ipc.on(CH.dockerStartChanged, handler);
      return () => void ipc.removeListener(CH.dockerStartChanged, handler);
    },
    installDocker: () => ipc.invoke(CH.installDocker),
  };
}
