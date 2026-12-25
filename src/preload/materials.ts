// Materials' part of the preload bridge (see src/shared/materials.ts).
import type { IpcRenderer } from "electron";
import { MATERIALS_CHANNELS as CH, type MaterialsApi } from "../shared/materials.ts";

export function materialsApi(ipc: IpcRenderer): MaterialsApi {
  return {
    getMaterials: (subject) => ipc.invoke(CH.getMaterials, subject),
    giveFiles: (subject, paths) => ipc.invoke(CH.giveFiles, subject, paths),
    usesTouch: (subject, sourceId, uses) => ipc.invoke(CH.usesTouch, subject, sourceId, uses),
    setMaterialUses: (subject, sourceId, uses) => ipc.invoke(CH.setMaterialUses, subject, sourceId, uses),
    setBookRole: (subject, sourceId, role) => ipc.invoke(CH.setBookRole, subject, sourceId, role),
    sortMaterials: (subject) => ipc.invoke(CH.sortMaterials, subject),
    sortMaterialsAgain: (subject) => ipc.invoke(CH.sortMaterialsAgain, subject),
    answerCopy: (subject, sourceId, answer) => ipc.invoke(CH.answerCopy, subject, sourceId, answer),
    answerSolution: (subject, id, answers) => ipc.invoke(CH.answerSolution, subject, id, answers),
    retryIntake: (subject, id) => ipc.invoke(CH.retryIntake, subject, id),
    retryFailedIntakes: (subject) => ipc.invoke(CH.retryFailedIntakes, subject),
    dismissIntake: (subject, id) => ipc.invoke(CH.dismissIntake, subject, id),
    removeMaterial: (subject, sourceId) => ipc.invoke(CH.removeMaterial, subject, sourceId),
    showMaterial: (subject, sourceId) => ipc.invoke(CH.showMaterial, subject, sourceId),
    setRefinePick: (subject, sourceId, picked) => ipc.invoke(CH.setRefinePick, subject, sourceId, picked),
    strikeAddition: (subject, id) => ipc.invoke(CH.strikeAddition, subject, id),
    addAgain: (subject, id) => ipc.invoke(CH.addAgain, subject, id),
    additionsSeen: (subject) => ipc.invoke(CH.additionsSeen, subject),
    onMaterialsChanged: (callback) => {
      const handler = (): void => callback();
      ipc.on(CH.materialsChanged, handler);
      return () => void ipc.removeListener(CH.materialsChanged, handler);
    },
  };
}
