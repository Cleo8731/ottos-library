// Lifetime stats' part of the preload bridge (see src/shared/lifetime.ts).
import type { IpcRenderer } from "electron";
import { LIFETIME_CHANNELS as CH, type LifetimeApi } from "../shared/lifetime.ts";

export function lifetimeApi(ipc: IpcRenderer): LifetimeApi {
  return {
    getLifetime: () => ipc.invoke(CH.getLifetime),
    countTime: (place, seconds) => ipc.invoke(CH.countTime, place, seconds),
  };
}
