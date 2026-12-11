// The timetable's part of the preload bridge (see src/shared/timetable.ts).
import type { IpcRenderer } from "electron";
import { TIMETABLE_CHANNELS as CH, type TimetableApi } from "../shared/timetable.ts";

export function timetableApi(ipc: IpcRenderer): TimetableApi {
  return {
    getTimetable: (subject) => ipc.invoke(CH.getTimetable, subject),
    answerTimetableOwn: (subject, own) => ipc.invoke(CH.answerTimetableOwn, subject, own),
    setTimetableWeekOne: (subject, day) => ipc.invoke(CH.setTimetableWeekOne, subject, day),
    saveTimetableRow: (subject, row) => ipc.invoke(CH.saveTimetableRow, subject, row),
    removeTimetableRow: (subject, id) => ipc.invoke(CH.removeTimetableRow, subject, id),
    answerExam: (subject, id, answer) => ipc.invoke(CH.answerExam, subject, id, answer),
    answerExamDate: (subject, id, useFileDate) => ipc.invoke(CH.answerExamDate, subject, id, useFileDate),
    readTimetableAgain: (subject) => ipc.invoke(CH.readTimetableAgain, subject),
    startTimetableTopic: (subject, id) => ipc.invoke(CH.startTimetableTopic, subject, id),
    setCoveredThrough: (subject, id) => ipc.invoke(CH.setCoveredThrough, subject, id),
    followTimetableDates: (subject) => ipc.invoke(CH.followTimetableDates, subject),
    onTimetableChanged: (callback) => {
      const handler = (): void => callback();
      ipc.on(CH.timetableChanged, handler);
      return () => void ipc.removeListener(CH.timetableChanged, handler);
    },
  };
}
