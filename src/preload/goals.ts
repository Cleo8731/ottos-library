// The Goals page's part of the preload bridge (see src/shared/goals.ts).
import type { IpcRenderer } from "electron";
import { GOALS_CHANNELS as CH, type GoalsApi } from "../shared/goals.ts";

export function goalsApi(ipc: IpcRenderer): GoalsApi {
  return {
    getGoalsPage: () => ipc.invoke(CH.getGoalsPage),
    addGoal: (goal) => ipc.invoke(CH.addGoal, goal),
    updateGoal: (id, change) => ipc.invoke(CH.updateGoal, id, change),
    removeGoal: (id) => ipc.invoke(CH.removeGoal, id),
    reorderGoals: (ids) => ipc.invoke(CH.reorderGoals, ids),
    finishGoal: (id) => ipc.invoke(CH.finishGoal, id),
    bringBackGoal: (id) => ipc.invoke(CH.bringBackGoal, id),
    setSubjectPriority: (code, priority) => ipc.invoke(CH.setSubjectPriority, code, priority),
    reorderSubjects: (priority, codes) => ipc.invoke(CH.reorderSubjects, priority, codes),
    setStudyMinutesAll: (minutes) => ipc.invoke(CH.setStudyMinutesAll, minutes),
    getGoalsAfterDate: () => ipc.invoke(CH.getGoalsAfterDate),
    describeGoalScope: (request) => ipc.invoke(CH.describeGoalScope, request),
    getConceptSkip: (noteId) => ipc.invoke(CH.getConceptSkip, noteId),
    backToNormal: (noteId) => ipc.invoke(CH.backToNormal, noteId),
  };
}
