// The updates' part of the preload bridge (see src/shared/updates.ts).
import type { IpcRenderer } from "electron";
import { UPDATES_CHANNELS as CH, type UpdatesApi, type UpdateView } from "../shared/updates.ts";

export function updatesApi(ipc: IpcRenderer): UpdatesApi {
  return {
    getUpdates: () => ipc.invoke(CH.getUpdates),
    setAutoUpdates: (on) => ipc.invoke(CH.setAutoUpdates, on),
    checkForUpdates: () => ipc.invoke(CH.checkForUpdates),
    installUpdate: () => ipc.invoke(CH.installUpdate),
    skipUpdateAtStart: () => ipc.invoke(CH.skipUpdateAtStart),
    onUpdatesChanged: (listener) => {
      const handler = (_event: unknown, view: UpdateView): void => listener(view);
      ipc.on(CH.updatesChanged, handler);
      return () => void ipc.removeListener(CH.updatesChanged, handler);
    },
  };
}
