// Stats' part of the preload bridge (see src/shared/lifetime.ts).
import type { IpcRenderer } from "electron";
import { LIFETIME_CHANNELS as CH, type LifetimeApi } from "../shared/lifetime.ts";

export function lifetimeApi(ipc: IpcRenderer): LifetimeApi {
  return {
    getLifetime: () => ipc.invoke(CH.getLifetime),
    countActivity: (activity, seconds) => ipc.invoke(CH.countActivity, activity, seconds),
  };
}
