// The study record's part of the preload bridge (see src/shared/study-record.ts).
import type { IpcRenderer } from "electron";
import { STUDY_RECORD_CHANNELS as CH, type StudyRecordApi } from "../shared/study-record.ts";

export function studyRecordApi(ipc: IpcRenderer): StudyRecordApi {
  return {
    getStudyRecordInfo: () => ipc.invoke(CH.getStudyRecordInfo),
    exportStudyRecord: () => ipc.invoke(CH.exportStudyRecord),
    showExportedStudyRecord: () => ipc.invoke(CH.showExportedStudyRecord),
    chooseStudyRecordImport: () => ipc.invoke(CH.chooseStudyRecordImport),
    replaceStudyRecord: () => ipc.invoke(CH.replaceStudyRecord),
    cancelStudyRecordImport: () => ipc.invoke(CH.cancelStudyRecordImport),
    resetStudyRecord: () => ipc.invoke(CH.resetStudyRecord),
    listStudyRecordBackups: () => ipc.invoke(CH.listStudyRecordBackups),
    restoreStudyRecordBackup: (name) => ipc.invoke(CH.restoreStudyRecordBackup, name),
  };
}
