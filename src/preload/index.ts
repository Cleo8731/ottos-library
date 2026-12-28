// The preload bridge: the only thing the window can reach. It exposes the typed API in
// src/shared/api.ts as `window.otto` and nothing else (no Node, no Electron objects).
import { contextBridge, ipcRenderer, webFrame } from "electron";
import { CHANNELS, type OttoApi } from "../shared/api.ts";
import { checkingApi } from "./checking.ts";
import { dictationApi } from "./dictation.ts";
import { finderApi } from "./finder.ts";
import { figuresApi } from "./figures.ts";
import { formulaPassApi } from "./formula-pass.ts";
import { gitSetupApi } from "./git-setup.ts";
import { reviewSettingsApi } from "./review-settings.ts";
import { inboxApi } from "./inbox.ts";
import { NOTIFICATIONS_CHANNELS } from "../shared/notifications.ts";
import { librarianApi } from "./librarian.ts";
import { materialsApi } from "./materials.ts";
import { practiceApi } from "./practice.ts";
import { reviewApi } from "./review.ts";
import { settingsApi } from "./settings.ts";
import { signInApi } from "./sign-in.ts";
import { studyRecordApi } from "./study-record.ts";
import { lifetimeApi } from "./lifetime.ts";
import { problemsApi } from "./problems.ts";
import { timetableApi } from "./timetable.ts";
import { updatesApi } from "./updates.ts";

const api: OttoApi = {
  getAppInfo: () => ipcRenderer.invoke(CHANNELS.getAppInfo),
  setPageZoom: (factor) => webFrame.setZoomFactor(factor),
  windowAction: (action) => ipcRenderer.send(CHANNELS.windowAction, action),
  windowScheme: (choice) => ipcRenderer.send(CHANNELS.windowScheme, choice),
  onWindowMaximised: (listener) => {
    const handler = (_event: unknown, maximised: boolean): void => listener(maximised);
    ipcRenderer.on(CHANNELS.windowMaximised, handler);
    void ipcRenderer.invoke(CHANNELS.getWindowMaximised).then(listener);
    return () => {
      ipcRenderer.off(CHANNELS.windowMaximised, handler);
    };
  },
  viewOpened: (view) => ipcRenderer.invoke(CHANNELS.viewOpened, view),
  pageError: (message, detail) => ipcRenderer.send(CHANNELS.pageError, message, detail),
  getLibraryGraph: () => ipcRenderer.invoke(CHANNELS.getLibraryGraph),
  getNote: (id) => ipcRenderer.invoke(CHANNELS.getNote, id),
  getShell: (id) => ipcRenderer.invoke(CHANNELS.getShell, id),
  searchNotes: (query) => ipcRenderer.invoke(CHANNELS.searchNotes, query),
  getBackupStatus: () => ipcRenderer.invoke(CHANNELS.getBackupStatus),
  getNotifications: () => ipcRenderer.invoke(NOTIFICATIONS_CHANNELS.get),
  ...librarianApi(ipcRenderer),
  ...inboxApi(ipcRenderer),
  ...materialsApi(ipcRenderer),
  ...timetableApi(ipcRenderer),
  ...settingsApi(ipcRenderer),
  ...checkingApi(ipcRenderer),
  ...dictationApi(ipcRenderer),
  ...studyRecordApi(ipcRenderer),
  ...problemsApi(ipcRenderer),
  ...lifetimeApi(ipcRenderer),
  ...finderApi(ipcRenderer),
  ...practiceApi(ipcRenderer),
  ...reviewSettingsApi(ipcRenderer),
  ...reviewApi(ipcRenderer),
  ...gitSetupApi(ipcRenderer),
  ...signInApi(ipcRenderer),
  ...updatesApi(ipcRenderer),
  ...formulaPassApi(ipcRenderer),
  ...figuresApi(ipcRenderer),
  getLearnList: () => ipcRenderer.invoke(CHANNELS.getLearnList),
  prepareLessons: () => ipcRenderer.invoke(CHANNELS.prepareLessons),
  writeLesson: (noteId) => ipcRenderer.invoke(CHANNELS.writeLesson, noteId),
  writeLessons: (noteIds) => ipcRenderer.invoke(CHANNELS.writeLessons, noteIds),
  stopLessons: (noteIds) => ipcRenderer.invoke(CHANNELS.stopLessons, noteIds),
  resumeLessons: () => ipcRenderer.invoke(CHANNELS.resumeLessons),
  openLesson: (noteId, courseCode) => ipcRenderer.invoke(CHANNELS.openLesson, noteId, courseCode),
  saveLessonAnswers: (lessonId, answers) => ipcRenderer.invoke(CHANNELS.saveLessonAnswers, lessonId, answers),
  finishLesson: (lessonId) => ipcRenderer.invoke(CHANNELS.finishLesson, lessonId),
  getLearnOutline: () => ipcRenderer.invoke(CHANNELS.getLearnOutline),
  getLearnHistory: () => ipcRenderer.invoke(CHANNELS.getLearnHistory),
  openKeptLesson: (lessonId) => ipcRenderer.invoke(CHANNELS.openKeptLesson, lessonId),
  openKeptReteach: (reteachId, unit) => ipcRenderer.invoke(CHANNELS.openKeptReteach, reteachId, unit),
  getSourceFacts: (sourceIds) => ipcRenderer.invoke(CHANNELS.getSourceFacts, sourceIds),
  getSourceSections: (sourceId, quotes) => ipcRenderer.invoke(CHANNELS.getSourceSections, sourceId, quotes),
  onLearnEvent: (listener) => {
    const handler = (_event: unknown, learnEvent: Parameters<typeof listener>[0]): void => listener(learnEvent);
    ipcRenderer.on(CHANNELS.learnEvent, handler);
    return () => {
      ipcRenderer.off(CHANNELS.learnEvent, handler);
    };
  },
};

contextBridge.exposeInMainWorld("otto", api);
