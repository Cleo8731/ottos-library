// The microphone's part of the preload bridge (see src/shared/dictation.ts).
import type { IpcRenderer } from "electron";
import { DICTATION_CHANNELS as CH, type DictationApi } from "../shared/dictation.ts";

export function dictationApi(ipc: IpcRenderer): DictationApi {
  return {
    getDictationToken: () => ipc.invoke(CH.getDictationToken),
    getDictationStatus: () => ipc.invoke(CH.getDictationStatus),
    saveDictationKey: (key) => ipc.invoke(CH.saveDictationKey, key),
    removeDictationKey: () => ipc.invoke(CH.removeDictationKey),
  };
}
