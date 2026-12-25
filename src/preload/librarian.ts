// The Librarian's part of the preload bridge (see src/shared/librarian-api.ts).
import type { IpcRenderer } from "electron";
import { LIBRARIAN_CHANNELS as CH, type LibrarianApi } from "../shared/librarian-api.ts";

export function librarianApi(ipc: IpcRenderer): LibrarianApi {
  const listen = (channel: string, callback: () => void): (() => void) => {
    const handler = (): void => callback();
    ipc.on(channel, handler);
    return () => void ipc.removeListener(channel, handler);
  };
  return {
    getFirstRun: () => ipc.invoke(CH.getFirstRun),
    completeFirstRun: (input) => ipc.invoke(CH.completeFirstRun, input),
    getBackground: () => ipc.invoke(CH.getBackground),
    setBackground: (background) => ipc.invoke(CH.setBackground, background),
    setCoursePurpose: (subject, words) => ipc.invoke(CH.setCoursePurpose, subject, words),
    addSubject: (subject, prepares) => ipc.invoke(CH.addSubject, subject, prepares),
    renameCourse: (subject, name) => ipc.invoke(CH.renameCourse, subject, name),
    getCourses: () => ipc.invoke(CH.getCourses),
    setConceptDepth: (subject, keys, depth, part) => ipc.invoke(CH.setConceptDepth, subject, keys, depth, part),
    setConceptDropped: (subject, keys, dropped, part) => ipc.invoke(CH.setConceptDropped, subject, keys, dropped, part),
    setSectionDropped: (subject, section, dropped, part) => ipc.invoke(CH.setSectionDropped, subject, section, dropped, part),
    setAdditionTicked: (subject, keys, ticked, part) => ipc.invoke(CH.setAdditionTicked, subject, keys, ticked, part),
    setUnsureTicked: (subject, key, ticked, part) => ipc.invoke(CH.setUnsureTicked, subject, key, ticked, part),
    setStudiedTicked: (subject, section, ticked, part) => ipc.invoke(CH.setStudiedTicked, subject, section, ticked, part),
    setConceptStudiedTicked: (subject, keys, ticked, part) => ipc.invoke(CH.setConceptStudiedTicked, subject, keys, ticked, part),
    setAllStudiedTicked: (subject, ticked, part) => ipc.invoke(CH.setAllStudiedTicked, subject, ticked, part),
    setStudiedBefore: (subject, section, studied) => ipc.invoke(CH.setStudiedBefore, subject, section, studied),
    setConceptStudiedBefore: (subject, key, studied) => ipc.invoke(CH.setConceptStudiedBefore, subject, key, studied),
    setInClass: (subject, inClass) => ipc.invoke(CH.setInClass, subject, inClass),
    approvePlan: (subject, part) => ipc.invoke(CH.approvePlan, subject, part),
    planAgain: (subject, part) => ipc.invoke(CH.planAgain, subject, part),
    planFiles: (subject, part) => ipc.invoke(CH.planFiles, subject, part),
    dismissMore: (subject) => ipc.invoke(CH.dismissMore, subject),
    refinePlan: (subject, part, text) => ipc.invoke(CH.refinePlan, subject, part, text),
    retryRefine: (subject, part) => ipc.invoke(CH.retryRefine, subject, part),
    dismissRefine: (subject, part) => ipc.invoke(CH.dismissRefine, subject, part),
    goOverDepths: (subject) => ipc.invoke(CH.goOverDepths, subject),
    takeDepths: (subject, keys) => ipc.invoke(CH.takeDepths, subject, keys),
    dismissDepths: (subject) => ipc.invoke(CH.dismissDepths, subject),
    retryNote: (subject, key) => ipc.invoke(CH.retryNote, subject, key),
    retryFailedNotes: (subject) => ipc.invoke(CH.retryFailedNotes, subject),
    retryPrerequisites: (subject, key) => ipc.invoke(CH.retryPrerequisites, subject, key),
    dropNote: (subject, key) => ipc.invoke(CH.dropNote, subject, key),
    writeNow: (subject, key) => ipc.invoke(CH.writeNow, subject, key),
    writeMore: (subject, count, atOnce) => ipc.invoke(CH.writeMore, subject, count, atOnce),
    putBackMore: (subject) => ipc.invoke(CH.putBackMore, subject),
    resumeWriting: () => ipc.invoke(CH.resumeWriting),
    getNoteClaims: (id) => ipc.invoke(CH.getNoteClaims, id),
    getClaimDetail: (id, claimId) => ipc.invoke(CH.getClaimDetail, id, claimId),
    getNoteLenses: (id) => ipc.invoke(CH.getNoteLenses, id),
    onNotesChanged: (callback) => listen(CH.notesChanged, callback),
    onCoursesChanged: (callback) => listen(CH.coursesChanged, callback),
  };
}
