// The tool finder's part of the preload bridge (see src/shared/finder.ts).
import type { IpcRenderer } from "electron";
import { FINDER_CHANNELS as CH, type FinderApi } from "../shared/finder.ts";

export function finderApi(ipc: IpcRenderer): FinderApi {
  return {
    getTools: () => ipc.invoke(CH.getTools),
    findTools: (subject) => ipc.invoke(CH.findTools, subject),
    dismissToolsOffer: (subject) => ipc.invoke(CH.dismissToolsOffer, subject),
    setLibraryTicked: (subject, language, name, ticked) => ipc.invoke(CH.setLibraryTicked, subject, language, name, ticked),
    setLanguageTicked: (subject, language, ticked) => ipc.invoke(CH.setLanguageTicked, subject, language, ticked),
    downloadTools: (subject) => ipc.invoke(CH.downloadTools, subject),
    declineTools: (subject) => ipc.invoke(CH.declineTools, subject),
    addLibrary: (id) => ipc.invoke(CH.addLibrary, id),
    confirmLibraries: (subject, ids) => ipc.invoke(CH.confirmLibraries, subject, ids),
    dismissLibrary: (id) => ipc.invoke(CH.dismissLibrary, id),
  };
}
