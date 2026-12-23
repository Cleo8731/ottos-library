// The inbox's part of the preload bridge (see src/shared/inbox.ts).
import { webUtils, type IpcRenderer } from "electron";
import { INBOX_CHANNELS as CH, type InboxApi } from "../shared/inbox.ts";

export function inboxApi(ipc: IpcRenderer): InboxApi {
  return {
    getInbox: () => ipc.invoke(CH.getInbox),
    getDropView: (codes) => ipc.invoke(CH.getDropView, codes),
    removeSource: (subject, sourceId) => ipc.invoke(CH.removeSource, subject, sourceId),
    clearInboxFinished: (subject) => ipc.invoke(CH.clearInboxFinished, subject),
    onInboxChanged: (callback) => {
      const handler = (): void => callback();
      ipc.on(CH.inboxChanged, handler);
      return () => void ipc.removeListener(CH.inboxChanged, handler);
    },
    // A dropped File has no path of its own in the page; Electron gives it here.
    pathOfFile: (file) => webUtils.getPathForFile(file),
  };
}
