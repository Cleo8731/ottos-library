// Review's settings' part of the preload bridge (see src/shared/review-settings.ts).
import type { IpcRenderer } from "electron";
import { REVIEW_SETTINGS_CHANNELS as CH, type ReviewSettingsApi } from "../shared/review-settings.ts";

export function reviewSettingsApi(ipc: IpcRenderer): ReviewSettingsApi {
  return {
    getReviewSettings: () => ipc.invoke(CH.getReviewSettings),
    setStudyMinutesAll: (minutes) => ipc.invoke(CH.setStudyMinutesAll, minutes),
    setCoursePriorities: (courses) => ipc.invoke(CH.setCoursePriorities, courses),
    getConceptSkip: (noteId) => ipc.invoke(CH.getConceptSkip, noteId),
    backToNormal: (noteId) => ipc.invoke(CH.backToNormal, noteId),
  };
}
